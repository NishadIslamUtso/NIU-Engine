//! Clean-slate Godot 4.4.1 GDExtension hosting the authoritative NIU
//! real-physics / chemistry / biology / NPC simulation core on a dedicated
//! Rust background worker thread with immutable double-buffered snapshots.
//!
//! Architectural invariant:
//! - Godot is strictly the renderer, audio host, input handler, and editor UI.
//! - `waken-core` (Flecs ECS) + native C++/CUDA solvers (Project Chrono NSC,
//!   Project Chrono DEM Hertz-Mindlin SMC/CUDA, Chrono::FSI::SPH CUDA,
//!   Cantera 3.2.0, Reaktoro 2.13.0) are the sole source of physical truth in
//!   real SI units (m, kg, s, K, Pa, J, mol).
//! - Godot's render thread never blocks on `world.tick_all()`.

mod ai_bridge;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender, SyncSender};
use std::sync::{Arc, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use godot::classes::{INode, Node};
use godot::prelude::*;

use waken_core::{apply_editor_command, EntityId, EntitySnapshot, World};

use ai_bridge::AiBridge;

struct NiuExtension;

#[gdextension]
unsafe impl ExtensionLibrary for NiuExtension {}

fn find_engine_root() -> PathBuf {
    let mut starts: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            starts.push(dir.to_path_buf());
        }
    }
    for s in starts {
        let mut cur = s.as_path();
        for _ in 0..6 {
            if cur.join("data").join("grand_village_150km2.json").exists() {
                return cur.to_path_buf();
            }
            match cur.parent() {
                Some(p) => cur = p,
                None => break,
            }
        }
    }
    PathBuf::from(".")
}

fn load_registries(world: &mut World, engine_root: &Path) {
    let data_dir = engine_root.join("data");
    if !data_dir.exists() {
        return;
    }
    let try_load = |name: &str, f: &mut dyn FnMut(&str) -> Result<(), String>| {
        let p = data_dir.join(name);
        if p.exists() {
            match fs::read_to_string(&p) {
                Ok(text) => {
                    if let Err(e) = f(&text) {
                        eprintln!("[niu-godot] failed to load {}: {}", p.display(), e);
                    }
                }
                Err(e) => eprintln!("[niu-godot] failed to read {}: {}", p.display(), e),
            }
        }
    };
    if world.disorders_data.is_none() {
        try_load("disorders.json", &mut |t| world.load_disorders_json(t));
    }
    if world.dialogue_data.is_none() {
        try_load("dialogue.json", &mut |t| world.load_dialogue_json(t));
    }
    if world.skill_tree_data.is_none() {
        try_load("skill_tree.json", &mut |t| world.load_skill_tree_json(t));
    }
    let sp_prof = data_dir.join("species_profiles.json");
    if sp_prof.exists() {
        if let Ok(text) = fs::read_to_string(&sp_prof) {
            let _ = world.load_species_profiles_json(&text);
        }
    }
    try_load("materials_extended.json", &mut |t| world.load_materials_json(t));
    try_load("species.json", &mut |t| world.load_species_json(t));
    try_load("recipes.json", &mut |t| world.load_recipes_json(t));
}

fn terrain_bounds(world: &World) -> (f64, f64, f64, f64, f64) {
    let snap = world.terrain_snapshot();
    if snap.is_empty() {
        return (0.0, 0.0, 64.0, 64.0, 0.0);
    }
    let cs = world.cell_size_m.max(1.0);
    let mut min_x = f64::MAX;
    let mut max_x = f64::MIN;
    let mut min_z = f64::MAX;
    let mut max_z = f64::MIN;
    let mut sum_h = 0.0;
    for c in &snap {
        let wx = (c.gx as f64 + 0.5) * cs;
        let wz = (c.gz as f64 + 0.5) * cs;
        min_x = min_x.min(wx);
        max_x = max_x.max(wx);
        min_z = min_z.min(wz);
        max_z = max_z.max(wz);
        sum_h += c.height;
    }
    let cx = (min_x + max_x) * 0.5;
    let cz = (min_z + max_z) * 0.5;
    let sx = (max_x - min_x + cs).max(8.0);
    let sz = (max_z - min_z + cs).max(8.0);
    let gy = sum_h / snap.len() as f64;
    (cx, cz, sx, sz, gy)
}

fn command_dirties_terrain(cmd: &str) -> bool {
    let head = cmd.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
    matches!(
        head.as_str(),
        "raise"
            | "lower"
            | "dig"
            | "flatten"
            | "smooth"
            | "paint"
            | "water"
            | "pour"
            | "pollute"
            | "terrace"
            | "erode_hydraulic"
            | "expand_terrain"
            | "climate"
            | "undo"
            | "redo"
    )
}

fn gri30_path(engine_root: &Path) -> String {
    let candidate = engine_root.join("build").join("cantera-install").join("data").join("gri30.yaml");
    if candidate.exists() {
        return candidate.to_string_lossy().into_owned();
    }
    engine_root
        .join("tools")
        .join("conda-envs")
        .join("reaktoro-build")
        .join("Lib")
        .join("site-packages")
        .join("cantera")
        .join("data")
        .join("gri30.yaml")
        .to_string_lossy()
        .into_owned()
}

struct TerrainGridSnapshot {
    ok: bool,
    width: usize,
    depth: usize,
    origin_x: i64,
    origin_z: i64,
    cell_size_m: f64,
    water_level: f64,
    has_water: bool,
    heights: Vec<f32>,
    materials: Vec<u8>,
    moisture: Vec<f32>,
    heat: Vec<f32>,
    pollution: Vec<f32>,
}

impl TerrainGridSnapshot {
    fn empty() -> Self {
        Self {
            ok: false,
            width: 0,
            depth: 0,
            origin_x: 0,
            origin_z: 0,
            cell_size_m: 1.0,
            water_level: -0.5,
            has_water: false,
            heights: Vec::new(),
            materials: Vec::new(),
            moisture: Vec::new(),
            heat: Vec::new(),
            pollution: Vec::new(),
        }
    }

    fn from_world(world: &World) -> (Self, usize, f64, f64) {
        let cells = world.terrain_snapshot();
        if cells.is_empty() {
            return (Self::empty(), 0, 0.0, 0.0);
        }
        let cs = world.cell_size_m.max(1.0);
        let cell_area = cs * cs;
        let mut min_gx = i32::MAX;
        let mut max_gx = i32::MIN;
        let mut min_gz = i32::MAX;
        let mut max_gz = i32::MIN;
        for c in &cells {
            min_gx = min_gx.min(c.gx);
            max_gx = max_gx.max(c.gx);
            min_gz = min_gz.min(c.gz);
            max_gz = max_gz.max(c.gz);
        }
        let width = (max_gx - min_gx + 1) as usize;
        let depth = (max_gz - min_gz + 1) as usize;
        let n = width * depth;

        let mut heights = vec![0.0f32; n];
        let mut materials = vec![0u8; n];
        let mut moisture = vec![0.0f32; n];
        let mut heat = vec![0.0f32; n];
        let mut pollution = vec![0.0f32; n];

        let mut min_h = f64::INFINITY;
        let mut basin_sum = 0.0f64;
        let mut basin_count = 0usize;
        let mut wet_count = 0usize;
        let mut total_water_m3 = 0.0f64;
        let mut total_pollution = 0.0f64;

        for c in &cells {
            let idx = (c.gz - min_gz) as usize * width + (c.gx - min_gx) as usize;
            heights[idx] = c.height as f32;
            materials[idx] = c.material;
            moisture[idx] = c.water.clamp(0.0, 1.0) as f32;
            heat[idx] = c.heat as f32;
            pollution[idx] = c.pollution as f32;
            if c.height < min_h {
                min_h = c.height;
            }
            if c.water > 0.0 {
                total_water_m3 += c.water * cell_area;
            }
            if c.pollution > 0.0 {
                total_pollution += c.pollution;
            }
            if c.water > 0.05 {
                wet_count += 1;
                if c.height <= 0.25 {
                    basin_sum += (c.height + c.water.min(0.35)).min(0.18);
                    basin_count += 1;
                }
            }
        }
        let has_water = wet_count > 0 || basin_count > 0;
        let water_level = if has_water {
            if min_h < -0.5 {
                -0.35
            } else if basin_count > 0 {
                basin_sum / basin_count as f64
            } else {
                min_h + 0.35
            }
        } else if min_h.is_finite() {
            min_h - 0.5
        } else {
            -0.5
        };

        let snap = Self {
            ok: true,
            width,
            depth,
            origin_x: min_gx as i64,
            origin_z: min_gz as i64,
            cell_size_m: cs,
            water_level,
            has_water,
            heights,
            materials,
            moisture,
            heat,
            pollution,
        };
        (snap, cells.len(), total_water_m3, total_pollution)
    }
}

