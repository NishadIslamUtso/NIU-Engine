//! waken-godot: Rust GDExtension for the Godot editor/runtime (godot-rust).
//!
//! `WakenBridge` is a Node3D class written in Rust, loaded by Godot as a
//! native extension. It polls the Waken live bridge
//! (tools/bridge_server.py, 127.0.0.1:8765) over a raw TCP socket and
//! exposes the Rust engine's current tick via `get_tick()` / `poll_now()`.
//! This is the Rust-in-Godot layer: game/presentation code that belongs
//! with the simulation lives in Rust here, while Godot (forked source in
//! tools/godot-src, stock 4.3 binary in tools/godot) provides the editor
//! and renderer.

use godot::classes::{BaseMaterial3D, BoxMesh, INode3D, MeshInstance3D, Node3D, StandardMaterial3D, SurfaceTool};
use godot::prelude::*;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(GodotClass)]
#[class(base = Node3D)]
struct WakenBridge {
    base: Base<Node3D>,
    tick: i64,
    elapsed: f64,
    parcel_ids: std::collections::HashSet<i64>,
    fetch_slot: std::sync::Arc<std::sync::Mutex<Option<String>>>,
    fetch_busy: bool,
    last_view: String,
    stats_line: String,
    terrain_hash: String,
}

#[godot_api]
impl INode3D for WakenBridge {
    fn init(base: Base<Node3D>) -> Self {
        Self {
            base,
            tick: -1,
            elapsed: 0.0,
            parcel_ids: std::collections::HashSet::new(),
            fetch_slot: std::sync::Arc::new(std::sync::Mutex::new(None)),
            fetch_busy: false,
            last_view: String::new(),
            stats_line: String::new(),
            terrain_hash: String::new(),
        }
    }

    fn process(&mut self, _delta: f64) {
        if self.fetch_busy {
            let done = self.fetch_slot.lock().ok().and_then(|mut g| g.take());
            if let Some(text) = done {
                self.fetch_busy = false;
                if !text.is_empty() {
                    self.on_fetch_done(text);
                }
            }
        }
    }

    fn ready(&mut self) {
        godot_print!("[WakenBridge/rust] ready — polling Rust engine bridge 127.0.0.1:8765");
        self.poll_once();
    }

}

#[godot_api]
impl WakenBridge {
    /// Current engine tick as last polled (-1 until first successful poll).
    #[func]
    fn get_tick(&self) -> i64 {
        self.tick
    }

    /// Poll the bridge now; returns the engine tick (-1 on failure).
    #[func]
    fn poll_now(&mut self) -> i64 {
        self.poll_once();
        self.tick
    }

    /// Start an async viewer fetch on a thread. Returns false when a
    /// fetch is already in flight. Completion is processed in _process:
    /// terrain rebuilt in Rust when its hash changed, stats/last view
    /// stored for the shell (single sync path, never blocks a frame).
    #[func]
    fn start_fetch(&mut self, cmds: PackedStringArray) -> bool {
        if self.fetch_busy {
            return false;
        }
        self.fetch_busy = true;
        let slot = std::sync::Arc::clone(&self.fetch_slot);
        let list: Vec<String> = (0..cmds.len())
            .map(|i| cmds.get(i).map(|s| s.to_string()).unwrap_or_default())
            .collect();
        std::thread::spawn(move || {
            let body = serde_json::json!({"cmds": list}).to_string();
            let text = http_post("/live/viewer", &body).unwrap_or_default();
            if let Ok(mut g) = slot.lock() {
                *g = Some(text);
            }
        });
        true
    }

    /// Take the latest fetched snapshot JSON (clears the stored copy).
    #[func]
    fn take_view_json(&mut self) -> String {
        std::mem::take(&mut self.last_view)
    }

    #[func]
    fn is_busy(&self) -> bool {
        self.fetch_busy
    }

    #[func]
    fn get_stats(&self) -> String {
        self.stats_line.clone()
    }

