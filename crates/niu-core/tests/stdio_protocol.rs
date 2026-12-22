//! Headless proof of the supervised stdio protocol (docs/NIU_PROTOCOL.md).
//! No frontend needed: spawn niu-core, drive it with JSON lines, and verify the
//! hello handshake, play/pause liveness, terrain-carrying scene snapshots,
//! weather_scrub + undo, and a save -> reset -> load round-trip whose bytes
//! replay identically from a fresh process on the same seed.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::time::{Duration, Instant};

struct Core {
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<std::process::ChildStdout>,
}

impl Core {
    fn spawn() -> Self {
        Self::spawn_with_env(&[])
    }

    fn spawn_with_env(envs: &[(&str, &str)]) -> Self {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_niu-core"));
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        // Chrono-feature builds import Chrono_core/Chrono_dem at process
        // start; make the vendored runtime dirs findable (no-op otherwise).
        let engine_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let extra = [
            engine_root.join("build/chrono-dem/bin"),
            engine_root.join("build/chrono-ninja/bin"),
            engine_root.join("tools/cuda-root/bin"),
        ]
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(";");
        let base = std::env::var("PATH").unwrap_or_default();
        cmd.env("PATH", format!("{};{}", extra, base));
        for (k, v) in envs { cmd.env(k, v); }
        let mut child = cmd.spawn().expect("spawn niu-core");
        let stdin = child.stdin.take().expect("child stdin");
        let stdout = BufReader::new(child.stdout.take().expect("child stdout"));
        Core { child, stdin: Some(stdin), stdout }
    }

    fn spawn_with_args(args: &[String]) -> Self {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_niu-core"));
        cmd.args(args);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let engine_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let extra = [
            engine_root.join("build/chrono-dem/bin"),
            engine_root.join("build/chrono-ninja/bin"),
            engine_root.join("tools/cuda-root/bin"),
        ]
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(";");
        let base = std::env::var("PATH").unwrap_or_default();
        cmd.env("PATH", format!("{};{}", extra, base));
        // Use fixed password for multiplayer tests
        cmd.env("NIU_NET_PASSWORD", "testtoken1234");
        cmd.env("NIU_NET_MAX_CLIENTS", "4");
        let mut child = cmd.spawn().expect("spawn niu-core with args");
        let stdin = child.stdin.take().expect("child stdin");
        let stdout = BufReader::new(child.stdout.take().expect("child stdout"));
        Core { child, stdin: Some(stdin), stdout }
    }

    fn call_raw(&mut self, raw: &str) -> serde_json::Value {
        let stdin = self.stdin.as_mut().expect("stdin open");
        writeln!(stdin, "{}", raw).expect("write request");
        stdin.flush().expect("flush request");
        let mut line = String::new();
        let n = self.stdout.read_line(&mut line).expect("read response");
        assert!(n > 0, "niu-core closed stdout");
        serde_json::from_str(line.trim()).expect("response is JSON")
    }

    /// Read a line from stdout without sending a request (for async server messages).
    fn read_line(&mut self) -> serde_json::Value {
        let mut line = String::new();
        let n = self.stdout.read_line(&mut line).expect("read response");
        assert!(n > 0, "niu-core closed stdout");
        serde_json::from_str(line.trim()).expect("response is JSON")
    }

    fn call(&mut self, req: serde_json::Value) -> serde_json::Value {
        self.call_raw(&req.to_string())
    }

    fn command(&mut self, command: &str) -> serde_json::Value {
        self.call(serde_json::json!({"type": "command", "command": command, "params": {}}))
    }

    fn shutdown(mut self) {
        drop(self.stdin.take()); // EOF ends the main loop; sim thread gets Shutdown.
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            match self.child.try_wait().expect("try_wait") {
                Some(_) => break,
                None if Instant::now() > deadline => {
                    let _ = self.child.kill();
                    break;
                }
                None => std::thread::sleep(Duration::from_millis(20)),
            }
        }
    }
}

fn tmp(name: &str) -> PathBuf {
    let p = std::env::temp_dir().join(format!("niu_protocol_{}_{}", std::process::id(), name));
    let _ = std::fs::remove_file(&p);
    p
}

fn water_sum(scene: &serde_json::Value) -> f64 {
    scene["terrain"]
        .as_array()
        .expect("terrain array")
        .iter()
        .map(|c| c["water"].as_f64().unwrap_or(0.0))
        .sum()
}