struct EventSnapshot {
    id: i64,
    tick: i64,
    kind: String,
    text: String,
    cause_id: i64,
}

struct WorldSnapshot {
    gen: u64,
    terrain_gen: u64,
    tick: i64,
    last_tick_ms: f64,
    day_length_irl_sec: f64,
    ticks_per_day: i64,
    cell_size_m: f64,
    entity_count: i64,
    parcel_count: i64,
    terrain_cells: i64,
    total_parcel_mass_kg: f64,
    total_water_m3: f64,
    total_pollution: f64,
    event_count: i64,
    chrono_active: bool,
    chrono_last_ms: f64,
    sph_active: bool,
    sph_last_ms: f64,
    dem_active: bool,
    dem_last_ms: f64,
    dem_backend: String,
    entities: Vec<EntitySnapshot>,
    events: Vec<EventSnapshot>,
    terrain: Arc<TerrainGridSnapshot>,
}

struct LoadReply {
    ok: bool,
    path: String,
    error: String,
    tick: i64,
    entity_count: i64,
    terrain_cells: i64,
    cell_size_m: f64,
}

struct CmdReply {
    ok: bool,
    output: String,
    error: String,
    terrain_dirty: bool,
}

struct EntityDetailReply {
    ok: bool,
    error: String,
    id: String,
    name: String,
    entity_type: String,
    model: String,
    position: [f32; 3],
    rotation: [f32; 3],
    scale: [f32; 3],
    mass_kg: f64,
    health: f64,
    age: f64,
    job: String,
    activity: String,
    org_height_m: f64,
    org_sick: f64,
    env_water: f64,
    env_temp_c: f64,
    env_pollution: f64,
    env_ph: f64,
    emotions_raw: String,
    bodily_raw: String,
    regulation_raw: String,
}

enum SimCmd {
    LoadScenario { path: String, reply: SyncSender<LoadReply> },
    ResetWorld { reply: SyncSender<bool> },
    StepTicks { n: usize, dt: f64, reply: SyncSender<i64> },
    RunCommand { cmd: String, reply: SyncSender<CmdReply> },
    GetEntityDetail { id: String, reply: SyncSender<EntityDetailReply> },
    SaveWorld { path: String, reply: SyncSender<Result<String, String>> },
    LoadSavedWorld { path: String, reply: SyncSender<Result<i64, String>> },
    SetDayTimeFrac { frac: f64 },
    Wake,
    Shutdown,
}

struct SimWorkerState {
    engine_root: PathBuf,
    world: World,
    last_scenario_path: String,
    fixed_dt: f64,
    last_tick_ms: f64,
    gen: u64,
    terrain_gen: u64,
    terrain: Arc<TerrainGridSnapshot>,
    terrain_cells: usize,
    total_water_m3: f64,
    total_pollution: f64,
    #[cfg(feature = "chrono")]
    chrono: Option<waken_chrono::ChronoSession>,
    chrono_last_ms: f64,
    #[cfg(feature = "dem")]
    dem: Option<waken_dem::DemSession>,
    #[cfg(feature = "dem")]
    dem_backend: String,
    dem_last_ms: f64,
    #[cfg(feature = "sph")]
    sph: Option<waken_fsi::SphSession>,
    #[cfg(feature = "sph")]
    sph_seeded: Vec<u64>,
    sph_last_ms: f64,
}

impl SimWorkerState {
    fn new(engine_root: PathBuf) -> Self {
        let mut world = World::new(42);
        load_registries(&mut world, &engine_root);
        let (terrain, terrain_cells, total_water_m3, total_pollution) =
            TerrainGridSnapshot::from_world(&world);
        Self {
            engine_root,
            world,
            last_scenario_path: String::new(),
            fixed_dt: 1.0,
            last_tick_ms: 0.0,
            gen: 0,
            terrain_gen: 1,
            terrain: Arc::new(terrain),
            terrain_cells,
            total_water_m3,
            total_pollution,
            #[cfg(feature = "chrono")]
            chrono: None,
            chrono_last_ms: 0.0,
            #[cfg(feature = "dem")]
            dem: None,
            #[cfg(feature = "dem")]
            dem_backend: "auto".into(),
            dem_last_ms: 0.0,
            #[cfg(feature = "sph")]
            sph: None,
            #[cfg(feature = "sph")]
            sph_seeded: Vec::new(),
            sph_last_ms: 0.0,
        }
    }

    fn clear_solvers(&mut self) {
        #[cfg(feature = "chrono")]
        {
            self.chrono = None;
        }
        self.chrono_last_ms = 0.0;
        #[cfg(feature = "dem")]
        {
            self.dem = None;
        }
        self.dem_last_ms = 0.0;
        #[cfg(feature = "sph")]
        {
            self.sph = None;
            self.sph_seeded.clear();
        }
        self.sph_last_ms = 0.0;
    }

    fn step_solvers(&mut self, dt: f64) {
        #[cfg(feature = "chrono")]
        if let Some(c) = &mut self.chrono {
            let t0 = Instant::now();
            let ch_dt = dt.clamp(0.005, 0.05);
            if let Err(e) = c.step_world(&mut self.world, ch_dt) {
                eprintln!("[niu-godot] Chrono step failed (disabling safely): {}", e);
                self.chrono = None;
            }
            self.chrono_last_ms = t0.elapsed().as_secs_f64() * 1000.0;
        }
        #[cfg(feature = "dem")]
        if let Some(d) = &mut self.dem {
            let t0 = Instant::now();
            let dem_dt = dt.clamp(0.005, 0.015);
            if let Err(e) = d.advance(dem_dt) {
                eprintln!("[niu-godot] DEM step failed (disabling safely): {}", e);
                self.dem = None;
            }
            self.dem_last_ms = t0.elapsed().as_secs_f64() * 1000.0;
        }
        #[cfg(feature = "sph")]
        if let Some(s) = &mut self.sph {
            let t0 = Instant::now();
            // Cap SPH meta-step to <= 0.004 s (max 20 CUDA substeps @ 2e-4 s)
            // so Windows WDDM's 2-second GPU TDR watchdog is NEVER triggered!
            let sph_dt = dt.clamp(0.001, 0.004);
            if let Err(e) = s.step(sph_dt) {
                eprintln!("[niu-godot] SPH step failed (disabling safely): {}", e);
                self.sph = None;
                self.sph_seeded.clear();
            } else {
                let mut poses = Vec::new();
                for id in &self.sph_seeded {
                    if let Ok((pos, quat)) = s.body_pose(*id) {
                        poses.push((
                            EntityId(*id),
                            waken_fsi::SphSession::to_world_pos(pos),
                            waken_fsi::SphSession::to_world_quat(quat),
                        ));
                    }
                }
                for (eid, pos, quat) in poses {
                    self.world.set_pose(eid, pos, quat);
                }
            }
            self.sph_last_ms = t0.elapsed().as_secs_f64() * 1000.0;
        }
        #[cfg(not(any(feature = "chrono", feature = "dem", feature = "sph")))]
        let _ = dt;
    }