    #[func]
    fn fetch_and_build_terrain(&mut self) -> i64 {
        let text = self.fetch_viewer();
        if text.is_empty() {
            return -1;
        }
        self.build_terrain(text)
    }

    /// Build (or rebuild) the faceted low-poly terrain mesh from a viewer
    /// snapshot JSON ({"view":{...}} wrapper or bare view object) as the
    /// child MeshInstance3D "RustTerrain". Returns triangle count,
    /// -1 on parse failure, -2 when the mesh commit failed.
    #[func]
    fn build_terrain(&mut self, json: String) -> i64 {
        let v: serde_json::Value = match serde_json::from_str(&json) {
            Ok(v) => v,
            Err(_) => return -1,
        };
        let view = v.get("view").unwrap_or(&v);
        let w = view.get("w").and_then(|x| x.as_i64()).unwrap_or(0);
        let h = view.get("h").and_then(|x| x.as_i64()).unwrap_or(0);
        let cells = match view.get("cells").and_then(|c| c.as_array()) {
            Some(c) => c.clone(),
            None => return -1,
        };
        if w < 2 || h < 2 {
            return -1;
        }
        let (w, h) = (w as usize, h as usize);
        let mut heights = vec![0f64; w * h];
        let mut waters = vec![0f64; w * h];
        let mut mats = vec![0u8; w * h];
        let mut dets = vec![0f64; w * h];
        for c in &cells {
            let a = match c.as_array() {
                Some(a) => a,
                None => continue,
            };
            if a.len() < 5 {
                continue;
            }
            let gx = a[0].as_i64().unwrap_or(-1);
            let gz = a[1].as_i64().unwrap_or(-1);
            if gx < 0 || gz < 0 || gx as usize >= w || gz as usize >= h {
                continue;
            }
            let i = gz as usize * w + gx as usize;
            heights[i] = a[2].as_f64().unwrap_or(0.0);
            waters[i] = a[3].as_f64().unwrap_or(0.0);
            mats[i] = a[4].as_i64().unwrap_or(0) as u8;
            dets[i] = a.get(5).and_then(|x| x.as_f64()).unwrap_or(0.0);
        }
        let vert = |gx: usize, gz: usize| Vector3 {
            x: gx as f32,
            y: heights[gz * w + gx] as f32,
            z: gz as f32,
        };
        let mut st = Gd::<SurfaceTool>::default();
        st.begin(godot::classes::mesh::PrimitiveType::TRIANGLES);
        let mut tris: i64 = 0;
        for gz in 0..h - 1 {
            for gx in 0..w - 1 {
                let i00 = gz * w + gx;
                let i11 = (gz + 1) * w + gx + 1;
                let ca = cell_color_rust(mats[i00], waters[i00], dets[i00]);
                let cb = cell_color_rust(mats[i11], waters[i11], dets[i11]);
                let v00 = vert(gx, gz);
                let v10 = vert(gx + 1, gz);
                let v01 = vert(gx, gz + 1);
                let v11 = vert(gx + 1, gz + 1);
                face_tri(&mut st, v00, v10, v11, ca);
                face_tri(&mut st, v00, v11, v01, cb);
                tris += 2;
                if waters[i00] > 0.03 || waters[i00 + 1] > 0.03 || waters[i00 + w] > 0.03 || waters[i00 + w + 1] > 0.03 {
                    let wc = Color { r: 0.30, g: 0.55, b: 0.90, a: 1.0 };
                    let mk = |dx: usize, dz: usize| {
                        let i = (gz + dz) * w + gx + dx;
                        Vector3 { x: (gx + dx) as f32, y: (heights[i] + waters[i] + 0.04) as f32, z: (gz + dz) as f32 }
                    };
                    face_tri(&mut st, mk(0, 0), mk(1, 0), mk(1, 1), wc);
                    face_tri(&mut st, mk(0, 0), mk(1, 1), mk(0, 1), wc);
                }
            }
        }
        let skirt_col = Color { r: 0.42, g: 0.33, b: 0.22, a: 1.0 };
        let bot = -2.5f32;
        for gx in 0..w - 1 {
            let a0 = vert(gx, 0);
            let a1 = vert(gx + 1, 0);
            face_tri(&mut st, a0, a1, Vector3 { x: a1.x, y: bot, z: a1.z }, skirt_col);
            face_tri(&mut st, a0, Vector3 { x: a1.x, y: bot, z: a1.z }, Vector3 { x: a0.x, y: bot, z: a0.z }, skirt_col);
            let b0 = vert(gx, h - 1);
            let b1 = vert(gx + 1, h - 1);
            face_tri(&mut st, b1, b0, Vector3 { x: b0.x, y: bot, z: b0.z }, skirt_col);
            face_tri(&mut st, b1, Vector3 { x: b0.x, y: bot, z: b0.z }, Vector3 { x: b1.x, y: bot, z: b1.z }, skirt_col);
        }
        for gz in 0..h - 1 {
            let l0 = vert(0, gz);
            let l1 = vert(0, gz + 1);
            face_tri(&mut st, l1, l0, Vector3 { x: l0.x, y: bot, z: l0.z }, skirt_col);
            face_tri(&mut st, l1, Vector3 { x: l0.x, y: bot, z: l0.z }, Vector3 { x: l1.x, y: bot, z: l1.z }, skirt_col);
            let r0 = vert(w - 1, gz);
            let r1 = vert(w - 1, gz + 1);
            face_tri(&mut st, r0, r1, Vector3 { x: r1.x, y: bot, z: r1.z }, skirt_col);
            face_tri(&mut st, r0, Vector3 { x: r1.x, y: bot, z: r1.z }, Vector3 { x: r0.x, y: bot, z: r0.z }, skirt_col);
        }
        let mesh = match st.commit() {
            Some(m) => m,
            None => return -2,
        };
        let mut mat = Gd::<StandardMaterial3D>::default();
        let mut mat_base = mat.clone().upcast::<BaseMaterial3D>();
        mat_base.set_flag(godot::classes::base_material_3d::Flags::ALBEDO_FROM_VERTEX_COLOR, true);
        mat_base.set_cull_mode(godot::classes::base_material_3d::CullMode::DISABLED);
        let mut base = self.base_mut();
        let mut node = match base.find_child("RustTerrain") {
            Some(n) => n.cast::<MeshInstance3D>(),
            None => {
                let mut mi = MeshInstance3D::new_alloc();
                mi.set_name("RustTerrain");
                base.add_child(&mi);
                mi
            }
        };
        node.set_material_override(&mat);
        node.set_mesh(&mesh);
        tris
    }

