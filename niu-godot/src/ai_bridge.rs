//! Zero-dependency local HTTP/JSON AI Agent RPC bridge bound to 127.0.0.1.
//!
//! Incoming requests are pushed onto an `mpsc` channel so the Godot main thread
//! executes simulation, camera, editor, and Vulkan screenshot requests safely
//! with zero cross-thread access to Godot scene nodes or Flecs.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::Duration;

#[derive(Debug)]
pub struct AiRequest {
    pub method: String,
    pub path: String,
    pub query: String,
    pub body: String,
    reply_tx: Sender<(u16, String)>,
}

pub struct AiBridge {
    pub port: u16,
    rx: Receiver<AiRequest>,
    pending: std::collections::BTreeMap<u64, Sender<(u16, String)>>,
    next_id: u64,
}

impl AiBridge {
    pub fn start(port: u16) -> Result<Self, String> {
        let addr = format!("127.0.0.1:{}", port);
        let listener = TcpListener::bind(&addr).map_err(|e| format!("bind {} failed: {}", addr, e))?;
        let actual_port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
        let (tx, rx) = mpsc::channel::<AiRequest>();

        thread::Builder::new()
            .name("niu-ai-bridge".into())
            .spawn(move || {
                for incoming in listener.incoming() {
                    let Ok(stream) = incoming else { continue };
                    let req_tx = tx.clone();
                    thread::spawn(move || handle_tcp(stream, req_tx));
                }
            })
            .map_err(|e| format!("spawn ai bridge thread failed: {}", e))?;

        Ok(Self {
            port: actual_port,
            rx,
            pending: std::collections::BTreeMap::new(),
            next_id: 1,
        })
    }

    /// Pop the next queued HTTP request without blocking the Godot render loop.
    pub fn poll(&mut self) -> Option<(u64, String, String, String, String)> {
        let req = self.rx.try_recv().ok()?;
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        self.pending.insert(id, req.reply_tx);
        Some((id, req.method, req.path, req.query, req.body))
    }

    /// Send HTTP response for a previously polled request id.
    pub fn reply(&mut self, id: u64, status: u16, json_body: String) {
        if let Some(tx) = self.pending.remove(&id) {
            let _ = tx.send((status, json_body));
        }
    }
}

fn handle_tcp(mut stream: TcpStream, req_tx: Sender<AiRequest>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return;
    }
    let parts: Vec<&str> = request_line.trim().split_whitespace().collect();
    if parts.len() < 2 {
        write_http(&mut stream, 400, r#"{"ok":false,"error":"bad request line"}"#);
        return;
    }
    let method = parts[0].to_uppercase();
    let full_target = parts[1];
    let (path, query) = match full_target.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (full_target.to_string(), String::new()),
    };

    let mut content_len: usize = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse::<usize>().unwrap_or(0).min(8 * 1024 * 1024);
            }
        }
    }

    if method == "OPTIONS" {
        write_http(&mut stream, 200, r#"{"ok":true}"#);
        return;
    }

    let mut body = String::new();
    if content_len > 0 {
        let mut buf = vec![0u8; content_len];
        if reader.read_exact(&mut buf).is_ok() {
            body = String::from_utf8_lossy(&buf).to_string();
        }
    }

    let (reply_tx, reply_rx) = mpsc::channel::<(u16, String)>();
    if req_tx
        .send(AiRequest {
            method,
            path,
            query,
            body,
            reply_tx,
        })
        .is_err()
    {
        write_http(&mut stream, 503, r#"{"ok":false,"error":"engine shutting down"}"#);
        return;
    }

    match reply_rx.recv_timeout(Duration::from_secs(20)) {
        Ok((status, json)) => write_http(&mut stream, status, &json),
        Err(_) => write_http(&mut stream, 504, r#"{"ok":false,"error":"engine main thread timeout"}"#),
    }
}

fn write_http(stream: &mut TcpStream, status: u16, json: &str) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "OK",
    };
    let bytes = json.as_bytes();
    let header = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n",
        status,
        reason,
        bytes.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(bytes);
    let _ = stream.flush();
}