    fn publish_snapshot(&mut self, shared: &Arc<RwLock<Arc<WorldSnapshot>>>, rebuild_terrain: bool) {
        if rebuild_terrain {
            let (t, count, water, pol) = TerrainGridSnapshot::from_world(&self.world);
            self.terrain = Arc::new(t);
            self.terrain_cells = count;
            self.total_water_m3 = water;
            self.total_pollution = pol;
            self.terrain_gen += 1;
        }
        self.gen += 1;

        let entities = self.world.get_all_entities_for_scene();
        let parcels = self.world.parcels();
        let mut total_parcel_mass_kg = 0.0f64;
        for (_, _, p) in &parcels {
            total_parcel_mass_kg += p.mass;
        }
        let events: Vec<EventSnapshot> = self
            .world
            .events
            .recent(60)
            .into_iter()
            .map(|ev| EventSnapshot {
                id: ev.id as i64,
                tick: ev.tick as i64,
                kind: ev.kind,
                text: ev.text,
                cause_id: ev.cause.map(|c| c as i64).unwrap_or(-1),
            })
            .collect();

        #[cfg(feature = "chrono")]
        let chrono_active = self.chrono.is_some();
        #[cfg(not(feature = "chrono"))]
        let chrono_active = false;

        #[cfg(feature = "sph")]
        let sph_active = self.sph.is_some();
        #[cfg(not(feature = "sph"))]
        let sph_active = false;

        #[cfg(feature = "dem")]
        let (dem_active, dem_backend) = (self.dem.is_some(), self.dem_backend.clone());
        #[cfg(not(feature = "dem"))]
        let (dem_active, dem_backend) = (false, "unavailable".to_string());

        let snap = Arc::new(WorldSnapshot {
            gen: self.gen,
            terrain_gen: self.terrain_gen,
            tick: self.world.clock.tick as i64,
            last_tick_ms: self.last_tick_ms,
            day_length_irl_sec: self.world.day_length_irl_sec,
            ticks_per_day: self.world.calendar.ticks_per_day.max(1) as i64,
            cell_size_m: self.world.cell_size_m.max(1.0),
            entity_count: entities.len() as i64,
            parcel_count: parcels.len() as i64,
            terrain_cells: self.terrain_cells as i64,
            total_parcel_mass_kg,
            total_water_m3: self.total_water_m3,
            total_pollution: self.total_pollution,
            event_count: self.world.events.len() as i64,
            chrono_active,
            chrono_last_ms: self.chrono_last_ms,
            sph_active,
            sph_last_ms: self.sph_last_ms,
            dem_active,
            dem_last_ms: self.dem_last_ms,
            dem_backend,
            entities,
            events,
            terrain: Arc::clone(&self.terrain),
        });
        if let Ok(mut guard) = shared.write() {
            *guard = snap;
        }
    }