    /// Fetch viewer snapshot and rebuild Rust parcels from it.
    #[func]
    fn fetch_and_build_parcels(&mut self) -> i64 {
        let text = self.fetch_viewer();
        if text.is_empty() {
            return -1;
        }
        self.build_parcels(text)
    }

    /// Sync pooled parcel box nodes (children named "P{id}") to the
    /// snapshot's parcels array; stale nodes are freed. Buildings render
    /// as single boxes in this Rust slice (roof split comes later);
    /// parcels hotter than 700 K glow.
    #[func]
    fn build_parcels(&mut self, json: String) -> i64 {
        let v: serde_json::Value = match serde_json::from_str(&json) {
            Ok(v) => v,
            Err(_) => return -1,
        };
        let view = v.get("view").unwrap_or(&v);
        let rows = match view.get("parcels").and_then(|c| c.as_array()) {
            Some(c) => c.clone(),
            None => return -1,
        };
        // [id, x, y, z, sx, sy, sz, temp_k, fixed]
        let mut parsed: Vec<(i64, [f64; 3], [f64; 3], f64)> = Vec::new();
        for row in &rows {
            let a = match row.as_array() {
                Some(a) => a,
                None => continue,
            };
            if a.len() < 8 {
                continue;
            }
            let id = a[0].as_i64().unwrap_or(-1);
            if id < 0 {
                continue;
            }
            parsed.push((
                id,
                [
                    a[1].as_f64().unwrap_or(0.0),
                    a[2].as_f64().unwrap_or(0.0),
                    a[3].as_f64().unwrap_or(0.0),
                ],
                [
                    a[4].as_f64().unwrap_or(1.0).max(0.08),
                    a[5].as_f64().unwrap_or(1.0).max(0.08),
                    a[6].as_f64().unwrap_or(1.0).max(0.08),
                ],
                a[7].as_f64().unwrap_or(0.0),
            ));
        }
        let seen: std::collections::HashSet<i64> = parsed.iter().map(|p| p.0).collect();
        let stale: Vec<i64> = self.parcel_ids.difference(&seen).copied().collect();
        {
            let mut unit_box = Gd::<BoxMesh>::default();
            unit_box.set_size(Vector3 { x: 1.0, y: 1.0, z: 1.0 });
            let mat_norm = Gd::<StandardMaterial3D>::default();
            let mut mn_base = mat_norm.clone().upcast::<BaseMaterial3D>();
            mn_base.set_albedo(Color { r: 0.55, g: 0.42, b: 0.30, a: 1.0 });
            let mut mat_hot = Gd::<StandardMaterial3D>::default();
            let mut mh_base = mat_hot.clone().upcast::<BaseMaterial3D>();
            mh_base.set_albedo(Color { r: 0.95, g: 0.40, b: 0.10, a: 1.0 });
            let mut base = self.base_mut();
            for (id, pos, size, temp) in &parsed {
                let name = format!("P{id}");
                let mut node = match base.find_child(name.as_str()) {
                    Some(n) => n.cast::<MeshInstance3D>(),
                    None => {
                        let mut mi = MeshInstance3D::new_alloc();
                        mi.set_name(name.as_str());
                        mi.set_mesh(&unit_box);
                        base.add_child(&mi);
                        mi
                    }
                };
                node.set_material_override(if *temp > 700.0 { &mat_hot } else { &mat_norm });
                node.set_position(Vector3 { x: pos[0] as f32, y: pos[1] as f32, z: pos[2] as f32 });
                node.set_scale(Vector3 { x: size[0] as f32, y: size[1] as f32, z: size[2] as f32 });
            }
            for old in stale {
                if let Some(mut n) = base.find_child(format!("P{old}").as_str()) {
                    n.queue_free();
                }
            }
        }
        self.parcel_ids = seen;
        parsed.len() as i64
    }