#[test]
fn stdio_protocol_end_to_end() {
    let save_a = tmp("a.json");
    let save_b = tmp("b.json");
    // Copy the fixture into temp (space-free path) so editor-command tokenization
    // of the scenario path is not part of what is being tested here.
    let fixture_src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/minimal.json");
    assert!(fixture_src.exists(), "scenario fixture missing: {:?}", fixture_src);
    let scenario = tmp("minimal.json");
    std::fs::copy(&fixture_src, &scenario).expect("copy fixture");

    let mut c = Core::spawn();

    // Handshake + liveness.
    let hello = c.call(serde_json::json!({"type": "hello"}));
    assert_eq!(hello["protocol"], 1);
    assert_eq!(hello["save_version"], 3);
    assert_eq!(hello["scene_version"], 4);
    assert!(hello["capabilities"].as_array().unwrap().iter().any(|x| x == "load_scene"));
    assert_eq!(c.call(serde_json::json!({"type": "ping"}))["type"], "pong");

    // Play/pause must answer with the new running state (regression guard:
    // they previously had no responder and the 100 ms wait killed the loop).
    let p = c.call(serde_json::json!({"type": "pause"}));
    assert_eq!(p["success"], true);
    assert_eq!(p["running"], false);
    let p = c.call(serde_json::json!({"type": "play"}));
    assert_eq!(p["success"], true);
    assert_eq!(p["running"], true);
    assert_eq!(c.call(serde_json::json!({"type": "pause"}))["running"], false);

    // Deterministic world from the shipped minimal scenario (4x3 cells).
    let r = c.command(&format!("scenario {}", scenario.display()));
    assert_eq!(r["success"], true, "{}", r);

    // weather_scrub tide: +0.5 m everywhere as one undoable transaction.
    let scene0 = c.call(serde_json::json!({"type": "scene"}));
    assert_eq!(scene0["terrain"].as_array().unwrap().len(), 12);
    let w0 = water_sum(&scene0);
    let w = c.command("weather_scrub tide=0.5");
    assert_eq!(w["success"], true, "{}", w);
    let scene1 = c.call(serde_json::json!({"type": "scene"}));
    let w1 = water_sum(&scene1);
    assert!((w1 - w0 - 6.0).abs() < 1e-9, "tide scrub should raise 12 cells by 0.5 m: {} -> {}", w0, w1);
    let u = c.command("undo");
    assert_eq!(u["success"], true, "{}", u);
    assert!(u["result"].as_str().unwrap_or("").contains("tide_scrub"), "{}", u);
    let scene2 = c.call(serde_json::json!({"type": "scene"}));
    assert!((water_sum(&scene2) - w0).abs() < 1e-12, "undo must restore pre-scrub water exactly");

    // Manual ticks, snapshot, save.
    let t = c.call(serde_json::json!({"type": "tick", "dt": 0.016, "steps": 5}));
    assert_eq!(t["success"], true, "{}", t);
    assert_eq!(t["ticks"], 5);
    let scene_a = c.call(serde_json::json!({"type": "scene"}));
    assert_eq!(scene_a["version"], 4);
    assert!(!scene_a["entities"].as_array().unwrap().is_empty());
    let s = c.call(serde_json::json!({"type": "save_scene", "path": save_a.to_string_lossy()}));
    assert_eq!(s["success"], true, "{}", s);

    // Garbage in -> error response, and the server survives.
    let e = c.call_raw("this is not json");
    assert_eq!(e["type"], "error");
    assert_eq!(c.call(serde_json::json!({"type": "status"}))["type"], "status");

    // Reset to an empty world, load the save back: scene must match exactly.
    assert_eq!(c.call(serde_json::json!({"type": "reset", "seed": 7}))["success"], true);
    let mid = c.call(serde_json::json!({"type": "scene"}));
    assert_eq!(mid["terrain"].as_array().unwrap().len(), 0);
    let l = c.call(serde_json::json!({"type": "load_scene", "path": save_a.to_string_lossy()}));
    assert_eq!(l["success"], true, "{}", l);
    let scene_b = c.call(serde_json::json!({"type": "scene"}));
    assert_eq!(scene_b["entities"], scene_a["entities"], "save/load round-trip changed entities");
    assert_eq!(scene_b["terrain"], scene_a["terrain"], "save/load round-trip changed terrain");
    c.shutdown();

    // Replay: a fresh process running the IDENTICAL input tape (paused manual
    // ticks only — auto-tick is wall-clock driven and excluded from the replay
    // contract, like every live engine loop) must produce identical save bytes.
    let mut c2 = Core::spawn();
    assert_eq!(c2.call(serde_json::json!({"type": "pause"}))["running"], false);
    let r = c2.command(&format!("scenario {}", scenario.display()));
    assert_eq!(r["success"], true, "{}", r);
    assert_eq!(c2.command("weather_scrub tide=0.5")["success"], true);
    assert_eq!(c2.command("undo")["success"], true);
    assert_eq!(c2.call(serde_json::json!({"type": "tick", "dt": 0.016, "steps": 5}))["success"], true);
    let s = c2.call(serde_json::json!({"type": "save_scene", "path": save_b.to_string_lossy()}));
    assert_eq!(s["success"], true, "{}", s);
    c2.shutdown();

    let bytes_a = std::fs::read(&save_a).expect("read save A");
    let bytes_b = std::fs::read(&save_b).expect("read save B");
    assert!(!bytes_a.is_empty());
    // Structural replay equivalence first (clearer failures), then the strict
    // guarantee: cross-process replay is bit-identical since the 2026-12-13
    // determinism sweep removed every HashMap/HashSet from tick paths
    // (ordered BTreeMap/BTreeSet iteration everywhere).
    let a: serde_json::Value = serde_json::from_slice(&bytes_a).expect("save A parses");
    let b: serde_json::Value = serde_json::from_slice(&bytes_b).expect("save B parses");
    assert_eq!(a["save_version"], b["save_version"]);
    assert_eq!(a["seed"], b["seed"]);
    assert_eq!(a["tick"], b["tick"], "replay tick counters diverged");
    assert_eq!(a["cells"].as_array().unwrap().len(), b["cells"].as_array().unwrap().len());
    assert_eq!(a["agents"].as_array().unwrap().len(), b["agents"].as_array().unwrap().len());
    assert_eq!(a["organisms"].as_array().unwrap().len(), b["organisms"].as_array().unwrap().len());
    if bytes_a != bytes_b {
        let n = bytes_a.len().min(bytes_b.len());
        let i = bytes_a.iter().zip(bytes_b.iter()).position(|(x, y)| x != y).unwrap_or(n);
        let lo = i.saturating_sub(60);
        let hi = (i + 60).min(n);
        panic!(
            "cross-process replay diverged at byte {} ({} vs {} bytes)\nA: ...{}\nB: ...{}",
            i, bytes_a.len(), bytes_b.len(),
            String::from_utf8_lossy(&bytes_a[lo..hi]),
            String::from_utf8_lossy(&bytes_b[lo..hi])
        );
    }

    let _ = std::fs::remove_file(&save_a);
    let _ = std::fs::remove_file(&save_b);
    let _ = std::fs::remove_file(&scenario);
}