    fn run_solver_cmd(&mut self, cmd: &str) -> Option<Result<String, String>> {
        let head = cmd.split_whitespace().next().unwrap_or("");
        match head {
            "chem_probe" => {
                let gri = gri30_path(&self.engine_root);
                let t0 = Instant::now();
                let flame = waken_chem::equilibrate_hp_gas(&gri, 298.15, 101325.0, "CH4:1, O2:2, N2:7.52");
                let gas = waken_chem::equilibrate_gas(&gri, 1200.0, 101325.0, "CH4:1, O2:2, N2:7.52");
                let clean = waken_chem::equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.0, 0.0);
                let co2 = waken_chem::equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.05, 0.0);
                let acid = waken_chem::equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.0, 0.002);
                let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
                match (flame, gas, clean, co2, acid) {
                    (Ok(fl), Ok(gs), Ok(cl), Ok(c2), Ok(ac)) => Some(Ok(format!(
                        "{{\"ok\":true,\"backend\":\"native_cpp_cantera_reaktoro\",\"elapsed_ms\":{:.2},\"adiabatic_flame_k\":{:.1},\"gas_rho\":{:.6},\"gas_species\":{},\"ph_clean\":{:.3},\"ph_co2\":{:.3},\"ph_acid\":{:.3},\"aq_species\":{}}}",
                        elapsed_ms, fl.t, gs.rho, gs.n_species, cl.ph, c2.ph, ac.ph, cl.n_species
                    ))),
                    (fl, gs, cl, c2, ac) => Some(Err(format!(
                        "chem_probe error: flame={:?} gas={:?} clean={:?} co2={:?} acid={:?}",
                        fl.err(),
                        gs.err(),
                        cl.err(),
                        c2.err(),
                        ac.err()
                    ))),
                }
            }
            "dem_probe" => {
                #[cfg(feature = "dem")]
                {
                    let t0 = Instant::now();
                    let radius = 0.05;
                    let mut s = match waken_dem::DemSession::new(radius, 2500.0, [0.0, 0.75, 0.0], [1.0, 1.5, 1.0], 0.6, 5e-4) {
                        Ok(s) => s,
                        Err(e) => return Some(Err(e)),
                    };
                    let backend = s.backend_name();
                    self.dem_backend = backend.clone();
                    let mut pts = Vec::with_capacity(48);
                    for layer in 0..3 {
                        for i in 0..16 {
                            let gx = -0.24 + (i % 4) as f64 * 0.16;
                            let gz = -0.24 + (i / 4) as f64 * 0.16;
                            let gy = 0.45 + layer as f64 * 0.13;
                            pts.push([gx, gy, gz]);
                        }
                    }
                    if let Err(e) = s.set_particles(&pts) {
                        return Some(Err(e));
                    }
                    if let Err(e) = s.initialize() {
                        return Some(Err(e));
                    }
                    let mut ke_start = 0.0;
                    for step in 0..6 {
                        if let Err(e) = s.advance(0.025) {
                            return Some(Err(e));
                        }
                        if step == 0 {
                            ke_start = s.kinetic_energy().unwrap_or(0.0);
                        }
                    }
                    let ke_end = s.kinetic_energy().unwrap_or(0.0);
                    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
                    Some(Ok(format!(
                        "{{\"ok\":true,\"backend\":\"{}\",\"grains\":{},\"ke_start\":{:.4},\"ke_end\":{:.4},\"elapsed_ms\":{:.2}}}",
                        backend,
                        pts.len(),
                        ke_start,
                        ke_end,
                        elapsed_ms
                    )))
                }
                #[cfg(not(feature = "dem"))]
                {
                    Some(Err("waken-dem not compiled in this build".into()))
                }
            }
            "dem_on" => {
                #[cfg(feature = "dem")]
                {
                    if self.dem.is_some() {
                        return Some(Ok(format!("ok: DEM already active ({})", self.dem_backend)));
                    }
                    // Gather real grain pile points FIRST so the enclosing DEM domain box
                    // is centered directly on the grains (fixes the 66 m out-of-bounds NaN bug!).
                    let mut pts = self.world.grain_particle_positions(64);
                    let (cx, cz, _sx, _sz, gy) = terrain_bounds(&self.world);
                    let (box_cx, box_cz, floor_y) = if !pts.is_empty() {
                        let mut sx = 0.0;
                        let mut sz = 0.0;
                        let mut min_y = f64::INFINITY;
                        for p in &pts {
                            if p[0].is_finite() && p[1].is_finite() && p[2].is_finite() {
                                sx += p[0];
                                sz += p[2];
                                min_y = min_y.min(p[1]);
                            }
                        }
                        let inv = 1.0 / pts.len() as f64;
                        let bcx = sx * inv;
                        let bcz = sz * inv;
                        let fy = if min_y.is_finite() { min_y - 0.12 } else { gy };
                        // Clamp any outlier grains safely inside the 2.4x2.0x2.4 m domain box.
                        for p in &mut pts {
                            p[0] = p[0].clamp(bcx - 0.95, bcx + 0.95);
                            p[2] = p[2].clamp(bcz - 0.95, bcz + 0.95);
                            p[1] = p[1].clamp(fy + 0.08, fy + 1.80);
                        }
                        (bcx, bcz, fy)
                    } else {
                        for layer in 0..2 {
                            for i in 0..16 {
                                let ox = -0.24 + (i % 4) as f64 * 0.16;
                                let oz = -0.24 + (i / 4) as f64 * 0.16;
                                pts.push([cx + ox, gy + 0.35 + layer as f64 * 0.13, cz + oz]);
                            }
                        }
                        (cx, cz, gy)
                    };
                    let mut s = match waken_dem::DemSession::new(
                        0.05,
                        2500.0,
                        [box_cx, floor_y + 1.0, box_cz],
                        [2.4, 2.0, 2.4],
                        0.6,
                        5e-4,
                    ) {
                        Ok(s) => s,
                        Err(e) => return Some(Err(e)),
                    };
                    let backend = s.backend_name();
                    if let Err(e) = s.set_particles(&pts) {
                        return Some(Err(e));
                    }
                    if let Err(e) = s.initialize() {
                        return Some(Err(e));
                    }
                    self.dem_backend = backend.clone();
                    self.dem = Some(s);
                    Some(Ok(format!("ok: DEM active ({}, {} grains, centered)", backend, pts.len())))
                }
                #[cfg(not(feature = "dem"))]
                {
                    Some(Err("waken-dem not compiled in this build".into()))
                }
            }
            "dem_off" => {
                #[cfg(feature = "dem")]
                {
                    self.dem = None;
                    Some(Ok("ok: DEM off".into()))
                }
                #[cfg(not(feature = "dem"))]
                {
                    Some(Ok("ok: DEM not compiled".into()))
                }
            }
            "dem_status" => {
                #[cfg(feature = "dem")]
                {
                    Some(Ok(format!(
                        "ok: dem compiled=true active={} backend={}",
                        self.dem.is_some(),
                        self.dem_backend
                    )))
                }
                #[cfg(not(feature = "dem"))]
                {
                    Some(Ok("ok: dem compiled=false active=false backend=none".into()))
                }
            }
            "chrono_on" => {
                #[cfg(feature = "chrono")]
                {
                    if self.chrono.is_some() {
                        return Some(Ok("ok: Chrono NSC already active".into()));
                    }
                    let (cx, cz, sx, sz, gy) = terrain_bounds(&self.world);
                    match waken_chrono::ChronoSession::new() {
                        Ok(mut s) => {
                            if let Err(e) = s.add_ground([cx, gy, cz], [sx, 2.0, sz], 0.8) {
                                return Some(Err(e));
                            }
                            let count = self.world.parcels().len();
                            self.chrono = Some(s);
                            Some(Ok(format!("ok: Chrono NSC active ({} parcels coupled)", count)))
                        }
                        Err(e) => Some(Err(e)),
                    }
                }
                #[cfg(not(feature = "chrono"))]
                {
                    Some(Err("Chrono NSC not compiled in this build".into()))
                }
            }
            "chrono_off" => {
                #[cfg(feature = "chrono")]
                {
                    self.chrono = None;
                    Some(Ok("ok: Chrono NSC off".into()))
                }
                #[cfg(not(feature = "chrono"))]
                {
                    Some(Ok("ok: Chrono NSC not compiled".into()))
                }
            }
            "chrono_status" => {
                #[cfg(feature = "chrono")]
                {
                    Some(Ok(format!("ok: chrono compiled=true active={}", self.chrono.is_some())))
                }
                #[cfg(not(feature = "chrono"))]
                {
                    Some(Ok("ok: chrono compiled=false active=false".into()))
                }
            }
            "sph_on" => {
                #[cfg(feature = "sph")]
                {
                    if self.sph.is_some() {
                        return Some(Ok("ok: Chrono::FSI::SPH CUDA already active".into()));
                    }
                    // Safe WDDM pocket: 0.06 m spacing, 2e-4 s step, 0.72 x 0.72 x 0.42 m (~1,000 particles)
                    // Keeps GPU execution well under Windows 2 s TDR timeout alongside Godot Vulkan!
                    match waken_fsi::SphSession::open(0.06, 2e-4, 4.0) {
                        Ok(mut s) => {
                            if let Err(e) = s.construct([0.72, 0.72, 0.42], [0.0, 0.0, 0.0]) {
                                return Some(Err(e));
                            }
                            if let Err(e) = s.initialize() {
                                return Some(Err(e));
                            }
                            self.sph = Some(s);
                            self.sph_seeded.clear();
                            Some(Ok("ok: Chrono::FSI::SPH CUDA active (safe 0.72m fluid pocket)".into()))
                        }
                        Err(e) => Some(Err(e)),
                    }
                }
                #[cfg(not(feature = "sph"))]
                {
                    Some(Err("Chrono::FSI::SPH not compiled in this build".into()))
                }
            }
            "sph_off" => {
                #[cfg(feature = "sph")]
                {
                    self.sph = None;
                    self.sph_seeded.clear();
                    Some(Ok("ok: Chrono::FSI::SPH off".into()))
                }
                #[cfg(not(feature = "sph"))]
                {
                    Some(Ok("ok: Chrono::FSI::SPH not compiled".into()))
                }
            }
            "sph_status" => {
                #[cfg(feature = "sph")]
                {
                    Some(Ok(format!("ok: sph compiled=true active={}", self.sph.is_some())))
                }
                #[cfg(not(feature = "sph"))]
                {
                    Some(Ok("ok: sph compiled=false active=false".into()))
                }
            }
            _ => None,
        }
    }

    fn load_scenario_internal(&mut self, req: &str) -> LoadReply {
        let resolved = if req.is_empty() {
            self.engine_root.join("data").join("grand_village_150km2.json")
        } else {
            let p = PathBuf::from(req);
            if p.is_absolute() {
                p
            } else {
                self.engine_root.join(p)
            }
        };
        self.clear_solvers();
        match World::from_scenario_file(&resolved) {
            Ok(mut w) => {
                load_registries(&mut w, &self.engine_root);
                let entity_count = w.get_all_entities_for_scene().len() as i64;
                let terrain_cells = w.terrain_snapshot().len() as i64;
                let tick = w.clock.tick as i64;
                let cs = w.cell_size_m;
                self.world = w;
                self.last_scenario_path = resolved.to_string_lossy().into_owned();
                self.last_tick_ms = 0.0;
                LoadReply {
                    ok: true,
                    path: self.last_scenario_path.clone(),
                    error: String::new(),
                    tick,
                    entity_count,
                    terrain_cells,
                    cell_size_m: cs,
                }
            }
            Err(e) => LoadReply {
                ok: false,
                path: resolved.to_string_lossy().into_owned(),
                error: e,
                tick: 0,
                entity_count: 0,
                terrain_cells: 0,
                cell_size_m: 1.0,
            },
        }
    }

    fn handle_cmd(&mut self, cmd: SimCmd, shared: &Arc<RwLock<Arc<WorldSnapshot>>>) -> bool {
        match cmd {
            SimCmd::LoadScenario { path, reply } => {
                let res = self.load_scenario_internal(&path);
                if res.ok {
                    self.publish_snapshot(shared, true);
                }
                let _ = reply.send(res);
            }
            SimCmd::ResetWorld { reply } => {
                let ok = if !self.last_scenario_path.is_empty() {
                    let p = self.last_scenario_path.clone();
                    self.load_scenario_internal(&p).ok
                } else {
                    self.clear_solvers();
                    let mut w = World::new(42);
                    load_registries(&mut w, &self.engine_root);
                    self.world = w;
                    self.last_tick_ms = 0.0;
                    true
                };
                self.publish_snapshot(shared, true);
                let _ = reply.send(ok);
            }
            SimCmd::StepTicks { n, dt, reply } => {
                let count = n.clamp(1, 200);
                let step_dt = if dt > 0.0 { dt } else { self.fixed_dt };
                let t0 = Instant::now();
                for _ in 0..count {
                    self.world.tick_all(step_dt);
                    self.world.clock.advance(1);
                    self.step_solvers(step_dt);
                }
                self.last_tick_ms = t0.elapsed().as_secs_f64() * 1000.0 / count as f64;
                self.publish_snapshot(shared, true);
                let _ = reply.send(self.world.clock.tick as i64);
            }
            SimCmd::RunCommand { cmd, reply } => {
                let trimmed = cmd.trim();
                let res = if trimmed.is_empty() {
                    CmdReply { ok: false, output: String::new(), error: "empty command".into(), terrain_dirty: false }
                } else if let Some(sres) = self.run_solver_cmd(trimmed) {
                    match sres {
                        Ok(msg) => CmdReply { ok: true, output: msg, error: String::new(), terrain_dirty: false },
                        Err(e) => CmdReply { ok: false, output: String::new(), error: e, terrain_dirty: false },
                    }
                } else {
                    match apply_editor_command(&mut self.world, trimmed) {
                        Ok(msg) => CmdReply {
                            ok: true,
                            output: msg,
                            error: String::new(),
                            terrain_dirty: command_dirties_terrain(trimmed),
                        },
                        Err(e) => CmdReply { ok: false, output: String::new(), error: e, terrain_dirty: false },
                    }
                };
                self.publish_snapshot(shared, res.terrain_dirty);
                let _ = reply.send(res);
            }
            SimCmd::GetEntityDetail { id, reply } => {
                let ents = self.world.get_all_entities_for_scene();
                let detail = if let Some(e) = ents.into_iter().find(|x| x.id == id) {
                    let (emo, bod, reg) = if e.entity_type == "agent" {
                        (
                            apply_editor_command(&mut self.world, &format!("agent_emotions id={}", id)).unwrap_or_default(),
                            apply_editor_command(&mut self.world, &format!("agent_bodily id={}", id)).unwrap_or_default(),
                            apply_editor_command(&mut self.world, &format!("agent_regulation id={}", id)).unwrap_or_default(),
                        )
                    } else {
                        (String::new(), String::new(), String::new())
                    };
                    EntityDetailReply {
                        ok: true,
                        error: String::new(),
                        id: e.id,
                        name: e.name,
                        entity_type: e.entity_type,
                        model: e.model_path.unwrap_or_default(),
                        position: e.position,
                        rotation: e.rotation,
                        scale: e.scale,
                        mass_kg: e.mass,
                        health: e.health,
                        age: e.age,
                        job: e.job,
                        activity: e.activity,
                        org_height_m: e.org_height_m,
                        org_sick: e.org_sick,
                        env_water: e.org_env_water,
                        env_temp_c: e.org_env_temp_c,
                        env_pollution: e.org_env_pollution,
                        env_ph: e.org_env_ph,
                        emotions_raw: emo,
                        bodily_raw: bod,
                        regulation_raw: reg,
                    }
                } else {
                    EntityDetailReply {
                        ok: false,
                        error: "entity not found".into(),
                        id: String::new(),
                        name: String::new(),
                        entity_type: String::new(),
                        model: String::new(),
                        position: [0.0; 3],
                        rotation: [0.0; 3],
                        scale: [1.0; 3],
                        mass_kg: 0.0,
                        health: 0.0,
                        age: 0.0,
                        job: String::new(),
                        activity: String::new(),
                        org_height_m: 0.0,
                        org_sick: 0.0,
                        env_water: 0.0,
                        env_temp_c: 0.0,
                        env_pollution: 0.0,
                        env_ph: 7.0,
                        emotions_raw: String::new(),
                        bodily_raw: String::new(),
                        regulation_raw: String::new(),
                    }
                };
                let _ = reply.send(detail);
            }
            SimCmd::SaveWorld { path, reply } => {
                let res = self.world.save_to_file(Path::new(&path)).map(|()| path);
                let _ = reply.send(res);
            }
            SimCmd::LoadSavedWorld { path, reply } => {
                let res = fs::read_to_string(&path)
                    .map_err(|e| e.to_string())
                    .and_then(|t| World::from_json(&t));
                match res {
                    Ok(mut w) => {
                        self.clear_solvers();
                        load_registries(&mut w, &self.engine_root);
                        self.world = w;
                        self.last_tick_ms = 0.0;
                        let tick = self.world.clock.tick as i64;
                        self.publish_snapshot(shared, true);
                        let _ = reply.send(Ok(tick));
                    }
                    Err(e) => {
                        let _ = reply.send(Err(e));
                    }
                }
            }
            SimCmd::SetDayTimeFrac { frac } => {
                let tpd = self.world.calendar.ticks_per_day.max(1) as f64;
                let cur_day = (self.world.clock.tick as f64 / tpd).floor();
                let new_tick = (cur_day * tpd + frac.clamp(0.0, 0.999) * tpd).round().max(0.0) as u64;
                self.world.clock.tick = new_tick;
                self.publish_snapshot(shared, false);
            }
            SimCmd::Wake => {}
            SimCmd::Shutdown => return false,
        }
        true
    }
}

