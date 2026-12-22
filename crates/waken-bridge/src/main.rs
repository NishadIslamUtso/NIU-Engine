//! waken-bridge: Rust replacement for tools/bridge_server.py.
//!
//! Serves the browser workshop (static files under the tools dir) and
//! drives one long-lived Rust `editor` process so the workshop and the
//! Godot shell can run the simulation in-page / in-engine.
//!
//! Endpoints (identical shapes to the Python bridge):
//!   GET  /workshop.html?live=1   (any static file under tools/)
//!   POST /live/cmd {cmds:[...]}  -> {out, save}   (full world save JSON)
//!   POST /live/viewer {cmds:[...]} -> {out, view} (compact float snapshot)
//!
//! Snapshots are cached and invalidated only when a command actually ran,
//! so idle pollers cost ~nothing. The editor process is the single world
//! writer; every client reads through this bridge's one lock.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::Value;

struct Editor {
    child: Child,
    stdin: ChildStdin,
    rx: mpsc::Receiver<String>,
    save_cache: Option<Value>,
    view_cache: Option<Value>,
    root: PathBuf,
}

fn find_editor(root: &Path) -> Option<PathBuf> {
    let engine = root.parent()?;
    let cands = [
        engine.join("crates/waken-core/target/x86_64-pc-windows-msvc/release/examples/editor.exe"),
        engine.join("target/x86_64-pc-windows-msvc/release/examples/editor.exe"),
    ];
    cands.into_iter().find(|c| c.exists())
}

fn find_root() -> PathBuf {
    if let Ok(d) = std::env::var("WAKEN_TOOLS_DIR") {
        if !d.is_empty() {
            return PathBuf::from(d);
        }
    }
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("."));
    let mut dir: Option<&Path> = exe.parent();
    for _ in 0..8 {
        let Some(d) = dir else { break };
        let cand = d.join("tools");
        if cand.join("workshop.html").exists() {
            return cand;
        }
        if d.join("workshop.html").exists() {
            return d.to_path_buf();
        }
        dir = d.parent();
    }
    exe.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."))
}

impl Editor {
    fn spawn(root: &Path) -> Result<Editor, String> {
        let exe = find_editor(root)
            .ok_or("editor.exe not built; run tools/build_editor.bat or run_live.bat")?;
        let mut child = Command::new(&exe)
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("spawn editor: {e}"))?;
        let stdin = child.stdin.take().ok_or("editor stdin missing")?;
        let stdout = child.stdout.take().ok_or("editor stdout missing")?;
        let (tx, rx) = mpsc::channel::<String>();
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                match line {
                    Ok(l) => {
                        if tx.send(l).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
        let mut ed = Editor {
            child,
            stdin,
            rx,
            save_cache: None,
            view_cache: None,
            root: root.to_path_buf(),
        };
        std::thread::sleep(Duration::from_millis(400));
        ed.drain();
        if let Ok(scen) = std::env::var("WAKEN_SCENARIO") {
            if !scen.is_empty() {
                let local = root.join(".live_scenario.json");
                match std::fs::copy(&scen, &local) {
                    Ok(_) => {
                        let _ = ed.cmd("scenario .live_scenario.json");
                    }
                    Err(e) => eprintln!("scenario load failed: {e}"),
                }
            }
        }
        Ok(ed)
    }

    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn drain(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        loop {
            match self.rx.recv_timeout(Duration::from_millis(180)) {
                Ok(l) => out.push(l),
                Err(_) => break,
            }
        }
        out
    }

    fn cmd(&mut self, line: &str) -> String {
        if let Err(e) = writeln!(self.stdin, "{line}").and_then(|_| self.stdin.flush()) {
            return format!("error: {e}");
        }
        self.drain().join("\n")
    }

    fn invalidate(&mut self) {
        self.save_cache = None;
        self.view_cache = None;
    }

    fn snapshot_file(&mut self, file: &Path, command: &str) -> Result<Value, String> {
        let _ = std::fs::remove_file(file);
        let _ = self.cmd(&format!("{command} {}", file.display()));
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        while std::time::Instant::now() < deadline {
            if file.exists() {
                match std::fs::read_to_string(file)
                    .ok()
                    .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                {
                    Some(v) => return Ok(v),
                    None => std::thread::sleep(Duration::from_millis(50)),
                }
            } else {
                std::thread::sleep(Duration::from_millis(50));
            }
        }
        Err(format!("editor did not write {}", file.display()))
    }

    fn snapshot(&mut self) -> Result<Value, String> {
        if let Some(v) = &self.save_cache {
            return Ok(v.clone());
        }
        let path = self.root.join(".live_save.json");
        for _ in 0..2 {
            match self.snapshot_file(&path, "save") {
                Ok(v) => {
                    self.save_cache = Some(v.clone());
                    return Ok(v);
                }
                Err(e) => {
                    if std::time::Instant::now() > std::time::Instant::now() {
                        return Err(e);
                    }
                }
            }
        }
        Err("editor did not write a save file".to_string())
    }

    fn snapshot_viewer(&mut self) -> Result<Value, String> {
        if let Some(v) = &self.view_cache {
            return Ok(v.clone());
        }
        let path = self.root.join(".live_viewer.json");
        for _ in 0..2 {
            if let Ok(v) = self.snapshot_file(&path, "viewersnap") {
                self.view_cache = Some(v.clone());
                return Ok(v);
            }
        }
        Err("editor did not write a viewer snapshot".to_string())
    }
}

struct Bridge {
    root: PathBuf,
    editor: Option<Editor>,
}

impl Bridge {
    fn ensure_editor(&mut self) -> Result<&mut Editor, String> {
        let dead = match &mut self.editor {
            Some(ed) => !ed.alive(),
            None => true,
        };
        if dead {
            self.editor = Some(Editor::spawn(&self.root)?);
        }
        Ok(self.editor.as_mut().unwrap())
    }