#[test]
fn data_plugins_expand_commands() {
    // A data plugin pack in a temp plugins root: `raise2` expands to the
    // core `raise` editor command. No core code changes involved.
    let root = tmp("plugins");
    let dir = root.join("testpack");
    std::fs::create_dir_all(&dir).expect("plugin dir");
    std::fs::write(
        dir.join("plugin.json"),
        r#"{"name":"testpack","version":"1","description":"test pack","commands":[{"name":"raise2","expand":"raise {args}"}]}"#,
    ).expect("manifest");

    let fixture_src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/minimal.json");
    let scenario = tmp("minimal_plugins.json");
    std::fs::copy(&fixture_src, &scenario).expect("copy fixture");

    let root_s = root.to_string_lossy().to_string();
    let mut c = Core::spawn_with_env(&[("NIU_PLUGINS_DIR", &root_s)]);

    // hello advertises the plugin command alongside built-ins.
    let hello = c.call(serde_json::json!({"type": "hello"}));
    assert!(hello["capabilities"].as_array().unwrap().iter().any(|x| x == "raise2"), "{}", hello);

    // `plugins` listing command.
    let l = c.command("plugins");
    assert_eq!(l["success"], true, "{}", l);
    let arr = l["result"].as_array().expect("plugins array");
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["name"], "testpack");

    // Plugin command drives the world through the core editor language.
    assert_eq!(c.call(serde_json::json!({"type": "pause"}))["running"], false);
    assert_eq!(c.command(&format!("scenario {}", scenario.display()))["success"], true);
    let before = c.call(serde_json::json!({"type": "scene"}));
    let h0 = before["terrain"].as_array().unwrap().iter()
        .find(|c| c["gx"] == 0 && c["gz"] == 0).expect("cell 0,0")["height"].as_f64().unwrap();
    let r = c.command("raise2 0 0 2.0");
    assert_eq!(r["success"], true, "{}", r);
    let after = c.call(serde_json::json!({"type": "scene"}));
    let h1 = after["terrain"].as_array().unwrap().iter()
        .find(|c| c["gx"] == 0 && c["gz"] == 0).expect("cell 0,0")["height"].as_f64().unwrap();
    assert!((h1 - (h0 + 2.0)).abs() < 1e-9, "raise2 should raise cell (0,0) by 2.0: {} -> {}", h0, h1);
    c.shutdown();

    let _ = std::fs::remove_dir_all(&root);
    let _ = std::fs::remove_file(&scenario);
}