fn spawn_sim_worker(
    engine_root: PathBuf,
    snapshot: Arc<RwLock<Arc<WorldSnapshot>>>,
    running: Arc<AtomicBool>,
    time_scale_bits: Arc<AtomicU64>,
    shutdown: Arc<AtomicBool>,
    cmd_rx: mpsc::Receiver<SimCmd>,
) -> JoinHandle<()> {
    let (ready_tx, ready_rx) = mpsc::sync_channel::<()>(1);
    let handle = thread::Builder::new()
        .name("niu-sim-worker".into())
        .spawn(move || {
            let mut state = SimWorkerState::new(engine_root);
            state.publish_snapshot(&snapshot, false);
            let _ = ready_tx.send(());

            let mut next_tick_at = Instant::now();
            while !shutdown.load(Ordering::Relaxed) {
                // Drain queued commands immediately.
                let mut keep_going = true;
                while let Ok(cmd) = cmd_rx.try_recv() {
                    if !state.handle_cmd(cmd, &snapshot) {
                        keep_going = false;
                        break;
                    }
                }
                if !keep_going || shutdown.load(Ordering::Relaxed) {
                    break;
                }

                if running.load(Ordering::Relaxed) {
                    let scale = f64::from_bits(time_scale_bits.load(Ordering::Relaxed)).clamp(0.1, 20.0);
                    let interval = Duration::from_secs_f64((0.25 / scale).clamp(0.02, 2.5));
                    let now = Instant::now();
                    if now >= next_tick_at {
                        let t0 = Instant::now();
                        state.world.tick_all(state.fixed_dt);
                        state.world.clock.advance(1);
                        state.step_solvers(state.fixed_dt);
                        state.last_tick_ms = t0.elapsed().as_secs_f64() * 1000.0;
                        let rebuild_terrain = (state.world.clock.tick % 8) == 0;
                        state.publish_snapshot(&snapshot, rebuild_terrain);
                        next_tick_at += interval;
                        let after = Instant::now();
                        let min_next = after + Duration::from_millis(55);
                        if next_tick_at < min_next {
                            next_tick_at = min_next;
                        }
                    } else {
                        let wait = next_tick_at.saturating_duration_since(now).min(Duration::from_millis(25));
                        match cmd_rx.recv_timeout(wait) {
                            Ok(cmd) => {
                                if !state.handle_cmd(cmd, &snapshot) {
                                    break;
                                }
                            }
                            Err(RecvTimeoutError::Timeout) => {}
                            Err(RecvTimeoutError::Disconnected) => break,
                        }
                    }
                } else {
                    match cmd_rx.recv() {
                        Ok(cmd) => {
                            if !state.handle_cmd(cmd, &snapshot) {
                                break;
                            }
                            next_tick_at = Instant::now();
                        }
                        Err(_) => break,
                    }
                }
            }
        })
        .expect("failed to spawn niu-sim-worker thread");
    let _ = ready_rx.recv();
    handle
}