    fn handle_post(&mut self, route: &str, body: &[u8]) -> Result<String, String> {
        let req: Value = serde_json::from_slice(body).unwrap_or(Value::Object(Default::default()));
        let cmds: Vec<String> = req
            .get("cmds")
            .and_then(|c| c.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let mut outs: Vec<String> = Vec::new();
        {
            let ed = self.ensure_editor()?;
            for c in &cmds {
                outs.push(ed.cmd(c));
            }
            if !outs.is_empty() {
                ed.invalidate();
            }
        }
        let ed = self.ensure_editor()?;
        if route == "/live/viewer" {
            let view = ed.snapshot_viewer()?;
            Ok(serde_json::json!({"out": outs.join("\n"), "view": view}).to_string())
        } else {
            let save = ed.snapshot()?;
            Ok(serde_json::json!({"out": outs.join("\n"), "save": save}).to_string())
        }
    }

    fn serve_static(&self, url_path: &str) -> Option<(Vec<u8>, &'static str)> {
        let rel = url_path.trim_start_matches('/');
        let rel = if rel.is_empty() { "workshop.html" } else { rel };
        // Normalize without escaping the tools root.
        let mut full = self.root.clone();
        for comp in Path::new(rel).components() {
            match comp {
                Component::Normal(os) => full.push(os),
                Component::CurDir => {}
                _ => return None,
            }
        }
        if !full.starts_with(&self.root) {
            return None;
        }
        let data = std::fs::read(&full).ok()?;
        let ctype = match full.extension().and_then(|e| e.to_str()) {
            Some("html") => "text/html; charset=utf-8",
            Some("json") => "application/json",
            Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
            _ => "application/octet-stream",
        };
        Some((data, ctype))
    }
}

fn send_response(stream: &mut TcpStream, code: u16, ctype: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {code} X\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_conn(mut stream: TcpStream, bridge: Arc<Mutex<Bridge>>) {
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .ok();
    // Read header block.
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 8192];
    let header_end;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => return,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if let Some(pos) = find_subseq(&buf, b"\r\n\r\n") {
                    header_end = pos + 4;
                    break;
                }
                if buf.len() > 65536 {
                    return;
                }
            }
            Err(_) => return,
        }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.lines();
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("/");
    let path = raw_path.split('?').next().unwrap_or("/");
    let mut content_length: usize = 0;
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            if k.trim().eq_ignore_ascii_case("Content-Length") {
                content_length = v.trim().parse().unwrap_or(0);
            }
        }
    }
    let mut body: Vec<u8> = buf[header_end..].to_vec();
    while body.len() < content_length {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => body.extend_from_slice(&chunk[..n]),
            Err(_) => break,
        }
    }
    body.truncate(content_length);

    match method {
        "GET" => {
            let b = bridge.lock().unwrap();
            match b.serve_static(path) {
                Some((data, ctype)) => send_response(&mut stream, 200, ctype, &data),
                None => send_response(&mut stream, 404, "application/json", b"{}"),
            }
        }
        "POST" if path == "/live/cmd" || path == "/live/viewer" => {
            let mut b = bridge.lock().unwrap();
            match b.handle_post(path, &body) {
                Ok(text) => send_response(&mut stream, 200, "application/json", text.as_bytes()),
                Err(e) => {
                    let msg = serde_json::json!({"error": e}).to_string();
                    send_response(&mut stream, 500, "application/json", msg.as_bytes());
                }
            }
        }
        _ => send_response(&mut stream, 404, "application/json", b"{}"),
    }
}

fn find_subseq(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let port: u16 = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(8765);
    let root = find_root();
    let bridge = Arc::new(Mutex::new(Bridge { root, editor: None }));
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("bind 8765 failed (bridge already running?)");
    println!("waken live bridge (rust) on http://127.0.0.1:{port}/workshop.html?live=1");
    for conn in listener.incoming() {
        match conn {
            Ok(stream) => {
                let b = Arc::clone(&bridge);
                std::thread::spawn(move || handle_conn(stream, b));
            }
            Err(e) => eprintln!("accept error: {e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_path_traversal_rejected() {
        let mut b = Bridge {
            root: PathBuf::from("tools"),
            editor: None,
        };
        assert!(b.serve_static("../secret.txt").is_none());
        assert!(b.serve_static("/../secret.txt").is_none());
        // normal missing file also None (no panic)
        assert!(b.serve_static("nope.html").is_none());
        b.editor = None;
    }

    #[test]
    fn find_subseq_basics() {
        assert_eq!(find_subseq(b"a\r\n\r\nb", b"\r\n\r\n"), Some(1));
        assert_eq!(find_subseq(b"abc", b"\r\n\r\n"), None);
    }
}