    /// Fetch the compact viewer snapshot JSON ({"out":..., "view":{...}})
    /// from the bridge in Rust. Returns "" when the bridge is unreachable.
    #[func]
    fn fetch_viewer(&mut self) -> String {
        match http_post("/live/viewer", "{}") {
            Ok(resp) => {
                let key = "\"tick\":";
                if let Some(pos) = resp.rfind(key) {
                    let rest = resp[pos + key.len()..].trim_start();
                    let digits: String = rest
                        .chars()
                        .take_while(|c| c.is_ascii_digit() || *c == '-')
                        .collect();
                    if let Ok(t) = digits.parse::<i64>() {
                        self.tick = t;
                    }
                }
                resp
            }
            Err(e) => {
                godot_print!("[WakenBridge/rust] fetch_viewer failed: {e}");
                String::new()
            }
        }
    }
}

impl WakenBridge {
    fn on_fetch_done(&mut self, text: String) {
        let v: serde_json::Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(_) => return,
        };
        let view = v.get("view").unwrap_or(&v).clone();
        self.tick = view.get("tick").and_then(|t| t.as_i64()).unwrap_or(self.tick);
        let hash = view.get("hash").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if !hash.is_empty() && hash != self.terrain_hash && self.build_terrain(text.clone()) >= 0 {
            self.terrain_hash = hash;
        }
        let count = |k: &str| view.get(k).and_then(|t| t.as_array()).map(|a| a.len()).unwrap_or(0);
        let grains = count("grain_pts") / 3;
        self.stats_line = format!(
            "tick {} · {}x{} cells · {} villagers · {} parcels · {} organisms · {} grain pts",
            view.get("tick").and_then(|t| t.as_i64()).unwrap_or(-1),
            view.get("w").and_then(|t| t.as_i64()).unwrap_or(0),
            view.get("h").and_then(|t| t.as_i64()).unwrap_or(0),
            count("agents"),
            count("parcels"),
            count("organisms"),
            grains,
        );
        self.last_view = text;
    }

    fn poll_once(&mut self) {
        match poll_engine_tick() {
            Ok(t) => {
                if t != self.tick {
                    godot_print!("[WakenBridge/rust] engine tick {t}");
                }
                self.tick = t;
            }
            Err(e) => {
                godot_print!("[WakenBridge/rust] bridge unreachable: {e}");
            }
        }
    }
}