#[derive(GodotClass)]
#[class(base=Node)]
pub struct NiuSimulation {
    base: Base<Node>,
    engine_root: PathBuf,
    snapshot: Arc<RwLock<Arc<WorldSnapshot>>>,
    running: Arc<AtomicBool>,
    time_scale_bits: Arc<AtomicU64>,
    shutdown: Arc<AtomicBool>,
    cmd_tx: Sender<SimCmd>,
    worker: Option<JoinHandle<()>>,
    seen_gen: u64,
    ai_bridge: Option<AiBridge>,
}

impl Drop for NiuSimulation {
    fn drop(&mut self) {
        self.running.store(false, Ordering::Relaxed);
        self.shutdown.store(true, Ordering::Relaxed);
        let _ = self.cmd_tx.send(SimCmd::Shutdown);
        if let Some(h) = self.worker.take() {
            let _ = h.join();
        }
    }
}

impl NiuSimulation {
    fn latest_snap(&self) -> Arc<WorldSnapshot> {
        self.snapshot
            .read()
            .map(|g| Arc::clone(&*g))
            .expect("snapshot lock poisoned")
    }
}

#[godot_api]
impl INode for NiuSimulation {
    fn init(base: Base<Node>) -> Self {
        let engine_root = find_engine_root();
        let placeholder = Arc::new(WorldSnapshot {
            gen: 0,
            terrain_gen: 0,
            tick: 0,
            last_tick_ms: 0.0,
            day_length_irl_sec: 1800.0,
            ticks_per_day: 7200,
            cell_size_m: 1.0,
            entity_count: 0,
            parcel_count: 0,
            terrain_cells: 0,
            total_parcel_mass_kg: 0.0,
            total_water_m3: 0.0,
            total_pollution: 0.0,
            event_count: 0,
            chrono_active: false,
            chrono_last_ms: 0.0,
            sph_active: false,
            sph_last_ms: 0.0,
            dem_active: false,
            dem_last_ms: 0.0,
            dem_backend: "auto".into(),
            entities: Vec::new(),
            events: Vec::new(),
            terrain: Arc::new(TerrainGridSnapshot::empty()),
        });
        let snapshot = Arc::new(RwLock::new(placeholder));
        let running = Arc::new(AtomicBool::new(false));
        let time_scale_bits = Arc::new(AtomicU64::new(1.0f64.to_bits()));
        let shutdown = Arc::new(AtomicBool::new(false));
        let (cmd_tx, cmd_rx) = mpsc::channel();
        let worker = spawn_sim_worker(
            engine_root.clone(),
            Arc::clone(&snapshot),
            Arc::clone(&running),
            Arc::clone(&time_scale_bits),
            Arc::clone(&shutdown),
            cmd_rx,
        );
        Self {
            base,
            engine_root,
            snapshot,
            running,
            time_scale_bits,
            shutdown,
            cmd_tx,
            worker: Some(worker),
            seen_gen: 0,
            ai_bridge: None,
        }
    }
}

#[godot_api]
impl NiuSimulation {
    #[func]
    fn get_engine_root(&self) -> GString {
        GString::from(self.engine_root.to_string_lossy().as_ref())
    }

    #[func]
    fn load_scenario(&mut self, path: GString) -> VarDictionary {
        self.running.store(false, Ordering::Relaxed);
        let (tx, rx) = mpsc::sync_channel(1);
        let _ = self.cmd_tx.send(SimCmd::LoadScenario { path: path.to_string(), reply: tx });
        let mut out = VarDictionary::new();
        match rx.recv() {
            Ok(res) if res.ok => {
                self.seen_gen = self.latest_snap().gen;
                out.set("ok", true);
                out.set("path", &GString::from(res.path.as_str()).to_variant());
                out.set("tick", res.tick);
                out.set("entity_count", res.entity_count);
                out.set("terrain_cells", res.terrain_cells);
                out.set("cell_size_m", res.cell_size_m);
                godot_print!(
                    "[niu-godot] Loaded {} ({} entities, {} terrain cells, tick {}, cell_size {} m) [threaded]",
                    res.path,
                    res.entity_count,
                    res.terrain_cells,
                    res.tick,
                    res.cell_size_m
                );
            }
            Ok(res) => {
                out.set("ok", false);
                out.set("error", &GString::from(res.error.as_str()).to_variant());
                godot_error!("[niu-godot] Failed to load {}: {}", res.path, res.error);
            }
            Err(_) => {
                out.set("ok", false);
                out.set("error", "simulation worker disconnected");
            }
        }
        out
    }

    #[func]
    fn reset_world(&mut self) -> bool {
        self.running.store(false, Ordering::Relaxed);
        let (tx, rx) = mpsc::sync_channel(1);
        let _ = self.cmd_tx.send(SimCmd::ResetWorld { reply: tx });
        let ok = rx.recv().unwrap_or(false);
        self.seen_gen = self.latest_snap().gen;
        ok
    }

    #[func]
    fn set_running(&mut self, v: bool) {
        self.running.store(v, Ordering::Relaxed);
        let _ = self.cmd_tx.send(SimCmd::Wake);
    }

    #[func]
    fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    #[func]
    fn set_time_scale(&mut self, scale: f64) {
        self.time_scale_bits.store(scale.clamp(0.1, 20.0).to_bits(), Ordering::Relaxed);
        let _ = self.cmd_tx.send(SimCmd::Wake);
    }

    #[func]
    fn get_time_scale(&self) -> f64 {
        f64::from_bits(self.time_scale_bits.load(Ordering::Relaxed))
    }