#[test]
fn code_plugins_wasm_and_native_expand() {
    // Shipped example code plugins (engine/plugins/example-wasm,
    // example-native) expand through the real loader: WASM inside its
    // fuel-capped sandbox, native via the C ABI. Skips (with a note) when
    // the built artifacts are absent, e.g. a fresh source checkout.
    let plugins_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins");
    let wasm_artifact = plugins_root.join("example-wasm/plugin.wasm");
    let native_artifact = plugins_root.join("example-native/plugin.dll");
    if !wasm_artifact.exists() || !native_artifact.exists() {
        eprintln!(
            "code plugin artifacts missing ({:?}, {:?}); skipping — see engine/plugins/README.md for how to build them",
            wasm_artifact, native_artifact
        );
        return;
    }

    let fixture_src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/minimal.json");
    let scenario = tmp("minimal_code_plugins.json");
    std::fs::copy(&fixture_src, &scenario).expect("copy fixture");

    let root_s = plugins_root.to_string_lossy().to_string();
    let mut c = Core::spawn_with_env(&[("NIU_PLUGINS_DIR", &root_s)]);

    let hello = c.call(serde_json::json!({"type": "hello"}));
    let caps = hello["capabilities"].as_array().unwrap();
    assert!(caps.iter().any(|x| x == "wasm_raise"), "wasm_raise not advertised: {}", hello);
    assert!(caps.iter().any(|x| x == "native_flatten"), "native_flatten not advertised: {}", hello);

    let l = c.command("plugins");
    assert_eq!(l["success"], true, "{}", l);
    let names: Vec<&str> = l["result"].as_array().unwrap().iter().filter_map(|p| p["name"].as_str()).collect();
    assert!(names.contains(&"example-wasm-pack"), "listing missing wasm pack: {:?}", names);
    assert!(names.contains(&"example-native-pack"), "listing missing native pack: {:?}", names);

    assert_eq!(c.call(serde_json::json!({"type": "pause"}))["running"], false);
    assert_eq!(c.command(&format!("scenario {}", scenario.display()))["success"], true);

    let height00 = |c: &mut Core| -> f64 {
        let s = c.call(serde_json::json!({"type": "scene"}));
        s["terrain"].as_array().unwrap().iter()
            .find(|c| c["gx"] == 0 && c["gz"] == 0).expect("cell 0,0")["height"].as_f64().unwrap()
    };

    let h0 = height00(&mut c);
    // WASM plugin: wasm_raise 0 0 -> raise 0 0 0.5
    let r = c.command("wasm_raise 0 0");
    assert_eq!(r["success"], true, "wasm_raise failed: {}", r);
    let h1 = height00(&mut c);
    assert!((h1 - (h0 + 0.5)).abs() < 1e-9, "wasm_raise should add 0.5: {} -> {}", h0, h1);

    // Native plugin: native_flatten 0 0 1 -> flatten 0 0 1 0.25 (absolute height)
    let r = c.command("native_flatten 0 0 1");
    assert_eq!(r["success"], true, "native_flatten failed: {}", r);
    let h2 = height00(&mut c);
    assert!((h2 - 0.25).abs() < 1e-9, "native_flatten should set height 0.25, got {}", h2);

    // Native raise stacks on the flattened height.
    let r = c.command("native_raise 0 0");
    assert_eq!(r["success"], true, "native_raise failed: {}", r);
    let h3 = height00(&mut c);
    assert!((h3 - (h2 + 0.5)).abs() < 1e-9, "native_raise should add 0.5: {} -> {}", h2, h3);
    c.shutdown();

    let _ = std::fs::remove_file(&scenario);
}