/// POST to the live bridge over a raw socket; returns the response body.
/// Polls use /live/viewer (71 KB float snapshot) rather than the full
/// bit-encoded save — Godot must never parse the save format directly.
fn poll_engine_tick() -> Result<i64, String> {
    let resp = http_post("/live/viewer", "{}")?;
    let key = "\"tick\":";
    let pos = resp.rfind(key).ok_or("no tick field in bridge response")? + key.len();
    let rest = resp[pos..].trim_start();
    let digits: String = rest
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '-')
        .collect();
    digits.parse::<i64>().map_err(|e| e.to_string())
}

fn cell_color_rust(mat: u8, water: f64, det: f64) -> Color {
    const MATS: [[f32; 3]; 5] = [
        [0.45, 0.36, 0.22],
        [0.62, 0.48, 0.34],
        [0.82, 0.72, 0.50],
        [0.50, 0.50, 0.53],
        [0.72, 0.64, 0.50],
    ];
    fn lerp3(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
        [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
    }
    let mut c = MATS[(mat as usize).min(4)];
    if water > 0.03 {
        c = lerp3(c, [0.55, 0.50, 0.38], 0.6);
    } else if det > 0.02 {
        c = lerp3(c, [0.35, 0.52, 0.26], (0.25 + det as f32).clamp(0.0, 0.75));
    }
    Color { r: c[0], g: c[1], b: c[2], a: 1.0 }
}

fn face_tri(st: &mut Gd<SurfaceTool>, a: Vector3, b: Vector3, c: Vector3, col: Color) {
    let ux = (b.x - a.x) as f64;
    let uy = (b.y - a.y) as f64;
    let uz = (b.z - a.z) as f64;
    let vx = (c.x - a.x) as f64;
    let vy = (c.y - a.y) as f64;
    let vz = (c.z - a.z) as f64;
    let mut n = Vector3 {
        x: (uy * vz - uz * vy) as f32,
        y: (uz * vx - ux * vz) as f32,
        z: (ux * vy - uy * vx) as f32,
    };
    let len = (n.x * n.x + n.y * n.y + n.z * n.z).sqrt();
    if len > 1e-9 {
        n.x /= len;
        n.y /= len;
        n.z /= len;
    }
    n.x = -n.x;
    n.y = -n.y;
    n.z = -n.z;
    st.set_color(col);
    st.set_normal(n);
    st.add_vertex(a);
    st.add_vertex(b);
    st.add_vertex(c);
}

fn http_post(path: &str, body: &str) -> Result<String, String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], 8765));
    let mut stream =
        TcpStream::connect_timeout(&addr, Duration::from_secs(10)).map_err(|e| e.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(15)))
        .map_err(|e| e.to_string())?;
    write!(
        stream,
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
    .map_err(|e| e.to_string())?;
    let mut resp = String::new();
    stream.read_to_string(&mut resp).map_err(|e| e.to_string())?;
    Ok(match resp.find("\r\n\r\n") {
        Some(i) => resp[i + 4..].to_string(),
        None => resp,
    })
}

struct WakenExtension;

#[gdextension]
unsafe impl ExtensionLibrary for WakenExtension {}