    #[func]
    fn step_ticks(&mut self, n: i32, dt: f64) -> i64 {
        let (tx, rx) = mpsc::sync_channel(1);
        let _ = self.cmd_tx.send(SimCmd::StepTicks { n: n.clamp(1, 200) as usize, dt, reply: tx });
        let tick = rx.recv().unwrap_or_else(|_| self.latest_snap().tick);
        self.seen_gen = self.latest_snap().gen;
        tick
    }

    /// Non-blocking check polled every Godot frame.
    /// Returns true if the background simulation worker published a newer snapshot.
    #[func]
    fn advance_frame(&mut self, _delta: f64) -> bool {
        let cur = self.latest_snap().gen;
        if cur != self.seen_gen {
            self.seen_gen = cur;
            true
        } else {
            false
        }
    }

    #[func]
    fn get_terrain_gen(&self) -> i64 {
        self.latest_snap().terrain_gen as i64
    }

    #[func]
    fn get_tick(&self) -> i64 {
        self.latest_snap().tick
    }

    #[func]
    fn get_day_time(&self) -> VarDictionary {
        let snap = self.latest_snap();
        let tpd = snap.ticks_per_day.max(1) as f64;
        let tick = snap.tick as f64;
        let day = (tick / tpd).floor() as i64 + 1;
        let frac = (tick % tpd) / tpd;
        let total_min = (frac * 24.0 * 60.0).floor() as i64;
        let mut d = VarDictionary::new();
        d.set("day", day);
        d.set("hour", total_min / 60);
        d.set("minute", total_min % 60);
        d.set("day_frac", frac);
        d.set("ticks_per_day", tpd as i64);
        d.set("day_length_irl_sec", snap.day_length_irl_sec);
        d
    }

    /// Flat typed terrain arrays copied from the latest immutable snapshot.
    #[func]
    fn get_terrain_grid(&self) -> VarDictionary {
        let snap = self.latest_snap();
        let t = &snap.terrain;
        let mut out = VarDictionary::new();
        if !t.ok {
            out.set("ok", false);
            return out;
        }
        out.set("ok", true);
        out.set("terrain_gen", snap.terrain_gen as i64);
        out.set("width", t.width as i64);
        out.set("depth", t.depth as i64);
        out.set("origin_x", t.origin_x);
        out.set("origin_z", t.origin_z);
        out.set("cell_size_m", t.cell_size_m);
        out.set("water_level", t.water_level);
        out.set("has_water", t.has_water);
        out.set("heights", &PackedFloat32Array::from(t.heights.as_slice()).to_variant());
        out.set("materials", &PackedByteArray::from(t.materials.as_slice()).to_variant());
        out.set("moisture", &PackedFloat32Array::from(t.moisture.as_slice()).to_variant());
        out.set("heat", &PackedFloat32Array::from(t.heat.as_slice()).to_variant());
        out.set("pollution", &PackedFloat32Array::from(t.pollution.as_slice()).to_variant());
        out
    }

    /// Flat typed entity arrays copied from the latest immutable snapshot.
    #[func]
    fn get_entities_packed(&self) -> VarDictionary {
        let snap = self.latest_snap();
        let ents = &snap.entities;
        let mut ids = PackedStringArray::new();
        let mut names = PackedStringArray::new();
        let mut types = PackedStringArray::new();
        let mut models = PackedStringArray::new();
        let mut jobs = PackedStringArray::new();
        let mut activities = PackedStringArray::new();
        let mut positions = PackedVector3Array::new();
        let mut rotations = PackedVector3Array::new();
        let mut scales = PackedVector3Array::new();
        let mut masses = PackedFloat32Array::new();
        let mut healths = PackedFloat32Array::new();
        let mut ages = PackedFloat32Array::new();
        let mut heights = PackedFloat32Array::new();
        let mut sickness = PackedFloat32Array::new();
        let mut visible = PackedByteArray::new();

        for e in ents {
            ids.push(&GString::from(e.id.as_str()));
            names.push(&GString::from(e.name.as_str()));
            types.push(&GString::from(e.entity_type.as_str()));
            models.push(&GString::from(e.model_path.as_deref().unwrap_or("")));
            jobs.push(&GString::from(e.job.as_str()));
            activities.push(&GString::from(e.activity.as_str()));
            positions.push(Vector3::new(e.position[0], e.position[1], e.position[2]));
            rotations.push(Vector3::new(e.rotation[0], e.rotation[1], e.rotation[2]));
            scales.push(Vector3::new(e.scale[0], e.scale[1], e.scale[2]));
            masses.push(e.mass as f32);
            healths.push(e.health as f32);
            ages.push(e.age as f32);
            heights.push(e.org_height_m as f32);
            sickness.push(e.org_sick as f32);
            visible.push(if e.visible { 1 } else { 0 });
        }

        let mut out = VarDictionary::new();
        out.set("count", ents.len() as i64);
        out.set("tick", snap.tick);
        out.set("ids", &ids.to_variant());
        out.set("names", &names.to_variant());
        out.set("types", &types.to_variant());
        out.set("models", &models.to_variant());
        out.set("jobs", &jobs.to_variant());
        out.set("activities", &activities.to_variant());
        out.set("positions", &positions.to_variant());
        out.set("rotations", &rotations.to_variant());
        out.set("scales", &scales.to_variant());
        out.set("masses", &masses.to_variant());
        out.set("healths", &healths.to_variant());
        out.set("ages", &ages.to_variant());
        out.set("heights", &heights.to_variant());
        out.set("sickness", &sickness.to_variant());
        out.set("visible", &visible.to_variant());
        out
    }

    #[func]
    fn run_command(&mut self, cmd: GString) -> VarDictionary {
        let (tx, rx) = mpsc::sync_channel(1);
        let _ = self.cmd_tx.send(SimCmd::RunCommand { cmd: cmd.to_string(), reply: tx });
        let mut out = VarDictionary::new();
        match rx.recv() {
            Ok(res) => {
                self.seen_gen = self.latest_snap().gen;
                out.set("ok", res.ok);
                out.set("output", &GString::from(res.output.as_str()).to_variant());
                out.set("error", &GString::from(res.error.as_str()).to_variant());
                out.set("terrain_dirty", res.terrain_dirty);
            }
            Err(_) => {
                out.set("ok", false);
                out.set("output", "");
                out.set("error", "simulation worker disconnected");
                out.set("terrain_dirty", false);
            }
        }
        out
    }

    #[func]
    fn get_entity_detail(&mut self, id_str: GString) -> VarDictionary {
        let (tx, rx) = mpsc::sync_channel(1);
        let _ = self.cmd_tx.send(SimCmd::GetEntityDetail { id: id_str.to_string(), reply: tx });
        let mut out = VarDictionary::new();
        match rx.recv() {
            Ok(d) if d.ok => {
                out.set("ok", true);
                out.set("id", &GString::from(d.id.as_str()).to_variant());
                out.set("name", &GString::from(d.name.as_str()).to_variant());
                out.set("type", &GString::from(d.entity_type.as_str()).to_variant());
                out.set("model", &GString::from(d.model.as_str()).to_variant());
                out.set("position", Vector3::new(d.position[0], d.position[1], d.position[2]));
                out.set("rotation", Vector3::new(d.rotation[0], d.rotation[1], d.rotation[2]));
                out.set("scale", Vector3::new(d.scale[0], d.scale[1], d.scale[2]));
                out.set("mass_kg", d.mass_kg);
                out.set("health", d.health);
                out.set("age", d.age);
                out.set("job", &GString::from(d.job.as_str()).to_variant());
                out.set("activity", &GString::from(d.activity.as_str()).to_variant());
                out.set("org_height_m", d.org_height_m);
                out.set("org_sick", d.org_sick);
                out.set("env_water", d.env_water);
                out.set("env_temp_c", d.env_temp_c);
                out.set("env_pollution", d.env_pollution);
                out.set("env_ph", d.env_ph);
                if !d.emotions_raw.is_empty() {
                    out.set("emotions_raw", &GString::from(d.emotions_raw.as_str()).to_variant());
                }
                if !d.bodily_raw.is_empty() {
                    out.set("bodily_raw", &GString::from(d.bodily_raw.as_str()).to_variant());
                }
                if !d.regulation_raw.is_empty() {
                    out.set("regulation_raw", &GString::from(d.regulation_raw.as_str()).to_variant());
                }
            }
            Ok(d) => {
                out.set("ok", false);
                out.set("error", &GString::from(d.error.as_str()).to_variant());
            }
            Err(_) => {
                out.set("ok", false);
                out.set("error", "simulation worker disconnected");
            }
        }
        out
    }