#[test]
fn script_define_attach_and_tick() {
    // Per-entity script tick over the wire (2026-12-14): script_define
    // registers a hover script in core; attach_script binds it; ticks
    // run it with {self} substituted so the parcel climbs.
    let mut c = Core::spawn();
    let _ = c.call(serde_json::json!({ "type": "pause" }));
    let r = c.command("apply_editor_command spawn_entity kind=sphere dynamic=1 name=scripted_wire x=0 y=2 z=0");
    assert_eq!(r["success"], true, "spawn failed: {}", r);
    let scene = c.call(serde_json::json!({ "type": "scene" }));
    let ent = scene["entities"].as_array().unwrap().iter().find(|e| e["name"] == "scripted_wire").expect("scripted entity");
    let id = ent["id"].as_str().unwrap().to_string();
    let y0 = ent["position"][1].as_f64().unwrap();
    let r = c.call(serde_json::json!({
        "type": "script_define",
        "name": "hover_wire",
        "lines": ["apply_editor_command set_velocity id={self} vx=0 vy=1.5 vz=0"]
    }));
    assert_eq!(r["success"], true, "script_define failed: {}", r);
    let r = c.command(&format!("apply_editor_command attach_script id={} name=hover_wire", id));
    assert_eq!(r["success"], true, "attach failed: {}", r);
    let r = c.command("apply_editor_command list_scripts");
    assert!(r["result"].as_str().unwrap_or("").contains("hover_wire"), "list_scripts: {}", r);
    let _ = c.call(serde_json::json!({ "type": "tick", "dt": 0.016, "steps": 40 }));
    let scene = c.call(serde_json::json!({ "type": "scene" }));
    let ent = scene["entities"].as_array().unwrap().iter().find(|e| e["name"] == "scripted_wire").unwrap();
    let y1 = ent["position"][1].as_f64().unwrap();
    assert!(y1 > y0, "scripted parcel should climb under per-tick script: {} -> {}", y0, y1);
    c.shutdown();
}

#[cfg(feature = "chrono")]
#[test]
fn chrono_and_dem_step_inside_tick() {
    // Chrono rigid + DEM inside the niu-core tick (MSVC + chrono feature
    // build only): chrono_on makes parcel motion Chrono-owned; dem_on
    // seeds GPU grains that step with every tick and write back.
    // NOTE: must run with --release: the Chrono DLLs are release-CRT
    // builds; a debug-CRT host exe crashes inside the Chrono heap.
    if cfg!(debug_assertions) {
        eprintln!("chrono_and_dem_step_inside_tick: skipped in debug profile (release CRT required)");
        return;
    }
    let fixture_src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/minimal.json");
    assert!(fixture_src.exists(), "scenario fixture missing: {:?}", fixture_src);
    let scenario = tmp("minimal_chrono.json");
    std::fs::copy(&fixture_src, &scenario).expect("copy fixture");
    let engine_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dll_path = [
        engine_root.join("build/chrono-dem/bin"),
        engine_root.join("build/chrono-ninja/bin"),
        engine_root.join("tools/cuda-root/bin"),
    ]
    .iter()
    .map(|p| p.to_string_lossy().into_owned())
    .collect::<Vec<_>>()
    .join(";");
    let base_path = std::env::var("PATH").unwrap_or_default();
    let mut c = Core::spawn_with_env(&[("PATH", &format!("{};{}", dll_path, base_path))]);
    let _ = c.call(serde_json::json!({ "type": "pause" }));
    let r = c.command("apply_editor_command spawn_entity kind=sphere dynamic=1 name=chrono_faller x=0 y=3 z=0");
    assert_eq!(r["success"], true, "spawn failed: {}", r);
    let r = c.command("chrono_on");
    assert_eq!(r["success"], true, "chrono_on failed: {}", r);
    let _ = c.call(serde_json::json!({ "type": "tick", "dt": 0.016, "steps": 90 }));
    let scene = c.call(serde_json::json!({ "type": "scene" }));
    let ent = scene["entities"].as_array().unwrap().iter().find(|e| e["name"] == "chrono_faller").expect("faller in scene");
    let y = ent["position"][1].as_f64().unwrap();
    assert!(y < 2.9, "chrono faller should have fallen from y=3, got {}", y);
    let r = c.command("chrono_status");
    assert!(r["result"].as_str().unwrap_or("").contains("tracked"), "chrono_status: {}", r);
    let r = c.command("dem_on");
    assert_eq!(r["success"], true, "dem_on failed: {}", r);
    let _ = c.call(serde_json::json!({ "type": "tick", "dt": 0.016, "steps": 20 }));
    let r = c.command("dem_status");
    assert!(r["result"].as_str().unwrap_or("").contains("grains"), "dem_status: {}", r);
    let r = c.command("dem_off");
    assert_eq!(r["success"], true, "dem_off failed: {}", r);
    let r = c.command("chrono_off");
    assert_eq!(r["success"], true, "chrono_off failed: {}", r);
    c.shutdown();
    let _ = std::fs::remove_file(&scenario);
}