    #[func]
    fn get_events_recent(&self, limit: i32) -> Array<VarDictionary> {
        let snap = self.latest_snap();
        let n = limit.clamp(1, 200) as usize;
        let mut arr = Array::new();
        for ev in snap.events.iter().rev().take(n).rev() {
            let mut d = VarDictionary::new();
            d.set("id", ev.id);
            d.set("tick", ev.tick);
            d.set("kind", &GString::from(ev.kind.as_str()).to_variant());
            d.set("text", &GString::from(ev.text.as_str()).to_variant());
            d.set("cause_id", ev.cause_id);
            arr.push(&d);
        }
        arr
    }

    #[func]
    fn get_physics_audit(&self) -> VarDictionary {
        let snap = self.latest_snap();
        let bridge_url = self
            .ai_bridge
            .as_ref()
            .map(|b| format!("http://127.0.0.1:{}", b.port))
            .unwrap_or_default();

        let mut d = VarDictionary::new();
        d.set("tick", snap.tick);
        d.set("last_tick_ms", snap.last_tick_ms);
        d.set("sim_threaded", true);
        d.set("entity_count", snap.entity_count);
        d.set("parcel_count", snap.parcel_count);
        d.set("terrain_cells", snap.terrain_cells);
        d.set("cell_size_m", snap.cell_size_m);
        d.set("total_parcel_mass_kg", snap.total_parcel_mass_kg);
        d.set("total_water_m3", snap.total_water_m3);
        d.set("total_pollution", snap.total_pollution);
        d.set("chem_backend", "native_cpp_cantera_reaktoro");
        d.set("chrono_available", cfg!(feature = "chrono"));
        d.set("chrono_active", snap.chrono_active);
        d.set("chrono_last_ms", snap.chrono_last_ms);
        d.set("dem_available", cfg!(feature = "dem"));
        d.set("dem_active", snap.dem_active);
        d.set("dem_last_ms", snap.dem_last_ms);
        d.set("dem_backend", &GString::from(snap.dem_backend.as_str()).to_variant());
        d.set("sph_available", cfg!(feature = "sph"));
        d.set("sph_active", snap.sph_active);
        d.set("sph_last_ms", snap.sph_last_ms);
        d.set("ai_bridge_url", &GString::from(bridge_url.as_str()).to_variant());
        d.set("event_count", snap.event_count);
        d
    }

    #[func]
    fn set_day_time_frac(&mut self, frac: f64) {
        let _ = self.cmd_tx.send(SimCmd::SetDayTimeFrac { frac });
    }

    #[func]
    fn get_registries_json(&self) -> GString {
        let data_dir = self.engine_root.join("data");
        let read_or = |name: &str, fallback: &str| -> String {
            let p = data_dir.join(name);
            fs::read_to_string(&p).unwrap_or_else(|_| fallback.to_string())
        };
        let mats = if data_dir.join("materials_extended.json").exists() {
            read_or("materials_extended.json", "[]")
        } else {
            read_or("materials.json", "[]")
        };
        let species = read_or("species.json", "[]");
        let recipes = read_or("recipes.json", "[]");
        let disorders = read_or("disorders.json", "[]");
        let skills = read_or("skill_tree.json", "{}");
        let json = format!(
            "{{\"materials\":{},\"species\":{},\"recipes\":{},\"disorders\":{},\"skills\":{}}}",
            mats.trim(),
            species.trim(),
            recipes.trim(),
            disorders.trim(),
            skills.trim()
        );
        GString::from(json.as_str())
    }

    #[func]
    fn save_world(&self, path: GString) -> VarDictionary {
        let (tx, rx) = mpsc::sync_channel(1);
        let _ = self.cmd_tx.send(SimCmd::SaveWorld { path: path.to_string(), reply: tx });
        let mut out = VarDictionary::new();
        match rx.recv() {
            Ok(Ok(p)) => {
                out.set("ok", true);
                out.set("path", &GString::from(p.as_str()).to_variant());
            }
            Ok(Err(e)) => {
                out.set("ok", false);
                out.set("error", &GString::from(e.as_str()).to_variant());
            }
            Err(_) => {
                out.set("ok", false);
                out.set("error", "simulation worker disconnected");
            }
        }
        out
    }

    #[func]
    fn load_saved_world(&mut self, path: GString) -> VarDictionary {
        self.running.store(false, Ordering::Relaxed);
        let (tx, rx) = mpsc::sync_channel(1);
        let _ = self.cmd_tx.send(SimCmd::LoadSavedWorld { path: path.to_string(), reply: tx });
        let mut out = VarDictionary::new();
        match rx.recv() {
            Ok(Ok(tick)) => {
                self.seen_gen = self.latest_snap().gen;
                out.set("ok", true);
                out.set("tick", tick);
            }
            Ok(Err(e)) => {
                out.set("ok", false);
                out.set("error", &GString::from(e.as_str()).to_variant());
            }
            Err(_) => {
                out.set("ok", false);
                out.set("error", "simulation worker disconnected");
            }
        }
        out
    }

    #[func]
    fn start_ai_bridge(&mut self, port: i32) -> bool {
        if self.ai_bridge.is_some() {
            return true;
        }
        let p = port.clamp(1024, 65535) as u16;
        match AiBridge::start(p) {
            Ok(b) => {
                godot_print!("[niu-godot] AI Agent HTTP bridge listening on http://127.0.0.1:{}", b.port);
                self.ai_bridge = Some(b);
                true
            }
            Err(e) => {
                godot_error!("[niu-godot] {}", e);
                false
            }
        }
    }

    #[func]
    fn poll_ai_request(&mut self) -> VarDictionary {
        let mut out = VarDictionary::new();
        let Some(bridge) = &mut self.ai_bridge else {
            out.set("has_request", false);
            return out;
        };
        if let Some((id, method, path, query, body)) = bridge.poll() {
            out.set("has_request", true);
            out.set("id", id as i64);
            out.set("method", &GString::from(method.as_str()).to_variant());
            out.set("path", &GString::from(path.as_str()).to_variant());
            out.set("query", &GString::from(query.as_str()).to_variant());
            out.set("body", &GString::from(body.as_str()).to_variant());
        } else {
            out.set("has_request", false);
        }
        out
    }

    #[func]
    fn reply_ai_request(&mut self, req_id: i64, status: i32, json_body: GString) {
        if let Some(bridge) = &mut self.ai_bridge {
            bridge.reply(req_id.max(0) as u64, status.clamp(100, 599) as u16, json_body.to_string());
        }
    }
}