#[test]
fn multiplayer_host_and_clients_share_one_world() {
    // In-core multiplayer transport: --net-host serves the same JSON-lines
    // protocol over TCP; --net-connect clients forward to it. Two clients
    // plus the host itself must all see one shared world.
    let port = {
        let l = std::net::TcpListener::bind("127.0.0.1:0").expect("bind probe");
        let p = l.local_addr().unwrap().port();
        drop(l);
        p
    };
    let addr = format!("127.0.0.1:{}", port);
    let mut host = Core::spawn_with_args(&[format!("--net-host={}", addr)]);
    let hello = host.call(serde_json::json!({ "type": "hello" }));
    let caps = hello["capabilities"].as_array().unwrap();
    assert!(caps.iter().any(|x| x == "multiplayer_host"), "host caps: {}", hello);
    let _ = host.call(serde_json::json!({ "type": "pause" }));

    let mut client1 = Core::spawn_with_args(&[format!("--net-connect={}", addr)]);
    // Handle auth flow: client1 connects, gets mp_auth_required first
    let auth_required = client1.read_line(); // read mp_auth_required
    assert_eq!(auth_required["type"], "mp_auth_required", "expected mp_auth_required: {}", auth_required);
    let hello1 = client1.call(serde_json::json!({ "type": "hello" }));
    let caps1 = hello1["capabilities"].as_array().unwrap();
    assert!(caps1.iter().any(|x| x == "multiplayer"), "client caps: {}", hello1);
    // Now authenticate
    let auth_resp = client1.call(serde_json::json!({
        "type": "mp_auth",
        "token": "testtoken1234"
    }));
    assert_eq!(auth_resp["type"], "mp_welcome", "auth failed: {}", auth_resp);
    // Read mp_sync
    let _sync = client1.read_line();
    let r = client1.command("apply_editor_command spawn_entity kind=barrel name=net_probe_barrel x=0 z=0");
    assert_eq!(r["success"], true, "client1 spawn failed: {}", r);
    assert_eq!(r["success"], true, "client1 spawn failed: {}", r);

    // A second, independent client sees the first client's entity.
    let mut client2 = Core::spawn_with_args(&[format!("--net-connect={}", addr)]);
    let auth_required2 = client2.call_raw("{}"); // read mp_auth_required
    assert_eq!(auth_required2["type"], "mp_auth_required", "expected mp_auth_required: {}", auth_required2);
    let hello2 = client2.call(serde_json::json!({ "type": "hello" }));
    let caps2 = hello2["capabilities"].as_array().unwrap();
    assert!(caps2.iter().any(|x| x == "multiplayer"), "client2 caps: {}", hello2);
    let auth_resp2 = client2.call(serde_json::json!({
        "type": "mp_auth",
        "token": "testtoken1234"
    }));
    assert_eq!(auth_resp2["type"], "mp_welcome", "auth failed: {}", auth_resp2);
    let _sync2 = client2.call_raw("{}");
    let scene2 = client2.call(serde_json::json!({ "type": "scene" }));
    assert!(
        (scene2["entities"].as_array().unwrap()).iter().any(|e| e["name"] == "net_probe_barrel"),
        "client2 does not see client1 entity: {}",
        serde_json::to_string(&scene2).unwrap().chars().take(400).collect::<String>()
    );
    // And the host's own local stdio sees it too (one world, not copies).
    let scene_h = host.call(serde_json::json!({ "type": "scene" }));
    assert!(
        (scene_h["entities"].as_array().unwrap()).iter().any(|e| e["name"] == "net_probe_barrel"),
        "host does not see client entity"
    );
    client1.shutdown();
    client2.shutdown();
    host.shutdown();
}
