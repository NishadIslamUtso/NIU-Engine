//! Phase 3 shared core contract: Flecs-backed world store behind a small
//! deterministic API (external handles map to Flecs entities), seeded RNG,
//! causal event log, spatial hash, snapshot save/load.
//! Solvers plug in as systems over this state; Flecs is the entity hub.

#![recursion_limit = "1024"]

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::hash::{Hash, Hasher};

use flecs_ecs::prelude::*;
use flecs_ecs::core::World as FlecsWorld;

// ---------- Optional chemistry (Cantera/Reaktoro via waken-chem) ----------
// Only compiled with --features chem; otherwise tick_chemistry() is a no-op
// and cell chemistry-lite (tick_cell_chemistry) runs instead.
#[cfg(feature = "chem")]
use waken_chem;

// ---------- IDs ----------
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Hash)]
pub struct EntityId(pub u64);

// Entity storage lives in Flecs (see World below); EntityId wraps the Flecs raw id.

// ---------- RNG (SplitMix64, deterministic) ----------
#[derive(Clone, Debug)]
pub struct Rng { state: u64 }

impl Rng {
    pub fn new(seed: u64) -> Self { Rng { state: seed } }
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    pub fn next_f64(&mut self) -> f64 { ((self.next_u64() >> 11) as f64) / ((1u64 << 53) as f64) }
    pub fn below(&mut self, n: u64) -> u64 { if n == 0 { 0 } else { self.next_u64() % n } }
    pub fn chance(&mut self, p: f64) -> bool { self.next_f64() < p }
    /// Derived stream; does not advance the parent, so adding a system cannot
    /// perturb other systems' sequences.
    pub fn fork(&self, label: &str) -> Rng {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for b in label.bytes() { h ^= b as u64; h = h.wrapping_mul(0x0000_0100_0000_01b3); }
        Rng::new(self.state ^ h)
    }
}

// ---------- Clock ----------
#[derive(Clone, Debug)]
pub struct Clock { pub tick: u64 }
impl Clock {
    pub fn new() -> Self { Clock { tick: 0 } }
    pub fn advance(&mut self, n: u64) { self.tick += n; }
}

#[derive(Clone, Debug)]
pub struct Calendar { pub ticks_per_day: u64, pub days_per_year: u64 }
impl Default for Calendar {
    fn default() -> Self { Calendar { ticks_per_day: 24, days_per_year: 360 } }
}
impl Calendar {
    /// Returns (year, day_of_year, tick_of_day), all zero-based except year counting from 0.
    pub fn date(&self, tick: u64) -> (u64, u64, u64) {
        let day = tick / self.ticks_per_day.max(1);
        let tod = tick % self.ticks_per_day.max(1);
        (day / self.days_per_year.max(1), day % self.days_per_year.max(1), tod)
    }
    /// Fractional hour of day in [0.0, 24.0) regardless of ticks_per_day.
    pub fn hour_of_day(&self, tick: u64) -> f64 {
        let tpd = self.ticks_per_day.max(1) as f64;
        ((tick % self.ticks_per_day.max(1)) as f64) * 24.0 / tpd
    }
    /// Night is 18:00..06:00 local solar time.
    pub fn is_night(&self, tick: u64) -> bool {
        let h = self.hour_of_day(tick);
        h >= 18.0 || h < 6.0
    }
}

// ---------- Events (causal log) ----------
#[derive(Clone, Debug)]
pub struct Event {
    pub id: u64,
    pub tick: u64,
    pub actors: Vec<u64>,
    pub kind: String,
    pub text: String,
    pub cause: Option<u64>,
}

#[derive(Clone, Debug, Default)]
pub struct EventLog {
    events: BTreeMap<u64, Event>,
    next: u64,
}

impl EventLog {
    pub fn new() -> Self { EventLog::default() }
    pub fn push(&mut self, tick: u64, actors: Vec<u64>, kind: &str, text: &str, cause: Option<u64>) -> Result<u64, String> {
        if let Some(c) = cause {
            if !self.events.contains_key(&c) { return Err(format!("invalid cause {}", c)); }
        }
        let id = self.next;
        self.next += 1;
        self.events.insert(id, Event { id, tick, actors, kind: kind.to_string(), text: text.to_string(), cause });
        Ok(id)
    }
    pub fn get(&self, id: u64) -> Option<&Event> { self.events.get(&id) }
    pub fn len(&self) -> usize { self.events.len() }
    /// Most recent events, chronological order (oldest first).
    pub fn recent(&self, limit: usize) -> Vec<Event> {
        let mut out: Vec<Event> = self.events.values().rev().take(limit).cloned().collect();
        out.reverse();
        out
    }
    pub fn chain(&self, mut id: u64) -> Vec<Event> {
        let mut out = Vec::new();
        let mut guard = 0usize;
        while let Some(ev) = self.events.get(&id) {
            out.push(ev.clone());
            match ev.cause { Some(c) => { id = c; guard += 1; if guard > self.events.len() + 1 { break; } } None => break }
        }
        out.reverse();
        out
    }
}

fn default_visible_true() -> bool { true }

/// Scene entity snapshot for the NIU shell viewport
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EntitySnapshot {
    pub id: String,
    pub name: String,
    pub entity_type: String,
    pub position: [f32; 3],
    pub rotation: [f32; 3],
    pub scale: [f32; 3],
    /// Editor hierarchy parent raw id ("" = scene root). Scene v3+.
    #[serde(default)]
    pub parent_id: String,
    /// Editor visibility (hidden entities still simulate). Scene v3+.
    #[serde(default = "default_visible_true")]
    pub visible: bool,
    /// Editor component tags attached by the user. Scene v3+.
    #[serde(default)]
    pub components: Vec<String>,
    /// Sim mass in kg (parcels: Parcel.mass; agents: nominal 70;
    /// organisms: biomass; terrain cells: 0). Scene v4+.
    #[serde(default)]
    pub mass: f64,
    /// Organism species id (organisms only; None otherwise). Scene v5+.
    #[serde(default)]
    pub organism_species: Option<u8>,
    /// Organism age in ticks (organisms only).
    #[serde(default)]
    pub organism_age: f64,
    /// Per-instance size multiplier override (organisms only; None = 1).
    #[serde(default)]
    pub size_mul: Option<f64>,
    /// Species morphology for viewport rendering (organisms only);
    /// read live from the species registry at snapshot time so editor
    /// `species_set` edits show up immediately. Scene v5+.
    #[serde(default)]
    pub org_height_m: f64,
    #[serde(default)]
    pub org_crown_m: f64,
    #[serde(default)]
    pub org_branches: u32,
    /// Current dominant urge: strength 0..1 and kind
    /// (organisms: 1 hunger, 2 breed, 3 habitat, 4 sick;
    /// agents: 10+goal). Computed in finish_snapshot. Scene v5+.
    #[serde(default)]
    pub org_urge: f64,
    #[serde(default)]
    pub org_urge_kind: u8,
    /// Organism sickness 0..1 and local environment at snapshot time
    /// (organisms only; drives viewport infection/env tinting).
    #[serde(default)]
    pub org_sick: f64,
    #[serde(default)]
    pub org_env_water: f64,
    #[serde(default)]
    pub org_env_temp_c: f64,
    #[serde(default)]
    pub org_env_pollution: f64,
    #[serde(default)]
    pub org_env_ph: f64,
    /// GLB model path for this entity (parcels/structures; "" = procedural).
    #[serde(default)]
    pub model_path: Option<String>,
    /// Agent fields surfaced for Inspector / Medical / Emotion UI.
    #[serde(default)]
    pub health: f64,
    #[serde(default)]
    pub age: f64,
    #[serde(default)]
    pub job: String,
    #[serde(default)]
    pub disabilities: Vec<String>,
}

// ---------- Spatial hash (deterministic iteration) ----------
#[derive(Clone, Debug)]
pub struct SpatialHash {
    cell: f64,
    cells: BTreeMap<(i64, i64, i64), Vec<u64>>,
    pos: BTreeMap<u64, [f64; 3]>,
}

impl SpatialHash {
    pub fn new(cell: f64) -> Self { SpatialHash { cell: if cell > 0.0 { cell } else { 1.0 }, cells: BTreeMap::new(), pos: BTreeMap::new() } }
    fn cell_of(&self, p: [f64; 3]) -> (i64, i64, i64) {
        ((p[0] / self.cell).floor() as i64, (p[1] / self.cell).floor() as i64, (p[2] / self.cell).floor() as i64)
    }
    pub fn rebuild(&mut self, items: &[(u64, [f64; 3])]) {
        self.cells.clear();
        self.pos.clear();
        let mut sorted: Vec<(u64, [f64; 3])> = items.to_vec();
        sorted.sort_by_key(|(id, _)| *id);
        for (id, p) in sorted {
            self.pos.insert(id, p);
            self.cells.entry(self.cell_of(p)).or_default().push(id);
        }
    }
    pub fn neighbors(&self, center: [f64; 3], radius: f64) -> Vec<u64> {
        let lo = self.cell_of([center[0] - radius, center[1] - radius, center[2] - radius]);
        let hi = self.cell_of([center[0] + radius, center[1] + radius, center[2] + radius]);
        let mut found: BTreeSet<u64> = BTreeSet::new();
        for x in lo.0..=hi.0 { for y in lo.1..=hi.1 { for z in lo.2..=hi.2 {
            if let Some(ids) = self.cells.get(&(x, y, z)) {
                for id in ids {
                    if let Some(p) = self.pos.get(id) {
                        let d2 = (p[0]-center[0]).powi(2) + (p[1]-center[1]).powi(2) + (p[2]-center[2]).powi(2);
                        if d2 <= radius * radius { found.insert(*id); }
                    }
                }
            }
        }}}
        found.into_iter().collect()
    }
}

// ---------- Parcels (material chunks; stepped by solver adapters) ----------
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Parcel {
    /// Box full extents in metres (ignored for spheres except nothing).
    pub size: [f64; 3],
    /// > 0 means a sphere of this radius instead of a box.
    pub radius: f64,
    pub mass: f64,
    pub friction: f64,
    pub restitution: f64,
    pub fixed: bool,
    /// Burnable content (kg of wood-like fuel). 0 = inert (stone, metal...).
    pub fuel: f64,
    /// Ash residue produced by burning (kg).
    pub ash: f64,
    /// Parcel temperature in Kelvin (298.15 = ambient unless burning).
    pub temp_k: f64,
    /// Iron content (kg) available to oxidize. 0 = not iron-bearing.
    pub iron: f64,
    /// Rust formed so far (kg); iron converts to rust when wet, mass kept.
    pub rust: f64,
    /// Magic bond partner (raw parcel id, 0 = none): bound parcels keep
    /// their relative offset every tick (enforce_bonds).
    pub bond: u64,
    /// Offset from the bond partner's centre when the bond was made.
    pub bond_dx: f64,
    pub bond_dy: f64,
    pub bond_dz: f64,
    /// Exposure history for aging/decay
    pub sun_dose: f64,
    pub wet_cycles: f64,
    pub oxygen_dose: f64,
    pub temp_integral: f64,
    pub contact_stress: f64,
    pub pollutant_dose: f64,
    /// Biological growth on surface
    pub moss: f64,
    pub fungi: f64,
    pub root_intrusion: f64,
    pub lichen: f64,
    pub algae: f64,
    pub corrosion: f64,
    /// Derived material property degradation
    pub toughness: f64,
    pub strength: f64,
    pub integrity: f64,
}

impl Parcel {
    pub fn box_(size: [f64; 3], mass: f64, friction: f64) -> Self {
        Parcel { size, radius: 0.0, mass, friction, restitution: 0.0, fixed: false, fuel: 0.0, ash: 0.0, temp_k: 298.15, iron: 0.0, rust: 0.0, bond: 0, bond_dx: 0.0, bond_dy: 0.0, bond_dz: 0.0, sun_dose: 0.0, wet_cycles: 0.0, oxygen_dose: 0.0, temp_integral: 0.0, contact_stress: 0.0, pollutant_dose: 0.0, moss: 0.0, fungi: 0.0, root_intrusion: 0.0, lichen: 0.0, algae: 0.0, corrosion: 0.0, toughness: 1.0, strength: 1.0, integrity: 1.0 }
    }
    pub fn sphere(radius: f64, mass: f64, friction: f64) -> Self {
        Parcel { size: [radius * 2.0; 3], radius, mass, friction, restitution: 0.0, fixed: false, fuel: 0.0, ash: 0.0, temp_k: 298.15, iron: 0.0, rust: 0.0, bond: 0, bond_dx: 0.0, bond_dy: 0.0, bond_dz: 0.0, sun_dose: 0.0, wet_cycles: 0.0, oxygen_dose: 0.0, temp_integral: 0.0, contact_stress: 0.0, pollutant_dose: 0.0, moss: 0.0, fungi: 0.0, root_intrusion: 0.0, lichen: 0.0, algae: 0.0, corrosion: 0.0, toughness: 1.0, strength: 1.0, integrity: 1.0 }
    }
    /// Lowest point relative to centre, for ground-clearance checks.
    pub fn volume(&self) -> f64 {
        if self.radius > 0.0 {
            4.0 / 3.0 * std::f64::consts::PI * self.radius.powi(3)
        } else {
            self.size[0] * self.size[1] * self.size[2]
        }
    }
    pub fn half_height(&self) -> f64 {
        if self.radius > 0.0 { self.radius } else { self.size[1] * 0.5 }
    }
}

// ---------- Settings (device tiers + optional GPU granular backend) ----------
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum DeviceTier { UltraLow, Low, Standard }

impl DeviceTier {
    pub fn as_str(&self) -> &'static str {
        match self { DeviceTier::UltraLow => "ultra_low", DeviceTier::Low => "low", DeviceTier::Standard => "standard" }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s { "ultra_low" => Some(DeviceTier::UltraLow), "low" => Some(DeviceTier::Low), "standard" => Some(DeviceTier::Standard), _ => None }
    }
}

/// Measured-budget caps per device tier (see examples/budgets.rs for the
/// measurement harness). Caps are enforced by World::check_budget.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PerfBudget {
    pub device_tier: DeviceTier,
    pub max_cells: usize,
    pub max_agents: usize,
    pub max_parcels: usize,
    pub max_grain_piles: usize,
    pub target_ms_per_tick: f64,
}

impl DeviceTier {
    pub fn perf_budget(&self) -> PerfBudget {
        match self {
            DeviceTier::UltraLow => PerfBudget { device_tier: *self, max_cells: 4_096, max_agents: 64, max_parcels: 512, max_grain_piles: 256, target_ms_per_tick: 16.0 },
            DeviceTier::Low => PerfBudget { device_tier: *self, max_cells: 16_384, max_agents: 256, max_parcels: 2_048, max_grain_piles: 1_024, target_ms_per_tick: 16.0 },
            DeviceTier::Standard => PerfBudget { device_tier: *self, max_cells: 1_000_000, max_agents: 4_096, max_parcels: 20_000, max_grain_piles: 8_192, target_ms_per_tick: 16.0 },
        }
    }
}

/// How soil/mud/sand parcels are simulated. `RigidOnly` (default) uses
/// rigid parcels everywhere, including weak devices. `DemGpu` opts in to
/// per-grain GPU DEM (Chrono::DEM, CUDA) and is only valid on Standard tier.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum GranularBackend { RigidOnly, DemGpu }

impl GranularBackend {
    pub fn as_str(&self) -> &'static str {
        match self { GranularBackend::RigidOnly => "rigid_only", GranularBackend::DemGpu => "dem_gpu" }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s { "rigid_only" => Some(GranularBackend::RigidOnly), "dem_gpu" => Some(GranularBackend::DemGpu), _ => None }
    }
}

#[derive(Clone, Debug)]
pub struct EngineSettings {
    pub device_tier: DeviceTier,
    pub granular: GranularBackend,
    // Renderer & simulation budgets (driven by device tier, overridable)
    pub shadow_map_size: u32,
    pub max_texture_size: u32,
    pub max_grains: usize,
    pub max_particles: usize,
    pub bloom_enabled: bool,
    pub render_lod_bias: f32,
    pub sim_cadence_ms: f32,
    pub headless_sim: bool,
    pub dem_step_size: f32,
    pub autosave_sec: u32,
    // Chunk rebuild interval in ticks (60 = every second at 60 Hz).
    // Lower = more frequent rebuilds but higher CPU cost; 0 disables automatic rebuild.
    pub chunk_rebuild_ticks: u64,
}

impl Default for EngineSettings {
    fn default() -> Self {
        EngineSettings {
            device_tier: DeviceTier::Standard,
            granular: GranularBackend::RigidOnly,
            shadow_map_size: 2048,
            max_texture_size: 2048,
            max_grains: 4096,
            max_particles: 1024,
            bloom_enabled: false,
            render_lod_bias: 1.0,
            sim_cadence_ms: 16.0,
            headless_sim: false,
            dem_step_size: 0.002,
            autosave_sec: 120,
            chunk_rebuild_ticks: 60,
        }
    }
}

impl EngineSettings {
    /// Policy gate: GPU DEM on a weak tier is refused up front, never
    /// silently downgraded mid-run.
    pub fn validate(&self) -> Result<(), String> {
        if self.granular == GranularBackend::DemGpu && self.device_tier != DeviceTier::Standard {
            return Err(format!("dem_gpu requires standard device tier, got {}", self.device_tier.as_str()));
        }
        Ok(())
    }

    /// Auto-detect device tier from available CPU parallelism.
    /// Uses std::thread::available_parallelism() to map to UltraLow/Low/Standard.
    pub fn auto_detect() -> Self {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4);
        let tier = DeviceTier::for_cores(cores);
        EngineSettings {
            device_tier: tier,
            ..EngineSettings::default()
        }
    }

    /// Apply tier-based defaults for renderer/simulation settings.
    /// Call after loading or changing device_tier to reset budget-driven fields.
    pub fn apply_tier_defaults(&mut self) {
        match self.device_tier {
            DeviceTier::UltraLow => {
                self.shadow_map_size = 512;
                self.max_texture_size = 512;
                self.max_grains = 256;
                self.max_particles = 256;
                self.bloom_enabled = false;
                self.render_lod_bias = 0.5;
                self.sim_cadence_ms = 33.3;
                self.headless_sim = true;
                self.dem_step_size = 0.004;
                self.autosave_sec = 120;
            }
            DeviceTier::Low => {
                self.shadow_map_size = 1024;
                self.max_texture_size = 1024;
                self.max_grains = 1024;
                self.max_particles = 512;
                self.bloom_enabled = false;
                self.render_lod_bias = 0.75;
                self.sim_cadence_ms = 16.0;
                self.headless_sim = false;
                self.dem_step_size = 0.002;
                self.autosave_sec = 120;
            }
            DeviceTier::Standard => {
                self.shadow_map_size = 2048;
                self.max_texture_size = 2048;
                self.max_grains = 4096;
                self.max_particles = 1024;
                self.bloom_enabled = true;
                self.render_lod_bias = 1.0;
                self.sim_cadence_ms = 16.0;
                self.headless_sim = false;
                self.dem_step_size = 0.002;
                self.autosave_sec = 120;
            }
        }
    }
    pub fn to_json(&self) -> String {
        serde_json::json!({
            "device_tier": self.device_tier.as_str(),
            "granular_backend": self.granular.as_str(),
            "shadow_map_size": self.shadow_map_size,
            "max_texture_size": self.max_texture_size,
            "max_grains": self.max_grains,
            "max_particles": self.max_particles,
            "bloom_enabled": self.bloom_enabled,
            "render_lod_bias": self.render_lod_bias,
            "sim_cadence_ms": self.sim_cadence_ms,
            "headless_sim": self.headless_sim,
            "dem_step_size": self.dem_step_size,
            "autosave_sec": self.autosave_sec,
        }).to_string()
    }
    pub fn from_json(s: &str) -> Result<Self, String> {
        let v: serde_json::Value = serde_json::from_str(s).map_err(|e| e.to_string())?;
        let tier = v.get("device_tier").and_then(|x| x.as_str()).unwrap_or("standard");
        let gran = v.get("granular_backend").and_then(|x| x.as_str()).unwrap_or("rigid_only");
        let mut settings = EngineSettings {
            device_tier: DeviceTier::parse(tier).ok_or_else(|| format!("bad device_tier {}", tier))?,
            granular: GranularBackend::parse(gran).ok_or_else(|| format!("bad granular_backend {}", gran))?,
            shadow_map_size: v.get("shadow_map_size").and_then(|x| x.as_u64()).unwrap_or(2048) as u32,
            max_texture_size: v.get("max_texture_size").and_then(|x| x.as_u64()).unwrap_or(2048) as u32,
            max_grains: v.get("max_grains").and_then(|x| x.as_u64()).unwrap_or(4096) as usize,
            max_particles: v.get("max_particles").and_then(|x| x.as_u64()).unwrap_or(1024) as usize,
            bloom_enabled: v.get("bloom_enabled").and_then(|x| x.as_bool()).unwrap_or(false),
            render_lod_bias: v.get("render_lod_bias").and_then(|x| x.as_f64()).unwrap_or(1.0) as f32,
            sim_cadence_ms: v.get("sim_cadence_ms").and_then(|x| x.as_f64()).unwrap_or(16.0) as f32,
            headless_sim: v.get("headless_sim").and_then(|x| x.as_bool()).unwrap_or(false),
            dem_step_size: v.get("dem_step_size").and_then(|x| x.as_f64()).unwrap_or(0.002) as f32,
            autosave_sec: v.get("autosave_sec").and_then(|x| x.as_u64()).unwrap_or(120) as u32,
            chunk_rebuild_ticks: v.get("chunk_rebuild_ticks").and_then(|x| x.as_u64()).unwrap_or(60),
        };
        settings.apply_tier_defaults();
        settings.validate()?;
        Ok(settings)
    }
    pub fn save(&self, path: &std::path::Path) -> Result<(), String> {
        self.validate()?;
        std::fs::write(path, self.to_json()).map_err(|e| e.to_string())
    }
    pub fn load(path: &std::path::Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        Self::from_json(&text)
    }
}

// ---------- Terrain cells (diggable ground columns) ----------
// One entity per ground cell on a 1 m grid. Cells carry surface height,
// material and standing water; water flows between neighbours by surface
// height. This is the coarse layer that carries cause-and-effect across
// the whole map (floods, erosion, dug channels) while grains/chunks are
// the local detail layer on top of it.
pub const MAT_DIRT: u8 = 0;
pub const MAT_CLAY: u8 = 1;
pub const MAT_SAND: u8 = 2;
pub const MAT_STONE: u8 = 3;
pub const MAT_PATH: u8 = 4;
pub const MAT_MUD: u8 = 5;
pub const MAT_GRASS: u8 = 6;
pub const MAT_GRAVEL: u8 = 7;
pub const MAT_FARMLAND: u8 = 8;
pub const MIN_GROUND_H: f64 = -5.0;

/// Data-defined material properties (data/materials.json overrides):
/// density/heat per kg, erosion + slope behaviour, magic resonance and
/// flux capacity. Defaults reproduce the original hardcoded tables.
#[derive(Clone, Debug, PartialEq)]
pub struct MaterialDef {
    pub id: u8,
    pub name: String,
    /// Schema version for this material definition
    pub version: u32,
    pub density: f64,
    pub heat_capacity: f64,
    pub erodibility: f64,
    pub stable_slope: f64,
    /// Magic resonance 0..1: thermal casts are (1+resonance) efficient.
    pub resonance: f64,
    pub flux_capacity: f64,
    /// Element mass fractions (name, fraction), when defined by data.
    /// Density/heat/flux/resonance are then COMPUTED from composition
    /// (see recompute_from_elements) instead of hand-tuned table values.
    pub elements: Vec<(String, f64)>,
    /// Crystalline fraction 0..1 (drives computed flux capacity).
    pub crystallinity: f64,
    /// Per-channel coupling coefficients 0..1 (signed resonance may override
    /// via resonance_profile): [kinetic, thermal, electric, vital, growth,
    /// binding, light, mind, rate]. Computed from composition unless data
    /// overrides them.
    pub couplings: [f64; 9],
    /// Electrical conductivity 0..1 (0 = insulator, 1 = metal).
    pub electric_conductivity: f64,
    /// Breakdown potential scale for charge stored on a cell of this
    /// material: potential above this sparks/discharges.
    pub dielectric_strength: f64,
    /// Provenance of this material's numbers: data source citation, or ""
    /// when unknown. Empty means unverified (see confidence).
    pub source: String,
    /// Confidence 0..1 in the values above: 0 = no sourced measurement
    /// (provisional defaults), 1 = measured/reference data. Units are SI
    /// throughout (density kg/m3, heat capacity J/kg/K).
    pub confidence: f64,
}

/// Channel indices into MaterialDef.couplings / residue arrays.
pub const CH_KINETIC: usize = 0;
pub const CH_THERMAL: usize = 1;
pub const CH_ELECTRIC: usize = 2;
pub const CH_VITAL: usize = 3;
pub const CH_GROWTH: usize = 4;
pub const CH_BINDING: usize = 5;
pub const CH_LIGHT: usize = 6;
pub const CH_MIND: usize = 7;
pub const CH_RATE: usize = 8;
pub const CHANNEL_COUNT: usize = 9;

pub fn channel_index(name: &str) -> Option<usize> {
    Some(match name {
        "kinetic" => CH_KINETIC, "thermal" => CH_THERMAL, "electric" => CH_ELECTRIC,
        "vital" => CH_VITAL, "growth" => CH_GROWTH, "binding" => CH_BINDING,
        "light" => CH_LIGHT, "mind" => CH_MIND, "rate" | "time" => CH_RATE,
        _ => return None,
    })
}

/// Elemental (density kg/m3, specific heat J/kgK) table for computed
/// material properties. Pure-element values are CRC Handbook typicals.
/// O/H/N/Cl are bound-state approximations (oxide/water/chloride-bound),
/// documented in each material's `source` provenance.
pub fn element_props(name: &str) -> Option<(f64, f64)> {
    Some(match name {
        "Si" => (2330.0, 700.0), "O" => (1100.0, 900.0), "Al" => (2700.0, 897.0),
        "Fe" => (7870.0, 449.0), "Ca" => (1550.0, 647.0), "C" => (2260.0, 710.0),
        "H" => (200.0, 4180.0), "N" => (1000.0, 1040.0), "Mg" => (1740.0, 1020.0),
        "K" => (890.0, 757.0), "Na" => (970.0, 1230.0), "S" => (2070.0, 710.0),
        "Ti" => (4500.0, 523.0), "Cu" => (8960.0, 385.0), "Zn" => (7140.0, 388.0),
        "Sn" => (7280.0, 228.0), "Pb" => (11340.0, 129.0), "Cl" => (3200.0, 480.0),
        _ => return None,
    })
}

impl MaterialDef {
    fn mk(id: u8, name: &str, density: f64, hc: f64, erod: f64, slope: f64, res: f64, flux: f64) -> Self {
        let mut couplings = [0.0f64; 9]; couplings[CH_THERMAL] = res;
        MaterialDef { id, name: name.into(), version: 1, density, heat_capacity: hc, erodibility: erod, stable_slope: slope, resonance: res, flux_capacity: flux, elements: Vec::new(), crystallinity: 0.1, couplings, electric_conductivity: 0.0, dielectric_strength: 60.0, source: String::new(), confidence: 0.0 }
    }
    fn mk_el(id: u8, name: &str, erod: f64, slope: f64, crys: f64, elements: &[(&str, f64)]) -> Self {
        let mut m = Self::mk(id, name, 1200.0, 900.0, erod, slope, 0.0, 10.0);
        m.elements = elements.iter().map(|(n, f)| (n.to_string(), *f)).collect();
        m.crystallinity = crys;
        m.recompute_from_elements().expect("built-in elements are known");
        m
    }
    /// Compute density / heat capacity / flux capacity / resonance from
    /// element composition + crystallinity (mass-weighted elemental
    /// properties; flux grows with crystalline Si+O fraction and iron).
    pub fn recompute_from_elements(&mut self) -> Result<(), String> {
        if self.elements.is_empty() { return Ok(()); }
        let tot: f64 = self.elements.iter().map(|(_, f)| *f).sum();
        if tot <= 0.0 { return Err("material elements sum to zero".into()); }
        let mut dens = 0.0; let mut heat = 0.0; let mut sio = 0.0; let mut fe = 0.0;
        let mut metal = 0.0; let mut organic = 0.0; let mut ionic = 0.0; let mut cond = 0.0;
        for (name, frac) in &self.elements {
            let (d, h) = element_props(name).ok_or_else(|| format!("unknown element {}", name))?;
            let w = frac / tot;
            dens += w * d; heat += w * h;
            if name == "Si" || name == "O" { sio += w; }
            if name == "Fe" { fe += w; }
            match name.as_str() {
                "Fe" => { metal += w; cond += w * 0.9; }
                "Cu" => { metal += w; cond += w * 1.0; }
                "Zn" => { metal += w; cond += w * 0.6; }
                "Sn" => { metal += w; cond += w * 0.5; }
                "Pb" => { metal += w; cond += w * 0.3; }
                "C" | "H" | "N" => organic += w,
                "Na" | "K" | "Ca" | "Mg" => ionic += w,
                _ => {}
            }
        }
        self.density = dens;
        self.heat_capacity = heat;
        self.flux_capacity = 6.0 + 24.0 * self.crystallinity * sio + 10.0 * fe;
        self.resonance = ((self.flux_capacity - 8.0) / 60.0).max(0.0);
        self.electric_conductivity = cond.clamp(0.0, 1.0);
        self.dielectric_strength = 30.0 + 70.0 * (1.0 - metal).clamp(0.0, 1.0);
        let bind = (self.crystallinity * sio).clamp(0.0, 1.0);
        self.couplings = [
            (0.15 + 0.85 * metal).clamp(0.0, 1.0),
            self.resonance.clamp(0.0, 1.0),
            self.electric_conductivity,
            (organic * 1.5).clamp(0.0, 1.0),
            (organic * 1.2).clamp(0.0, 1.0),
            bind,
            (0.25 + 0.75 * (1.0 - metal)).clamp(0.0, 1.0),
            (ionic * 3.0).clamp(0.0, 1.0),
            bind * 0.5,
        ];
        Ok(())
    }
    pub fn defaults() -> Vec<Self> {
        // Provenance strings/confidence mirror tools/gen_materials56.py
        // PROVENANCE for the core 5 (calibration, 2026-12-14) so code
        // defaults and data/materials.json agree.
        let elem = "density/cp from CRC elemental values via composition; erosion/slope engine-tuned";
        let mut v = vec![
            Self::mk_el(MAT_DIRT, "dirt", 1.0, 1.2, 0.1, &[("Si",0.24),("O",0.46),("Al",0.07),("Fe",0.03),("C",0.04),("H",0.07),("Ca",0.02),("N",0.01),("Mg",0.02)]),
            Self::mk_el(MAT_CLAY, "clay", 0.4, 1.6, 0.3, &[("Si",0.20),("O",0.47),("Al",0.12),("Fe",0.02),("H",0.08),("Ca",0.01)]),
            Self::mk_el(MAT_SAND, "sand", 1.2, 1.0, 0.1, &[("Si",0.33),("O",0.53),("Al",0.04),("Fe",0.01)]),
            Self::mk_el(MAT_STONE, "stone", 0.05, 3.0, 0.8, &[("Si",0.27),("O",0.46),("Al",0.08),("Ca",0.05),("Fe",0.04),("Mg",0.02),("K",0.02),("Na",0.02)]),
            Self::mk_el(MAT_PATH, "path", 0.5, 1.2, 0.2, &[("Si",0.25),("O",0.46),("Al",0.07),("Fe",0.03),("C",0.02),("H",0.05),("Ca",0.02)]),
            Self::mk_el(MAT_MUD, "mud", 1.35, 0.65, 0.05, &[("Si",0.21),("O",0.48),("Al",0.08),("Fe",0.03),("H",0.14),("C",0.05),("Ca",0.01)]),
            Self::mk_el(MAT_GRASS, "grass", 0.35, 1.45, 0.08, &[("Si",0.20),("O",0.46),("Al",0.06),("Fe",0.02),("C",0.10),("H",0.10),("N",0.03),("Ca",0.02)]),
            Self::mk_el(MAT_GRAVEL, "gravel", 0.25, 1.35, 0.65, &[("Si",0.30),("O",0.49),("Al",0.06),("Ca",0.06),("Fe",0.03),("Mg",0.02)]),
            Self::mk_el(MAT_FARMLAND, "farmland", 0.90, 1.00, 0.08, &[("Si",0.22),("O",0.45),("Al",0.06),("Fe",0.02),("C",0.09),("H",0.09),("N",0.04),("Mg",0.01),("K",0.02)]),
        ];
        for m in &mut v {
            let (prefix, conf) = match m.id {
                MAT_DIRT => ("representative soil composition", 0.40),
                MAT_CLAY => ("kaolinite-leaning representative composition", 0.45),
                MAT_SAND => ("quartz-dominated representative composition (SiO2-leaning)", 0.60),
                MAT_STONE => ("generic silicate rock representative composition", 0.50),
                MAT_PATH => ("compacted soil/gravel representative composition", 0.40),
                MAT_MUD => ("saturated silt/clay mud composition", 0.45),
                MAT_GRASS => ("root-bound meadow turf topsoil composition", 0.45),
                MAT_GRAVEL => ("coarse river gravel silicate composition", 0.55),
                MAT_FARMLAND => ("tilled agricultural loam composition", 0.45),
                _ => continue,
            };
            m.source = format!("{}; {}", prefix, elem);
            m.confidence = conf;
        }
        v
    }
    fn apply_json(&mut self, v: &serde_json::Value) -> Result<(), String> {
        let num = |k: &str, slot: &mut f64| -> Result<(), String> {
            if let Some(x) = v.get(k) { *slot = x.as_f64().ok_or_else(|| format!("material field {} not a number", k))?; }
            Ok(())
        };
        if let Some(n) = v.get("name").and_then(|x| x.as_str()) { self.name = n.to_string(); }
        if let Some(el) = v.get("elements") {
            let arr = el.as_array().ok_or("material elements not an array")?;
            let mut parsed = Vec::new();
            for e in arr {
                let ea = e.as_array().ok_or("bad element entry")?;
                let en = ea.first().and_then(|x| x.as_str()).ok_or("bad element name")?;
                let ef = ea.get(1).and_then(|x| x.as_f64()).ok_or("bad element fraction")?;
                if element_props(en).is_none() { return Err(format!("unknown element {}", en)); }
                parsed.push((en.to_string(), ef));
            }
            self.elements = parsed;
        }
        num("crystallinity", &mut self.crystallinity)?;
        if v.get("elements").is_some() { self.recompute_from_elements()?; }
        num("density", &mut self.density)?;
        num("heat_capacity", &mut self.heat_capacity)?;
        num("erodibility", &mut self.erodibility)?;
        num("stable_slope", &mut self.stable_slope)?;
        num("resonance", &mut self.resonance)?;
        num("flux_capacity", &mut self.flux_capacity)?;
        num("electric_conductivity", &mut self.electric_conductivity)?;
        num("dielectric_strength", &mut self.dielectric_strength)?;
        if let Some(s) = v.get("source") { self.source = s.as_str().ok_or("material field source not a string")?.to_string(); }
        num("confidence", &mut self.confidence)?;
        if !(self.confidence >= 0.0 && self.confidence <= 1.0) {
            return Err(format!("material {} confidence {} outside 0..1", self.name, self.confidence));
        }
        for key in ["couplings", "resonance_profile"] {
            if let Some(arr) = v.get(key) {
                let arr = arr.as_array().ok_or_else(|| format!("material {} not an array", key))?;
                if arr.len() > CHANNEL_COUNT { return Err(format!("material {} too long", key)); }
                for (i, x) in arr.iter().enumerate() {
                    self.couplings[i] = x.as_f64().ok_or_else(|| format!("material {}[{}] not a number", key, i))?;
                }
            }
        }
        if v.get("resonance").is_some() { self.couplings[CH_THERMAL] = self.resonance; }
        Ok(())
    }
}

impl DeviceTier {
    /// Suggested tier from available CPU parallelism (device inventory).
    pub fn for_cores(available: usize) -> Self {
        match available { 0..=2 => DeviceTier::UltraLow, 3..=4 => DeviceTier::Low, _ => DeviceTier::Standard }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct TerrainCell {
    pub gx: i32,
    pub gz: i32,
    /// Height of the solid surface (digging lowers it).
    pub ground_h: f64,
    /// Standing water depth on this cell (>= 0).
    pub water: f64,
    /// Dissolved pollutant amount riding the cell's water/soil. Flows with
    /// water (by concentration) and decays in tick_terrain.
    pub pollution: f64,
    /// Dead organic matter in the cell: plant nutrient, grazer corpse/parcel remains.
    pub detritus: f64,
    /// Excess heat stored in the cell (MJ above ambient): spreads to
    /// neighbours, radiates away, ignites fuel and scorches organisms.
    pub heat: f64,
    /// Stored light (magic light / glow) 0..: decays each terrain tick.
    pub glow: f64,
    /// Local time rate multiplier (magic time aspect): 1.0 = normal.
    /// Biology in this cell runs at this rate; global tick never changes.
    pub time_scale: f64,
    /// Soil/water acidity (7 = neutral): pollution acidifies, stone buffers.
    pub ph: f64,
    /// Dissolved CO2 loading: decays, nudges pH down (carbonate chemistry lite).
    pub co2: f64,
    /// Frozen water amount (phase change): forms below 0 C, melts above 2 C.
    pub ice: f64,
    /// Cell temperature in Celsius: relaxes to ambient, warmed by stored heat.
    pub temp_c: f64,
    /// Cumulative wetness exposure 0..1 (weathering history, not uniform noise).
    pub wet_history: f64,
    /// Sun/UV exposure dose (accumulated).
    pub sun_dose: f64,
    /// Wet/dry cycle count (exposure history).
    pub wet_cycles: f64,
    /// Oxygen exposure dose.
    pub oxygen_dose: f64,
    /// Temperature integral (degree-ticks above ambient).
    pub temp_integral: f64,
    /// Contact/impact stress accumulated.
    pub contact_stress: f64,
    /// Pollutant/salt exposure dose.
    pub pollutant_dose: f64,
    /// Soil nutrient pool: detritus mineralises into this; producers feed on it.
    pub nutrients: f64,
    pub material: u8,
    /// Id of the last causal event that disturbed this cell (dig/failure),
    /// or u64::MAX if none. Lets failures point back at their trigger.
    pub last_event: u64,
}

impl TerrainCell {
    pub fn new(gx: i32, gz: i32, ground_h: f64, material: u8) -> Self {
        TerrainCell { gx, gz, ground_h, water: 0.0, pollution: 0.0, detritus: 0.0, heat: 0.0, glow: 0.0, time_scale: 1.0, ph: 7.0, co2: 0.0, ice: 0.0, temp_c: 12.0, wet_history: 0.0, sun_dose: 0.0, wet_cycles: 0.0, oxygen_dose: 0.0, temp_integral: 0.0, contact_stress: 0.0, pollutant_dose: 0.0, nutrients: 0.0, material, last_event: u64::MAX }
    }
    /// Water surface elevation = ground + standing water.
    pub fn surface(&self) -> f64 { self.ground_h + self.water }
}

/// Renderer-facing terrain cell (heights/water/material per grid cell).
/// Sent in `scene` responses (scene_version 2) so viewports render the real
/// grid instead of preview data. `material` is the core material id (u8).
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct TerrainCellSnapshot {
    pub gx: i32,
    pub gz: i32,
    pub height: f64,
    pub water: f64,
    pub material: u8,
    pub heat: f64,
    pub pollution: f64,
}

// ---------- Species data (DEB-lite parameters, loaded from JSON) ----------
// Per-species numbers live in data files (data/species.json, scenario
// "species" arrays), not scattered as literals through the tick code.
// Defaults below reproduce the original slice-1 behaviour exactly.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct SpeciesDef {
    pub id: u8,
    pub name: String,
    /// Schema version for this species definition
    pub version: u32,
    pub diet: u8, // 0 producer, 1 grazer (eats plants), 2 detritivore cohort
    pub assim_rate: f64,
    pub maint_rate: f64,
    pub reserve_fraction: f64,
    pub growth_frac: f64,
    pub water_use_ratio: f64,
    pub nutrient_use_ratio: f64,
    pub nutrient_boost: f64,
    pub nutrient_cap: f64,
    pub pollution_coeff: f64,
    pub bite_fraction: f64,
    pub bite_cap: f64,
    pub assim_efficiency: f64,
    pub seed_biomass: f64,
    pub seed_cost: f64,
    pub seedling_biomass: f64,
    pub seedling_energy: f64,
    pub breed_biomass: f64,
    pub breed_energy_min: f64,
    pub breed_cost_biomass: f64,
    pub breed_cost_energy: f64,
    pub offspring_biomass: f64,
    pub offspring_energy: f64,
    pub carrying_capacity: f64,
    pub cohort_growth: f64,
    pub cohort_mortality: f64,
    pub biomass_per: f64,
    /// Lifespan in ticks (0 = effectively immortal); senescence ramps
    /// maintenance up and growth down in the last 15% of life.
    pub lifespan: f64,
    /// Kleiber maintenance exponent: cost ~ maint_rate * biomass^exp
    /// (animals 0.75, plants 1.0). Audited ranges: docs/DEB_AUDIT.md.
    pub maint_exponent: f64,
    /// Display category for the editor Organisms panel
    /// ("producer" | "animal" | "fungus" | "bacteria" | "virus" | "creature").
    pub category: String,
    /// Mature height (m) — viewport morphology + growth target feel.
    pub mature_height_m: f64,
    /// Crown/canopy radius (m) for producers; body radius for animals.
    pub crown_radius_m: f64,
    /// Branch/frond count rendered for producers (0 = non-plant).
    pub branch_count: u32,
    /// Cell steps per tick for roaming diets (0 = rooted).
    pub roam_rate: f64,
    /// Habitat: standing water below this stresses the organism
    /// (producer intake + seeding/movement scoring use it directly).
    pub habitat_water_min: f64,
    /// Habitat temperature band (deg C); outside it growth fades.
    pub temp_min_c: f64,
    pub temp_max_c: f64,
    /// Habitat pH band; outside it growth fades.
    pub ph_min: f64,
    pub ph_max: f64,
    /// Aggression: predator bite pressure + territorial competition.
    pub aggression: f64,
    /// Appetite: bite intake multiplier for animal diets.
    pub appetite: f64,
    /// Detail level: 0 ambient (age/death only, near-zero cost),
    /// 1 basic (eat/grow/breed), 2 full (+ habitat/mate seeking,
    /// pollination preference, wider perception). Per-instance
    /// `detail` overrides beat this species default.
    pub detail_level: u8,
    /// Taxonomy: parent species id (255 = root/no parent). Children
    /// inherit every unset field from the parent at definition time.
    pub parent: u8,
    /// Scientific (Latin) name for display, e.g. "Quercus robur".
    pub sci_name: String,
    /// Free-form trait tags: nocturnal, diurnal, aquatic, undead,
    /// spirit, fiend, flying, boss, ... (behaviour hooks key off these).
    pub tags: Vec<String>,
    /// Fiend aura: heat added to the home cell per tick (0 = none).
    pub aura_heat: f64,
    /// Immunity 0..1: scales infection accumulation down; sick decays faster.
    pub immunity: f64,
    /// Fruiting rate (events per tick when mature; 0 = never fruits).
    pub fruit_rate: f64,
    /// Seed germination chance 0..1 when fruit is eaten/dropped.
    pub seed_rate: f64,
    /// Behaviour mode: 0 full simulation, 1 script-only (built-in agency
    /// suppressed), 2 hybrid (simulation + species/individual script).
    pub behavior_mode: u8,
}

impl SpeciesDef {
    /// DEB-style audit derivation (Kooijman-inspired scaling, calibrated
    /// so textbook reference species reproduce the tuned values):
    /// maintenance coefficient scales as lifespan^-1/4 (long-lived =
    /// cheaper per unit time) and mature-mass^-1/4 (Kleiber), with a
    /// producer discount (photosynthetic maintenance in light units).
    /// Plant assimilation scales weakly with lifespan and mature mass.
    /// Returns (assim_rate, maint_rate); consumers keep tuned values
    /// unless their data sets "deb": true (see load_species_json).
    pub fn deb_derived(&self) -> (f64, f64) {
        let mature = if self.breed_biomass > 0.0 { self.breed_biomass } else { self.seed_biomass.max(1.0) };
        let life_ref = if self.lifespan > 0.0 { self.lifespan } else { 6000.0 };
        let maint = 0.045 * (life_ref / 6000.0).powf(-0.25) * (mature / 4.0).powf(-0.25)
            * if self.maint_exponent >= 0.99 { 0.45 } else { 1.0 };
        let assim = if self.diet == 0 {
            0.12 * (life_ref / 20000.0).powf(0.1) * (mature / 3.0).powf(0.1)
        } else { self.assim_rate };
        (assim, maint)
    }

    pub fn habitat_factor(&self, cell: &TerrainCell) -> f64 {
        let mut f = 1.0f64;
        let td = if cell.temp_c < self.temp_min_c { self.temp_min_c - cell.temp_c }
            else if cell.temp_c > self.temp_max_c { cell.temp_c - self.temp_max_c } else { 0.0 };
        if td > 0.0 { f *= (1.0 - td / 15.0).clamp(0.1, 1.0); }
        let pd = if cell.ph < self.ph_min { self.ph_min - cell.ph }
            else if cell.ph > self.ph_max { cell.ph - self.ph_max } else { 0.0 };
        if pd > 0.0 { f *= (1.0 - pd / 2.5).clamp(0.1, 1.0); }
        f
    }

    /// Habitat suitability score for seeding/movement choices:
    /// wetter + cleaner + in-band temperature/pH scores higher.
    pub fn habitat_score(&self, cell: &TerrainCell) -> f64 {
        let td = if cell.temp_c < self.temp_min_c { self.temp_min_c - cell.temp_c }
            else if cell.temp_c > self.temp_max_c { cell.temp_c - self.temp_max_c } else { 0.0 };
        let pd = if cell.ph < self.ph_min { self.ph_min - cell.ph }
            else if cell.ph > self.ph_max { cell.ph - self.ph_max } else { 0.0 };
        cell.water * 2.0 - cell.pollution * 3.0 - td * 0.05 - pd * 0.5
    }

    /// Live-edit one numeric field (editor `species_set`). Whitelist
    /// enforced here so saves/UI share one definition of editable keys.
    pub fn set_field(&mut self, field: &str, value: f64) -> Result<(), String> {
        match field {
            "assim_rate" => self.assim_rate = value,
            "maint_rate" => self.maint_rate = value,
            "lifespan" => self.lifespan = value,
            "pollution_coeff" => self.pollution_coeff = value,
            "seed_cost" => self.seed_cost = value,
            "seed_biomass" => self.seed_biomass = value,
            "breed_biomass" => self.breed_biomass = value,
            "breed_energy_min" => self.breed_energy_min = value,
            "breed_cost_biomass" => self.breed_cost_biomass = value,
            "breed_cost_energy" => self.breed_cost_energy = value,
            "offspring_biomass" => self.offspring_biomass = value,
            "offspring_energy" => self.offspring_energy = value,
            "seedling_biomass" => self.seedling_biomass = value,
            "seedling_energy" => self.seedling_energy = value,
            "assim_efficiency" => self.assim_efficiency = value,
            "water_use_ratio" => self.water_use_ratio = value,
            "nutrient_use_ratio" => self.nutrient_use_ratio = value,
            "nutrient_boost" => self.nutrient_boost = value,
            "nutrient_cap" => self.nutrient_cap = value,
            "maint_exponent" => self.maint_exponent = value,
            "bite_fraction" => self.bite_fraction = value,
            "bite_cap" => self.bite_cap = value,
            "growth_frac" => self.growth_frac = value,
            "reserve_fraction" => self.reserve_fraction = value,
            "mature_height_m" => self.mature_height_m = value,
            "crown_radius_m" => self.crown_radius_m = value,
            "branch_count" => self.branch_count = value.round().clamp(0.0, 64.0) as u32,
            "roam_rate" => self.roam_rate = value,
            "habitat_water_min" => self.habitat_water_min = value,
            "temp_min_c" => self.temp_min_c = value,
            "temp_max_c" => self.temp_max_c = value,
            "ph_min" => self.ph_min = value,
            "ph_max" => self.ph_max = value,
            "aggression" => self.aggression = value,
            "appetite" => self.appetite = value,
            "detail_level" => self.detail_level = value.round().clamp(0.0, 2.0) as u8,
            "aura_heat" => self.aura_heat = value,
            "immunity" => self.immunity = value.clamp(0.0, 1.0),
            "fruit_rate" => self.fruit_rate = value.max(0.0),
            "seed_rate" => self.seed_rate = value.clamp(0.0, 1.0),
            "behavior_mode" => self.behavior_mode = value.round().clamp(0.0, 2.0) as u8,
            other => return Err(format!("species_set: unknown field '{}'", other)),
        }
        Ok(())
    }
}

impl SpeciesDef {
    pub fn plant() -> Self {
        SpeciesDef {
            id: SP_PLANT, name: "plant".into(), version: 1, diet: 0,
            assim_rate: 0.12, maint_rate: 0.02, reserve_fraction: 0.3, growth_frac: 0.5,
            water_use_ratio: 0.5, nutrient_use_ratio: 0.1, nutrient_boost: 0.25, nutrient_cap: 4.0,
            pollution_coeff: 1.0, bite_fraction: 0.0, bite_cap: 0.0, assim_efficiency: 0.0,
            seed_biomass: 3.0, seed_cost: 0.5, seedling_biomass: 0.2, seedling_energy: 0.1,
            breed_biomass: 0.0, breed_energy_min: 0.0, breed_cost_biomass: 0.0, breed_cost_energy: 0.0,
            offspring_biomass: 0.0, offspring_energy: 0.0,
            carrying_capacity: 0.0, cohort_growth: 0.0, cohort_mortality: 0.0, biomass_per: 0.0,
            lifespan: 20000.0, maint_exponent: 1.0,
            category: "producer".into(), mature_height_m: 3.8, crown_radius_m: 1.6,
            branch_count: 2, roam_rate: 0.0,
            habitat_water_min: 0.15, temp_min_c: -5.0, temp_max_c: 40.0,
            ph_min: 4.0, ph_max: 9.0, aggression: 0.0, appetite: 1.0,
            detail_level: 1,
            parent: 255, sci_name: "Plantae primitiva".into(), tags: Vec::new(),
            aura_heat: 0.0, immunity: 0.1, fruit_rate: 0.01, seed_rate: 0.4, behavior_mode: 0,
        }
    }
    pub fn grazer() -> Self {
        SpeciesDef {
            id: SP_GRAZER, name: "grazer".into(), version: 1, diet: 1,
            assim_rate: 0.0, maint_rate: 0.045, reserve_fraction: 0.3, growth_frac: 0.5,
            water_use_ratio: 0.0, nutrient_use_ratio: 0.0, nutrient_boost: 0.0, nutrient_cap: 0.0,
            pollution_coeff: 1.0, bite_fraction: 0.25, bite_cap: 0.15, assim_efficiency: 0.65,
            seed_biomass: 0.0, seed_cost: 0.0, seedling_biomass: 0.0, seedling_energy: 0.0,
            breed_biomass: 4.0, breed_energy_min: 1.0, breed_cost_biomass: 1.0, breed_cost_energy: 0.5,
            offspring_biomass: 1.0, offspring_energy: 0.3,
            carrying_capacity: 0.0, cohort_growth: 0.0, cohort_mortality: 0.0, biomass_per: 0.0,
            lifespan: 6000.0, maint_exponent: 0.75,
            category: "animal".into(), mature_height_m: 1.1, crown_radius_m: 0.55,
            branch_count: 0, roam_rate: 0.2,
            habitat_water_min: 0.05, temp_min_c: -10.0, temp_max_c: 40.0,
            ph_min: 4.0, ph_max: 9.5, aggression: 0.05, appetite: 1.0,
            detail_level: 2,
            parent: 255, sci_name: "Herbivora grazer".into(), tags: Vec::new(),
            aura_heat: 0.0, immunity: 0.2, fruit_rate: 0.0, seed_rate: 0.0, behavior_mode: 0,
        }
    }
    pub fn insect() -> Self {
        SpeciesDef {
            id: SP_INSECT, name: "insect".into(), version: 1, diet: 2,
            assim_rate: 0.0, maint_rate: 0.0, reserve_fraction: 0.3, growth_frac: 0.5,
            water_use_ratio: 0.0, nutrient_use_ratio: 0.0, nutrient_boost: 0.0, nutrient_cap: 0.0,
            pollution_coeff: 1.0, bite_fraction: 0.0, bite_cap: 0.0, assim_efficiency: 0.0,
            seed_biomass: 0.0, seed_cost: 0.0, seedling_biomass: 0.0, seedling_energy: 0.0,
            breed_biomass: 0.0, breed_energy_min: 0.0, breed_cost_biomass: 0.0, breed_cost_energy: 0.0,
            offspring_biomass: 0.0, offspring_energy: 0.0,
            carrying_capacity: 100.0, cohort_growth: 0.05, cohort_mortality: 0.01, biomass_per: 0.01,
            lifespan: 2000.0, maint_exponent: 0.75,
            category: "creature".into(), mature_height_m: 0.12, crown_radius_m: 0.09,
            branch_count: 0, roam_rate: 0.0,
            habitat_water_min: 0.05, temp_min_c: -5.0, temp_max_c: 45.0,
            ph_min: 3.0, ph_max: 10.0, aggression: 0.1, appetite: 1.0,
            detail_level: 0,
            parent: 255, sci_name: "Insecta cohort".into(), tags: Vec::new(),
            aura_heat: 0.0, immunity: 0.1, fruit_rate: 0.0, seed_rate: 0.0, behavior_mode: 0,
        }
    }
    pub fn fungi() -> Self {
        let mut d = Self::plant();
        d.id = SP_FUNGI; d.name = "fungi".into(); d.diet = 2;
        d.assim_rate = 0.0; d.maint_rate = 0.01; d.reserve_fraction = 0.2;
        d.water_use_ratio = 0.0; d.nutrient_use_ratio = 0.0; d.nutrient_boost = 0.0;
        d.bite_fraction = 0.3; d.bite_cap = 0.2; d.assim_efficiency = 0.5;
        d.seed_biomass = 1.5; d.seed_cost = 0.3; d.seedling_biomass = 0.15; d.seedling_energy = 0.1;
        d.breed_biomass = 0.0; d.breed_energy_min = 999.0;
        d.lifespan = 3000.0;
        d.category = "fungus".into(); d.mature_height_m = 0.35; d.crown_radius_m = 0.3;
        d.branch_count = 0; d.roam_rate = 0.0;
        d.habitat_water_min = 0.1; d.temp_min_c = -5.0; d.temp_max_c = 35.0;
        d.ph_min = 3.0; d.ph_max = 9.0; d.aggression = 0.0; d.appetite = 1.0;
        d.parent = 255; d.sci_name = "Fungi exemplar".into(); d.immunity = 0.3;
        d
    }
    pub fn predator() -> Self {
        let mut d = Self::grazer();
        d.id = SP_PREDATOR; d.name = "predator".into(); d.diet = 3;
        d.bite_fraction = 0.2; d.bite_cap = 0.12; d.assim_efficiency = 0.7;
        d.breed_biomass = 5.0; d.breed_energy_min = 1.2; d.breed_cost_biomass = 4.0; d.breed_cost_energy = 0.6;
        d.offspring_biomass = 1.2; d.offspring_energy = 0.4;
        d.lifespan = 5000.0;
        d.category = "animal".into(); d.mature_height_m = 1.3; d.crown_radius_m = 0.6;
        d.branch_count = 0; d.roam_rate = 0.2;
        d.aggression = 1.0; d.appetite = 1.2;
        d.parent = 1; d.sci_name = "Carnivora predator".into(); d.immunity = 0.2;
        d
    }
    pub fn tree_oak() -> Self {
        let mut d = Self::plant();
        d.id = SP_TREE_OAK; d.name = "tree_oak".into();
        d.assim_rate = 0.1; d.maint_rate = 0.015;
        d.seed_biomass = 12.0; d.seed_cost = 1.2; d.seedling_biomass = 0.5; d.seedling_energy = 0.2;
        d.lifespan = 60000.0;
        d.mature_height_m = 9.0; d.crown_radius_m = 3.2; d.branch_count = 5;
        d.habitat_water_min = 0.25; d.temp_min_c = -10.0; d.temp_max_c = 38.0;
        d.ph_min = 4.5; d.ph_max = 8.5;
        d.parent = 0; d.sci_name = "Quercus robur".into(); d.fruit_rate = 0.02; d.seed_rate = 0.3; d.immunity = 0.15;
        d
    }
    pub fn tree_pine() -> Self {
        let mut d = Self::plant();
        d.id = SP_TREE_PINE; d.name = "tree_pine".into();
        d.assim_rate = 0.09; d.maint_rate = 0.012;
        d.seed_biomass = 10.0; d.seed_cost = 1.0; d.seedling_biomass = 0.4; d.seedling_energy = 0.2;
        d.lifespan = 80000.0; d.pollution_coeff = 1.3;
        d.mature_height_m = 14.0; d.crown_radius_m = 1.8; d.branch_count = 3;
        d.habitat_water_min = 0.1; d.temp_min_c = -20.0; d.temp_max_c = 32.0;
        d.ph_min = 3.5; d.ph_max = 8.0;
        d.parent = 0; d.sci_name = "Pinus sylvestris".into(); d.fruit_rate = 0.01; d.seed_rate = 0.25; d.immunity = 0.15;
        d
    }
    pub fn tree_palm() -> Self {
        let mut d = Self::plant();
        d.id = SP_TREE_PALM; d.name = "tree_palm".into();
        d.assim_rate = 0.11; d.maint_rate = 0.018; d.water_use_ratio = 0.8;
        d.seed_biomass = 8.0; d.seed_cost = 0.9; d.seedling_biomass = 0.4; d.seedling_energy = 0.15;
        d.lifespan = 30000.0; d.pollution_coeff = 0.6;
        d.mature_height_m = 7.0; d.crown_radius_m = 2.4; d.branch_count = 9;
        d.habitat_water_min = 0.4; d.temp_min_c = 10.0; d.temp_max_c = 45.0;
        d.ph_min = 5.0; d.ph_max = 9.0;
        d.parent = 0; d.sci_name = "Arecaceae palma".into(); d.fruit_rate = 0.03; d.seed_rate = 0.4; d.immunity = 0.1;
        d
    }
    pub fn shrub() -> Self {
        let mut d = Self::plant();
        d.id = SP_SHRUB; d.name = "shrub".into();
        d.seed_biomass = 2.0; d.seed_cost = 0.3; d.seedling_biomass = 0.2; d.seedling_energy = 0.1;
        d.lifespan = 8000.0;
        d.mature_height_m = 1.2; d.crown_radius_m = 1.1; d.branch_count = 3;
        d.habitat_water_min = 0.1;
        d.parent = 0; d.sci_name = "Frutex humilis".into(); d.fruit_rate = 0.05; d.seed_rate = 0.5;
        d
    }
    pub fn grass() -> Self {
        let mut d = Self::plant();
        d.id = SP_GRASS; d.name = "grass".into();
        d.assim_rate = 0.16; d.maint_rate = 0.03;
        d.seed_biomass = 0.8; d.seed_cost = 0.1; d.seedling_biomass = 0.08; d.seedling_energy = 0.05;
        d.lifespan = 1500.0;
        d.mature_height_m = 0.45; d.crown_radius_m = 0.5; d.branch_count = 1;
        d.habitat_water_min = 0.05; d.temp_min_c = -5.0; d.temp_max_c = 42.0;
        d.parent = 0; d.sci_name = "Gramineae herba".into(); d.fruit_rate = 0.02; d.seed_rate = 0.6;
        d
    }
    pub fn bacteria() -> Self {
        let mut d = Self::fungi();
        d.id = SP_BACTERIA; d.name = "bacteria".into(); d.category = "bacteria".into();
        d.maint_rate = 0.02; d.assim_efficiency = 0.7; d.bite_fraction = 0.5; d.bite_cap = 0.6;
        d.seed_biomass = 0.4; d.seed_cost = 0.08; d.seedling_biomass = 0.05; d.seedling_energy = 0.05;
        d.lifespan = 800.0; d.pollution_coeff = 0.05; d.reserve_fraction = 0.15;
        d.mature_height_m = 0.05; d.crown_radius_m = 0.05; d.branch_count = 0;
        d.habitat_water_min = 0.02; d.temp_min_c = -10.0; d.temp_max_c = 60.0;
        d.ph_min = 3.0; d.ph_max = 11.0; d.aggression = 0.0; d.appetite = 1.0;
        d.parent = 3; d.sci_name = "Bacteria decomponens".into(); d.immunity = 0.6;
        d
    }
    pub fn virus() -> Self {
        let mut d = Self::plant();
        d.id = SP_VIRUS; d.name = "virus".into(); d.diet = 4; d.category = "virus".into();
        d.assim_rate = 0.0; d.maint_rate = 0.03; d.reserve_fraction = 0.1; d.growth_frac = 0.8;
        d.water_use_ratio = 0.0; d.nutrient_use_ratio = 0.0; d.nutrient_boost = 0.0;
        d.bite_fraction = 0.15; d.bite_cap = 0.4; d.assim_efficiency = 0.85;
        d.seed_biomass = 0.3; d.seed_cost = 0.1; d.seedling_biomass = 0.05; d.seedling_energy = 0.05;
        d.lifespan = 2500.0; d.pollution_coeff = 0.2; d.maint_exponent = 0.75;
        d.mature_height_m = 0.02; d.crown_radius_m = 0.02; d.branch_count = 0; d.roam_rate = 0.0;
        d.habitat_water_min = 0.0; d.temp_min_c = -50.0; d.temp_max_c = 80.0;
        d.ph_min = 0.0; d.ph_max = 14.0; d.aggression = 0.3; d.appetite = 1.0;
        d.parent = 255; d.sci_name = "Virus parasiticus".into(); d.immunity = 0.0;
        d
    }
    pub fn beetle() -> Self {
        let mut d = Self::grazer();
        d.id = SP_BEETLE; d.name = "beetle".into(); d.diet = 5; d.category = "creature".into();
        d.maint_rate = 0.03; d.bite_fraction = 0.08; d.bite_cap = 0.05; d.assim_efficiency = 0.5;
        d.breed_biomass = 1.2; d.breed_energy_min = 0.4; d.breed_cost_biomass = 0.5; d.breed_cost_energy = 0.2;
        d.offspring_biomass = 0.15; d.offspring_energy = 0.08;
        d.lifespan = 2500.0; d.mature_height_m = 0.18; d.crown_radius_m = 0.12; d.roam_rate = 1.2;
        d.habitat_water_min = 0.05; d.temp_min_c = -5.0; d.temp_max_c = 40.0;
        d.ph_min = 3.0; d.ph_max = 10.0; d.aggression = 0.2; d.appetite = 0.8;
        d.parent = 1; d.sci_name = "Coleoptera beetle".into(); d.immunity = 0.2;
        d.tags = vec!["egg_layer".into()];
        d
    }
    pub fn phytoplankton() -> Self {
        let mut d = Self::plant();
        d.id = SP_PHYTOPLANKTON; d.name = "phytoplankton".into(); d.category = "plankton".into();
        d.assim_rate = 0.2; d.maint_rate = 0.025;
        d.seed_biomass = 0.3; d.seed_cost = 0.05; d.seedling_biomass = 0.02; d.seedling_energy = 0.02;
        d.lifespan = 600.0; d.fruit_rate = 0.0; d.seed_rate = 0.0;
        d.mature_height_m = 0.08; d.crown_radius_m = 0.08; d.branch_count = 0;
        d.habitat_water_min = 0.8; d.temp_min_c = -2.0; d.temp_max_c = 35.0;
        d.ph_min = 6.0; d.ph_max = 9.0;
        d.sci_name = "Phytoplankton driftus".into();
        d.tags = vec!["aquatic".into()];
        d
    }
    pub fn zooplankton() -> Self {
        let mut d = Self::grazer();
        d.id = SP_ZOOPLANKTON; d.name = "zooplankton".into(); d.diet = 5; d.category = "plankton".into();
        d.maint_rate = 0.02; d.bite_fraction = 0.15; d.bite_cap = 0.05;
        d.breed_biomass = 0.2; d.breed_energy_min = 0.1; d.breed_cost_biomass = 0.08; d.breed_cost_energy = 0.04;
        d.offspring_biomass = 0.03; d.offspring_energy = 0.02;
        d.lifespan = 900.0; d.mature_height_m = 0.06; d.crown_radius_m = 0.05; d.roam_rate = 0.8;
        d.habitat_water_min = 0.5; d.temp_min_c = -2.0; d.temp_max_c = 35.0;
        d.ph_min = 6.0; d.ph_max = 9.0; d.immunity = 0.1;
        d.sci_name = "Zooplankton natans".into();
        d.tags = vec!["aquatic".into()];
        d
    }
    pub fn bird() -> Self {
        let mut d = Self::grazer();
        d.id = SP_BIRD; d.name = "bird".into(); d.diet = 5; d.category = "bird".into();
        d.maint_rate = 0.035; d.bite_fraction = 0.15; d.bite_cap = 0.06; d.assim_efficiency = 0.6;
        d.breed_biomass = 2.0; d.breed_energy_min = 0.6; d.breed_cost_biomass = 0.8; d.breed_cost_energy = 0.3;
        d.offspring_biomass = 0.25; d.offspring_energy = 0.15;
        d.lifespan = 4000.0; d.mature_height_m = 0.5; d.crown_radius_m = 0.3; d.roam_rate = 1.5;
        d.habitat_water_min = 0.05; d.temp_min_c = -15.0; d.temp_max_c = 42.0;
        d.ph_min = 3.0; d.ph_max = 10.0; d.aggression = 0.15; d.immunity = 0.25;
        d.parent = 1; d.sci_name = "Aves bird".into();
        d.tags = vec!["egg_layer".into()];
        d
    }
    pub fn snake() -> Self {
        let mut d = Self::predator();
        d.id = SP_SNAKE; d.name = "snake".into(); d.diet = 3; d.category = "reptile".into();
        d.bite_fraction = 0.15; d.bite_cap = 0.1;
        d.breed_biomass = 3.0; d.breed_energy_min = 0.9; d.breed_cost_biomass = 1.2; d.breed_cost_energy = 0.4;
        d.offspring_biomass = 0.3; d.offspring_energy = 0.2;
        d.lifespan = 6000.0; d.mature_height_m = 0.25; d.crown_radius_m = 0.5; d.roam_rate = 0.8;
        d.habitat_water_min = 0.05; d.temp_min_c = 0.0; d.temp_max_c = 42.0;
        d.immunity = 0.3;
        d.parent = 4; d.sci_name = "Serpentes snake".into();
        d.tags = vec!["egg_layer".into()];
        d
    }
    pub fn butterfly() -> Self {
        let mut d = Self::grazer();
        d.id = SP_BUTTERFLY; d.name = "butterfly".into(); d.diet = 5; d.category = "insect".into();
        d.maint_rate = 0.025; d.bite_fraction = 0.1; d.bite_cap = 0.03; d.assim_efficiency = 0.55;
        d.breed_biomass = 0.4; d.breed_energy_min = 0.2; d.breed_cost_biomass = 0.15; d.breed_cost_energy = 0.08;
        d.offspring_biomass = 0.05; d.offspring_energy = 0.03;
        d.lifespan = 1200.0; d.mature_height_m = 0.12; d.crown_radius_m = 0.18; d.roam_rate = 2.0;
        d.habitat_water_min = 0.05; d.temp_min_c = 5.0; d.temp_max_c = 40.0;
        d.ph_min = 4.0; d.ph_max = 10.0; d.aggression = 0.0; d.immunity = 0.15;
        d.parent = 1; d.sci_name = "Lepidoptera butterfly".into();
        d.tags = vec!["pollinator".into()];
        d
    }
    pub fn cow() -> Self {
        let mut d = Self::grazer();
        d.id = 18; d.name = "cow".into(); d.sci_name = "Bos taurus".into(); d.category = "livestock".into();
        d.mature_height_m = 1.45; d.crown_radius_m = 1.1; d.roam_rate = 0.45; d.lifespan = 12000.0; d.immunity = 0.35;
        d
    }
    pub fn dog() -> Self {
        let mut d = Self::predator();
        d.id = 19; d.name = "dog".into(); d.sci_name = "Canis lupus familiaris".into(); d.category = "domestic".into();
        d.mature_height_m = 0.65; d.crown_radius_m = 0.45; d.roam_rate = 1.1; d.aggression = 0.3; d.lifespan = 8000.0; d.immunity = 0.4;
        d
    }
    pub fn cat() -> Self {
        let mut d = Self::predator();
        d.id = 20; d.name = "cat".into(); d.sci_name = "Felis catus".into(); d.category = "domestic".into();
        d.mature_height_m = 0.35; d.crown_radius_m = 0.3; d.roam_rate = 1.0; d.aggression = 0.25; d.lifespan = 9000.0; d.immunity = 0.35;
        d
    }
    pub fn rat() -> Self {
        let mut d = Self::grazer();
        d.id = 21; d.name = "rat".into(); d.diet = 5; d.sci_name = "Rattus norvegicus".into(); d.category = "pest".into();
        d.mature_height_m = 0.18; d.crown_radius_m = 0.2; d.roam_rate = 1.4; d.lifespan = 2400.0; d.immunity = 0.45;
        d
    }
    pub fn fish() -> Self {
        let mut d = Self::grazer();
        d.id = 22; d.name = "fish".into(); d.diet = 5; d.sci_name = "Cyprinus carpio".into(); d.category = "aquatic".into();
        d.tags = vec!["aquatic".into(), "egg_layer".into()]; d.habitat_water_min = 0.3;
        d.mature_height_m = 0.3; d.crown_radius_m = 0.4; d.roam_rate = 0.9; d.lifespan = 5500.0; d.immunity = 0.3;
        d
    }
    pub fn ant() -> Self {
        let mut d = Self::insect();
        d.id = 23; d.name = "ant".into(); d.sci_name = "Formica rufa".into(); d.category = "insect".into();
        d.tags = vec!["egg_layer".into()]; d.mature_height_m = 0.05; d.crown_radius_m = 0.08; d.roam_rate = 1.1; d.lifespan = 1800.0;
        d
    }
    pub fn sheep() -> Self {
        let mut d = Self::grazer();
        d.id = 24; d.name = "sheep".into(); d.sci_name = "Ovis aries".into(); d.category = "livestock".into();
        d.mature_height_m = 1.0; d.crown_radius_m = 0.7; d.roam_rate = 0.55; d.lifespan = 8500.0; d.immunity = 0.32;
        d
    }
    pub fn chicken() -> Self {
        let mut d = Self::bird();
        d.id = 25; d.name = "chicken".into(); d.sci_name = "Gallus gallus domesticus".into(); d.category = "poultry".into();
        d.mature_height_m = 0.42; d.crown_radius_m = 0.25; d.roam_rate = 0.85; d.lifespan = 4500.0; d.immunity = 0.28;
        d
    }
    pub fn horse() -> Self {
        let mut d = Self::grazer();
        d.id = 26; d.name = "horse".into(); d.sci_name = "Equus ferus caballus".into(); d.category = "livestock".into();
        d.mature_height_m = 1.75; d.crown_radius_m = 1.2; d.roam_rate = 1.35; d.lifespan = 14000.0; d.immunity = 0.35;
        d
    }
    pub fn frog() -> Self {
        let mut d = Self::grazer();
        d.id = 27; d.name = "frog".into(); d.diet = 5; d.sci_name = "Rana temporaria".into(); d.category = "amphibian".into();
        d.tags = vec!["aquatic".into(), "egg_layer".into()]; d.habitat_water_min = 0.2;
        d.mature_height_m = 0.18; d.crown_radius_m = 0.18; d.roam_rate = 0.7; d.lifespan = 3500.0; d.immunity = 0.25;
        d
    }
    pub fn defaults() -> Vec<SpeciesDef> {
        vec![
            Self::plant(), Self::grazer(), Self::insect(), Self::fungi(), Self::predator(),
            Self::tree_oak(), Self::tree_pine(), Self::tree_palm(), Self::shrub(), Self::grass(),
            Self::bacteria(), Self::virus(), Self::beetle(),
            Self::phytoplankton(), Self::zooplankton(),
            Self::bird(), Self::snake(), Self::butterfly(),
            Self::cow(), Self::dog(), Self::cat(), Self::rat(), Self::fish(),
            Self::ant(), Self::sheep(), Self::chicken(), Self::horse(), Self::frog(),
        ]
    }
    fn apply_json(&mut self, v: &serde_json::Value) -> Result<(), String> {
        let num = |k: &str, slot: &mut f64| -> Result<(), String> {
            if let Some(x) = v.get(k) {
                *slot = x.as_f64().ok_or_else(|| format!("species field {} not a number", k))?;
            }
            Ok(())
        };
        if let Some(n) = v.get("name").and_then(|x| x.as_str()) { self.name = n.to_string(); }
        if let Some(d) = v.get("diet").and_then(|x| x.as_u64()) { self.diet = d as u8; }
        num("assim_rate", &mut self.assim_rate)?;
        num("maint_rate", &mut self.maint_rate)?;
        num("reserve_fraction", &mut self.reserve_fraction)?;
        num("growth_frac", &mut self.growth_frac)?;
        num("water_use_ratio", &mut self.water_use_ratio)?;
        num("nutrient_use_ratio", &mut self.nutrient_use_ratio)?;
        num("nutrient_boost", &mut self.nutrient_boost)?;
        num("nutrient_cap", &mut self.nutrient_cap)?;
        num("pollution_coeff", &mut self.pollution_coeff)?;
        num("bite_fraction", &mut self.bite_fraction)?;
        num("bite_cap", &mut self.bite_cap)?;
        num("assim_efficiency", &mut self.assim_efficiency)?;
        num("seed_biomass", &mut self.seed_biomass)?;
        num("seed_cost", &mut self.seed_cost)?;
        num("seedling_biomass", &mut self.seedling_biomass)?;
        num("seedling_energy", &mut self.seedling_energy)?;
        num("breed_biomass", &mut self.breed_biomass)?;
        num("breed_energy_min", &mut self.breed_energy_min)?;
        num("breed_cost_biomass", &mut self.breed_cost_biomass)?;
        num("breed_cost_energy", &mut self.breed_cost_energy)?;
        num("offspring_biomass", &mut self.offspring_biomass)?;
        num("offspring_energy", &mut self.offspring_energy)?;
        num("carrying_capacity", &mut self.carrying_capacity)?;
        num("cohort_growth", &mut self.cohort_growth)?;
        num("cohort_mortality", &mut self.cohort_mortality)?;
        num("biomass_per", &mut self.biomass_per)?;
        num("lifespan", &mut self.lifespan)?;
        num("maint_exponent", &mut self.maint_exponent)?;
        num("mature_height_m", &mut self.mature_height_m)?;
        num("crown_radius_m", &mut self.crown_radius_m)?;
        num("roam_rate", &mut self.roam_rate)?;
        num("habitat_water_min", &mut self.habitat_water_min)?;
        num("temp_min_c", &mut self.temp_min_c)?;
        num("temp_max_c", &mut self.temp_max_c)?;
        num("ph_min", &mut self.ph_min)?;
        num("ph_max", &mut self.ph_max)?;
        num("aggression", &mut self.aggression)?;
        num("appetite", &mut self.appetite)?;
        if let Some(dl) = v.get("detail_level").and_then(|x| x.as_u64()) { self.detail_level = dl.min(2) as u8; }
        num("aura_heat", &mut self.aura_heat)?;
        num("immunity", &mut self.immunity)?;
        num("fruit_rate", &mut self.fruit_rate)?;
        num("seed_rate", &mut self.seed_rate)?;
        if let Some(bm) = v.get("behavior_mode").and_then(|x| x.as_u64()) { self.behavior_mode = bm.min(2) as u8; }
        if let Some(p) = v.get("parent").and_then(|x| x.as_u64()) { self.parent = p.min(255) as u8; }
        if let Some(s) = v.get("sci_name").and_then(|x| x.as_str()).or_else(|| v.get("scientific_name").and_then(|x| x.as_str())) { self.sci_name = s.to_string(); }
        if let Some(arr) = v.get("tags").and_then(|x| x.as_array()) {
            self.tags = arr.iter().filter_map(|t| t.as_str().map(|s| s.to_string())).collect();
        }
        if let Some(c) = v.get("category").and_then(|x| x.as_str()) { self.category = c.to_string(); }
        if let Some(b) = v.get("branch_count").and_then(|x| x.as_u64()) { self.branch_count = b as u32; }
        if v.get("deb").and_then(|x| x.as_bool()) == Some(true) {
            let (a, m) = self.deb_derived();
            if self.diet == 0 { self.assim_rate = a; }
            self.maint_rate = m;
        }
        Ok(())
    }
}


// ---------- Recipes, assets, characters (data-driven content) ----------

/// A crafting recipe: spend carried goods (+ optional skill) to produce
/// food/goods/health or a physical parcel (fuel/mass). Recipes are data
/// (data/recipes.json, scenario "recipes" arrays), not code branches.
#[derive(Clone, Debug, PartialEq)]
pub struct RecipeDef {
    pub name: String,
    pub goods_cost: f64,
    /// Required skill bit (KNOW_*), 255 = none.
    pub skill_bit: u8,
    pub heal: f64,
    pub output_food: f64,
    pub output_goods: f64,
    pub parcel_fuel: f64,
    pub parcel_mass: f64,
    /// Schema version for this recipe definition
    pub version: u32,
}

pub fn recipe_defaults() -> Vec<RecipeDef> {
    vec![
        RecipeDef { name: "charcoal".into(), goods_cost: 2.0, skill_bit: 255, heal: 0.0, output_food: 0.0, output_goods: 0.0, parcel_fuel: 1.5, parcel_mass: 1.0, version: 1 },
        RecipeDef { name: "stone_tool".into(), goods_cost: 1.0, skill_bit: 255, heal: 0.0, output_food: 0.0, output_goods: 0.0, parcel_fuel: 0.0, parcel_mass: 1.0, version: 1 },
        RecipeDef { name: "herbal_remedy".into(), goods_cost: 1.0, skill_bit: 2, heal: 25.0, output_food: 0.0, output_goods: 0.0, parcel_fuel: 0.0, parcel_mass: 0.0, version: 1 },
        RecipeDef { name: "cooked_meal".into(), goods_cost: 0.2, skill_bit: 255, heal: 0.0, output_food: 2.0, output_goods: 0.0, parcel_fuel: 0.0, parcel_mass: 0.0, version: 1 },
    ]
}

fn skill_bit_of(name: &str) -> Option<u8> {
    match name {
        "charcoal" => Some(0), "tool" => Some(1), "herbal" => Some(2), _ => None,
    }
}

/// One asset-library entry (Phase 10): an authored or placeholder model
/// with bounds, collision proxy, rig and damage variants. Missing
/// authored models are reported by World::asset_needs_report, never
/// silently omitted.
#[derive(Clone, Debug, PartialEq)]
pub struct AssetDef {
    pub type_id: String,
    pub model_class: String,
    pub model_path: String,
    pub bounds: [f64; 3],
    pub proxy: [f64; 3],
    pub rig: String,
    pub damage_variants: Vec<String>,
    pub lod: Vec<f64>,
    pub authored: bool,
    /// Schema version for this asset definition
    pub version: u32,
}

impl AssetDef {
    pub fn placeholder(type_id: &str, model_class: &str, bounds: [f64; 3]) -> Self {
        AssetDef {
            type_id: type_id.into(), model_class: model_class.into(), model_path: String::new(),
            bounds, proxy: bounds, rig: "static".into(),
            damage_variants: vec!["intact".into(), "damaged".into(), "destroyed".into()],
            lod: vec![0.0, 8.0, 25.0], authored: false, version: 1,
        }
    }
    pub fn defaults() -> Vec<AssetDef> {
        vec![
            Self::placeholder("house", "building", [2.4, 1.6, 2.0]),
            Self::placeholder("villager", "character", [0.5, 1.8, 0.4]),
            Self::placeholder("tree", "plant", [1.2, 3.0, 1.2]),
            Self::placeholder("grain_pile", "grain", [1.0, 0.6, 1.0]),
            Self::placeholder("market_stall", "building", [2.2, 1.9, 1.6]),
        ]
    }
}

/// Asset category for organization and filtering
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum AssetCategory {
    Character,
    Building,
    Prop,
    Vegetation,
    Terrain,
    Effect,
    UI,
    Other,
}

impl AssetCategory {
    pub fn from_str(s: &str) -> Self {
        match s.to_lowercase().as_str() {
            "character" | "villager" | "creature" => AssetCategory::Character,
            "building" | "structure" | "house" => AssetCategory::Building,
            "prop" | "object" | "item" => AssetCategory::Prop,
            "vegetation" | "plant" | "tree" => AssetCategory::Vegetation,
            "terrain" | "ground" => AssetCategory::Terrain,
            "effect" | "particle" | "vfx" => AssetCategory::Effect,
            "ui" | "icon" | "hud" => AssetCategory::UI,
            _ => AssetCategory::Other,
        }
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            AssetCategory::Character => "character",
            AssetCategory::Building => "building",
            AssetCategory::Prop => "prop",
            AssetCategory::Vegetation => "vegetation",
            AssetCategory::Terrain => "terrain",
            AssetCategory::Effect => "effect",
            AssetCategory::UI => "ui",
            AssetCategory::Other => "other",
        }
    }
}

/// Asset registry entry with metadata for discovery and validation
#[derive(Debug, Clone)]
pub struct AssetRegistryEntry {
    pub asset: AssetDef,
    pub category: AssetCategory,
    pub tags: Vec<String>,
    pub dependencies: Vec<String>, // type_ids of required assets
    pub source_path: Option<String>, // original file path
    pub author: Option<String>,
    pub license: Option<String>,
    pub created_tick: u64,
}

/// Centralized asset registry for validation, discovery, and loading
#[derive(Debug, Clone, Default)]
pub struct AssetRegistry {
    entries: BTreeMap<String, AssetRegistryEntry>,
    by_category: BTreeMap<AssetCategory, Vec<String>>,
    by_tag: BTreeMap<String, Vec<String>>,
}

impl AssetRegistry {
    pub fn new() -> Self { Self::default() }

    /// Register an asset with full metadata
    pub fn register(&mut self, entry: AssetRegistryEntry) {
        let type_id = entry.asset.type_id.clone();
        let category = entry.category;
        let tags = entry.tags.clone();
        
        self.by_category.entry(category).or_default().push(type_id.clone());
        for tag in tags {
            self.by_tag.entry(tag).or_default().push(type_id.clone());
        }
        self.entries.insert(type_id, entry);
    }

    /// Get asset by type_id
    pub fn get(&self, type_id: &str) -> Option<&AssetRegistryEntry> {
        self.entries.get(type_id)
    }

    /// Get all assets in a category
    pub fn get_by_category(&self, category: AssetCategory) -> Vec<&AssetRegistryEntry> {
        self.by_category.get(&category)
            .map(|ids| ids.iter().filter_map(|id| self.entries.get(id)).collect())
            .unwrap_or_default()
    }

    /// Get all assets with a tag
    pub fn get_by_tag(&self, tag: &str) -> Vec<&AssetRegistryEntry> {
        self.by_tag.get(tag)
            .map(|ids| ids.iter().filter_map(|id| self.entries.get(id)).collect())
            .unwrap_or_default()
    }

    /// Validate all registered assets against content pack version
    pub fn validate_content_pack(&self, content_pack_version: u32) -> Result<(), String> {
        let mut errors = Vec::new();
        for (type_id, entry) in &self.entries {
            if entry.asset.version != content_pack_version {
                errors.push(format!("asset '{}' version {} != content pack {}", type_id, entry.asset.version, content_pack_version));
            }
            // Check dependencies exist
            for dep in &entry.dependencies {
                if !self.entries.contains_key(dep) {
                    errors.push(format!("asset '{}' depends on missing asset '{}'", type_id, dep));
                }
            }
        }
        if errors.is_empty() { Ok(()) } else { Err(errors.join("; ")) }
    }

    /// Load all assets from a directory (JSON files)
    pub fn load_from_directory(&mut self, dir: &std::path::Path) -> Result<usize, String> {
        let mut count = 0;
        for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("json") {
                let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(arr) = v.get("assets").and_then(|x| x.as_array()) {
                        for e in arr {
                            if let Some(type_id) = e.get("type_id").and_then(|x| x.as_str()) {
                                let category = AssetCategory::from_str(e.get("category").and_then(|x| x.as_str()).unwrap_or("other"));
                                let tags: Vec<String> = e.get("tags").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
                                let dependencies: Vec<String> = e.get("dependencies").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
                                let source_path = e.get("source_path").and_then(|x| x.as_str()).map(|s| s.to_string());
                                let author = e.get("author").and_then(|x| x.as_str()).map(|s| s.to_string());
                                let license = e.get("license").and_then(|x| x.as_str()).map(|s| s.to_string());
                                
                                let mut ad = self.entries.get(type_id).map(|e| e.asset.clone())
                                    .unwrap_or_else(|| AssetDef::placeholder(type_id, "generic", [1.0, 1.0, 1.0]));
                                ad.model_class = e.get("model_class").and_then(|x| x.as_str()).unwrap_or("generic").to_string();
                                ad.model_path = e.get("model_path").and_then(|x| x.as_str()).unwrap_or("").to_string();
                                ad.authored = e.get("authored").and_then(|x| x.as_bool()).unwrap_or(false);
                                
                                self.register(AssetRegistryEntry {
                                    asset: ad,
                                    category,
                                    tags,
                                    dependencies,
                                    source_path,
                                    author,
                                    license,
                                    created_tick: 0,
                                });
                                count += 1;
                            }
                        }
                    }
                }
            }
        }
        Ok(count)
    }
}

/// What a glTF file declares (parsed from its JSON, no binary decoding):
/// version, mesh/node/skin/animation counts and the union bounds of all
/// VEC3 accessors with min/max (the import-time scale/origin check).
#[derive(Clone, Debug, PartialEq)]
pub struct GltfInfo {
    pub version: String,
    pub meshes: usize,
    pub nodes: usize,
    pub skins: usize,
    pub animations: usize,
    pub bounds_min: [f64; 3],
    pub bounds_max: [f64; 3],
}

pub fn inspect_gltf(text: &str) -> Result<GltfInfo, String> {
    let v: serde_json::Value = serde_json::from_str(text).map_err(|e| format!("gltf: bad JSON: {}", e))?;
    let count = |k: &str| v.get(k).and_then(|x| x.as_array()).map(|a| a.len()).unwrap_or(0);
    let version = v.get("asset").and_then(|a| a.get("version")).and_then(|x| x.as_str()).unwrap_or("").to_string();
    if version.is_empty() { return Err("gltf: missing asset.version".into()); }
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut any = false;
    if let Some(accs) = v.get("accessors").and_then(|x| x.as_array()) {
        for a in accs {
            if a.get("type").and_then(|x| x.as_str()) != Some("VEC3") { continue; }
            let mn = a.get("min").and_then(|x| x.as_array());
            let mx = a.get("max").and_then(|x| x.as_array());
            if let (Some(mn), Some(mx)) = (mn, mx) {
                any = true;
                for i in 0..3 {
                    lo[i] = lo[i].min(mn[i].as_f64().unwrap_or(0.0));
                    hi[i] = hi[i].max(mx[i].as_f64().unwrap_or(0.0));
                }
            }
        }
    }
    if !any { lo = [0.0; 3]; hi = [0.0; 3]; }
    Ok(GltfInfo {
        version, meshes: count("meshes"), nodes: count("nodes"),
        skins: count("skins"), animations: count("animations"),
        bounds_min: lo, bounds_max: hi,
    })
}

/// Deterministic generated character (Phase 10 character generator):
/// same seed + age always yields the same body; random NPCs share
/// deformed base proportions. `locked` marks pivotal/hand-made recipes
/// the generator must not overwrite (see World::generate_character —
/// callers check the flag before replacing a character).
#[derive(Clone, Debug, PartialEq)]
pub struct CharacterDef {
    pub seed: u64,
    pub locked: bool,
    pub height_m: f64,
    /// Centre of mass height (m) and total pitch inertia (kg m^2),
    /// derived from anatomy_segments at generation time.
    pub com_z: f64,
    pub total_inertia: f64,
    pub skin: [f64; 3],
    pub hair_color: [f64; 3],
    pub hair_style: u8,
    pub shirt: [f64; 3],
    pub pants: [f64; 3],
}

/// One body segment: mass fraction of total, centre-of-mass offset
/// along the body axis (0 feet .. 1 crown), typical radius (m).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AnatomySegment {
    pub name: &'static str,
    pub mass_frac: f64,
    pub com_z: f64,
    pub radius: f64,
}

/// Segmented humanoid anatomy derived from tissue mass fractions
/// (standard anthropometric tables, rounded). Fractions sum to 1.
pub fn anatomy_segments() -> Vec<AnatomySegment> {
    vec![
        AnatomySegment { name: "head", mass_frac: 0.08, com_z: 0.93, radius: 0.09 },
        AnatomySegment { name: "neck", mass_frac: 0.02, com_z: 0.84, radius: 0.05 },
        AnatomySegment { name: "torso", mass_frac: 0.29, com_z: 0.60, radius: 0.14 },
        AnatomySegment { name: "abdomen", mass_frac: 0.08, com_z: 0.44, radius: 0.12 },
        AnatomySegment { name: "arm_l", mass_frac: 0.05, com_z: 0.58, radius: 0.045 },
        AnatomySegment { name: "arm_r", mass_frac: 0.05, com_z: 0.58, radius: 0.045 },
        AnatomySegment { name: "pelvis", mass_frac: 0.11, com_z: 0.36, radius: 0.11 },
        AnatomySegment { name: "leg_l", mass_frac: 0.13, com_z: 0.18, radius: 0.06 },
        AnatomySegment { name: "leg_r", mass_frac: 0.13, com_z: 0.18, radius: 0.06 },
        AnatomySegment { name: "foot_l", mass_frac: 0.03, com_z: 0.03, radius: 0.04 },
        AnatomySegment { name: "foot_r", mass_frac: 0.03, com_z: 0.03, radius: 0.04 },
    ]
}

/// Format a script number: integers without decimals (`3`, not `3.0`).
fn fmt_script_num(v: f64) -> String {
    if v.is_finite() && v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        let s = format!("{:.4}", v);
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/// Script `@if` comparison operators.
fn is_script_op(s: &str) -> bool {
    matches!(s, "eq" | "ne" | "gt" | "lt" | "ge" | "le" | "==" | "!=" | ">" | "<" | ">=" | "<=")
}

impl World {
    pub fn muscle(&self, id: EntityId) -> Option<Muscle> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Muscle>(|m| *m)
    }
    pub fn set_muscle(&mut self, id: EntityId, m: Muscle) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(m); }
    }

    /// Most recent causal events (chronological), for the Debugger UI.
    pub fn recent_events(&self, limit: usize) -> Vec<Event> {
        self.events.recent(limit)
    }

    /// Opt a parcel into gravity/buoyancy integration (tick_parcels).
    pub fn set_parcel_velocity(&mut self, id: EntityId, vel: [f64; 3]) {
        self.parcel_vel.insert(id.0, vel);
    }
    pub fn parcel_velocity(&self, id: EntityId) -> Option<[f64; 3]> {
        self.parcel_vel.get(&id.0).copied()
    }

    /// Analytic parcel dynamics v1: gravity, near-neutral buoyancy in
    /// standing water, ground rest contact with restitution/friction.
    /// Only parcels with a velocity entry participate (editor dynamic=1
    /// spawns and set_velocity opts parcels in; static editor placement
    /// is unaffected).
    pub fn tick_parcels(&mut self, dt: f64) {
        if self.parcel_vel.is_empty() {
            return;
        }
        let ids: Vec<u64> = self.parcel_vel.keys().copied().collect();
        for raw in ids {
            let id = EntityId(raw);
            let Some(p) = self.parcel(id) else {
                self.parcel_vel.remove(&raw);
                continue;
            };
            if p.fixed || self.gravity_suspended.contains(&raw) {
                continue;
            }
            let Some(mut pos) = self.position(id) else { continue };
            let mut vel = self.parcel_vel.get(&raw).copied().unwrap_or([0.0; 3]);
            let (gx, gz) = (pos[0].round() as i32, pos[2].round() as i32);
            let h = p.half_height();
            vel[1] -= 9.81 * dt;
            let cell = self.cell_pos.get(&(gx, gz)).and_then(|cid| self.cell(*cid));
            if let Some(c) = cell {
                let surface = c.ground_h + c.water;
                let bottom = pos[1] - h;
                if c.water > 0.0 && bottom < surface {
                    let sub = ((surface - bottom) / (2.0 * h.max(0.01))).clamp(0.0, 1.0);
                    vel[1] += 9.81 * sub * dt * 0.92;
                    let drag = 1.0 - (2.0 * dt).clamp(0.0, 0.9);
                    vel[0] *= drag;
                    vel[2] *= drag;
                }
            }
            pos = [pos[0] + vel[0] * dt, pos[1] + vel[1] * dt, pos[2] + vel[2] * dt];
            if let Some(c) = cell {
                let rest_y = c.ground_h + h;
                if pos[1] < rest_y {
                    pos[1] = rest_y;
                    if vel[1] < -0.5 && p.restitution > 0.0 {
                        vel[1] = -vel[1] * p.restitution;
                    } else {
                        vel[1] = 0.0;
                    }
                    let fr = 1.0 - (p.friction * 2.0 * dt).clamp(0.0, 0.9);
                    vel[0] *= fr;
                    vel[2] *= fr;
                }
            }
            self.set_position(id, pos);
            self.parcel_vel.insert(raw, vel);
        }
        self.collide_parcels();
    }

    /// Parcel-vs-parcel contact resolution (AABB/sphere extents):
    /// positional correction split by inverse mass (static/fixed and
    /// non-dynamic parcels act as immovable), normal impulse with
    /// restitution, tangential friction damping. Deterministic order
    /// (ascending raw ids, two relaxation passes). Suspended parcels
    /// (Chrono-owned) neither integrate nor collide analytically.
    pub fn collide_parcels(&mut self) {
        if self.parcel_vel.is_empty() {
            return;
        }
        fn half_extents(p: &Parcel) -> [f64; 3] {
            if p.radius > 0.0 {
                [p.radius, p.radius, p.radius]
            } else {
                [p.size[0] * 0.5, p.size[1] * 0.5, p.size[2] * 0.5]
            }
        }
        for _pass in 0..2 {
            // Broadphase buckets keyed by rounded (gx, gz) of centres.
            let mut buckets: BTreeMap<(i32, i32), Vec<u64>> = BTreeMap::new();
            for (id, pos, _) in self.parcels() {
                let key = (pos[0].round() as i32, pos[2].round() as i32);
                buckets.entry(key).or_default().push(id.0);
            }
            let dyn_ids: Vec<u64> = self
                .parcel_vel
                .keys()
                .filter(|id| !self.gravity_suspended.contains(id))
                .copied()
                .collect();
            let mut corrections: Vec<(u64, [f64; 3])> = Vec::new();
            let mut impulses: Vec<(u64, [f64; 3])> = Vec::new();
            for a_raw in dyn_ids {
                let a_id = EntityId(a_raw);
                let Some(pa) = self.parcel(a_id) else { continue };
                if pa.fixed {
                    continue;
                }
                let Some(pos_a) = self.position(a_id) else { continue };
                let he_a = half_extents(&pa);
                let gx = pos_a[0].round() as i32;
                let gz = pos_a[2].round() as i32;
                for dx in -1..=1 {
                    for dz in -1..=1 {
                        let Some(cell_ids) = buckets.get(&(gx + dx, gz + dz)) else { continue };
                        for &b_raw in cell_ids {
                            if b_raw == a_raw {
                                continue;
                            }
                            let b_id = EntityId(b_raw);
                            let Some(pb) = self.parcel(b_id) else { continue };
                            let Some(pos_b) = self.position(b_id) else { continue };
                            // Physics layers: parcels sharing a non-zero
                            // `layer:<n>` editor tag do not collide with
                            // each other (layer 0 / untagged always collide).
                            {
                                let layer_a = self.editor_components.get(&a_raw).and_then(|tags| {
                                    tags.iter().find_map(|t| t.strip_prefix("layer:").map(|s| s.to_string()))
                                });
                                let layer_b = self.editor_components.get(&b_raw).and_then(|tags| {
                                    tags.iter().find_map(|t| t.strip_prefix("layer:").map(|s| s.to_string()))
                                });
                                if let (Some(la), Some(lb)) = (&layer_a, &layer_b) {
                                    if la == lb && la != "0" {
                                        continue;
                                    }
                                }
                            }
                            let he_b = half_extents(&pb);
                            let d = [pos_a[0] - pos_b[0], pos_a[1] - pos_b[1], pos_a[2] - pos_b[2]];
                            let overlap = [
                                he_a[0] + he_b[0] - d[0].abs(),
                                he_a[1] + he_b[1] - d[1].abs(),
                                he_a[2] + he_b[2] - d[2].abs(),
                            ];
                            if overlap.iter().any(|o| *o <= 0.0) {
                                continue;
                            }
                            // Minimum-penetration axis.
                            let axis = if overlap[0] <= overlap[1] && overlap[0] <= overlap[2] {
                                0
                            } else if overlap[1] <= overlap[2] {
                                1
                            } else {
                                2
                            };
                            let sign = if d[axis] >= 0.0 { 1.0 } else { -1.0 };
                            let b_dynamic = self.parcel_vel.contains_key(&b_raw)
                                && !pb.fixed
                                && !self.gravity_suspended.contains(&b_raw);
                            let inv_a = 1.0 / pa.mass.max(1e-9);
                            let inv_b = if b_dynamic { 1.0 / pb.mass.max(1e-9) } else { 0.0 };
                            let inv_sum = inv_a + inv_b;
                            if inv_sum <= 0.0 {
                                continue;
                            }
                            let mut ca = [0.0; 3];
                            let mut cb = [0.0; 3];
                            ca[axis] = sign * overlap[axis] * (inv_a / inv_sum);
                            cb[axis] = -sign * overlap[axis] * (inv_b / inv_sum);
                            corrections.push((a_raw, ca));
                            if b_dynamic {
                                corrections.push((b_raw, cb));
                            }
                            // Normal impulse (only when approaching).
                            let va = self.parcel_vel.get(&a_raw).copied().unwrap_or([0.0; 3]);
                            let vb = if b_dynamic {
                                self.parcel_vel.get(&b_raw).copied().unwrap_or([0.0; 3])
                            } else {
                                [0.0; 3]
                            };
                            let rel_n = (va[axis] - vb[axis]) * sign;
                            if rel_n < 0.0 {
                                let e = ((pa.restitution + pb.restitution) * 0.5).clamp(0.0, 1.0);
                                let j = -(1.0 + e) * rel_n / inv_sum;
                                let mut ia = [0.0; 3];
                                let mut ib = [0.0; 3];
                                ia[axis] = sign * j * inv_a;
                                ib[axis] = -sign * j * inv_b;
                                // Tangential friction: damp relative slide.
                                for t in 0..3 {
                                    if t != axis {
                                        ia[t] = -(va[t] - vb[t]) * 0.25 * (inv_a / inv_sum);
                                        ib[t] = (va[t] - vb[t]) * 0.25 * (inv_b / inv_sum);
                                    }
                                }
                                impulses.push((a_raw, ia));
                                if b_dynamic {
                                    impulses.push((b_raw, ib));
                                }
                            }
                        }
                    }
                }
            }
            if corrections.is_empty() && impulses.is_empty() {
                break;
            }
            for (raw, delta) in corrections {
                let id = EntityId(raw);
                if let Some(mut pos) = self.position(id) {
                    pos = [pos[0] + delta[0], pos[1] + delta[1], pos[2] + delta[2]];
                    self.set_position(id, pos);
                }
            }
            for (raw, dv) in impulses {
                if let Some(v) = self.parcel_vel.get_mut(&raw) {
                    v[0] += dv[0];
                    v[1] += dv[1];
                    v[2] += dv[2];
                }
            }
        }
    }
    /// Define/replace a named command script (lines of editor commands;
    /// `{self}`/`{entity}` substitute the attached entity's raw id).
    pub fn define_script(&mut self, name: &str, lines: Vec<String>) {
        self.scripts.insert(name.to_string(), lines);
    }

    pub fn attach_script(&mut self, id: EntityId, name: &str) -> Result<(), String> {
        if !self.scripts.contains_key(name) {
            return Err(format!("attach_script: unknown script '{}'", name));
        }
        self.script_attachments.insert(id.0, name.to_string());
        Ok(())
    }

    pub fn detach_script(&mut self, id: EntityId) {
        self.script_attachments.remove(&id.0);
    }

    pub fn script_attached(&self, id: EntityId) -> Option<&str> {
        self.script_attachments.get(&id.0).map(|s| s.as_str())
    }

    /// Run every attached entity's script once (called from tick_all).
    /// Lines execute as editor commands with {self} substitution;
    /// failures are recorded as script_error events, never fatal.
    /// Re-entrancy-guarded: nested ticks from script lines do not
    /// re-run scripts.
    pub fn tick_scripts(&mut self) {
        if self.script_depth > 0 || (self.script_attachments.is_empty() && self.species_scripts.is_empty()) {
            return;
        }
        self.script_tick += 1;
        let script_tick = self.script_tick;
        let mut attachments: Vec<(u64, String)> =
            self.script_attachments.iter().map(|(k, v)| (*k, v.clone())).collect();
        // Species scripts: every organism of a scripted species without
        // an individual attachment runs the species script (individual
        // attachments always win).
        if !self.species_scripts.is_empty() {
            let attached: std::collections::BTreeSet<u64> = attachments.iter().map(|(r, _)| *r).collect();
            for (oid, org) in self.organisms() {
                if attached.contains(&oid.0) { continue; }
                if let Some(sname) = self.species_scripts.get(&org.species) {
                    if self.scripts.contains_key(sname) { attachments.push((oid.0, sname.clone())); }
                }
            }
        }
        for (raw, name) in attachments {
            let Some(lines) = self.scripts.get(&name).cloned() else { continue };
            let id = EntityId(raw);
            if !self.is_alive(id) {
                continue;
            }
            // Branch stack frames: (parent_active, condition_true, in_else).
            // `@if <src> <op> <val>` opens a block, `@else` flips to the
            // false branch, `@endif` closes; nesting allowed. Inline
            // `@if <src> <op> <val> <command…>` runs one command.
            let mut frames: Vec<(bool, bool, bool)> = Vec::new();
            let frames_active = |fs: &Vec<(bool, bool, bool)>| {
                fs.iter().all(|(p, c, e)| *p && if *e { !*c } else { *c })
            };
            for line in &lines {
                let trimmed = line.trim();
                if trimmed == "@endif" {
                    frames.pop();
                    continue;
                }
                if trimmed == "@else" {
                    if let Some(top) = frames.last_mut() {
                        top.2 = true;
                    }
                    continue;
                }
                if let Some(rest) = trimmed.strip_prefix("@if ") {
                    let parent_active = frames_active(&frames);
                    let toks: Vec<&str> = rest.split_whitespace().collect();
                    if toks.len() >= 3 && is_script_op(toks[1]) {
                        let cond_true = if parent_active {
                            let sub = self.substitute_script_line(id, rest);
                            let st: Vec<&str> = sub.split_whitespace().collect();
                            let val: f64 = st.get(2).and_then(|s| s.parse().ok()).unwrap_or(0.0);
                            self.eval_script_cond(id, st.first().copied().unwrap_or(""), st.get(1).copied().unwrap_or(""), val)
                        } else {
                            false
                        };
                        frames.push((parent_active, cond_true, false));
                        if toks.len() > 3 {
                            // Inline form: run the trailing command now.
                            if cond_true {
                                let cmd_src = toks[3..].join(" ");
                                self.run_script_directive(id, &name, &cmd_src, script_tick, raw);
                            }
                            frames.pop();
                        }
                    } else {
                        frames.push((false, false, false));
                        let tick = self.clock.tick;
                        let _ = self.events.push(
                            tick,
                            vec![raw],
                            "script_error",
                            &format!("script {}: malformed @if '{}'", name, trimmed),
                            None,
                        );
                    }
                    continue;
                }
                if !frames_active(&frames) {
                    continue;
                }
                self.run_script_directive(id, &name, trimmed, script_tick, raw);
            }
        }
    }

    /// Substitute `{self}`/`{entity}` (entity id), `{var:name}` (script
    /// variable, default 0), `{pos_x|pos_y|pos_z}`, `{vx|vy|vz}` and
    /// `{speed}` in a script line for `id`.
    pub fn substitute_script_line(&self, id: EntityId, line: &str) -> String {
        let mut out = line
            .replace("{self}", &id.0.to_string())
            .replace("{entity}", &id.0.to_string());
        while let Some(start) = out.find("{var:") {
            let Some(end_rel) = out[start..].find('}') else { break };
            let var_name = out[start + 5..start + end_rel].to_string();
            let v = self.script_vars.get(&(id.0, var_name)).copied().unwrap_or(0.0);
            out.replace_range(start..start + end_rel + 1, &fmt_script_num(v));
        }
        let pos = self.position(id);
        let vel = self.parcel_velocity(id).unwrap_or([0.0, 0.0, 0.0]);
        let speed = (vel[0] * vel[0] + vel[1] * vel[1] + vel[2] * vel[2]).sqrt();
        out.replace("{pos_x}", &fmt_script_num(pos.map(|p| p[0]).unwrap_or(0.0)))
            .replace("{pos_y}", &fmt_script_num(pos.map(|p| p[1]).unwrap_or(0.0)))
            .replace("{pos_z}", &fmt_script_num(pos.map(|p| p[2]).unwrap_or(0.0)))
            .replace("{vx}", &fmt_script_num(vel[0]))
            .replace("{vy}", &fmt_script_num(vel[1]))
            .replace("{vz}", &fmt_script_num(vel[2]))
            .replace("{speed}", &fmt_script_num(speed))
    }

    /// Evaluate an `@if` condition for `id`: `source` is `var:<name>`,
    /// a bare variable name, `pos_x|pos_y|pos_z`, `vx|vy|vz` or `speed`.
    pub fn eval_script_cond(&self, id: EntityId, source: &str, op: &str, value: f64) -> bool {
        let lhs = match source {
            "pos_x" => self.position(id).map(|p| p[0]).unwrap_or(0.0),
            "pos_y" => self.position(id).map(|p| p[1]).unwrap_or(0.0),
            "pos_z" => self.position(id).map(|p| p[2]).unwrap_or(0.0),
            "speed" => {
                let v = self.parcel_velocity(id).unwrap_or([0.0, 0.0, 0.0]);
                (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
            }
            "vx" => self.parcel_velocity(id).map(|v| v[0]).unwrap_or(0.0),
            "vy" => self.parcel_velocity(id).map(|v| v[1]).unwrap_or(0.0),
            "vz" => self.parcel_velocity(id).map(|v| v[2]).unwrap_or(0.0),
            other => {
                let var_name = other.strip_prefix("var:").unwrap_or(other);
                self.script_vars.get(&(id.0, var_name.to_string())).copied().unwrap_or(0.0)
            }
        };
        match op {
            "eq" | "==" => (lhs - value).abs() < 1e-9,
            "ne" | "!=" => (lhs - value).abs() >= 1e-9,
            "gt" | ">" => lhs > value,
            "lt" | "<" => lhs < value,
            "ge" | ">=" => lhs >= value,
            "le" | "<=" => lhs <= value,
            _ => false,
        }
    }

    /// Run one active script line: `@every` gating, `{…}` substitution,
    /// script-internal `@set`/`@inc`, else an editor command whose
    /// failure becomes a script_error event (never fatal).
    fn run_script_directive(&mut self, id: EntityId, name: &str, line: &str, script_tick: u64, raw: u64) {
        let mut effective: &str = line;
        // `@every <n> <command…>` runs the command only every n-th
        // script tick (phase-shifted per entity so groups don't all
        // fire on the same tick).
        if let Some(rest) = effective.strip_prefix("@every ") {
            let mut parts = rest.splitn(2, ' ');
            let n: u64 = parts.next().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
            let body = parts.next().unwrap_or("").trim();
            if n == 0 || (script_tick + raw) % n != 0 {
                return;
            }
            effective = body;
        }
        if effective.is_empty() {
            return;
        }
        let cmd = self.substitute_script_line(id, effective);
        if let Some(rest) = cmd.strip_prefix("@set ") {
            let mut p = rest.splitn(2, ' ');
            let var_name = p.next().unwrap_or("").trim();
            if let Ok(v) = p.next().unwrap_or("").trim().parse::<f64>() {
                if !var_name.is_empty() {
                    self.script_vars.insert((raw, var_name.to_string()), v);
                }
            }
            return;
        }
        if let Some(rest) = cmd.strip_prefix("@inc ") {
            let mut p = rest.splitn(2, ' ');
            let var_name = p.next().unwrap_or("").trim();
            let delta: f64 = p.next().unwrap_or("").trim().parse().unwrap_or(0.0);
            if !var_name.is_empty() {
                let e = self.script_vars.entry((raw, var_name.to_string())).or_insert(0.0);
                *e += delta;
            }
            return;
        }
        self.script_depth += 1;
        let result = apply_editor_command(self, &cmd);
        self.script_depth -= 1;
        if let Err(e) = result {
            let tick = self.clock.tick;
            let _ = self.events.push(
                tick,
                vec![raw],
                "script_error",
                &format!("script {} line '{}': {}", name, cmd, e),
                None,
            );
        }
    }

    pub fn muscles(&self) -> Vec<(EntityId, Muscle)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(m) = self.muscle(id) { out.push((id, m)); }
        }
        out
    }
    /// Create a muscle actuator between two entities at their rest offset.
/// Stiffness is a physical spring constant (N/m, 0..1000): waken-chrono
/// applies it as a PD force; the core tick_muscles servo clamps its
/// per-tick correction fraction, so large values saturate there instead
/// of going unstable.
    pub fn spawn_muscle(&mut self, a: EntityId, b: EntityId, stiffness: f64, damage: f64) -> Result<EntityId, String> {
        if a == b { return Err("spawn_muscle: same entity".into()); }
        let pa = self.position(a).ok_or("spawn_muscle: a has no position")?;
        let pb = self.position(b).ok_or("spawn_muscle: b has no position")?;
        let mid = [(pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5, (pa[2] + pb[2]) * 0.5];
        let id = self.spawn(mid);
        self.ecs.entity_from_id(id.0).set(Muscle {
            a: a.0, b: b.0, rest_dx: pb[0] - pa[0], rest_dy: pb[1] - pa[1], rest_dz: pb[2] - pa[2],
            stiffness: stiffness.clamp(0.0, 1000.0), damage: damage.clamp(0.0, 1.0),
        });
        Ok(id)
    }
    /// Muscle servo tick: PD pull toward rest offset, authority reduced by
    /// damage, fixed ends do not move.
    pub fn tick_muscles(&mut self, dt: f64) {
        for (_mid, m) in self.muscles() {
            let (a_id, b_id) = (EntityId(m.a), EntityId(m.b));
            let (Some(pa), Some(pb)) = (self.position(a_id), self.position(b_id)) else { continue };
            let a_fixed = self.parcel(a_id).map(|p| p.fixed).unwrap_or(false);
            let b_fixed = self.parcel(b_id).map(|p| p.fixed).unwrap_or(false);
            if a_fixed && b_fixed { continue; }
            let err = [m.rest_dx - (pb[0] - pa[0]), m.rest_dy - (pb[1] - pa[1]), m.rest_dz - (pb[2] - pa[2])];
            let f = (m.stiffness * (1.0 - m.damage) * dt).clamp(0.0, 0.5);
            if f <= 0.0 { continue; }
            let corr = [err[0] * f, err[1] * f, err[2] * f];
            let (wa, wb) = match (a_fixed, b_fixed) { (true, false) => (0.0, 1.0), (false, true) => (1.0, 0.0), _ => (0.5, 0.5) };
            if wb > 0.0 { self.set_position(b_id, [pb[0] + corr[0] * wb, pb[1] + corr[1] * wb, pb[2] + corr[2] * wb]); }
            if wa > 0.0 { self.set_position(a_id, [pa[0] - corr[0] * wa, pa[1] - corr[1] * wa, pa[2] - corr[2] * wa]); }
        }
    }

    /// Spawn a physical body for a generated character: one bonded parcel
    /// per anatomy segment (mass from segment fractions, positions from
    /// segment COM heights). Returns segment entity ids in anatomy order.
    pub fn spawn_character_body(&mut self, cell_id: EntityId, seed: u64, mass_kg: f64) -> Result<Vec<EntityId>, String> {
        let cell = self.cell(cell_id).ok_or("spawn_character_body: unknown cell")?;
        let def = generate_character(seed, 0.0);
        let h = def.height_m;
        let base = [cell.gx as f64, cell.ground_h, cell.gz as f64];
        let mut ids: Vec<EntityId> = Vec::new();
        let mut positions: Vec<[f64; 3]> = Vec::new();
        for seg in anatomy_segments() {
            let xoff = if seg.name.contains("_l") { -0.3 } else if seg.name.contains("_r") { 0.3 } else { 0.0 };
            let pos = [base[0] + xoff, base[1] + seg.com_z * h, base[2]];
            positions.push(pos);
            let parcel = Parcel::sphere(seg.radius.max(0.03), (seg.mass_frac * mass_kg).max(0.01), 0.8);
            ids.push(self.spawn_parcel(pos, parcel));
        }
        // Muscle actuators connect the anatomical chain (segment indices:
        // 0 head, 1 neck, 2 torso, 3 abdomen, 4 arm_l, 5 arm_r, 6 pelvis,
        // 7 leg_l, 8 leg_r, 9 foot_l, 10 foot_r).
        let pairs: [(usize, usize); 10] = [(6, 3), (3, 2), (2, 1), (1, 0), (2, 4), (2, 5), (6, 7), (6, 8), (7, 9), (8, 10)];
        for (ai, bi) in pairs {
            let _ = self.spawn_muscle(ids[ai], ids[bi], 0.5, 0.0);
        }
        Ok(ids)
    }
}

/// (centre-of-mass height m, total pitch inertia kg m^2) for a body of
/// the given mass/height from anatomy_segments (point-mass segments).
pub fn anatomy_com_inertia(mass: f64, height_m: f64) -> (f64, f64) {
    let mut com = 0.0; let mut inertia = 0.0;
    for seg in anatomy_segments() {
        let z = seg.com_z * height_m;
        let m = seg.mass_frac * mass;
        com += seg.mass_frac * z;
        inertia += m * (seg.radius * seg.radius + (z - seg.com_z * height_m).powi(2));
    }
    // Parallel-axis about the whole-body COM.
    let mut about_com = 0.0;
    for seg in anatomy_segments() {
        let z = seg.com_z * height_m;
        about_com += seg.mass_frac * mass * (z - com).powi(2);
    }
    (com, inertia + about_com)
}
pub fn generate_character(seed: u64, age: f64) -> CharacterDef {
    let mut r = Rng::new(seed.wrapping_mul(0x9E3779B97F4A7C15).wrapping_add(0x2545F4914F6CDD1D));
    fn mix(r: &mut Rng, base: f64, spread: f64) -> f64 { (base + (r.next_f64() - 0.5) * spread).clamp(0.05, 0.95) }
    let adult_h = 1.45 + r.next_f64() * 0.45;
    let child_scale = if age < 0.0 { 1.0 } else { 0.45 + 0.55 * (age / ADULT_AGE).min(1.0) };
    let skin = [mix(&mut r, 0.78, 0.35), mix(&mut r, 0.58, 0.3), mix(&mut r, 0.42, 0.25)];
    let hair_color = [mix(&mut r, 0.25, 0.4), mix(&mut r, 0.18, 0.3), mix(&mut r, 0.12, 0.2)];
    let hair_style = (r.next_u64() % 4) as u8;
    let shirt = [r.next_f64() * 0.8 + 0.1, r.next_f64() * 0.8 + 0.1, r.next_f64() * 0.8 + 0.1];
    let pants = [mix(&mut r, 0.3, 0.3), mix(&mut r, 0.28, 0.3), mix(&mut r, 0.35, 0.35)];
    let h_m = adult_h * child_scale;
    let mass = 70.0 * (h_m / 1.75).powi(3);
    let (com_z, total_inertia) = anatomy_com_inertia(mass, h_m);
    CharacterDef {
        seed,
        locked: false,
        height_m: h_m,
        com_z,
        total_inertia,
        skin,
        hair_color,
        hair_style,
        shirt,
        pants,
    }
}

/// Weathering level of a parcel 0..1: rust share of its iron plus ash
/// share of its mass. Derived from exposure history (rust only forms
/// wet/warm), not uniform noise.
pub fn parcel_weathering(p: &Parcel) -> f64 {
    let iron_total = p.iron + p.rust;
    let rust_frac = if iron_total > 0.0 { p.rust / iron_total } else { 0.0 };
    let ash_frac = if p.mass > 0.0 { (p.ash / p.mass).min(1.0) } else { 0.0 };
    (rust_frac * 0.75 + ash_frac * 0.25).clamp(0.0, 1.0)
}

/// Weathering level of a cell 0..1 from wetness history, pollution and ice.
pub fn cell_weathering(c: &TerrainCell) -> f64 {
    (c.wet_history * 0.5 + c.pollution.min(1.0) * 0.3 + c.ice.min(1.0) * 0.2).clamp(0.0, 1.0)
}

/// Detailed perception snapshot: what the actor can see (light and
/// attention applied), with the amounts that matter for decisions and
/// whether it is already remembered.
#[derive(Clone, Debug, PartialEq)]
pub struct PerceivedDetail {
    pub id: EntityId,
    pub kind: String,
    pub dist: f64,
    pub biomass: f64,
    pub health: f64,
    pub glow: f64,
    pub remembered: bool,
}

/// Display rule governing what information is shown to which agent/observer.
/// rule_type: "knowledge", "secrecy", "deception", "line_of_sight", "rumor".
/// target_kind: "agent", "parcel", "organism", "cell", "*".
/// target_id: specific target entity, or None for all of target_kind.
/// show: whether the target is visible (true) or hidden (false).
/// condition: when the rule applies (e.g. "night", "enemy", "ally", "always").
/// value_modifier: scale applied to reported biomass/health/glow (deception).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DisplayRule {
    pub rule_type: String,
    pub target_kind: String,
    pub target_id: Option<u64>,
    pub show: bool,
    pub condition: String,
    pub value_modifier: f32,
}

// ---------- Organisms (DEB-lite energy budgets) ----------
// Phase 6 slice: per-organism biomass + energy reserve. Plants assimilate
// from their cell (water, nutrients from detritus, cut by pollution);
// grazers eat plants on their cell. Surplus energy above a reserve level
// converts to biomass; starvation kills and the body becomes detritus.
// Full DEB (structure/reserve/reproduction detail) comes with species data.
pub const SP_PLANT: u8 = 0;
pub const SP_GRAZER: u8 = 1;
pub const SP_INSECT: u8 = 2;
pub const SP_FUNGI: u8 = 3;
pub const SP_PREDATOR: u8 = 4;
pub const SP_TREE_OAK: u8 = 5;
pub const SP_TREE_PINE: u8 = 6;
pub const SP_TREE_PALM: u8 = 7;
pub const SP_SHRUB: u8 = 8;
pub const SP_GRASS: u8 = 9;
pub const SP_BACTERIA: u8 = 10;
pub const SP_VIRUS: u8 = 11;
pub const SP_BEETLE: u8 = 12;
pub const SP_PHYTOPLANKTON: u8 = 13;
pub const SP_ZOOPLANKTON: u8 = 14;
pub const SP_BIRD: u8 = 15;
pub const SP_SNAKE: u8 = 16;
pub const SP_BUTTERFLY: u8 = 17;

#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Organism {
    pub species: u8,
    pub biomass: f64,
    pub energy: f64,
    /// Raw entity id of the home terrain cell.
    pub cell: u64,
    /// Age in ticks (senescence at very large ages).
    pub age: f64,
    /// Infection severity 0..1 (polluted cells sicken; spreads to neighbours).
    pub sick: f64,
}

/// A condition affecting an agent/organism (disease, injury, disorder symptom).
/// Applied via disorders.json; each condition modifies stats over its duration.
#[derive(Clone, Debug, PartialEq, Component, serde::Serialize, serde::Deserialize)]
pub struct Condition {
    pub id: String,           // e.g., "fever", "congestion"
    pub name: String,         // Display name
    pub disorder_id: String,  // Parent disorder id
    pub severity: f64,        // 0..1 current severity
    pub max_severity: f64,    // Peak severity from disorder definition
    pub duration_ticks: u64,  // Remaining ticks
    pub total_duration_ticks: u64, // Original duration
    /// Stat modifiers: keys match Agent/Organism fields; values are multipliers (1.0 = normal) or additive deltas.
    pub stat_modifiers: BTreeMap<String, f64>,
}

/// Wrapper for Vec<Condition> to make it a valid flecs component.
#[derive(Clone, Debug, Default, Component, serde::Serialize, serde::Deserialize)]
pub struct ConditionList(pub Vec<Condition>);

/// Disorder definition loaded from data/disorders.json
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DisorderDef {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,           // infectious, toxin, environmental, injury, chronic, parasitic, mental
    pub transmission: String,       // airborne, contact, ingestion, none
    pub incubation_ticks: u64,
    pub infectious_ticks: u64,
    pub base_severity: f64,
    pub conditions: Vec<DisorderCondition>,
    pub treatments: Vec<DisorderTreatment>,
    pub complications: Vec<DisorderComplication>,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DisorderCondition {
    pub id: String,
    pub name: String,
    pub severity: f64,
    pub duration_ticks: u64,
    pub stat_modifiers: BTreeMap<String, f64>,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DisorderTreatment {
    pub item: String,
    pub effectiveness: f64,
    pub side_effect_chance: f64,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DisorderComplication {
    pub disorder: String,
    pub chance: f64,
    pub condition: String, // e.g., "severity > 0.5"
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct TreatmentItemDef {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub type_: String, // consumable, action
    pub base_effectiveness: f64,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DisordersData {
    pub schema_version: u32,
    pub description: String,
    pub disorders: Vec<DisorderDef>,
    pub treatment_items: Vec<TreatmentItemDef>,
}

/// Side effect from a treatment, substance, or environmental exposure.
/// Applied to an agent for a duration with stat modifiers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SideEffect {
    pub id: String,
    pub stat_modifiers: Vec<(String, f64)>,
    pub duration_ticks: u64,
    pub chance: f64, // 0..1 probability of applying
}

// ---------- Dialogue Trees (Phase 4.2) ----------
// Data-driven NPC conversation trees. Each dialogue has named nodes with
// conditions (guards) and player responses that transition to the next node.

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DialogueResponse {
    pub id: String,
    pub text: String,
    pub next_node: Option<String>,
    #[serde(default)]
    pub condition: Option<String>, // optional guard expression
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DialogueNode {
    pub id: String,
    pub speaker: String, // "npc" or "player"
    pub text: String,
    #[serde(default)]
    pub conditions: Vec<String>, // guard expressions
    pub responses: Vec<DialogueResponse>,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DialogueTree {
    pub id: String,
    pub name: String,
    pub start_node: String,
    pub nodes: Vec<DialogueNode>,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DialogueData {
    pub schema_version: u32,
    pub description: String,
    pub dialogues: Vec<DialogueTree>,
}

/// Runtime state of an active dialogue session (per agent).
#[derive(Clone, Debug, Default)]
pub struct DialogueState {
    pub dialogue_id: Option<String>,
    pub current_node: Option<String>,
    pub history: Vec<(String, String)>, // (speaker, text) pairs
}

// ---------- Agents (villagers: needs + simple decisions) ----------
// Phase 7 slice 1: an agent is an entity with hunger/health and carried
// food/goods, living on a home cell. tick_agents runs the same for every
// agent near or far (far agents cost the same simple arithmetic; detail
// such as animation is a presentation concern). Decisions are a fixed
// priority list: eat -> seek food -> rest -> work. The full mind is an
// external replaceable socket (owner's NPC brain lives outside this repo);
// this is the deterministic placeholder behaviour inside the boundary.
pub const GOAL_IDLE: u8 = 0;
pub const GOAL_SEEK_FOOD: u8 = 1;
pub const GOAL_WORK: u8 = 2;
pub const GOAL_REST: u8 = 3;
pub const GOAL_DIG: u8 = 4;
pub const GOAL_BUILD: u8 = 5;
pub const GOAL_TRADE: u8 = 6;

/// Village jobs (Agent.job). JOB_NONE = general worker (default behaviour).
pub const JOB_NONE: u8 = 0;
pub const JOB_FARMER: u8 = 1;
pub const JOB_LUMBERJACK: u8 = 2;
pub const JOB_BUILDER: u8 = 3;
pub const JOB_HERBALIST: u8 = 4;
pub const JOB_TRADER: u8 = 5;
pub const JOB_FISHER: u8 = 6;
pub const JOB_COOK: u8 = 7;
pub const JOB_HERDER: u8 = 8;
/// Age (ticks) at which a child becomes an adult worker/parent.
pub const ADULT_AGE: f64 = 1000.0;

/// Action composition types for action_queue. Compose primitive actions
/// into complex behaviors (walk→eat→sleep, etc.).
pub const ACTION_GO_TO: u8 = 10;
pub const ACTION_EAT: u8 = 11;
pub const ACTION_DRINK: u8 = 12;
pub const ACTION_REST: u8 = 13;
pub const ACTION_WORK: u8 = 14;
pub const ACTION_SOCIALIZE: u8 = 15;
pub const ACTION_EXPLORE: u8 = 16;
pub const ACTION_BUILD: u8 = 17;
pub const ACTION_CRAFT: u8 = 18;
pub const ACTION_TRADE: u8 = 19;
pub const ACTION_HEAL: u8 = 20;
pub const ACTION_SEEK_SHELTER: u8 = 21;

/// Gestation length in ticks for human agents (about 280 days at 1 tick/day).
pub const PREGNANCY_TICKS: u64 = 280;

/// Minimum age (ticks) at which an agent can conceive.
pub const FERTILITY_AGE: f64 = 600.0;

/// Physical object affordances derived from material properties (never hardcoded scripts):
/// any item can be swung, thrown as a ball, shaped into bricks, eaten, dug with, or played with.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ObjectAffordances {
    pub mass_kg: f64,
    pub rigidity: f64,
    pub malleability: f64,
    pub throwable: bool,
    pub can_swing: bool,
    pub can_dig: bool,
    pub can_shape_brick: bool,
    pub edible: bool,
    pub playable: bool,
}

pub fn compute_affordances(item_name: &str) -> ObjectAffordances {
    let l = item_name.trim().to_lowercase();
    let is_mud_or_clay = l.contains("mud") || l.contains("clay");
    let is_rigid_long = l.contains("stick") || l.contains("branch") || l.contains("club") || l.contains("plank") || l.contains("shovel") || l.contains("hoe") || l.contains("sword") || l.contains("pole");
    let is_food = l.contains("apple") || l.contains("berry") || l.contains("bread") || l.contains("fish") || l.contains("fruit") || l.contains("grain") || l.contains("food");
    let is_heavy = l.contains("boulder") || l.contains("log") || l.contains("anvil") || l.contains("wardrobe");
    let is_sandal = l.contains("sandal") || l.contains("shoe") || l.contains("boot");
    let mass_kg = if is_heavy { 40.0 } else if is_mud_or_clay { 2.5 } else if is_rigid_long { 1.4 } else if is_sandal { 0.35 } else if is_food { 0.22 } else { 1.0 };
    let rigidity = if is_mud_or_clay { 0.15 } else if is_food { 0.35 } else if is_sandal { 0.45 } else { 0.85 };
    let malleability = if is_mud_or_clay { 0.92 } else if l.contains("sand") || l.contains("dirt") { 0.65 } else if is_food { 0.4 } else { 0.08 };
    ObjectAffordances {
        mass_kg,
        rigidity,
        malleability,
        throwable: mass_kg <= 12.0,
        can_swing: mass_kg <= 15.0 && (rigidity >= 0.35 || is_sandal),
        can_dig: rigidity >= 0.55 || is_mud_or_clay || l.contains("hand"),
        can_shape_brick: is_mud_or_clay,
        edible: is_food,
        playable: mass_kg <= 6.0 || is_mud_or_clay || l.contains("sand"),
    }
}

pub fn terrain_mat_token(mat: u8) -> &'static str {
    match mat {
        MAT_DIRT => "dirt",
        MAT_CLAY => "clay",
        MAT_SAND => "sand",
        MAT_STONE => "stone",
        MAT_PATH => "path",
        MAT_MUD => "mud",
        MAT_GRASS => "grass",
        MAT_GRAVEL => "gravel",
        MAT_FARMLAND => "farmland",
        _ => "dirt",
    }
}

/// Deterministic Big Five personality traits in 0.0..=1.0:
/// (openness, conscientiousness, extraversion, agreeableness, neuroticism).
pub fn agent_personality_traits(seed: u64, aid: u64) -> (f64, f64, f64, f64, f64) {
    let mut r = Rng::new(seed ^ aid.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xB16F_15E5);
    (r.next_f64(), r.next_f64(), r.next_f64(), r.next_f64(), r.next_f64())
}

pub fn job_name(job: u8) -> &'static str {
    match job {
        JOB_FARMER => "farmer",
        JOB_LUMBERJACK => "lumberjack",
        JOB_BUILDER => "builder",
        JOB_HERBALIST => "herbalist",
        JOB_TRADER => "trader",
        JOB_FISHER => "fisher",
        JOB_COOK => "cook",
        JOB_HERDER => "herder",
        _ => "none",
    }
}

pub fn job_parse(name: &str) -> Option<u8> {
    match name {
        "none" => Some(JOB_NONE),
        "farmer" => Some(JOB_FARMER),
        "lumberjack" => Some(JOB_LUMBERJACK),
        "builder" | "smith" => Some(JOB_BUILDER),
        "herbalist" => Some(JOB_HERBALIST),
        "trader" => Some(JOB_TRADER),
        "fisher" => Some(JOB_FISHER),
        "cook" => Some(JOB_COOK),
        "herder" => Some(JOB_HERDER),
        "guard" | "teacher" | "collector" | "politician" => Some(JOB_NONE),
        _ => None,
    }
}

/// Recompute the summary injury (0..1) from its detailed causes.
/// Legacy `injury` stays the speed/health summary every consumer already
/// reads; the per-cause fields below carry the detail.
/// Movement/work speed factor: summary injury slows, fractures extra.
pub fn move_factor(a: &Agent) -> f64 {
    (1.0 - 0.5 * a.injury - 0.3 * a.fracture - 0.2 * a.muscle - 0.15 * a.vessel
        - 0.25 * (1.0 - leg_function(a))).clamp(0.12, 1.0)
}

/// Per-segment body state derived from anatomy segments + injury severities.
#[derive(Clone, Debug, PartialEq)]
pub struct BodySegmentState {
    pub segment: String,
    pub mass_frac: f64,
    pub damage: f64,
    pub function: f64,
}

pub fn body_segment_states(a: &Agent) -> Vec<BodySegmentState> {
    anatomy_segments().iter().map(|seg| {
        let damage = match seg.name {
            "head" => a.nerve * 0.5 + a.ill * 0.3,
            "neck" => a.nerve * 0.4 + a.muscle * 0.3,
            "chest" => a.vessel * 0.5 + a.ill * 0.3,
            "abdomen" => a.vessel * 0.4 + a.ill * 0.4,
            "pelvis" => a.muscle * 0.4 + a.fracture * 0.3,
            n if n.contains("arm") => a.muscle * 0.55 + a.cut * 0.35 + a.fracture * 0.3,
            n if n.contains("leg") => a.fracture * 0.6 + a.muscle * 0.4,
            n if n.contains("foot") => a.fracture * 0.7 + a.muscle * 0.3 + a.nerve * 0.2,
            _ => a.injury * 0.5,
        }.clamp(0.0, 1.0);
        BodySegmentState { segment: seg.name.to_string(), mass_frac: seg.mass_frac, damage, function: 1.0 - damage }
    }).collect()
}

/// Average function of the leg segments (gait capacity 0..1).
pub fn leg_function(a: &Agent) -> f64 {
    let states = body_segment_states(a);
    let legs: Vec<&BodySegmentState> = states.iter().filter(|st| st.segment.contains("leg") || st.segment.contains("foot")).collect();
    if legs.is_empty() { return 1.0; }
    legs.iter().map(|st| st.function).sum::<f64>() / legs.len() as f64
}

/// Market prices drift with stock: scarce food/goods cost more.
pub fn refresh_market_prices(m: &mut Market) {
    m.food_price = (0.5 * (1.0 + 10.0 / (10.0 + m.food_stock.max(0.0)))).clamp(0.1, 2.0);
    m.goods_price = (1.0 * (1.0 + 10.0 / (10.0 + m.goods_stock.max(0.0)))).clamp(0.2, 4.0);
}

pub fn recompute_injury(a: &mut Agent) {
    // Anatomy-lite: muscle/vessel damage counts toward the summary like
    // the classic severities; clot is protective, not an injury.
    a.injury = a.burn.max(a.cut).max(a.bruise).max(a.fracture).max(a.ill * 0.8).max(a.muscle * 0.8).max(a.vessel * 0.9).clamp(0.0, 1.0);
}

/// Knowledge bits (Agent.knows bitmask).
pub const KNOW_CHARCOAL: u64 = 1 << 0;
pub const KNOW_TOOL: u64 = 1 << 1;
pub const KNOW_HERBAL: u64 = 1 << 2;
pub const KNOW_COUNT: usize = 3;
/// Ticks without use after which a skill is forgotten.
pub const KNOW_FORGET_AFTER: u64 = 500;

pub fn know_name(bit: u8) -> &'static str {
    match bit {
        0 => "charcoal making",
        1 => "tool making",
        2 => "herbal medicine",
        _ => "unknown skill",
    }
}

#[derive(Clone, Debug, PartialEq, Component)]
pub struct Agent {
    /// 0 = full, 100 = starving.
    pub hunger: f64,
    /// 0 = dead, 100 = healthy.
    pub health: f64,
    /// Carried food units.
    pub food: f64,
    /// Carried material units (wood, gathered stuff).
    pub goods: f64,
    /// Raw entity id of the home terrain cell.
    pub home_cell: u64,
    pub goal: u8,
    /// Knowledge bitmask (KNOW_*).
    pub knows: u64,
    /// Last-used clock tick per knowledge bit (u64::MAX = never).
    pub know_used: [u64; KNOW_COUNT],
    /// Effect Flux pool for magic (spent by casts, regrows slowly).
    pub flux: f64,
    pub flux_max: f64,
    /// Burn/wound injury 0..1: slows work and movement, healed by rest.
    /// Summary of the detailed causes below (see recompute_injury).
    pub injury: f64,
    /// Village job (JOB_*): biases the fed/healthy decisions.
    pub job: u8,
    /// Coins earned selling surplus food/goods at a market.
    pub coins: f64,
    /// Age in ticks. Babies are born at 0, adults at ADULT_AGE; children
    /// eat and stay near parents but do not work, trade or reproduce.
    pub age: f64,
    /// Parents (raw entity ids, u64::MAX = unknown/none).
    pub mother: u64,
    pub father: u64,
    /// Detailed injury severities 0..1: burns (fire), cuts (tools/work),
    /// bruises (falls/collapses/light impacts), fractures (digging
    /// accidents, collapses), illness (polluted ground/water).
    pub burn: f64,
    pub cut: f64,
    pub bruise: f64,
    pub fracture: f64,
    pub ill: f64,
    /// Blood volume fraction 0..1 (1 = full). Deep cuts bleed; low blood
    /// drains health and below 0.3 the villager is unconscious (rest only).
    pub blood: f64,
    /// Clot formation 0..1: grows while resting, slows bleeding from cuts.
    pub clot: f64,
    /// Muscle damage 0..1 (from fractures/bruises): extra slowdown.
    pub muscle: f64,
    /// Vessel damage 0..1: torn vessels bleed faster from any cut.
    pub vessel: f64,
    /// Open-invention skill hashes learned via invent() (tag-signature
    /// based, no pre-scripted recipe id). Saved in top-level "inventions".
    pub invented: [u64; 16], // 0 = empty slot (hash is forced odd)
    /// Nerve damage 0..1: causes pain twitches like the fracture twitch.
    pub nerve: f64,
    /// Attention multiplier (1 = normal): mind magic raises it, it decays
    /// back to 1; scales this agent's perception radius.
    pub attention: f64,
    /// Thirst 0..100: 0 = hydrated, 100 = severely dehydrated. Increases
    /// over time; reduced by drinking water.
    pub thirst: f64,
    /// Sleep pressure 0..100: 0 = fully rested, 100 = exhausted. Builds
    /// during wakefulness; reduced by sleeping.
    pub sleep_pressure: f64,
    /// Social need 0..100: 0 = socially satisfied, 100 = isolated. Builds
    /// when alone; reduced by proximity to trusted agents.
    pub social_need: f64,
    /// Fear 0..100: 0 = calm, 100 = panic. Increases near predators/threats;
    /// decays when safe.
    pub fear: f64,
    /// Curiosity 0..100: 0 = satisfied, 100 = curious. Increases near
    /// unexplored areas; reduced by exploration.
    pub curiosity: f64,
    /// Territory cell claimed by this agent (u64::MAX = none). Agents
    /// defend their territory and gain safety when within it.
    pub territory_cell: u64,
    /// Intoxication 0..1: drug/substance effect level. Impairs decision
    /// making, raises curiosity, lowers fear. Decays over time.
    pub intoxication: f64,
    /// Genetic hash inherited from parents. Determines base trait
    /// distributions (urge weights, metabolism, lifespan tendency).
    pub genetic_hash: u64,

    /// Willpower budget (0..100): depletes on difficult/resisted actions,
    /// recovers during rest. Low willpower makes urges harder to override.
    pub willpower_budget: f64,

    /// Attention limit (0..100): max attention capacity per tick. Gates
    /// how many objects/agents can be noticed per tick.
    pub attention_limit: f64,

    /// Action composition: queued action types for composed behaviors
    /// (e.g., walk→eat→sleep). Executed in order; empty = utility planner decides.
    pub action_queue: Vec<u8>,
    /// Progress within current queued action (0..1). When 1.0, pop next.
    pub action_progress: f64,

    /// Reproduction state. pregnant + pregnancy_day (ticks since conception)
    /// + partner_id (father). A baby is born after PREGNANCY_TICKS ticks.
    pub pregnant: bool,
    pub pregnancy_day: u64,
    pub partner_id: u64,

    /// Appraisal-based emotions targeted at specific entities.
    /// Vec of emotions with kind, valence, intensity, half_life, and optional target.
    pub emotions: Vec<Emotion>,

    /// Regulation: explicit rules the agent knows (laws, norms, taboos).
    /// Entries are rule strings like "no_hit", "no_steal", "no_magic",
    /// "curfew", "no_leave_home". Enforced in act() via enforce_regulation().
    pub explicit_rules: Vec<String>,

    /// Count of regulation violations by this agent.
    pub regulation_violations: u64,

    /// Immunity 0..1: reduces infection chance from contagion. Higher =
    /// slower disease contraction and faster recovery.
    pub immunity: f64,

    /// Pathogen susceptibility per disorder (infect chance multiplier, severity multiplier).
    /// Key = disorder id. Reuses Susceptibility type.
    pub susceptibility: std::collections::BTreeMap<String, Susceptibility>,

    /// Display rules governing what information is shown to this agent about
    /// other entities (knowledge, secrecy, deception, line-of-sight, rumor).
    pub display_rules: Vec<DisplayRule>,

    /// Optional human name for identity display and scenario packs.
    pub name: String,

    /// Persistent disabilities affecting movement, foraging, social reach,
    /// crafting speed, or pain/willpower (e.g. mobility_impaired,
    /// visually_impaired, hearing_impaired, chronic_pain, missing_limb).
    pub disabilities: Vec<String>,
}

// ---------- Cohorts (background populations as amounts) ----------
// Distant/background life is tracked as a population amount per cell and
// species (logistic growth to carrying capacity, mortality, predation by
// grazers on the same cell, food = detritus + moisture, hurt by
// pollution) instead of individual entities. Foreground organisms stay
// individual; cohorts are the cheap far-away layer (Phase 11 hooks).
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Cohort {
    pub species: u8,
    pub count: f64,
    /// Raw entity id of the home terrain cell.
    pub cell: u64,
}

/// Personality traits (Big Five + Dark Triad + HEXACO + Moral Foundations).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Default)]
pub struct Personality {
    pub big5: [f32; 5],          // Openness, Conscientiousness, Extraversion, Agreeableness, Neuroticism
    pub narcissism: f32,
    pub psychopathy: f32,
    pub machiavellianism: f32,
    pub honesty_humility: f32,
    pub empathy_affective: f32,
    pub self_control: f32,
    pub morals: std::collections::BTreeMap<String, f32>, // care, fairness, loyalty, authority, purity, liberty (each 0..1)
}

/// Body physiology state.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Default)]
pub struct Body {
    pub fullness: f32,
    pub reserve: f32,
    pub hydration: f32,
    pub bladder: f32,
    pub bowel: f32,
    pub nausea: f32,
    pub sleep_pressure: f32,
    pub metabolic: f32,
    pub starve_h: f32,
    pub dehydr_h: f32,
    pub fever: f32,
    pub illness: f32,
    pub pain: f32,
    pub warmth: f32,
    pub health: f32,
    // Derived signals (computed each tick)
    pub hunger: f32,
    pub thirst: f32,
    pub energy: f32,
    pub arousal: f32,
    pub intoxication: f32,
    pub bodily_shame: f32,
    // Internal state
    pub pregnant: bool,
    pub pregnancy_day: u64,
    pub last_birth_day: u64,
}

/// Species definition.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Species {
    pub name: String,
    pub kind: SpeciesKind,
    pub body: std::collections::BTreeMap<String, SpeciesBodyRange>,
    pub stages: Vec<LifeStage>,
    pub diet: Vec<Diet>,
    pub habitat: Habitat,
    pub reproduction: Reproduction,
    pub social: String,
    pub cognition: Cognition,
    pub susceptibility: std::collections::BTreeMap<String, Susceptibility>,
    pub channels: Vec<Channel>,
    pub anatomy: Option<Anatomy>,
}

/// Species kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SpeciesKind {
    Animal,
    Plant,
    Person,
    Spirit,
    Mythic,
}

/// Range for body parameters.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SpeciesBodyRange {
    pub min: f64,
    pub max: f64,
}

/// Life stage.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LifeStage {
    pub name: String,
    pub from_day: f64,
}

/// Diet entry.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Diet {
    pub target: String,
    pub attack: f64,
    pub handling: f64,
    pub efficiency: f64,
}

/// Habitat requirements.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Habitat {
    pub terrain: Vec<String>,
    pub climate: Vec<String>,
}

/// Reproduction parameters.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reproduction {
    pub rate: f64,
    pub gestation_days: f64,
    pub litter: f64,
}

/// Cognition.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cognition {
    pub has_mind: bool,
    #[serde(default)]
    pub mind: Option<String>,
}

/// Pathogen susceptibility.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Susceptibility {
    pub infect: f64,
    pub severity: f64,
}

/// Magic channel.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Channel {
    pub mode: u8,
    pub aspect: String,
    pub pole: i8,
    pub medium: String,
    pub capacity: f64,
    pub regen: f64,
    pub cost: f64,
    pub fidelity: f64,
}

/// Locomotion gait.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Gait {
    Run,
    Fly,
}

/// Locomotion.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Loco {
    pub gait: Gait,
    pub speed_m_s: f64,
    #[serde(default)]
    pub wing_area_m2: f64,
}

/// Channel assist.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Assist {
    pub gait: Gait,
    pub channel: usize,
    pub endurance_s: f64,
}

/// Anatomy.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Anatomy {
    pub mass_kg: f64,
    pub muscle_fraction: f64,
    pub frontal_area_m2: f64,
    pub locomotion: Vec<Loco>,
    #[serde(default)]
    pub assists: Vec<Assist>,
}

/// Rich person component for NPCs with full cognitive architecture.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Person {
    pub id: u64,
    pub age: f64,
    pub life_stage: String,
    pub sex: String,
    pub alive: bool,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub body: Body,
    pub personality: Personality,
    pub needs: std::collections::BTreeMap<String, f32>,
    pub drives: std::collections::BTreeMap<String, f32>,
    pub emotions: Vec<Emotion>,
    pub memories: Vec<Memory>,
    pub relationships: std::collections::BTreeMap<u64, PersonRelations>,
    pub mental_models: std::collections::BTreeMap<u64, MentalModel>,
    pub goals: Vec<Goal>,
    pub percepts: Vec<Percept>,
    pub inventory: std::collections::BTreeMap<String, f32>,
    pub activity: Option<Activity>,
    pub chronotype: f32,
    pub last_act: String,
    pub cause_of_death: String,
    pub wealth: f32,
    pub reputation: f32,
    pub willpower: f32,
    pub job: String,
    pub children: Vec<u64>,
    pub spouse: Option<u64>,
    pub orientation: String,
    pub implicit_values: std::collections::BTreeMap<String, f32>,
    pub discovered_affordances: std::collections::BTreeMap<String, Vec<(String, f32)>>,
    pub explicit_rules: Vec<String>,
    pub state: std::collections::BTreeMap<String, f32>,
    pub hardships: std::collections::BTreeMap<String, f32>,
    pub ambitions: std::collections::BTreeMap<String, f32>,
    pub skills: std::collections::BTreeMap<String, f32>,
    pub charm: f32,
}

/// Emotion with valence, intensity, half-life, and an optional target entity.
/// Appraisal-based: emotions arise from specific events targeting specific
/// entities (e.g. anger at agent X for theft, grief at loss of spouse Y).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Emotion {
    pub kind: String,
    pub valence: f32,
    pub intensity: f32,
    pub half_life: f32,
    pub target: Option<u64>,
}

/// Memory: episodic or gist.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Memory {
    pub tier: String,
    pub text: String,
    pub strength: f32,
    pub valence: f32,
    pub activation: f32,
    pub recent_uses: f32,
}

/// Relationship with another agent.
#[derive(Clone, Debug, Serialize, Deserialize, Default, Copy)]
pub struct PersonRelations {
    pub affinity: f32,
    pub love: f32,
    pub trust: f32,
    pub fear: f32,
    pub grudge_heat: f32,
    pub respect: f32,
}

/// Goal with progress and sub-goals.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Goal {
    pub text: String,
    pub progress: f32,
    pub subgoals: Vec<SubGoal>,
}

/// Sub-goal.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SubGoal {
    pub text: String,
    pub met: bool,
}

/// Percept of the world.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Percept {
    pub kind: String,
    pub id: String,
    pub distance: f32,
    pub salience: f32,
    pub confidence: f32,
    pub day: u64,
    pub known: bool,
}

/// Current activity.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Activity {
    pub act: String,
    pub started: u64,
    pub until: u64,
    pub target: Option<u64>,
}

/// Mental model of another agent (Theory of Mind).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MentalModel {
    pub beliefs_about: std::collections::BTreeMap<String, f32>,
    pub desires_about: std::collections::BTreeMap<String, f32>,
    pub emotions_about: std::collections::BTreeMap<String, f32>,
}

// ---------- Cohorts (background populations as amounts) ----------
/// Grows when someone teaches or shares food; public here, updated by the
/// agent tick. Absent entry = neutral (0).
/// A promise between villagers: `from` owes `to` `amount` of `kind`
/// (currently "food") by `due` tick. Kept promises raise trust, broken
/// ones lower it — both logged.
#[derive(Clone, Debug, PartialEq)]
pub struct Promise {
    pub to: u64,
    pub kind: String,
    pub amount: f64,
    pub due: u64,
    pub done: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Component)]
pub struct Relations {
    pub trust: std::collections::BTreeMap<u64, f32>,
    /// Diary event ids this agent has heard (gossip spreads them).
    pub known_events: std::collections::BTreeSet<u64>,
    /// Personal memory: entity id -> diary event ids involving it that
    /// this agent witnessed or was told.
    pub memories: std::collections::BTreeMap<u64, Vec<u64>>,
    /// Outstanding/kept promises made by this agent.
    pub promises: Vec<Promise>,
    /// Kinship beyond parents: raw entity id -> role ("mother",
    /// "maternal grandfather", ...), filled at birth.
    pub kin: std::collections::BTreeMap<u64, String>,
}

/// A village market stall: buys surplus food/goods from traders for
/// coins at fixed prices; stock accumulates (far-away totals for trade).
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Market {
    pub food_price: f64,
    pub goods_price: f64,
    pub food_stock: f64,
    pub goods_stock: f64,
    /// Coin treasury paying sellers (can go negative = market debt).
    pub coins: f64,
}

/// Shared household store attached to a home cell: fed villagers deposit
/// surplus food, hungry household members withdraw. Home cell = household.
#[derive(Clone, Copy, Debug, Default, PartialEq, Component)]
pub struct HouseholdStore {
    pub food: f64,
    pub goods: f64,
    /// Inherited/shared coins (death inheritance deposits here).
    pub coins: f64,
}

/// A school building: nearby children learn skills from nearby adults.
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct School {
    pub lessons: u64,
}

/// A shrine/common place: periodic ceremonies reaffirm trust nearby.
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Shrine {
    pub ceremonies: u64,
}

/// A well: villagers drink from it (level refills slowly from groundwater).
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Well {
    pub level: f64,
}

/// A tracked pile of loose grains as a mass total — the coarse form of a
/// crumbled parcel. Exact grain positions live only inside a DEM session
/// (waken-dem); mass, grain size/count and fuel content are conserved
/// exactly here, so far-away piles unpack faithfully (plan rule 2).
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct GrainPile {
    pub mass: f64,
    pub grain_radius: f64,
    pub grain_count: f64,
    /// Fuel fraction 0..1 carried from the parcel it crumbled from.
    pub fuel_density: f64,
}

/// Pending kinetic impulse (velocity kick, m/s) for the physics bridge
/// (waken-chrono applies it next step). Transient: not saved, cleared
/// when applied.
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Impulse { pub vx: f64, pub vy: f64, pub vz: f64 }

// ---------- World (Flecs hub behind this API) ----------
#[derive(Component)]
struct TransformComp { x: f64, y: f64, z: f64, qw: f64, qx: f64, qy: f64, qz: f64 }

/// Rotation quaternion [w, x, y, z]; identity = [1, 0, 0, 0].
pub type Quat = [f64; 4];
pub const QUAT_IDENTITY: Quat = [1.0, 0.0, 0.0, 0.0];

fn quat_normalized(q: Quat) -> Quat {
    let n = (q[0].powi(2) + q[1].powi(2) + q[2].powi(2) + q[3].powi(2)).sqrt();
    // Already-unit quats pass through bit-exact: save/load must not flip
    // last-ulp bits, or snapshot hashes diverge across a round-trip.
    if n.is_finite() && (n - 1.0).abs() < 1e-12 { return q; }
    if n > 0.0 && n.is_finite() { [q[0] / n, q[1] / n, q[2] / n, q[3] / n] } else { QUAT_IDENTITY }
}

fn quat_mul(a: Quat, b: Quat) -> Quat {
    [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
     a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
     a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
     a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]]
}

/// Euler degrees [rx, ry, rz] -> quaternion. Convention: R = Ry * Rx * Rz
/// (roll about Z first, then pitch about X, then yaw about Y); the inverse
/// is `quat_to_euler_deg`. Editor rotations are single-purpose (gizmo
/// tools), so exact single-axis behaviour matters most.
fn euler_deg_to_quat(r: [f64; 3]) -> Quat {
    let axis = |deg: f64, i: usize| {
        let h = deg.to_radians() * 0.5;
        let mut q = [h.cos(), 0.0, 0.0, 0.0];
        q[i + 1] = h.sin();
        q
    };
    quat_normalized(quat_mul(quat_mul(axis(r[1], 1), axis(r[0], 0)), axis(r[2], 2)))
}

/// Quaternion -> euler degrees [rx, ry, rz] under the `euler_deg_to_quat`
/// convention (R = Ry * Rx * Rz).
fn quat_to_euler_deg(q: Quat) -> [f64; 3] {
    let [w, x, y, z] = quat_normalized(q);
    let m12 = 2.0 * (y * z - w * x);
    let m02 = 2.0 * (x * z + w * y);
    let m22 = 1.0 - 2.0 * (x * x + y * y);
    let m10 = 2.0 * (x * y + w * z);
    let m11 = 1.0 - 2.0 * (x * x + z * z);
    let rx = (-m12).clamp(-1.0, 1.0).asin().to_degrees();
    let ry = m02.atan2(m22).to_degrees();
    let rz = m10.atan2(m11).to_degrees();
    [rx, ry, rz]
}

/// Totals for one catchment basin (all cells draining to one sink).
#[derive(Clone, Debug, PartialEq)]
pub struct BasinTotals {
    pub sink: (i32, i32),
    pub cells: usize,
    pub water: f64,
    pub pollution: f64,
    pub detritus: f64,
    pub ground_volume: f64,
}

/// One undoable edit transaction: cell before/after snapshots plus any
/// parcels the edit spawned (spoiler heaps), so undo/redo can restore or
/// re-apply the whole operation atomically. One brush stroke = one entry.
#[derive(Clone, Debug)]
pub struct Transaction {
    pub label: String,
    pub cells: Vec<(EntityId, TerrainCell, TerrainCell)>,
    pub spawned: Vec<(EntityId, [f64; 3], Quat, Parcel)>,
    pub moves: Vec<(EntityId, [f64; 3], [f64; 3])>,
    pub removed: Vec<(EntityId, [f64; 3], Quat, Parcel)>,
}

// ---------- Ring-Craft engine state (docs/RING_CRAFT_ENGINE.md) ----------

/// Act modes: how energy moves through a pattern.
pub const MODE_DRAW: u8 = 0;
pub const MODE_BURN: u8 = 1;
pub const MODE_STORE: u8 = 2;
pub const MODE_TAP: u8 = 3;
pub const MODE_TRANSFER: u8 = 4;

/// Inscription states.
pub const INSC_PREPARED: u8 = 0;
pub const INSC_ARMED: u8 = 1;
pub const INSC_SPENT: u8 = 2;
pub const INSC_BROKEN: u8 = 3;

/// A learnable pattern/design record (data file or code defaults).
/// Naming a pattern is not the effect: the generic resolution procedure
/// computes the result from source, medium coupling, geometry quality,
/// environment, and caps.
#[derive(Clone, Debug, PartialEq)]
pub struct PatternDef {
    pub id: String,
    pub name: String,
    pub aspect: usize,
    pub pole: i8,
    pub mode: u8,
    pub min_quality: f64,
    pub cost_factor: f64,
    pub area: f64,
    pub power_cap: f64,
    pub duration_ticks: u64,
    pub trigger: String,
    pub trigger_value: f64,
    pub fidelity: f64,
    pub materials: Vec<u8>,
}

impl PatternDef {
    fn apply_json(&mut self, e: &serde_json::Value) -> Result<(), String> {
        let num = |k: &str, slot: &mut f64| -> Result<(), String> {
            if let Some(x) = e.get(k) { *slot = x.as_f64().ok_or_else(|| format!("pattern field {} not a number", k))?; }
            Ok(())
        };
        if let Some(x) = e.get("name").and_then(|x| x.as_str()) { self.name = x.to_string(); }
        if let Some(x) = e.get("aspect").and_then(|x| x.as_str()) {
            self.aspect = channel_index(x).ok_or_else(|| format!("pattern {}: unknown aspect {}", self.id, x))?;
        } else if let Some(x) = e.get("aspect").and_then(|x| x.as_u64()) { self.aspect = x as usize; }
        if let Some(x) = e.get("pole").and_then(|x| x.as_i64()) { self.pole = x.clamp(-1, 1) as i8; }
        if let Some(x) = e.get("mode").and_then(|x| x.as_str()) {
            self.mode = match x { "draw" => MODE_DRAW, "burn" => MODE_BURN, "store" => MODE_STORE, "tap" => MODE_TAP, "transfer" => MODE_TRANSFER, other => return Err(format!("pattern {}: unknown mode {}", self.id, other)) };
        }
        num("min_quality", &mut self.min_quality)?;
        num("cost_factor", &mut self.cost_factor)?;
        num("area", &mut self.area)?;
        num("power_cap", &mut self.power_cap)?;
        num("trigger_value", &mut self.trigger_value)?;
        num("fidelity", &mut self.fidelity)?;
        if let Some(x) = e.get("duration_ticks").and_then(|x| x.as_u64()) { self.duration_ticks = x; }
        if let Some(x) = e.get("trigger").and_then(|x| x.as_str()) { self.trigger = x.to_string(); }
        if let Some(arr) = e.get("materials").and_then(|x| x.as_array()) {
            self.materials.clear();
            for m in arr { self.materials.push(m.as_u64().ok_or("pattern material not a number")? as u8); }
        }
        if self.cost_factor <= 0.0 || !self.cost_factor.is_finite() { return Err(format!("pattern {}: cost_factor must be > 0", self.id)); }
        if !(0.0..=1.0).contains(&self.min_quality) || !(0.0..=1.0).contains(&self.fidelity) { return Err(format!("pattern {}: quality out of range", self.id)); }
        Ok(())
    }
}

pub fn pattern_defaults() -> Vec<PatternDef> {
    let mk = |id: &str, name: &str, aspect: usize, pole: i8, mode: u8, min_q: f64, k: f64, area: f64, cap: f64, dur: u64, trigger: &str, tv: f64, fid: f64, mats: &[u8]| PatternDef {
        id: id.into(), name: name.into(), aspect, pole, mode, min_quality: min_q, cost_factor: k,
        area, power_cap: cap, duration_ticks: dur, trigger: trigger.into(), trigger_value: tv,
        fidelity: fid, materials: mats.to_vec(),
    };
    vec![
        mk("thermal_touch", "Ember Touch", CH_THERMAL, 1, MODE_BURN, 0.2, 1.0, 0.1, 20.0, 0, "manual", 0.0, 0.8, &[]),
        mk("kinetic_shove", "Shove", CH_KINETIC, 1, MODE_BURN, 0.1, 1.0, 0.1, 20.0, 0, "manual", 0.0, 0.8, &[]),
        mk("electric_charge", "Charge Glass", CH_ELECTRIC, 1, MODE_BURN, 0.35, 1.5, 0.5, 30.0, 0, "manual", 0.0, 0.6, &[2, 3]),
        mk("vital_mend", "Mending Hands", CH_VITAL, 1, MODE_BURN, 0.3, 1.0, 0.1, 10.0, 0, "manual", 0.0, 0.7, &[]),
        mk("growth_feed", "Quick Green", CH_GROWTH, 1, MODE_BURN, 0.2, 1.0, 0.2, 10.0, 0, "manual", 0.0, 0.7, &[]),
        mk("binding_hold", "Hold Fast", CH_BINDING, 1, MODE_DRAW, 0.3, 1.2, 1.0, 15.0, 500, "manual", 0.0, 0.7, &[3]),
        mk("binding_release", "Let Go", CH_BINDING, -1, MODE_DRAW, 0.3, 1.2, 1.0, 15.0, 0, "manual", 0.0, 0.7, &[3]),
        mk("light_glow", "Steady Glow", CH_LIGHT, 1, MODE_DRAW, 0.1, 1.0, 0.5, 10.0, 100, "manual", 0.0, 0.8, &[]),
        mk("mind_calm", "Calming Breath", CH_MIND, 1, MODE_BURN, 0.4, 1.5, 0.0, 5.0, 200, "manual", 0.0, 0.6, &[]),
        mk("mind_stir", "Stirring Words", CH_MIND, -1, MODE_BURN, 0.4, 1.5, 0.0, 5.0, 200, "manual", 0.0, 0.6, &[]),
        mk("rate_quick", "Quickening", CH_RATE, 1, MODE_BURN, 0.5, 2.0, 0.1, 8.0, 300, "manual", 0.0, 0.5, &[1, 3]),
        mk("rate_slow", "Slowing", CH_RATE, -1, MODE_BURN, 0.5, 2.0, 0.1, 8.0, 300, "manual", 0.0, 0.5, &[1, 3]),
        mk("store_energy", "Store Energy", CH_THERMAL, 1, MODE_STORE, 0.2, 1.0, 1.0, 50.0, 0, "manual", 0.0, 0.8, &[]),
        mk("tap_energy", "Tap Energy", CH_THERMAL, 1, MODE_TAP, 0.2, 1.0, 0.0, 50.0, 0, "manual", 0.0, 0.8, &[]),
        mk("transfer_energy", "Transfer Energy", CH_THERMAL, 1, MODE_TRANSFER, 0.3, 1.0, 0.0, 50.0, 0, "manual", 0.0, 0.7, &[]),
        mk("terrain_work", "Shift Earth", CH_KINETIC, 1, MODE_DRAW, 0.3, 1.2, 2.0, 20.0, 0, "manual", 0.0, 0.7, &[0, 1, 2, 3]),
        mk("heat_trigger_glow", "Heat-kindled Lamp", CH_LIGHT, 1, MODE_DRAW, 0.4, 1.2, 0.5, 10.0, 200, "heat", 2.0, 0.6, &[]),
        mk("water_trigger_damp", "Wet-seal Ward", CH_BINDING, 1, MODE_DRAW, 0.4, 1.2, 1.0, 12.0, 400, "water", 0.5, 0.6, &[1, 3]),
    ]
}

/// A folklore/belief content record (era pack data). Beliefs are held by
/// agents with confidence; they change behaviour, never physical law.
#[derive(Clone, Debug, PartialEq)]
pub struct LoreDef {
    pub id: String,
    pub kind: String,
    pub era: String,
    pub region: String,
    pub title: String,
    pub text: String,
    pub practice: String,
    pub confidence_seed: f64,
}

/// Generic magic-energy reservoir (places, items, inscriptions).
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Source {
    pub amount: f64,
    pub capacity: f64,
    pub wounds: f64,
}

/// Electric charge stored on a cell (potential derived from material).
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct ChargePool {
    pub q: f64,
}

/// A persistent drawn mark on a substrate (cell/parcel/agent entity id).
#[derive(Clone, Debug, PartialEq, Component)]
pub struct Inscription {
    pub pattern: String,
    pub aspect: usize,
    pub pole: i8,
    pub mode: u8,
    pub state: u8,
    pub integrity: f64,
    pub substrate: u64,
    pub medium: u8,
    pub trigger: String,
    pub trigger_value: f64,
    pub created_tick: u64,
    pub cooldown_until: u64,
    pub area: f64,
    pub quality: f64,
    pub next_tick: u64,
}

/// A muscle actuator between two body/object entities: a soft PD link that
/// pulls the pair toward its rest offset. Damage reduces authority.
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Muscle {
    pub a: u64,
    pub b: u64,
    pub rest_dx: f64,
    pub rest_dy: f64,
    pub rest_dz: f64,
    pub stiffness: f64,
    pub damage: f64,
}

/// Social rank / hierarchy component for leadership systems.
/// rank: 0 = commoner, higher = more authority. Superior commands
/// subordinates; trust modifies obedience.
#[derive(Clone, Copy, Debug, PartialEq, Component)]
pub struct Rank {
    pub rank: u8,
    pub superior: u64, // entity id of direct superior (0 = none / top)
}

/// Skill tree node definition: prerequisite skills, mastery levels,
/// teaching chains.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct SkillTreeNode {
    pub id: String,
    pub name: String,
    pub description: String,
    pub prerequisites: Vec<String>, // skill ids that must be mastered first
    pub max_mastery: f64,           // 0..100 cap
    pub teachable: bool,            // can this skill be taught to others
}

/// Skill tree data: collection of skill nodes.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct SkillTreeData {
    pub schema_version: u32,
    pub skills: Vec<SkillTreeNode>,
}

/// One proposed effect for the resolver: systems propose, commit_effects
/// validates ALL of them first, then applies in order and logs one causal
/// event (plan §3 resolver; magic/agents/actions all share this path).
#[derive(Clone, Debug, PartialEq)]
pub enum Effect {
    Injure { target: EntityId, kind: String, amount: f64 },
    Heal { target: EntityId, amount: f64 },
    TransferFood { from: EntityId, to: EntityId, amount: f64 },
    TransferGoods { from: EntityId, to: EntityId, amount: f64 },
    HeatCell { cell: EntityId, mj: f64 },
    PushParcel { parcel: EntityId, dir: [f64; 3], speed: f64 },
    GrantSkill { target: EntityId, bit: u8 },
    Harvest { actor: EntityId, organism: EntityId, amount: f64, food: bool },
    Charge { cell: EntityId, amount: f64 },
    AdjustCell { cell: EntityId, glow_delta: f64, time_delta: f64, ground_delta: f64 },
    FeedOrganism { organism: EntityId, biomass: f64, energy: f64 },
    SetFixed { parcel: EntityId, fixed: bool },
    MindInfluence { actor: EntityId, target: EntityId, pole: i8, effect: f64 },
}

/// Injury type for agents/organisms
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InjuryType {
    Burn, Cut, Bruise, Fracture, Ill, Muscle, Vessel, Nerve,
}

/// Biological growth type for parcels
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BiologicalGrowthType {
    Moss, Fungi, Roots, Algae, Lichen, Corrosion,
}

/// Residue type for magic/chemical/biological residue
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResidueType {
    Magic, Chemical, Biological, Waste,
}

/// Result of applying an operation through the resolver
#[derive(Debug, Clone, PartialEq)]
pub struct OperationResult {
    pub success: bool,
    pub message: String,
    pub affected_ids: Vec<EntityId>,
    pub causation_id: Option<u64>,
}

/// One Ring-Craft act request (see docs/RING_CRAFT_ENGINE.md).
/// `draw` is the maximum source energy the actor is willing to spend.
#[derive(Clone, Debug)]
pub struct ActRequest {
    pub pattern: Option<String>,
    pub aspect: usize,
    pub pole: i8,
    pub mode: u8,
    pub target: EntityId,
    pub dir: [f64; 3],
    pub draw: f64,
    pub quality: f64,
    pub medium: Option<u8>,
    pub event_kind: String,
}

impl ActRequest {
    pub fn simple(aspect: usize, target: EntityId, draw: f64) -> Self {
        ActRequest { pattern: None, aspect, pole: 1, mode: MODE_BURN, target, dir: [0.0, 0.0, 0.0], draw, quality: 1.0, medium: None, event_kind: "ringcraft".to_string() }
    }
}

/// Measured result of one act (ledger: spent = effect + residue delivered).
#[derive(Clone, Debug)]
pub struct ActOutcome {
    pub spent: f64,
    pub effect: f64,
    pub residue: f64,
    pub magnitude: f64,
    pub flipped: bool,
    pub backlash: bool,
}

/// What an agent can perceive within a radius (plan §8 step 2).
#[derive(Clone, Debug, PartialEq)]
pub struct Perceived {
    pub id: EntityId,
    pub kind: &'static str,
    pub dist: f64,
}

pub struct World {
    pub seed: u64,
    pub cell_size_m: f64,
    /// Real-world seconds for one full 24-hour in-world day (default 1800s = 30 min IRL).
    pub day_length_irl_sec: f64,
    pub clock: Clock,
    pub calendar: Calendar,
    pub rng: Rng,
    ecs: FlecsWorld,
    pub events: EventLog,
    /// Cells with standing water (sparse-flow worklist source).
    active_water: std::collections::BTreeSet<u64>,
    /// Cells with pollution > 0 (decay pass source).
    active_pollution: std::collections::BTreeSet<u64>,
    /// (gx,gz) -> cell entity, maintained on spawn/load/despawn.
    cell_pos: BTreeMap<(i32, i32), EntityId>,
    undo_stack: Vec<Transaction>,
    redo_stack: Vec<Transaction>,
    /// Per-species parameters (data-driven; see SpeciesDef).
    pub species: Vec<SpeciesDef>,
    /// Per-material parameters (data-driven; see MaterialDef).
    pub materials: Vec<MaterialDef>,
    /// Crafting recipes (data-driven; see RecipeDef).
    pub recipes: Vec<RecipeDef>,
    /// Asset library entries (Phase 10; see AssetDef).
    pub assets: Vec<AssetDef>,
    /// Editor grid snap: place/move land on half-cell centres.
    pub snap_enabled: bool,
    /// Trade route state: (from market, to market, arrival tick).
    pub caravan: Option<(u64, u64, u64)>,
    /// Ring-Craft pattern/design records (content data).
    pub patterns: Vec<PatternDef>,
    /// Folklore/belief content records (era packs).
    pub lore: Vec<LoreDef>,
    /// Belief confidence: (agent raw id, lore id) -> 0..1.
    pub beliefs: BTreeMap<(u64, String), f64>,
    /// Residue per cell per channel (conserved while diffusing).
    pub residue: BTreeMap<u64, [f64; CHANNEL_COUNT]>,
    /// Magic ledger totals: injected = held + residue + effect + waste.
    pub flux_injected: f64,
    pub flux_effect: f64,
    pub flux_waste: f64,
    /// Charge leaked to ground (global sink so charge stays accounted).
    pub ground_charge: f64,
    /// Last calendar day processed by tick_calendar.
    pub calendar_day: u64,
    /// Spatial chunks for LOD and streaming (32x32 cells each)
    pub chunks: BTreeMap<(i32, i32), Chunk>,
    /// Content pack version for asset/species/material/recipe validation
    pub content_pack_version: u32,
    /// Editor hierarchy: child raw id -> parent raw id (absent = scene root).
    pub parents: BTreeMap<u64, u64>,
    /// Editor scale overrides by raw id (snapshot presentation; parcels
    /// mirror sim truth from Parcel.size on transform).
    pub scale_overrides: BTreeMap<u64, [f64; 3]>,
    /// Editor rotation overrides (euler degrees, XYZ components) by raw id.
    pub rotation_overrides: BTreeMap<u64, [f64; 3]>,
    /// Editor display-name overrides by raw id.
    pub name_overrides: BTreeMap<u64, String>,
    /// Entities hidden in the editor viewport (snapshot visible=false).
    pub hidden_entities: std::collections::BTreeSet<u64>,
    /// Editor component tags by raw id (persisted presentation tags).
    pub editor_components: BTreeMap<u64, std::collections::BTreeSet<String>>,
    /// Transient parcel velocities (m/s) for dynamic parcels: presence
    /// opts a parcel into gravity/buoyancy integration (tick_parcels).
    /// Not persisted — velocities restart at zero on load (deterministic
    /// from the load point).
    pub parcel_vel: BTreeMap<u64, [f64; 3]>,
    /// Parcels excluded from analytic gravity/collision because an
    /// external solver (Chrono rigid in niu-core) owns their motion.
    pub gravity_suspended: std::collections::BTreeSet<u64>,
    /// Named command scripts (one core editor command per line) that
    /// per-entity attachments run every tick (tick_scripts).
    pub scripts: BTreeMap<String, Vec<String>>,
    /// Entity raw id -> attached script name.
    pub script_attachments: BTreeMap<u64, String>,
    /// Re-entrancy guard for script execution inside tick_all.
    pub script_depth: u32,
    /// Monotonic script-tick counter (transient, like parcel_vel):
    /// drives `@every n` script lines deterministically from load.
    pub script_tick: u64,
    /// Per-entity script variables ((entity, name) -> value) backing
    /// `@set`/`@inc` lines, `{var:name}` substitution and `@if`
    /// conditions. Persisted in saves like scripts/attachments.
    pub script_vars: std::collections::BTreeMap<(u64, String), f64>,
    /// Laid eggs awaiting hatch: parcel raw id -> hatch tick. Species
    /// tagged `egg_layer` reproduce through these instead of live birth.
    pub egg_hatches: std::collections::BTreeMap<u64, u64>,
    /// Engine settings (renderer/simulation budgets, device tier).
    pub settings: EngineSettings,
    /// Biology-local tick counter (tick_biology may run without the
    /// world clock advancing); egg hatch times live on this clock.
    pub biology_tick: u64,
    /// Per-instance organism parameter overrides (entity id, field) ->
    /// value. Applied over species defaults in tick_biology; persisted
    /// in saves. Fields: assim_rate, maint_rate, lifespan, seed_cost,
    /// pollution_coeff, roam_rate, size_mul.
    pub organism_overrides: std::collections::BTreeMap<(u64, String), f64>,
    /// Species registry edits made live via `species_set`, replayed on
    /// load after the data-file species load: (species id, field, value).
    pub species_mods: Vec<(u8, String, f64)>,
    /// Per-agent character traits ("sins" + detail level): gluttony,
    /// wrath, greed, sloth, pride, envy, lust, detail. Values 0..1
    /// (detail: 0 ambient, 1 basic, 2 full). Persisted in saves.
    pub agent_traits: std::collections::BTreeMap<(u64, String), f64>,
    /// User-created species (id, name, sci_name, parent) in creation
    /// order; recreated on load before species_mods replay.
    pub custom_species: Vec<(u8, String, String, u8)>,
    /// Species-level script attachment (species id -> script name).
    /// Runs for every organism of the species without an individual
    /// script. Persisted in saves.
    pub species_scripts: std::collections::BTreeMap<u8, String>,
    /// Event kinds that auto-pause the sim (Debugger breakpoints).
    pub break_kinds: std::collections::BTreeSet<String>,
    /// Loaded disorders data from data/disorders.json
    pub disorders_data: Option<DisordersData>,
    /// Loaded dialogue trees from data/dialogue.json
    pub dialogue_data: Option<DialogueData>,
    /// Active dialogue sessions: entity_id -> DialogueState
    pub dialogue_sessions: std::collections::HashMap<u64, DialogueState>,
    /// Loaded skill tree data from/data/skill_tree.json
    pub skill_tree_data: Option<SkillTreeData>,
    /// Transient linear velocities for simulation entities (entity id -> m/s).
    /// Used by external solvers (Chrono/DEM, SPH) to write back body velocities.
    pub sim_velocities: BTreeMap<u64, [f64; 3]>,
    /// Transient angular velocities for simulation entities (entity id -> rad/s).
    pub sim_angular_velocities: BTreeMap<u64, f64>,
    /// Transient forces to apply at next tick (entity id -> force vector).
        /// Filled by external solver readback; consumed by tick_physics.
        pub pending_forces: BTreeMap<u64, [f64; 3]>,
        /// GLB model path per parcel raw id (empty = procedural mesh).
        /// Set from scenario structures so the frontend can load real 3D assets.
        pub parcel_models: BTreeMap<u64, String>,
        /// Per-agent carryable named material stacks (e.g. "sand", "dirt", "clay", "mud").
        pub agent_inventory: BTreeMap<u64, BTreeMap<String, f64>>,
        /// Rich cognitive mind state per agent (memories, mental models, daily activity, goals).
        pub persons: BTreeMap<u64, Person>,
        /// Political party / civic faction membership per agent.
        pub agent_faction: BTreeMap<u64, String>,
        /// Work crew / guild / sport team per agent.
        pub agent_team: BTreeMap<u64, String>,
        /// Social class ("destitute", "working", "merchant", "noble", "elder") per agent.
        pub agent_class: BTreeMap<u64, String>,
        /// Workplace XZ coordinates (in world meters) per agent.
        pub agent_work_pos: BTreeMap<u64, [f64; 2]>,
        /// Terrain cell raw IDs designated as village trash dump / compost yard.
        pub dump_cells: Vec<u64>,
        /// Taxonomy species cognition profile id per agent (e.g. "human", "canine", "livestock", "mythic").
        pub agent_species: BTreeMap<u64, String>,
        /// Authored individual backstory / history text per agent.
        pub agent_backstory: BTreeMap<u64, String>,
        /// Per-agent realism LOD (0 = ambient physiology, 1 = scripted routine, 2 = full emergent brain).
        pub agent_lod: BTreeMap<u64, u8>,
        /// Per-agent autonomy mode ("free", "scripted", "authored").
        pub agent_mode: BTreeMap<u64, String>,
    }

/// A spatial chunk covering a region of the world grid.
/// Chunks are used for LOD, streaming, and parallel processing.
#[derive(Debug, Clone)]
pub struct Chunk {
    /// Chunk grid coordinates (each chunk = 32x32 cells)
    pub gx: i32,
    pub gz: i32,
    /// Current LOD level (0 = full detail, higher = simplified)
    pub lod: u8,
    /// Cell entity IDs in this chunk (for quick access)
    pub cell_ids: Vec<EntityId>,
    /// Parcel entity IDs in this chunk
    pub parcel_ids: Vec<EntityId>,
    /// Whether this chunk is loaded in GPU memory
    pub gpu_loaded: bool,
    /// Ghost cells from neighboring chunks (for boundary exchange)
    pub ghost_cells: Vec<EntityId>,
    /// Last tick this chunk was updated
    pub last_update_tick: u64,
}

impl Chunk {
    pub fn new(gx: i32, gz: i32) -> Self {
        Self {
            gx,
            gz,
            lod: 0,
            cell_ids: Vec::new(),
            parcel_ids: Vec::new(),
            gpu_loaded: false,
            ghost_cells: Vec::new(),
            last_update_tick: 0,
        }
    }

    /// World-space bounds of this chunk (min_x, min_z, max_x, max_z)
    pub fn bounds(&self) -> (i32, i32, i32, i32) {
        const CHUNK_SIZE: i32 = 32;
        let min_x = self.gx * CHUNK_SIZE;
        let min_z = self.gz * CHUNK_SIZE;
        let max_x = min_x + CHUNK_SIZE - 1;
        let max_z = min_z + CHUNK_SIZE - 1;
        (min_x, min_z, max_x, max_z)
    }

    /// Check if a cell position falls within this chunk
    pub fn contains(&self, gx: i32, gz: i32) -> bool {
        let (min_x, min_z, max_x, max_z) = self.bounds();
        gx >= min_x && gx <= max_x && gz >= min_z && gz <= max_z
    }
}

impl World {
    pub fn new(seed: u64) -> Self {
        World { seed, cell_size_m: 1.0, day_length_irl_sec: 1800.0, clock: Clock::new(), calendar: Calendar::default(), rng: Rng::new(seed), ecs: FlecsWorld::new(), events: EventLog::new(),
            active_water: Default::default(), active_pollution: Default::default(), cell_pos: BTreeMap::new(),
            undo_stack: Vec::new(), redo_stack: Vec::new(), species: SpeciesDef::defaults(), materials: MaterialDef::defaults(), recipes: recipe_defaults(), assets: AssetDef::defaults(), snap_enabled: false, caravan: None,
            patterns: pattern_defaults(), lore: Vec::new(), beliefs: BTreeMap::new(), residue: BTreeMap::new(), flux_injected: 0.0, flux_effect: 0.0, flux_waste: 0.0, ground_charge: 0.0, calendar_day: 0,
            chunks: BTreeMap::new(), content_pack_version: 1,
            parents: BTreeMap::new(), scale_overrides: BTreeMap::new(),
            rotation_overrides: BTreeMap::new(), name_overrides: BTreeMap::new(),
            hidden_entities: Default::default(), editor_components: BTreeMap::new(),
            parcel_vel: BTreeMap::new(),
            gravity_suspended: Default::default(),
            scripts: BTreeMap::new(),
            script_attachments: BTreeMap::new(),
            script_depth: 0,
            script_tick: 0,
            settings: EngineSettings::default(),
            egg_hatches: Default::default(),
            biology_tick: 0,
            script_vars: Default::default(),
            organism_overrides: Default::default(),
            species_mods: Vec::new(),
            agent_traits: Default::default(),
            custom_species: Vec::new(),
            species_scripts: Default::default(),
            break_kinds: Default::default(),
            disorders_data: None,
            dialogue_data: None,
            dialogue_sessions: Default::default(),
            skill_tree_data: None,
            sim_velocities: BTreeMap::new(),
            sim_angular_velocities: BTreeMap::new(),
            pending_forces: BTreeMap::new(),
            parcel_models: BTreeMap::new(),
            agent_inventory: BTreeMap::new(),
            persons: BTreeMap::new(),
            agent_faction: BTreeMap::new(),
            agent_team: BTreeMap::new(),
            agent_class: BTreeMap::new(),
            agent_work_pos: BTreeMap::new(),
            dump_cells: Vec::new(),
            agent_species: BTreeMap::new(),
            agent_backstory: BTreeMap::new(),
            agent_lod: BTreeMap::new(),
            agent_mode: BTreeMap::new(),
        }
    }
    pub fn spawn(&mut self, pos: [f64; 3]) -> EntityId {
        self.spawn_pose(pos, QUAT_IDENTITY)
    }
    pub fn spawn_pose(&mut self, pos: [f64; 3], rot: Quat) -> EntityId {
        let q = quat_normalized(rot);
        let e = self.ecs.entity().set(TransformComp { x: pos[0], y: pos[1], z: pos[2], qw: q[0], qx: q[1], qy: q[2], qz: q[3] });
        EntityId(*e.id())
    }
    pub fn despawn(&mut self, id: EntityId) -> bool {
        if let Some(c) = self.cell(id) {
            self.cell_pos.remove(&(c.gx, c.gz));
            self.active_water.remove(&id.0);
            self.active_pollution.remove(&id.0);
        }
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.destruct(); true } else { false }
    }
    pub fn is_alive(&self, id: EntityId) -> bool { self.ecs.entity_from_id(id.0).is_alive() }
    pub fn position(&self, id: EntityId) -> Option<[f64; 3]> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        let mut out = None;
        e.get::<&TransformComp>(|t| out = Some([t.x, t.y, t.z]));
        out
    }
    pub fn set_position(&mut self, id: EntityId, pos: [f64; 3]) {
        let rot = self.rotation(id).unwrap_or(QUAT_IDENTITY);
        self.set_pose(id, pos, rot);
    }
    pub fn rotation(&self, id: EntityId) -> Option<Quat> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&TransformComp>(|t| [t.qw, t.qx, t.qy, t.qz])
    }
    pub fn set_rotation(&mut self, id: EntityId, rot: Quat) {
        let pos = match self.position(id) { Some(p) => p, None => return };
        self.set_pose(id, pos, rot);
    }
    pub fn set_pose(&mut self, id: EntityId, pos: [f64; 3], rot: Quat) {
        let q = quat_normalized(rot);
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(TransformComp { x: pos[0], y: pos[1], z: pos[2], qw: q[0], qx: q[1], qy: q[2], qz: q[3] }); }
    }

    // --- Chunk management ---

    /// Get the chunk coordinates for a cell position
    pub fn chunk_coords(&self, gx: i32, gz: i32) -> (i32, i32) {
        const CHUNK_SIZE: i32 = 32;
        (gx.div_euclid(CHUNK_SIZE), gz.div_euclid(CHUNK_SIZE))
    }

    /// Get or create a chunk at the given chunk coordinates
    pub fn chunk_mut(&mut self, gx: i32, gz: i32) -> &mut Chunk {
        self.chunks.entry((gx, gz)).or_insert_with(|| Chunk::new(gx, gz))
    }

    /// Get a chunk if it exists
    pub fn chunk(&self, gx: i32, gz: i32) -> Option<&Chunk> {
        self.chunks.get(&(gx, gz))
    }

    /// Load a chunk (build its cell/parcel lists)
    pub fn load_chunk(&mut self, gx: i32, gz: i32) {
        let bounds = {
            let chunk = self.chunk_mut(gx, gz);
            chunk.cell_ids.clear();
            chunk.parcel_ids.clear();
            chunk.bounds()
        };
        
        let (min_x, min_z, max_x, max_z) = bounds;
        
        // Collect cells in this chunk
        let cell_ids: Vec<EntityId> = self.cells()
            .into_iter()
            .filter(|(_, c)| c.gx >= min_x && c.gx <= max_x && c.gz >= min_z && c.gz <= max_z)
            .map(|(id, _)| id)
            .collect();
        
        // Collect parcels in this chunk
        let parcel_ids: Vec<EntityId> = self.parcels()
            .into_iter()
            .filter(|(_, pos, _)| {
                let pgx = pos[0].round() as i32;
                let pgz = pos[2].round() as i32;
                pgx >= min_x && pgx <= max_x && pgz >= min_z && pgz <= max_z
            })
            .map(|(id, _, _)| id)
            .collect();
        
        // Now update the chunk with collected data
        if let Some(chunk) = self.chunks.get_mut(&(gx, gz)) {
            chunk.cell_ids = cell_ids;
            chunk.parcel_ids = parcel_ids;
            chunk.last_update_tick = self.clock.tick;
        }
    }

    /// Unload a chunk (clear its data, keep metadata)
    pub fn unload_chunk(&mut self, gx: i32, gz: i32) {
        if let Some(chunk) = self.chunks.get_mut(&(gx, gz)) {
            chunk.cell_ids.clear();
            chunk.parcel_ids.clear();
            chunk.gpu_loaded = false;
            chunk.ghost_cells.clear();
        }
    }

    /// Set chunk LOD level (0 = full, higher = simplified)
    pub fn set_chunk_lod(&mut self, gx: i32, gz: i32, lod: u8) {
        if let Some(chunk) = self.chunks.get_mut(&(gx, gz)) {
            chunk.lod = lod.min(3);
        }
    }

    /// Exchange ghost cells with neighboring chunks (boundary exchange)
    pub fn exchange_chunk_boundaries(&mut self) {
        let chunk_keys: Vec<(i32, i32)> = self.chunks.keys().copied().collect();
        
        // Pre-collect all cells to avoid borrowing conflicts
        let all_cells: Vec<(EntityId, TerrainCell)> = self.cells();
        
        for (gx, gz) in chunk_keys {
            let mut ghost_ids = Vec::new();
            let (_min_x, _min_z, _max_x, _max_z) = {
                let chunk = &self.chunks[&(gx, gz)];
                chunk.bounds()
            };
            
            // Collect ghost cells from 4-connected neighbors
            for (ngx, ngz) in [(gx - 1, gz), (gx + 1, gz), (gx, gz - 1), (gx, gz + 1)] {
                if let Some(neighbor) = self.chunks.get(&(ngx, ngz)) {
                    // Add neighbor's edge cells as ghost cells
                    let (nmin_x, nmin_z, nmax_x, nmax_z) = neighbor.bounds();
                    
                    // For each direction, add the adjacent row/column
                    if ngx == gx - 1 { // West neighbor - add its east edge
                        for (id, c) in &all_cells {
                            if c.gx == nmax_x && c.gz >= nmin_z && c.gz <= nmax_z {
                                ghost_ids.push(*id);
                            }
                        }
                    } else if ngx == gx + 1 { // East neighbor - add its west edge
                        for (id, c) in &all_cells {
                            if c.gx == nmin_x && c.gz >= nmin_z && c.gz <= nmax_z {
                                ghost_ids.push(*id);
                            }
                        }
                    } else if ngz == gz - 1 { // South neighbor - add its north edge
                        for (id, c) in &all_cells {
                            if c.gz == nmax_z && c.gx >= nmin_x && c.gx <= nmax_x {
                                ghost_ids.push(*id);
                            }
                        }
                    } else if ngz == gz + 1 { // North neighbor - add its south edge
                        for (id, c) in &all_cells {
                            if c.gz == nmin_z && c.gx >= nmin_x && c.gx <= nmax_x {
                                ghost_ids.push(*id);
                            }
                        }
                    }
                }
            }
            
            if let Some(chunk) = self.chunks.get_mut(&(gx, gz)) {
                chunk.ghost_cells = ghost_ids;
            }
        }
    }

    /// Rebuild all chunk cell/parcel lists (call after major world changes)
    pub fn rebuild_chunks(&mut self) {
        self.chunks.clear();
        // Collect all unique chunk coordinates from cells
        let mut chunk_coords = std::collections::BTreeSet::new();
        for (_, c) in self.cells() {
            let (cgx, cgz) = self.chunk_coords(c.gx, c.gz);
            chunk_coords.insert((cgx, cgz));
        }
        // Also from parcels
        for (_, pos, _) in self.parcels() {
            let pgx = pos[0].round() as i32;
            let pgz = pos[2].round() as i32;
            let (cgx, cgz) = self.chunk_coords(pgx, pgz);
            chunk_coords.insert((cgx, cgz));
        }
        // Load each chunk
        for (gx, gz) in chunk_coords {
            self.load_chunk(gx, gz);
        }
        // Exchange boundaries
        self.exchange_chunk_boundaries();
    }

    /// Validate content pack versions against the world's expected version.
    /// Returns Ok(()) if all content matches, Err with details if mismatched.
    pub fn validate_content_pack(&self) -> Result<(), String> {
        let mut errors = Vec::new();
        
        // Check materials
        for m in &self.materials {
            if m.version != self.content_pack_version {
                errors.push(format!("material '{}' version {} != content pack {}", m.name, m.version, self.content_pack_version));
            }
        }
        
        // Check species
        for s in &self.species {
            if s.version != self.content_pack_version {
                errors.push(format!("species '{}' version {} != content pack {}", s.name, s.version, self.content_pack_version));
            }
        }
        
        // Check recipes
        for r in &self.recipes {
            if r.version != self.content_pack_version {
                errors.push(format!("recipe '{}' version {} != content pack {}", r.name, r.version, self.content_pack_version));
            }
        }
        
        // Check assets
        for a in &self.assets {
            if a.version != self.content_pack_version {
                errors.push(format!("asset '{}' version {} != content pack {}", a.type_id, a.version, self.content_pack_version));
            }
        }
        
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("; "))
        }
    }

    /// Set content pack version (increments and re-validates)
    pub fn set_content_pack_version(&mut self, version: u32) {
        self.content_pack_version = version;
    }

    /// Spawn a parcel with an initial orientation.
    pub fn spawn_parcel_pose(&mut self, pos: [f64; 3], rot: Quat, parcel: Parcel) -> EntityId {
        let id = self.spawn_pose(pos, rot);
        self.ecs.entity_from_id(id.0).set(parcel);
        id
    }
    pub fn spawn_parcel(&mut self, pos: [f64; 3], parcel: Parcel) -> EntityId {
        let id = self.spawn(pos);
        self.ecs.entity_from_id(id.0).set(parcel);
        id
    }
    pub fn set_parcel(&mut self, id: EntityId, parcel: Parcel) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(parcel); }
    }
    /// Attach a GLB model path to a parcel so the frontend renders it with
    /// GLTFLoader instead of procedural geometry. Empty string = procedural.
    pub fn set_parcel_model(&mut self, id: EntityId, model_path: impl Into<String>) {
        self.parcel_models.insert(id.0, model_path.into());
    }
    /// GLB model path for a parcel (empty = procedural).
    pub fn parcel_model(&self, id: EntityId) -> &str {
        self.parcel_models.get(&id.0).map(String::as_str).unwrap_or("")
    }
    pub fn parcel(&self, id: EntityId) -> Option<Parcel> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        // try_get, not get: plain get panics when the component is absent.
        e.try_get::<&Parcel>(|p| *p)
    }
    /// All parcel entities with positions, sorted by id (deterministic sync order for solvers).
    pub fn parcels(&self) -> Vec<(EntityId, [f64; 3], Parcel)> {
        let mut out = Vec::new();
        self.ecs.query::<(&TransformComp, &Parcel)>().build().each_entity(|e, (t, p)| {
            out.push((EntityId(*e.id()), [t.x, t.y, t.z], *p));
        });
        out.sort_by_key(|(id, _, _)| id.0);
        out
    }
    pub fn entity_count(&self) -> usize { self.collect_transforms().len() }

    /// (cells, agents, parcels, grain piles) — budget-relevant counts.
    pub fn world_counts(&self) -> (usize, usize, usize, usize) {
        (self.cells().len(), self.agents().len(), self.parcels().len(), self.grain_piles().len())
    }

    /// Check tracked counts against the tier perf budget: summary line
    /// or every overrun refused up front (never mid-run).
    pub fn check_budget(&self, settings: &EngineSettings) -> Result<String, String> {
        settings.validate()?;
        let b = settings.device_tier.perf_budget();
        let (cells, agents, parcels, grains) = self.world_counts();
        let mut over: Vec<String> = Vec::new();
        if cells > b.max_cells { over.push(format!("cells {} > {}", cells, b.max_cells)); }
        if agents > b.max_agents { over.push(format!("agents {} > {}", agents, b.max_agents)); }
        if parcels > b.max_parcels { over.push(format!("parcels {} > {}", parcels, b.max_parcels)); }
        if grains > b.max_grain_piles { over.push(format!("grain piles {} > {}", grains, b.max_grain_piles)); }
        if over.is_empty() {
            Ok(format!("budget ok ({}): {} cells, {} agents, {} parcels, {} grain piles (target {:.0} ms/tick)",
                settings.device_tier.as_str(), cells, agents, parcels, grains, b.target_ms_per_tick))
        } else {
            Err(format!("perf budget exceeded ({}): {}", settings.device_tier.as_str(), over.join("; ")))
        }
    }

    /// Wall-clock interval (seconds) between simulation ticks to hit `day_length_irl_sec`.
    pub fn tick_interval_irl_sec(&self) -> f64 {
        (self.day_length_irl_sec.max(1.0) / (self.calendar.ticks_per_day.max(1) as f64)).max(0.016)
    }

    pub fn pos_to_cell(&self, x: f64, z: f64) -> (i32, i32) {
        if self.cell_size_m > 1.0 {
            ((x / self.cell_size_m).floor() as i32, (z / self.cell_size_m).floor() as i32)
        } else {
            (x.round() as i32, z.round() as i32)
        }
    }
    pub fn cell_center(&self, gx: i32, gz: i32) -> (f64, f64) {
        if self.cell_size_m > 1.0 {
            ((gx as f64 + 0.5) * self.cell_size_m, (gz as f64 + 0.5) * self.cell_size_m)
        } else {
            (gx as f64, gz as f64)
        }
    }
    pub fn ground_height_at(&self, x: f64, z: f64) -> f64 {
        let cs = self.cell_size_m.max(1.0);
        if cs <= 1.0 {
            let (gx, gz) = (x.round() as i32, z.round() as i32);
            return self.cell_at(gx, gz).map(|(_, c)| c.ground_h).unwrap_or(0.0);
        }
        let fx = (x / cs) - 0.5;
        let fz = (z / cs) - 0.5;
        let x0 = fx.floor() as i32;
        let z0 = fz.floor() as i32;
        let tx = (fx - x0 as f64).clamp(0.0, 1.0);
        let tz = (fz - z0 as f64).clamp(0.0, 1.0);
        let h00 = self.cell_at(x0, z0).map(|(_, c)| c.ground_h);
        let h10 = self.cell_at(x0 + 1, z0).map(|(_, c)| c.ground_h);
        let h01 = self.cell_at(x0, z0 + 1).map(|(_, c)| c.ground_h);
        let h11 = self.cell_at(x0 + 1, z0 + 1).map(|(_, c)| c.ground_h);
        let fallback = h00.or(h10).or(h01).or(h11).unwrap_or(0.0);
        let a = h00.unwrap_or(fallback) * (1.0 - tx) + h10.unwrap_or(fallback) * tx;
        let b = h01.unwrap_or(fallback) * (1.0 - tx) + h11.unwrap_or(fallback) * tx;
        a * (1.0 - tz) + b * tz
    }
    pub fn spawn_cell(&mut self, gx: i32, gz: i32, ground_h: f64, material: u8) -> EntityId {
        let (wx, wz) = self.cell_center(gx, gz);
        let id = self.spawn_pose([wx, ground_h, wz], QUAT_IDENTITY);
        self.ecs.entity_from_id(id.0).set(TerrainCell::new(gx, gz, ground_h, material));
        self.cell_pos.insert((gx, gz), id);
        id
    }
    pub fn cell(&self, id: EntityId) -> Option<TerrainCell> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&TerrainCell>(|c| *c)
    }
    pub fn set_cell(&mut self, id: EntityId, cell: TerrainCell) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(cell); }
    }
    /// All terrain cells, sorted by entity id.
    pub fn cells(&self) -> Vec<(EntityId, TerrainCell)> {
        let mut out = Vec::new();
        self.ecs.query::<&TerrainCell>().build().each_entity(|e, c| {
            out.push((EntityId(*e.id()), *c));
        });
        out.sort_by_key(|(id, _)| id.0);
        out
    }
    /// Terrain snapshot for renderers, in cells() order (sorted by entity id).
    pub fn terrain_snapshot(&self) -> Vec<TerrainCellSnapshot> {
        self.cells().iter().map(|(_, c)| TerrainCellSnapshot {
            gx: c.gx, gz: c.gz, height: c.ground_h, water: c.water,
            material: c.material, heat: c.heat, pollution: c.pollution,
        }).collect()
    }
    /// Dig material out of a cell: lowers its surface, returns amount removed
    /// (clamped at MIN_GROUND_H). Recorded as a causal event.
    fn snapshot_cells(&self, ids: &[EntityId]) -> Vec<(EntityId, TerrainCell)> {
        ids.iter().filter_map(|id| self.cell(*id).map(|c| (*id, c))).collect()
    }
    fn affected_by_dig(&self, id: EntityId) -> Vec<EntityId> {
        let Some(c) = self.cell(id) else { return Vec::new() };
        let mut out = vec![id];
        for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            if let Some(&nid) = self.cell_pos.get(&(c.gx + dx, c.gz + dz)) { out.push(nid); }
        }
        out
    }
    fn record_transaction(&mut self, label: &str, before: &[(EntityId, TerrainCell)], spawned: Vec<(EntityId, [f64; 3], Quat, Parcel)>, moves: Vec<(EntityId, [f64; 3], [f64; 3])>, removed: Vec<(EntityId, [f64; 3], Quat, Parcel)>) {
        let mut cells = Vec::new();
        for (cid, bc) in before {
            if let Some(ac) = self.cell(*cid) {
                if ac != *bc { cells.push((*cid, *bc, ac)); }
            }
        }
        if cells.is_empty() && spawned.is_empty() && moves.is_empty() && removed.is_empty() { return; }
        self.redo_stack.clear();
        self.undo_stack.push(Transaction { label: label.to_string(), cells, spawned, moves, removed });
        if self.undo_stack.len() > 200 { self.undo_stack.remove(0); }
    }
    pub fn can_undo(&self) -> bool { !self.undo_stack.is_empty() }
    pub fn can_redo(&self) -> bool { !self.redo_stack.is_empty() }
    /// Undo the most recent edit transaction. Returns its label.
    pub fn undo(&mut self) -> Result<String, String> {
        let mut txn = self.undo_stack.pop().ok_or("undo: nothing to undo")?;
        for (cid, before, _) in &txn.cells { self.set_cell(*cid, *before); }
        for (pid, _, _, _) in &txn.spawned { self.despawn(*pid); }
        for entry in txn.removed.iter_mut() {
            entry.0 = self.spawn_parcel_pose(entry.1, entry.2, entry.3);
        }
        for (mid, before, _) in &txn.moves { self.set_position(*mid, *before); }
        let tick = self.clock.tick;
        let label = txn.label.clone();
        let _ = self.events.push(tick, vec![], "undo", &label, None);
        self.redo_stack.push(txn);
        Ok(label)
    }
    /// Redo the most recently undone transaction. Returns its label.
    pub fn redo(&mut self) -> Result<String, String> {
        let mut txn = self.redo_stack.pop().ok_or("redo: nothing to redo")?;
        for (cid, _, after) in &txn.cells { self.set_cell(*cid, *after); }
        for entry in txn.spawned.iter_mut() {
            entry.0 = self.spawn_parcel_pose(entry.1, entry.2, entry.3);
        }
        for (pid, _, _, _) in &txn.removed { self.despawn(*pid); }
        for (mid, _, after) in &txn.moves { self.set_position(*mid, *after); }
        let tick = self.clock.tick;
        let label = txn.label.clone();
        let _ = self.events.push(tick, vec![], "redo", &label, None);
        self.undo_stack.push(txn);
        Ok(label)
    }

    // ---------- Editor operations (headless workshop commands) ----------
    // Every operation is one transaction (one undo step), following the
    // standard editor pattern: snapshot affected cells before, apply,
    // record before/after. Simulation ticks are never transactions.
    fn cells_in_area(&self, cx: i32, cz: i32, r: i32) -> Vec<EntityId> {
        self.cells().iter()
            .filter(|(_, c)| (c.gx - cx).abs() <= r && (c.gz - cz).abs() <= r)
            .map(|(id, _)| *id).collect()
    }

    /// Editor weather scrub (bridge command `weather_scrub years=<n> tide=<m>`).
    /// The time half advances the simulation in weekly steps (aging, seasons and
    /// ecology run in Rust exactly as under `tick`); the tide half shifts every
    /// cell's standing water by `tide_m` (clamped >= 0) as one undoable edit.
    /// Like `tick`, the time advance is a simulation pass, not an edit transaction.
    pub fn weather_scrub(&mut self, years: f64, tide_m: f64) -> Result<String, String> {
        if !years.is_finite() || !(0.0..=200.0).contains(&years) {
            return Err("weather_scrub: years must be 0..=200".into());
        }
        if !tide_m.is_finite() || tide_m.abs() > 50.0 {
            return Err("weather_scrub: tide must be within +/-50 m".into());
        }
        if tide_m != 0.0 {
            let ids: Vec<EntityId> = self.cells().iter().map(|(id, _)| *id).collect();
            let before = self.snapshot_cells(&ids);
            for id in &ids {
                if let Some(mut c) = self.cell(*id) {
                    let w = (c.water + tide_m).max(0.0);
                    if w != c.water {
                        c.water = w;
                        self.set_cell(*id, c);
                        if w > 0.0 { self.active_water.insert(id.0); }
                    }
                }
            }
            self.record_transaction("tide_scrub", &before, Vec::new(), Vec::new(), Vec::new());
        }
        let mut remaining = years * 365.25 * 86_400.0;
        let mut steps = 0u64;
        while remaining > 0.0 {
            let dt = remaining.min(604_800.0); // weekly steps
            self.tick_all(dt);
            remaining -= dt;
            steps += 1;
        }
        Ok(format!("ok: weather scrubbed {:.3} years, tide {:+.2} m ({} weekly steps)", years, tide_m, steps))
    }

    pub fn raise_cell(&mut self, id: EntityId, amount: f64) -> Result<f64, String> {
        let before = self.snapshot_cells(&[id]);
        let mut c = self.cell(id).ok_or("raise: unknown cell")?;
        c.ground_h = (c.ground_h + amount).clamp(MIN_GROUND_H, 50.0);
        self.set_cell(id, c);
        self.record_transaction("raise", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(c.ground_h)
    }

    pub fn flatten_area(&mut self, cx: i32, cz: i32, r: i32, target_h: f64) -> Result<usize, String> {
        let ids = self.cells_in_area(cx, cz, r);
        let before = self.snapshot_cells(&ids);
        let target = target_h.clamp(MIN_GROUND_H, 50.0);
        let mut changed = 0;
        for id in &ids {
            let mut c = self.cell(*id).unwrap();
            if c.ground_h != target { c.ground_h = target; self.set_cell(*id, c); changed += 1; }
        }
        self.record_transaction("flatten", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(changed)
    }

    pub fn smooth_area(&mut self, cx: i32, cz: i32, r: i32) -> Result<usize, String> {
        let ids = self.cells_in_area(cx, cz, r);
        let before = self.snapshot_cells(&ids);
        let snap: BTreeMap<u64, TerrainCell> = before.iter().map(|(id, c)| (id.0, *c)).collect();
        let mut changed = 0;
        for id in &ids {
            let c = snap[&id.0];
            let mut sum = c.ground_h;
            let mut n = 1.0f64;
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                if let Some(&nid) = self.cell_pos.get(&(c.gx + dx, c.gz + dz)) {
                    if let Some(nc) = snap.get(&nid.0) { sum += nc.ground_h; n += 1.0; }
                }
            }
            let avg = sum / n;
            if avg != c.ground_h {
                let mut c2 = c;
                c2.ground_h = avg;
                self.set_cell(*id, c2);
                changed += 1;
            }
        }
        self.record_transaction("smooth", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(changed)
    }

    pub fn paint_material(&mut self, id: EntityId, material: u8) -> Result<(), String> {
        if material as usize >= self.materials.len() { return Err(format!("paint: bad material id {}", material)); }
        let before = self.snapshot_cells(&[id]);
        let mut c = self.cell(id).ok_or("paint: unknown cell")?;
        c.material = material;
        self.set_cell(id, c);
        self.record_transaction("paint", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(())
    }

    pub fn paint_area(&mut self, cx: i32, cz: i32, r: i32, material: u8) -> Result<usize, String> {
        if material as usize >= self.materials.len() { return Err(format!("paint: bad material id {}", material)); }
        let ids = self.cells_in_area(cx, cz, r);
        let before = self.snapshot_cells(&ids);
        let mut changed = 0;
        for id in &ids {
            let mut c = self.cell(*id).unwrap();
            if c.material != material { c.material = material; self.set_cell(*id, c); changed += 1; }
        }
        self.record_transaction("paint_area", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(changed)
    }

    pub fn set_cell_water(&mut self, id: EntityId, depth: f64) -> Result<(), String> {
        if depth < 0.0 { return Err("set_cell_water: depth must be >= 0".into()); }
        let before = self.snapshot_cells(&[id]);
        let mut c = self.cell(id).ok_or("set_cell_water: unknown cell")?;
        c.water = depth;
        self.set_cell(id, c);
        if depth > 0.0 { self.active_water.insert(id.0); } else { self.active_water.remove(&id.0); }
        self.record_transaction("set_water", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(())
    }

    fn half_extents(p: &Parcel) -> [f64; 3] {
        if p.radius > 0.0 { [p.radius; 3] } else { [p.size[0] * 0.5, p.size[1] * 0.5, p.size[2] * 0.5] }
    }

    /// Placement validity: finite position, positive mass, a ground cell
    /// underneath, not buried below its surface, no parcel overlap.
    pub fn can_place_parcel(&self, pos: [f64; 3], parcel: &Parcel) -> Result<(), String> {
        self.can_place_parcel_excluding(pos, parcel, None)
    }

    fn can_place_parcel_excluding(&self, pos: [f64; 3], parcel: &Parcel, exclude: Option<EntityId>) -> Result<(), String> {
        if !pos.iter().all(|v| v.is_finite()) { return Err("place: position not finite".into()); }
        if parcel.mass <= 0.0 { return Err("place: mass must be > 0".into()); }
        let (gx, gz) = self.pos_to_cell(pos[0], pos[2]);
        let Some(&cid) = self.cell_pos.get(&(gx, gz)) else {
            return Err(format!("place: no ground cell at ({},{})", gx, gz));
        };
        let _cell = self.cell(cid).ok_or("place: cell missing")?;
        let ground_h = self.ground_height_at(pos[0], pos[2]);
        let he = Self::half_extents(parcel);
        if pos[1] - he[1] < ground_h - 1.0 {
            return Err("place: parcel buried below ground surface".into());
        }
        for (pid, opos, op) in self.parcels() {
            if Some(pid) == exclude { continue; }
            let oh = Self::half_extents(&op);
            if (pos[0] - opos[0]).abs() < he[0] + oh[0]
                && (pos[1] - opos[1]).abs() < he[1] + oh[1]
                && (pos[2] - opos[2]).abs() < he[2] + oh[2] {
                return Err("place: overlaps an existing parcel".into());
            }
        }
        Ok(())
    }

    pub fn place_parcel(&mut self, pos: [f64; 3], rot: Quat, parcel: Parcel) -> Result<EntityId, String> {
        self.can_place_parcel_excluding(pos, &parcel, None)?;
        let id = self.spawn_parcel_pose(pos, rot, parcel);
        self.record_transaction("place", &[], vec![(id, pos, rot, parcel)], Vec::new(), Vec::new());
        Ok(id)
    }

    pub fn move_parcel(&mut self, id: EntityId, new_pos: [f64; 3]) -> Result<(), String> {
        let parcel = self.parcel(id).ok_or("move: not a parcel")?;
        let before = self.position(id).ok_or("move: parcel has no position")?;
        self.can_place_parcel_excluding(new_pos, &parcel, Some(id))?;
        self.set_position(id, new_pos);
        self.record_transaction("move", &[], Vec::new(), vec![(id, before, new_pos)], Vec::new());
        Ok(())
    }

    pub fn delete_parcel(&mut self, id: EntityId) -> Result<(), String> {
        let parcel = self.parcel(id).ok_or("delete: not a parcel")?;
        let pos = self.position(id).ok_or("delete: parcel has no position")?;
        let rot = self.rotation(id).unwrap_or(QUAT_IDENTITY);
        self.despawn(id);
        self.record_transaction("delete", &[], Vec::new(), Vec::new(), vec![(id, pos, rot, parcel)]);
        Ok(())
    }

    pub fn dig(&mut self, id: EntityId, depth: f64) -> Result<f64, String> {
        let affected = self.affected_by_dig(id);
        let before = self.snapshot_cells(&affected);
        let removed = self.dig_inner(id, depth)?;
        if removed > 0.0 { self.record_transaction("dig", &before, Vec::new(), Vec::new(), Vec::new()); }
        Ok(removed)
    }

    pub fn scoop_terrain(&mut self, actor: EntityId, gx: i32, gz: i32, amount: f64) -> Result<(String, f64), String> {
        if self.agent(actor).is_none() { return Err("scoop_terrain: actor is not an agent".into()); }
        if amount <= 0.0 { return Err("scoop_terrain: amount must be > 0".into()); }
        let cid = *self.cell_pos.get(&(gx, gz)).ok_or("scoop_terrain: unknown cell")?;
        let mat_name = terrain_mat_token(self.cell(cid).ok_or("scoop_terrain: missing cell")?.material).to_string();
        let removed = self.dig(cid, amount)?;
        if removed > 0.0 {
            let inv = self.agent_inventory.entry(actor.0).or_default();
            *inv.entry(mat_name.clone()).or_insert(0.0) += removed;
            let tick = self.clock.tick;
            let _ = self.events.push(
                tick,
                vec![actor.0, cid.0],
                "terrain_scooped",
                &format!("scooped {:.3} {} at ({},{})", removed, mat_name, gx, gz),
                None,
            );
        }
        Ok((mat_name, removed))
    }

    pub fn place_terrain(&mut self, actor: EntityId, gx: i32, gz: i32, mat_tok: &str, amount: f64) -> Result<f64, String> {
        if self.agent(actor).is_none() { return Err("place_terrain: actor is not an agent".into()); }
        if amount <= 0.0 { return Err("place_terrain: amount must be > 0".into()); }
        let tok = mat_tok.trim().to_lowercase();
        let mat_id = match tok.as_str() {
            "dirt" => MAT_DIRT, "clay" => MAT_CLAY, "sand" => MAT_SAND,
            "stone" | "rock" => MAT_STONE, "path" | "cobble" | "cobblestone" => MAT_PATH,
            "mud" => MAT_MUD, "grass" => MAT_GRASS, "gravel" => MAT_GRAVEL, "farmland" => MAT_FARMLAND,
            _ => self.materials.iter().find(|m| m.name.to_lowercase() == tok).map(|m| m.id)
                .ok_or_else(|| format!("place_terrain: bad material {}", mat_tok))?,
        };
        let key = terrain_mat_token(mat_id).to_string();
        let have = self.agent_inventory.get(&actor.0).and_then(|m| m.get(&key)).copied().unwrap_or(0.0);
        if have < amount - 1e-9 {
            return Err(format!("place_terrain: needs {:.3} {}, has {:.3}", amount, key, have));
        }
        let cid = *self.cell_pos.get(&(gx, gz)).ok_or("place_terrain: unknown cell")?;
        if let Some(inv) = self.agent_inventory.get_mut(&actor.0) {
            if let Some(v) = inv.get_mut(&key) {
                *v = (*v - amount).max(0.0);
                if *v <= 1e-9 { inv.remove(&key); }
            }
        }
        let _ = self.raise_cell(cid, amount)?;
        self.paint_material(cid, mat_id)?;
        let tick = self.clock.tick;
        let _ = self.events.push(
            tick,
            vec![actor.0, cid.0],
            "terrain_placed",
            &format!("placed {:.3} {} at ({},{})", amount, key, gx, gz),
            None,
        );
        Ok(amount)
    }

    pub fn agent_inventory_summary(&self, actor: EntityId) -> String {
        match self.agent_inventory.get(&actor.0) {
            Some(inv) if !inv.is_empty() => {
                let parts: Vec<String> = inv.iter().map(|(k, v)| format!("{}:{:.3}", k, v)).collect();
                parts.join(", ")
            }
            _ => "empty".into(),
        }
    }

    pub fn shape_brick(&mut self, actor: EntityId, gx: i32, gz: i32) -> Result<f64, String> {
        if self.agent(actor).is_none() { return Err("shape_brick: actor is not an agent".into()); }
        let mut used_inv = false;
        if let Some(inv) = self.agent_inventory.get_mut(&actor.0) {
            for k in ["mud", "clay"] {
                if let Some(v) = inv.get_mut(k) {
                    if *v >= 0.25 - 1e-9 {
                        *v = (*v - 0.25).max(0.0);
                        if *v <= 1e-9 { inv.remove(k); }
                        used_inv = true;
                        break;
                    }
                }
            }
        }
        if !used_inv {
            let cid = *self.cell_pos.get(&(gx, gz)).ok_or("shape_brick: unknown cell")?;
            let mat = self.cell(cid).ok_or("shape_brick: missing cell")?.material;
            if !matches!(mat, MAT_MUD | MAT_CLAY | MAT_DIRT) {
                return Err(format!("shape_brick: cell material {} cannot form mud bricks (need mud/clay/dirt)", terrain_mat_token(mat)));
            }
            let dug = self.dig(cid, 0.25)?;
            if dug < 0.05 { return Err("shape_brick: bedrock reached".into()); }
        }
        let inv = self.agent_inventory.entry(actor.0).or_default();
        let entry = inv.entry("mud_brick".into()).or_insert(0.0);
        *entry += 1.0;
        let total = *entry;
        let tick = self.clock.tick;
        let _ = self.events.push(
            tick,
            vec![actor.0],
            "shaped_brick",
            &format!("shaped a mud brick at ({},{}) (total {:.0})", gx, gz, total),
            None,
        );
        Ok(total)
    }

    pub fn build_from_bricks(&mut self, actor: EntityId, gx: i32, gz: i32, kind: &str) -> Result<EntityId, String> {
        if self.agent(actor).is_none() { return Err("build_from_bricks: actor is not an agent".into()); }
        let k = kind.trim().to_lowercase();
        let (cost, size, mass, model): (f64, [f64; 3], f64, &str) = match k.as_str() {
            "wall" => (2.0, [2.4, 1.6, 0.45], 600.0, ""),
            "bunker" => (5.0, [3.2, 1.6, 2.8], 2400.0, ""),
            "hut" | "house" => (6.0, [6.0, 5.0, 5.5], 12000.0, "hut.glb"),
            other => return Err(format!("build_from_bricks: unknown structure '{}' (wall|hut|bunker)", other)),
        };
        let have = self.agent_inventory.get(&actor.0).and_then(|m| m.get("mud_brick")).copied().unwrap_or(0.0);
        if have < cost - 1e-9 {
            return Err(format!("build_from_bricks: {} needs {:.0} mud_brick, has {:.0}", k, cost, have));
        }
        let cid = *self.cell_pos.get(&(gx, gz)).ok_or("build_from_bricks: unknown cell")?;
        if let Some(inv) = self.agent_inventory.get_mut(&actor.0) {
            if let Some(v) = inv.get_mut("mud_brick") {
                *v = (*v - cost).max(0.0);
                if *v <= 1e-9 { inv.remove("mud_brick"); }
            }
        }
        if k == "bunker" {
            let _ = self.dig(cid, 0.4);
        }
        let (wx, wz) = self.cell_center(gx, gz);
        let gy = self.ground_height_at(wx, wz);
        let mut p = Parcel::box_(size, mass, 0.9);
        p.fixed = true;
        let id = self.spawn_parcel_pose([wx, gy + size[1] * 0.5, wz], QUAT_IDENTITY, p);
        if !model.is_empty() {
            self.set_parcel_model(id, model);
        }
        self.name_overrides.insert(id.0, format!("brick_{}", k));
        let tick = self.clock.tick;
        let _ = self.events.push(
            tick,
            vec![actor.0, id.0],
            "built_from_bricks",
            &format!("built {} from {:.0} mud bricks at ({},{})", k, cost, gx, gz),
            None,
        );
        Ok(id)
    }

    pub fn improvise_action(&mut self, actor: EntityId, item_name: &str, action: &str) -> Result<String, String> {
        let mut a = self.agent(actor).ok_or("improvise_action: actor is not an agent")?;
        let aff = compute_affordances(item_name);
        let act = action.trim().to_lowercase();
        let tick = self.clock.tick;
        let msg = match act.as_str() {
            "throw" | "use_as_ball" => {
                if !aff.throwable {
                    return Err(format!("improvise_action: {} ({:.1} kg) is too heavy to throw", item_name, aff.mass_kg));
                }
                let speed = (18.0 / aff.mass_kg.max(0.2).sqrt()).clamp(3.0, 26.0);
                a.curiosity = (a.curiosity - 8.0).max(0.0);
                a.social_need = (a.social_need - 6.0).max(0.0);
                format!("threw {} as a projectile/ball ({:.1} m/s)", item_name, speed)
            }
            "swing" => {
                if !aff.can_swing {
                    return Err(format!("improvise_action: {} cannot be swung safely", item_name));
                }
                a.curiosity = (a.curiosity - 6.0).max(0.0);
                format!("swung {} like an improvised tool/weapon (rigidity {:.2})", item_name, aff.rigidity)
            }
            "play_mud" => {
                if !aff.playable {
                    return Err(format!("improvise_action: {} is not playable", item_name));
                }
                a.social_need = (a.social_need - 10.0).max(0.0);
                a.fear = (a.fear - 6.0).max(0.0);
                format!("played with {} (stress reduced)", item_name)
            }
            "dig_hole" => {
                if !aff.can_dig {
                    return Err(format!("improvise_action: {} cannot dig soil", item_name));
                }
                let pos = self.position(actor).unwrap_or([0.0, 0.0, 0.0]);
                let (gx, gz) = self.pos_to_cell(pos[0], pos[2]);
                if let Some(&cid) = self.cell_pos.get(&(gx, gz)) {
                    let dug = self.dig(cid, 0.2)?;
                    format!("dug a {:.2} m hole at ({},{}) using {}", dug, gx, gz, item_name)
                } else {
                    format!("tried digging with {} (no cell underfoot)", item_name)
                }
            }
            "eat" => {
                if !aff.edible {
                    return Err(format!("improvise_action: {} is not edible", item_name));
                }
                a.hunger = (a.hunger - 14.0).max(0.0);
                a.health = (a.health + 2.0).min(100.0);
                format!("ate {}", item_name)
            }
            other => return Err(format!("improvise_action: unknown action '{}' (throw|use_as_ball|swing|play_mud|dig_hole|eat)", other)),
        };
        self.set_agent(actor, a);
        let _ = self.events.push(tick, vec![actor.0], "improvised_action", &msg, None);
        Ok(format!("ok: {}", msg))
    }

    pub fn ensure_person(&mut self, aid: EntityId) {
        if self.persons.contains_key(&aid.0) {
            return;
        }
        let Some(a) = self.agent(aid) else { return; };
        let (o, c, e, ag, n) = agent_personality_traits(self.seed, aid.0);
        let mut r = Rng::new(self.seed ^ aid.0.wrapping_mul(0xD1B5_4A32_D192_ED03));
        // Morality starts as weak innate priors (0.40..0.60), shaped afterward by world consequences & observation.
        let mut morals = BTreeMap::new();
        for k in ["care", "fairness", "loyalty", "authority", "purity", "liberty"] {
            morals.insert(k.to_string(), (0.40 + r.next_f64() * 0.20) as f32);
        }
        let mut init_memories = Vec::new();
        if let Some(bg) = self.agent_backstory.get(&aid.0) {
            if !bg.trim().is_empty() {
                init_memories.push(Memory {
                    tier: "formative".into(),
                    text: format!("backstory: {}", bg.trim()),
                    strength: 1.0,
                    valence: 0.0,
                    activation: 1.0,
                    recent_uses: 1.0,
                });
            }
        }
        let pos = self.position(aid).unwrap_or([0.0, 0.0, 0.0]);
        let stage = if a.age < 250.0 {
            "infant"
        } else if a.age < ADULT_AGE {
            "child"
        } else if a.age > 8500.0 {
            "elder"
        } else {
            "adult"
        };
        let mut needs = BTreeMap::new();
        needs.insert("hunger".into(), a.hunger as f32);
        needs.insert("thirst".into(), a.thirst as f32);
        needs.insert("sleep".into(), a.sleep_pressure as f32);
        needs.insert("social".into(), a.social_need as f32);
        needs.insert("curiosity".into(), a.curiosity as f32);
        let person = Person {
            id: aid.0,
            age: a.age,
            life_stage: stage.to_string(),
            sex: if aid.0 % 2 == 0 { "F".into() } else { "M".into() },
            alive: a.health > 0.0,
            x: pos[0] as f32,
            y: pos[1] as f32,
            z: pos[2] as f32,
            body: Body {
                health: a.health as f32,
                hunger: a.hunger as f32,
                thirst: a.thirst as f32,
                sleep_pressure: a.sleep_pressure as f32,
                illness: a.ill as f32,
                intoxication: a.intoxication as f32,
                pregnant: a.pregnant,
                pregnancy_day: a.pregnancy_day,
                ..Body::default()
            },
            personality: Personality {
                big5: [o as f32, c as f32, e as f32, ag as f32, n as f32],
                narcissism: (r.next_f64() * 0.45) as f32,
                psychopathy: (r.next_f64() * 0.35) as f32,
                machiavellianism: (r.next_f64() * 0.45) as f32,
                honesty_humility: (0.3 + r.next_f64() * 0.7) as f32,
                empathy_affective: (0.25 + ag * 0.75) as f32,
                self_control: (0.2 + c * 0.8) as f32,
                morals,
            },
            needs,
            drives: BTreeMap::new(),
            emotions: a.emotions.clone(),
            memories: init_memories,
            relationships: BTreeMap::new(),
            mental_models: BTreeMap::new(),
            goals: vec![Goal {
                text: "Maintain household wellbeing".into(),
                progress: 0.25,
                subgoals: vec![SubGoal { text: "Keep food & water stocked".into(), met: a.food >= 2.0 }],
            }],
            percepts: Vec::new(),
            inventory: self.agent_inventory.get(&aid.0).map(|m| m.iter().map(|(k, v)| (k.clone(), *v as f32)).collect()).unwrap_or_default(),
            activity: None,
            chronotype: (r.next_f64() * 2.0 - 1.0) as f32,
            last_act: "idle".into(),
            cause_of_death: String::new(),
            wealth: a.coins as f32,
            reputation: 0.5,
            willpower: a.willpower_budget as f32,
            job: job_name(a.job).into(),
            children: Vec::new(),
            spouse: None,
            orientation: "unknown".into(),
            implicit_values: BTreeMap::new(),
            discovered_affordances: BTreeMap::new(),
            explicit_rules: a.explicit_rules.clone(),
            state: BTreeMap::new(),
            hardships: BTreeMap::new(),
            ambitions: BTreeMap::new(),
            skills: BTreeMap::new(),
            charm: (0.2 + e * 0.7) as f32,
        };
        self.persons.insert(aid.0, person);
    }

    pub fn tick_person_mind(&mut self, aid: EntityId, a: &Agent, dt: f64) {
        self.ensure_person(aid);
        let pos = self.position(aid).unwrap_or([0.0, 0.0, 0.0]);
        let tick_now = self.clock.tick;
        let tpd = self.calendar.ticks_per_day.max(1);
        let hour = ((tick_now % tpd) as f64 / tpd as f64) * 24.0;
        let recent_ev: Option<(String, String, f32)> = self.events.events.values().rev().take(24)
            .find(|ev| ev.tick == tick_now && ev.actors.contains(&aid.0))
            .map(|ev| {
                let val = match ev.kind.as_str() {
                    "ate" | "drank" | "food_shared" | "crafted" | "learn" | "lesson" | "promise_kept" | "fished" | "cooked" | "medicine_administered" => 0.55f32,
                    "improvised_action" | "trade" | "show_compassion" | "built_from_bricks" => 0.45f32,
                    "cut" | "fracture" | "sickened" | "promise_broken" | "pain_rest" | "arrest" | "argument" => -0.65f32,
                    "crime" => -0.40f32,
                    _ => 0.1f32,
                };
                (ev.kind.clone(), format!("[t{}] {}: {}", ev.tick, ev.kind, ev.text), val)
            });
        let rel_trust: Vec<(u64, f32)> = self.relations(aid)
            .map(|rel| rel.trust.iter().map(|(k, v)| (*k, *v)).collect())
            .unwrap_or_default();
        let inv_snap: BTreeMap<String, f32> = self.agent_inventory.get(&aid.0)
            .map(|m| m.iter().map(|(k, v)| (k.clone(), *v as f32)).collect())
            .unwrap_or_default();

        let Some(p) = self.persons.get_mut(&aid.0) else { return; };
        p.age = a.age;
        p.alive = a.health > 0.0;
        p.x = pos[0] as f32;
        p.y = pos[1] as f32;
        p.z = pos[2] as f32;
        p.wealth = a.coins as f32;
        p.willpower = a.willpower_budget as f32;
        p.job = job_name(a.job).into();
        p.emotions = a.emotions.clone();
        p.inventory = inv_snap;
        p.needs.insert("hunger".into(), a.hunger as f32);
        p.needs.insert("thirst".into(), a.thirst as f32);
        p.needs.insert("sleep".into(), a.sleep_pressure as f32);
        p.needs.insert("social".into(), a.social_need as f32);
        p.needs.insert("curiosity".into(), a.curiosity as f32);
        p.body.health = a.health as f32;
        p.body.hunger = a.hunger as f32;
        p.body.thirst = a.thirst as f32;
        p.body.sleep_pressure = a.sleep_pressure as f32;
        p.body.illness = a.ill as f32;

        // 1:1 human daily time-ratio schedule (sleep 33%, work 29%, eat 8%, social 12%, explore 10%, leisure 8%)
        let act_label = if a.health < 25.0 || a.ill > 0.45 {
            "recover_rest"
        } else if a.hunger > 60.0 || a.thirst > 65.0 {
            "eat_drink"
        } else if hour >= 22.0 || hour < 6.0 || a.sleep_pressure > 72.0 {
            "sleep"
        } else if (6.0..8.0).contains(&hour) {
            "eat_drink"
        } else if (8.0..15.0).contains(&hour) {
            "work"
        } else if (15.0..17.9).contains(&hour) {
            "socialize"
        } else if (17.9..20.3).contains(&hour) {
            "explore"
        } else {
            "leisure"
        };
        p.last_act = act_label.to_string();
        if p.activity.as_ref().map(|x| x.act.as_str()) != Some(act_label) {
            p.activity = Some(Activity {
                act: act_label.to_string(),
                started: tick_now,
                until: tick_now + 30,
                target: None,
            });
        }

        // Decay old episodic memories & append new witnessed/personal event (capped at 32)
        let decay = (0.004 * dt).clamp(0.0, 0.25) as f32;
        for m in p.memories.iter_mut() {
            m.strength = (m.strength - decay).max(0.0);
            m.activation = (m.activation * (1.0 - decay)).max(0.0);
        }
        p.memories.retain(|m| m.strength > 0.05);
        if let Some((ev_kind, txt, val)) = recent_ev {
            if p.memories.last().map(|m| m.text.as_str()) != Some(txt.as_str()) {
                p.memories.push(Memory {
                    tier: "episodic".into(),
                    text: txt,
                    strength: 1.0,
                    valence: val,
                    activation: 1.0,
                    recent_uses: 1.0,
                });
                if p.memories.len() > 32 {
                    p.memories.remove(0);
                }
            }
            // Close learning feedback loop: implicit_values, skills, discovered_affordances, and emergent morality
            let iv = p.implicit_values.entry(ev_kind.clone()).or_insert(0.0);
            *iv = (*iv * 0.85 + val * 0.15).clamp(-1.0, 1.0);
            if matches!(ev_kind.as_str(), "crafted" | "fished" | "cooked" | "medicine_administered" | "improvised_action" | "built_from_bricks" | "learn" | "lesson" | "shaped_brick") {
                let sk = p.skills.entry(ev_kind.clone()).or_insert(0.0);
                *sk = (*sk + 0.04).clamp(0.0, 1.0);
            }
            if matches!(ev_kind.as_str(), "improvised_action" | "crafted" | "shaped_brick" | "built_from_bricks") {
                let aff_list = p.discovered_affordances.entry(ev_kind.clone()).or_default();
                if let Some((_, score)) = aff_list.iter_mut().find(|(k, _)| k == "self") {
                    *score = (*score + 0.15).clamp(0.0, 1.0);
                } else {
                    aff_list.push(("self".into(), 0.35));
                }
            }
            match ev_kind.as_str() {
                "food_shared" | "show_compassion" | "medicine_administered" => {
                    let c = p.personality.morals.entry("care".into()).or_insert(0.5);
                    *c = (*c + 0.025).clamp(0.0, 1.0);
                }
                "arrest" => {
                    let a_m = p.personality.morals.entry("authority".into()).or_insert(0.5);
                    *a_m = (*a_m + 0.03).clamp(0.0, 1.0);
                    let f_m = p.personality.morals.entry("fairness".into()).or_insert(0.5);
                    *f_m = (*f_m + 0.02).clamp(0.0, 1.0);
                }
                "crime" => {
                    let f_m = p.personality.morals.entry("fairness".into()).or_insert(0.5);
                    *f_m = (*f_m - 0.03).clamp(0.0, 1.0);
                }
                "argument" => {
                    let c = p.personality.morals.entry("care".into()).or_insert(0.5);
                    *c = (*c - 0.015).clamp(0.0, 1.0);
                }
                _ => {}
            }
        }

        // Update Theory-of-Mind mental models & relationships from live trust
        for (other, t) in rel_trust {
            let pr = p.relationships.entry(other).or_default();
            pr.trust = t;
            pr.affinity = (pr.affinity * 0.9 + t * 0.1).clamp(-1.0, 1.0);
            let mm = p.mental_models.entry(other).or_insert_with(|| MentalModel {
                beliefs_about: BTreeMap::new(),
                desires_about: BTreeMap::new(),
                emotions_about: BTreeMap::new(),
            });
            mm.beliefs_about.insert("trustworthy".into(), ((t + 1.0) * 0.5).clamp(0.0, 1.0));
            mm.beliefs_about.insert("threat".into(), (-t).clamp(0.0, 1.0));
        }

        // Refresh top goal progress
        if let Some(g) = p.goals.first_mut() {
            g.progress = ((a.health / 100.0) * 0.5 + (1.0 - a.hunger / 100.0) * 0.3 + (1.0 - a.thirst / 100.0) * 0.2)
                .clamp(0.0, 1.0) as f32;
            if let Some(sg) = g.subgoals.first_mut() {
                sg.met = a.food >= 2.0 && a.thirst < 50.0;
            }
        }
    }

    pub fn rank(&self, id: EntityId) -> Option<Rank> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Rank>(|r| *r)
    }

    pub fn set_rank(&mut self, id: EntityId, rank: Rank) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(rank); }
    }

    pub fn person_summary_json(&mut self, aid: EntityId) -> Result<String, String> {
        if self.agent(aid).is_none() {
            return Err("person: unknown agent id".into());
        }
        self.ensure_person(aid);
        let p = self.persons.get(&aid.0).ok_or("person: missing state")?;
        let top_mem: Vec<&str> = p.memories.iter().rev().take(5).map(|m| m.text.as_str()).collect();
        let top_emo: Vec<serde_json::Value> = p.emotions.iter().take(5).map(|e| {
            serde_json::json!({ "kind": e.kind, "intensity": e.intensity, "valence": e.valence })
        }).collect();
        let goals: Vec<serde_json::Value> = p.goals.iter().map(|g| {
            serde_json::json!({ "text": g.text, "progress": g.progress })
        }).collect();
        let rank_val = self.rank(aid).map(|r| r.rank).unwrap_or(0);
        let faction_val = self.agent_faction.get(&aid.0).cloned().unwrap_or_default();
        let team_val = self.agent_team.get(&aid.0).cloned().unwrap_or_default();
        let class_val = self.agent_class.get(&aid.0).cloned().unwrap_or_else(|| "working".into());
        let species_val = self.agent_species.get(&aid.0).cloned().unwrap_or_else(|| "human".into());
        let lod_val = self.agent_lod.get(&aid.0).copied().unwrap_or_else(|| {
            self.agent_traits.get(&(aid.0, "detail".to_string())).copied().unwrap_or(2.0).round().clamp(0.0, 2.0) as u8
        });
        let mode_val = self.agent_mode.get(&aid.0).cloned().unwrap_or_else(|| "free".into());
        let backstory_val = self.agent_backstory.get(&aid.0).cloned().unwrap_or_default();
        Ok(serde_json::json!({
            "id": p.id,
            "age": p.age,
            "life_stage": p.life_stage,
            "job": p.job,
            "species_profile": species_val,
            "lod": lod_val,
            "mode": mode_val,
            "backstory": backstory_val,
            "faction": faction_val,
            "team": team_val,
            "social_class": class_val,
            "rank": rank_val,
            "activity": p.last_act,
            "skills": p.skills,
            "morals": p.personality.morals,
            "implicit_values_count": p.implicit_values.len(),
            "health": p.body.health,
            "hunger": p.body.hunger,
            "thirst": p.body.thirst,
            "sleep": p.body.sleep_pressure,
            "wealth": p.wealth,
            "big5": {
                "openness": p.personality.big5[0],
                "conscientiousness": p.personality.big5[1],
                "extraversion": p.personality.big5[2],
                "agreeableness": p.personality.big5[3],
                "neuroticism": p.personality.big5[4],
            },
            "emotions": top_emo,
            "memories": top_mem,
            "goals": goals,
            "mental_models_count": p.mental_models.len(),
            "inventory": p.inventory,
        }).to_string())
    }

    fn dig_inner(&mut self, id: EntityId, depth: f64) -> Result<f64, String> {
        if depth <= 0.0 { return Err("dig depth must be > 0".into()); }
        let mut c = self.cell(id).ok_or("dig: unknown cell")?;
        let removed = depth.min((c.ground_h - MIN_GROUND_H).max(0.0));
        if removed <= 0.0 {
            // At bedrock: silent no-op. (Autonomous agents retry dig
            // actions every tick; event spam here flooded the causal log.)
            return Ok(0.0);
        }
        c.ground_h -= removed;
        let tick = self.clock.tick;
        let mut disturbed: Vec<(EntityId, TerrainCell)> = Vec::new();
        if let Ok(eid) = self.events.push(tick, vec![id.0], "dig", &format!("dug {:.3} m at ({},{})", removed, c.gx, c.gz), None) {
            c.last_event = eid;
            // Digging removes support from neighbours too: stamp them so a
            // later slope failure uphill points back at this dig as cause.
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                if let Some(&nid) = self.cell_pos.get(&(c.gx + dx, c.gz + dz)) {
                    if let Some(mut nc) = self.cell(nid) {
                        nc.last_event = eid;
                        disturbed.push((nid, nc));
                    }
                }
            }
        }
        self.set_cell(id, c);
        for (nid, nc) in disturbed { self.set_cell(nid, nc); }
        Ok(removed)
    }
    /// Dig and turn the removed material into loose parcels (spoil heap
    /// on the dug cell) using the given parcel template. Parcel count is
    /// the removed volume divided by parcel volume (capped at 64).
    pub fn dig_and_spoil(&mut self, id: EntityId, depth: f64, template: Parcel) -> Result<Vec<EntityId>, String> {
        let cell = self.cell(id).ok_or("dig_and_spoil: unknown cell")?;
        let vol_per = if template.radius > 0.0 {
            4.0 / 3.0 * std::f64::consts::PI * template.radius.powi(3)
        } else {
            template.size[0] * template.size[1] * template.size[2]
        };
        if vol_per <= 0.0 { return Err("dig_and_spoil: parcel template has no volume".into()); }
        let affected = self.affected_by_dig(id);
        let before = self.snapshot_cells(&affected);
        let removed = self.dig_inner(id, depth)?;
        let after = self.cell(id).ok_or("dig_and_spoil: cell vanished")?;
        let count = ((removed / vol_per).floor() as usize).min(64);
        let mut rng = self.rng.fork(&format!("spoil:{}:{}", cell.gx, cell.gz));
        let sx = if template.radius > 0.0 { template.radius * 2.0 } else { template.size[0] };
        let sz = if template.radius > 0.0 { template.radius * 2.0 } else { template.size[2] };
        let sy = if template.radius > 0.0 { template.radius * 2.0 } else { template.size[1] };
        let mut out = Vec::new();
        for i in 0..count {
            let layer = (i / 9) as f64;
            let dx = ((i % 3) as f64 - 1.0) * (sx + 0.02);
            let dz = (((i / 3) % 3) as f64 - 1.0) * (sz + 0.02);
            let jx = (rng.next_f64() - 0.5) * sx * 0.2;
            let jz = (rng.next_f64() - 0.5) * sz * 0.2;
            let pos = [
                cell.gx as f64 + dx + jx,
                after.ground_h + template.half_height() + layer * (sy + 0.02) + 0.02,
                cell.gz as f64 + dz + jz,
            ];
            out.push(self.spawn_parcel(pos, template));
        }
        let spawned: Vec<(EntityId, [f64; 3], Quat, Parcel)> = out.iter().filter_map(|pid| {
            Some((*pid, self.position(*pid)?, self.rotation(*pid).unwrap_or(QUAT_IDENTITY), self.parcel(*pid)?))
        }).collect();
        self.record_transaction("dig_and_spoil", &before, spawned, Vec::new(), Vec::new());
        Ok(out)
    }
    /// Pour water onto a cell (floods, rain, buckets). Recorded as an event.
    pub fn add_water(&mut self, id: EntityId, amount: f64) -> Result<(), String> {
        if amount < 0.0 { return Err("water amount must be >= 0".into()); }
        let before = self.snapshot_cells(&[id]);
        let mut c = self.cell(id).ok_or("add_water: unknown cell")?;
        c.water += amount;
        self.set_cell(id, c);
        if amount > 0.0 { self.active_water.insert(id.0); }
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![id.0], "pour", &format!("poured {:.3} water at ({},{})", amount, c.gx, c.gz), None);
        self.record_transaction("pour", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(())
    }
    /// Internal physics transfer (no editor transaction/event): moves
    /// water + dissolved pollution by concentration. Used by two-way
    /// parcel displacement in the Chrono bridge.
    pub fn transfer_water(&mut self, from: EntityId, to: EntityId, amount: f64) -> Result<(), String> {
        if !amount.is_finite() || amount < 0.0 { return Err("transfer_water: bad amount".into()); }
        let mut fc = self.cell(from).ok_or("transfer_water: unknown source cell")?;
        let mut tc = self.cell(to).ok_or("transfer_water: unknown target cell")?;
        let amt = amount.min(fc.water);
        if amt <= 0.0 { return Ok(()); }
        let conc = if fc.water > 0.0 { fc.pollution / fc.water } else { 0.0 };
        let pmt = amt * conc;
        fc.water -= amt;
        fc.pollution -= pmt;
        tc.water += amt;
        tc.pollution += pmt;
        self.set_cell(from, fc);
        self.set_cell(to, tc);
        if tc.water > 0.0 { self.active_water.insert(to.0); }
        if fc.water <= 0.0 { self.active_water.remove(&from.0); }
        if fc.pollution <= 1e-12 { self.active_pollution.remove(&from.0); }
        if tc.pollution > 0.0 { self.active_pollution.insert(to.0); }
        Ok(())
    }

    /// One water-flow pass: every cell shares water with lower neighbours
    /// (fixed neighbour order, sequential updates = deterministic).
    /// Total water is conserved. `dt` in [0,1] scales the flow per tick.
    pub fn flow_water(&mut self, dt: f64) -> Vec<((i32, i32), (i32, i32), f64)> {
        let frac = dt.clamp(0.0, 1.0);
        let mut flows: Vec<((i32, i32), (i32, i32), f64)> = Vec::new();
        if frac == 0.0 { return flows; }
        // Sparse pass: only cells with standing water (the active set) and
        // neighbours they touch are loaded and processed. Worklist pops in
        // entity-id order; a receiving cell joins this pass only if its id
        // is later, matching the old dense sequential scan exactly. Dry
        // maps pay ~nothing however large they grow.
        let mut state: BTreeMap<u64, TerrainCell> = BTreeMap::new();
        let mut work: std::collections::BTreeSet<u64> = self.active_water.clone();
        while let Some(&cid) = work.iter().next() {
            work.remove(&cid);
            let ccell = match state.get(&cid) {
                Some(c) => *c,
                None => match self.cell(EntityId(cid)) {
                    Some(c) => { state.insert(cid, c); c }
                    None => { self.active_water.remove(&cid); continue; }
                },
            };
            let (gx, gz) = (ccell.gx, ccell.gz);
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let Some(&nid) = self.cell_pos.get(&(gx + dx, gz + dz)) else { continue };
                let ncell = match state.get(&nid.0) {
                    Some(c) => *c,
                    None => match self.cell(nid) {
                        Some(c) => { state.insert(nid.0, c); c }
                        None => continue,
                    },
                };
                let cur = state[&cid];
                let (si, wi) = (cur.surface(), cur.water);
                if wi <= 0.0 { break; }
                let sj = ncell.surface();
                if si > sj {
                    let amt = ((si - sj) * 0.5).min(wi) * frac;
                    if amt > 0.0 {
                        let conc = cur.pollution / wi;
                        let pmt = amt * conc;
                        state.get_mut(&cid).unwrap().water -= amt;
                        state.get_mut(&nid.0).unwrap().water += amt;
                        if pmt > 0.0 {
                            state.get_mut(&cid).unwrap().pollution -= pmt;
                            state.get_mut(&nid.0).unwrap().pollution += pmt;
                            self.active_pollution.insert(nid.0);
                        }
                        flows.push(((gx, gz), (gx + dx, gz + dz), amt));
                        self.active_water.insert(nid.0);
                        if nid.0 > cid { work.insert(nid.0); }
                    }
                }
            }
            if state[&cid].water <= 0.0 { self.active_water.remove(&cid); }
        }
        for (raw, c) in state {
            self.set_cell(EntityId(raw), c);
        }
        flows
    }

    /// Steepest-descent sink (outlet) per cell: follow the lowest neighbour
    /// (strictly lower ground, fixed neighbour order) to a sink cell.
    /// D4 version of the standard D8 watershed flow-direction method.
    pub fn basin_sinks(&self) -> BTreeMap<(i32, i32), (i32, i32)> {
        let cells = self.cells();
        let mut by_pos: BTreeMap<(i32, i32), TerrainCell> = BTreeMap::new();
        for (_, c) in &cells { by_pos.insert((c.gx, c.gz), *c); }
        let mut memo: BTreeMap<(i32, i32), (i32, i32)> = BTreeMap::new();
        for c in &cells {
            let mut path: Vec<(i32, i32)> = Vec::new();
            let mut cur = (c.1.gx, c.1.gz);
            let sink = loop {
                if let Some(&sk) = memo.get(&cur) { break sk; }
                if path.contains(&cur) { break cur; }
                path.push(cur);
                let here = by_pos[&cur];
                let mut best: Option<(i32, i32)> = None;
                let mut best_h = here.ground_h;
                for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    if let Some(nc) = by_pos.get(&(cur.0 + dx, cur.1 + dz)) {
                        if nc.ground_h < best_h {
                            best_h = nc.ground_h;
                            best = Some((nc.gx, nc.gz));
                        }
                    }
                }
                match best {
                    Some(n) => cur = n,
                    None => break cur,
                }
            };
            for p in path { memo.insert(p, sink); }
        }
        memo
    }

    /// Per-basin totals: every cell grouped by its sink outlet.
    pub fn basin_totals(&self) -> Vec<BasinTotals> {
        let sinks = self.basin_sinks();
        let mut totals: BTreeMap<(i32, i32), BasinTotals> = BTreeMap::new();
        for (_, c) in self.cells() {
            let sink = sinks[&(c.gx, c.gz)];
            let t = totals.entry(sink).or_insert(BasinTotals {
                sink, cells: 0, water: 0.0, pollution: 0.0, detritus: 0.0, ground_volume: 0.0,
            });
            t.cells += 1;
            t.water += c.water;
            t.pollution += c.pollution;
            t.detritus += c.detritus;
            t.ground_volume += c.ground_h;
        }
        totals.into_values().collect()
    }

    /// Flow accumulation: how many upstream cells drain through each cell.
    pub fn flow_accumulation(&self) -> BTreeMap<(i32, i32), usize> {
        let sinks = self.basin_sinks();
        let mut by_pos: BTreeMap<(i32, i32), TerrainCell> = BTreeMap::new();
        for (_, c) in self.cells() { by_pos.insert((c.gx, c.gz), c); }
        let mut acc: BTreeMap<(i32, i32), usize> = BTreeMap::new();
        for start in sinks.keys() {
            let mut cur = *start;
            loop {
                *acc.entry(cur).or_insert(0) += 1;
                let here = by_pos[&cur];
                let mut best: Option<(i32, i32)> = None;
                let mut best_h = here.ground_h;
                for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    if let Some(nc) = by_pos.get(&(cur.0 + dx, cur.1 + dz)) {
                        if nc.ground_h < best_h {
                            best_h = nc.ground_h;
                            best = Some((nc.gx, nc.gz));
                        }
                    }
                }
                match best {
                    Some(n) if n != cur => cur = n,
                    _ => break,
                }
            }
        }
        acc
    }

    /// One terrain tick: water flows, flowing water erodes/deposits soil,
    /// then wet steep slopes can fail. Each stage conserves its totals
    /// (water; ground volume except where digging removed it).
    /// Dump pollutant onto a cell (waste, spill, runoff source). Recorded
    /// as a causal event and stamped as the cell's last disturbance.
    pub fn add_pollution(&mut self, id: EntityId, amount: f64) -> Result<(), String> {
        if amount < 0.0 { return Err("pollution amount must be >= 0".into()); }
        let before = self.snapshot_cells(&[id]);
        let mut c = self.cell(id).ok_or("add_pollution: unknown cell")?;
        c.pollution += amount;
        if amount > 0.0 { self.active_pollution.insert(id.0); }
        let tick = self.clock.tick;
        if let Ok(eid) = self.events.push(tick, vec![id.0], "pollution_dump",
            &format!("dumped {:.3} pollution at ({},{})", amount, c.gx, c.gz), None) {
            c.last_event = eid;
        }
        self.set_cell(id, c);
        self.record_transaction("pollution_dump", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(())
    }

    /// Pollutant breakdown: each terrain tick multiplies every cell's
    /// pollution by 0.99^dt (soil/water microbes and chemistry at work).
    fn decay_pollution(&mut self, dt: f64) {
        let factor = 0.99f64.powf(dt);
        if factor == 1.0 { return; }
        for raw in self.active_pollution.iter().copied().collect::<Vec<_>>() {
            let id = EntityId(raw);
            match self.cell(id) {
                Some(mut c) if c.pollution != 0.0 => {
                    c.pollution *= factor;
                    if c.pollution <= 1e-12 {
                        c.pollution = 0.0;
                        self.active_pollution.remove(&raw);
                    }
                    self.set_cell(id, c);
                }
                _ => { self.active_pollution.remove(&raw); }
            }
        }
    }


}

impl World {
    // ----- places: school / shrine / well -----
    pub fn school(&self, id: EntityId) -> Option<School> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&School>(|v| *v)
    }
    pub fn set_school(&mut self, id: EntityId, v: School) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(v); }
    }
    pub fn schools(&self) -> Vec<(EntityId, School)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(v) = self.school(id) { out.push((id, v)); }
        }
        out
    }
    pub fn shrine(&self, id: EntityId) -> Option<Shrine> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Shrine>(|v| *v)
    }
    pub fn set_shrine(&mut self, id: EntityId, v: Shrine) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(v); }
    }
    pub fn shrines(&self) -> Vec<(EntityId, Shrine)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(v) = self.shrine(id) { out.push((id, v)); }
        }
        out
    }
    pub fn well(&self, id: EntityId) -> Option<Well> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Well>(|v| *v)
    }
    pub fn set_well(&mut self, id: EntityId, v: Well) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(v); }
    }
    pub fn wells(&self) -> Vec<(EntityId, Well)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(v) = self.well(id) { out.push((id, v)); }
        }
        out
    }

    // ----- cell chemistry lite (pH, CO2, freeze/melt, condensation) -----
    /// Per-cell chemistry at terrain cadence: pollution + dissolved CO2
    /// acidify, mineral buffering (stone/clay strong) pulls pH back;
    /// sub-zero cells freeze standing water (latent heat warms them
    /// toward 0), warm cells melt ice; vapour from hot neighbours
    /// condenses on cold dry cells. Numbers are documented toy
    /// calibrations of the same processes waken-chem runs exactly for
    /// sampled regions (Reaktoro generic inputs).
    pub fn tick_cell_chemistry(&mut self, dt: f64) {
        let cells = self.cells();
        let need_condense = cells.iter().any(|(_, c)| c.temp_c < 8.0 && c.water < 0.3)
            && cells.iter().any(|(_, c)| c.heat > 2.0);
        let mut by_pos: BTreeMap<(i32, i32), TerrainCell> = BTreeMap::new();
        if need_condense {
            for (_, c) in &cells { by_pos.insert((c.gx, c.gz), *c); }
        }
        let tick = self.clock.tick;
        for (id, mut c) in cells {
            let orig = c;
            let dt = dt * c.time_scale;
            // pH: acid load from pollution and CO2, mineral buffering.
            c.co2 += c.detritus.min(1.0) * 0.01 * dt;
            c.co2 *= 0.98f64.powf(dt);
            if c.co2 < 1e-4 { c.co2 = 0.0; }
            let target_ph = (7.0 - c.pollution.min(3.0) * 0.7 - c.co2.min(2.0) * 0.2).clamp(4.0, 8.5);
            let buffer = match c.material {
                MAT_STONE => 0.60, MAT_CLAY => 0.30, MAT_GRAVEL => 0.22, MAT_SAND => 0.08, MAT_PATH => 0.05, MAT_MUD => 0.24, MAT_GRASS => 0.18, MAT_FARMLAND => 0.16, _ => 0.15,
            };
            let rate = buffer / (1.0 + c.water * 2.0);
            c.ph += (target_ph - c.ph) * (rate * dt).min(1.0);
            // Temperature: relax to ambient, stored heat warms.
            c.temp_c += (12.0 - c.temp_c) * (0.03 * dt).min(1.0) + c.heat * 0.8 * dt;
            // Wetness history (weathering memory).
            if c.water > 0.05 { c.wet_history = (c.wet_history + 0.002 * dt).min(1.0); }
            else { c.wet_history *= 0.999f64.powf(dt); }
            // Freeze / melt with latent heat folded into temp_c.
            let was_ice = c.ice > 0.0;
            if c.temp_c < 0.0 && c.water > 0.0 {
                let amt = c.water.min((-c.temp_c) * 0.02 * dt + 0.01 * dt);
                c.water -= amt;
                c.ice += amt;
                c.temp_c = (c.temp_c + amt * 3.0).min(0.0);
            } else if c.temp_c > 2.0 && c.ice > 0.0 {
                let amt = c.ice.min((c.temp_c - 2.0) * 0.02 * dt);
                c.ice -= amt;
                c.water += amt;
                if c.ice < 1e-9 { c.ice = 0.0; }
            }
            // Condensation: vapour off hot neighbours settles on cold,
            // dry cells (carries a little CO2 with it).
            if need_condense && c.temp_c < 8.0 && c.water < 0.3 {
                let mut hot = 0.0f64;
                for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    if let Some(n) = by_pos.get(&(c.gx + dx, c.gz + dz)) { hot = hot.max(n.heat); }
                }
                if hot > 2.0 {
                    let amt = (0.3 - c.water).min((hot - 2.0) * 0.002 * dt);
                    c.water += amt;
                    c.co2 += amt * 0.1;
                }
            }
            if !was_ice && c.ice > 0.0 {
                let _ = self.events.push(tick, vec![id.0], "froze",
                    &format!("cell water froze at ({},{})", c.gx, c.gz), None);
            }
            if c != orig { self.set_cell(id, c); }
        }
        // Wells refill slowly from groundwater.
        for (wid, mut wl) in self.wells() {
            wl.level = (wl.level + 0.005 * dt).min(1.0);
            self.set_well(wid, wl);
        }
    }

    // ----- recipes / crafting -----
    pub fn recipe(&self, name: &str) -> Option<RecipeDef> {
        self.recipes.iter().find(|r| r.name == name).cloned()
    }
    pub fn apply_recipes_array(&mut self, arr: &[serde_json::Value]) -> Result<(), String> {
        for e in arr {
            let name = e.get("name").and_then(|x| x.as_str()).ok_or("recipe entry missing name")?.to_string();
            let num = |k: &str, slot: &mut f64| -> Result<(), String> {
                if let Some(x) = e.get(k) { *slot = x.as_f64().ok_or_else(|| format!("recipe field {} not a number", k))?; }
                Ok(())
            };
            let mut r = self.recipe(&name).unwrap_or(RecipeDef {
                name: name.clone(), goods_cost: 0.0, skill_bit: 255, heal: 0.0,
                output_food: 0.0, output_goods: 0.0, parcel_fuel: 0.0, parcel_mass: 1.0, version: 1,
            });
            num("goods_cost", &mut r.goods_cost)?;
            num("heal", &mut r.heal)?;
            num("output_food", &mut r.output_food)?;
            num("output_goods", &mut r.output_goods)?;
            num("parcel_fuel", &mut r.parcel_fuel)?;
            num("parcel_mass", &mut r.parcel_mass)?;
            if let Some(sk) = e.get("skill").and_then(|x| x.as_str()) {
                r.skill_bit = skill_bit_of(sk).ok_or_else(|| format!("recipe {}: unknown skill {}", r.name, sk))?;
            }
            if let Some(old) = self.recipes.iter_mut().find(|x| x.name == r.name) { *old = r; }
            else { self.recipes.push(r); }
        }
        Ok(())
    }
    pub fn load_recipes_json(&mut self, text: &str) -> Result<(), String> {
        let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let arr = v.get("recipes").and_then(|x| x.as_array()).ok_or("recipes file: missing recipes array")?;
        self.apply_recipes_array(arr)
    }
    /// Craft by recipe name: validates goods + skill first (refusals are
    /// free), then spends and produces (food/goods/heal/parcel).
    pub fn craft(&mut self, actor: EntityId, recipe_name: &str) -> Result<String, String> {
        let r = self.recipe(recipe_name).ok_or_else(|| format!("craft: unknown recipe {}", recipe_name))?;
        let mut a = self.agent(actor).ok_or("craft: actor is not an agent")?;
        if a.goods < r.goods_cost { return Err(format!("craft {}: needs {:.2} goods, has {:.2}", r.name, r.goods_cost, a.goods)); }
        if r.skill_bit != 255 && a.knows & (1u64 << r.skill_bit) == 0 {
            return Err(format!("craft {}: requires skill {}", r.name, know_name(r.skill_bit)));
        }
        a.goods -= r.goods_cost;
        a.food += r.output_food;
        a.goods += r.output_goods;
        if r.heal > 0.0 {
            a.health = (a.health + r.heal).min(100.0);
            a.ill = (a.ill - r.heal / 100.0).max(0.0);
            recompute_injury(&mut a);
        }
        self.set_agent(actor, a);
        let mut made = String::new();
        if r.parcel_mass > 0.0 || r.parcel_fuel > 0.0 {
            let pos = self.position(actor).unwrap_or([0.0, 0.0, 0.0]);
            let mut pp = Parcel::box_([0.4, 0.4, 0.4], r.parcel_mass.max(0.1), 0.8);
            pp.fuel = r.parcel_fuel;
            let pid = self.spawn_parcel([pos[0], pos[1] + 0.3, pos[2]], pp);
            made = format!(" parcel {}", pid.0);
        }
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![actor.0], "crafted",
            &format!("crafted {} (goods -{:.2})", r.name, r.goods_cost), None);
        Ok(format!("ok: crafted {}{}", r.name, made))
    }

    // ----- asset library (Phase 10 core) -----
    pub fn apply_assets_array(&mut self, arr: &[serde_json::Value]) -> Result<(), String> {
        for e in arr {
            let type_id = e.get("type_id").and_then(|x| x.as_str()).ok_or("asset entry missing type_id")?.to_string();
            let vec3 = |k: &str, cur: [f64; 3]| -> Result<[f64; 3], String> {
                match e.get(k) {
                    None => Ok(cur),
                    Some(v) => {
                        let a = v.as_array().ok_or_else(|| format!("asset field {} not an array", k))?;
                        if a.len() != 3 { return Err(format!("asset field {} must have 3 numbers", k)); }
                        Ok([a[0].as_f64().ok_or("asset number")?, a[1].as_f64().ok_or("asset number")?, a[2].as_f64().ok_or("asset number")?])
                    }
                }
            };
            let mut ad = self.assets.iter().find(|x| x.type_id == type_id).cloned()
                .unwrap_or_else(|| AssetDef::placeholder(&type_id, "generic", [1.0, 1.0, 1.0]));
            if let Some(x) = e.get("model_class").and_then(|x| x.as_str()) { ad.model_class = x.into(); }
            if let Some(x) = e.get("model_path").and_then(|x| x.as_str()) { ad.model_path = x.into(); ad.authored = !x.is_empty(); }
            if let Some(x) = e.get("authored").and_then(|x| x.as_bool()) { ad.authored = x; }
            if let Some(x) = e.get("rig").and_then(|x| x.as_str()) { ad.rig = x.into(); }
            ad.bounds = vec3("bounds", ad.bounds)?;
            ad.proxy = vec3("proxy", ad.bounds)?;
            if let Some(a) = e.get("damage_variants").and_then(|x| x.as_array()) {
                ad.damage_variants = a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
            }
            if let Some(old) = self.assets.iter_mut().find(|x| x.type_id == ad.type_id) { *old = ad; }
            else { self.assets.push(ad); }
        }
        Ok(())
    }
    pub fn load_assets_json(&mut self, text: &str) -> Result<(), String> {
        let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let arr = v.get("assets").and_then(|x| x.as_array()).ok_or("assets file: missing assets array")?;
        self.apply_assets_array(arr)
    }
    /// Missing-asset needs report: every type without a real authored
    /// model file, with the size/class the placeholder stands in for.
    pub fn asset_needs_report(&self) -> Vec<String> {
        let mut out = Vec::new();
        for a in &self.assets {
            let file_ok = !a.model_path.is_empty() && std::path::Path::new(&a.model_path).exists();
            if !a.authored || !file_ok {
                out.push(format!(
                    "missing authored model: {} (class {}, {:.2}x{:.2}x{:.2} m, proxy {:.2}x{:.2}x{:.2} m, rig {}, damage {:?})",
                    a.type_id, a.model_class, a.bounds[0], a.bounds[1], a.bounds[2],
                    a.proxy[0], a.proxy[1], a.proxy[2], a.rig, a.damage_variants));
            }
        }
        out
    }
    /// Import a glTF by its JSON text: bounds/proxy/rig are derived from
    /// the file (skinned when it declares skins), replacing the
    /// placeholder without touching simulation code.
    pub fn import_gltf(&mut self, type_id: &str, path: &str, text: &str) -> Result<GltfInfo, String> {
        let info = inspect_gltf(text)?;
        let size = [
            (info.bounds_max[0] - info.bounds_min[0]).abs().max(0.05),
            (info.bounds_max[1] - info.bounds_min[1]).abs().max(0.05),
            (info.bounds_max[2] - info.bounds_min[2]).abs().max(0.05),
        ];
        let mesh_size = (size[0] + size[1] + size[2]) / 3.0;
        let rig = if info.skins > 0 { format!("skinned ({} skins)", info.skins) } else { "static".to_string() };
        let ad = AssetDef {
            type_id: type_id.into(), model_class: "imported".into(), model_path: path.into(),
            bounds: size, proxy: size, rig,
            damage_variants: vec!["intact".into(), "damaged".into(), "destroyed".into()],
            lod: Self::auto_lod(mesh_size), authored: true, version: 1,
        };
        if let Some(old) = self.assets.iter_mut().find(|x| x.type_id == ad.type_id) { *old = ad; }
        else { self.assets.push(ad); }
        Ok(info)
    }

    /// Auto-generate LOD switch distances from mesh size.
    /// LOD 0 = full detail at 0, LOD 1 at 2x mesh size, LOD 2 at 5x mesh size.
    fn auto_lod(mesh_size: f64) -> Vec<f64> {
        vec![0.0, mesh_size * 2.0, mesh_size * 5.0]
    }

    // ----- editor helpers: terrace / settle preview -----
    /// Terrace: step the ground down by `step` per ring around a centre
    /// cell (one undoable transaction).
    pub fn terrace(&mut self, cx: i32, cz: i32, r: i32, step: f64) -> Result<usize, String> {
        let ids = self.cells_in_area(cx, cz, r);
        if ids.is_empty() { return Err("terrace: no cells there".into()); }
        let centre = self.cell_pos.get(&(cx, cz)).copied().ok_or("terrace: unknown centre cell")?;
        let base = self.cell(centre).ok_or("terrace: unknown centre cell")?.ground_h;
        let before = self.snapshot_cells(&ids);
        let mut changed = 0;
        for id in &ids {
            let mut c = self.cell(*id).unwrap();
            let dx = (c.gx - cx) as f64;
            let dz = (c.gz - cz) as f64;
            let ring = (dx * dx + dz * dz).sqrt().floor();
            let target = (base - ring * step).clamp(MIN_GROUND_H, 50.0);
            if c.ground_h != target { c.ground_h = target; self.set_cell(*id, c); changed += 1; }
        }
        self.record_transaction("terrace", &before, Vec::new(), Vec::new(), Vec::new());
        Ok(changed)
    }
    /// Settle preview (no mutation): where would this parcel land —
    /// grounded on its cell, supported by another parcel, or falling?
    pub fn settle_preview(&self, parcel_id: EntityId) -> Result<String, String> {
        let pp = self.parcel(parcel_id).ok_or("settlecheck: not a parcel")?;
        let pos = self.position(parcel_id).ok_or("settlecheck: parcel has no position")?;
        let (gx, gz) = (pos[0].round() as i32, pos[2].round() as i32);
        let ground = self.cell_pos.get(&(gx, gz)).and_then(|id| self.cell(*id)).map(|c| c.ground_h).unwrap_or(0.0);
        let bottom = pos[1] - pp.half_height();
        if bottom <= ground + 0.05 {
            return Ok(format!("grounded on cell ({},{}) at {:.2} m", gx, gz, ground));
        }
        for (oid, opos, op) in self.parcels() {
            if oid == parcel_id { continue; }
            let dx = opos[0] - pos[0];
            let dz = opos[2] - pos[2];
            let top = opos[1] + op.half_height();
            if dx * dx + dz * dz < 1.0 && bottom <= top + 0.05 && top >= ground {
                return Ok(format!("supported by parcel {} (top {:.2} m)", oid.0, top));
            }
        }
        Ok(format!("unsupported: would fall {:.2} m to the ground", bottom - ground))
    }

    // ----- DEM writeback: GPU positions -> core grain pile totals -----
    /// Fold live DEM grain positions back into a tracked pile: mass =
    /// count x per-grain mass (exact), position = centroid. Speeds are
    /// session-local; mass/centroid are the conserved hand-off.
    pub fn update_grain_pile_from_positions(&mut self, id: EntityId, positions: &[[f64; 3]]) -> Result<usize, String> {
        if positions.is_empty() { return Err("dem_writeback: no positions".into()); }
        let mut g = self.grain_pile(id).ok_or("dem_writeback: not a grain pile")?;
        let per_grain = if g.grain_count > 0.0 {
            g.mass / g.grain_count
        } else {
            4.0 / 3.0 * std::f64::consts::PI * g.grain_radius.powi(3) * 1500.0
        };
        let n = positions.len() as f64;
        let mut c = [0.0f64; 3];
        for pt in positions { c = [c[0] + pt[0], c[1] + pt[1], c[2] + pt[2]]; }
        c = [c[0] / n, c[1] / n, c[2] / n];
        g.grain_count = n;
        g.mass = n * per_grain;
        self.set_grain_pile(id, g);
        self.set_position(id, c);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![id.0], "dem_writeback",
            &format!("DEM writeback: {:.0} grains, {:.3} kg at centroid", n, g.mass), None);
        Ok(positions.len())
    }

    // ----- bonds -----
    /// Bind two parcels so they keep their relative offset (magic
    /// binding: joint first slice — no torque, just offset keeping).
    pub fn cast_binding_to(&mut self, actor: EntityId, a_id: EntityId, b_id: EntityId, flux: f64) -> Result<f64, String> {
        self.check_flux(actor, flux)?;
        if a_id == b_id { return Err("cast_binding_to: choose two different parcels".into()); }
        let pa = self.parcel(a_id).ok_or("cast_binding_to: first is not a parcel")?;
        let pb = self.parcel(b_id).ok_or("cast_binding_to: second is not a parcel")?;
        let posa = self.position(a_id).ok_or("cast_binding_to: first has no position")?;
        let posb = self.position(b_id).ok_or("cast_binding_to: second has no position")?;
        self.spend_flux(actor, flux)?;
        let mut pa2 = pa;
        pa2.bond = b_id.0;
        pa2.bond_dx = posa[0] - posb[0];
        pa2.bond_dy = posa[1] - posb[1];
        pa2.bond_dz = posa[2] - posb[2];
        self.set_parcel(a_id, pa2);
        let mut pb2 = pb;
        pb2.bond = a_id.0;
        pb2.bond_dx = posb[0] - posa[0];
        pb2.bond_dy = posb[1] - posa[1];
        pb2.bond_dz = posb[2] - posa[2];
        self.set_parcel(b_id, pb2);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![actor.0, a_id.0, b_id.0], "magic_binding",
            "binding joined two parcels", None);
        Ok(1.0)
    }
    pub fn release_binding(&mut self, parcel_id: EntityId) -> Result<(), String> {
        let mut p = self.parcel(parcel_id).ok_or("release_binding: not a parcel")?;
        let partner = p.bond;
        p.bond = 0;
        p.bond_dx = 0.0; p.bond_dy = 0.0; p.bond_dz = 0.0;
        self.set_parcel(parcel_id, p);
        if partner != 0 {
            let pid = EntityId(partner);
            if let Some(mut q) = self.parcel(pid) {
                if q.bond == parcel_id.0 {
                    q.bond = 0;
                    q.bond_dx = 0.0; q.bond_dy = 0.0; q.bond_dz = 0.0;
                    self.set_parcel(pid, q);
                }
            }
        }
        Ok(())
    }
    /// Keep bonded pairs at their bound offset (the lower id anchors).
    pub fn enforce_bonds(&mut self) {
        let mut moves: Vec<(EntityId, [f64; 3])> = Vec::new();
        for (id, pos, p) in self.parcels() {
            if p.bond == 0 || p.bond >= id.0 { continue; }
            let partner = EntityId(p.bond);
            let Some(q) = self.parcel(partner) else { continue };
            if q.bond != id.0 { continue; }
            let Some(ppos) = self.position(partner) else { continue };
            let want = [ppos[0] + p.bond_dx, ppos[1] + p.bond_dy, ppos[2] + p.bond_dz];
            if (pos[0] - want[0]).abs() > 1e-9 || (pos[1] - want[1]).abs() > 1e-9 || (pos[2] - want[2]).abs() > 1e-9 {
                moves.push((id, want));
            }
        }
        for (id, want) in moves { self.set_position(id, want); }
    }

    // ----- memory, promises, kinship -----
    pub fn remember(&mut self, agent: EntityId, entity_raw: u64, event_id: u64) {
        let mut rel = self.relations(agent).unwrap_or_default();
        let v = rel.memories.entry(entity_raw).or_default();
        if !v.contains(&event_id) { v.push(event_id); }
        self.set_relations(agent, rel);
    }
    pub fn make_promise(&mut self, actor: EntityId, to: EntityId, kind: &str, amount: f64, due_in_ticks: u64) -> Result<(), String> {
        if self.agent(actor).is_none() { return Err("make_promise: actor is not an agent".into()); }
        if self.agent(to).is_none() { return Err("make_promise: target is not an agent".into()); }
        if !amount.is_finite() || amount <= 0.0 { return Err("make_promise: amount must be > 0".into()); }
        let due = self.clock.tick.saturating_add(due_in_ticks);
        let mut rel = self.relations(actor).unwrap_or_default();
        rel.promises.push(Promise { to: to.0, kind: kind.to_string(), amount, due, done: false });
        self.set_relations(actor, rel);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![actor.0, to.0], "promise",
            &format!("promised {:.2} {} by tick {}", amount, kind, due), None);
        Ok(())
    }
    pub fn kin_of(&self, agent: EntityId, other_raw: u64) -> Option<String> {
        self.relations(agent).and_then(|r| r.kin.get(&other_raw).cloned())
    }
    pub fn set_kin(&mut self, agent: EntityId, other_raw: u64, role: &str) {
        let mut rel = self.relations(agent).unwrap_or_default();
        rel.kin.insert(other_raw, role.to_string());
        self.set_relations(agent, rel);
    }

    // ----- perception with light + attention, simple planning -----
    /// Effective perception radius: darkness shrinks it, stored cell
    /// light and mind-raised attention grow it.
    pub fn effective_perception_radius(&self, actor: EntityId, base: f64) -> f64 {
        let Some(ap) = self.position(actor) else { return 0.0 };
        let (gx, gz) = (ap[0].round() as i32, ap[2].round() as i32);
        let glow = self.cell_pos.get(&(gx, gz)).and_then(|id| self.cell(*id)).map(|c| c.glow).unwrap_or(0.0);
        let attention = self.agent(actor).map(|a| a.attention).unwrap_or(1.0);
        base.max(0.0) * (0.7 + glow.min(1.0) * 0.6) * attention.max(0.1)
    }
    pub fn perceive_detailed(&self, actor: EntityId, radius: f64) -> Vec<PerceivedDetail> {
        let r = self.effective_perception_radius(actor, radius);
        let r2 = r * r;
        let Some(ap) = self.position(actor) else { return Vec::new() };
        let rel = self.relations(actor).unwrap_or_default();
        let mut out: Vec<PerceivedDetail> = Vec::new();
        let push = |id: EntityId, kind: &str, biomass: f64, health: f64, glow: f64, out: &mut Vec<PerceivedDetail>| {
            if let Some(p) = self.position(id) {
                let dx = p[0] - ap[0];
                let dz = p[2] - ap[2];
                let d2 = dx * dx + dz * dz;
                if d2 <= r2 {
                    out.push(PerceivedDetail {
                        id, kind: kind.to_string(), dist: d2.sqrt(), biomass, health, glow,
                        remembered: rel.memories.contains_key(&id.0),
                    });
                }
            }
        };
        for (id, o) in self.organisms() { push(id, "organism", o.biomass, 0.0, 0.0, &mut out); }
        for (id, _, _) in self.parcels() { push(id, "parcel", 0.0, 0.0, 0.0, &mut out); }
        for (id, a) in self.agents() {
            if id != actor { push(id, "agent", 0.0, a.health, 0.0, &mut out); }
        }
        for (id, c) in self.cells() { push(id, "cell", 0.0, 0.0, c.glow, &mut out); }
        out.sort_by(|x, y| x.dist.partial_cmp(&y.dist).unwrap_or(std::cmp::Ordering::Equal).then(x.id.0.cmp(&y.id.0)));
        out
    }

    /// Filter perception details through this agent's display rules.
    /// Rules can hide targets (secrecy), show targets (knowledge), modify
    /// reported values (deception), or restrict by line-of-sight condition.
    /// Returns (filtered details, hidden_count).
    pub fn display_filter(&self, actor: EntityId, details: Vec<PerceivedDetail>) -> (Vec<PerceivedDetail>, u64) {
        let Some(a) = self.agent(actor) else { return (details, 0) };
        if a.display_rules.is_empty() {
            return (details, 0);
        }
        let now = self.clock.tick;
        let mut out: Vec<PerceivedDetail> = Vec::new();
        let mut hidden: u64 = 0;
        for mut d in details {
            let mut hidden_by_rule = false;
            let mut mod_biomass = d.biomass;
            let mut mod_health = d.health;
            let mut mod_glow = d.glow;
            for rule in &a.display_rules {
                // Does this rule match this detail?
                let kind_matches = rule.target_kind == "*" || rule.target_kind == d.kind;
                let id_matches = rule.target_id.map_or(true, |tid| tid == d.id.0);
                if !kind_matches || !id_matches {
                    continue;
                }
                // Check condition
                let condition_matches = match rule.condition.as_str() {
                    "always" => true,
                    "night" => now % 24000 >= 18000,
                    "day" => now % 24000 < 18000,
                    _ => true, // unknown condition: apply by default
                };
                if !condition_matches {
                    continue;
                }
                match rule.rule_type.as_str() {
                    "secrecy" => {
                        if !rule.show { hidden_by_rule = true; }
                    }
                    "knowledge" => {
                        // knowledge rules make things visible (default is visible,
                        // so knowledge mainly overrides secrecy)
                        if rule.show { hidden_by_rule = false; }
                    }
                    "deception" => {
                        if rule.show {
                            mod_biomass = (d.biomass * rule.value_modifier as f64).max(0.0);
                            mod_health = (d.health * rule.value_modifier as f64).max(0.0).min(100.0);
                            mod_glow = (d.glow * rule.value_modifier as f64).max(0.0);
                        }
                    }
                    "line_of_sight" => {
                        // Line-of-sight: block if condition not met (simplified:
                        // "always" = visible, "night" = hidden at night, etc.)
                        if !rule.show { hidden_by_rule = true; }
                    }
                    "rumor" => {
                        // Rumor: hide unless remembered (second-hand info)
                        if !rule.show && !d.remembered { hidden_by_rule = true; }
                    }
                    _ => {}
                }
            }
            if hidden_by_rule {
                hidden += 1;
                continue;
            }
            d.biomass = mod_biomass;
            d.health = mod_health;
            d.glow = mod_glow;
            out.push(d);
        }
        out.sort_by(|x, y| x.dist.partial_cmp(&y.dist).unwrap_or(std::cmp::Ordering::Equal).then(x.id.0.cmp(&y.id.0)));
        (out, hidden)
    }

    /// Perception filtered through this agent's display rules.
    /// Calls perceive_detailed() then applies display_filter().
    /// Returns (filtered details, hidden_count).
    pub fn perceive_filtered(&self, actor: EntityId, radius: f64) -> (Vec<PerceivedDetail>, u64) {
        let details = self.perceive_detailed(actor, radius);
        self.display_filter(actor, details)
    }

    /// A short deterministic plan from needs, promises and perception —
    /// the inspectable head of the §8 mind (not a black box).
    pub fn plan_for(&self, actor: EntityId) -> Vec<String> {
        let Some(a) = self.agent(actor) else { return Vec::new() };
        let mut plan: Vec<String> = Vec::new();
        if let Some(rel) = self.relations(actor) {
            for pr in rel.promises.iter().filter(|x| !x.done) {
                plan.push(format!("keep promise: give {:.2} {} to villager {} (due tick {})", pr.amount, pr.kind, pr.to, pr.due));
            }
        }
        if a.blood < 0.3 { plan.push("rest: unconscious (low blood)".into()); }
        else if a.health < 40.0 || a.injury > 0.3 { plan.push("rest and heal".into()); }
        else if a.hunger > 50.0 && a.food > 0.0 { plan.push("eat carried food".into()); }
        else if a.hunger > 50.0 {
            let seen = self.perceive_detailed(actor, 8.0);
            match seen.iter().find(|x| x.kind == "organism" && x.biomass > 0.3) {
                Some(s) => plan.push(format!("seek organism {} at {:.1} m", s.id.0, s.dist)),
                None => plan.push("search for food".into()),
            }
        } else {
            plan.push("work at home (gather/build)".into());
        }
        plan
    }

    // ----- tracked <-> background switching (Phase 11) -----
    /// Fold a tracked organism into its cell's background cohort.
    pub fn backgroundify_organism(&mut self, id: EntityId) -> Result<EntityId, String> {
        let org = self.organism(id).ok_or("backgroundify: not an organism")?;
        let per = self.species_def(org.species).biomass_per.max(1e-6);
        let cid = self.spawn_cohort(EntityId(org.cell), org.species, org.biomass / per)?;
        self.despawn(id);
        Ok(cid)
    }
    /// Zoom a background cohort back in as a tracked organism with up
    /// to `biomass` drawn from the cohort total.
    pub fn zoom_in_cohort(&mut self, cohort_id: EntityId, biomass: f64) -> Result<EntityId, String> {
        let mut co = self.cohort(cohort_id).ok_or("zoom_in: not a cohort")?;
        let def = self.species_def(co.species);
        let per = def.biomass_per.max(1e-6);
        let avail = co.count * per;
        let amt = biomass.min(avail);
        if amt <= 0.0 { return Err("zoom_in: cohort has no biomass to draw".into()); }
        co.count -= amt / per;
        if co.count < 1e-9 { self.despawn(cohort_id); }
        else { self.set_cohort(cohort_id, co); }
        let energy = (amt * 0.3).max(def.seedling_energy);
        self.spawn_organism(EntityId(co.cell), co.species, amt, energy)
    }
}

impl World {
    /// Deposit residue on a cell/channel (ledger-conserved: callers move it
    /// out of a source amount or out of spent energy, never create it here).
    pub fn add_residue(&mut self, cell: EntityId, channel: usize, amount: f64) {
        if !(amount > 0.0) || channel >= CHANNEL_COUNT { return; }
        let e = self.residue.entry(cell.0).or_insert([0.0; CHANNEL_COUNT]);
        e[channel] += amount;
    }
    pub fn residue_of(&self, cell: EntityId, channel: usize) -> f64 {
        self.residue.get(&cell.0).map(|a| a[channel]).unwrap_or(0.0)
    }
    pub fn residue_total(&self) -> f64 { self.residue.values().flat_map(|a| a.iter()).sum() }

    /// Balance check: held (agents + sources) + residue + effect + waste
    /// must equal injected within tolerance.
    pub fn flux_balance(&self) -> f64 {
        let held: f64 = self.agents().iter().map(|(_, a)| a.flux).sum::<f64>()
            + self.sources().iter().map(|(_, s)| s.amount).sum::<f64>();
        held + self.residue_total() + self.flux_effect + self.flux_waste - self.flux_injected
    }

    pub fn source(&self, id: EntityId) -> Option<Source> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Source>(|s| *s)
    }
    pub fn set_source(&mut self, id: EntityId, src: Source) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(src); }
    }
    pub fn sources(&self) -> Vec<(EntityId, Source)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(s) = self.source(id) { out.push((id, s)); }
        }
        out
    }
    /// Spawn a reservoir entity (place/item) with a magic-energy source.
    pub fn spawn_reservoir(&mut self, pos: [f64; 3], capacity: f64, amount: f64) -> Result<EntityId, String> {
        if !(capacity >= 0.0) || !(amount >= 0.0) || amount > capacity { return Err("spawn_reservoir: amount/capacity out of range".into()); }
        let id = self.spawn(pos);
        self.ecs.entity_from_id(id.0).set(Source { amount, capacity, wounds: 0.0 });
        self.flux_injected += amount;
        Ok(id)
    }

    pub fn inscription(&self, id: EntityId) -> Option<Inscription> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Inscription>(|i| i.clone())
    }
    pub fn set_inscription(&mut self, id: EntityId, ins: Inscription) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(ins); }
    }
    pub fn inscriptions(&self) -> Vec<(EntityId, Inscription)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(i) = self.inscription(id) { out.push((id, i)); }
        }
        out
    }

    /// Get the default taxonomy tree (creates it on demand).
    pub fn get_taxonomy_tree(&self) -> crate::npc_integration::TaxonomyTree {
        crate::npc_integration::TaxonomyTree::create_default()
    }

    pub fn charge_of(&self, cell: EntityId) -> f64 {
        let e = self.ecs.entity_from_id(cell.0);
        if !e.is_alive() { return 0.0; }
        e.try_get::<&ChargePool>(|c| c.q).unwrap_or(0.0)
    }
    pub fn set_charge(&mut self, cell: EntityId, q: f64) {
        let e = self.ecs.entity_from_id(cell.0);
        if e.is_alive() { e.set(ChargePool { q }); }
    }
    /// Cell electrical potential from stored charge and material capacitance.
    pub fn cell_potential(&self, cell: EntityId) -> f64 {
        let c = match self.cell(cell) { Some(c) => c, None => return 0.0 };
        let m = self.material_def(c.material);
        let cap = 1.0 + c.water * 2.0 + m.electric_conductivity * 4.0;
        self.charge_of(cell) / cap
    }

    pub fn pattern(&self, id: &str) -> Option<PatternDef> {
        self.patterns.iter().find(|p| p.id == id).cloned()
    }
    pub fn apply_patterns_array(&mut self, arr: &[serde_json::Value]) -> Result<(), String> {
        for e in arr {
            let id = e.get("id").and_then(|x| x.as_str()).ok_or("pattern entry missing id")?.to_string();
            let mut def = self.pattern(&id).unwrap_or(PatternDef {
                id: id.clone(), name: id.clone(), aspect: CH_THERMAL, pole: 1, mode: MODE_BURN,
                min_quality: 0.2, cost_factor: 1.0, area: 0.0, power_cap: 20.0, duration_ticks: 0,
                trigger: "manual".into(), trigger_value: 0.0, fidelity: 0.7, materials: Vec::new(),
            });
            def.apply_json(e)?;
            if let Some(old) = self.patterns.iter_mut().find(|x| x.id == id) { *old = def; } else { self.patterns.push(def); }
        }
        Ok(())
    }
    pub fn load_patterns_json(&mut self, text: &str) -> Result<(), String> {
        let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let arr = v.get("patterns").and_then(|x| x.as_array()).ok_or("patterns file: missing patterns array")?;
        self.apply_patterns_array(arr)
    }

    pub fn apply_lore_array(&mut self, arr: &[serde_json::Value]) -> Result<(), String> {
        for e in arr {
            let g = |k: &str| -> Result<String, String> { e.get(k).and_then(|x| x.as_str()).map(|x| x.to_string()).ok_or_else(|| format!("lore entry missing {}", k)) };
            let rec = LoreDef {
                id: g("id")?, kind: g("kind").unwrap_or_default(), era: g("era").unwrap_or_default(),
                region: g("region").unwrap_or_default(), title: g("title")?, text: g("text")?,
                practice: e.get("practice").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                confidence_seed: e.get("confidence_seed").and_then(|x| x.as_f64()).unwrap_or(0.5).clamp(0.0, 1.0),
            };
            if let Some(old) = self.lore.iter_mut().find(|x| x.id == rec.id) { *old = rec; } else { self.lore.push(rec); }
        }
        Ok(())
    }
    pub fn load_lore_json(&mut self, text: &str) -> Result<(), String> {
        let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let arr = v.get("lore").and_then(|x| x.as_array()).ok_or("lore file: missing lore array")?;
        self.apply_lore_array(arr)
    }
    pub fn belief_of(&self, agent: EntityId, lore_id: &str) -> f64 {
        self.beliefs.get(&(agent.0, lore_id.to_string())).copied().unwrap_or(0.0)
    }
    pub fn set_belief(&mut self, agent: EntityId, lore_id: &str, confidence: f64) {
        let c = confidence.clamp(0.0, 1.0);
        if c <= 0.0 { self.beliefs.remove(&(agent.0, lore_id.to_string())); }
        else { self.beliefs.insert((agent.0, lore_id.to_string()), c); }
    }

    /// Draw a persistent inscription on a substrate (cell/parcel/agent).
    /// Medium area is consumed from the inscriber's goods (agents) and
    /// becomes the inscription's own Source reservoir.
    pub fn inscribe(&mut self, actor: EntityId, pattern_id: &str, substrate: EntityId, quality: f64) -> Result<EntityId, String> {
        let pat = self.pattern(pattern_id).ok_or_else(|| format!("inscribe: unknown pattern {}", pattern_id))?;
        let (cid, cell) = self.cell_for_entity(substrate).ok_or("inscribe: substrate has no cell")?;
        let _ = cid;
        if !pat.materials.is_empty() && !pat.materials.contains(&cell.material) {
            return Err(format!("inscribe: pattern {} rejects material {}", pattern_id, cell.material));
        }
        let q = if quality > 0.0 { quality.clamp(0.0, 1.0) } else { 1.0 };
        let mut actor_after: Option<Agent> = None;
        if let Some(mut a) = self.agent(actor) {
            if a.goods < pat.area { return Err("inscribe: not enough carried material".into()); }
            a.goods -= pat.area;
            actor_after = Some(a);
        }
        let pos = self.position(substrate).unwrap_or([cell.gx as f64, cell.ground_h + 0.05, cell.gz as f64]);
        let id = self.spawn(pos);
        let energy = pat.area * 10.0;
        self.ecs.entity_from_id(id.0).set(Source { amount: energy, capacity: energy.max(1.0), wounds: 0.0 });
        self.flux_injected += energy;
        if let Some(a) = actor_after { self.set_agent(actor, a); }
        let tick = self.clock.tick;
        let state = if q < pat.min_quality { INSC_PREPARED } else { INSC_ARMED };
        self.ecs.entity_from_id(id.0).set(Inscription {
            pattern: pat.id.clone(), aspect: pat.aspect, pole: pat.pole, mode: pat.mode, state,
            integrity: 1.0, substrate: substrate.0, medium: cell.material,
            trigger: pat.trigger.clone(), trigger_value: pat.trigger_value,
            created_tick: tick, cooldown_until: 0, area: pat.area, quality: q,
            next_tick: tick + pat.duration_ticks.max(20),
        });
        let _ = self.events.push(tick, vec![actor.0, id.0], "inscribed",
            &format!("inscribed {} on cell ({},{})", pat.id, cell.gx, cell.gz), None);
        Ok(id)
    }

    pub fn arm_inscription(&mut self, id: EntityId) -> Result<(), String> {
        let mut ins = self.inscription(id).ok_or("arm_inscription: not an inscription")?;
        if ins.state == INSC_BROKEN || ins.state == INSC_SPENT { return Err("arm_inscription: inscription is finished".into()); }
        if ins.integrity <= 0.0 { return Err("arm_inscription: inscription destroyed".into()); }
        ins.state = INSC_ARMED;
        self.set_inscription(id, ins);
        Ok(())
    }
    pub fn break_inscription(&mut self, id: EntityId) -> Result<(), String> {
        let mut ins = self.inscription(id).ok_or("break_inscription: not an inscription")?;
        ins.state = INSC_BROKEN;
        self.set_inscription(id, ins);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![id.0], "inscription_broken", "inscription broken", None);
        Ok(())
    }

    /// Execute an inscription now (manual trigger or world trigger).
    pub fn trigger_inscription(&mut self, id: EntityId, actor: Option<EntityId>) -> Result<ActOutcome, String> {
        let ins = self.inscription(id).ok_or("trigger_inscription: not an inscription")?;
        if ins.state == INSC_BROKEN || ins.state == INSC_SPENT { return Err("trigger_inscription: inscription finished".into()); }
        if ins.state == INSC_PREPARED { return Err("trigger_inscription: inscription not armed".into()); }
        if self.clock.tick < ins.cooldown_until { return Err("trigger_inscription: cooling down".into()); }
        let src = actor.unwrap_or(id);
        // Inscription execution draws from its own reservoir when present.
        let draw = if actor.is_none() { self.source(id).map(|s| s.amount).unwrap_or(0.0) } else { f64::INFINITY };
        let pat = self.pattern(&ins.pattern).ok_or("trigger_inscription: pattern lost")?;
        let mut req = ActRequest {
            pattern: Some(ins.pattern.clone()), aspect: ins.aspect, pole: ins.pole, mode: ins.mode,
            target: EntityId(ins.substrate), dir: [0.0, 0.0, 0.0], draw,
            quality: ins.quality, medium: Some(ins.medium), event_kind: "inscription".to_string(),
        };
        if actor.is_none() { req.draw = draw.max(0.0); }
        let out = self.act_pattern(src, req)?;
        let mut ins2 = self.inscription(id).unwrap_or(ins);
        if pat.duration_ticks > 0 {
            ins2.state = INSC_ARMED;
            ins2.cooldown_until = self.clock.tick + pat.duration_ticks;
            ins2.next_tick = self.clock.tick + pat.duration_ticks.max(20);
        } else {
            ins2.state = INSC_SPENT;
        }
        self.set_inscription(id, ins2);
        Ok(out)
    }

    /// Inscription decay + world triggers (heat/water/touch/time).
    pub fn tick_inscriptions(&mut self, dt: f64) {
        let tick = self.clock.tick;
        for (id, mut ins) in self.inscriptions() {
            if ins.state == INSC_SPENT || ins.state == INSC_BROKEN { continue; }
            let (cid, cell) = match self.cell_for_entity(EntityId(ins.substrate)) { Some(v) => v, None => continue };
            let _ = cid;
            let exposure = 0.001 + cell.water * 0.002 + cell.heat * 0.0002 + cell.pollution * 0.001;
            ins.integrity = (ins.integrity - exposure * dt).max(0.0);
            if ins.integrity <= 0.0 {
                ins.state = INSC_BROKEN;
                self.set_inscription(id, ins);
                let _ = self.events.push(tick, vec![id.0], "inscription_decayed", "inscription decayed away", None);
                continue;
            }
            self.set_inscription(id, ins.clone());
            if tick < ins.cooldown_until { continue; }
            let triggered = match ins.trigger.as_str() {
                "heat" => cell.heat > ins.trigger_value,
                "water" => cell.water > ins.trigger_value,
                "touch" => self.agents().iter().any(|(aid, _)| {
                    self.position(*aid).map(|pos| (pos[0].round() as i32, pos[2].round() as i32) == (cell.gx, cell.gz)).unwrap_or(false)
                }),
                "time" => tick >= ins.next_tick,
                _ => false,
            };
            if triggered {
                if ins.trigger == "time" {
                    let mut i2 = self.inscription(id).unwrap();
                    let step = self.pattern(&i2.pattern).map(|p| p.duration_ticks.max(20)).unwrap_or(20);
                    i2.next_tick = tick + step;
                    self.set_inscription(id, i2);
                }
                let _ = self.trigger_inscription(id, None);
            }
        }
    }

    /// Parcel-water displacement: submerged parcels displace cell water
    /// downhill (conserved) and take hydrodynamic drag on pending impulses.
    pub fn tick_parcel_water(&mut self, dt: f64) {
        for (pid, pos, parcel) in self.parcels() {
            let key = (pos[0].round() as i32, pos[2].round() as i32);
            let Some(&cid) = self.cell_pos.get(&key) else { continue };
            let Some(cell) = self.cell(cid) else { continue };
            if cell.water <= 0.0 { continue; }
            let hh = parcel.half_height().max(1e-6);
            let bottom = pos[1] - hh;
            let surf = cell.surface();
            let frac = ((surf - bottom) / (2.0 * hh)).clamp(0.0, 1.0);
            if frac <= 0.0 { continue; }
            let mut imp = self.parcel_impulse(pid);
            if let Some(mut im) = imp {
                let drag = (1.0 - 0.5 * frac * dt.min(1.0)).clamp(0.0, 1.0);
                im.vx *= drag; im.vy *= drag; im.vz *= drag;
                let e = self.ecs.entity_from_id(pid.0);
                if e.is_alive() { e.set(im); }
                imp = Some(im);
            }
            let _ = imp;
            let displaced = parcel.volume() * frac;
            let move_amt = (displaced * 0.1 * dt.min(1.0)).min(cell.water);
            if move_amt <= 0.0 { continue; }
            let neigh = self.neighbors_of(cid);
            let mut best: Option<(EntityId, TerrainCell)> = None;
            for nid in neigh {
                if let Some(n) = self.cell(nid) {
                    if n.surface() < surf && best.as_ref().map(|(_, b)| n.surface() < b.surface()).unwrap_or(true) {
                        best = Some((nid, n));
                    }
                }
            }
            if let Some((nid, mut nc)) = best {
                let mut c2 = self.cell(cid).unwrap();
                c2.water = (c2.water - move_amt).max(0.0);
                self.set_cell(cid, c2);
                nc.water += move_amt;
                self.set_cell(nid, nc);
            }
        }
    }

    /// Calendar weather/seasons on day boundaries (deterministic seeded rolls).
    pub fn tick_calendar(&mut self, dt: f64) {
        let _ = dt;
        let (year, doy, _) = self.calendar.date(self.clock.tick);
        let day_total = year * self.calendar.days_per_year.max(1) + doy;
        if day_total <= self.calendar_day { return; }
        self.calendar_day = day_total;
        let season = ((doy * 4) / self.calendar.days_per_year.max(1)) as usize;
        let rain_chance = [0.30, 0.15, 0.25, 0.10][season.min(3)];
        let temp_target = [16.0, 22.0, 10.0, 0.0][season.min(3)];
        let mut rng = self.rng.fork(&format!("weather-{}", day_total));
        let mut any_rain = false;
        for (id, mut c) in self.cells() {
            c.temp_c += (temp_target - c.temp_c) * 0.2;
            if rng.next_f64() < rain_chance {
                c.water += 0.2 + rng.next_f64() * 0.4;
                any_rain = true;
            }
            self.set_cell(id, c);
        }
        if any_rain {
            let tick = self.clock.tick;
            let _ = self.events.push(tick, vec![], "weather",
                &format!("day {} season {} rain", doy, season), None);
        }
    }

    pub fn season_at(&self, tick: u64) -> usize {
        let (_, doy, _) = self.calendar.date(tick);
        ((doy * 4) / self.calendar.days_per_year.max(1)) as usize
    }

    /// Electricity tick: charge flows between neighbouring cells down the
    /// potential gradient through material/water conductivity, leaks to the
    /// ground pool, and breaks down (spark) above dielectric strength.
    /// Charge is conserved across cells + ground.
    pub fn tick_electric(&mut self, dt: f64) {
        let cells: Vec<(EntityId, TerrainCell)> = self.cells();
        if cells.is_empty() { return; }
        let mut by_pos: BTreeMap<(i32, i32), u64> = BTreeMap::new();
        let mut cell_of: BTreeMap<u64, TerrainCell> = BTreeMap::new();
        for (id, c) in &cells { by_pos.insert((c.gx, c.gz), id.0); cell_of.insert(id.0, *c); }
        let mut next: BTreeMap<u64, f64> = BTreeMap::new();
        for (id, _) in &cells { let q = self.charge_of(*id); if q != 0.0 { next.insert(id.0, q); } }
        if next.is_empty() { return; }
        let potential = |world: &World, cid: u64, q: f64| -> f64 {
            let c = &cell_of[&cid];
            let m = world.material_def(c.material);
            q / (1.0 + c.water * 2.0 + m.electric_conductivity * 4.0)
        };
        let start: BTreeMap<u64, f64> = next.clone();
        for (id, c) in &cells {
            let qi = start.get(&id.0).copied().unwrap_or(0.0);
            for (dx, dz) in [(1, 0), (0, 1)] {
                let Some(&nid) = by_pos.get(&(c.gx + dx, c.gz + dz)) else { continue };
                let qj = start.get(&nid).copied().unwrap_or(0.0);
                if qi == 0.0 && qj == 0.0 { continue; }
                let mi = self.material_def(c.material);
                let mj = self.material_def(cell_of[&nid].material);
                let cond = ((mi.electric_conductivity * mj.electric_conductivity).sqrt()
                    + (c.water + cell_of[&nid].water) * 0.05).clamp(0.0, 1.0);
                if cond <= 0.001 { continue; }
                let dq = (qi - qj) * 0.2 * cond * dt.min(1.0);
                *next.entry(id.0).or_insert(0.0) -= dq;
                *next.entry(nid).or_insert(0.0) += dq;
            }
        }
        // Leak to ground pool (conserved).
        for (cid, q) in next.iter_mut() {
            let c = &cell_of[cid];
            let m = self.material_def(c.material);
            let leak_rate = 0.002 + c.water * 0.01 + m.electric_conductivity * 0.005;
            let leak = *q * (1.0 - (-leak_rate * dt).exp());
            *q -= leak;
            self.ground_charge += leak;
        }
        // Breakdown sparks above dielectric strength.
        let tick = self.clock.tick;
        let mut sparks: Vec<(u64, f64, f64)> = Vec::new();
        let ids: Vec<u64> = next.keys().copied().collect();
        for cid in ids {
            let q = next[&cid];
            if q == 0.0 { continue; }
            let c = cell_of[&cid];
            let m = self.material_def(c.material);
            let v = potential(self, cid, q);
            if v.abs() <= m.dielectric_strength { continue; }
            let discharge = q * 0.5;
            let to_neighbor = discharge * 0.7;
            let to_ground = discharge - to_neighbor;
            next.insert(cid, q - discharge);
            self.ground_charge += to_ground;
            // weakest neighbour (lowest potential) receives the rest
            let mut best: Option<(u64, f64)> = None;
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                if let Some(&nid) = by_pos.get(&(c.gx + dx, c.gz + dz)) {
                    let nv = potential(self, nid, next.get(&nid).copied().unwrap_or(0.0));
                    if best.map(|(_, bv)| nv < bv).unwrap_or(true) { best = Some((nid, nv)); }
                }
            }
            match best {
                Some((nid, _)) => { *next.entry(nid).or_insert(0.0) += to_neighbor; }
                None => { self.ground_charge += to_neighbor; }
            }
            let heat_mj = (discharge * v).abs() * 0.002;
            sparks.push((cid, heat_mj, v));
        }
        for (cid, q) in &next { self.set_charge(EntityId(*cid), *q); }
        for (cid, heat_mj, v) in sparks {
            let cell_id = EntityId(cid);
            if heat_mj > 0.0 {
                if let Some(mut c) = self.cell(cell_id) { c.heat += heat_mj; self.set_cell(cell_id, c); }
            }
            let shock = (v.abs() / 400.0).clamp(0.0, 0.4);
            if shock > 0.0 {
                for (oid, org) in self.organisms() {
                    if org.cell == cid {
                        let mut o = org; o.sick = (o.sick + shock).min(1.0); self.set_organism(oid, o);
                    }
                }
                let mut shock_effects: Vec<Effect> = Vec::new();
                let mut shock_actors: Vec<u64> = Vec::new();
                for (aid, a) in self.agents() {
                    let pos = self.position(aid).unwrap_or([0.0, 0.0, 0.0]);
                    if (pos[0].round() as i32, pos[2].round() as i32) == (cell_of[&cid].gx, cell_of[&cid].gz) {
                        let _ = a;
                        shock_effects.push(Effect::Injure { target: aid, kind: "nerve".to_string(), amount: shock });
                        shock_effects.push(Effect::Injure { target: aid, kind: "burn".to_string(), amount: shock * 0.5 });
                        shock_actors.push(aid.0);
                    }
                }
                if !shock_effects.is_empty() {
                    let _ = self.commit_effects(&shock_effects, "shock", "electric shock from breakdown", shock_actors);
                }
            }
            let _ = self.events.push(tick, vec![cid], "spark",
                &format!("electric breakdown at ({},{}) potential {:.1}", cell_of[&cid].gx, cell_of[&cid].gz, v), None);
        }
    }

    /// Residue diffusion (conserved, neighbours share) + slow decay to waste.
    pub fn tick_residue(&mut self, dt: f64) {
        if self.residue.is_empty() { return; }
        let cells: Vec<(EntityId, TerrainCell)> = self.cells();
        let mut by_pos: BTreeMap<(i32, i32), u64> = BTreeMap::new();
        for (id, c) in &cells { by_pos.insert((c.gx, c.gz), id.0); }
        let start = self.residue.clone();
        let mut next = start.clone();
        for (cid, amounts) in &start {
            let c = match cells.iter().find(|(id, _)| id.0 == *cid) { Some((_, c)) => *c, None => continue };
            let mut neigh: Vec<u64> = Vec::new();
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                if let Some(&nid) = by_pos.get(&(c.gx + dx, c.gz + dz)) { neigh.push(nid); }
            }
            if neigh.is_empty() { continue; }
            for ch in 0..CHANNEL_COUNT {
                let amt = amounts[ch];
                if amt <= 0.0 { continue; }
                let total_out = amt * 0.05 * dt * (neigh.len() as f64 / 4.0);
                next.get_mut(cid).unwrap()[ch] -= total_out;
                let share = total_out / neigh.len() as f64;
                for nid in &neigh { next.entry(*nid).or_insert([0.0; CHANNEL_COUNT])[ch] += share; }
            }
        }
        // Decay: dissipated residue is counted as waste (ledger stays exact).
        let decay = 0.999f64.powf(dt);
        let mut pruned: BTreeMap<u64, [f64; CHANNEL_COUNT]> = BTreeMap::new();
        for (cid, amounts) in next.iter_mut() {
            for ch in 0..CHANNEL_COUNT {
                let before = amounts[ch];
                amounts[ch] = (before * decay).max(0.0);
                self.flux_waste += before - amounts[ch];
            }
            if amounts.iter().any(|v| *v > 1e-12) { pruned.insert(*cid, *amounts); }
        }
        self.residue = pruned;
    }

    /// Belief adoption/spread at gatherings (shrines, markets, schools).
    /// Beliefs affect behaviour and events; they never rewrite physical law.
    pub fn tick_beliefs(&mut self, dt: f64) {
        if self.lore.is_empty() { return; }
        let tick = self.clock.tick;
        // Decay all confidences slightly; prune near-zero.
        {
            let keys: Vec<(u64, String)> = self.beliefs.keys().cloned().collect();
            for k in keys {
                let v = self.beliefs.get(&k).copied().unwrap_or(0.0) * 0.999f64.powf(dt);
                if v < 0.01 { self.beliefs.remove(&k); } else { self.beliefs.insert(k, v); }
            }
        }
        let mut gatherings: Vec<[f64; 3]> = Vec::new();
        for (id, _) in self.shrines() { if let Some(pos) = self.position(id) { gatherings.push(pos); } }
        for (id, _) in self.markets() { if let Some(pos) = self.position(id) { gatherings.push(pos); } }
        for (id, _) in self.schools() { if let Some(pos) = self.position(id) { gatherings.push(pos); } }
        let agents = self.agents();
        for (gi, gpos) in gatherings.iter().enumerate() {
            let present: Vec<EntityId> = agents.iter()
                .filter(|(aid, _)| self.position(*aid).map(|pos| {
                    let dx = pos[0] - gpos[0]; let dz = pos[2] - gpos[2];
                    dx * dx + dz * dz <= 4.0
                }).unwrap_or(false))
                .map(|(aid, _)| *aid).collect();
            if present.len() < 2 { continue; }
            let mut rng = self.rng.fork(&format!("belief-{}-{}", tick, gi));
            // Adoption: seeded chance to pick up a lore item.
            for aid in &present {
                if rng.next_f64() < 0.05 * dt.min(1.0) {
                    let idx = (rng.next_f64() * self.lore.len() as f64) as usize;
                    let lore = self.lore[idx.min(self.lore.len() - 1)].clone();
                    let was = self.belief_of(*aid, &lore.id);
                    let conf = (lore.confidence_seed + rng.next_f64() * 0.3).clamp(0.0, 1.0).max(was);
                    self.set_belief(*aid, &lore.id, conf);
                    if was == 0.0 {
                        let _ = self.events.push(tick, vec![aid.0], "belief_adopted",
                            &format!("villager heard: {}", lore.title), None);
                    }
                }
            }
            // Spread: strongest holder in the gathering is the source.
            let mut best: Vec<(String, f64)> = Vec::new();
            for aid in &present {
                for ((holder, lore_id), conf) in self.beliefs.clone().iter() {
                    if *holder == aid.0 {
                        match best.iter_mut().find(|(id, _)| id == lore_id) {
                            Some(slot) => { if *conf > slot.1 { slot.1 = *conf; } }
                            None => best.push((lore_id.clone(), *conf)),
                        }
                    }
                }
            }
            for aid in &present {
                for (lore_id, conf) in &best {
                    let cur = self.belief_of(*aid, lore_id);
                    let target = conf * 0.8;
                    if target > cur {
                        let nv = (cur + (target - cur) * 0.05 * dt.min(1.0)).min(target);
                        self.set_belief(*aid, lore_id, nv);
                    }
                }
            }
        }
    }

    /// True when an agent strongly holds any taboo/omen lore (caution hook:
    /// halves sickening chance while standing on polluted ground).
    pub fn is_cautious(&self, agent: EntityId) -> bool {
        let kinds: BTreeMap<&str, &str> = self.lore.iter().map(|l| (l.id.as_str(), l.kind.as_str())).collect();
        self.beliefs.iter().any(|((aid, lore_id), conf)| {
            *aid == agent.0 && *conf > 0.6 && matches!(kinds.get(lore_id.as_str()), Some(&"taboo" | &"omen"))
        })
    }

    pub fn tick_terrain(&mut self, dt: f64) {
        self.tick_parcel_water(dt);
        let flows = self.flow_water(dt);
        self.erode(&flows);
        self.decay_pollution(dt);
        self.tick_cell_chemistry(dt);
        // Stored light fades (torches burn down, spell glows die).
        let fade = 0.8f64.powf(dt);
        for (id, c) in self.cells() {
            if c.glow > 0.0 || (c.time_scale - 1.0).abs() > 1e-9 {
                let mut c2 = c;
                c2.glow *= fade;
                if c2.glow < 1e-6 { c2.glow = 0.0; }
                c2.time_scale += (1.0 - c2.time_scale) * (0.02 * dt).min(1.0);
                self.set_cell(id, c2);
            }
        }
        self.check_slope_failures();
    }

    pub fn species_def(&self, id: u8) -> SpeciesDef {
        self.species.iter().find(|d| d.id == id).cloned().unwrap_or_else(SpeciesDef::plant)
    }

    /// Merge a species JSON array ([{"id":0, ...}, ...]) into the species
    /// table: known ids override the named fields, new ids start from the
    /// plant defaults. Unknown field names are ignored.
    pub fn apply_species_array(&mut self, arr: &[serde_json::Value]) -> Result<(), String> {
        for e in arr {
            let id = e.get("id").and_then(|x| x.as_u64()).ok_or("species entry missing id")? as u8;
            if let Some(def) = self.species.iter_mut().find(|d| d.id == id) {
                def.apply_json(e)?;
            } else {
                // New species: inherit from its declared parent (or plant).
                let parent_id = e.get("parent").and_then(|x| x.as_u64()).unwrap_or(0) as u8;
                let mut def = self.species.iter().find(|d| d.id == parent_id).cloned().unwrap_or_else(SpeciesDef::plant);
                def.id = id;
                def.parent = parent_id;
                def.apply_json(e)?;
                self.species.push(def);
            }
        }
        Ok(())
    }

    /// Load species parameters from a {"species": [...]} JSON document.
    pub fn load_species_json(&mut self, text: &str) -> Result<(), String> {
        let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let arr = v.get("species").and_then(|x| x.as_array()).ok_or("species file: missing species array")?;
        for e in arr {
            let id = e.get("id").and_then(|x| x.as_u64()).ok_or("species entry missing id")? as u8;
            let _name = e.get("name").and_then(|x| x.as_str()).ok_or(format!("species {} missing name", id))?;
            let _ = id;
            let _ = _name;
        }
        self.apply_species_array(arr)
    }

    /// Load disorders data from data/disorders.json
    pub fn load_disorders_json(&mut self, text: &str) -> Result<(), String> {
        let data: DisordersData = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if data.schema_version != 1 {
            return Err(format!("disorders.json: unsupported schema_version {}", data.schema_version));
        }
        self.disorders_data = Some(data);
        Ok(())
    }

    /// Load dialogue trees from a {"dialogues": [...]} JSON document.
    pub fn load_dialogue_json(&mut self, text: &str) -> Result<(), String> {
        let data: DialogueData = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if data.schema_version != 1 {
            return Err(format!("dialogue.json: unsupported schema_version {}", data.schema_version));
        }
        self.dialogue_data = Some(data);
        Ok(())
    }

    /// Load skill tree data from a {"skills": [...]} JSON document.
    pub fn load_skill_tree_json(&mut self, text: &str) -> Result<(), String> {
        let data: SkillTreeData = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if data.schema_version != 1 {
            return Err(format!("skill_tree.json: unsupported schema_version {}", data.schema_version));
        }
        self.skill_tree_data = Some(data);
        Ok(())
    }

    /// Start a dialogue with an agent. Returns the first node's text and available responses.
    pub fn dialogue_start(&mut self, entity_id: u64, dialogue_id: &str) -> Result<serde_json::Value, String> {
        let Some(data) = &self.dialogue_data else {
            return Err("dialogue_start: no dialogue data loaded".into());
        };
        let tree = data.dialogues.iter().find(|d| d.id == dialogue_id)
            .ok_or_else(|| format!("dialogue_start: dialogue '{dialogue_id}' not found"))?;
        let node = tree.nodes.iter().find(|n| n.id == tree.start_node)
            .ok_or_else(|| format!("dialogue_start: start node '{}' not found", tree.start_node))?;
        let responses: Vec<serde_json::Value> = node.responses.iter().map(|r| {
            serde_json::json!({ "id": r.id, "text": r.text, "next_node": r.next_node })
        }).collect();
        self.dialogue_sessions.insert(entity_id, DialogueState {
            dialogue_id: Some(dialogue_id.to_string()),
            current_node: Some(tree.start_node.clone()),
            history: vec![("npc".into(), node.text.clone())],
        });
        Ok(serde_json::json!({
            "dialogue_id": dialogue_id,
            "node": tree.start_node,
            "speaker": node.speaker,
            "text": node.text,
            "responses": responses,
        }))
    }

    /// Respond to the current dialogue node. Returns the next node's text and responses, or null if dialogue ended.
    pub fn dialogue_respond(&mut self, entity_id: u64, response_id: &str) -> Result<Option<serde_json::Value>, String> {
        let Some(data) = &self.dialogue_data else {
            return Err("dialogue_respond: no dialogue data loaded".into());
        };
        let Some(state) = self.dialogue_sessions.get_mut(&entity_id) else {
            return Err("dialogue_respond: no active dialogue session".into());
        };
        let dialogue_id = state.dialogue_id.as_deref().ok_or("dialogue_respond: no dialogue id")?;
        let tree = data.dialogues.iter().find(|d| d.id == dialogue_id)
            .ok_or_else(|| format!("dialogue_respond: dialogue '{dialogue_id}' not found"))?;
        let current_id = state.current_node.as_deref().ok_or("dialogue_respond: no current node")?;
        let node = tree.nodes.iter().find(|n| n.id == current_id)
            .ok_or_else(|| format!("dialogue_respond: node '{current_id}' not found"))?;
        let response = node.responses.iter().find(|r| r.id == response_id)
            .ok_or_else(|| format!("dialogue_respond: response '{response_id}' not found in node '{current_id}'"))?;
        // Record player response in history
        state.history.push(("player".into(), response.text.clone()));
        // Transition to next node
        if let Some(next_id) = &response.next_node {
            let next_node = tree.nodes.iter().find(|n| n.id == *next_id)
                .ok_or_else(|| format!("dialogue_respond: next node '{next_id}' not found"))?;
            state.current_node = Some(next_id.clone());
            state.history.push(("npc".into(), next_node.text.clone()));
            let responses: Vec<serde_json::Value> = next_node.responses.iter().map(|r| {
                serde_json::json!({ "id": r.id, "text": r.text, "next_node": r.next_node })
            }).collect();
            Ok(Some(serde_json::json!({
                "dialogue_id": dialogue_id,
                "node": next_id,
                "speaker": next_node.speaker,
                "text": next_node.text,
                "responses": responses,
            })))
        } else {
            // Dialogue ended
            state.current_node = None;
            Ok(None)
        }
    }

    /// Get the current dialogue node for an entity (for UI refresh).
    pub fn dialogue_current(&self, entity_id: u64) -> Result<Option<serde_json::Value>, String> {
        let Some(data) = &self.dialogue_data else {
            return Err("dialogue_current: no dialogue data loaded".into());
        };
        let Some(state) = self.dialogue_sessions.get(&entity_id) else {
            return Ok(None);
        };
        let dialogue_id = state.dialogue_id.as_deref().ok_or("dialogue_current: no dialogue id")?;
        let tree = data.dialogues.iter().find(|d| d.id == dialogue_id)
            .ok_or_else(|| format!("dialogue_current: dialogue '{dialogue_id}' not found"))?;
        let current_id = state.current_node.as_deref()
            .ok_or_else(|| "dialogue_current: no current node".to_string())?;
        let node = tree.nodes.iter().find(|n| n.id == current_id)
            .ok_or_else(|| format!("dialogue_current: node '{current_id}' not found"))?;
        let responses: Vec<serde_json::Value> = node.responses.iter().map(|r| {
            serde_json::json!({ "id": r.id, "text": r.text, "next_node": r.next_node })
        }).collect();
        Ok(Some(serde_json::json!({
            "dialogue_id": dialogue_id,
            "node": current_id,
            "speaker": node.speaker,
            "text": node.text,
            "responses": responses,
            "history": state.history.iter().map(|(s, t)| serde_json::json!({ "speaker": s, "text": t })).collect::<Vec<_>>(),
        })))
    }

    pub fn material_def(&self, id: u8) -> MaterialDef {
        self.materials.iter().find(|d| d.id == id).cloned()
            .unwrap_or_else(|| MaterialDef::defaults().into_iter().find(|d| d.id == id).unwrap_or_else(|| MaterialDef::mk(id, "unknown", 1000.0, 900.0, 0.5, 1.2, 0.0, 10.0)))
    }

    pub fn apply_materials_array(&mut self, arr: &[serde_json::Value]) -> Result<(), String> {
        for e in arr {
            let id = e.get("id").and_then(|x| x.as_u64()).ok_or("material entry missing id")? as u8;
            if let Some(def) = self.materials.iter_mut().find(|d| d.id == id) {
                def.apply_json(e)?;
            } else {
                let mut def = MaterialDef::mk(id, "material", 1200.0, 900.0, 0.5, 1.2, 0.0, 10.0);
                def.apply_json(e)?;
                self.materials.push(def);
            }
        }
        Ok(())
    }

    pub fn load_materials_json(&mut self, text: &str) -> Result<(), String> {
        let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let arr = v.get("materials").and_then(|x| x.as_array()).ok_or("materials file: missing materials array")?;
        self.apply_materials_array(arr)
    }

    fn erodibility(&self, material: u8) -> f64 { self.material_def(material).erodibility }
    fn stable_slope(&self, material: u8) -> f64 { self.material_def(material).stable_slope }

    pub fn spawn_organism(&mut self, cell_id: EntityId, species: u8, biomass: f64, energy: f64) -> Result<EntityId, String> {
        let cell = self.cell(cell_id).ok_or("spawn_organism: unknown cell")?;
        let mut pos = self.position(cell_id).unwrap_or([cell.gx as f64, cell.ground_h, cell.gz as f64]);
        pos[1] += 0.05;
        let id = self.spawn_pose(pos, QUAT_IDENTITY);
        self.ecs.entity_from_id(id.0).set(Organism { species, biomass, energy, cell: cell_id.0, age: 0.0, sick: 0.0 });
        Ok(id)
    }
    pub fn organism(&self, id: EntityId) -> Option<Organism> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Organism>(|o| *o)
    }
    pub fn set_organism(&mut self, id: EntityId, org: Organism) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(org); }
    }
    /// All organisms, sorted by entity id.
    pub fn organisms(&self) -> Vec<(EntityId, Organism)> {
        let mut out = Vec::new();
        self.ecs.query::<&Organism>().build().each_entity(|e, o| {
            out.push((EntityId(*e.id()), *o));
        });
        out.sort_by_key(|(id, _)| id.0);
        out
    }

    /// One biology tick (dt in game-time units, 1.0 = one standard tick).
    /// Plants assimilate from their cell; grazers eat plants on their cell;
    /// surplus energy grows biomass; starvation kills -> detritus + event
    /// whose cause is the cell's last disturbance (dump, dig, ...).
    pub fn tick_biology(&mut self, dt: f64) {
        self.biology_tick += 1;
        let mut cells: BTreeMap<u64, TerrainCell> = self.cells().into_iter().map(|(id, c)| (id.0, c)).collect();
        let mut orgs: BTreeMap<u64, Organism> = self.organisms().into_iter().map(|(id, o)| (id.0, o)).collect();
        let defs: BTreeMap<u8, SpeciesDef> = self.species.iter().map(|d| (d.id, d.clone())).collect();
        let mut by_pos: BTreeMap<(i32, i32), u64> = BTreeMap::new();
        for (raw, c) in &cells { by_pos.insert((c.gx, c.gz), *raw); }
        let det_start: BTreeMap<u64, f64> = cells.iter().map(|(id, c)| (*id, c.detritus)).collect();
        // Read-only snapshot for habitat scoring (the per-organism loop
        // mutably borrows cells, so scoring reads go through this clone).
        let read_cells: BTreeMap<u64, TerrainCell> = cells.clone();
        // Soil mineralisation: detritus slowly becomes the nutrient pool
        // producers feed on (20% lost to the wider cycle).
        for (_, c) in cells.iter_mut() {
            let conv = (c.detritus * 0.02 * dt).min(c.detritus);
            c.detritus -= conv;
            c.nutrients += conv * 0.8;
        }
        // Fruit parcels by cell (grazer dispersal feeding below).
        let mut fruit_by_cell: BTreeMap<u64, Vec<EntityId>> = BTreeMap::new();
        for (pid, ppos, _) in self.parcels() {
            let pname = self.name_overrides.get(&pid.0).map(|s| s.as_str()).unwrap_or("");
            if pname.starts_with("Fruit:") {
                let (cgx, cgz) = (ppos[0].round() as i32, ppos[2].round() as i32);
                if let Some(&cid) = by_pos.get(&(cgx, cgz)) { fruit_by_cell.entry(cid).or_default().push(pid); }
            }
        }
        let mut last_biter: BTreeMap<u64, u64> = BTreeMap::new();
        let mut deaths: Vec<(u64, Organism, Option<u64>)> = Vec::new();
        let mut infection_events: Vec<u64> = Vec::new();
        // Movement/foraging: roaming diets (grazer 1, predator 3,
        // small creature 5) step toward the nearest prey-diet cell when
        // their own cell has no food. Cadence from species roam_rate
        // (steps per tick), override-aware.
        {
            let mover_ids: Vec<u64> = orgs.iter()
                .filter(|(_, o)| {
                    let d = defs.get(&o.species);
                    matches!(d.map(|d| d.diet), Some(1) | Some(3) | Some(5))
                })
                .map(|(id, _)| *id).collect();
            for mid in mover_ids {
                let (my_cell, prey_diet) = {
                    let o = &orgs[&mid];
                    let diet = defs.get(&o.species).map(|d| d.diet).unwrap_or(1);
                    (o.cell, if diet == 3 { 1u8 } else { 0u8 })
                };
                let diet_of = |sp: u8| defs.get(&sp).map(|d| d.diet).unwrap_or(255);
                let has_food = orgs.values().any(|o| o.cell == my_cell && diet_of(o.species) == prey_diet && o.biomass > 0.05);
                if has_food { continue; }
                let mo = &orgs[&mid];
                let def = defs.get(&mo.species).cloned().unwrap_or_else(SpeciesDef::grazer);
                let hungry = mo.energy < def.reserve_fraction * mo.biomass;
                let roam = self.organism_overrides.get(&(mid, "roam_rate".to_string())).copied().unwrap_or(def.roam_rate);
                let roam = if roam > 0.0 { roam } else { 0.2 };
                // Steps land on the roam period boundaries (1/roam ticks),
                // same feel as the legacy every-5-ticks grazer wander.
                let period = 1.0 / roam;
                let step_now = (mo.age % period) < dt;
                // Nocturnal/diurnal activity phase (1000-tick day).
                let phase = ((self.clock.tick % 1000) as f64) / 1000.0;
                if def.tags.iter().any(|t| t == "nocturnal") && phase < 0.5 { continue; }
                if def.tags.iter().any(|t| t == "diurnal") && phase >= 0.5 { continue; }
                if !hungry || !step_now { continue; }
                let Some(my) = cells.get(&my_cell).copied() else { continue };
                let mut best: Option<(i32, u64)> = None;
                for o in orgs.values() {
                    if diet_of(o.species) != prey_diet || o.biomass <= 0.05 || o.cell == my_cell { continue; }
                    let Some(tc) = cells.get(&o.cell) else { continue };
                    let d = (tc.gx - my.gx).abs() + (tc.gz - my.gz).abs();
                    if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, o.cell)); }
                }
                let mut dest: Option<u64> = best.map(|(_, c)| c);
                if dest.is_none() {
                    // No prey reachable: full-detail movers seek a mate when
                    // breed-ready, else drift to a better habitat cell.
                    let mdetail = self.organism_overrides.get(&(mid, "detail".to_string())).copied().unwrap_or(def.detail_level as f64);
                    if mdetail >= 1.5 {
                        let breed_ready = def.breed_biomass > 0.0 && mo.biomass >= def.breed_biomass
                            && mo.energy > def.reserve_fraction * mo.biomass;
                        if breed_ready {
                            let mut mate_best: Option<(i32, u64)> = None;
                            for o in orgs.values() {
                                if o.species != mo.species || o.biomass <= 0.05 || o.cell == my_cell { continue; }
                                let Some(tc) = cells.get(&o.cell) else { continue };
                                let d = (tc.gx - my.gx).abs() + (tc.gz - my.gz).abs();
                                if mate_best.map(|(bd, _)| d < bd).unwrap_or(true) { mate_best = Some((d, o.cell)); }
                            }
                            dest = mate_best.map(|(_, c)| c);
                        }
                        if dest.is_none() {
                            // Habitat drift: step to the best-scoring neighbour
                            // when it beats the current cell for this species.
                            let cur_score = def.habitat_score(&my);
                            let mut hab_best: Option<(f64, u64)> = None;
                            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                                if let Some(&ncid) = by_pos.get(&(my.gx + dx, my.gz + dz)) {
                                    if let Some(nc) = cells.get(&ncid) {
                                        let s = def.habitat_score(nc);
                                        if hab_best.map(|(bs, _)| s > bs).unwrap_or(true) { hab_best = Some((s, ncid)); }
                                    }
                                }
                            }
                            if let Some((bs, ncid)) = hab_best {
                                if bs > cur_score + 0.05 { dest = Some(ncid); }
                            }
                        }
                    }
                }
                if let Some(target_raw) = dest {
                    let tc = cells[&target_raw];
                    let step_gx = my.gx + (tc.gx - my.gx).signum();
                    let step_gz = my.gz + (tc.gz - my.gz).signum();
                    if let Some(&ncid) = by_pos.get(&(step_gx, step_gz)) {
                        let nc = cells[&ncid];
                        orgs.get_mut(&mid).unwrap().cell = ncid;
                        self.set_position(EntityId(mid), [nc.gx as f64, nc.ground_h + 0.05, nc.gz as f64]);
                    }
                }
            }
        }
        // (parent raw id, cell raw id, species, biomass, energy)
        let mut births: Vec<(u64, u64, u8, f64, f64)> = Vec::new();
        // (parent raw, cell raw, species) for egg-layer reproduction.
        let mut egg_births: Vec<(u64, u64, u8)> = Vec::new();
        let ids: Vec<u64> = orgs.keys().copied().collect();
        for oid in ids {
            let mut org = orgs[&oid];
            let Some(cell) = cells.get_mut(&org.cell) else { continue };
            let mut def = defs.get(&org.species).cloned().unwrap_or_else(SpeciesDef::plant);
            // Per-instance overrides (organism_set) layer over species.
            for (field, slot) in [
                ("assim_rate", &mut def.assim_rate),
                ("maint_rate", &mut def.maint_rate),
                ("lifespan", &mut def.lifespan),
                ("seed_cost", &mut def.seed_cost),
                ("pollution_coeff", &mut def.pollution_coeff),
                ("roam_rate", &mut def.roam_rate),
            ] {
                if let Some(v) = self.organism_overrides.get(&(oid, field.to_string())) { *slot = *v; }
            }
            let size_mul = self.organism_overrides.get(&(oid, "size_mul".to_string())).copied().unwrap_or(1.0);
            let ont_detail = self.organism_overrides.get(&(oid, "detail".to_string())).copied().unwrap_or(def.detail_level as f64);
            let ont_behavior = self.organism_overrides.get(&(oid, "behavior".to_string())).copied().unwrap_or(def.behavior_mode as f64);
            if ont_detail < 0.5 || ont_behavior == 1.0 {
                // Ambient detail: ageing + lifespan death only (near-zero
                // cost — the anti-bloat setting for background life).
                org.age += dt;
                if def.lifespan > 0.0 && org.age > def.lifespan {
                    let cause = if cell.last_event != u64::MAX { Some(cell.last_event) } else { None };
                    cell.detritus += org.biomass.max(0.0);
                    deaths.push((oid, org, cause));
                    orgs.remove(&oid);
                } else {
                    orgs.insert(oid, org);
                }
                continue;
            }
            org.age += dt;
            // Senescence: last 15% of life — maintenance up, growth down.
            let senescence = if def.lifespan > 0.0 && org.age > def.lifespan * 0.85 {
                ((org.age - def.lifespan * 0.85) / (def.lifespan * 0.15)).clamp(0.0, 1.0)
            } else { 0.0 };
            let maint_cost = def.maint_rate * org.biomass.max(0.0).powf(if def.maint_exponent > 0.0 { def.maint_exponent } else { 1.0 }) * (1.0 + senescence);
            // Infection: polluted cells sicken, clean ground heals.
            // Immunity scales accumulation; undead/spirits don't sicken.
            let sick_before = org.sick;
            let imm = def.immunity.clamp(0.0, 1.0);
            let is_undead = def.tags.iter().any(|t| t == "undead" || t == "spirit");
            if is_undead { org.sick = (org.sick - 0.05 * dt).max(0.0); }
            else if cell.pollution > 0.3 { org.sick = (org.sick + 0.05 * dt * (1.0 - imm)).min(1.0); }
            else { org.sick = (org.sick - 0.02 * dt * (1.0 + imm)).max(0.0); }
            if sick_before < 0.5 && org.sick >= 0.5 { infection_events.push(oid); }
            // Senescence: very old animals die into detritus.
            if def.lifespan > 0.0 && org.age > def.lifespan {
                let cause = if cell.last_event != u64::MAX { Some(cell.last_event) } else { None };
                cell.detritus += org.biomass.max(0.0);
                deaths.push((oid, org, cause));
                orgs.remove(&oid);
                continue;
            }
            if def.diet == 0 {
                let wf = cell.water.min(1.0);
                // Mutualism: detritivores (fungi/bacteria) on the same cell
                // mineralise nutrients shared with the producer.
                let fungi_bio: f64 = orgs.values().filter(|o| o.cell == org.cell && defs.get(&o.species).map(|d| d.diet == 2).unwrap_or(false)).map(|o| o.biomass).sum();
                let nf = (1.0 + def.nutrient_boost * cell.detritus.min(def.nutrient_cap)) * (1.0 + def.nutrient_boost * cell.nutrients.min(def.nutrient_cap) * 0.5) * (1.0 + (fungi_bio * 0.15).min(1.0));
                let harm = 1.0 / (1.0 + def.pollution_coeff * cell.pollution);
                let intake = def.assim_rate * dt * cell.time_scale * wf * nf * harm * def.habitat_factor(cell) * (1.0 - org.sick * 0.7);
                let wanted = intake * def.water_use_ratio;
                let used = cell.water.min(wanted);
                cell.water -= used;
                let energy_in = if wanted > 0.0 { intake * (used / wanted) } else { 0.0 };
                let nutr = cell.detritus.min(energy_in * def.nutrient_use_ratio);
                cell.detritus -= nutr;
                org.energy += energy_in - maint_cost * dt;
            } else if def.diet == 2 {
                // detritivores (fungi, bacteria) decompose detritus into energy
                let bite = cell.detritus.min((0.2 * dt + 0.05) * (1.0 - org.sick * 0.5));
                cell.detritus -= bite;
                // Mutualism return: living producers leak sugars to detritivores.
                let plant_bio: f64 = orgs.values().filter(|o| o.cell == org.cell && defs.get(&o.species).map(|d| d.diet == 0).unwrap_or(false)).map(|o| o.biomass).sum();
                org.energy += bite * def.assim_efficiency + plant_bio * 0.004 * dt - maint_cost * dt;
            } else if def.diet == 4 {
                // Virus: drains a host organism on the same cell (energy ->
                // sick -> replication); without a host it starves fast.
                let host_id = orgs.iter()
                    .filter(|(_, o)| o.cell == org.cell && o.species != org.species)
                    .map(|(hid, _)| *hid)
                    .min();
                if let Some(hid) = host_id {
                    let host_imm = defs.get(&orgs[&hid].species).map(|d| d.immunity.clamp(0.0, 1.0)).unwrap_or(0.0);
                    let drain = (orgs[&hid].energy.max(0.0) * def.bite_fraction * dt * (1.0 - host_imm)).min(def.bite_cap * dt);
                    if drain > 0.0 {
                        orgs.get_mut(&hid).unwrap().energy -= drain;
                        let host = orgs.get_mut(&hid).unwrap();
                        host.sick = (host.sick + 0.08 * dt).min(1.0);
                        org.energy += drain * def.assim_efficiency - maint_cost * dt;
                    } else {
                        org.energy -= maint_cost * dt;
                    }
                } else {
                    org.energy -= maint_cost * dt * 3.0;
                }
            } else {
                // grazer (1) / small creature (5) bite producers (diet 0);
                // predator (3) bites grazers (diet 1) — same cell
                let cell_id = org.cell;
                let prey_diet: u8 = if def.diet == 3 { 1 } else { 0 };
                let prey_ids: Vec<u64> = orgs.iter()
                    .filter(|(_, o)| o.cell == cell_id && defs.get(&o.species).map(|d| d.diet == prey_diet).unwrap_or(false))
                    .map(|(pid, _)| *pid).collect();
                // Competition: same-species neighbours on the cell split
                // the available prey (bite diluted per competitor).
                let competitors = orgs.values().filter(|o| o.cell == cell_id && o.species == org.species).count().saturating_sub(1) as f64;
                let comp_factor = 1.0 / (1.0 + 0.3 * competitors * (1.0 + def.aggression));
                let mut intake = 0.0f64;
                for pid in prey_ids {
                    let prey_bio = orgs[&pid].biomass;
                    let mut bite = (prey_bio * def.bite_fraction).min(def.bite_cap * dt) * comp_factor;
                    // Predators finish small prey outright — purely
                    // fractional bites would leave an eternal stunted
                    // equilibrium instead of a kill.
                    if def.diet == 3 && prey_bio < 0.35 {
                        bite = prey_bio.min(def.bite_cap * dt) * comp_factor;
                    }
                    if bite > 0.0 {
                        orgs.get_mut(&pid).unwrap().biomass -= bite;
                        intake += bite * def.assim_efficiency;
                        last_biter.insert(pid, oid);
                        // Defensive counter-bite when predators attack large herbivores/livestock/dogs
                        let prey_sp = orgs[&pid].species;
                        let prey_agg = defs.get(&prey_sp).map(|d| d.aggression).unwrap_or(0.0);
                        let prey_bio_now = orgs[&pid].biomass;
                        if def.diet == 3 && (prey_bio_now >= 2.5 || prey_agg >= 0.25) {
                            let counter = (prey_bio_now * 0.06 + prey_agg * 0.25).min(0.35 * dt);
                            if let Some(attacker) = orgs.get_mut(&oid) {
                                attacker.biomass = (attacker.biomass - counter * 0.4).max(0.05);
                                attacker.energy -= counter;
                            }
                            let _ = self.events.push(self.clock.tick, vec![oid, pid], "animal_fight",
                                "predator clashed with defending animal", None);
                        }
                    }
                }
                // Territorial & inter-species animal fights (dog vs predator, cat vs rat, rival predators)
                if def.diet == 3 || def.name == "dog" || def.name == "cat" {
                    let rival_opt = orgs.iter()
                        .find(|(rid, r)| {
                            **rid != oid && r.cell == cell_id && (
                                (def.name == "cat" && defs.get(&r.species).map(|d| d.name == "rat").unwrap_or(false)) ||
                                (def.name == "dog" && defs.get(&r.species).map(|d| d.name == "predator").unwrap_or(false)) ||
                                (def.name == "predator" && defs.get(&r.species).map(|d| d.name == "dog" || (d.name == "predator" && d.aggression >= 0.8)).unwrap_or(false))
                            )
                        })
                        .map(|(rid, _)| *rid);
                    if let Some(rid) = rival_opt {
                        let dmg = (0.12 + def.aggression * 0.25) * dt;
                        if let Some(riv) = orgs.get_mut(&rid) {
                            riv.biomass = (riv.biomass - dmg * 0.5).max(0.01);
                            riv.energy -= dmg;
                        }
                        org.energy -= dmg * 0.45;
                        last_biter.insert(rid, oid);
                        let _ = self.events.push(self.clock.tick, vec![oid, rid], "animal_fight",
                            &format!("{} fought rival animal", def.name), None);
                    }
                }
                // Fruit fallback: eat fallen fruit in this cell (dispersal).
                if intake <= 0.0 {
                    if let Some(fruits) = fruit_by_cell.get(&cell_id) {
                        for fid in fruits.iter().copied() {
                            let Some(mut fp) = self.parcel(fid) else { continue };
                            if fp.fuel <= 0.01 { continue; }
                            let eat = fp.fuel.min(def.bite_cap * dt * def.appetite.max(0.1));
                            fp.fuel -= eat;
                            fp.mass = (fp.mass - eat * 0.3).max(0.01);
                            self.set_parcel(fid, fp);
                            intake += eat * def.assim_efficiency;
                            // Seed dispersal: germination roll in the eater's cell.
                            let sp_id = self.name_overrides.get(&fid.0).and_then(|n| n.strip_prefix("Fruit:")).and_then(|s| s.parse::<u8>().ok()).unwrap_or(0);
                            let seed_rate = defs.get(&sp_id).map(|d| d.seed_rate).unwrap_or(0.0);
                            if seed_rate > 0.0 && self.rng.next_f64() < seed_rate {
                                let _ = self.spawn_organism(EntityId(cell_id), sp_id, defs.get(&sp_id).map(|d| d.seedling_biomass).unwrap_or(0.2), defs.get(&sp_id).map(|d| d.seedling_energy).unwrap_or(0.1));
                            }
                            if fp.fuel <= 0.01 { self.despawn(fid); }
                            break;
                        }
                    }
                }
                let harm = 1.0 / (1.0 + def.pollution_coeff * cell.pollution);
                org.energy += intake * harm * def.appetite - maint_cost * dt;
            }
            // --- trait hooks: aura, aquatic stress, fruiting ---
            if def.aura_heat > 0.0 && ont_detail >= 0.5 { cell.heat += def.aura_heat * dt; }
            if def.tags.iter().any(|t| t == "aquatic") && cell.water < def.habitat_water_min && def.diet != 0 {
                org.energy -= 0.05 * dt;
            }
            if def.fruit_rate > 0.0 && ont_detail >= 0.5 && org.biomass >= def.seed_biomass * 1.5 {
                let period = 1.0 / def.fruit_rate;
                if (org.age % period) < dt {
                    if let Some(mut fpos) = self.position(EntityId(oid)) {
                        fpos[1] += def.mature_height_m.max(0.3) * 0.6;
                        let mut fruit = Parcel::sphere(0.12, 0.3, 0.8);
                        fruit.fuel = 1.0;
                        if let Ok(fid) = self.place_parcel(fpos, QUAT_IDENTITY, fruit) {
                            self.set_parcel_velocity(fid, [0.0, 0.0, 0.0]);
                            self.name_overrides.insert(fid.0, format!("Fruit:{}", org.species));
                        }
                    }
                }
            }
            if org.energy > def.reserve_fraction * org.biomass {
                let grow = (org.energy - def.reserve_fraction * org.biomass) * def.growth_frac * dt.min(1.0) * (1.0 - senescence * 0.7);
                org.biomass += grow * size_mul;
                org.energy -= grow;
            }
            // Reproduction when well-fed and big enough (DEB-lite):
            // plants seed into an empty neighbouring cell; grazers calve
            // on the spot. Costs are deducted from the parent.
            if def.diet == 0 && org.biomass >= def.seed_biomass && org.energy > def.reserve_fraction * org.biomass {
                let (gx, gz) = (cell.gx, cell.gz);
                // Seed toward the most suitable empty neighbour cell
                // (wet, clean, in-band temperature/pH for this species).
                let mut best_seed: Option<(f64, u64)> = None;
                for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    if let Some(&cid) = by_pos.get(&(gx + dx, gz + dz)) {
                        let occupied = orgs.values().any(|o| o.cell == cid && o.species == org.species);
                        if occupied { continue; }
                        if let Some(nc) = read_cells.get(&cid) {
                            let score = def.habitat_score(nc);
                            if best_seed.map(|(bs, _)| score > bs).unwrap_or(true) { best_seed = Some((score, cid)); }
                        }
                    }
                }
                if let Some((_, cid)) = best_seed {
                    // Pollination: producer kin sharing the parent cell
                    // boost seedling energy.
                    let kin = orgs.values().filter(|o| o.cell == org.cell && defs.get(&o.species).map(|d| d.diet == 0).unwrap_or(false)).count();
                    let seed_energy = def.seedling_energy * if kin >= 2 { 1.25 } else { 1.0 };
                    org.biomass -= def.seed_cost;
                    births.push((oid, cid, org.species, def.seedling_biomass, seed_energy));
                }
            } else if def.diet == 2 && org.biomass >= def.seed_biomass && org.energy > def.reserve_fraction * org.biomass {
                let (gx, gz) = (cell.gx, cell.gz);
                for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    if let Some(&cid) = by_pos.get(&(gx + dx, gz + dz)) {
                        let det = det_start.get(&cid).copied().unwrap_or(0.0);
                        let occupied = orgs.values().any(|o| o.cell == cid && o.species == org.species);
                        if !occupied && det > 0.15 {
                            org.biomass -= def.seed_cost;
                            births.push((oid, cid, org.species, def.seedling_biomass, def.seedling_energy));
                            break;
                        }
                    }
                }
            } else if def.diet == 4 && org.biomass >= def.seed_biomass && org.energy > def.reserve_fraction * org.biomass
                && orgs.values().any(|o| o.cell == org.cell && o.species != org.species) {
                // Virus replication inside the host's cell.
                org.biomass -= def.seed_cost;
                births.push((oid, org.cell, org.species, def.seedling_biomass, def.seedling_energy));
            } else if (def.diet == 1 || def.diet == 3 || def.diet == 5) && org.biomass >= def.breed_biomass && org.energy > def.breed_energy_min {
                org.biomass -= def.breed_cost_biomass;
                org.energy -= def.breed_cost_energy;
                if def.tags.iter().any(|t| t == "egg_layer") {
                    egg_births.push((oid, org.cell, org.species));
                } else {
                    births.push((oid, org.cell, org.species, def.offspring_biomass, def.offspring_energy));
                }
            }
            if is_undead && org.energy < 0.0 { org.energy = 0.0; }
            if org.energy < 0.0 {
                let cause = if cell.last_event != u64::MAX { Some(cell.last_event) } else { None };
                cell.detritus += org.biomass.max(0.0);
                deaths.push((oid, org, cause));
                orgs.remove(&oid);
            } else {
                orgs.insert(oid, org);
            }
        }
        // Producers eaten down to nothing — and any organism bitten to
        // nothing by a predator — die into detritus (with predation cause).
        let eaten_dead: Vec<u64> = orgs.iter()
            .filter(|(id, o)| o.biomass <= 0.01 && (defs.get(&o.species).map(|d| d.diet == 0).unwrap_or(false) || last_biter.contains_key(id)))
            .map(|(id, _)| *id).collect();
        for oid in eaten_dead {
            if let Some(org) = orgs.remove(&oid) {
                if let Some(cell) = cells.get_mut(&org.cell) {
                    cell.detritus += org.biomass.max(0.0);
                }
                // Predation link: the death carries its killer's event as cause.
                let cause = if let Some(pred) = last_biter.get(&oid).copied() {
                    let tick = self.clock.tick;
                    let prey_name = defs.get(&org.species).map(|d| d.name.clone()).unwrap_or_else(|| "organism".into());
                    let pred_name = defs.get(&orgs.get(&pred).map(|o| o.species).unwrap_or(255)).map(|d| d.name.clone()).unwrap_or_else(|| "predator".into());
                    self.events.push(tick, vec![pred, oid], "predation", &format!("{} ate {}", pred_name, prey_name), None).ok()
                } else { None };
                deaths.push((oid, org, cause));
            }
        }
        for (raw, c) in &cells {
            if read_cells.get(raw) != Some(c) {
                self.set_cell(EntityId(*raw), *c);
            }
        }
        for (raw, o) in &orgs { self.set_organism(EntityId(*raw), *o); }
        for oid in infection_events {
            let tick = self.clock.tick;
            let _ = self.events.push(tick, vec![oid], "infected", "organism sickened by polluted ground", None);
        }
        for (parent_raw, _cell_raw, species) in egg_births {
            let def = defs.get(&species).cloned().unwrap_or_else(SpeciesDef::plant);
            if let Some(mut pos) = self.position(EntityId(parent_raw)) {
                pos[1] += 0.1;
                let mut egg = Parcel::sphere(0.09, 0.3, 0.85);
                egg.fuel = def.offspring_energy.max(0.1);
                if let Ok(eid) = self.place_parcel(pos, QUAT_IDENTITY, egg) {
                    self.set_parcel_velocity(eid, [0.0, 0.0, 0.0]);
                    self.name_overrides.insert(eid.0, format!("Eggs:{}", species));
                    let delay = ((def.lifespan * 0.02) as u64).clamp(10, 300);
                    self.egg_hatches.insert(eid.0, self.biology_tick + delay);
                    let tick = self.clock.tick;
                    let _ = self.events.push(tick, vec![parent_raw, eid.0], "laid_eggs", &format!("{} laid eggs", def.name), None);
                }
            }
        }
        // Hatching: due eggs become offspring in their cell (eaten or
        // despawned eggs simply never hatch).
        let now_tick = self.biology_tick;
        let due_eggs: Vec<u64> = self.egg_hatches.iter().filter(|(_, t)| **t <= now_tick).map(|(k, _)| *k).collect();
        for eid_raw in due_eggs {
            self.egg_hatches.remove(&eid_raw);
            let eid = EntityId(eid_raw);
            let Some(pos) = self.position(eid) else { continue };
            let sp_id = self.name_overrides.get(&eid_raw).and_then(|n| n.strip_prefix("Eggs:")).and_then(|s| s.parse::<u8>().ok()).unwrap_or(255);
            if sp_id == 255 { continue; }
            let gx = pos[0].round() as i32;
            let gz = pos[2].round() as i32;
            if let Some(&cid) = by_pos.get(&(gx, gz)) {
                let def = defs.get(&sp_id).cloned().unwrap_or_else(SpeciesDef::plant);
                let spawned = self.spawn_organism(EntityId(cid), sp_id, def.offspring_biomass.max(0.05), def.offspring_energy.max(0.03));
                if let Ok(nid) = spawned {
                    let tick = self.clock.tick;
                    let _ = self.events.push(tick, vec![eid_raw, nid.0], "hatch", &format!("{} hatched", def.name), None);
                }
                self.despawn(eid);
            }
        }
        for (parent_raw, cell_raw, species, biomass, energy) in births {
            if let Ok(nid) = self.spawn_organism(EntityId(cell_raw), species, biomass, energy) {
                let tick = self.clock.tick;
                let name = defs.get(&species).map(|d| d.name.clone()).unwrap_or_else(|| "organism".into());
                let _ = self.events.push(tick, vec![parent_raw, nid.0], "birth",
                    &format!("{} born (biomass {:.2})", name, biomass), None);
            }
        }
        // ---- Agent (human) reproduction: pregnant agents give birth ----
        let pregnant_agents: Vec<u64> = self.agents()
            .iter()
            .filter(|(_, a)| a.pregnant && a.pregnancy_day >= PREGNANCY_TICKS)
            .map(|(id, _)| id.0)
            .collect();
        for aid_raw in pregnant_agents {
            let aid = EntityId(aid_raw);
            if let Some(mut mother) = self.agent(aid) {
                if mother.pregnancy_day < PREGNANCY_TICKS { continue; }
                let father_id = mother.partner_id;
                let father = self.agent(EntityId(father_id)).filter(|f| f.genetic_hash != u64::MAX);
                let genetic_hash = if let Some(f) = father {
                    // Mix parents' genetic hashes: XOR + shift for variety
                    (mother.genetic_hash.wrapping_add(f.genetic_hash)).wrapping_mul(0x9E37_79B9_7F4A_7C15)
                } else {
                    mother.genetic_hash.wrapping_add(0x1234_5678)
                };
                // Spawn baby at mother's home cell
                let home_cell = EntityId(mother.home_cell);
                if let Ok(baby_id) = self.spawn_agent(home_cell, 30.0, 80.0) {
                    let mut baby = self.agent(baby_id).expect("baby spawned");
                    baby.mother = aid.0;
                    baby.father = father_id;
                    baby.genetic_hash = genetic_hash;
                    baby.age = 0.0;
                    baby.job = JOB_NONE;
                    baby.goal = GOAL_IDLE;
                    baby.social_need = 40.0; // babies need care
                    baby.fear = 10.0;
                    baby.curiosity = 60.0;
                    self.set_agent(baby_id, baby);
                    // Reset mother's pregnancy
                    mother.pregnant = false;
                    mother.pregnancy_day = 0;
                    mother.partner_id = u64::MAX;
                    self.set_agent(aid, mother);
                    let tick = self.clock.tick;
                    let _ = self.events.push(tick, vec![aid.0, baby_id.0, father_id], "birth",
                        &format!("mother {} gave birth to baby {} (partner {})", aid.0, baby_id.0, father_id), None);
                }
            }
        }
        for (oid, org, cause) in deaths {
            self.despawn(EntityId(oid));
            let tick = self.clock.tick;
            let name = defs.get(&org.species).map(|d| d.name.clone()).unwrap_or_else(|| "organism".into());
            let _ = self.events.push(tick, vec![oid], "death",
                &format!("{} died (biomass {:.3} became detritus)", name, org.biomass.max(0.0)), cause);
        }
    }

    pub fn spawn_agent(&mut self, cell_id: EntityId, hunger: f64, health: f64) -> Result<EntityId, String> {
        let mut pos = self.position(cell_id).ok_or("spawn_agent: unknown cell")?;
        pos[1] += 0.05;
        let id = self.spawn_pose(pos, QUAT_IDENTITY);
        self.ecs.entity_from_id(id.0).set(Agent {
            hunger, health, food: 0.0, goods: 0.0, home_cell: cell_id.0, goal: GOAL_IDLE,
            knows: 0, know_used: [u64::MAX; KNOW_COUNT],
            flux: 10.0, flux_max: 10.0, injury: 0.0,
            job: JOB_NONE, coins: 0.0, age: ADULT_AGE,
            mother: u64::MAX, father: u64::MAX,
            burn: 0.0, cut: 0.0, bruise: 0.0, fracture: 0.0, ill: 0.0, blood: 1.0, clot: 0.0, muscle: 0.0, vessel: 0.0, nerve: 0.0, attention: 1.0,
            thirst: 0.0, sleep_pressure: 0.0, social_need: 0.0, fear: 0.0, curiosity: 0.0,
            territory_cell: u64::MAX, intoxication: 0.0, genetic_hash: self.rng.next_u64(),
            invented: [0; 16],
            willpower_budget: 50.0,
            attention_limit: 100.0,
            pregnant: false,
            pregnancy_day: 0,
            partner_id: u64::MAX,
            emotions: Vec::new(),
            explicit_rules: Vec::new(),
            regulation_violations: 0,
            immunity: 0.5,
            susceptibility: std::collections::BTreeMap::new(),
            display_rules: Vec::new(),
            action_queue: Vec::new(),
            action_progress: 0.0,
            name: String::new(),
            disabilities: Vec::new(),
        });
        self.ecs.entity_from_id(id.0).set(Relations::default());
        self.flux_injected += 10.0;
        Ok(id)
    }
    pub fn agent(&self, id: EntityId) -> Option<Agent> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Agent>(|a| a.clone())
    }
    pub fn set_agent(&mut self, id: EntityId, agent: Agent) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(agent); }
    }
    /// All agents, sorted by entity id.
    pub fn agents(&self) -> Vec<(EntityId, Agent)> {
        let mut out = Vec::new();
        self.ecs.query::<&Agent>().build().each_entity(|e, a| {
            out.push((EntityId(*e.id()), a.clone()));
        });
        out.sort_by_key(|(id, _)| id.0);
        out
    }

    pub fn relations(&self, id: EntityId) -> Option<Relations> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Relations>(|r| r.clone())
    }
    pub fn set_relations(&mut self, id: EntityId, rel: Relations) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(rel); }
    }

    pub fn conditions(&self, id: EntityId) -> Vec<Condition> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return Vec::new(); }
        e.try_get::<&ConditionList>(|c| c.0.clone()).unwrap_or_default()
    }

    pub fn set_conditions(&mut self, id: EntityId, conditions: Vec<Condition>) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(ConditionList(conditions)); }
    }

    fn adjust_trust(&mut self, from: EntityId, to_raw: u64, delta: f32) {
        // Wrath: positive trust builds slower in a wrathful villager.
        let wrath = self.agent_traits.get(&(from.0, "wrath".to_string())).copied().unwrap_or(0.0).clamp(0.0, 1.0);
        let virtue = self.agent_traits.get(&(from.0, "virtue".to_string())).copied().unwrap_or(0.0).clamp(0.0, 1.0);
        let delta = if delta > 0.0 { delta * (1.0 - wrath as f32 * 0.6) * (1.0 + virtue as f32 * 0.5) } else { delta };
        let mut rel = self.relations(from).unwrap_or_default();
        let v = rel.trust.entry(to_raw).or_insert(0.0);
        *v = (*v + delta).clamp(-1.0, 1.0);
        self.set_relations(from, rel);
    }
    fn trust_toward(&self, from: EntityId, to_raw: u64) -> f32 {
        self.relations(from).and_then(|r| r.trust.get(&to_raw).copied()).unwrap_or(0.0)
    }

    /// Assign a village job (JOB_*). Refuses unknown jobs/agents.
    pub fn set_job(&mut self, id: EntityId, job: u8) -> Result<(), String> {
        if job > JOB_HERDER { return Err(format!("set_job: bad job {}", job)); }
        let mut a = self.agent(id).ok_or("set_job: not an agent")?;
        a.job = job;
        self.set_agent(id, a);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![id.0], "job",
            &format!("villager became {}", job_name(job)), None);
        Ok(())
    }

    /// Apply a detailed injury: kind burn|cut|bruise|fracture|ill,
    /// amount added (clamped 0..1). Returns summary severity.
    pub fn injure(&mut self, id: EntityId, kind: &str, amount: f64) -> Result<f64, String> {
        if !amount.is_finite() || amount <= 0.0 { return Err("injure: amount must be > 0".into()); }
        let mut a = self.agent(id).ok_or("injure: not an agent")?;
        match kind {
            "burn" => a.burn = (a.burn + amount).min(1.0),
            "cut" => a.cut = (a.cut + amount).min(1.0),
            "bruise" => a.bruise = (a.bruise + amount).min(1.0),
            "fracture" => a.fracture = (a.fracture + amount).min(1.0),
            "ill" => a.ill = (a.ill + amount).min(1.0),
            "muscle" => a.muscle = (a.muscle + amount).min(1.0),
            "vessel" => a.vessel = (a.vessel + amount).min(1.0),
            "nerve" => a.nerve = (a.nerve + amount).min(1.0),
            other => return Err(format!("injure: unknown kind {}", other)),
        }
        recompute_injury(&mut a);
        let sev = a.injury;
        self.set_agent(id, a);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![id.0], "injured",
            &format!("villager injured ({}) severity {:.2}", kind, sev), None);
        Ok(sev)
    }

    /// Herbalist job behaviour: treat the nearest hurt neighbour.
    fn treat_neighbour(&mut self, healer: EntityId, dt: f64) -> bool {
        let hpos = self.position(healer).unwrap_or([0.0, 0.0, 0.0]);
        for (tid, mut t) in self.agents() {
            if tid == healer { continue; }
            if t.injury <= 0.15 && t.ill <= 0.15 { continue; }
            let tpos = self.position(tid).unwrap_or([9e9, 0.0, 9e9]);
            let dx = tpos[0] - hpos[0];
            let dz = tpos[2] - hpos[2];
            if dx * dx + dz * dz > 2.25 { continue; }
            t.burn = (t.burn - 0.1 * dt).max(0.0);
            t.cut = (t.cut - 0.1 * dt).max(0.0);
            t.bruise = (t.bruise - 0.1 * dt).max(0.0);
            t.ill = (t.ill - 0.08 * dt).max(0.0);
            t.fracture = (t.fracture - 0.02 * dt).max(0.0);
            t.muscle = (t.muscle - 0.03 * dt).max(0.0);
            t.vessel = (t.vessel - 0.02 * dt).max(0.0);
            t.nerve = (t.nerve - 0.02 * dt).max(0.0);
            t.clot = (t.clot + 0.05 * dt).min(1.0);
            recompute_injury(&mut t);
            self.set_agent(tid, t);
            if self.rng.next_f64() < 0.3 * dt.min(1.0) {
                let tick = self.clock.tick;
                let _ = self.events.push(tick, vec![healer.0, tid.0], "treated",
                    "herbalist treated a neighbour", None);
            }
            return true;
        }
        false
    }

    /// One agent-decision tick for every villager, near or far.
    /// Priority: eat carried food (hunger>50) -> seek/harvest food ->
    /// rest (health<40) -> work (gather goods from plants). Starvation
    /// at hunger 100 damages health; health 0 = death (event logged).
    /// Resolver-owned physiology: forgetting, invention spark, flux
    /// regen, ageing, illness/bleeding/injury progression, hunger and
    /// ground-sickness. The agent tick delegates ALL self-state changes
    /// here (environment systems run separately in their own passes).
    fn agent_physiology(&mut self, mut a: &mut Agent, dt: f64, tick_now: u64, aid: EntityId,
                        cells_by_id: &BTreeMap<u64, TerrainCell>, _by_pos: &BTreeMap<(i32, i32), u64>) {
        // Forgetting: skills unused for KNOW_FORGET_AFTER ticks fade.
        for bit in 0..KNOW_COUNT {
            let mask = 1u64 << bit;
            if a.knows & mask != 0 {
                if a.know_used[bit] == u64::MAX {
                    a.know_used[bit] = tick_now;
                } else if tick_now.saturating_sub(a.know_used[bit]) > KNOW_FORGET_AFTER {
                    a.knows &= !mask;
                    a.know_used[bit] = u64::MAX;
                    let _ = self.events.push(tick_now, vec![aid.0], "forgot",
                        &format!("forgot {}", know_name(bit as u8)), None);
                }
            }
        }
        // Invention: a fed villager with spare materials may improvise
        // a stone tool (then it can be taught like any other skill).
        if a.hunger < 50.0 && a.goods >= 3.0 && a.knows & KNOW_TOOL == 0
            && self.rng.next_f64() < 0.05 * dt.min(1.0) {
            a.knows |= KNOW_TOOL;
            a.know_used[1] = tick_now;
            a.goods -= 1.0;
            let _ = self.events.push(tick_now, vec![aid.0], "invention",
                "villager improvised a stone tool", None);
        }
        { let nf = (a.flux + 0.1 * dt).min(a.flux_max); self.flux_injected += (nf - a.flux).max(0.0); a.flux = nf; }
        a.age += dt;
        if a.ill > 0.2 { a.health -= a.ill * 0.8 * dt; }
        // Bleeding: deep cuts lose blood; low blood drains health
        // and below 0.3 the villager is unconscious (rest only).
        a.attention += (1.0 - a.attention) * (0.01 * dt).min(1.0);
        if a.cut > 0.3 { a.vessel = (a.vessel + 0.01 * dt).min(1.0); }
        if a.fracture > 0.3 {
            a.muscle = (a.muscle + 0.005 * dt).min(1.0);
            a.nerve = (a.nerve + 0.004 * dt).min(1.0);
        }
        if a.cut > 0.1 { a.clot = (a.clot + 0.01 * dt).min(1.0); }
        else { a.clot = (a.clot - 0.02 * dt).max(0.0); }
        let bleed_rate = 0.015 * (1.0 - a.clot * 0.8) * (0.5 + a.vessel);
        if a.cut > 0.25 && a.blood > 0.0 { a.blood = (a.blood - bleed_rate * dt).max(0.0); }
        if a.blood < 0.4 { a.health -= (0.4 - a.blood) * 2.0 * dt; }
        if a.cut < 0.1 { a.blood = (a.blood + 0.03 * dt).min(1.0); }
        recompute_injury(&mut a);
        a.hunger = (a.hunger + 1.0 * dt).min(100.0);
        if a.hunger >= 100.0 { a.health -= 1.0 * dt; }
        // Well-fed: regenerate health when not starving
        if a.hunger < 80.0 && a.health < 100.0 {
            a.health = (a.health + 1.0 * dt).min(100.0);
        }
        // Thirst: builds over time, faster when hot/working.
        a.thirst = (a.thirst + 0.8 * dt).min(100.0);
        if a.thirst >= 100.0 { a.health -= 0.5 * dt; }
        // Circadian rhythm: sleep pressure builds during day, recovers at night (18:00..06:00).
        let is_night = self.calendar.is_night(tick_now);
        if is_night {
            // Sleep recovery: faster if actually sleeping (low activity), slower if awake
            let recovery_rate = if a.goal == 0 { 8.0 } else { 3.0 }; // goal 0 = IDLE/sleeping
            a.sleep_pressure = (a.sleep_pressure - recovery_rate * dt).max(0.0);
        } else {
            // Wake pressure: builds during day
            a.sleep_pressure = (a.sleep_pressure + 2.0 * dt).min(100.0);
        }
        // Thermoregulation: comfort range 15-25°C. (Per-agent parcel scan removed for O(A) scaling.)
        let has_shelter = self.cell_pos.values().next().is_some()
            && cells_by_id.get(&a.home_cell).map(|c| c.material == MAT_PATH || c.material == MAT_STONE).unwrap_or(false);
        let comfort_min = if has_shelter { 10.0 } else { 15.0 };
        // Disabilities: real physiological & behavioral effects.
        for dis in &a.disabilities {
            match dis.as_str() {
                "chronic_pain" => {
                    a.willpower_budget = (a.willpower_budget - 0.15 * dt).max(0.0);
                    a.sleep_pressure = (a.sleep_pressure + 0.25 * dt).min(100.0);
                }
                "visually_impaired" => {
                    a.attention = (a.attention * 0.7).max(0.3);
                }
                "hearing_impaired" => {
                    a.social_need = (a.social_need + 0.12 * dt).min(100.0);
                }
                "mobility_impaired" => {
                    a.muscle = a.muscle.max(0.35);
                }
                "missing_limb" => {
                    a.injury = a.injury.max(0.25);
                }
                _ => {}
            }
        }
        // Elder aging & natural frailty beyond 8500 ticks.
        if a.age > 8500.0 {
            let frailty = ((a.age - 8500.0) / 5000.0).min(1.0);
            a.health = (a.health - frailty * 0.08 * dt).max(0.0);
            a.sleep_pressure = (a.sleep_pressure + frailty * 0.2 * dt).min(100.0);
        }
        let comfort_max = if has_shelter { 30.0 } else { 25.0 };
        if let Some(cell) = cells_by_id.get(&a.home_cell) {
            let temp = cell.temp_c;
            if temp < comfort_min {
                let stress = (comfort_min - temp) * 0.5 * dt;
                a.health = (a.health - stress).max(0.0);
                a.sleep_pressure = (a.sleep_pressure + stress * 2.0).min(100.0); // cold makes you tired
            } else if temp > comfort_max {
                let stress = (temp - comfort_max) * 0.5 * dt;
                a.health = (a.health - stress).max(0.0);
                a.thirst = (a.thirst + stress * 3.0).min(100.0); // heat makes you thirsty
            }
        }
    }
    // Curiosity: builds when idle/stationary, reduced when moving/exploring.
    fn update_curiosity(&mut self, a: &mut Agent, dt: f64, goal: u8) {
        if goal == 0 { // IDLE
            a.curiosity = (a.curiosity + 0.5 * dt).min(100.0);
        } else if goal == 1 { // WANDER/exploring
            a.curiosity = (a.curiosity - 2.0 * dt).max(0.0);
        }
    }

    /// Apply condition stat modifiers to an agent.
    fn apply_condition_modifiers(&self, a: &mut Agent, condition: &Condition) {
        let sev = condition.severity.clamp(0.0, 2.0);
        for (key, value) in &condition.stat_modifiers {
            match key.as_str() {
                "health_gain_mult" => {
                    if *value < 1.0 { a.health = (a.health - (1.0 - value) * 0.04 * sev).max(0.0); }
                }
                "thirst_gain_mult" => {
                    if *value > 1.0 { a.thirst = (a.thirst + (value - 1.0) * 0.08 * sev).min(100.0); }
                }
                "hunger_gain_mult" => {
                    if *value > 1.0 { a.hunger = (a.hunger + (value - 1.0) * 0.08 * sev).min(100.0); }
                }
                "sleep_pressure_gain_mult" => {
                    if *value > 1.0 { a.sleep_pressure = (a.sleep_pressure + (value - 1.0) * 0.1 * sev).min(100.0); }
                }
                "attention" => {
                    a.attention = (a.attention + value * 0.1).clamp(0.1, 2.0);
                }
                "social_need_gain_mult" => {
                    if *value > 1.0 { a.social_need = (a.social_need + (value - 1.0) * 0.08 * sev).min(100.0); }
                }
                "curiosity_gain_mult" => {
                    if *value < 1.0 { a.curiosity = (a.curiosity - (1.0 - value) * 0.06 * sev).max(0.0); }
                }
                "fear_gain_mult" => {
                    if *value > 1.0 { a.fear = (a.fear + (value - 1.0) * 0.1 * sev).min(100.0); }
                }
                "cut_heal_mult" => {
                    if *value < 1.0 && a.cut > 0.0 { a.ill = (a.ill + (1.0 - value) * 0.01 * sev).min(1.0); }
                }
                "willpower" => {
                    a.willpower_budget = (a.willpower_budget + value * 0.1 * sev).clamp(0.0, 100.0);
                }
                "pain" => {
                    a.fear = (a.fear + value * 0.05 * sev).clamp(0.0, 100.0);
                }
                _ => {}
            }
        }
    }

    /// Tick all conditions on an agent: reduce duration, apply modifiers, remove expired.
    fn tick_conditions(&mut self, aid: EntityId, a: &mut Agent, dt: f64, tick_now: u64) {
        let mut conditions = self.conditions(aid);
        let mut to_remove = Vec::new();
        for (i, cond) in conditions.iter_mut().enumerate() {
            // Apply stat modifiers
            self.apply_condition_modifiers(a, cond);
            // Reduce duration
            if cond.duration_ticks > 0 {
                cond.duration_ticks = cond.duration_ticks.saturating_sub(dt as u64);
            }
            // Update severity based on remaining duration (linear decay)
            if cond.total_duration_ticks > 0 {
                cond.severity = cond.max_severity * (cond.duration_ticks as f64 / cond.total_duration_ticks as f64);
            }
            // Mark for removal if expired
            if cond.duration_ticks == 0 {
                to_remove.push(i);
            }
        }
        // Remove expired conditions (reverse order to preserve indices)
        for &i in to_remove.iter().rev() {
            let removed = conditions.remove(i);
            let _ = self.events.push(tick_now, vec![aid.0], "condition_cured",
                &format!("{} recovered", removed.name), None);
        }
        self.set_conditions(aid, conditions);
    }

    /// Attempt to contract a disorder from exposure (infectious, environmental, etc.)
    fn try_contract_disorder(&mut self, aid: EntityId, disorder_id: &str, source_severity: f64, tick_now: u64) -> bool {
        let Some(data) = &self.disorders_data else { return false; };
        let Some(disorder) = data.disorders.iter().find(|d| d.id == disorder_id) else { return false; };
        
        // Check if already has this disorder
        let conditions = self.conditions(aid);
        if conditions.iter().any(|c| c.disorder_id == disorder_id) {
            return false; // Already have it
        }
        
        // Infection chance based on base_severity and source severity
        let infection_chance = disorder.base_severity * source_severity;
        if self.rng.next_f64() > infection_chance {
            return false;
        }
        
        // Apply all conditions from this disorder
        let mut new_conditions = conditions;
        for dc in &disorder.conditions {
            let mut modifiers = BTreeMap::new();
            for (k, v) in &dc.stat_modifiers {
                modifiers.insert(k.clone(), *v);
            }
            new_conditions.push(Condition {
                id: dc.id.clone(),
                name: dc.name.clone(),
                disorder_id: disorder.id.clone(),
                severity: dc.severity,
                max_severity: dc.severity,
                duration_ticks: dc.duration_ticks,
                total_duration_ticks: dc.duration_ticks,
                stat_modifiers: modifiers,
            });
            let _ = self.events.push(tick_now, vec![aid.0], "condition_contracted",
                &format!("contracted {}: {}", disorder.name, dc.name), None);
        }
        self.set_conditions(aid, new_conditions);
        true
    }

    /// Apply a treatment to an agent's conditions.
    fn apply_treatment(&mut self, aid: EntityId, item_id: &str, tick_now: u64) -> bool {
        let Some(data) = &self.disorders_data else { return false; };
        let Some(treatment_item) = data.treatment_items.iter().find(|t| t.id == item_id) else { return false; };
        
        let mut conditions = self.conditions(aid);
        let mut any_effective = false;
        
        for cond in &mut conditions {
            if let Some(disorder) = data.disorders.iter().find(|d| d.id == cond.disorder_id) {
                if let Some(treatment) = disorder.treatments.iter().find(|t| t.item == item_id) {
                    let effectiveness = treatment_item.base_effectiveness * treatment.effectiveness;
                    let reduction = effectiveness * cond.max_severity;
                    cond.severity = (cond.severity - reduction).max(0.0);
                    cond.duration_ticks = cond.duration_ticks.saturating_sub((effectiveness * cond.total_duration_ticks as f64) as u64);
                    any_effective = true;
                    
                    // Side effect chance
                    if self.rng.next_f64() < treatment.side_effect_chance {
                        // Add a mild temporary side effect
                        let _ = self.events.push(tick_now, vec![aid.0], "side_effect",
                            &format!("side effect from {}: mild nausea", treatment_item.name), None);
                    }
                    
                    let _ = self.events.push(tick_now, vec![aid.0], "treatment_applied",
                        &format!("applied {} for {}", treatment_item.name, cond.name), None);
                }
            }
        }
        self.set_conditions(aid, conditions);
        any_effective
    }

    /// Check for disorder complications (e.g., flu -> pneumonia)
    fn check_complications(&mut self, aid: EntityId, tick_now: u64) {
        let Some(data) = self.disorders_data.clone() else { return; };
        let conditions = self.conditions(aid);
        
        for cond in &conditions {
            if let Some(disorder) = data.disorders.iter().find(|d| d.id == cond.disorder_id) {
                for complication in &disorder.complications {
                    // Simple condition check: "severity > 0.5"
                    let triggered = if complication.condition.contains("severity >") {
                        let threshold: f64 = complication.condition.split(">").nth(1)
                            .and_then(|s| s.trim().parse().ok())
                            .unwrap_or(0.5);
                        cond.severity > threshold
                    } else if complication.condition.contains("duration >") {
                        let threshold: u64 = complication.condition.split(">").nth(1)
                            .and_then(|s| s.trim().parse().ok())
                            .unwrap_or(1000);
                        (cond.total_duration_ticks - cond.duration_ticks) > threshold
                    } else { false };
                    
                    if triggered && self.rng.next_f64() < complication.chance {
                        self.try_contract_disorder(aid, &complication.disorder, cond.severity, tick_now);
                    }
                }
            }
        }
    }

    
    /// Memory-weighted trust delta for an agent towards another entity.
    /// Consults Relations.memories (entity -> event IDs) and EventLog events.
    /// Negative memories (injured, sickened, promise_broken) reduce trust;
    /// positive memories (drank, ate, food_shared, promise_kept) increase it.
    pub fn memory_trust_delta(&self, aid: EntityId, other: EntityId) -> f32 {
        let Some(rel) = self.relations(aid) else { return 0.0 };
        let Some(event_ids) = rel.memories.get(&other.0) else { return 0.0 };
        let mut delta = 0.0f32;
        for &eid in event_ids {
            if let Some(ev) = self.events.get(eid) {
                match ev.kind.as_str() {
                    "injured" | "sickened" | "cut" | "fracture" | "promise_broken" | "fear" => delta -= 0.15,
                    "drank" | "ate" | "food_shared" | "promise_kept" | "herded" | "cooked" => delta += 0.10,
                    "sleep" | "wake" | "birth" | "die" => delta += 0.02,
                    _ => {}
                }
            }
        }
        delta.clamp(-0.6, 0.6)
    }

    /// Memory-weighted cell score for a given cell. Consults memories of events
    /// involving this agent at that cell. Positive events (drank, ate) increase
    /// the score (want to return); negative events (injured, sickened) decrease it
    /// (want to avoid).
    pub fn memory_cell_score(&self, aid: EntityId, cell_id: EntityId) -> f64 {
        let Some(rel) = self.relations(aid) else { return 0.0 };
        let Some(event_ids) = rel.memories.get(&cell_id.0) else { return 0.0 };
        let mut score = 0.0f64;
        for &eid in event_ids {
            if let Some(ev) = self.events.get(eid) {
                match ev.kind.as_str() {
                    "drank" | "ate" | "food_shared" | "fished" | "cooked" => score += 0.15,
                    "injured" | "sickened" | "cut" | "fracture" => score -= 0.25,
                    "explore" => score -= 0.05,
                    _ => {}
                }
            }
        }
        score.clamp(-0.6, 0.6)
    }

    /// Memory-weighted fear boost for a position. If the agent remembers being
    /// injured or sickened near this position, increase fear.
    pub fn memory_fear_boost(&self, aid: EntityId, pos: [f64; 3]) -> f64 {
        let mut boost = 0.0f64;
        let Some(rel) = self.relations(aid) else { return 0.0 };
        let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
        for dx in -3..=3i32 {
            for dz in -3..=3i32 {
                if let Some(&cid) = self.cell_pos.get(&(cgx + dx, cgz + dz)) {
                    if let Some(event_ids) = rel.memories.get(&cid.0) {
                        for &eid in event_ids {
                            if let Some(ev) = self.events.get(eid) {
                                match ev.kind.as_str() {
                                    "injured" | "sickened" | "cut" | "fracture" => boost += 0.15,
                                    "fear" => boost += 0.10,
                                    _ => {}
                                }
                            }
                        }
                    }
                }
            }
        }
        boost.clamp(0.0, 0.5)
    }

pub fn tick_agents(&mut self, dt: f64) {
    let cells_by_id: BTreeMap<u64, TerrainCell> = self.cells().into_iter().map(|(id, c)| (id.0, c)).collect();
    let mut by_pos: BTreeMap<(i32, i32), u64> = BTreeMap::new();
        for (raw, c) in &cells_by_id { by_pos.insert((c.gx, c.gz), *raw); }
        let mut deaths: Vec<EntityId> = Vec::new();
        let mut build_events: Vec<u64> = Vec::new();
        let tick_now = self.clock.tick;
        // Tick-start caches (measured hot spot, budgets.rs): agents and
        // organisms do not spawn/despawn during the main loop (deaths are
        // collected, births happen after), and harvests update orgs_now
        // in place, so these stay exact while avoiding per-agent scans.
        let agents_at_start: Vec<(EntityId, Agent)> = self.agents();
        let mut orgs_now: BTreeMap<u64, Organism> = self.organisms().into_iter().map(|(id, o)| (id.0, o)).collect();
        let mut built_at_home_set: BTreeSet<u64> = BTreeSet::new();
        let mut charcoal_at_home: BTreeSet<u64> = BTreeSet::new();
        let mut parcels_now: Vec<(EntityId, [f64; 3], Parcel)> = self.parcels();
        for (_, ppos, pp) in parcels_now.iter() {
            if pp.fuel <= 0.0 { continue; }
            let (rgx, rgz) = (ppos[0].round() as i32, ppos[2].round() as i32);
            for dx in -1..=1 { for dz in -1..=1 {
                let (cgx, cgz) = (rgx + dx, rgz + dz);
                if (ppos[0] - cgx as f64).powi(2) + (ppos[2] - cgz as f64).powi(2) < 0.64 {
                    if let Some(&cid) = self.cell_pos.get(&(cgx, cgz)) {
                        built_at_home_set.insert(cid.0);
                        if pp.fuel >= 1.0 { charcoal_at_home.insert(cid.0); }
                    }
                }
            }}
        }

        // ---- Phase 5.4 Performance: spatial index & caches ----
        // Build agent position grid: cell (gx,gz) -> agents at that cell
        let mut agents_by_cell: BTreeMap<(i32, i32), Vec<(EntityId, [f64; 3])>> = BTreeMap::new();
        for (aid, _a) in &agents_at_start {
            let pos = self.position(*aid).unwrap_or([0.0, 0.0, 0.0]);
            let g = (pos[0].round() as i32, pos[2].round() as i32);
            agents_by_cell.entry(g).or_default().push((*aid, pos));
        }
        // Pre-filter predators/snakes with positions for fear detection
        let cs_m = self.cell_size_m.max(1.0);
        let predators: Vec<(EntityId, [f64; 3], f64)> = orgs_now.iter()
            .filter(|(_, o)| o.species == 4 || o.species == 16)
            .filter_map(|(id, o)| {
                let cell = cells_by_id.get(&o.cell)?;
                let (wx, wz) = if cs_m > 1.0 {
                    ((cell.gx as f64 + 0.5) * cs_m, (cell.gz as f64 + 0.5) * cs_m)
                } else {
                    (cell.gx as f64, cell.gz as f64)
                };
                Some((EntityId(*id), [wx, cell.ground_h, wz], o.biomass))
            }).collect();
        // Cache well positions once (instead of O(wells) per thirsty agent)
        let well_cache: Vec<(EntityId, [f64; 3], f64)> = self.wells().iter()
            .filter_map(|(wid, wl)| {
                let wpos = self.position(*wid)?;
                Some((*wid, wpos, wl.level))
            }).collect();
        // Cache first market once (instead of O(markets) per trader)
        let _market_cache: Option<(EntityId, [f64; 3], Market)> = self.markets().into_iter().next()
            .map(|(mid, m)| {
                let mpos = self.position(mid).unwrap_or([0.0, 0.0, 0.0]);
                (mid, mpos, m)
            });
        // Cache recent events once (instead of O(E) per agent)
        let _recent_cache: Vec<Event> = self.recent_events(300);
        for (aid, mut a) in agents_at_start.iter().cloned() {
            self.agent_physiology(&mut a, dt, tick_now, aid, &cells_by_id, &by_pos);
            // Curiosity update based on current goal.
            let current_goal = a.goal;
            self.update_curiosity(&mut a, dt, current_goal);
            // Tick conditions: reduce duration, apply modifiers, check complications
            self.tick_conditions(aid, &mut a, dt, tick_now);
            self.check_complications(aid, tick_now);
            // Environmental disorder exposure
            if let Some(cell) = cells_by_id.get(&a.home_cell) {
                // Cold exposure -> hypothermia risk
                if cell.temp_c < 5.0 && self.rng.next_f64() < 0.001 * dt {
                    self.try_contract_disorder(aid, "hypothermia", (5.0 - cell.temp_c) / 5.0, tick_now);
                }
                // Heat exposure -> heatstroke risk
                if cell.temp_c > 35.0 && self.rng.next_f64() < 0.001 * dt {
                    self.try_contract_disorder(aid, "heatstroke", (cell.temp_c - 35.0) / 10.0, tick_now);
                }
                // Pollution -> respiratory issues
                if cell.pollution > 0.7 && self.rng.next_f64() < 0.002 * dt {
                    self.try_contract_disorder(aid, "common_cold", cell.pollution, tick_now);
                }
            }
            // Character traits + detail level (agent_trait): gluttony
            // lowers eat/drink thresholds; detail gates how much of the
            // mind runs (0 ambient body-only, 1 basic survival, 2 full).
            let glut = self.agent_traits.get(&(aid.0, "gluttony".to_string())).copied().unwrap_or(0.0).clamp(0.0, 1.0);
            let adetail = self.agent_lod.get(&aid.0).map(|&v| v as f64)
                .unwrap_or_else(|| self.agent_traits.get(&(aid.0, "detail".to_string())).copied().unwrap_or(2.0));
            let abehavior = self.agent_traits.get(&(aid.0, "behavior".to_string())).copied().unwrap_or(0.0);
            let pos = self.position(aid).unwrap_or([0.0, 0.0, 0.0]);
            // Sickening: standing on polluted ground can make a villager ill.
            {
                let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                if let Some(&cid) = by_pos.get(&(cgx, cgz)) {
                    let sick_chance = if self.is_cautious(aid) { 0.01 } else { 0.05 };
                    if cells_by_id.get(&cid).map(|c| c.pollution > 0.5).unwrap_or(false)
                        && a.ill < 0.3 && self.rng.next_f64() < sick_chance * dt.min(1.0) {
                        a.ill = (a.ill + 0.3).min(1.0);
                        recompute_injury(&mut a);
                        let _ = self.events.push(tick_now, vec![aid.0], "sickened",
                            "villager sickened by polluted ground", None);
                    }
                }
            }
            // Infectious disease spread from nearby infected agents (spatial: only check agents within 2 cells)
            let disorders_data = self.disorders_data.clone();
            let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
            for dx in -2..=2 {
                for dz in -2..=2 {
                    if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                        for (oid, opos) in nearby {
                            if *oid == aid { continue; }
                            let other_conditions = self.conditions(*oid);
                            for oc in &other_conditions {
                                if let Some(data) = &disorders_data {
                                    if let Some(disorder) = data.disorders.iter().find(|d| d.id == oc.disorder_id) {
                                        if disorder.transmission == "airborne" || disorder.transmission == "contact" {
                                            let dx2 = opos[0] - pos[0];
                                            let dz2 = opos[2] - pos[2];
                                            let dist2 = dx2 * dx2 + dz2 * dz2;
                                            if dist2 <= 4.0 && self.rng.next_f64() < 0.01 * dt * disorder.base_severity {
                                                self.try_contract_disorder(aid, &disorder.id, oc.severity, tick_now);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            // Trust slowly fades toward neutral when not reinforced.
            if let Some(mut rel) = self.relations(aid) {
                let mut changed = false;
                for v in rel.trust.values_mut() {
                    let decay = v.signum() * ((0.001 * dt) as f32).min(v.abs());
                    *v -= decay;
                    changed = true;
                }
                if changed { self.set_relations(aid, rel); }
            }
            // Social need: builds when isolated, reduced by trusted allies nearby.
            let mut allies_nearby = 0;
            let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
            for dx in -3..=3 {
                for dz in -3..=3 {
                    if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                        for (oid, _opos) in nearby {
                            if *oid == aid { continue; }
                            let trust = self.trust_toward(aid, oid.0);
                            if trust > 0.2 { allies_nearby += 1; }
                        }
                    }
                }
            }
            if allies_nearby == 0 {
                a.social_need = (a.social_need + 1.5 * dt).min(100.0);
            } else {
                a.social_need = (a.social_need - (allies_nearby as f64 * 2.0 * dt)).max(0.0);
            }
            // High social need reduces health gently (chronic loneliness stress).
            if a.social_need > 80.0 { a.health -= 0.02 * dt; }

            // Territory claiming: idle agents with no territory claim their home cell.
            if a.goal == 0 && a.territory_cell == u64::MAX && a.health > 30.0 {
                a.territory_cell = a.home_cell;
                let _ = self.events.push(tick_now, vec![aid.0], "claim_territory",
                    "villager claimed home cell as territory", None);
            }

            // ---- Mating / conception ----
            // Adult agents who are not pregnant, have a trusted ally nearby,
            // and are not already pregnant can conceive. Conception requires
            // both parents to be fertile age and emotionally close.
            if !a.pregnant
                && a.age >= FERTILITY_AGE
                && a.health > 50.0
                && a.social_need < 90.0
                && a.willpower_budget > 40.0
            {
                // Gather nearby agents within 2 cells
                let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                for dx in -3..=3 {
                    for dz in -3..=3 {
                        if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                            for (oid, _opos) in nearby {
                                if *oid == aid { continue; }
                                let trust = self.trust_toward(aid, oid.0);
                                if trust > 0.6 {
                                    let other = self.agent(EntityId(oid.0));
                                    if let Some(father) = other {
                                        if father.pregnant { continue; }
                                        if father.age < FERTILITY_AGE { continue; }
                                        if father.health < 50.0 { continue; }
                                        // Any two adults can be parents
                                        let chance = 0.0002 * dt * (trust as f64 - 0.6) * 2.5;
                                        if self.rng.next_f64() < chance {
                                            let mut mother = self.agent(aid).expect("mother exists");
                                            mother.pregnant = true;
                                            mother.pregnancy_day = 0;
                                            mother.partner_id = oid.0;
                                            self.set_agent(aid, mother);
                                            let _ = self.events.push(tick_now, vec![aid.0, oid.0], "conceived",
                                                &format!("agent {} conceived with agent {}", aid.0, oid.0), None);
                                            break; // one conception per tick per agent
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Advance pregnancy day for pregnant agents.
            if a.pregnant {
                a.pregnancy_day = (a.pregnancy_day + 1).min(PREGNANCY_TICKS);
            }

            let (_, _, _tod) = self.calendar.date(tick_now);

            // Intoxication decay: drugs/substances wear off over time.
            if a.intoxication > 0.0 {
                a.intoxication = (a.intoxication - 0.5 * dt).max(0.0);
                // Intoxication raises curiosity, lowers fear, impairs work.
                if a.intoxication > 0.3 {
                    a.curiosity = (a.curiosity + 0.5 * dt).min(100.0);
                    a.fear = (a.fear - 0.3 * dt).max(0.0);
                }
            }
            // Adaptability: character traits drift from lived experience.
            if adetail >= 1.5 && abehavior != 1.0 && tick_now % 200 == aid.0 % 200 {
                let mut hurt = 0.0f64;
                let mut fed = 0.0f64;
                for ev in self.recent_events(300) {
                    if !ev.actors.contains(&aid.0) { continue; }
                    match ev.kind.as_str() {
                        "injured" | "sickened" | "cut" => hurt += 1.0,
                        "drank" => fed += 1.0,
                        _ => {}
                    }
                }
                if hurt > 0.0 {
                    let e = self.agent_traits.entry((aid.0, "wrath".to_string())).or_insert(0.0);
                    *e = (*e + (hurt * 0.02).min(0.1)).clamp(0.0, 1.0);
                }
                if fed > 0.0 {
                    let e = self.agent_traits.entry((aid.0, "gluttony".to_string())).or_insert(0.0);
                    *e = (*e + (fed * 0.01).min(0.05)).clamp(0.0, 1.0);
                }
            }
            if adetail < 0.5 || abehavior == 1.0 {
                // Ambient NPC: physiology + sickness only (no decisions).
                self.tick_agent_behavior(aid, &mut a, dt);
                let dead = a.health <= 0.0;
                self.set_agent(aid, a);
                if dead { deaths.push(aid); self.despawn(aid); }
                continue;
            }
            // ---- Action composition: run queued action if present ----
            if !a.action_queue.is_empty() {
                let current_action = a.action_queue[0];
                a.action_progress = (a.action_progress + 0.2 * dt).min(1.0);

                match current_action {
                    ACTION_EAT => {
                        if a.hunger > 50.0 && a.food > 0.0 {
                            a.hunger = (a.hunger - 20.0 * dt).max(0.0);
                            a.food = (a.food - 5.0 * dt).max(0.0);
                            a.health = (a.health + 1.0 * dt).min(100.0);
                        } else {
                            a.action_progress = 1.0;
                        }
                    }
                    ACTION_DRINK => {
                        if a.thirst > 50.0 {
                            a.thirst = (a.thirst - 20.0 * dt).max(0.0);
                        } else {
                            a.action_progress = 1.0;
                        }
                    }
                    ACTION_REST => {
                        a.sleep_pressure = (a.sleep_pressure - 10.0 * dt).max(0.0);
                        a.health = (a.health + 2.0 * dt).min(100.0);
                    }
                    ACTION_WORK => {
                        if a.goods < 10.0 {
                            a.goods = (a.goods + 5.0 * dt).min(10.0);
                            a.coins = (a.coins + 1.0 * dt).min(100.0);
                        } else {
                            a.action_progress = 1.0;
                        }
                    }
                    ACTION_SOCIALIZE => {
                        a.social_need = (a.social_need - 10.0 * dt).max(0.0);
                        a.fear = (a.fear - 5.0 * dt).max(0.0);
                    }
                    ACTION_EXPLORE => {
                        a.curiosity = (a.curiosity - 10.0 * dt).max(0.0);
                    }
                    ACTION_BUILD => {
                        if a.goods > 0.0 {
                            a.goods = (a.goods - 5.0 * dt).max(0.0);
                        } else {
                            a.action_progress = 1.0;
                        }
                    }
                    ACTION_HEAL => {
                        if a.injury > 0.0 {
                            a.injury = (a.injury - 5.0 * dt).max(0.0);
                            a.health = (a.health + 2.0 * dt).min(100.0);
                        } else {
                            a.action_progress = 1.0;
                        }
                    }
                    ACTION_SEEK_SHELTER => {
                        a.fear = (a.fear - 10.0 * dt).max(0.0);
                    }
                    ACTION_GO_TO | ACTION_CRAFT | ACTION_TRADE => {
                        // Generic: complete after progress reaches 1.0
                    }
                    _ => {
                        a.action_progress = 1.0; // unknown action, skip
                    }
                }

                if a.action_progress >= 1.0 {
                    a.action_progress = 0.0;
                    a.action_queue.remove(0);
                } else {
                    // Action in progress: skip utility planner this tick
                    self.set_agent(aid, a);
                    continue;
                }
            }

            // Circadian sleep: at night (18:00..06:00), high sleep_pressure forces sleep (goal=IDLE).
            let is_night = self.calendar.is_night(tick_now);
            if is_night && a.sleep_pressure > 70.0 && a.goal != 0 {
                a.goal = 0; // GOAL_IDLE = sleep
                let _ = self.events.push(tick_now, vec![aid.0], "sleep", "villager went to sleep", None);
            }
            // Wake up at dawn if sleeping.
            if !is_night && a.goal == 0 && a.sleep_pressure < 30.0 {
                a.goal = 1; // GOAL_WANDER = wake up and resume activity
                let _ = self.events.push(tick_now, vec![aid.0], "wake", "villager woke up", None);
            }
            // Well: thirsty villagers drink from a nearby well.
            if a.thirst > 40.0 - glut * 30.0 || a.hunger > 40.0 {
                for (_wid, wpos, wlevel) in &well_cache {
                    if *wlevel <= 0.0 { continue; }
                    let dx = wpos[0] - pos[0];
                    let dz = wpos[2] - pos[2];
                    if dx * dx + dz * dz > 4.0 { continue; }
                    a.thirst = (a.thirst - 20.0).max(0.0);
                    a.hunger = (a.hunger - 20.0).max(0.0); // drinking also eases hunger
                    if self.rng.next_f64() < 0.1 * dt.min(1.0) {
                        let _ = self.events.push(tick_now, vec![aid.0], "drank",
                            "villager drank from the well", None);
                    }
                    break;
                }
            }
            // Water cell: thirsty villagers drink from standing water on terrain,
            // or walk toward the nearest water cell if severely thirsty (> 60).
            if a.thirst > 30.0 {
                let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                let mut drank = false;
                for dx in -1..=1 {
                    for dz in -1..=1 {
                        let (ncx, ncz) = (cgx + dx, cgz + dz);
                        if let Some(&cid) = by_pos.get(&(ncx, ncz)) {
                            if let Some(cell) = cells_by_id.get(&cid) {
                                if cell.water > 0.1 {
                                    // Drink from cell water (enough to actually hydrate)
                                    let drink = (cell.water * 25.0).min(45.0);
                                    a.thirst = (a.thirst - drink).max(0.0);
                                    drank = true;
                                    if self.rng.next_f64() < 0.1 * dt.min(1.0) {
                                        let _ = self.events.push(tick_now, vec![aid.0], "drank",
                                            "villager drank from water cell", None);
                                    }
                                    break;
                                }
                            }
                        }
                    }
                    if drank { break; }
                }
                if !drank && a.thirst > 60.0 {
                    let mut best_w: Option<(i32, i32, i32, f64)> = None;
                    for dz in -8..=8 {
                        for dx in -8..=8 {
                            if let Some(&cid) = by_pos.get(&(cgx + dx, cgz + dz)) {
                                if let Some(cell) = cells_by_id.get(&cid) {
                                    if cell.water > 0.1 {
                                        let d2 = dx * dx + dz * dz;
                                        if best_w.map(|(bd, _, _, _)| d2 < bd).unwrap_or(true) {
                                            best_w = Some((d2, cell.gx, cell.gz, cell.ground_h));
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let Some((_, wx, wz, wh)) = best_w {
                        let (tx, tz) = self.cell_center(wx, wz);
                        let dx = tx - pos[0];
                        let dz = tz - pos[2];
                        let dist = (dx * dx + dz * dz).sqrt().max(1e-6);
                        let step = (move_factor(&a) * dt).min(dist);
                        self.set_position(aid, [pos[0] + dx / dist * step, wh + 0.3, pos[2] + dz / dist * step]);
                        if dist <= 1.6 {
                            a.thirst = (a.thirst - 35.0).max(0.0);
                        }
                    }
                }
            }
            // Social need: high isolation → seek trusted allies.
            if a.social_need > 60.0 {
                let mut best_ally: Option<EntityId> = None;
                let mut best_trust = 0.0f32;
                let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                for dx in -10..=10 {
                    for dz in -10..=10 {
                        if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                            for (oid, _) in nearby {
                                if *oid == aid { continue; }
                                let trust = self.trust_toward(aid, oid.0) + self.memory_trust_delta(aid, EntityId(oid.0));
                                if trust > best_trust && trust > 0.1 {
                                    best_trust = trust;
                                    best_ally = Some(*oid);
                                }
                            }
                        }
                    }
                }
                if let Some(ally_id) = best_ally {
                    if let Some(_apos) = self.position(ally_id) {
                        a.goal = 2; // GOAL_MOVE = move to ally
                        a.home_cell = ally_id.0; // reuse home_cell as move target
                        let _ = self.events.push(tick_now, vec![aid.0, ally_id.0], "seek_ally",
                            "villager seeking trusted ally", None);
                    }
                }
            }
            // Fear: predators/snakes nearby → fear builds; high fear → flee.
            let mut max_threat = 0.0f64;
            for &(_, opos, biomass) in &predators {
                let dx = opos[0] - pos[0];
                let dz = opos[2] - pos[2];
                let dist2 = dx * dx + dz * dz;
                if dist2 <= 25.0 { // within 5 cells
                    let threat = (1.0 - dist2 / 25.0) * (biomass / 10.0).min(5.0);
                    max_threat = max_threat.max(threat);
                }
            }
            if max_threat > 0.0 {
                let mem_boost = self.memory_fear_boost(aid, pos);
                a.fear = (a.fear + max_threat * 10.0 * dt + mem_boost).min(100.0);
            } else {
                a.fear = (a.fear - 5.0 * dt).max(0.0); // fear decays when safe
            }
            // High fear overrides other goals → flee to home/shelter.
            if a.fear > 70.0 && a.goal != 0 {
                a.goal = 0; // GOAL_IDLE = flee/hide
                // stay at home cell (shelter)
                let _ = self.events.push(tick_now, vec![aid.0], "flee",
                    "villager fled from predator", None);
            }
            // Curiosity: high curiosity → explore random nearby cell.
            if a.curiosity > 60.0 && a.goal != 1 && a.goal != 2 {
                let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                // Pick random adjacent cell
                let dx = (self.rng.next_u64() % 3) as i32 - 1;
                let dz = (self.rng.next_u64() % 3) as i32 - 1;
                let (ncx, ncz) = (cgx + dx, cgz + dz);
                if let Some(&cid) = by_pos.get(&(ncx, ncz)) {
                    // Memory-weighted curiosity: avoid cells with bad memories
                    let mem_score = self.memory_cell_score(aid, EntityId(cid));
                    if mem_score < -0.3 {
                        continue; // Skip this cell - bad memory here
                    }
                    a.goal = 1; // GOAL_WANDER = explore
                    a.home_cell = cid; // reuse home_cell as move target
                    let _ = self.events.push(tick_now, vec![aid.0], "explore",
                        "villager exploring new area", None);
                }
            }
            // Household store (home cell): withdraw when hungry, deposit surplus.
            {
                let home_id = EntityId(a.home_cell);
                if a.hunger > 50.0 - glut * 25.0 && a.food <= 0.0 {
                    if let Some(mut hs) = self.household_store(home_id) {
                        if hs.food > 0.0 {
                            let take = hs.food.min(0.5);
                            hs.food -= take;
                            a.food += take;
                            self.set_household_store(home_id, hs);
                        }
                    }
                } else if a.food > 4.0 {
                    let mut hs = self.household_store(home_id).unwrap_or_default();
                    let dep = (a.food - 3.0).min(0.5 * dt + 0.1);
                    a.food -= dep;
                    hs.food += dep;
                    self.set_household_store(home_id, hs);
                }
            }
            // Market buying: coins + hunger buys food from market stock.
            if a.hunger > 30.0 - glut * 15.0 && a.food < 2.0 && a.coins > 0.0 {
                if let Some((mid, mut mkt)) = self.markets().into_iter().next() {
                    if mkt.food_stock > 0.0 {
                        let want = 0.5f64.min(mkt.food_stock);
                        let cost = want * mkt.food_price;
                        if a.coins >= cost {
                            a.coins -= cost;
                            mkt.coins += cost;
                            mkt.food_stock -= want;
                            a.food += want;
                            refresh_market_prices(&mut mkt);
                            self.set_market(mid, mkt);
                        }
                    }
                }
            }
            if adetail < 1.5 || abehavior == 1.0 {
                // Basic NPC: survival basics above ran; skip the social/work mind.
                self.tick_agent_behavior(aid, &mut a, dt);
                let dead = a.health <= 0.0;
                self.set_agent(aid, a);
                if dead { deaths.push(aid); self.despawn(aid); }
                continue;
            }
            // Promises: pay food promises to nearby villagers; overdue
            // promises break (trust falls, diary entry).
            {
                let mut rel = self.relations(aid).unwrap_or_default();
                let mut changed = false;
                for pr in rel.promises.iter_mut() {
                    if pr.done { continue; }
                    if tick_now > pr.due {
                        pr.done = true;
                        changed = true;
                        self.adjust_trust(aid, pr.to, -0.15);
                        let _ = self.events.push(tick_now, vec![aid.0, pr.to], "promise_broken",
                            &format!("broke a promise of {:.2} {}", pr.amount, pr.kind), None);
                        continue;
                    }
                    if pr.kind == "food" && a.food >= pr.amount {
                        let tpos = self.position(EntityId(pr.to)).unwrap_or([9e9, 0.0, 9e9]);
                        let dx = tpos[0] - pos[0];
                        let dz = tpos[2] - pos[2];
                        if dx * dx + dz * dz <= 2.25 && self.trust_toward(aid, pr.to) + self.memory_trust_delta(aid, EntityId(pr.to)) >= -0.2 {
                            let give = pr.amount.min(a.food);
                            a.food -= give;
                            if let Some(mut t2) = self.agent(EntityId(pr.to)) {
                                t2.food += give;
                                self.set_agent(EntityId(pr.to), t2);
                            }
                            pr.done = true;
                            changed = true;
                            self.adjust_trust(aid, pr.to, 0.15);
                            self.adjust_trust(EntityId(pr.to), aid.0, 0.15);
                            let _ = self.events.push(tick_now, vec![aid.0, pr.to], "promise_kept",
                                &format!("kept a promise: gave {:.2} food", give), None);
                        }
                    }
                }
                if changed {
                    rel.promises.retain(|pr| !pr.done);
                    self.set_relations(aid, rel);
                }
            }
            // Sharing: a hungry villager with no food may receive some from
            // a nearby, non-hostile neighbour who has plenty.
            if a.hunger > 50.0 && a.food <= 0.0 {
                let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                for dx in -2..=2 {
                    for dz in -2..=2 {
                        if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                            for (did, _) in nearby {
                                let Some(d) = self.agent(*did) else { continue };
                                if *did == aid { continue; }
                                let virtue = self.agent_traits.get(&(did.0, "virtue".to_string())).copied().unwrap_or(0.0).clamp(0.0, 1.0);
                                if d.food < 0.5 * (1.0 - virtue * 0.6) { continue; }
                                if self.trust_toward(*did, aid.0) + self.memory_trust_delta(*did, EntityId(aid.0)) < -0.2 { continue; }
                                let give = 0.5f64.min(d.food);
                                let mut d2 = d;
                                d2.food -= give;
                                self.set_agent(*did, d2);
                                a.food += give;
                                self.adjust_trust(*did, aid.0, 0.15);
                                self.adjust_trust(aid, did.0, 0.15);
                                break;
                            }
                        }
                    }
                }
            }

            // helper: nearest plant (single O(organisms) scan with real-meter coords,
            // learned preference and memory scores pull favourite cells closer)
            let pref_plant = self.script_vars.get(&(aid.0, "pref_plant".to_string())).copied().unwrap_or(0.0);
            let cell_memory_scores: BTreeMap<u64, f64> = self.relations(aid)
                .map(|rel| {
                    rel.memories.iter()
                        .filter(|(cid, _)| cells_by_id.contains_key(cid))
                        .map(|(&cid, event_ids)| {
                            let mut score = 0.0f64;
                            for &eid in event_ids {
                                if let Some(ev) = self.events.get(eid) {
                                    match ev.kind.as_str() {
                                        "drank" | "ate" | "food_shared" | "fished" | "cooked" => score += 0.15,
                                        "injured" | "sickened" | "cut" | "fracture" => score -= 0.25,
                                        "explore" => score -= 0.05,
                                        _ => {}
                                    }
                                }
                            }
                            (cid, score.clamp(-0.6, 0.6))
                        })
                        .collect()
                })
                .unwrap_or_default();
            let nearest_plant = |orgs_now: &BTreeMap<u64, Organism>, pos: [f64; 3], min_biomass: f64| -> Option<(EntityId, Organism)> {
                let mut best: Option<(f64, u64, EntityId, Organism)> = None;
                let pref_mul = 1.0 - (pref_plant * 0.15).min(0.6);
                for (pid, p) in orgs_now.iter() {
                    if !matches!(p.species, SP_PLANT | SP_GRASS | SP_SHRUB) || p.biomass <= min_biomass { continue; }
                    let Some(plant_cell) = cells_by_id.get(&p.cell) else { continue; };
                    let (wx, wz) = if cs_m > 1.0 {
                        ((plant_cell.gx as f64 + 0.5) * cs_m, (plant_cell.gz as f64 + 0.5) * cs_m)
                    } else {
                        (plant_cell.gx as f64, plant_cell.gz as f64)
                    };
                    let d2 = (wx - pos[0]).powi(2) + (wz - pos[2]).powi(2);
                    let mem_score = cell_memory_scores.get(&p.cell).copied().unwrap_or(0.0);
                    let d2 = d2 * (1.0 - mem_score * 0.3) * pref_mul;
                    if best.as_ref().map(|(bd, _, _, _)| d2 < *bd).unwrap_or(true) {
                        best = Some((d2, p.cell, EntityId(*pid), *p));
                    }
                }
                best.map(|(_, _, pid, p)| (pid, p))
            };
            // helper: step toward a cell centre, returns true if arrived
            let move_toward = |world: &mut World, mut pos: [f64; 3], gx: i32, gz: i32, ground_h: f64, step: f64| -> bool {
                let (tx, tz) = world.cell_center(gx, gz);
                let target = [tx, ground_h + 0.3, tz];
                let (dx, dz) = (target[0] - pos[0], target[2] - pos[2]);
                let dist = (dx * dx + dz * dz).sqrt();
                if dist <= step.max(0.6) {
                    world.set_position(aid, target);
                    true
                } else {
                    pos = [pos[0] + dx / dist * step, target[1], pos[2] + dz / dist * step];
                    world.set_position(aid, pos);
                    false
                }
            };

            if a.blood >= 0.3 && a.health >= 15.0 && a.hunger > 50.0 && a.food > 0.0 {
                // eat carried food
                a.goal = GOAL_IDLE;
                let bite = a.food.min(1.0);
                a.food -= bite;
                a.hunger = (a.hunger - bite * 20.0).max(0.0);
                a.health = (a.health + bite * 2.0 + 3.0 * dt).min(100.0);
            } else if a.blood >= 0.3 && a.health >= 15.0 && a.hunger > 50.0 {
                // seek food: go to nearest plant and harvest
                a.goal = GOAL_SEEK_FOOD;
                if let Some((pid, plant)) = nearest_plant(&orgs_now, pos, 0.3) {
                    let cell = cells_by_id[&plant.cell];
                    let arrived = move_toward(self, pos, cell.gx, cell.gz, cell.ground_h, move_factor(&a) * dt);
                    if arrived {
                        let eff = if a.knows & KNOW_TOOL != 0 { 1.5 } else { 1.0 };
                        if a.knows & KNOW_TOOL != 0 { a.know_used[1] = tick_now; }
                        let bite = (plant.biomass * 0.3).min(0.3 * dt + 0.1) * eff * move_factor(&a);
                        let mut p2 = plant;
                        p2.biomass -= bite;
                        self.set_organism(pid, p2);
                        orgs_now.insert(pid.0, p2);
                        a.food += bite * 0.8;
                        // Preference learning: this plant type tastes better now.
                        {
                            let e = self.script_vars.entry((aid.0, "pref_plant".to_string())).or_insert(0.0);
                            *e = (*e + bite).min(10.0);
                        }
                        if self.rng.next_f64() < 0.02 * dt.min(1.0) {
                            a.cut = (a.cut + 0.2).min(1.0);
                            recompute_injury(&mut a);
                            let _ = self.events.push(tick_now, vec![aid.0], "cut",
                                "villager cut while harvesting", None);
                        }
                    }
                }
            } else if a.health > 0.0 && (a.health < 40.0 || a.injury > 0.3 || a.ill > 0.3 || a.blood < 0.5 || a.health < 15.0) {
                a.goal = GOAL_REST;
                let herbal = a.knows & KNOW_HERBAL != 0;
                if herbal { a.know_used[2] = tick_now; }
                let rate = (if herbal { 10.0 } else { 5.0 }) * if a.hunger >= 100.0 { 0.25 } else { 1.0 };
                a.health = (a.health + rate * dt).min(100.0);
                // Detailed healing: soft injuries mend fast, fractures
                // slow, illness in between; herbal skill doubles all.
                let mul = if herbal { 2.0 } else { 1.0 };
                a.burn = (a.burn - 0.05 * mul * dt).max(0.0);
                a.cut = (a.cut - 0.05 * mul * dt).max(0.0);
                a.bruise = (a.bruise - 0.05 * mul * dt).max(0.0);
                a.ill = (a.ill - 0.04 * mul * dt).max(0.0);
                a.blood = (a.blood + 0.05 * mul * dt).min(1.0);
                a.fracture = (a.fracture - 0.01 * mul * dt).max(0.0);
                a.muscle = (a.muscle - 0.02 * mul * dt).max(0.0);
                a.vessel = (a.vessel - 0.01 * mul * dt).max(0.0);
                a.nerve = (a.nerve - 0.015 * mul * dt).max(0.0);
                recompute_injury(&mut a);
                if (a.fracture > 0.3 || a.nerve > 0.4) && self.rng.next_f64() < 0.02 * dt.min(1.0) {
                    let _ = self.events.push(tick_now, vec![aid.0], "twitch",
                        "villager twitches in pain from a fracture", None);
                }
            } else if a.age < ADULT_AGE {
                // Child: stay near a parent; eats/shares above, but no
                // work, building, trade or babies until grown.
                a.goal = GOAL_IDLE;
                let parent_raw = if a.mother != u64::MAX { a.mother } else { a.father };
                if parent_raw != u64::MAX {
                    if let Some(ppos) = self.position(EntityId(parent_raw)) {
                        let (pgx, pgz) = self.pos_to_cell(ppos[0], ppos[2]);
                        if let Some(&pcid) = by_pos.get(&(pgx, pgz)) {
                            let pc = cells_by_id[&pcid];
                            let _ = move_toward(self, pos, pc.gx, pc.gz, pc.ground_h, 0.8 * dt);
                        }
                    }
                }
            } else {
                // Fed and healthy: build a shelter chunk at home if we have
                // surplus goods and none stands there yet; else gather
                // timber from a sturdy plant; else dig-and-collect spoil.
                let home = cells_by_id.get(&a.home_cell).copied();
                let built_at_home = built_at_home_set.contains(&a.home_cell);
                if a.job == JOB_FISHER {
                    a.goal = GOAL_WORK;
                    let mut best: Option<(f64, TerrainCell)> = None;
                    // Search cells near agent first (spatial: expanding rings)
                    let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                    for ring in 0..30i32 {
                        let mut found_ring = false;
                        for dx in -ring..=ring {
                            for dz in -ring..=ring {
                                if dx.abs() != ring && dz.abs() != ring { continue; }
                                if let Some(&cid) = self.cell_pos.get(&(cgx + dx, cgz + dz)) {
                                    if let Some(c) = cells_by_id.get(&cid.0) {
                                        if c.water <= 0.2 { continue; }
                                        let d2 = (c.gx as f64 - pos[0]).powi(2) + (c.gz as f64 - pos[2]).powi(2);
                                        if best.map(|(bd, _)| d2 < bd).unwrap_or(true) {
                                            best = Some((d2, *c));
                                            found_ring = true;
                                        }
                                    }
                                }
                            }
                        }
                        if found_ring && ring > 2 { break; }
                    }
                    if let Some((_, wc)) = best {
                        let arrived = move_toward(self, pos, wc.gx, wc.gz, wc.ground_h, move_factor(&a) * dt);
                        if arrived {
                            let eff = if a.knows & KNOW_TOOL != 0 { 1.5 } else { 1.0 };
                            if a.knows & KNOW_TOOL != 0 { a.know_used[1] = tick_now; }
                            a.food += 0.1 * dt * eff;
                            if self.rng.next_f64() < 0.2 * dt.min(1.0) {
                                let _ = self.events.push(tick_now, vec![aid.0], "fished",
                                    "villager caught fish at the water", None);
                            }
                        }
                    }
                } else if a.job == JOB_HERDER {
                    a.goal = GOAL_WORK;
                    let mut best: Option<(f64, EntityId, Organism)> = None;
                    for (oid, o) in orgs_now.iter() {
                        if o.species != SP_GRAZER { continue; }
                        let Some(gc) = cells_by_id.get(&o.cell) else { continue };
                        let dx = gc.gx as f64 - pos[0];
                        let dz = gc.gz as f64 - pos[2];
                        let d2 = dx * dx + dz * dz;
                        if best.map(|(bd, _, _)| d2 < bd).unwrap_or(true) { best = Some((d2, EntityId(*oid), *o)); }
                    }
                    if let Some((_, gid, grazer)) = best {
                        let gc = cells_by_id[&grazer.cell];
                        let arrived = move_toward(self, pos, gc.gx, gc.gz, gc.ground_h, move_factor(&a) * dt);
                        if arrived && a.food > 0.05 {
                            let feed = (0.2 * dt).min(a.food);
                            a.food -= feed;
                            if let Some(mut g2) = self.organism(gid) {
                                g2.energy += feed * 2.0;
                                self.set_organism(gid, g2);
                                orgs_now.insert(gid.0, g2);
                            }
                            if self.rng.next_f64() < 0.2 * dt.min(1.0) {
                                let _ = self.events.push(tick_now, vec![aid.0, gid.0], "herded",
                                    "villager fed a grazing animal", None);
                            }
                        }
                    }
                } else if a.job == JOB_COOK && a.food >= 2.0 {
                    a.goal = GOAL_WORK;
                    let has_fire = parcels_now.iter().any(|(_, ppos, pp)| pp.temp_k > 600.0
                        && (ppos[0] - pos[0]).powi(2) + (ppos[2] - pos[2]).powi(2) < 4.0);
                    if (has_fire || a.goods >= 1.0) && self.rng.next_f64() < 0.5 * dt.min(1.0) {
                        if !has_fire { a.goods -= 1.0; }
                        a.food += 1.0;
                        let _ = self.events.push(tick_now, vec![aid.0], "cooked",
                            "villager cooked food", None);
                    }
                } else if a.job == JOB_TRADER && !self.markets().is_empty() && (a.goods > 3.0 || a.food > 5.0) {
                    // Trader: sell surplus at the market for coins.
                    a.goal = GOAL_TRADE;
                    let (mid, mut mkt) = self.markets().into_iter().next().unwrap();
                    let sell_g = if a.goods > 3.0 { (a.goods - 3.0).min(0.5 + 2.0 * dt) } else { 0.0 };
                    let sell_f = if a.food > 5.0 { (a.food - 5.0).min(0.5 + 2.0 * dt) } else { 0.0 };
                    if sell_g > 0.0 || sell_f > 0.0 {
                        a.goods -= sell_g;
                        a.food -= sell_f;
                        mkt.goods_stock += sell_g;
                        mkt.food_stock += sell_f;
                        let payout = sell_g * mkt.goods_price + sell_f * mkt.food_price;
                        a.coins += payout;
                        mkt.coins -= payout;
                        refresh_market_prices(&mut mkt);
                        self.set_market(mid, mkt);
                        if self.rng.next_f64() < 0.3 * dt.min(1.0) {
                            let _ = self.events.push(tick_now, vec![aid.0], "market_sale",
                                &format!("sold {:.2} goods and {:.2} food at market", sell_g, sell_f), None);
                        }
                    }
                } else if a.job == JOB_HERBALIST && a.knows & KNOW_HERBAL != 0 && self.treat_neighbour(aid, dt) {
                    a.goal = GOAL_WORK;
                    a.know_used[2] = tick_now;
                } else if a.job == JOB_FARMER {
                    // Farmer: harvest plants into food stock (surplus).
                    a.goal = GOAL_WORK;
                    if let Some((pid, plant)) = nearest_plant(&orgs_now, pos, 0.3) {
                        let cell = cells_by_id[&plant.cell];
                        let arrived = move_toward(self, pos, cell.gx, cell.gz, cell.ground_h, move_factor(&a) * dt);
                        if arrived {
                            let eff = if a.knows & KNOW_TOOL != 0 { 1.5 } else { 1.0 };
                            if a.knows & KNOW_TOOL != 0 { a.know_used[1] = tick_now; }
                            let bite = (plant.biomass * 0.3).min(0.3 * dt + 0.1) * eff * move_factor(&a);
                            let mut p2 = plant;
                            p2.biomass -= bite;
                            self.set_organism(pid, p2);
                            let gain = bite * 0.8;
                            a.food += gain;
                            if self.rng.next_f64() < 0.02 * dt.min(1.0) {
                                a.cut = (a.cut + 0.2).min(1.0);
                                recompute_injury(&mut a);
                                let _ = self.events.push(tick_now, vec![aid.0], "cut",
                                    "villager cut while farming", None);
                            }
                        }
                    }
                } else if (a.goods >= 5.0 || (a.job == JOB_BUILDER && a.goods >= 3.0)) && !built_at_home {
                    a.goal = GOAL_BUILD;
                    if let Some(h) = home {
                        let mut t = Parcel::box_([0.4, 0.4, 0.4], 1.0, 0.8);
                        t.fuel = 0.3;
                        let built_pos = [h.gx as f64, h.ground_h + 0.2, h.gz as f64];
                        let built_id = self.spawn_parcel(built_pos, t);
                        parcels_now.push((built_id, built_pos, t));
                        built_at_home_set.insert(a.home_cell);
                        a.goods -= 1.0;
                        build_events.push(aid.0);
                    }
                } else if a.knows & KNOW_CHARCOAL != 0 && a.goods >= 2.0
                    && !charcoal_at_home.contains(&a.home_cell) {
                    // craft: turn 2 goods into a charcoal chunk at home
                    a.goal = GOAL_WORK;
                    a.know_used[0] = tick_now;
                    a.goods -= 2.0;
                    if let Some(h) = home {
                        let mut t = Parcel::box_([0.3, 0.3, 0.3], 0.8, 0.9);
                        t.fuel = 1.5;
                        let charcoal_pos = [h.gx as f64, h.ground_h + 0.15, h.gz as f64];
                        let charcoal_id = self.spawn_parcel(charcoal_pos, t);
                        parcels_now.push((charcoal_id, charcoal_pos, t));
                        built_at_home_set.insert(a.home_cell);
                        charcoal_at_home.insert(a.home_cell);
                        let _ = self.events.push(tick_now, vec![aid.0], "craft",
                            "villager made charcoal", None);
                    }
                } else if let Some((pid, plant)) = nearest_plant(&orgs_now, pos, 1.0) {
                    // work: gather goods (wood) from a sturdy plant
                    a.goal = GOAL_WORK;
                    let cell = cells_by_id[&plant.cell];
                    let arrived = move_toward(self, pos, cell.gx, cell.gz, cell.ground_h, move_factor(&a) * dt);
                    if arrived {
                        let eff = if a.knows & KNOW_TOOL != 0 { 1.5 } else { 1.0 };
                        if a.knows & KNOW_TOOL != 0 { a.know_used[1] = tick_now; }
                        let eff = eff * if a.job == JOB_LUMBERJACK { 1.5 } else { 1.0 };
                        let bite = (plant.biomass * 0.2).min(0.2 * dt + 0.05) * eff * move_factor(&a);
                        let mut p2 = plant;
                        p2.biomass -= bite;
                        self.set_organism(pid, p2);
                        a.goods += bite;
                        if self.rng.next_f64() < 0.02 * dt.min(1.0) {
                            a.cut = (a.cut + 0.2).min(1.0);
                            recompute_injury(&mut a);
                            let _ = self.events.push(tick_now, vec![aid.0], "cut",
                                "villager cut while gathering", None);
                        }
                    }
                } else if a.job == JOB_NONE
                    && a.hunger < 65.0
                    && a.thirst < 70.0
                    && (a.goods >= 2.0
                        || nearest_plant(&orgs_now, pos, 2.0).is_some()
                        || a.social_need > 35.0
                        || a.curiosity > 35.0)
                {
                    // Personality-driven utility AI when not in survival crisis:
                    // evaluate work, socializing, exploration, crafting, and sharing.
                    let (openness, conscientiousness, extraversion, agreeableness, _neuroticism) =
                        agent_personality_traits(self.seed, aid.0);
                    let u_work = conscientiousness * 0.65 + if a.goods < 4.0 { 0.35 } else { 0.05 };
                    let u_social = extraversion * 0.6 + (a.social_need / 100.0) * 0.55;
                    let u_explore = openness * 0.65 + (a.curiosity / 100.0) * 0.55;
                    let can_craft = a.goods >= 6.0
                        && self.recipes.iter().any(|r| {
                            a.goods >= r.goods_cost
                                && (r.skill_bit == 255 || a.knows & (1u64 << r.skill_bit) != 0)
                        });
                    let u_craft = if can_craft {
                        conscientiousness * 0.48 + openness * 0.42 + 0.12
                    } else {
                        -1.0
                    };

                    // Agreeable agents share surplus food with hungry neighbours
                    if agreeableness > 0.62 && a.food > 4.0 {
                        let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                        'share_loop: for dx in -2..=2 {
                            for dz in -2..=2 {
                                if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                                    for (oid, _) in nearby {
                                        if *oid == aid { continue; }
                                        if let Some(mut nb) = self.agent(*oid) {
                                            if nb.hunger > 45.0 {
                                                let give = 0.5f64.min((a.food - 2.0).max(0.0));
                                                if give > 0.05 {
                                                    a.food -= give;
                                                    nb.food += give;
                                                    self.set_agent(*oid, nb);
                                                    self.adjust_trust(aid, oid.0, 0.08);
                                                    self.adjust_trust(*oid, aid.0, 0.12);
                                                    let _ = self.events.push(
                                                        tick_now,
                                                        vec![aid.0, oid.0],
                                                        "food_shared",
                                                        "agreeable villager shared surplus food",
                                                        None,
                                                    );
                                                    break 'share_loop;
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    let mut best_u = u_work;
                    let mut choice = 0u8; // 0=work, 1=social, 2=explore, 3=craft
                    if u_social > best_u { best_u = u_social; choice = 1; }
                    if u_explore > best_u { best_u = u_explore; choice = 2; }
                    if u_craft > best_u { choice = 3; }

                    if choice == 3 {
                        if self.rng.next_f64() < 0.25 * dt.min(1.0) {
                            if let Some(rname) = self.recipes.iter()
                                .find(|r| a.goods >= r.goods_cost && (r.skill_bit == 255 || a.knows & (1u64 << r.skill_bit) != 0))
                                .map(|r| r.name.clone())
                            {
                                a.goal = GOAL_WORK;
                                self.set_agent(aid, a.clone());
                                let _ = self.craft(aid, &rname);
                                if let Some(updated) = self.agent(aid) { a = updated; }
                            }
                        } else {
                            a.goal = GOAL_IDLE;
                        }
                    } else if choice == 1 {
                        a.goal = GOAL_IDLE;
                        a.social_need = (a.social_need - 6.0 * dt).max(0.0);
                        let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                        let mut target_pos: Option<[f64; 3]> = None;
                        for dx in -3..=3 {
                            for dz in -3..=3 {
                                if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                                    for (oid, opos) in nearby {
                                        if *oid != aid { target_pos = Some(*opos); break; }
                                    }
                                }
                                if target_pos.is_some() { break; }
                            }
                            if target_pos.is_some() { break; }
                        }
                        if let Some(tp) = target_pos {
                            let (tgx, tgz) = self.pos_to_cell(tp[0], tp[2]);
                            if let Some(&tcid) = by_pos.get(&(tgx, tgz)) {
                                let tc = cells_by_id[&tcid];
                                let _ = move_toward(self, pos, tc.gx, tc.gz, tc.ground_h, move_factor(&a) * dt);
                            }
                        }
                    } else if choice == 2 {
                        a.goal = GOAL_IDLE;
                        a.curiosity = (a.curiosity - 4.0 * dt).max(0.0);
                        let step_x = ((self.rng.next_f64() - 0.5) * 6.0).round() as i32;
                        let step_z = ((self.rng.next_f64() - 0.5) * 6.0).round() as i32;
                        let (cgx, cgz) = self.pos_to_cell(pos[0], pos[2]);
                        if let Some(&tcid) = by_pos.get(&(cgx + step_x, cgz + step_z)) {
                            let tc = cells_by_id[&tcid];
                            let _ = move_toward(self, pos, tc.gx, tc.gz, tc.ground_h, move_factor(&a) * dt);
                        }
                        if openness > 0.72 && self.rng.next_f64() < 0.03 * dt.min(1.0) {
                            let (gx, gz) = self.pos_to_cell(pos[0], pos[2]);
                            self.set_agent(aid, a.clone());
                            let r = if self.rng.next_f64() < 0.5 {
                                self.improvise_action(aid, "stick", "swing").map(|_| ())
                            } else {
                                self.shape_brick(aid, gx, gz).map(|_| ())
                            };
                            let _ = r;
                            if let Some(updated) = self.agent(aid) { a = updated; }
                        }
                    } else {
                        // Work utility: gather from sturdy plants above minimum biomass so flora can recover
                        if let Some((pid, plant)) = nearest_plant(&orgs_now, pos, 2.0) {
                            a.goal = GOAL_WORK;
                            let cell = cells_by_id[&plant.cell];
                            let arrived = move_toward(self, pos, cell.gx, cell.gz, cell.ground_h, move_factor(&a) * dt);
                            if arrived {
                                let bite = (plant.biomass * 0.2).min(0.2 * dt + 0.05) * move_factor(&a);
                                let mut p2 = plant;
                                p2.biomass -= bite;
                                self.set_organism(pid, p2);
                                a.goods += bite;
                            }
                        } else {
                            a.goal = GOAL_IDLE;
                        }
                    }
                } else if a.goods < 5.0 {
                    // dig: loosen spoil from the cell underfoot, then carry
                    // loose chunks (not built structures) into goods.
                    // Only below the working-stock target (5.0, the build
                    // surplus threshold): stocked villagers idle instead
                    // of digging forever — previously this fallback had
                    // no satiation and mined cells to bedrock.
                    a.goal = GOAL_DIG;
                    let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                    if let Some(&cid) = by_pos.get(&(cgx, cgz)) {
                        let cell = cells_by_id[&cid];
                        let arrived = move_toward(self, pos, cell.gx, cell.gz, cell.ground_h, move_factor(&a) * dt);
                        if arrived {
                            let mut best: Option<(f64, EntityId, Parcel)> = None;
                            for (pid2, ppos, pp) in parcels_now.iter().copied() {
                                if pp.fuel > 0.0 { continue; }
                                // Buildings/places are not loose loot.
                                if self.school(pid2).is_some() || self.shrine(pid2).is_some() || self.well(pid2).is_some() || self.market(pid2).is_some() { continue; }
                                let dx = ppos[0] - pos[0];
                                let dz = ppos[2] - pos[2];
                                let d2 = dx * dx + dz * dz;
                                if d2 < 1.44 && best.as_ref().map(|(bd, _, _)| d2 < *bd).unwrap_or(true) {
                                    best = Some((d2, pid2, pp));
                                }
                            }
                            if let Some((_, pid2, pp)) = best {
                                self.despawn(pid2);
                                parcels_now.retain(|(id, _, _)| *id != pid2);
                                a.goods += pp.mass;
                            } else if cell.ground_h > MIN_GROUND_H + 0.1
                                && self.rng.next_f64() < 2.0 * dt.min(1.0) {
                                // Bedrock guard + paced work rate (~2 digs/s
                                // at 60 Hz instead of one per tick).
                                let dirt = Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.9);
                                let spoil_ids = self.dig_and_spoil(EntityId(cid), 0.1, dirt).unwrap_or_default();
                                for sid in spoil_ids {
                                    if let (Some(sp), Some(spos)) = (self.parcel(sid), self.position(sid)) {
                                        parcels_now.push((sid, spos, sp));
                                    }
                                }
                                if self.rng.next_f64() < 0.04 * dt.min(1.0) {
                                    a.fracture = (a.fracture + 0.25).min(1.0);
                                    recompute_injury(&mut a);
                                    let _ = self.events.push(tick_now, vec![aid.0], "fracture",
                                        "villager cracked a bone digging", None);
                                }
                            }
                        }
                    }
                } else {
                    // Stocked and nothing else applies: idle (no dig loop).
                    a.goal = GOAL_IDLE;
                }
            }

            if a.health <= 0.0 {
                deaths.push(aid);
            } else {
                // Medicine administration: treat active disorders/illness from inventory or nearby herbalist
                let has_cond = !self.conditions(aid).is_empty();
                if has_cond || a.ill > 0.2 {
                    let meds = ["antiviral", "salve", "poultice", "painkiller", "herbal_remedy", "herbal_tea"];
                    let used_med = {
                        let inv = self.agent_inventory.get_mut(&aid.0);
                        if let Some(inv_map) = inv {
                            let found = meds.iter().find(|k| inv_map.get(**k).copied().unwrap_or(0.0) >= 0.5).copied();
                            if let Some(mk) = found {
                                if let Some(v) = inv_map.get_mut(mk) { *v = (*v - 1.0).max(0.0); }
                                if inv_map.get(mk).copied().unwrap_or(0.0) <= 0.01 { inv_map.remove(mk); }
                                Some(mk)
                            } else { None }
                        } else { None }
                    };
                    let near_healer = if used_med.is_none() {
                        let (cgx, cgz) = (pos[0].round() as i32, pos[2].round() as i32);
                        (-2..=2).any(|dx| (-2..=2).any(|dz| {
                            agents_by_cell.get(&(cgx + dx, cgz + dz)).map(|v| {
                                v.iter().any(|(oid, _)| *oid != aid && agents_at_start.iter().any(|(id0, a0)| id0 == oid && (a0.job == JOB_HERBALIST || a0.knows & KNOW_HERBAL != 0)))
                            }).unwrap_or(false)
                        }))
                    } else { false };
                    if used_med.is_some() || near_healer {
                        let heal = if used_med == Some("antiviral") { 0.45 } else { 0.28 };
                        let mut cl = self.ecs.entity_from_id(aid.0).try_get::<&ConditionList>(|c| c.clone()).unwrap_or_default();
                        for c in cl.0.iter_mut() {
                            c.severity = (c.severity - heal * dt).max(0.0);
                            c.duration_ticks = c.duration_ticks.saturating_sub(25);
                        }
                        cl.0.retain(|c| c.severity > 0.05 && c.duration_ticks > 0);
                        self.ecs.entity_from_id(aid.0).set(cl);
                        a.ill = (a.ill - heal * 0.6 * dt).max(0.0);
                        a.health = (a.health + 4.0 * dt).min(100.0);
                        recompute_injury(&mut a);
                        let _ = self.events.push(tick_now, vec![aid.0], "medicine_administered",
                            &format!("treated illness with {}", used_med.unwrap_or("herbalist care")), None);
                    }
                }
                // Waste generation & hauling to village dump cells
                if tick_now > 0 && tick_now % 180 == (aid.0 % 180) {
                    let inv = self.agent_inventory.entry(aid.0).or_default();
                    *inv.entry("waste".into()).or_insert(0.0) += 0.2;
                }
                if !self.dump_cells.is_empty() {
                    let waste_amt = self.agent_inventory.get(&aid.0).and_then(|m| m.get("waste")).copied().unwrap_or(0.0);
                    let is_collector = self.agent_team.get(&aid.0).map(|t| t == "Watch Patrol").unwrap_or(false);
                    if waste_amt >= (if is_collector { 0.2 } else { 0.8 }) {
                        let dc = EntityId(self.dump_cells[(aid.0 as usize) % self.dump_cells.len()]);
                        if let Some(mut cell) = self.cell(dc) {
                            cell.detritus += waste_amt * 0.5;
                            cell.pollution = (cell.pollution + waste_amt * 0.08).min(5.0);
                            self.set_cell(dc, cell);
                        }
                        if let Some(inv) = self.agent_inventory.get_mut(&aid.0) { inv.remove("waste"); }
                        let _ = self.events.push(tick_now, vec![aid.0, dc.0], "waste_dumped",
                            "hauled refuse to village trash dump", None);
                    }
                }
                // Occupation daily routine steering (macro village or explicit workplace, only when idle & fed/hydrated)
                let (_, _, tod) = self.calendar.date(tick_now);
                let hour = (tod as f64 / self.calendar.ticks_per_day.max(1) as f64) * 24.0;
                let has_routine = self.cell_size_m > 1.0 || self.agent_work_pos.contains_key(&aid.0);
                if has_routine && a.goal == GOAL_IDLE && a.hunger < 45.0 && a.thirst < 45.0 && a.health > 30.0 {
                    let target_xz = if (7.0..16.0).contains(&hour) {
                        self.agent_work_pos.get(&aid.0).copied()
                    } else if hour >= 20.0 || hour < 6.0 {
                        self.position(EntityId(a.home_cell)).map(|p| [p[0], p[2]])
                    } else { None };
                    if let Some([tx, tz]) = target_xz {
                        let mut p = self.position(aid).unwrap_or([0.0, 0.0, 0.0]);
                        let dx = tx - p[0];
                        let dz = tz - p[2];
                        let dist = (dx * dx + dz * dz).sqrt();
                        if dist > 1.5 {
                            let step = (1.6 * move_factor(&a) * dt).min(dist);
                            p[0] += (dx / dist) * step;
                            p[2] += (dz / dist) * step;
                            p[1] = self.ground_height_at(p[0], p[2]);
                            self.set_position(aid, p);
                        }
                    }
                }
                // Dynamic social class update from wealth & rank
                let wealth = a.coins + a.goods * 3.0;
                let rank_n = self.rank(aid).map(|r| r.rank).unwrap_or(0);
                let cls = if a.age > 9000.0 {
                    "elder"
                } else if wealth >= 60.0 || rank_n >= 3 {
                    "noble"
                } else if wealth >= 25.0 {
                    "merchant"
                } else if wealth >= 5.0 {
                    "working"
                } else {
                    "destitute"
                };
                self.agent_class.insert(aid.0, cls.into());

                self.tick_agent_behavior(aid, &mut a, dt);
                self.tick_person_mind(aid, &a, dt);
                self.set_agent(aid, a);
            }
        }
        // School: children near a school learn from a nearby adult (runs before informal peer teaching).
        for (sid, _) in self.schools() {
            let Some(spos) = self.position(sid) else { continue };
            let mut lessons_done: u64 = 0;
            for (cid2, _) in self.agents() {
                let Some(mut child) = self.agent(cid2) else { continue };
                if child.age >= ADULT_AGE { continue; }
                let cpos = self.position(cid2).unwrap_or([9e9, 0.0, 9e9]);
                let sdx = cpos[0] - spos[0];
                let sdz = cpos[2] - spos[2];
                if sdx * sdx + sdz * sdz > 6.25 { continue; }
                'teach: for (tid, teacher) in self.agents() {
                    if tid == cid2 || teacher.age < ADULT_AGE { continue; }
                    let tpos = self.position(tid).unwrap_or([9e9, 0.0, 9e9]);
                    let tdx = tpos[0] - cpos[0];
                    let tdz = tpos[2] - cpos[2];
                    if tdx * tdx + tdz * tdz > 6.25 { continue; }
                    for bit in 0..KNOW_COUNT {
                        let mask = 1u64 << bit;
                        if teacher.knows & mask != 0 && child.knows & mask == 0 {
                            child.knows |= mask;
                            child.know_used[bit] = tick_now;
                            self.set_agent(cid2, child);
                            self.adjust_trust(cid2, tid.0, 0.2);
                            self.adjust_trust(tid, cid2.0, 0.1);
                            lessons_done += 1;
                            let _ = self.events.push(tick_now, vec![tid.0, cid2.0, sid.0], "lesson",
                                &format!("child learned {} at school", know_name(bit as u8)), None);
                            break 'teach;
                        }
                    }
                }
            }
            if lessons_done > 0 {
                if let Some(mut sc) = self.school(sid) {
                    sc.lessons += lessons_done;
                    self.set_school(sid, sc);
                }
            }
        }
        // Teaching: villagers standing close may pass on a skill they know.
        for (aid, a) in &agents_at_start {
            let apos = self.position(*aid).unwrap_or([0.0, 0.0, 0.0]);
            for bit in 0..KNOW_COUNT {
                let mask = 1u64 << bit;
                if a.knows & mask == 0 { continue; }
                // Spatial: only check agents within 1.5 cells
                let (cgx, cgz) = (apos[0].round() as i32, apos[2].round() as i32);
                for dx in -2..=2 {
                    for dz in -2..=2 {
                        if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                            for (bid, _) in nearby {
                                if bid.0 == aid.0 { continue; }
                                let Some(mut b) = self.agent(*bid) else { continue };
                                if b.knows & mask != 0 { continue; }
                                if self.agent_traits.get(&(bid.0, "detail".to_string())).copied().unwrap_or(2.0) < 1.5 { continue; }
                                let bpos = self.position(*bid).unwrap_or([0.0, 0.0, 0.0]);
                                let dx2 = apos[0] - bpos[0];
                                let dz2 = apos[2] - bpos[2];
                                if dx2 * dx2 + dz2 * dz2 > 2.25 { continue; }
                                let att = 0.4 + b.attention.clamp(0.0, 1.0) * 0.9;
                                if self.rng.next_f64() < 0.3 * att * dt.min(1.0) {
                                    b.knows |= mask;
                                    b.know_used[bit] = tick_now;
                                    self.set_agent(*bid, b);
                                    self.adjust_trust(*bid, aid.0, 0.25);
                                    self.adjust_trust(*aid, bid.0, 0.1);
                                    let _ = self.events.push(tick_now, vec![aid.0, bid.0], "learn",
                                        &format!("learned {}", know_name(bit as u8)), None);
                                }
                            }
                        }
                    }
                }
            }
        }
        // Families: two fed, healthy neighbours may have a baby (cooldown
        // 500 ticks per parent, checked via the birth diary).
        let folks: Vec<(EntityId, Agent)> = self.agents();
        let folks_pos: BTreeMap<u64, [f64; 3]> = folks.iter()
            .map(|(id, _)| (id.0, self.position(*id).unwrap_or([0.0, 0.0, 0.0]))).collect();
        'pairs: for i in 0..folks.len() {
            for j in (i + 1)..folks.len() {
                let (aid, a) = folks[i].clone();
                let (bid, b) = folks[j].clone();
                if a.hunger >= 40.0 || b.hunger >= 40.0 || a.health < 60.0 || b.health < 60.0
                    || a.age < ADULT_AGE || b.age < ADULT_AGE
                    || a.food < 2.0 || b.food < 2.0 {
                    continue;
                }
                let pa = folks_pos[&aid.0];
                let pb = folks_pos[&bid.0];
                let dx = pa[0] - pb[0];
                let dz = pa[2] - pb[2];
                if dx * dx + dz * dz > 1.0 { continue; }
                let cooled = self.events.events.values().any(|e| {
                    e.kind == "birth"
                        && tick_now.saturating_sub(e.tick) < 500
                        && (e.actors.contains(&aid.0) || e.actors.contains(&bid.0))
                });
                if cooled { continue; }
                if self.rng.next_f64() >= 0.1 * dt.min(1.0) { continue; }
                if let (Some(mut a2), Some(mut b2)) = (self.agent(aid), self.agent(bid)) {
                    a2.food -= 1.0;
                    b2.food -= 1.0;
                    self.set_agent(aid, a2);
                    self.set_agent(bid, b2);
                }
                if let Ok(baby) = self.spawn_agent(EntityId(a.home_cell), 10.0, 100.0) {
                    if let Some(mut bb) = self.agent(baby) {
                        bb.age = 0.0;
                        bb.mother = aid.0;
                        bb.father = bid.0;
                        bb.job = JOB_NONE;
                        // Genetics/heredity: combine parent genetic hashes
                        let m_hash = if let Some(m) = self.agent(aid) { m.genetic_hash } else { fastrand::u64(..) };
                        let f_hash = if let Some(f) = self.agent(bid) { f.genetic_hash } else { fastrand::u64(..) };
                        bb.genetic_hash = m_hash.wrapping_mul(31).wrapping_add(f_hash);
                        self.set_agent(baby, bb);
                    }
                    self.set_kin(baby, aid.0, "mother");
                    self.set_kin(baby, bid.0, "father");
                    self.set_kin(aid, baby.0, "child");
                    self.set_kin(bid, baby.0, "child");
                    if let Some(m) = self.agent(aid) {
                        if m.mother != u64::MAX { self.set_kin(baby, m.mother, "maternal grandmother"); }
                        if m.father != u64::MAX { self.set_kin(baby, m.father, "maternal grandfather"); }
                    }
                    if let Some(f) = self.agent(bid) {
                        if f.mother != u64::MAX { self.set_kin(baby, f.mother, "paternal grandmother"); }
                        if f.father != u64::MAX { self.set_kin(baby, f.father, "paternal grandfather"); }
                    }
                    self.adjust_trust(aid, bid.0, 0.3);
                    self.adjust_trust(bid, aid.0, 0.3);
                    self.adjust_trust(baby, aid.0, 0.5);
                    self.adjust_trust(baby, bid.0, 0.5);
                    self.adjust_trust(aid, baby.0, 0.5);
                    self.adjust_trust(bid, baby.0, 0.5);
                    let _ = self.events.push(tick_now, vec![aid.0, bid.0, baby.0], "birth",
                        "a villager baby was born", None);
                }
                break 'pairs;
            }
        }
        // Gossip: neighbours swap diary knowledge (known event ids).
        {
            let latest = if self.events.next > 0 { Some(self.events.next - 1) } else { None };
            for (aid, _a) in &agents_at_start {
                let apos = self.position(*aid).unwrap_or([0.0, 0.0, 0.0]);
                let (cgx, cgz) = (apos[0].round() as i32, apos[2].round() as i32);
                for dx in -2..=2 {
                    for dz in -2..=2 {
                        if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                            for (bid, _) in nearby {
                                if bid.0 == aid.0 { continue; }
                                let bpos = self.position(*bid).unwrap_or([0.0, 0.0, 0.0]);
                                let dx2 = apos[0] - bpos[0];
                                let dz2 = apos[2] - bpos[2];
                                if dx2 * dx2 + dz2 * dz2 > 2.25 { continue; }
                                if self.rng.next_f64() >= 0.05 * dt.min(1.0) { continue; }
                                let mut learned: Vec<u64> = Vec::new();
                                if let Some(r) = self.relations(*aid) { learned.extend(r.known_events.iter().copied()); }
                                if let Some(r) = self.relations(*bid) { learned.extend(r.known_events.iter().copied()); }
                                if let Some(l) = latest {
                                    let involved = self.events.get(l).map(|e| e.actors.contains(&aid.0) || e.actors.contains(&bid.0)).unwrap_or(false);
                                    if involved { learned.push(l); }
                                }
                                let mut rel_a = self.relations(*aid).unwrap_or_default();
                                let mut rel_b = self.relations(*bid).unwrap_or_default();
                                let known_before = rel_a.known_events.len() + rel_b.known_events.len();
                                for ev in &learned { rel_a.known_events.insert(*ev); rel_b.known_events.insert(*ev); }
                                let learned_new = rel_a.known_events.len() + rel_b.known_events.len() > known_before;
                                self.set_relations(*aid, rel_a);
                                self.set_relations(*bid, rel_b);
                                if learned_new {
                                  if let Some(&ev) = learned.iter().max() {
                                    if let Some(e) = self.events.get(ev) {
                                        let txt = e.text.clone();
                                        let _ = self.events.push(tick_now, vec![aid.0, bid.0], "gossip",
                                            &format!("villager heard: {}", txt), None);
                                    }
                                  }
                                }
                                break;
                            }
                        }
                    }
                }
            }
        }
        // Festival every 30 days: retell the latest diary story, reaffirm trust.
        {
            let (_, day, tod) = self.calendar.date(tick_now);
            if tick_now > 0 && tod == 0 && day % 30 == 0 {
                let actors: Vec<u64> = folks.iter().map(|(id, _)| id.0).collect();
                let last_text = self.events.events.values().last().map(|e| e.text.clone()).unwrap_or_default();
                let _ = self.events.push(tick_now, actors, "festival",
                    &format!("harvest festival: elders retell: {}", last_text), None);
                for (aid, _a) in &agents_at_start {
                    let apos = self.position(*aid).unwrap_or([0.0, 0.0, 0.0]);
                    let (cgx, cgz) = (apos[0].round() as i32, apos[2].round() as i32);
                    let mut best: Option<(f64, u64)> = None;
                    for dx in -3..=3 {
                        for dz in -3..=3 {
                            if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                                for (bid, _) in nearby {
                                    if bid.0 == aid.0 { continue; }
                                    let bpos = self.position(*bid).unwrap_or([0.0, 0.0, 0.0]);
                                    let d = (apos[0] - bpos[0]).powi(2) + (apos[2] - bpos[2]).powi(2);
                                    if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, bid.0)); }
                                }
                            }
                        }
                    }
                    if let Some((d, bid)) = best {
                        if d < 9.0 { self.adjust_trust(*aid, bid, 0.05); }
                    }
                }
            }
        }
        // Shrine ceremony every 300 ticks reaffirms trust nearby.
        if tick_now > 0 && tick_now % 300 == 0 {
            for (shid, mut sh) in self.shrines() {
                sh.ceremonies += 1;
                self.set_shrine(shid, sh);
                let spos = self.position(shid).unwrap_or([9e9, 0.0, 9e9]);
                let (cgx, cgz) = (spos[0].round() as i32, spos[2].round() as i32);
                let mut near: Vec<EntityId> = Vec::new();
                for dx in -3..=3 {
                    for dz in -3..=3 {
                        if let Some(nearby) = agents_by_cell.get(&(cgx + dx, cgz + dz)) {
                            for (aid, _) in nearby {
                                let p = self.position(*aid).unwrap_or([9e9, 0.0, 9e9]);
                                if (p[0] - spos[0]).powi(2) + (p[2] - spos[2]).powi(2) <= 9.0 {
                                    near.push(*aid);
                                }
                            }
                        }
                    }
                }
                for i in 0..near.len() {
                    for j in (i + 1)..near.len() {
                        self.adjust_trust(near[i], near[j].0, 0.05);
                        self.adjust_trust(near[j], near[i].0, 0.05);
                    }
                }
                // Ritual practice: attendees rehearse one known skill,
                // refreshing its forgetting timer.
                for aid in &near {
                    if let Some(mut ag) = self.agent(*aid) {
                        for bit in 0..KNOW_COUNT {
                            if ag.knows & (1u64 << bit) != 0 { ag.know_used[bit] = tick_now; break; }
                        }
                        self.set_agent(*aid, ag);
                    }
                }
                let _ = self.events.push(tick_now, vec![shid.0], "ceremony",
                    "villagers gathered at the shrine", None);
            }
        }
        // Trade route: a caravan departs every 200 ticks from the
        // first market to the second, travels cell-by-cell (2 ticks
        // per cell), and exchanges stock on arrival.
        {
            let mkts = self.markets();
            if self.caravan.is_none() && tick_now > 0 && tick_now % 200 == 0 && mkts.len() >= 2 {
                let (fid, _) = mkts[0]; let (tid, _) = mkts[1];
                let fp = self.position(fid).unwrap_or([0.0, 0.0, 0.0]);
                let tp = self.position(tid).unwrap_or([0.0, 0.0, 0.0]);
                let dist = ((tp[0] - fp[0]).abs() + (tp[2] - fp[2]).abs()) as u64;
                let eta = tick_now + dist * 2 + 10;
                self.caravan = Some((fid.0, tid.0, eta));
                let _ = self.events.push(tick_now, vec![fid.0, tid.0], "caravan_departed",
                    &format!("trade caravan departed for market {} (eta tick {})", tid.0, eta), None);
            }
            if let Some((fid_raw, tid_raw, eta)) = self.caravan {
                if tick_now >= eta {
                    self.caravan = None;
                    let tid = EntityId(tid_raw);
                    if let Some((_, mut mkt)) = self.markets().into_iter().find(|(id, _)| id.0 == tid_raw) {
                        if mkt.goods_stock > 5.0 {
                            let sold = mkt.goods_stock * 0.5;
                            mkt.goods_stock -= sold;
                            let bought = (sold * mkt.goods_price / mkt.food_price.max(0.01)).min(20.0);
                            mkt.food_stock += bought;
                            mkt.coins += sold * mkt.goods_price - bought * mkt.food_price;
                            refresh_market_prices(&mut mkt);
                            self.set_market(tid, mkt);
                            let _ = self.events.push(tick_now, vec![fid_raw, tid_raw], "caravan_arrived",
                                &format!("trade caravan arrived: exchanged {:.2} goods for {:.2} food", sold, bought), None);
                        }
                    }
                }
            }
        }
        for aid_raw in build_events {
            let tick = self.clock.tick;
            let _ = self.events.push(tick, vec![aid_raw], "build", "villager built a shelter chunk at home", None);
        }
        for aid in deaths {
            if let Some(dead) = self.agent(aid) {
                let tick0 = self.clock.tick;
                // Choose living heir: partner first, else living child, else household store
                let living_partner = if dead.partner_id != 0 && dead.partner_id != u64::MAX && self.agent(EntityId(dead.partner_id)).is_some() {
                    Some(EntityId(dead.partner_id))
                } else { None };
                let living_child = living_partner.or_else(|| {
                    self.agents().into_iter()
                        .find(|(cid2, ca)| *cid2 != aid && (ca.mother == aid.0 || ca.father == aid.0))
                        .map(|(cid2, _)| cid2)
                });
                let dead_inv = self.agent_inventory.remove(&aid.0).unwrap_or_default();
                let (heir_id, heir_label) = if let Some(heir) = living_child {
                    if let Some(mut ha) = self.agent(heir) {
                        ha.food += dead.food;
                        ha.goods += dead.goods;
                        ha.coins += dead.coins;
                        self.set_agent(heir, ha);
                    }
                    let hinv = self.agent_inventory.entry(heir.0).or_default();
                    for (k, v) in dead_inv { *hinv.entry(k).or_insert(0.0) += v; }
                    (heir.0, "heir")
                } else {
                    let home = EntityId(dead.home_cell);
                    let mut hs = self.household_store(home).unwrap_or_default();
                    hs.food += dead.food;
                    hs.goods += dead.goods;
                    hs.coins += dead.coins;
                    self.set_household_store(home, hs);
                    (home.0, "household")
                };
                if dead.flux > 0.0 { self.add_residue(EntityId(dead.home_cell), CH_THERMAL, dead.flux); }
                if let Ok(eid) = self.events.push(tick0, vec![aid.0, heir_id], "inheritance",
                    &format!("{} inherited {:.1} food, {:.1} goods, {:.1} coins", heir_label, dead.food, dead.goods, dead.coins), None) {
                    for (cid2, ca) in self.agents() {
                        if ca.mother == aid.0 || ca.father == aid.0 || cid2.0 == heir_id {
                            self.remember(cid2, aid.0, eid);
                        }
                    }
                }
            }
            self.despawn(aid);
            let tick = self.clock.tick;
            let _ = self.events.push(tick, vec![aid.0], "death", "villager died", None);
        }
    }

    pub fn spawn_cohort(&mut self, cell_id: EntityId, species: u8, count: f64) -> Result<EntityId, String> {
        let mut pos = self.position(cell_id).ok_or("spawn_cohort: unknown cell")?;
        pos[1] += 0.02;
        let id = self.spawn_pose(pos, QUAT_IDENTITY);
        self.ecs.entity_from_id(id.0).set(Cohort { species, count, cell: cell_id.0 });
        Ok(id)
    }
    pub fn cohort(&self, id: EntityId) -> Option<Cohort> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Cohort>(|c| *c)
    }
    pub fn set_cohort(&mut self, id: EntityId, cohort: Cohort) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(cohort); }
    }
    pub fn cohorts(&self) -> Vec<(EntityId, Cohort)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(c) = self.cohort(id) { out.push((id, c)); }
        }
        out
    }

    /// One cohort tick: logistic growth limited by detritus food and
    /// moisture, cut by pollution, thinned by grazers on the same cell,
    /// constant mortality. Extinction feeds detritus back to the cell.
    pub fn tick_cohorts(&mut self, dt: f64) {
        let defs: BTreeMap<u8, SpeciesDef> = self.species.iter().map(|d| (d.id, d.clone())).collect();
        let mut cells: BTreeMap<u64, TerrainCell> = self.cells().into_iter().map(|(id, c)| (id.0, c)).collect();
        let mut grazer_bio: BTreeMap<u64, f64> = BTreeMap::new();
        for (_, o) in self.organisms() {
            if o.species == SP_GRAZER {
                *grazer_bio.entry(o.cell).or_insert(0.0) += o.biomass;
            }
        }
        let mut cohorts: BTreeMap<u64, Cohort> = self.cohorts().into_iter().map(|(id, c)| (id.0, c)).collect();
        let mut deaths: Vec<(u64, Cohort, Option<u64>)> = Vec::new();
        for (cid, cohort) in cohorts.clone().iter() {
            let def = defs.get(&cohort.species).cloned().unwrap_or_else(|| defs.get(&SP_INSECT).cloned().unwrap_or_else(SpeciesDef::insect));
            let Some(cell) = cells.get_mut(&cohort.cell) else { continue };
            let food = (cell.detritus * 2.0).min(1.0);
            let harm = 1.0 / (1.0 + def.pollution_coeff * cell.pollution);
            let kc = if def.carrying_capacity > 0.0 { def.carrying_capacity } else { f64::INFINITY };
            let growth = def.cohort_growth * dt * cohort.count
                * (1.0 - cohort.count / kc).max(0.0) * food * harm;
            let predation = grazer_bio.get(&cohort.cell).copied().unwrap_or(0.0) * 0.2 * dt;
            let mortality = cohort.count * def.cohort_mortality * dt;
            let eaten = (growth.max(0.0) * def.biomass_per * 0.5).min(cell.detritus);
            cell.detritus -= eaten;
            let new_count = (cohort.count + growth - predation - mortality).max(0.0);
            if new_count < 0.01 {
                cell.detritus += new_count * def.biomass_per;
                let cause = if cell.last_event != u64::MAX { Some(cell.last_event) } else { None };
                deaths.push((*cid, *cohort, cause));
                cohorts.remove(cid);
            } else {
                cohorts.get_mut(cid).unwrap().count = new_count;
            }
        }
        for (raw, c) in &cells { self.set_cell(EntityId(*raw), *c); }
        for (raw, c) in &cohorts { self.set_cohort(EntityId(*raw), *c); }
        for (cid, cohort, cause) in deaths {
            self.despawn(EntityId(cid));
            let tick = self.clock.tick;
            let def_name = defs.get(&cohort.species).map(|d| d.name.clone()).unwrap_or_else(|| "cohort".into());
            let _ = self.events.push(tick, vec![cid], "death",
                &format!("{} cohort died out", def_name), cause);
        }
    }

    /// Joules per unit of effect Flux (thermal bridge scale, plan §8 audit:
    /// thermal is the usable aspect — Flux converts to joules of heat).
    pub const FLUX_JOULES_PER_UNIT: f64 = 1.0e6;


    pub fn neighbors_of(&self, cell_id: EntityId) -> Vec<EntityId> {
        let Some(c) = self.cell(cell_id) else { return Vec::new() };
        let mut out = Vec::new();
        for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            if let Some(id) = self.cell_pos.get(&(c.gx + dx, c.gz + dz)) { out.push(*id); }
        }
        out
    }

    // ---------- Ring-Craft generic act engine (docs/RING_CRAFT_ENGINE.md) ----------

    fn source_state(&self, id: EntityId) -> Option<(f64, f64)> {
        if let Some(a) = self.agent(id) { return Some((a.flux, a.flux_max)); }
        self.source(id).map(|s| (s.amount, s.capacity))
    }
    fn set_source_amount(&mut self, id: EntityId, amount: f64) {
        if let Some(mut a) = self.agent(id) { a.flux = amount; self.set_agent(id, a); return; }
        if let Some(mut src) = self.source(id) { src.amount = amount; self.set_source(id, src); }
    }
    fn cell_for_entity(&self, id: EntityId) -> Option<(EntityId, TerrainCell)> {
        if let Some(c) = self.cell(id) { return Some((id, c)); }
        if let Some(o) = self.organism(id) {
            let cid = EntityId(o.cell);
            return self.cell(cid).map(|c| (cid, c));
        }
        let pos = self.position(id)?;
        let key = (pos[0].round() as i32, pos[2].round() as i32);
        let cid = *self.cell_pos.get(&key)?;
        self.cell(cid).map(|c| (cid, c))
    }
    fn medium_for_target(&self, target: EntityId, explicit: Option<u8>) -> Result<(u8, MaterialDef), String> {
        if let Some(id) = explicit { return Ok((id, self.material_def(id))); }
        if let Some((_, c)) = self.cell_for_entity(target) { return Ok((c.material, self.material_def(c.material))); }
        Ok((MAT_DIRT, self.material_def(MAT_DIRT)))
    }

    /// Store/Tap/Transfer mode handling (amount moves, losses become residue).
    fn act_transfer_modes(&mut self, actor: EntityId, req: &ActRequest, mode: u8) -> Result<ActOutcome, String> {
        let (a_amt, a_cap) = self.source_state(actor).ok_or("act: actor has no magic source")?;
        let (t_amt, t_cap) = self.source_state(req.target).ok_or("act: target has no magic source")?;
        if !req.draw.is_finite() || req.draw <= 0.0 { return Err("act: draw must be > 0".into()); }
        let residue_cell = self.cell_for_entity(req.target).map(|(id, _)| id)
            .or_else(|| self.cell_for_entity(actor).map(|(id, _)| id));
        let tick = self.clock.tick;
        if mode != MODE_TAP && req.draw > a_amt + 1e-9 {
            return Err(format!("insufficient flux: have {:.2}, need {:.2}", a_amt, req.draw));
        }
        match mode {
            MODE_STORE => {
                let mut amount = req.draw.min(a_amt);
                let mut kept = amount * 0.9;
                let room = (t_cap - t_amt).max(0.0);
                if kept > room { amount = room / 0.9; kept = amount * 0.9; }
                if amount <= 0.0 { return Err("act store: no room or no energy".into()); }
                self.set_source_amount(actor, a_amt - amount);
                self.set_source_amount(req.target, t_amt + kept);
                let loss = amount - kept;
                if let Some(cid) = residue_cell { self.add_residue(cid, req.aspect.min(CHANNEL_COUNT - 1), loss); }
                let _ = self.events.push(tick, vec![actor.0, req.target.0], "ringcraft_store",
                    &format!("stored {:.3} energy (kept {:.3})", amount, kept), None);
                Ok(ActOutcome { spent: amount, effect: kept, residue: loss, magnitude: kept, flipped: false, backlash: false })
            }
            MODE_TAP => {
                let room = (a_cap - a_amt).max(0.0);
                let amount = req.draw.min(t_amt).min(room);
                if amount <= 0.0 { return Err("act tap: reservoir empty or source full".into()); }
                self.set_source_amount(req.target, t_amt - amount);
                self.set_source_amount(actor, a_amt + amount);
                let _ = self.events.push(tick, vec![actor.0, req.target.0], "ringcraft_tap",
                    &format!("tapped {:.3} energy", amount), None);
                Ok(ActOutcome { spent: amount, effect: amount, residue: 0.0, magnitude: amount, flipped: false, backlash: false })
            }
            _ => { // MODE_TRANSFER (amount form)
                let amount = req.draw.min(a_amt);
                if amount <= 0.0 { return Err("act transfer: giver has no energy".into()); }
                let room = (t_cap - t_amt).max(0.0);
                let gained = (amount * 0.7).min(room);
                self.set_source_amount(actor, a_amt - amount);
                self.set_source_amount(req.target, t_amt + gained);
                let loss = amount - gained;
                if let Some(cid) = residue_cell { self.add_residue(cid, req.aspect.min(CHANNEL_COUNT - 1), loss); }
                // Wounds: Source givers track wounds; agent givers take bruising.
                if let Some(mut src) = self.source(actor) { src.wounds += amount * 0.1; self.set_source(actor, src); }
                if let Some(mut a) = self.agent(actor) { a.bruise = (a.bruise + amount * 0.01).min(1.0); recompute_injury(&mut a); self.set_agent(actor, a); }
                let _ = self.events.push(tick, vec![actor.0, req.target.0], "ringcraft_transfer",
                    &format!("transferred {:.3} energy (gained {:.3})", amount, gained), None);
                Ok(ActOutcome { spent: amount, effect: gained, residue: loss, magnitude: gained, flipped: false, backlash: false })
            }
        }
    }

    /// Generic Ring-Craft act: validate everything, resolve coupling/quality,
    /// spend through the ledger (spent = delivered effect + residue), then
    /// apply the bridge through the resolver commit path. Refusals spend
    /// nothing. See docs/RING_CRAFT_ENGINE.md.
    pub fn act_pattern(&mut self, actor: EntityId, req: ActRequest) -> Result<ActOutcome, String> {
        let pat: Option<PatternDef> = match &req.pattern {
            Some(id) => Some(self.pattern(id).ok_or_else(|| format!("act: unknown pattern {}", id))?),
            None => None,
        };
        let aspect = pat.as_ref().map(|p| p.aspect).unwrap_or(req.aspect);
        let pole0: i8 = pat.as_ref().map(|p| p.pole).unwrap_or(if req.pole < 0 { -1 } else { 1 });
        let mode = pat.as_ref().map(|p| p.mode).unwrap_or(req.mode);
        if aspect >= CHANNEL_COUNT { return Err("act: bad aspect".into()); }
        if !req.draw.is_finite() || req.draw <= 0.0 { return Err("act: draw must be > 0".into()); }
        if mode == MODE_STORE || mode == MODE_TAP || mode == MODE_TRANSFER {
            return self.act_transfer_modes(actor, &req, mode);
        }
        let (src_amt, _src_cap) = self.source_state(actor).ok_or("act: actor has no magic source")?;
        if src_amt <= 0.0 { return Err("act: source is empty".into()); }
        if req.draw > src_amt + 1e-9 {
            return Err(format!("insufficient flux: have {:.2}, need {:.2}", src_amt, req.draw));
        }
        let (_mid, mdef) = self.medium_for_target(req.target, req.medium)?;
        if let (Some(p), Some(mats)) = (&pat, None::<&Vec<u8>>) { let _ = (p, mats); }
        if let Some(p) = &pat {
            if !p.materials.is_empty() && !p.materials.contains(&_mid) {
                return Err(format!("act: pattern {} does not accept this material", p.id));
            }
        }
        let r = mdef.couplings[aspect];
        let g = if aspect == CH_ELECTRIC {
            (0.05 + 0.95 * mdef.electric_conductivity).clamp(0.0, 1.0)
        } else {
            (0.35 + 0.85 * r.abs()).clamp(0.0, 1.0)
        };
        if g <= 0.0 { return Err("act: medium does not couple to this channel".into()); }
        let q_skill = match self.agent(actor) { Some(a) if a.health < 20.0 => 0.5, _ => 1.0 };
        let q_pat = pat.as_ref().map(|p| p.fidelity).unwrap_or(1.0);
        let q = (q_pat * q_skill * req.quality.clamp(0.0, 1.0)).clamp(0.0, 1.0);
        let k = pat.as_ref().map(|p| p.cost_factor).unwrap_or(1.0);
        let qmin = pat.as_ref().map(|p| p.min_quality).unwrap_or(0.0);
        let pat_cap = pat.as_ref().map(|p| p.power_cap).unwrap_or(f64::INFINITY);
        let dcap = src_amt.min(mdef.flux_capacity.max(0.0)).min(pat_cap);
        let desired_spent = req.draw.min(src_amt);
        let power_desired = desired_spent / k;
        let raw = dcap * g * q;
        let power = raw.min(power_desired);
        if power <= 0.0 || !power.is_finite() { return Err("act: no power delivered (check medium/quality)".into()); }
        let mut spent = power * k;
        let base_eff = 0.8f64;
        let effect0 = spent * base_eff * q;
        let flipped = r != 0.0 && ((r > 0.0) != (pole0 > 0));
        let mut eff_pole: i8 = if flipped { -pole0 } else { pole0 };
        let backlash = qmin > 0.0 && q < qmin;
        let mut delivered = effect0;
        if backlash {
            let shortfall = ((qmin - q) / qmin).clamp(0.0, 1.0);
            delivered = effect0 * shortfall;
            eff_pole = -eff_pole;
        }
        let scale_b = delivered / effect0.max(1e-12);

        // Bridge planning (validates targets and caps BEFORE spending).
        let target = req.target;
        let mut effects: Vec<Effect> = Vec::new();
        let magnitude: f64;
        let mut used_scale: f64 = 1.0;
        let residue_cell: Option<EntityId>;
        match aspect {
            CH_THERMAL => {
                let (cid, _) = self.cell_for_entity(target).ok_or("act thermal: target has no cell")?;
                residue_cell = Some(cid);
                let mj = power * (1.0 + r.abs()) * eff_pole as f64 * scale_b;
                effects.push(Effect::HeatCell { cell: cid, mj });
                magnitude = mj;
            }
            CH_KINETIC => {
                let parcel = self.parcel(target).ok_or("act kinetic: target is not a parcel")?;
                if parcel.fixed { return Err("act kinetic: fixed parcel cannot be moved".into()); }
                let len = (req.dir[0] * req.dir[0] + req.dir[1] * req.dir[1] + req.dir[2] * req.dir[2]).sqrt();
                if !len.is_finite() || len <= 0.0 { return Err("act kinetic: direction must be nonzero".into()); }
                let dir = [req.dir[0] / len * eff_pole as f64, req.dir[1] / len * eff_pole as f64, req.dir[2] / len * eff_pole as f64];
                let dp = power * 0.5 * (1.0 + r.abs()) * scale_b;
                let speed = dp / parcel.mass.max(1e-6);
                effects.push(Effect::PushParcel { parcel: target, dir, speed });
                magnitude = speed;
                residue_cell = self.cell_for_entity(target).map(|(id, _)| id);
            }
            CH_ELECTRIC => {
                let (cid, _) = self.cell_for_entity(target).ok_or("act electric: target has no cell")?;
                residue_cell = Some(cid);
                let dq = power * (1.0 + r.abs()) * eff_pole as f64 * scale_b;
                effects.push(Effect::Charge { cell: cid, amount: dq });
                magnitude = dq;
            }
            CH_VITAL => {
                let t = self.agent(target).ok_or("act vital: target is not an agent")?;
                residue_cell = self.cell_for_entity(target).map(|(id, _)| id);
                if eff_pole > 0 {
                    let inj = t.burn + t.cut + t.bruise + t.fracture + t.ill + t.muscle + t.vessel + t.nerve;
                    if t.health >= 100.0 && inj <= 0.0 { return Err("act vital: target is already whole".into()); }
                    let gain_raw = power * 5.0 * scale_b;
                    let gain = gain_raw.min(100.0 - t.health).max(0.0);
                    used_scale = if gain_raw > 0.0 { gain / gain_raw } else { 1.0 };
                    magnitude = gain;
                    effects.push(Effect::Heal { target, amount: gain });
                } else {
                    let dmg = power * 0.05 * scale_b;
                    effects.push(Effect::Injure { target, kind: "ill".to_string(), amount: dmg });
                    magnitude = -dmg;
                }
            }
            CH_GROWTH => {
                let (cid, c) = self.cell_for_entity(target).ok_or("act growth: target has no cell")?;
                residue_cell = Some(cid);
                if eff_pole > 0 {
                    if c.water <= 0.05 { return Err("act growth: cell has no standing water".into()); }
                    let plants: Vec<EntityId> = self.organisms().iter().filter(|(_, o)| o.species == SP_PLANT && o.cell == cid.0).map(|(id, _)| *id).collect();
                    if plants.is_empty() { return Err("act growth: no plants on this cell".into()); }
                    let gain_raw = power * 0.5 * scale_b;
                    let gain = gain_raw.min(c.water * 2.0);
                    if gain <= 0.0 { return Err("act growth: nothing can grow here".into()); }
                    used_scale = gain / gain_raw.max(1e-12);
                    magnitude = gain;
                    let share = gain / plants.len() as f64;
                    for pid in plants { effects.push(Effect::FeedOrganism { organism: pid, biomass: share, energy: share * 0.3 }); }
                } else {
                    let plants: Vec<EntityId> = self.organisms().iter().filter(|(_, o)| o.species == SP_PLANT && o.cell == cid.0).map(|(id, _)| *id).collect();
                    if plants.is_empty() { return Err("act growth: no plants on this cell".into()); }
                    let take_raw = power * 0.5 * scale_b;
                    let total_biomass: f64 = plants.iter().filter_map(|id| self.organism(*id)).map(|o| o.biomass).sum();
                    let take = take_raw.min(total_biomass);
                    if take <= 0.0 { return Err("act growth: nothing to wither here".into()); }
                    used_scale = take / take_raw.max(1e-12);
                    magnitude = -take;
                    for pid in plants {
                        let o = self.organism(pid).unwrap();
                        let cut = take * (o.biomass / total_biomass.max(1e-12));
                        effects.push(Effect::FeedOrganism { organism: pid, biomass: -cut, energy: -cut * 0.3 });
                    }
                }
            }
            CH_BINDING => {
                let parcel = self.parcel(target).ok_or("act binding: target is not a parcel")?;
                residue_cell = self.cell_for_entity(target).map(|(id, _)| id);
                // Binding is a discrete connection state: intended pole decides
                // bind/release (resonance flip would make release impossible).
                if pole0 > 0 {
                    if parcel.fixed { return Err("act binding: parcel already bound".into()); }
                    effects.push(Effect::SetFixed { parcel: target, fixed: true });
                    magnitude = 1.0;
                } else {
                    if !parcel.fixed && parcel.bond == 0 { return Err("act binding: parcel is not bound".into()); }
                    effects.push(Effect::SetFixed { parcel: target, fixed: false });
                    magnitude = 0.0;
                }
                let _ = eff_pole;
            }
            CH_LIGHT => {
                let (cid, c) = self.cell_for_entity(target).ok_or("act light: target has no cell")?;
                residue_cell = Some(cid);
                let mut delta = power * 2.0 * eff_pole as f64 * scale_b;
                if eff_pole < 0 { delta = delta.max(-c.glow); }
                if delta == 0.0 { return Err("act light: nothing to change".into()); }
                effects.push(Effect::AdjustCell { cell: cid, glow_delta: delta, time_delta: 0.0, ground_delta: 0.0 });
                magnitude = c.glow + delta;
            }
            CH_MIND => {
                if actor == target { return Err("act mind: choose another agent".into()); }
                if self.agent(target).is_none() { return Err("act mind: target is not an agent".into()); }
                residue_cell = self.cell_for_entity(target).map(|(id, _)| id);
                effects.push(Effect::MindInfluence { actor, target, pole: eff_pole, effect: delivered });
                magnitude = delivered * 0.125;
            }
            CH_RATE => {
                let (cid, c) = self.cell_for_entity(target).ok_or("act rate: target has no cell")?;
                residue_cell = Some(cid);
                let delta = power * 0.1 * eff_pole as f64 * scale_b;
                let nt = c.time_scale + delta;
                if !(0.05..=3.0).contains(&nt) { return Err("act rate: rate already at its limit".into()); }
                effects.push(Effect::AdjustCell { cell: cid, glow_delta: 0.0, time_delta: delta, ground_delta: 0.0 });
                magnitude = nt;
            }
            _ => return Err("act: bad aspect".into()),
        }
        // Recompute spent from the actually delivered (capped) effect.
        let delivered_used = delivered * used_scale;
        if used_scale < 1.0 && q > 0.0 {
            spent = (delivered_used / (base_eff * q)).min(desired_spent);
        }
        if spent <= 0.0 || delivered_used < 0.0 { return Err("act: no effect delivered".into()); }
        let residue_amt = (spent - delivered_used).max(0.0);
        // Burn medium consumption (goods), validated before spending.
        let medium_used = if mode == MODE_BURN { power * pat.as_ref().map(|p| p.area).unwrap_or(0.0) } else { 0.0 };
        let actor_before = self.agent(actor);
        if medium_used > 0.0 {
            let a = actor_before.as_ref().ok_or("act burn: actor is not an agent")?;
            if a.goods < medium_used { return Err("act burn: not enough material".into()); }
        }
        let src_before = self.source(actor);
        let ledger_before = (self.flux_injected, self.flux_effect, self.flux_waste);
        let residue_before = residue_cell.and_then(|cid| self.residue.get(&cid.0).copied());
        // Spend from source.
        self.set_source_amount(actor, src_amt - spent);
        if medium_used > 0.0 {
            let mut a = self.agent(actor).unwrap();
            a.goods -= medium_used;
            self.set_agent(actor, a);
        }
        self.flux_effect += delivered_used;
        if residue_amt > 0.0 {
            if let Some(cid) = residue_cell { self.add_residue(cid, aspect, residue_amt); }
            else { self.flux_waste += residue_amt; }
        }
        // Binding release also clears pair bonds (validated above).
        let text = format!("{} aspect {} spent {:.3} effect {:.3} residue {:.3}{}",
            pat.as_ref().map(|p| p.id.clone()).unwrap_or_else(|| "inline".to_string()),
            aspect, spent, delivered_used, residue_amt,
            if backlash { " BACKLASH" } else if flipped { " flipped" } else { "" });
        let commit_res = self.commit_effects(&effects, &req.event_kind, &text, vec![actor.0, target.0]);
        if let Err(e) = commit_res {
            // Roll back source + ledger + residue exactly.
            if let Some(a) = actor_before { self.set_agent(actor, a); }
            if let Some(src) = src_before { self.set_source(actor, src); }
            self.flux_injected = ledger_before.0; self.flux_effect = ledger_before.1; self.flux_waste = ledger_before.2;
            if let Some(cid) = residue_cell {
                match residue_before { Some(v) => { self.residue.insert(cid.0, v); } None => { self.residue.remove(&cid.0); } }
            }
            if aspect == CH_BINDING && eff_pole < 0 {
                // release path may have cleared bonds only via SetFixed; nothing else applied on error
            }
            return Err(e);
        }
        if aspect == CH_BINDING && eff_pole < 0 {
            let _ = self.release_binding(target);
        }
        if aspect == CH_GROWTH && eff_pole < 0 {
            if let Some(cid) = residue_cell {
                if let Some(mut c) = self.cell(cid) { c.detritus += -magnitude; self.set_cell(cid, c); }
            }
        }
        Ok(ActOutcome { spent, effect: delivered_used, residue: residue_amt, magnitude, flipped, backlash })
    }

    /// Thermal magic: spend Flux to heat a cell. Conservation is enforced
    /// up front: insufficient Flux refuses BEFORE any effect is applied.
    /// Returns the cell's new heat (MJ). See cast_spell for the other
    /// bridged aspects (kinetic, growth, vital, earth, light).
    pub fn cast_thermal(&mut self, actor: EntityId, cell_id: EntityId, flux: f64) -> Result<f64, String> {
        let mut req = ActRequest::simple(CH_THERMAL, cell_id, flux);
        req.event_kind = "magic_thermal".to_string();
        self.act_pattern(actor, req)?;
        Ok(self.cell(cell_id).map(|c| c.heat).unwrap_or(0.0))
    }

    /// Spend Flux only after every validity check passed (a refused
    /// cast spends nothing).
    fn spend_flux(&mut self, actor: EntityId, flux: f64) -> Result<(), String> {
        let mut a = self.agent(actor).ok_or("spend_flux: actor not found")?;
        a.flux -= flux;
        self.set_agent(actor, a);
        self.flux_effect += flux;
        Ok(())
    }

    fn check_flux(&self, actor: EntityId, flux: f64) -> Result<Agent, String> {
        if !flux.is_finite() || flux <= 0.0 { return Err("cast: flux must be > 0".into()); }
        let a = self.agent(actor).ok_or("cast: not an agent")?;
        if a.flux < flux {
            return Err(format!("insufficient flux: have {:.2}, need {:.2}", a.flux, flux));
        }
        Ok(a)
    }

    /// Kinetic magic: shove a parcel. Core layer nudges its pose and
    /// records an Impulse kick waken-chrono applies next physics step.
    /// Fixed structures refuse. Returns kick speed (m/s).
    pub fn cast_kinetic(&mut self, actor: EntityId, parcel_id: EntityId, dir: [f64; 3], flux: f64) -> Result<f64, String> {
        let mut req = ActRequest::simple(CH_KINETIC, parcel_id, flux);
        req.event_kind = "magic_kinetic".to_string();
        req.dir = dir;
        Ok(self.act_pattern(actor, req)?.magnitude)
    }

    pub fn parcel_impulse(&self, id: EntityId) -> Option<Impulse> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Impulse>(|i| *i)
    }

    /// Drain pending impulses for the physics bridge (zeroed after read).
    pub fn take_impulses(&mut self) -> Vec<(EntityId, Impulse)> {
        let mut out = Vec::new();
        for (id, _, _) in self.parcels() {
            if let Some(imp) = self.parcel_impulse(id) {
                if imp.vx != 0.0 || imp.vy != 0.0 || imp.vz != 0.0 {
                    out.push((id, imp));
                    let e = self.ecs.entity_from_id(id.0);
                    if e.is_alive() { e.set(Impulse { vx: 0.0, vy: 0.0, vz: 0.0 }); }
                }
            }
        }
        out
    }

    /// Growth magic: feed plants on a cell with Flux. Needs standing
    /// water; biomass capped by that water, only used Flux spent.
    /// Returns biomass gained.
    pub fn cast_growth(&mut self, actor: EntityId, cell_id: EntityId, flux: f64) -> Result<f64, String> {
        let mut req = ActRequest::simple(CH_GROWTH, cell_id, flux);
        req.event_kind = "magic_growth".to_string();
        Ok(self.act_pattern(actor, req)?.magnitude)
    }

    /// Vital magic: heal a villager — health, then every detailed
    /// injury mends a little. Refuses spending nothing if already whole.
    pub fn cast_vital(&mut self, actor: EntityId, target: EntityId, flux: f64) -> Result<f64, String> {
        let mut req = ActRequest::simple(CH_VITAL, target, flux);
        req.event_kind = "magic_vital".to_string();
        Ok(self.act_pattern(actor, req)?.magnitude)
    }

    /// Electric magic: add charge to a cell (see tick_electric for flow and
    /// breakdown). Returns the cell's new charge.
    pub fn cast_electric(&mut self, actor: EntityId, cell_id: EntityId, flux: f64) -> Result<f64, String> {
        let mut req = ActRequest::simple(CH_ELECTRIC, cell_id, flux);
        req.event_kind = "magic_electric".to_string();
        self.act_pattern(actor, req)?;
        Ok(self.charge_of(cell_id))
    }

    /// Earth magic: raise/lower one cell (0.05 m per Flux unit).
    /// Refuses at the height clamp spending nothing. Returns new height.
    pub fn cast_earth(&mut self, actor: EntityId, cell_id: EntityId, flux: f64, raise: bool) -> Result<f64, String> {
        // Terrain shaping is Kinetic work with soil volume conserved: the
        // height delta comes from a donor (raise) or goes to a receiver
        // (lower), validated before any Flux is spent.
        self.check_flux(actor, flux)?;
        let c = self.cell(cell_id).ok_or("cast_earth: unknown cell")?;
        let delta = flux * 0.05;
        let neigh = self.neighbors_of(cell_id);
        if raise {
            let new_h = c.ground_h + delta;
            if new_h > 50.0 { return Err("cast_earth: ground already at its limit".into()); }
            let donor = neigh.iter().filter_map(|id| self.cell(*id))
                .filter(|n| n.ground_h - delta >= MIN_GROUND_H)
                .min_by(|a, b| a.ground_h.partial_cmp(&b.ground_h).unwrap_or(std::cmp::Ordering::Equal))
                .ok_or("cast_earth: no donor soil")?;
            let did = self.cell_pos.get(&(donor.gx, donor.gz)).copied().ok_or("cast_earth: donor lost")?;
            self.spend_flux(actor, flux)?;
            self.set_cell(cell_id, TerrainCell { ground_h: new_h, ..c });
            let mut d2 = self.cell(did).unwrap(); d2.ground_h -= delta; self.set_cell(did, d2);
            let tick = self.clock.tick;
            if let Ok(eid) = self.events.push(tick, vec![actor.0], "magic_earth",
                &format!("earth cast raised ground to {:.3} (soil from neighbour)", new_h), None) {
                let mut c3 = self.cell(cell_id).unwrap(); c3.last_event = eid; self.set_cell(cell_id, c3);
            }
            Ok(new_h)
        } else {
            let new_h = (c.ground_h - delta).max(MIN_GROUND_H);
            if new_h == c.ground_h { return Err("cast_earth: ground already at its limit".into()); }
            let actual = c.ground_h - new_h;
            let recv = neigh.iter().filter_map(|id| self.cell(*id))
                .filter(|n| n.ground_h + actual <= 50.0)
                .max_by(|a, b| a.ground_h.partial_cmp(&b.ground_h).unwrap_or(std::cmp::Ordering::Equal))
                .ok_or("cast_earth: no receiver soil")?;
            let rid = self.cell_pos.get(&(recv.gx, recv.gz)).copied().ok_or("cast_earth: receiver lost")?;
            self.spend_flux(actor, flux)?;
            self.set_cell(cell_id, TerrainCell { ground_h: new_h, ..c });
            let mut r2 = self.cell(rid).unwrap(); r2.ground_h += actual; self.set_cell(rid, r2);
            let tick = self.clock.tick;
            if let Ok(eid) = self.events.push(tick, vec![actor.0], "magic_earth",
                &format!("earth cast lowered ground to {:.3} (soil to neighbour)", new_h), None) {
                let mut c3 = self.cell(cell_id).unwrap(); c3.last_event = eid; self.set_cell(cell_id, c3);
            }
            Ok(new_h)
        }
    }

    /// Light magic: store glow in a cell (fades each terrain tick).
    pub fn cast_light(&mut self, actor: EntityId, cell_id: EntityId, flux: f64) -> Result<f64, String> {
        let mut req = ActRequest::simple(CH_LIGHT, cell_id, flux);
        req.event_kind = "magic_light".to_string();
        self.act_pattern(actor, req)?;
        Ok(self.cell(cell_id).map(|c| c.glow).unwrap_or(0.0))
    }

    /// Unified dispatch: thermal|kinetic|growth|vital|earth|light.
    /// `dir` = kinetic direction; for earth dir[0]>=0 raises, <0 lowers.
    /// Every aspect checks Flux+target BEFORE spending. Returns the
    /// effect magnitude per aspect.
    pub fn cast_spell(&mut self, aspect: &str, actor: EntityId, target: EntityId, flux: f64, dir: [f64; 3]) -> Result<f64, String> {
        match aspect {
            "thermal" => self.cast_thermal(actor, target, flux),
            "kinetic" => self.cast_kinetic(actor, target, dir, flux),
            "electric" => self.cast_electric(actor, target, flux),
            "growth" => self.cast_growth(actor, target, flux),
            "vital" => self.cast_vital(actor, target, flux),
            "earth" => self.cast_earth(actor, target, flux, dir[0] >= 0.0),
            "light" => self.cast_light(actor, target, flux),
            "mind" => self.cast_mind(actor, target, flux),
            "binding" => self.cast_binding(actor, target, flux),
            "time" | "rate" => self.cast_time(actor, target, flux),
            other => Err(format!("cast_spell: unknown aspect {} (thermal|kinetic|electric|growth|vital|earth|light|mind|binding|time)", other)),
        }
    }

    /// Validate every effect first (atomic: any invalid effect refuses
    /// the whole batch unchanged), then apply in order and log one event.
    pub fn commit_effects(&mut self, effects: &[Effect], kind: &str, text: &str, actors: Vec<u64>) -> Result<(), String> {
        // Phase 1: validate everything, apply nothing.
        for ef in effects {
            match ef {
                Effect::Injure { target, kind: ik, amount } => {
                    if self.agent(*target).is_none() { return Err("resolver: injure target is not an agent".into()); }
                    if !matches!(ik.as_str(), "burn" | "cut" | "bruise" | "fracture" | "ill" | "muscle" | "vessel" | "nerve") || !amount.is_finite() || *amount <= 0.0 {
                        return Err("resolver: bad injury".into());
                    }
                }
                Effect::Heal { target, amount } => {
                    if self.agent(*target).is_none() || !amount.is_finite() || *amount < 0.0 { return Err("resolver: bad heal".into()); }
                }
                Effect::TransferFood { from, to, amount } => {
                    let fa = self.agent(*from).ok_or("resolver: food source not an agent")?;
                    if self.agent(*to).is_none() || !amount.is_finite() || *amount < 0.0 || fa.food < *amount {
                        return Err("resolver: bad food transfer".into());
                    }
                }
                Effect::TransferGoods { from, to, amount } => {
                    let fa = self.agent(*from).ok_or("resolver: goods source not an agent")?;
                    if self.agent(*to).is_none() || !amount.is_finite() || *amount < 0.0 || fa.goods < *amount {
                        return Err("resolver: bad goods transfer".into());
                    }
                }
                Effect::HeatCell { cell, mj } => {
                    if self.cell(*cell).is_none() || !mj.is_finite() { return Err("resolver: bad heat cell".into()); }
                }
                Effect::PushParcel { parcel, dir, speed } => {
                    let pp = self.parcel(*parcel).ok_or("resolver: push target is not a parcel")?;
                    if pp.fixed || !speed.is_finite() || *speed < 0.0 || dir.iter().any(|v| !v.is_finite()) {
                        return Err("resolver: bad push".into());
                    }
                }
                Effect::GrantSkill { target, bit } => {
                    if self.agent(*target).is_none() || *bit as usize >= KNOW_COUNT { return Err("resolver: bad skill".into()); }
                }
                Effect::Harvest { actor, organism, amount, .. } => {
                    if self.agent(*actor).is_none() { return Err("resolver: harvest actor is not an agent".into()); }
                    let o = self.organism(*organism).ok_or("resolver: harvest target is not an organism")?;
                    if !amount.is_finite() || *amount < 0.0 || o.biomass < *amount { return Err("resolver: harvest amount invalid".into()); }
                }
                Effect::Charge { cell, amount } => {
                    if self.cell(*cell).is_none() || !amount.is_finite() { return Err("resolver: bad charge".into()); }
                }
                Effect::AdjustCell { cell, glow_delta, time_delta, ground_delta } => {
                    let c = self.cell(*cell).ok_or("resolver: adjust target is not a cell")?;
                    if !glow_delta.is_finite() || !time_delta.is_finite() || !ground_delta.is_finite() { return Err("resolver: bad cell adjustment".into()); }
                    let nh = c.ground_h + ground_delta;
                    if !(MIN_GROUND_H..=50.0).contains(&nh) { return Err("resolver: ground out of range".into()); }
                    let nt = c.time_scale + time_delta;
                    if !(0.0..=3.0).contains(&nt) { return Err("resolver: time scale out of range".into()); }
                }
                Effect::FeedOrganism { organism, biomass, energy } => {
                    let o = self.organism(*organism).ok_or("resolver: feed target is not an organism")?;
                    if !biomass.is_finite() || !energy.is_finite() || o.biomass + biomass < 0.0 || o.energy + energy < 0.0 { return Err("resolver: bad feed".into()); }
                }
                Effect::SetFixed { parcel, .. } => {
                    if self.parcel(*parcel).is_none() { return Err("resolver: fix target is not a parcel".into()); }
                }
                Effect::MindInfluence { actor, target, effect, .. } => {
                    if actor == target || self.agent(*actor).is_none() || self.agent(*target).is_none() || !effect.is_finite() || *effect < 0.0 { return Err("resolver: bad mind influence".into()); }
                }
            }
        }
        // Phase 2: apply in order.
        for ef in effects {
            match ef {
                Effect::Injure { target, kind: ik, amount } => {
                    let mut a = self.agent(*target).unwrap();
                    match ik.as_str() {
                        "burn" => a.burn = (a.burn + amount).min(1.0),
                        "cut" => a.cut = (a.cut + amount).min(1.0),
                        "bruise" => a.bruise = (a.bruise + amount).min(1.0),
                        "fracture" => a.fracture = (a.fracture + amount).min(1.0),
                        "muscle" => a.muscle = (a.muscle + amount).min(1.0),
                        "vessel" => a.vessel = (a.vessel + amount).min(1.0),
                        "nerve" => a.nerve = (a.nerve + amount).min(1.0),
                        _ => a.ill = (a.ill + amount).min(1.0),
                    }
                    recompute_injury(&mut a);
                    self.set_agent(*target, a);
                }
                Effect::Heal { target, amount } => {
                    let mut a = self.agent(*target).unwrap();
                    a.health = (a.health + amount).min(100.0);
                    let mend = amount * 0.01;
                    a.burn = (a.burn - mend).max(0.0);
                    a.cut = (a.cut - mend).max(0.0);
                    a.bruise = (a.bruise - mend).max(0.0);
                    a.fracture = (a.fracture - mend).max(0.0);
                    a.ill = (a.ill - mend).max(0.0);
                    recompute_injury(&mut a);
                    self.set_agent(*target, a);
                }
                Effect::TransferFood { from, to, amount } => {
                    let mut fa = self.agent(*from).unwrap(); fa.food -= amount; self.set_agent(*from, fa);
                    let mut ta = self.agent(*to).unwrap(); ta.food += amount; self.set_agent(*to, ta);
                }
                Effect::TransferGoods { from, to, amount } => {
                    let mut fa = self.agent(*from).unwrap(); fa.goods -= amount; self.set_agent(*from, fa);
                    let mut ta = self.agent(*to).unwrap(); ta.goods += amount; self.set_agent(*to, ta);
                }
                Effect::HeatCell { cell, mj } => {
                    let mut c = self.cell(*cell).unwrap(); c.heat += mj; self.set_cell(*cell, c);
                }
                Effect::PushParcel { parcel, dir, speed } => {
                    let len = (dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]).sqrt().max(1e-9);
                    let u = [dir[0] / len, dir[1] / len, dir[2] / len];
                    let cur = self.parcel_impulse(*parcel).unwrap_or(Impulse { vx: 0.0, vy: 0.0, vz: 0.0 });
                    let e = self.ecs.entity_from_id(parcel.0);
                    if e.is_alive() {
                        e.set(Impulse { vx: cur.vx + u[0] * speed, vy: cur.vy + u[1] * speed, vz: cur.vz + u[2] * speed });
                    }
                    if let Some(pos) = self.position(*parcel) {
                        let nudge = speed * 0.04;
                        self.set_position(*parcel, [pos[0] + u[0] * nudge, pos[1] + u[1] * nudge, pos[2] + u[2] * nudge]);
                    }
                }
                Effect::GrantSkill { target, bit } => {
                    let mut a = self.agent(*target).unwrap();
                    a.knows |= 1u64 << *bit;
                    a.know_used[*bit as usize] = self.clock.tick;
                    self.set_agent(*target, a);
                }
                Effect::Harvest { actor, organism, amount, food } => {
                    let mut o = self.organism(*organism).unwrap();
                    o.biomass -= amount;
                    self.set_organism(*organism, o);
                    let mut a = self.agent(*actor).unwrap();
                    if *food { a.food += amount * 0.8; } else { a.goods += amount; }
                    self.set_agent(*actor, a);
                }
                Effect::Charge { cell, amount } => {
                    let q = self.charge_of(*cell) + amount;
                    self.set_charge(*cell, q);
                }
                Effect::AdjustCell { cell, glow_delta, time_delta, ground_delta } => {
                    let mut c = self.cell(*cell).unwrap();
                    c.glow = (c.glow + glow_delta).max(0.0);
                    c.time_scale = (c.time_scale + time_delta).clamp(0.05, 3.0);
                    c.ground_h += ground_delta;
                    self.set_cell(*cell, c);
                }
                Effect::FeedOrganism { organism, biomass, energy } => {
                    let mut o = self.organism(*organism).unwrap();
                    o.biomass = (o.biomass + biomass).max(0.0);
                    o.energy = (o.energy + energy).max(0.0);
                    self.set_organism(*organism, o);
                }
                Effect::SetFixed { parcel, fixed } => {
                    let mut pp = self.parcel(*parcel).unwrap();
                    pp.fixed = *fixed;
                    self.set_parcel(*parcel, pp);
                }
                Effect::MindInfluence { actor, target, pole, effect } => {
                    let sgn = if *pole < 0 { -1.0 } else { 1.0 };
                    if let Some(mut ta) = self.agent(*target) {
                        ta.attention = (ta.attention + effect * 0.625 * sgn).clamp(0.2, 2.0);
                        self.set_agent(*target, ta);
                    }
                    self.adjust_trust(*target, actor.0, (effect * 0.125 * sgn) as f32);
                    self.adjust_trust(*actor, target.0, (effect * 0.0625 * sgn) as f32);
                }
            }
        }
        let tick = self.clock.tick;
        let _ = self.events.push(tick, actors, kind, text, None);
        Ok(())
    }

    /// Perception: plants, parcels and other agents within radius,
    /// sorted by (distance, id) — deterministic, only what is near.
    pub fn perceive(&self, actor: EntityId, radius: f64) -> Vec<Perceived> {
        let Some(ap) = self.position(actor) else { return Vec::new() };
        let r2 = radius.max(0.0) * radius.max(0.0);
        let mut out: Vec<Perceived> = Vec::new();
        let consider = |id: EntityId, kind: &'static str, out: &mut Vec<Perceived>| {
            if let Some(p) = self.position(id) {
                let dx = p[0] - ap[0];
                let dz = p[2] - ap[2];
                let d2 = dx * dx + dz * dz;
                if d2 <= r2 { out.push(Perceived { id, kind, dist: d2.sqrt() }); }
            }
        };
        for (id, _) in self.organisms() { consider(id, "organism", &mut out); }
        for (id, _, _) in self.parcels() { consider(id, "parcel", &mut out); }
        for (id, _) in self.agents() { if id != actor { consider(id, "agent", &mut out); } }
        out.sort_by(|x, y| x.dist.partial_cmp(&y.dist).unwrap_or(std::cmp::Ordering::Equal).then(x.id.0.cmp(&y.id.0)));
        out
    }

    /// Property-based action primitives (plan §8): the actor perceives,
    /// reaches (<= 3 m), and the resolver commits the effects.
    /// Verbs: harvest|gather <organism> <max bite>, push|hit <parcel|agent> <amount>,
    /// repair <agent> <health>, give|trade <agent> <amount>, eat <amount>, drink <cell> <amount>.
    pub fn act(&mut self, actor: EntityId, verb: &str, target_raw: u64, amount: f64) -> Result<String, String> {
        let a = self.agent(actor).ok_or("act: actor is not an agent")?;
        // Regulation enforcement: check explicit rules before allowing any action
        self.enforce_regulation(actor, verb, target_raw)?;
        let apos = self.position(actor).ok_or("act: actor has no position")?;
        let reach = |world: &World, id: EntityId| -> Result<(), String> {
            let tp = world.position(id).ok_or("act: target has no position")?;
            let dx = tp[0] - apos[0];
            let dz = tp[2] - apos[2];
            if dx * dx + dz * dz > 9.0 { return Err("act: target out of reach (3 m)".into()); }
            Ok(())
        };
        let eff = (if a.knows & KNOW_TOOL != 0 { 1.5 } else { 1.0 }) * move_factor(&a);
        match verb {
            "eat" => {
                let bite = if amount > 0.0 { amount.min(a.food) } else { 1.0f64.min(a.food) };
                if bite <= 0.0 { return Err("act eat: no food carried".into()); }
                let mut a2 = a;
                a2.food -= bite;
                a2.hunger = (a2.hunger - bite * 20.0).max(0.0);
                a2.health = (a2.health + bite * 2.0).min(100.0);
                self.set_agent(actor, a2);
                let tick = self.clock.tick;
                let _ = self.events.push(tick, vec![actor.0], "eat", &format!("ate {:.2} food by hand", bite), None);
                Ok(format!("ok: eat {:.2}", bite))
            }
            "harvest" | "gather" => {
                let target = EntityId(target_raw);
                reach(self, target)?;
                let org = self.organism(target).ok_or("act: target is not an organism")?;
                let frac = if verb == "harvest" { 0.3 } else { 0.2 };
                let want = if amount > 0.0 { amount } else { 0.3 };
                let amt = (org.biomass * frac).min(want * eff);
                if amt <= 0.0 { return Err("act: nothing to harvest".into()); }
                self.commit_effects(&[Effect::Harvest { actor, organism: target, amount: amt, food: verb == "harvest" }],
                    verb, &format!("{} by hand primitives", verb), vec![actor.0, target.0])?;
                Ok(format!("ok: {} {:.3}", verb, amt))
            }
            "push" => {
                let target = EntityId(target_raw);
                reach(self, target)?;
                let pp = self.parcel(target).ok_or("act push: target is not a parcel")?;
                if pp.fixed { return Err("act push: fixed parcel cannot be shoved by hand".into()); }
                let tp = self.position(target).unwrap();
                let speed = if amount > 0.0 { amount } else { 2.0 };
                self.commit_effects(&[Effect::PushParcel { parcel: target, dir: [tp[0] - apos[0], 0.0, tp[2] - apos[2]], speed }],
                    "push", "shoved parcel by hand", vec![actor.0, target.0])?;
                Ok(format!("ok: push {:.2} m/s", speed))
            }
            "hit" => {
                let target = EntityId(target_raw);
                reach(self, target)?;
                let amt = if amount > 0.0 { amount } else { 0.2 };
                if self.agent(target).is_some() {
                    self.commit_effects(&[Effect::Injure { target, kind: "bruise".into(), amount: amt }],
                        "hit", "struck a villager by hand", vec![actor.0, target.0])?;
                } else if self.parcel(target).is_some() {
                    let tp = self.position(target).unwrap();
                    self.commit_effects(&[Effect::PushParcel { parcel: target, dir: [tp[0] - apos[0], 0.0, tp[2] - apos[2]], speed: amt * 2.0 }],
                        "hit", "struck a parcel by hand", vec![actor.0, target.0])?;
                } else { return Err("act hit: target is not an agent or parcel".into()); }
                Ok("ok: hit".into())
            }
            "repair" => {
                let target = EntityId(target_raw);
                reach(self, target)?;
                let amt = if amount > 0.0 { amount } else { 5.0 };
                self.commit_effects(&[Effect::Heal { target, amount: amt }],
                    "repair", "tended a villager by hand", vec![actor.0, target.0])?;
                Ok(format!("ok: repair {:.2}", amt))
            }
            "give" => {
                let target = EntityId(target_raw);
                reach(self, target)?;
                if self.agent(target).is_none() { return Err("act give: target is not an agent".into()); }
                if amount <= 0.0 || a.food < amount { return Err("act give: not enough food".into()); }
                if self.trust_toward(actor, target.0) < -0.2 { return Err("act give: actor distrusts target".into()); }
                self.commit_effects(&[Effect::TransferFood { from: actor, to: target, amount }],
                    "give", "gave food by hand", vec![actor.0, target.0])?;
                self.adjust_trust(target, actor.0, 0.1);
                Ok("ok: give".into())
            }
            "trade" => {
                let target = EntityId(target_raw);
                reach(self, target)?;
                let t = self.agent(target).ok_or("act trade: target is not an agent")?;
                if amount <= 0.0 || a.food < amount || t.goods < amount { return Err("act trade: insufficient food/goods".into()); }
                self.commit_effects(&[
                    Effect::TransferFood { from: actor, to: target, amount },
                    Effect::TransferGoods { from: target, to: actor, amount },
                ], "trade", "traded food for goods by hand", vec![actor.0, target.0])?;
                Ok("ok: trade".into())
            }
            "drink" => {
                let target = EntityId(target_raw);
                reach(self, target)?;
                let mut c = self.cell(target).ok_or("act drink: target is not a cell")?;
                let amt = if amount > 0.0 { amount } else { 0.1 };
                if c.water < amt { return Err("act drink: not enough water here".into()); }
                c.water -= amt;
                self.set_cell(target, c);
                let mut a2 = self.agent(actor).unwrap();
                a2.hunger = (a2.hunger - amt * 100.0).max(0.0);
                self.set_agent(actor, a2);
                let tick = self.clock.tick;
                let _ = self.events.push(tick, vec![actor.0], "drink", "drank cell water", None);
                Ok("ok: drink".into())
            }
            other => Err(format!("act: unknown verb {} (harvest|gather|push|hit|repair|give|trade|eat|drink)", other)),
        }
    }

    /// Regulation enforcement: check if an action violates any of the actor's
    /// explicit rules (laws, norms, taboos). Returns Err if blocked, and
    /// increments the actor's regulation_violations counter on violation.
    ///
    /// Rule grammar (one rule per entry):
    ///   no_hit, no_trade, no_give, no_eat, no_drink, no_magic
    ///   curfew[:start:end]        — night hours when action is blocked (default 18000:24000)
    ///   no_leave_home             — actor cannot act while away from home_cell
    ///   max_flux:<n>              — actor cannot cast magic above flux n
    ///   no_cast:<verb>            — block a specific magic verb (cast_mind, cast_binding, cast_time)
    fn enforce_regulation(&mut self, actor: EntityId, verb: &str, _target_raw: u64) -> Result<(), String> {
        let a = match self.agent(actor) {
            Some(a) => a,
            None => return Ok(()),
        };
        if a.explicit_rules.is_empty() {
            return Ok(());
        }
        let now = self.clock.tick;
        let pos = self.position(actor);
        let mut blocked = false;
        let mut block_reason = String::new();
        for rule in &a.explicit_rules {
            let rule = rule.trim();
            let (rule_name, rule_arg) = match rule.find(':') {
                Some(i) => (&rule[..i], Some(&rule[i + 1..])),
                None => (rule, None),
            };
            let violates = match rule_name {
                "no_hit" => verb == "hit",
                "no_trade" => verb == "trade",
                "no_give" => verb == "give",
                "no_eat" => verb == "eat",
                "no_drink" => verb == "drink",
                "no_magic" => verb == "cast_mind" || verb == "cast_binding" || verb == "cast_time",
                "no_cast" => {
                    let target_verb = rule_arg.unwrap_or("");
                    verb == target_verb
                }
                "curfew" => {
                    let parts: Vec<&str> = rule_arg.unwrap_or("20:5").split(':').collect();
                    let start: u64 = parts.get(0).and_then(|s| s.parse().ok()).unwrap_or(20);
                    let end: u64 = parts.get(1).and_then(|s| s.parse().ok()).unwrap_or(5);
                    if start <= 24 && end <= 24 {
                        let h = self.calendar.hour_of_day(now);
                        if start <= end {
                            h >= start as f64 && h < end as f64
                        } else {
                            h >= start as f64 || h < end as f64
                        }
                    } else {
                        now >= start && now < end
                    }
                }
                "no_leave_home" => {
                    match pos {
                        Some(p) => {
                            // Check if actor is away from home cell
                            let home_cell = a.home_cell;
                            if let Some(home_pos) = self.position(EntityId(home_cell)) {
                                let dx = p[0] - home_pos[0];
                                let dz = p[2] - home_pos[2];
                                let dist2 = dx * dx + dz * dz;
                                dist2 > 1.0 // more than 1 cell away from home
                            } else {
                                false // home cell has no position, can't determine
                            }
                        }
                        None => false, // actor has no position, can't determine
                    }
                }
                "max_flux" => {
                    let limit: f64 = rule_arg.unwrap_or("0").parse().unwrap_or(0.0);
                    a.flux > limit
                }
                _ => false,
            };
            if violates {
                blocked = true;
                block_reason = rule_name.to_string();
                break;
            }
        }
        if blocked {
            let mut a = self.agent(actor).unwrap();
            a.regulation_violations += 1;
            self.set_agent(actor, a);
            return Err(format!(
                "act regulation: explicit rule '{}' blocks verb '{}'",
                block_reason, verb
            ));
        }
        Ok(())
    }

    /// Assembly invention: join loose parcels within reach into one new
    /// parcel (mass/fuel summed), record a discovery with provenance.
    /// Names containing tool/charcoal/herbal also teach that skill.
    pub fn assemble(&mut self, actor: EntityId, parts: &[u64], name: &str) -> Result<EntityId, String> {
        if name.trim().is_empty() { return Err("assemble: name required".into()); }
        if parts.len() < 2 { return Err("assemble: need at least 2 parts".into()); }
        let a = self.agent(actor).ok_or("assemble: actor is not an agent")?;
        let apos = self.position(actor).ok_or("assemble: actor has no position")?;
        let mut total_mass = 0.0;
        let mut total_vol = 0.0;
        let mut total_fuel = 0.0;
        let mut centre = [0.0f64; 3];
        let mut part_entities: Vec<EntityId> = Vec::new();
        for raw in parts {
            let pid = EntityId(*raw);
            let pp = self.parcel(pid).ok_or("assemble: a part is not a parcel")?;
            let ppos = self.position(pid).ok_or("assemble: part has no position")?;
            let dx = ppos[0] - apos[0];
            let dz = ppos[2] - apos[2];
            if dx * dx + dz * dz > 9.0 { return Err("assemble: a part is out of reach".into()); }
            total_mass += pp.mass;
            total_vol += pp.volume();
            total_fuel += pp.fuel;
            centre = [centre[0] + ppos[0] * pp.mass, centre[1] + ppos[1] * pp.mass, centre[2] + ppos[2] * pp.mass];
            part_entities.push(pid);
        }
        if total_mass <= 0.0 || total_vol <= 0.0 { return Err("assemble: parts have no mass".into()); }
        centre = [centre[0] / total_mass, centre[1] / total_mass, centre[2] / total_mass];
        let side = total_vol.cbrt().max(0.05);
        let mut assembled = Parcel::box_([side, side, side], total_mass, 0.8);
        assembled.fuel = total_fuel.min(total_mass);
        let new_id = self.spawn_parcel(centre, assembled);
        for pid in &part_entities { self.despawn(*pid); }
        let bit = if name.contains("tool") { Some(1u8) }
            else if name.contains("charcoal") { Some(0u8) }
            else if name.contains("herbal") { Some(2u8) }
            else { None };
        if let Some(b) = bit {
            let _ = self.commit_effects(&[Effect::GrantSkill { target: actor, bit: b }],
                "invention", &format!("assembled {}", name), vec![actor.0, new_id.0]);
        }
        // Discovery record with provenance: cause = actor's latest prior event.
        let cause = self.events.events.values().rev()
            .find(|e| e.actors.contains(&actor.0)).map(|e| e.id);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![actor.0, new_id.0], "discovery",
            &format!("invented {} from {} parts ({:.2} kg)", name, parts.len(), total_mass), cause);
        let _ = a;
        Ok(new_id)
    }

    /// Open invention: learn a skill from a bare tag signature (e.g.
    /// ["wood","sharp","handle"]) with NO pre-scripted recipe. The
    /// skill id is a hash of the sorted tag set, so the same novel
    /// combination always yields the same reproducible skill, whoever
    /// invents it. Refuses (free) when the actor lacks the goods cost.
    pub fn invent(&mut self, actor: EntityId, tags: &[&str], goods_cost: f64) -> Result<u64, String> {
        if tags.len() < 2 { return Err("invent: need at least 2 component tags".into()); }
        let mut norm: Vec<String> = tags.iter().map(|t| t.trim().to_lowercase()).filter(|t| !t.is_empty()).collect();
        norm.sort(); norm.dedup();
        if norm.len() < 2 { return Err("invent: need at least 2 distinct tags".into()); }
        let mut a = self.agent(actor).ok_or("invent: actor is not an agent")?;
        if a.goods < goods_cost { return Err("invent: not enough goods".into()); }
        let mut h: u64 = 0xcbf29ce484222325;
        for part in norm.join("+").bytes() { h ^= part as u64; h = h.wrapping_mul(0x100000001b3); }
        h |= 1; // 0 marks an empty slot
        let is_new = !a.invented.contains(&h);
        if is_new && !a.invented.contains(&0) { return Err("invent: invented-skill slots full (16)".into()); }
        a.goods -= goods_cost;
        if is_new { for slot in a.invented.iter_mut() { if *slot == 0 { *slot = h; break; } } }
        self.set_agent(actor, a);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![actor.0], if is_new { "invented" } else { "reinvented" },
            &format!("invented [{}] (skill {:#x})", norm.join("+"), h), None);
        Ok(h)
    }

    /// Craft the product of an invented skill: spends goods, spawns a
    /// parcel named by the inventing event. Requires the skill hash to
    /// be in the actor's invented set (learnable/teachable data, works
    /// for combinations no recipe names).
    pub fn craft_invented(&mut self, actor: EntityId, skill_hash: u64, goods_cost: f64) -> Result<EntityId, String> {
        let mut a = self.agent(actor).ok_or("craft_invented: actor is not an agent")?;
        if !a.invented.contains(&skill_hash) { return Err("craft_invented: skill not invented yet".into()); }
        if a.goods < goods_cost { return Err("craft_invented: not enough goods".into()); }
        let apos = self.position(actor).ok_or("craft_invented: actor has no position")?;
        a.goods -= goods_cost;
        self.set_agent(actor, a);
        let side = (goods_cost * 0.5).max(0.05);
        let id = self.spawn_parcel([apos[0], apos[1] + 0.4, apos[2]], Parcel::box_([side, side, side], goods_cost * 0.5, 0.8));
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![actor.0, id.0], "crafted_invention",
            &format!("crafted invention {:#x}", skill_hash), None);
        Ok(id)
    }

    /// Mind magic: influence another villager — trust rises both ways
    /// and one known skill is implanted. Returns skill bit+1, or 0.
    pub fn cast_mind(&mut self, actor: EntityId, target: EntityId, flux: f64) -> Result<f64, String> {
        // Mind influence changes drive-side state (trust/attention) through
        // the resolver. It never grants skills or memories directly.
        let mut req = ActRequest::simple(CH_MIND, target, flux);
        req.event_kind = "magic_mind".to_string();
        Ok(self.act_pattern(actor, req)?.magnitude)
    }

    /// Binding magic: bind a parcel to the ground (fixed) or release it.
    /// Returns 1 if now bound, 0 if released.
    pub fn cast_binding(&mut self, actor: EntityId, parcel_id: EntityId, flux: f64) -> Result<f64, String> {
        // Legacy toggle: bound parcel releases, free parcel binds.
        let parcel = self.parcel(parcel_id).ok_or("cast_binding: not a parcel")?;
        let mut req = ActRequest::simple(CH_BINDING, parcel_id, flux);
        req.event_kind = "magic_binding".to_string();
        req.pole = if parcel.fixed || parcel.bond != 0 { -1 } else { 1 };
        Ok(self.act_pattern(actor, req)?.magnitude)
    }

    /// Time magic: local process-rate multiplier on one cell (biology
    /// there runs faster/slower). Global tick never changes (plan §8).
    /// Returns the cell's new time scale.
    pub fn cast_time(&mut self, actor: EntityId, cell_id: EntityId, flux: f64) -> Result<f64, String> {
        let mut req = ActRequest::simple(CH_RATE, cell_id, flux);
        req.event_kind = "magic_time".to_string();
        self.act_pattern(actor, req)?;
        Ok(self.cell(cell_id).map(|c| c.time_scale).unwrap_or(1.0))
    }

    // ---------- Markets ----------
    pub fn spawn_market(&mut self, cell_id: EntityId) -> Result<EntityId, String> {
        let cell = self.cell(cell_id).ok_or("spawn_market: unknown cell")?;
        let mut pos = self.position(cell_id).unwrap_or([cell.gx as f64, cell.ground_h, cell.gz as f64]);
        pos[1] += 0.05;
        let id = self.spawn_pose(pos, QUAT_IDENTITY);
        self.ecs.entity_from_id(id.0).set(Market { food_price: 0.5, goods_price: 1.0, food_stock: 0.0, goods_stock: 0.0, coins: 50.0 });
        Ok(id)
    }
    pub fn market(&self, id: EntityId) -> Option<Market> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&Market>(|m| *m)
    }
    pub fn set_market(&mut self, id: EntityId, m: Market) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(m); }
    }
    pub fn household_store(&self, cell_id: EntityId) -> Option<HouseholdStore> {
        let e = self.ecs.entity_from_id(cell_id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&HouseholdStore>(|h| *h)
    }
    pub fn set_household_store(&mut self, cell_id: EntityId, hs: HouseholdStore) {
        let e = self.ecs.entity_from_id(cell_id.0);
        if e.is_alive() { e.set(hs); }
    }
    /// Home cells that have a household store, sorted by cell id.
    pub fn households(&self) -> Vec<(EntityId, TerrainCell)> {
        self.cells().into_iter().filter(|(id, _)| self.household_store(*id).is_some()).collect()
    }
    /// Agents sharing a household (same home cell), sorted by id.
    pub fn household_members(&self, home_cell: u64) -> Vec<EntityId> {
        self.agents().iter().filter(|(_, a)| a.home_cell == home_cell).map(|(id, _)| *id).collect()
    }

    pub fn markets(&self) -> Vec<(EntityId, Market)> {
        let mut out = Vec::new();
        for (raw, _) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(m) = self.market(id) { out.push((id, m)); }
        }
        out
    }

    // ---------- Grains <-> chunks ----------
    /// Nominal grain material density (kg/m3) for direct pile spawns.
    pub const GRAIN_DENSITY: f64 = 1000.0;

    pub fn spawn_grain_pile(&mut self, pos: [f64; 3], mass: f64, grain_radius: f64, fuel_density: f64) -> Result<EntityId, String> {
        if !mass.is_finite() || mass <= 0.0 { return Err("grain pile: mass must be > 0".into()); }
        if !grain_radius.is_finite() || grain_radius <= 0.0 { return Err("grain pile: radius must be > 0".into()); }
        if !(0.0..=1.0).contains(&fuel_density) { return Err("grain pile: fuel_density must be 0..1".into()); }
        let grain_vol = 4.0 / 3.0 * std::f64::consts::PI * grain_radius.powi(3);
        let id = self.spawn(pos);
        self.ecs.entity_from_id(id.0).set(GrainPile {
            mass, grain_radius,
            grain_count: mass / (Self::GRAIN_DENSITY * grain_vol),
            fuel_density,
        });
        Ok(id)
    }
    pub fn grain_pile(&self, id: EntityId) -> Option<GrainPile> {
        let e = self.ecs.entity_from_id(id.0);
        if !e.is_alive() { return None; }
        e.try_get::<&GrainPile>(|g| *g)
    }
    pub fn set_grain_pile(&mut self, id: EntityId, g: GrainPile) {
        let e = self.ecs.entity_from_id(id.0);
        if e.is_alive() { e.set(g); }
    }
    pub fn grain_piles(&self) -> Vec<(EntityId, [f64; 3], GrainPile)> {
        let mut out = Vec::new();
        for (raw, pos) in self.collect_transforms() {
            let id = EntityId(raw);
            if let Some(g) = self.grain_pile(id) { out.push((id, pos, g)); }
        }
        out
    }

    /// Deterministic particle seed positions for a DEM session from
    /// tracked grain piles (waken-dem): lattice + hashed jitter inside
    /// each pile's radius, capped at max_total. No RNG state touched.
    pub fn grain_particle_positions(&self, max_total: usize) -> Vec<[f64; 3]> {
        let mut out: Vec<[f64; 3]> = Vec::new();
        for (id, pos, g) in self.grain_piles() {
            if out.len() >= max_total { break; }
            let vol = g.mass / 1000.0;
            let pile_r = (3.0 * vol / (4.0 * std::f64::consts::PI)).cbrt().max(g.grain_radius * 4.0);
            let want = (g.grain_count.ceil() as usize).min(max_total - out.len()).max(1);
            let per_row = ((want as f64).cbrt().ceil() as usize).max(1);
            let spacing = if want > 1 { (2.0 * pile_r) / ((want as f64).cbrt()) } else { 0.0 };
            for i in 0..want {
                let layer = i / (per_row * per_row);
                let rem = i % (per_row * per_row);
                let ix = rem % per_row;
                let iz = (rem / per_row) % per_row;
                let mut hh = id.0 ^ (i as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
                hh ^= hh >> 33;
                let jx = ((hh % 1000) as f64 / 1000.0 - 0.5) * spacing * 0.5;
                hh ^= hh >> 29;
                let jz = ((hh % 1000) as f64 / 1000.0 - 0.5) * spacing * 0.5;
                out.push([
                    pos[0] + (ix as f64 - (per_row as f64 - 1.0) / 2.0) * spacing + jx,
                    pos[1] + g.grain_radius + layer as f64 * spacing * 0.8,
                    pos[2] + (iz as f64 - (per_row as f64 - 1.0) / 2.0) * spacing + jz,
                ]);
            }
        }
        out
    }

    /// Crumble a parcel into a tracked grain pile: mass conserved
    /// exactly, count = parcel volume / grain volume, fuel -> density.
    /// Fixed structures refuse (they do not crumble).
    pub fn chunk_to_grains(&mut self, parcel_id: EntityId, grain_radius: f64) -> Result<EntityId, String> {
        if !grain_radius.is_finite() || grain_radius <= 0.0 { return Err("crumble: grain radius must be > 0".into()); }
        let parcel = self.parcel(parcel_id).ok_or("crumble: not a parcel")?;
        if parcel.fixed { return Err("crumble: fixed parcel (structure) cannot crumble".into()); }
        let vol = parcel.volume();
        if vol <= 0.0 || !vol.is_finite() { return Err("crumble: parcel has no volume".into()); }
        let pos = self.position(parcel_id).unwrap_or([0.0, 0.0, 0.0]);
        let grain_vol = 4.0 / 3.0 * std::f64::consts::PI * grain_radius.powi(3);
        let fuel_density = if parcel.mass > 0.0 { (parcel.fuel / parcel.mass).clamp(0.0, 1.0) } else { 0.0 };
        let pile = GrainPile { mass: parcel.mass, grain_radius, grain_count: vol / grain_vol, fuel_density };
        let gid = self.spawn(pos);
        self.ecs.entity_from_id(gid.0).set(pile);
        self.despawn(parcel_id);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![parcel_id.0, gid.0], "crumbled",
            &format!("chunk crumbled into {:.1} grains ({:.3} kg)", pile.grain_count, pile.mass), None);
        Ok(gid)
    }

    /// Solidify a grain pile into one parcel shaped like `template`
    /// (scaled to pile mass at template density): mass conserved
    /// exactly, fuel restored from pile fuel density.
    pub fn grains_to_chunk(&mut self, grain_id: EntityId, template: Parcel) -> Result<EntityId, String> {
        let pile = self.grain_pile(grain_id).ok_or("solidify: not a grain pile")?;
        if template.mass <= 0.0 || template.volume() <= 0.0 { return Err("solidify: bad template".into()); }
        let scale = (pile.mass / template.mass).cbrt();
        let mut p = template;
        if p.radius > 0.0 { p.radius *= scale; p.size = [p.radius * 2.0; 3]; }
        else { p.size = [p.size[0] * scale, p.size[1] * scale, p.size[2] * scale]; }
        let min_extent = if p.radius > 0.0 { p.radius * 2.0 } else { p.size.iter().cloned().fold(f64::INFINITY, f64::min) };
        if !min_extent.is_finite() || min_extent < 0.01 {
            return Err("solidify: too little mass for this chunk size".into());
        }
        p.mass = pile.mass;
        p.fuel = (pile.fuel_density * pile.mass).min(pile.mass);
        let pos = self.position(grain_id).unwrap_or([0.0, 0.0, 0.0]);
        let cid = self.spawn(pos);
        self.ecs.entity_from_id(cid.0).set(p);
        self.despawn(grain_id);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![grain_id.0, cid.0], "solidified",
            &format!("grains solidified into a {:.3} kg chunk", p.mass), None);
        Ok(cid)
    }

    /// Merge two grain piles of the same grain size (mass-weighted
    /// position/fuel). Different grain sizes refuse.
    pub fn merge_grain_piles(&mut self, a: EntityId, b: EntityId) -> Result<EntityId, String> {
        if a == b { return Err("merge: same pile twice".into()); }
        let pa = self.grain_pile(a).ok_or("merge: first is not a grain pile")?;
        let pb = self.grain_pile(b).ok_or("merge: second is not a grain pile")?;
        if (pa.grain_radius - pb.grain_radius).abs() > 1e-12 {
            return Err("merge: grain sizes differ".into());
        }
        let posa = self.position(a).unwrap_or([0.0, 0.0, 0.0]);
        let posb = self.position(b).unwrap_or([0.0, 0.0, 0.0]);
        let mass = pa.mass + pb.mass;
        let pos = [(posa[0] * pa.mass + posb[0] * pb.mass) / mass,
                   (posa[1] * pa.mass + posb[1] * pb.mass) / mass,
                   (posa[2] * pa.mass + posb[2] * pb.mass) / mass];
        let merged = GrainPile {
            mass,
            grain_radius: pa.grain_radius,
            grain_count: pa.grain_count + pb.grain_count,
            fuel_density: (pa.fuel_density * pa.mass + pb.fuel_density * pb.mass) / mass,
        };
        let gid = self.spawn(pos);
        self.ecs.entity_from_id(gid.0).set(merged);
        self.despawn(a);
        self.despawn(b);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![a.0, b.0, gid.0], "merged_grains",
            &format!("grain piles merged ({:.3} kg)", mass), None);
        Ok(gid)
    }

    /// Wood-like fuel heat of combustion (J/kg) used by burn accounting.
    pub const FUEL_HEAT_J_PER_KG: f64 = 1.5e7;
    /// Parcel temperature above which fuel sustains burning (K).
    pub const IGNITION_TEMP_K: f64 = 700.0;
    /// Cell heat (MJ stored) that ignites fuel / scorches organisms.
    pub const SCORCH_HEAT_MJ: f64 = 1.0;

    fn apply_burn(&self, p: &mut Parcel, burn_kg: f64) -> f64 {
        // returns MJ of heat released to the surroundings (half of total;
        // the rest keeps the parcel hot this tick)
        let burn = burn_kg.min(p.fuel).max(0.0);
        if burn <= 0.0 { return 0.0; }
        p.fuel -= burn;
        p.ash += burn * 0.05;
        p.mass = (p.mass - burn * 0.95).max(p.ash + 0.001);
        let heat_j = burn * Self::FUEL_HEAT_J_PER_KG;
        let dt_k = heat_j / (p.mass.max(0.001) * 900.0);
        p.temp_k = (298.15 + dt_k.min(1500.0)).min(1800.0);
        heat_j * 0.5 / 1.0e6
    }

    pub fn cell_at(&self, gx: i32, gz: i32) -> Option<(EntityId, TerrainCell)> {
        self.cell_pos.get(&(gx, gz)).and_then(|id| self.cell(*id).map(|c| (*id, c)))
    }

    /// Light a parcel (set it burning if it has fuel). Manual ignition
    /// action; spread through hot cells happens in tick_fire.
    pub fn ignite_parcel(&mut self, id: EntityId) -> Result<(), String> {
        let mut p = self.parcel(id).ok_or("ignite: not a parcel")?;
        if p.fuel <= 0.0 { return Err("ignite: parcel has no fuel".into()); }
        p.temp_k = 900.0;
        self.set_parcel(id, p);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![id.0], "ignite", "parcel ignited", None);
        Ok(())
    }

    /// Burn up to `burn_kg` of a parcel's fuel right now: fuel -> ash +
    /// heat into the parcel (temperature) and its ground cell.
    pub fn burn_parcel(&mut self, id: EntityId, burn_kg: f64) -> Result<f64, String> {
        let mut p = self.parcel(id).ok_or("burn: not a parcel")?;
        if p.fuel <= 0.0 { return Err("burn: parcel has no fuel".into()); }
        let pos = self.position(id).unwrap_or([0.0, 0.0, 0.0]);
        let heat_mj = self.apply_burn(&mut p, burn_kg);
        let temp = p.temp_k;
        self.set_parcel(id, p);
        if let Some((cid, mut c)) = self.cell_at(pos[0].round() as i32, pos[2].round() as i32) {
            c.heat += heat_mj;
            self.set_cell(cid, c);
        }
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![id.0], "burn",
            &format!("burned {:.3} kg fuel", burn_kg.min(p.fuel + burn_kg)), None);
        Ok(temp)
    }

    /// Coarse-cadence chemistry: calls Cantera gas equilibrium and Reaktoro
    /// aqueous equilibrium via waken-chem FFI. Runs every tick but only on
    /// cells with water > 0 or temperature > ambient, since the solvers are
    /// expensive. Results update cell pH, CO2, and temperature.
    ///
    /// When the `chem` feature is disabled, this is a no-op stub and
    /// cell chemistry-lite (tick_cell_chemistry) handles chemistry instead.
    #[cfg(feature = "chem")]
    pub fn tick_chemistry(&mut self, dt: f64) {
        let cells: Vec<(EntityId, TerrainCell)> = self.cells();
        let tick = self.clock.tick;
        let coarse_stride = cells.len() > 1024;
        for (id, mut c) in cells {
            let is_wet = c.water > 1e-4;
            let is_hot = c.heat > 2.5;
            if !is_wet && !is_hot { continue; }
            if coarse_stride && ((id.0.wrapping_add(tick)) & 7) != 0 { continue; }

            let orig = c;
            if is_wet {
                let temp_c = c.temp_c.clamp(0.0, 100.0);
                let pressure_bar = 1.0 + c.water * 0.098;
                let h2o_kg = c.water.max(0.001);
                let co2_mol = c.co2.max(1e-5);
                let acid_mol = c.pollution.max(0.0) * 0.002;
                if let Ok(aq) = waken_chem::equilibrate_aqueous_generic(temp_c, pressure_bar, h2o_kg, co2_mol, acid_mol) {
                    let target_ph = if c.material == MAT_STONE {
                        (aq.ph + 0.6).min(7.8)
                    } else {
                        aq.ph
                    };
                    let blend = (0.35 * dt).clamp(0.05, 1.0);
                    c.ph = (c.ph + (target_ph - c.ph) * blend).clamp(0.0, 14.0);
                    c.co2 = (aq.co2aq_mol + aq.hco3_mol).clamp(0.0, co2_mol.max(0.05));
                    c.temp_c = (aq.t_k - 273.15).clamp(-50.0, 100.0);
                }
                if c.temp_c < 0.0 && c.water > 0.0 {
                    let _ = self.events.push(tick, vec![id.0], "chem_freeze", "cell water froze", None);
                }
            }

            if is_hot {
                let t0 = (c.temp_c + 273.15).clamp(298.15, 2500.0);
                if let Ok(eq) = waken_chem::equilibrate_hp_gas("gri30.yaml", t0, 101325.0, "CH4:1, O2:2, N2:7.52") {
                    let flame_frac = (c.heat / 25.0).clamp(0.0, 1.0);
                    let target_c = (eq.t - 273.15) * flame_frac + c.temp_c * (1.0 - flame_frac);
                    c.temp_c = (c.temp_c + (target_c - c.temp_c) * (0.15 * dt).clamp(0.02, 0.5)).clamp(-50.0, 2200.0);
                }
            }

            if (c.ph - orig.ph).abs() > 1e-4
                || (c.co2 - orig.co2).abs() > 1e-6
                || (c.temp_c - orig.temp_c).abs() > 1e-3
            {
                self.set_cell(id, c);
            }
        }
    }

    /// Stub when chem feature is disabled: chemistry-lite already ran in
    /// tick_cell_chemistry, so nothing to do here.
    #[cfg(not(feature = "chem"))]
    pub fn tick_chemistry(&mut self, _dt: f64) {
        let _ = _dt;
    }

    /// One full world tick in fixed causal order: terrain (water flows,
    /// erosion, decay, slope failure) -> fire (burning, spread, scorch) ->
    /// biology (grow/eat/die) -> agents (needs, work, teaching). Every
    /// subsystem reads the writes of the previous ones this same tick.
    pub fn tick_all(&mut self, dt: f64) {
        self.tick_terrain(dt);
        self.tick_residue(dt);
        self.tick_electric(dt);
        self.tick_inscriptions(dt);
        self.tick_calendar(dt);
        self.tick_fire(dt);
        self.tick_rust(dt);
        self.tick_weathering(dt);
        self.tick_chemistry(dt);

        // Apply exposure-history aging (rust, rot, biological growth) via Resolver
        let mut resolver = Resolver::new();
        resolver.apply_aging_from_exposure(self, dt);

        self.tick_biology(dt);
        self.tick_cohorts(dt);
        self.tick_agents(dt);
        self.tick_beliefs(dt);
        self.tick_muscles(dt);
        self.tick_parcels(dt);
        self.tick_scripts();
        self.enforce_bonds();

        // Rebuild chunks periodically to handle new cells/parcels.
        // Interval is settings.chunk_rebuild_ticks (60 = every second at 60 Hz);
        // 0 disables automatic rebuild.
        if self.settings.chunk_rebuild_ticks > 0 && self.clock.tick % self.settings.chunk_rebuild_ticks == 0 {
            self.rebuild_chunks();
        }

        // Validate and commit any queued operations through the Resolver
        let (applied, errors) = resolver.commit(self);
        if !errors.is_empty() {
            eprintln!("Resolver commit errors: {:?}", errors);
        }
        if applied > 0 {
            eprintln!("Resolver applied {} operations", applied);
        }
    }

    /// One fire tick: burning parcels consume fuel and heat their cell;
    /// cell heat diffuses/radiates; hot cells ignite neighbouring fuel
    /// and scorch organisms standing on them (death -> detritus).
    pub fn tick_fire(&mut self, dt: f64) {
        let mut cells: BTreeMap<u64, TerrainCell> = self.cells().into_iter().map(|(id, c)| (id.0, c)).collect();
        let mut by_pos: BTreeMap<(i32, i32), u64> = BTreeMap::new();
        for (raw, c) in &cells { by_pos.insert((c.gx, c.gz), *raw); }

        // 1) burning parcels
        for (pid, pos, mut p) in self.parcels() {
            if p.fuel > 0.0 && p.temp_k > Self::IGNITION_TEMP_K {
                let ts = {
                    let k = (pos[0].round() as i32, pos[2].round() as i32);
                    by_pos.get(&k).and_then(|cid| cells.get(cid)).map(|c| c.time_scale).unwrap_or(1.0)
                };
                let burn = (0.1 * dt * ts).min(p.fuel);
                let heat_mj = self.apply_burn(&mut p, burn);
                self.set_parcel(pid, p);
                let key = (pos[0].round() as i32, pos[2].round() as i32);
                if let Some(&cid) = by_pos.get(&key) {
                    if let Some(c) = cells.get_mut(&cid) { c.heat += heat_mj; }
                }
            } else if p.temp_k > 298.15 {
                p.temp_k = 298.15 + (p.temp_k - 298.15) * 0.5f64.powf(dt);
                self.set_parcel(pid, p);
            }
        }

        // 2) heat diffusion (sequential, deterministic) + radiation decay
        let frac = (0.05 * dt).clamp(0.0, 1.0);
        let ids: Vec<u64> = cells.keys().copied().collect();
        for &cid in &ids {
            let (gx, gz, heat) = { let c = &cells[&cid]; (c.gx, c.gz, c.heat) };
            if heat <= 0.0 { continue; }
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                if let Some(&nid) = by_pos.get(&(gx + dx, gz + dz)) {
                    let amt = cells[&cid].heat * frac;
                    if amt > 0.0 {
                        cells.get_mut(&cid).unwrap().heat -= amt;
                        cells.get_mut(&nid).unwrap().heat += amt;
                    }
                }
            }
        }
        let decay = 0.85f64.powf(dt);
        for c in cells.values_mut() { c.heat *= decay; }
        // Evaporation (phase change): stored heat boils cell water,
        // consuming latent heat (toy calibration: 1 water unit = 5 MJ).
        for c in cells.values_mut() {
            if c.water > 0.0 && c.heat > 0.0 {
                let evap = (c.heat / 5.0).min(c.water) * dt.min(1.0);
                c.water -= evap;
                c.heat -= evap * 5.0;
            }
        }
        for (raw, c) in &cells { self.set_cell(EntityId(*raw), *c); }

        // 3) ignition spread: parcels catch from their own cell's heat or
        // radiant heat from an adjacent hot cell (real fire spread jumps
        // cells by radiation long before conduction would).
        let mut ignite_events: Vec<u64> = Vec::new();
        for (pid, pos, p) in self.parcels() {
            if p.fuel > 0.0 && p.temp_k <= Self::IGNITION_TEMP_K {
                let (gx, gz) = (pos[0].round() as i32, pos[2].round() as i32);
                let mut hot = false;
                for (dx, dz) in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)] {
                    if let Some(&cid) = by_pos.get(&(gx + dx, gz + dz)) {
                        if cells[&cid].heat > Self::SCORCH_HEAT_MJ { hot = true; break; }
                    }
                }
                if hot {
                    let mut p2 = p; p2.temp_k = 750.0;
                    self.set_parcel(pid, p2);
                    ignite_events.push(pid.0);
                }
            }
        }

        // 4) scorch: organisms on hot cells die into detritus
        let mut burned_deaths: Vec<(u64, Organism, Option<u64>)> = Vec::new();
        for (oid, org) in self.organisms() {
            if let Some(cell) = cells.get(&org.cell) {
                if cell.heat > Self::SCORCH_HEAT_MJ {
                    let cause = if cell.last_event != u64::MAX { Some(cell.last_event) } else { None };
                    burned_deaths.push((oid.0, org, cause));
                }
            }
        }
        for (oid, org, _) in &burned_deaths {
            if let Some(cell) = cells.get_mut(&org.cell) { cell.detritus += org.biomass.max(0.0); }
            self.despawn(EntityId(*oid));
        }
        for (raw, c) in &cells { self.set_cell(EntityId(*raw), *c); }

        // 5) scorch injury: agents on hot cells are injured (healed by
        // herbal rest in tick_agents), not instantly killed.
        let mut injury_events: Vec<u64> = Vec::new();
        for (aid, mut a) in self.agents().into_iter() {
            if a.injury >= 1.0 { continue; }
            let pos = self.position(aid).unwrap_or([0.0, 0.0, 0.0]);
            let key = (pos[0].round() as i32, pos[2].round() as i32);
            if let Some(&cid) = by_pos.get(&key) {
                if cells[&cid].heat > Self::SCORCH_HEAT_MJ {
                    let before = a.injury;
                    a.burn = (a.burn + 0.25 * dt).min(1.0);
                    recompute_injury(&mut a);
                    let injury_before = a.injury;
                    self.set_agent(aid, a);
                    if before < 0.5 && injury_before >= 0.5 { injury_events.push(aid.0); }
                }
            }
        }
        let tick = self.clock.tick;
        for aid in injury_events {
            let _ = self.events.push(tick, vec![aid], "injured", "villager burned by cell heat", None);
        }
        for pid in ignite_events {
            let _ = self.events.push(tick, vec![pid], "ignited", "parcel caught fire from cell heat", None);
        }
        for (oid, org, cause) in burned_deaths {
            let name = if org.species == SP_PLANT { "plant" } else { "grazer" };
            let _ = self.events.push(tick, vec![oid], "burned",
                &format!("{} burned (biomass {:.3} became detritus)", name, org.biomass.max(0.0)), cause);
        }
    }

    /// Weathering decay: fixed structures (walls, roofs, built parcels) lose
    /// fuel-wood to rot on persistently wet ground; mass moves fuel -> ash.
    pub fn tick_weathering(&mut self, dt: f64) {
        for (pid, pos, p) in self.parcels() {
            if !p.fixed || p.fuel <= 0.0 { continue; }
            let (gx, gz) = (pos[0].round() as i32, pos[2].round() as i32);
            let wet = self.cell_at(gx, gz).map(|(_, c)| c.wet_history).unwrap_or(0.0);
            if wet <= 0.05 { continue; }
            let rot = (p.fuel * 0.002 * wet * dt).min(p.fuel);
            if rot <= 0.0 { continue; }
            let mut p2 = p;
            p2.fuel -= rot;
            p2.ash += rot;
            self.set_parcel(pid, p2);
        }
    }

    /// Rust: iron-bearing parcels oxidize faster when wet (and warm).
    /// Mass is conserved inside the parcel: iron converts to rust.
    pub fn tick_rust(&mut self, dt: f64) {
        let mut rusted_events: Vec<u64> = Vec::new();
        for (pid, pos, p) in self.parcels() {
            if p.iron <= 0.001 { continue; }
            let (gx, gz) = (pos[0].round() as i32, pos[2].round() as i32);
            let wet = self.cell_at(gx, gz).map(|(_, c)| c.water).unwrap_or(0.0);
            let warm = ((p.temp_k - 298.15) / 500.0).clamp(0.0, 1.0);
            let conv = (p.iron * 0.002 * dt * (0.2 + wet.min(1.0)) * (1.0 + warm)).min(p.iron);
            if conv <= 0.0 { continue; }
            let total = (p.iron + p.rust).max(1e-9);
            let before = p.rust / total;
            let mut p2 = p;
            p2.iron -= conv;
            p2.rust += conv;
            let after = p2.rust / total;
            self.set_parcel(pid, p2);
            if before < 0.5 && after >= 0.5 { rusted_events.push(pid.0); }
        }
        let tick = self.clock.tick;
        for pid in rusted_events {
            let _ = self.events.push(tick, vec![pid], "rusted", "iron parcel rusted through", None);
        }
    }

    /// Flowing water carries soil off steep/fast cells and drops it on
    /// gentler ones. Ground volume is conserved (src -e, dst +e).
    pub fn erode(&mut self, flows: &[((i32, i32), (i32, i32), f64)]) {
        if flows.is_empty() { return; }
        let mut state: BTreeMap<u64, TerrainCell> = BTreeMap::new();
        let mut dirty: std::collections::BTreeSet<u64> = std::collections::BTreeSet::new();
        for &(src_pos, dst_pos, amt) in flows {
            let (Some(&sid), Some(&did)) = (self.cell_pos.get(&src_pos), self.cell_pos.get(&dst_pos)) else { continue };
            let sc = match state.get(&sid.0) {
                Some(c) => *c,
                None => match self.cell(sid) {
                    Some(c) => { state.insert(sid.0, c); c }
                    None => continue,
                },
            };
            let dc = match state.get(&did.0) {
                Some(c) => *c,
                None => match self.cell(did) {
                    Some(c) => { state.insert(did.0, c); c }
                    None => continue,
                },
            };
            let slope_surf = (sc.surface() - dc.surface()).clamp(0.0, 2.0);
            let erod = self.erodibility(sc.material);
            let avail = (sc.ground_h - MIN_GROUND_H).max(0.0);
            let e = (amt * 0.03 * erod * slope_surf).min(0.2).min(avail);
            if e > 0.0 {
                state.get_mut(&sid.0).unwrap().ground_h -= e;
                state.get_mut(&did.0).unwrap().ground_h += e;
                dirty.insert(sid.0);
                dirty.insert(did.0);
            }
        }
        for raw in dirty {
            self.set_cell(EntityId(raw), state[&raw]);
        }
    }

    /// Landslide check: a cell whose slope to its lowest neighbour exceeds
    /// its material's stable slope — reduced by standing water (wet soil
    /// is weaker) — slumps material onto that neighbour. The failure event
    /// points at the cell's last disturbance (e.g. a dig) as its cause.
    pub fn check_slope_failures(&mut self) {
        let cells = self.cells();
        let mut by_pos: BTreeMap<(i32, i32), (EntityId, TerrainCell)> = BTreeMap::new();
        for (id, c) in &cells { by_pos.insert((c.gx, c.gz), (*id, *c)); }
        let mut deltas: BTreeMap<u64, f64> = BTreeMap::new();
        let mut events_to_push: Vec<(EntityId, f64, f64, Option<u64>)> = Vec::new();
        for (id, c) in &cells {
            let mut lowest: Option<(EntityId, TerrainCell)> = None;
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                if let Some(&(nid, nc)) = by_pos.get(&(c.gx + dx, c.gz + dz)) {
                    if lowest.map(|(_, lc)| nc.ground_h < lc.ground_h).unwrap_or(true) {
                        lowest = Some((nid, nc));
                    }
                }
            }
            let Some((nid, nc)) = lowest else { continue };
            let slope = c.ground_h - nc.ground_h;
            let wet_factor = 1.0 - c.water.min(0.5) * 0.5;
            let thresh = self.stable_slope(c.material) * self.cell_size_m.max(1.0) * wet_factor;
            // Hysteresis: cells sitting within 0.02 of the limit do not
            // re-fail every tick in microscopic slumps (event spam).
            if slope > thresh + 0.02 {
                let move_amt = (slope - thresh) * 0.5;
                // Accumulate deltas: a cell can lose to its lowest
                // neighbour and gain from an uphill neighbour in the
                // same tick. Applying per-pair snapshots overwrote
                // earlier transfers and destroyed sediment mass
                // (starter islands sank to MIN_GROUND_H).
                *deltas.entry(id.0).or_insert(0.0) -= move_amt;
                *deltas.entry(nid.0).or_insert(0.0) += move_amt;
                let cause = if c.last_event != u64::MAX { Some(c.last_event) } else { None };
                events_to_push.push((*id, c.water, move_amt, cause));
            }
        }
        for (raw, delta) in deltas {
            let id = EntityId(raw);
            if let Some(mut c) = self.cell(id) {
                c.ground_h = (c.ground_h + delta).clamp(MIN_GROUND_H, 50.0);
                self.set_cell(id, c);
            }
        }
        for (id, wet, amt, cause) in events_to_push {
            let tick = self.clock.tick;
            if let Ok(eid) = self.events.push(tick, vec![id.0], "slope_failure",
                &format!("slope failed (water {:.3}, moved {:.3})", wet, amt), cause) {
                if let Some(mut c) = self.cell(id) {
                    c.last_event = eid;
                    self.set_cell(id, c);
                }
            }
        }
    }
    fn collect_transforms(&self) -> Vec<(u64, [f64; 3])> {
        self.collect_poses().into_iter().map(|(id, p, _)| (id, p)).collect()
    }
    fn collect_poses(&self) -> Vec<(u64, [f64; 3], Quat)> {
        let mut out: Vec<(u64, [f64; 3], Quat)> = Vec::new();
        self.ecs.query::<&TransformComp>().build().each_entity(|e, t| {
            out.push((*e.id(), [t.x, t.y, t.z], [t.qw, t.qx, t.qy, t.qz]));
        });
        out.sort_by_key(|(id, _, _)| *id);
        out
    }

    /// One fixed tick. Solver systems will slot into this order in later phases.
    pub fn step(&mut self) {
        self.clock.advance(1);
        let tick = self.clock.tick;
        let _ = self.events.push(tick, vec![], "tick", &format!("tick {}", tick), None);
    }

    pub fn snapshot_hash(&self) -> u64 {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        let mix = |h: &mut u64, v: u64| { *h ^= v; *h = h.wrapping_mul(0x0000_0100_0000_01b3); };
        mix(&mut h, self.seed);
        mix(&mut h, self.clock.tick);
        mix(&mut h, self.rng.state);
        mix(&mut h, self.events.len() as u64);
        // Ids included: a save/load that swapped identities must not hash equal.
        let transforms = self.collect_poses();
        mix(&mut h, transforms.len() as u64);
        for (id, p, q) in &transforms {
            mix(&mut h, *id);
            mix(&mut h, p[0].to_bits()); mix(&mut h, p[1].to_bits()); mix(&mut h, p[2].to_bits());
            for v in q { mix(&mut h, v.to_bits()); }
        }
        for (id, c) in self.cells() {
            mix(&mut h, id.0 ^ 0x7465_7272_6169_6e21);
            mix(&mut h, c.gx as i64 as u64);
            mix(&mut h, c.gz as i64 as u64);
            mix(&mut h, c.ground_h.to_bits());
            mix(&mut h, c.water.to_bits());
            mix(&mut h, c.pollution.to_bits());
            mix(&mut h, c.heat.to_bits());
            mix(&mut h, c.detritus.to_bits());
            mix(&mut h, c.nutrients.to_bits());
            mix(&mut h, c.glow.to_bits());
            mix(&mut h, c.time_scale.to_bits());
            mix(&mut h, c.material as u64);
            mix(&mut h, c.last_event);
        }
        for (id, _) in self.agents() {
            if let Some(rel) = self.relations(id) {
                for (other, t) in &rel.trust {
                    mix(&mut h, id.0 ^ 0x7472_7573_7400_0001);
                    mix(&mut h, *other);
                    mix(&mut h, t.to_bits() as u64);
                }
                for ev in &rel.known_events {
                    mix(&mut h, id.0 ^ 0x6e65_7773_0000_0001);
                    mix(&mut h, *ev);
                }
            }
        }
        for (id, c) in self.cohorts() {
            mix(&mut h, id.0 ^ 0x636f_686f_7274_2121);
            mix(&mut h, c.species as u64);
            mix(&mut h, c.count.to_bits());
            mix(&mut h, c.cell);
        }
        for (id, a) in self.agents() {
            mix(&mut h, id.0 ^ 0x6167_656e_7473_2121);
            mix(&mut h, a.hunger.to_bits());
            mix(&mut h, a.health.to_bits());
            mix(&mut h, a.food.to_bits());
            mix(&mut h, a.goods.to_bits());
            mix(&mut h, a.home_cell);
            mix(&mut h, a.goal as u64);
            mix(&mut h, a.knows);
            for u in a.know_used { mix(&mut h, u); }
            mix(&mut h, a.flux.to_bits());
            mix(&mut h, a.flux_max.to_bits());
            mix(&mut h, a.injury.to_bits());
            mix(&mut h, a.job as u64);
            mix(&mut h, a.coins.to_bits());
            mix(&mut h, a.age.to_bits());
            mix(&mut h, a.mother);
            mix(&mut h, a.father);
            mix(&mut h, a.burn.to_bits());
            mix(&mut h, a.cut.to_bits());
            mix(&mut h, a.bruise.to_bits());
            mix(&mut h, a.fracture.to_bits());
            mix(&mut h, a.ill.to_bits());
            mix(&mut h, a.blood.to_bits());
        }
        for (child, parent) in &self.parents {
            mix(&mut h, *child ^ 0x7061_7265_6e74_2121);
            mix(&mut h, *parent);
        }
        for (id, r) in &self.rotation_overrides {
            mix(&mut h, *id ^ 0x726f_7472_2121_0001);
            for v in r { mix(&mut h, v.to_bits()); }
        }
        for (id, r) in &self.scale_overrides {
            mix(&mut h, *id ^ 0x7363_616c_6521_0001);
            for v in r { mix(&mut h, v.to_bits()); }
        }
        for (id, n) in &self.name_overrides {
            mix(&mut h, *id ^ 0x6e61_6d65_2121_0001);
            for b in n.bytes() { mix(&mut h, b as u64); }
        }
        for id in &self.hidden_entities {
            mix(&mut h, *id ^ 0x6869_6464_656e_2100);
        }
        for (id, tags) in &self.editor_components {
            mix(&mut h, *id ^ 0x636f_6d70_2121_0001);
            for t in tags { for b in t.bytes() { mix(&mut h, b as u64); } }
        }
        for (id, o) in self.organisms() {
            mix(&mut h, id.0 ^ 0x6f72_6761_6e69_736d);
            mix(&mut h, o.species as u64);
            mix(&mut h, o.biomass.to_bits());
            mix(&mut h, o.energy.to_bits());
            mix(&mut h, o.cell);
            mix(&mut h, o.age.to_bits());
            mix(&mut h, o.sick.to_bits());
        }
        for (id, _, parcel) in self.parcels() {
            mix(&mut h, id.0 ^ 0x9e37_79b9_7f4a_7c15);
            for v in parcel.size { mix(&mut h, v.to_bits()); }
            mix(&mut h, parcel.radius.to_bits());
            mix(&mut h, parcel.mass.to_bits());
            mix(&mut h, parcel.friction.to_bits());
            mix(&mut h, parcel.restitution.to_bits());
            mix(&mut h, parcel.fixed as u64);
            mix(&mut h, parcel.fuel.to_bits());
            mix(&mut h, parcel.ash.to_bits());
            mix(&mut h, parcel.temp_k.to_bits());
            mix(&mut h, parcel.iron.to_bits());
            mix(&mut h, parcel.rust.to_bits());
        }
        for (id, _) in self.households() {
            if let Some(hs) = self.household_store(id) {
                mix(&mut h, id.0 ^ 0x686f_7573_6568_2121);
                mix(&mut h, hs.food.to_bits());
                mix(&mut h, hs.goods.to_bits());
            }
        }
        for (id, _, g) in self.grain_piles() {
            mix(&mut h, id.0 ^ 0x6772_6169_6e73_2121);
            mix(&mut h, g.mass.to_bits());
            mix(&mut h, g.grain_radius.to_bits());
            mix(&mut h, g.grain_count.to_bits());
            mix(&mut h, g.fuel_density.to_bits());
        }
        for (id, m) in self.markets() {
            mix(&mut h, id.0 ^ 0x6d61_726b_6574_2121);
            mix(&mut h, m.food_price.to_bits());
            mix(&mut h, m.goods_price.to_bits());
            mix(&mut h, m.food_stock.to_bits());
            mix(&mut h, m.goods_stock.to_bits());
            mix(&mut h, m.coins.to_bits());
        }
        mix(&mut h, self.flux_injected.to_bits());
        mix(&mut h, self.flux_effect.to_bits());
        mix(&mut h, self.flux_waste.to_bits());
        mix(&mut h, self.ground_charge.to_bits());
        mix(&mut h, self.calendar_day);
        for (id, src) in self.sources() {
            mix(&mut h, id.0 ^ 0x736f_7572_6365_2121);
            mix(&mut h, src.amount.to_bits()); mix(&mut h, src.capacity.to_bits()); mix(&mut h, src.wounds.to_bits());
        }
        for (id, ins) in self.inscriptions() {
            mix(&mut h, id.0 ^ 0x696e_7363_2121_0001);
            mix(&mut h, ins.state as u64); mix(&mut h, ins.integrity.to_bits());
            mix(&mut h, ins.substrate); mix(&mut h, ins.cooldown_until);
        }
        for (id, _) in self.cells() {
            let q = self.charge_of(id);
            if q != 0.0 { mix(&mut h, id.0 ^ 0x6368_6172_6765_2121); mix(&mut h, q.to_bits()); }
        }
        for (cid, amounts) in &self.residue {
            mix(&mut h, *cid ^ 0x7265_7369_6475_2121);
            for v in amounts { mix(&mut h, v.to_bits()); }
        }
        for (id, m) in self.muscles() {
            mix(&mut h, id.0 ^ 0x6d75_7363_6c65_2121);
            mix(&mut h, m.a); mix(&mut h, m.b);
            mix(&mut h, m.rest_dx.to_bits()); mix(&mut h, m.rest_dy.to_bits()); mix(&mut h, m.rest_dz.to_bits());
            mix(&mut h, m.stiffness.to_bits()); mix(&mut h, m.damage.to_bits());
        }
        for ((aid, lore), conf) in &self.beliefs {
            mix(&mut h, *aid ^ 0x6265_6c69_6566_2121);
            mix(&mut h, conf.to_bits());
            for b in lore.bytes() { mix(&mut h, b as u64); }
        }
        for (name, lines) in &self.scripts {
            mix(&mut h, 0x7363_7269_7074_2121);
            for b in name.bytes() { mix(&mut h, b as u64); }
            mix(&mut h, lines.len() as u64);
            for line in lines {
                for b in line.bytes() { mix(&mut h, b as u64); }
            }
        }
        for (id, name) in &self.script_attachments {
            mix(&mut h, *id ^ 0x6174_7461_6368_2121);
            for b in name.bytes() { mix(&mut h, b as u64); }
        }
        for ((id, var_name), val) in &self.script_vars {
            mix(&mut h, *id ^ 0x7363_7276_6172_2121);
            for b in var_name.bytes() { mix(&mut h, b as u64); }
            mix(&mut h, val.to_bits());
        }
        for (id, hatch_tick) in &self.egg_hatches {
            mix(&mut h, *id ^ 0x6567_6768_6174_2121);
            mix(&mut h, *hatch_tick);
        }
        mix(&mut h, self.biology_tick ^ 0x6269_6f74_6963_2121);
        for ((id, field), val) in &self.organism_overrides {
            mix(&mut h, *id ^ 0x6f72_676f_7672_2121);
            for b in field.bytes() { mix(&mut h, b as u64); }
            mix(&mut h, val.to_bits());
        }
        for (sp_id, field, val) in &self.species_mods {
            mix(&mut h, (*sp_id as u64) ^ 0x7370_6d6f_6473_2121);
            for b in field.bytes() { mix(&mut h, b as u64); }
            mix(&mut h, val.to_bits());
        }
        for ((id, trait_name), val) in &self.agent_traits {
            mix(&mut h, *id ^ 0x6167_7472_2121);
            for b in trait_name.bytes() { mix(&mut h, b as u64); }
            mix(&mut h, val.to_bits());
        }
        for (sp_id, name, sci, parent) in &self.custom_species {
            mix(&mut h, (*sp_id as u64) ^ 0x6373_7073_2121);
            mix(&mut h, *parent as u64);
            for b in name.bytes() { mix(&mut h, b as u64); }
            for b in sci.bytes() { mix(&mut h, b as u64); }
        }
        for (sp_id, sname) in &self.species_scripts {
            mix(&mut h, (*sp_id as u64) ^ 0x7373_6372_2121);
            for b in sname.bytes() { mix(&mut h, b as u64); }
        }
        for d in &self.species {
            if !d.tags.is_empty() {
                mix(&mut h, (d.id as u64) ^ 0x7374_6167_2121);
                for t in &d.tags { for b in t.bytes() { mix(&mut h, b as u64); } mix(&mut h, 0xff); }
            }
        }
        for kind in &self.break_kinds {
            mix(&mut h, 0x6272_6561_6b21_2121);
            for b in kind.bytes() { mix(&mut h, b as u64); }
        }
        h
    }

    /// Save format version. v3 adds top-level "sources", "inscriptions",
    /// "charges", "residue", "beliefs", "ledger" (Ring-Craft engine state);
    /// v4 adds life_stage to Person, Rank component, skill_tree_data,
    /// dialogue_data/dialogue_sessions, format_version, save_hash.
    /// v2/v1 saves load with those defaulting empty/zero (see migrate_save).
    pub const SAVE_VERSION: u64 = 5;
    pub fn to_json(&self) -> String {
        let transforms: Vec<serde_json::Value> = self.collect_poses().iter().map(|(id, p, q)| {
            serde_json::json!([id, p[0].to_bits(), p[1].to_bits(), p[2].to_bits(), q[0].to_bits(), q[1].to_bits(), q[2].to_bits(), q[3].to_bits()])
        }).collect();
        let events: Vec<serde_json::Value> = self.events.events.values().map(|e| {
            serde_json::json!({"id": e.id, "tick": e.tick, "actors": e.actors, "kind": e.kind, "text": e.text, "cause": e.cause})
        }).collect();
        let parcels: Vec<serde_json::Value> = self.parcels().iter().map(|(id, _, p)| {
            serde_json::json!([id.0, p.size[0].to_bits(), p.size[1].to_bits(), p.size[2].to_bits(), p.radius.to_bits(), p.mass.to_bits(), p.friction.to_bits(), p.restitution.to_bits(), p.fixed as u64, p.fuel.to_bits(), p.ash.to_bits(), p.temp_k.to_bits(), p.iron.to_bits(), p.rust.to_bits(), p.bond, p.bond_dx.to_bits(), p.bond_dy.to_bits(), p.bond_dz.to_bits(), p.sun_dose.to_bits(), p.wet_cycles.to_bits(), p.oxygen_dose.to_bits(), p.temp_integral.to_bits(), p.contact_stress.to_bits(), p.pollutant_dose.to_bits(), p.moss.to_bits(), p.fungi.to_bits(), p.root_intrusion.to_bits(), p.lichen.to_bits(), p.algae.to_bits(), p.corrosion.to_bits(), p.toughness.to_bits(), p.strength.to_bits(), p.integrity.to_bits()])
        }).collect();
        let cells: Vec<serde_json::Value> = self.cells().iter().map(|(id, c)| {
            serde_json::json!([id.0, c.gx, c.gz, c.ground_h.to_bits(), c.water.to_bits(), c.material, c.last_event, c.pollution.to_bits(), c.detritus.to_bits(), c.heat.to_bits(), c.glow.to_bits(), c.time_scale.to_bits(), c.ph.to_bits(), c.co2.to_bits(), c.ice.to_bits(), c.temp_c.to_bits(), c.wet_history.to_bits(), c.sun_dose.to_bits(), c.wet_cycles.to_bits(), c.oxygen_dose.to_bits(), c.temp_integral.to_bits(), c.contact_stress.to_bits(), c.pollutant_dose.to_bits(), c.nutrients.to_bits()])
        }).collect();
        let organisms: Vec<serde_json::Value> = self.organisms().iter().map(|(id, o)| {
            serde_json::json!([id.0, o.species, o.biomass.to_bits(), o.energy.to_bits(), o.cell, o.age.to_bits(), o.sick.to_bits()])
        }).collect();
        let agents: Vec<serde_json::Value> = self.agents().iter().map(|(id, a)| {
            serde_json::json!([id.0, a.hunger.to_bits(), a.health.to_bits(), a.food.to_bits(), a.goods.to_bits(), a.home_cell, a.goal, a.knows, a.know_used[0], a.know_used[1], a.know_used[2], a.flux.to_bits(), a.flux_max.to_bits(), a.injury.to_bits(), a.job, a.coins.to_bits(), a.age.to_bits(), a.mother, a.father, a.burn.to_bits(), a.cut.to_bits(), a.bruise.to_bits(), a.fracture.to_bits(), a.ill.to_bits(), a.blood.to_bits(), a.clot.to_bits(), a.muscle.to_bits(), a.vessel.to_bits(), a.nerve.to_bits(), a.attention.to_bits(), a.thirst.to_bits(), a.sleep_pressure.to_bits(), a.social_need.to_bits(), a.fear.to_bits(), a.curiosity.to_bits(), a.territory_cell, a.intoxication.to_bits(), a.genetic_hash, a.willpower_budget.to_bits(), a.attention_limit.to_bits()])
        }).collect();
        let cohorts: Vec<serde_json::Value> = self.cohorts().iter().map(|(id, c)| {
            serde_json::json!([id.0, c.species, c.count.to_bits(), c.cell])
        }).collect();
        let relations: Vec<serde_json::Value> = self.agents().iter().flat_map(|(id, _)| {
            self.relations(*id)
                .map(|r| r.trust.into_iter().map(move |(other, t)| serde_json::json!([id.0, other, t.to_bits()])).collect::<Vec<_>>())
                .unwrap_or_default()
        }).collect();
        let grains: Vec<serde_json::Value> = self.grain_piles().iter().map(|(id, _, g)| {
            serde_json::json!([id.0, g.mass.to_bits(), g.grain_radius.to_bits(), g.grain_count.to_bits(), g.fuel_density.to_bits()])
        }).collect();
        let markets: Vec<serde_json::Value> = self.markets().iter().map(|(id, m)| {
            serde_json::json!([id.0, m.food_price.to_bits(), m.goods_price.to_bits(), m.food_stock.to_bits(), m.goods_stock.to_bits(), m.coins.to_bits()])
        }).collect();
        let households: Vec<serde_json::Value> = self.households().iter().filter_map(|(id, _)| {
            self.household_store(*id).map(|hs| serde_json::json!([id.0, hs.food.to_bits(), hs.goods.to_bits(), hs.coins.to_bits()]))
        }).collect();
        let schools: Vec<serde_json::Value> = self.schools().iter().map(|(id, sc)| serde_json::json!([id.0, sc.lessons])).collect();
        let shrines: Vec<serde_json::Value> = self.shrines().iter().map(|(id, sh)| serde_json::json!([id.0, sh.ceremonies])).collect();
        let wells: Vec<serde_json::Value> = self.wells().iter().map(|(id, wl)| serde_json::json!([id.0, wl.level.to_bits()])).collect();
        let memories: Vec<serde_json::Value> = self.agents().iter().flat_map(|(id, _)| {
            self.relations(*id).map(|r| r.memories.into_iter().flat_map(move |(ent, evs)| evs.into_iter().map(move |ev| serde_json::json!([id.0, ent, ev])).collect::<Vec<_>>()).collect::<Vec<_>>())
                .unwrap_or_default()
        }).collect();
        let promises: Vec<serde_json::Value> = self.agents().iter().flat_map(|(id, _)| {
            self.relations(*id).map(|r| r.promises.into_iter().map(move |pr| serde_json::json!([id.0, pr.to, pr.kind, pr.amount.to_bits(), pr.due, pr.done as u64])).collect::<Vec<_>>())
                .unwrap_or_default()
        }).collect();
        let kin: Vec<serde_json::Value> = self.agents().iter().flat_map(|(id, _)| {
            self.relations(*id).map(|r| r.kin.into_iter().map(move |(other, role)| serde_json::json!([id.0, other, role])).collect::<Vec<_>>())
                .unwrap_or_default()
        }).collect();
        let news: Vec<serde_json::Value> = self.agents().iter().flat_map(|(id, _)| {
            self.relations(*id).map(|r| r.known_events.into_iter().map(move |ev| serde_json::json!([id.0, ev])).collect::<Vec<_>>())
                .unwrap_or_default()
        }).collect();
        let inventions: Vec<serde_json::Value> = self.agents().iter().flat_map(|(id, a)|
            a.invented.iter().filter(|h| **h != 0).map(move |h| serde_json::json!([id.0, h]))).collect();
        let sources: Vec<serde_json::Value> = self.sources().iter().map(|(id, src)|
            serde_json::json!([id.0, src.amount.to_bits(), src.capacity.to_bits(), src.wounds.to_bits()])).collect();
        let inscriptions: Vec<serde_json::Value> = self.inscriptions().iter().map(|(id, i)|
            serde_json::json!([id.0, i.pattern, i.aspect, i.pole, i.mode, i.state, i.integrity.to_bits(), i.substrate, i.medium, i.trigger, i.trigger_value.to_bits(), i.created_tick, i.cooldown_until, i.area.to_bits(), i.quality.to_bits(), i.next_tick])).collect();
        let charges: Vec<serde_json::Value> = self.cells().iter().filter_map(|(id, _)| {
            let q = self.charge_of(*id);
            if q == 0.0 { None } else { Some(serde_json::json!([id.0, q.to_bits()])) }
        }).collect();
        let residue_rows: Vec<serde_json::Value> = self.residue.iter().map(|(cid, a)| {
            let mut row = vec![serde_json::json!(cid)];
            for v in a { row.push(serde_json::json!(v.to_bits())); }
            serde_json::Value::Array(row)
        }).collect();
        let beliefs_rows: Vec<serde_json::Value> = self.beliefs.iter().map(|((aid, lore), conf)|
            serde_json::json!([aid, lore, conf.to_bits()])).collect();
        let muscles_rows: Vec<serde_json::Value> = self.muscles().iter().map(|(id, m)|
            serde_json::json!([id.0, m.a, m.b, m.rest_dx.to_bits(), m.rest_dy.to_bits(), m.rest_dz.to_bits(), m.stiffness.to_bits(), m.damage.to_bits()])).collect();
        // Editor-state rows (additive in save v3; absent = empty on load).
        let parents_rows: Vec<serde_json::Value> = self.parents.iter().map(|(c, p)| serde_json::json!([c, p])).collect();
        let rotation_rows: Vec<serde_json::Value> = self.rotation_overrides.iter().map(|(id, r)| serde_json::json!([id, r[0].to_bits(), r[1].to_bits(), r[2].to_bits()])).collect();
        let scale_rows: Vec<serde_json::Value> = self.scale_overrides.iter().map(|(id, r)| serde_json::json!([id, r[0].to_bits(), r[1].to_bits(), r[2].to_bits()])).collect();
        let name_rows: Vec<serde_json::Value> = self.name_overrides.iter().map(|(id, n)| serde_json::json!([id, n])).collect();
        let parcel_model_rows: Vec<serde_json::Value> = self.parcel_models.iter().filter(|(_, p)| !p.is_empty()).map(|(id, p)| serde_json::json!([id, p])).collect();
        let hidden_rows: Vec<serde_json::Value> = self.hidden_entities.iter().map(|id| serde_json::json!(id)).collect();
        let component_rows: Vec<serde_json::Value> = self.editor_components.iter().flat_map(|(id, tags)| tags.iter().map(move |t| serde_json::json!([id, t]))).collect();
        let asset_path_rows: Vec<serde_json::Value> = self.assets.iter().filter(|a| a.authored).map(|a| serde_json::json!([a.type_id, a.model_path, a.version, a.model_class])).collect();
        let script_rows: Vec<serde_json::Value> = self.scripts.iter().map(|(name, lines)| serde_json::json!([name, lines])).collect();
        let script_attach_rows: Vec<serde_json::Value> = self.script_attachments.iter().map(|(id, name)| serde_json::json!([id, name])).collect();
        let script_var_rows: Vec<serde_json::Value> = self.script_vars.iter().map(|((id, n), v)| serde_json::json!([id, n, v])).collect();
        let egg_rows: Vec<serde_json::Value> = self.egg_hatches.iter().map(|(id, t)| serde_json::json!([id, t])).collect();
        let organism_override_rows: Vec<serde_json::Value> = self.organism_overrides.iter().map(|((id, n), v)| serde_json::json!([id, n, v])).collect();
        let species_mod_rows: Vec<serde_json::Value> = self.species_mods.iter().map(|(id, n, v)| serde_json::json!([id, n, v])).collect();
        let agent_trait_rows: Vec<serde_json::Value> = self.agent_traits.iter().map(|((id, n), v)| serde_json::json!([id, n, v])).collect();
        let custom_species_rows: Vec<serde_json::Value> = self.custom_species.iter().map(|(id, n, s, p)| serde_json::json!([id, n, s, p])).collect();
        let species_script_rows: Vec<serde_json::Value> = self.species_scripts.iter().map(|(id, n)| serde_json::json!([id, n])).collect();
        let species_tag_rows: Vec<serde_json::Value> = self.species.iter().filter(|d| !d.tags.is_empty()).map(|d| serde_json::json!([d.id, d.tags.join(",")])).collect();
        let break_rows: Vec<serde_json::Value> = self.break_kinds.iter().map(|k| serde_json::json!(k)).collect();
        let mut save_obj = serde_json::json!({
            "save_version": Self::SAVE_VERSION,
            "format_version": Self::SAVE_VERSION,
            "seed": self.seed.to_string(),
            "tick": self.clock.tick,
            "rng_state": self.rng.state.to_string(),
            "transforms": transforms,
            "parcels": parcels,
            "cells": cells,
            "organisms": organisms,
            "agents": agents,
            "cohorts": cohorts,
            "relations": relations,
            "grains": grains,
            "markets": markets,
            "households": households,
            "news": news,
            "schools": schools,
            "shrines": shrines,
            "wells": wells,
            "memories": memories,
            "promises": promises,
            "kinship": kin,
            "events_next": self.events.next,
            "events": events,
            "inventions": inventions,
            "caravan": self.caravan.map(|(f, t, e)| serde_json::json!([f, t, e])),
            "sources": sources,
            "inscriptions": inscriptions,
            "charges": charges,
            "residue": residue_rows,
            "beliefs": beliefs_rows,
            "muscles": muscles_rows,
            "ledger": {"injected": self.flux_injected.to_bits(), "effect": self.flux_effect.to_bits(), "waste": self.flux_waste.to_bits()},
            "ground_charge": self.ground_charge.to_bits(),
            "calendar_day": self.calendar_day,
            "cell_size_m": self.cell_size_m,
            "day_length_irl_sec": self.day_length_irl_sec,
            "ticks_per_day": self.calendar.ticks_per_day,
            "days_per_year": self.calendar.days_per_year,
            "content_pack_version": self.content_pack_version,
            "parents": parents_rows,
            "rotation_overrides": rotation_rows,
            "scale_overrides": scale_rows,
            "name_overrides": name_rows,
            "parcel_models": parcel_model_rows,
            "hidden_entities": hidden_rows,
            "editor_components": component_rows,
            "asset_paths": asset_path_rows,
            "scripts": script_rows,
            "script_attachments": script_attach_rows,
            "script_vars": script_var_rows,
            "egg_hatches": egg_rows,
            "biology_tick": self.biology_tick,
            "organism_overrides": organism_override_rows,
            "species_mods": species_mod_rows,
            "agent_traits": agent_trait_rows,
            "custom_species": custom_species_rows,
            "species_scripts": species_script_rows,
            "species_tags": species_tag_rows,
            "break_kinds": break_rows,
            "agent_inventory": self.agent_inventory,
            "persons": self.persons,
            "agent_faction": self.agent_faction,
            "agent_team": self.agent_team,
            "agent_class": self.agent_class,
            "agent_work_pos": self.agent_work_pos,
            "dump_cells": self.dump_cells,
            "agent_species": self.agent_species,
            "agent_backstory": self.agent_backstory,
            "agent_lod": self.agent_lod,
            "agent_mode": self.agent_mode,
        });
        // Save hash verification: hash canonical re-parsed Value so float formatting matches from_json exactly.
        let save_str_raw = serde_json::to_string(&save_obj).unwrap();
        let save_canonical: serde_json::Value = serde_json::from_str(&save_str_raw).unwrap();
        let save_json_no_hash = serde_json::to_string(&save_canonical).unwrap();
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        save_json_no_hash.hash(&mut hasher);
        let save_hash = hasher.finish();
        save_obj["save_hash"] = serde_json::json!(save_hash);
        save_obj.to_string()
    }


    /// Compact viewer snapshot: plain rounded floats (no f64-bit integer
    /// encoding), sized for fast 60 Hz-ish polling by Godot/native shells.
    /// Carries grain particle positions (capped) and a terrain hash so
    /// clients can skip terrain rebuilds when nothing changed.
    pub fn to_viewer_json(&self) -> String {
        let r3 = |x: f64| (x * 1000.0).round() / 1000.0;
        let poses: BTreeMap<u64, [f64; 3]> = self.collect_poses().iter()
            .map(|(id, pp, _q)| (*id, *pp)).collect();
        let pos_of = |id: u64| -> [f64; 3] { *poses.get(&id).unwrap_or(&[0.0, 0.0, 0.0]) };
        let mut hash: u64 = 1469598103934665603;
        let mut w = 0i32;
        let mut h = 0i32;
        let mut cells = Vec::new();
        for (_id, c) in self.cells() {
            w = w.max(c.gx + 1);
            h = h.max(c.gz + 1);
            let mut m = c.ground_h.to_bits() ^ (c.gx as u64).wrapping_mul(374761393) ^ (c.gz as u64).wrapping_mul(668265263) ^ ((c.material as u64) << 32);
            m = m.wrapping_mul(1099511628211);
            hash ^= m;
            hash = hash.wrapping_mul(1099511628211);
            cells.push(serde_json::json!([c.gx, c.gz, r3(c.ground_h), r3(c.water), c.material, r3(c.detritus), r3(c.pollution)]));
        }
        let parcels: Vec<serde_json::Value> = self.parcels().iter().map(|(id, pp, pa)| {
            serde_json::json!([id.0, r3(pp[0]), r3(pp[1]), r3(pp[2]), r3(pa.size[0]), r3(pa.size[1]), r3(pa.size[2]), r3(pa.temp_k), pa.fixed as u64])
        }).collect();
        let agents: Vec<serde_json::Value> = self.agents().iter().map(|(id, a)| {
            let pp = pos_of(id.0);
            serde_json::json!([id.0, r3(pp[0]), r3(pp[1]), r3(pp[2]), a.job])
        }).collect();
        let organisms: Vec<serde_json::Value> = self.organisms().iter().map(|(id, o)| {
            let pp = pos_of(id.0);
            serde_json::json!([id.0, r3(pp[0]), r3(pp[1]), r3(pp[2]), o.species, r3(o.biomass)])
        }).collect();
        let grains: Vec<serde_json::Value> = self.grain_piles().iter().map(|(id, pp, g)| {
            serde_json::json!([id.0, r3(pp[0]), r3(pp[1]), r3(pp[2]), r3(g.grain_count)])
        }).collect();
        let markets: Vec<serde_json::Value> = self.markets().iter().map(|(id, _m)| {
            let pp = pos_of(id.0);
            serde_json::json!([id.0, r3(pp[0]), r3(pp[1]), r3(pp[2])])
        }).collect();
        let mut grain_pts: Vec<f64> = Vec::new();
        for pt in self.grain_particle_positions(6000) {
            grain_pts.push(r3(pt[0])); grain_pts.push(r3(pt[1])); grain_pts.push(r3(pt[2]));
        }
        let material_names: Vec<String> = self.materials.iter().map(|m| m.name.clone()).collect();
        serde_json::json!({
            "v": 1, "tick": self.clock.tick, "w": w, "h": h,
            "hash": hash.to_string(),
            "materials": material_names,
            "cells": cells, "parcels": parcels, "agents": agents,
            "organisms": organisms, "grains": grains, "markets": markets,
            "grain_pts": grain_pts,
        }).to_string()
    }

    /// Migrate a parsed save value to SAVE_VERSION in place. v1 saves
    /// (absent save_version) have shorter agent/cell/parcel rows;
    /// missing fields pad with the same defaults from_json uses for
    /// absent indices, so old saves keep loading. v3→v4 adds life_stage,
    /// Rank, skill_tree, dialogue data — all default gracefully.
    fn migrate_save(v: &mut serde_json::Value) {
        let ver = v.get("save_version").and_then(|x| x.as_u64()).unwrap_or(1);
        if ver >= Self::SAVE_VERSION { return; }
        let pad = |v: &mut serde_json::Value, key: &str, len: usize| {
            if let Some(arr) = v.get_mut(key).and_then(|x| x.as_array_mut()) {
                for row in arr.iter_mut() {
                    if let Some(r) = row.as_array_mut() { while r.len() < len { r.push(serde_json::json!(0)); } }
                }
            }
        };
        pad(v, "agents", 40);
        pad(v, "cells", 17);
        pad(v, "parcels", 18);
        pad(v, "organisms", 7);
        if let Some(obj) = v.as_object_mut() {
            obj.entry("cell_size_m").or_insert_with(|| serde_json::json!(1.0));
            obj.entry("day_length_irl_sec").or_insert_with(|| serde_json::json!(1800.0));
            obj.entry("agent_inventory").or_insert_with(|| serde_json::json!({}));
            obj.entry("persons").or_insert_with(|| serde_json::json!({}));
            obj.entry("agent_faction").or_insert_with(|| serde_json::json!({}));
            obj.entry("agent_team").or_insert_with(|| serde_json::json!({}));
            obj.entry("agent_class").or_insert_with(|| serde_json::json!({}));
            obj.entry("agent_work_pos").or_insert_with(|| serde_json::json!({}));
            obj.entry("dump_cells").or_insert_with(|| serde_json::json!([]));
            obj.entry("agent_species").or_insert_with(|| serde_json::json!({}));
            obj.entry("agent_backstory").or_insert_with(|| serde_json::json!({}));
            obj.entry("agent_lod").or_insert_with(|| serde_json::json!({}));
            obj.entry("agent_mode").or_insert_with(|| serde_json::json!({}));
            obj.insert("save_version".into(), serde_json::json!(Self::SAVE_VERSION));
            obj.insert("format_version".into(), serde_json::json!(Self::SAVE_VERSION));
        }
    }

    pub fn from_json(s: &str) -> Result<World, String> {
        let mut v: serde_json::Value = serde_json::from_str(s).map_err(|e| e.to_string())?;

        // Save hash verification: reject corrupted or tampered saves (current version only).
        if let Some(obj) = v.as_object_mut() {
            let save_version = obj.get("save_version").and_then(|x| x.as_u64()).unwrap_or(0);
            let stored_hash = obj.get("save_hash").and_then(|x| x.as_u64()).unwrap_or(0);
            obj.remove("save_hash");
            // Only verify hash for current-version saves; older saves are migrated and may have been modified.
            if save_version == Self::SAVE_VERSION as u64 && stored_hash != 0 {
                let save_json_no_hash = serde_json::to_string(&v).unwrap();
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                save_json_no_hash.hash(&mut hasher);
                let computed_hash = hasher.finish();
                if computed_hash != stored_hash {
                    return Err(format!("save hash mismatch: stored={}, computed={} — save file may be corrupted or tampered", stored_hash, computed_hash));
                }
            }
        }

        // Schema validation: reject current-version saves missing required top-level keys.
        if let Some(obj) = v.as_object() {
            let save_version = obj.get("save_version").and_then(|x| x.as_u64()).unwrap_or(0);
            if save_version == Self::SAVE_VERSION as u64 {
                let required = ["save_version", "seed", "tick", "rng_state", "transforms", "parcels", "cells", "organisms", "agents", "cohorts", "relations", "events"];
                for key in required {
                    if obj.get(key).is_none() {
                        return Err(format!("save missing required key '{}'", key));
                    }
                }
            }
        }

        Self::migrate_save(&mut v);
        let get_u64 = |k: &str| -> Result<u64, String> {
            let x = v.get(k).ok_or_else(|| format!("missing {}", k))?;
            if let Some(n) = x.as_u64() { return Ok(n); }
            x.as_str().and_then(|t| t.parse::<u64>().ok()).ok_or_else(|| format!("bad {}", k))
        };
        let seed = get_u64("seed")?;
        let mut w = World::new(seed);
        w.cell_size_m = v.get("cell_size_m").and_then(|x| x.as_f64()).unwrap_or(1.0).max(0.5);
        w.clock.tick = v.get("tick").and_then(|x| x.as_u64()).unwrap_or(0);
        w.rng.state = get_u64("rng_state")?;
        if let Some(arr) = v.get("transforms").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad transform")?;
                // 8 fields: id + pos bits + quat bits. 4 fields (pre-rotation
                // saves) = identity rotation.
                if a.len() != 4 && a.len() != 8 { return Err("bad transform len".into()); }
                let id = a[0].as_u64().ok_or("bad transform id")?;
                let p = [f64::from_bits(a[1].as_u64().ok_or("bad x")?), f64::from_bits(a[2].as_u64().ok_or("bad y")?), f64::from_bits(a[3].as_u64().ok_or("bad z")?)];
                let q: Quat = if a.len() == 8 {
                    quat_normalized([
                        f64::from_bits(a[4].as_u64().ok_or("bad qw")?),
                        f64::from_bits(a[5].as_u64().ok_or("bad qx")?),
                        f64::from_bits(a[6].as_u64().ok_or("bad qy")?),
                        f64::from_bits(a[7].as_u64().ok_or("bad qz")?),
                    ])
                } else { QUAT_IDENTITY };
                // Recreate the Flecs entity with its saved raw id (generation
                // bits included), so external handles stay valid after load.
                let desc = flecs_ecs::sys::ecs_entity_desc_t {
                    _canary: 0,
                    id,
                    parent: 0,
                    name: core::ptr::null(),
                    sep: core::ptr::null(),
                    root_sep: core::ptr::null(),
                    symbol: core::ptr::null(),
                    use_low_id: false,
                    add: core::ptr::null(),
                    set: core::ptr::null(),
                    add_expr: core::ptr::null(),
                };
                let got = unsafe { flecs_ecs::sys::ecs_entity_init(w.ecs.ptr_mut(), &desc) };
                if got != id { return Err(format!("could not restore entity {} (got {})", id, got)); }
                w.ecs.entity_from_id(id).set(TransformComp { x: p[0], y: p[1], z: p[2], qw: q[0], qx: q[1], qy: q[2], qz: q[3] });
            }
        }
        if let Some(arr) = v.get("parcels").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad parcel")?;
                if !(a.len() == 9 || a.len() == 12 || a.len() == 14 || a.len() == 18 || a.len() == 33) { return Err("bad parcel len".into()); }
                let id = a[0].as_u64().ok_or("bad parcel id")?;
                let bits = |i: usize| -> Result<f64, String> { Ok(f64::from_bits(a[i].as_u64().ok_or("bad parcel bits")?)) };
                let parcel = Parcel {
                    size: [bits(1)?, bits(2)?, bits(3)?],
                    radius: bits(4)?,
                    mass: bits(5)?,
                    friction: bits(6)?,
                    restitution: bits(7)?,
                    fixed: a[8].as_u64().unwrap_or(0) != 0,
                    fuel: if a.len() > 9 { bits(9)? } else { 0.0 },
                    ash: if a.len() > 10 { bits(10)? } else { 0.0 },
                    temp_k: if a.len() >= 12 { bits(11)? } else { 298.15 },
                    iron: if a.len() > 12 { bits(12)? } else { 0.0 },
                    rust: if a.len() > 13 { bits(13)? } else { 0.0 },
                    bond: if a.len() > 14 { a[14].as_u64().ok_or("bad parcel bond")? } else { 0 },
                    bond_dx: if a.len() > 15 { bits(15)? } else { 0.0 },
                    bond_dy: if a.len() > 16 { bits(16)? } else { 0.0 },
                    bond_dz: if a.len() > 17 { bits(17)? } else { 0.0 },
                    sun_dose: if a.len() > 18 { bits(18)? } else { 0.0 },
                    wet_cycles: if a.len() > 19 { bits(19)? } else { 0.0 },
                    oxygen_dose: if a.len() > 20 { bits(20)? } else { 0.0 },
                    temp_integral: if a.len() > 21 { bits(21)? } else { 0.0 },
                    contact_stress: if a.len() > 22 { bits(22)? } else { 0.0 },
                    pollutant_dose: if a.len() > 23 { bits(23)? } else { 0.0 },
                    moss: if a.len() > 24 { bits(24)? } else { 0.0 },
                    fungi: if a.len() > 25 { bits(25)? } else { 0.0 },
                    root_intrusion: if a.len() > 26 { bits(26)? } else { 0.0 },
                    lichen: if a.len() > 27 { bits(27)? } else { 0.0 },
                    algae: if a.len() > 28 { bits(28)? } else { 0.0 },
                    corrosion: if a.len() > 29 { bits(29)? } else { 0.0 },
                    toughness: if a.len() > 30 { bits(30)? } else { 1.0 },
                    strength: if a.len() > 31 { bits(31)? } else { 1.0 },
                    integrity: if a.len() > 32 { bits(32)? } else { 1.0 },
                };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("parcel for unknown entity {}", id)); }
                e.set(parcel);
            }
        }
        if let Some(arr) = v.get("cells").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad cell")?;
                if !(6..=24).contains(&a.len()) { return Err("bad cell len".into()); }
                let id = a[0].as_u64().ok_or("bad cell id")?;
                let cell = TerrainCell {
                    gx: a[1].as_i64().ok_or("bad cell gx")? as i32,
                    gz: a[2].as_i64().ok_or("bad cell gz")? as i32,
                    ground_h: f64::from_bits(a[3].as_u64().ok_or("bad cell ground_h")?),
                    water: f64::from_bits(a[4].as_u64().ok_or("bad cell water")?),
                    material: a[5].as_u64().ok_or("bad cell material")? as u8,
                    last_event: if a.len() >= 7 { a[6].as_u64().ok_or("bad cell last_event")? } else { u64::MAX },
                    pollution: if a.len() >= 8 { f64::from_bits(a[7].as_u64().ok_or("bad cell pollution")?) } else { 0.0 },
                    detritus: if a.len() >= 9 { f64::from_bits(a[8].as_u64().ok_or("bad cell detritus")?) } else { 0.0 },
                    heat: if a.len() >= 10 { f64::from_bits(a[9].as_u64().ok_or("bad cell heat")?) } else { 0.0 },
                    glow: if a.len() >= 11 { f64::from_bits(a[10].as_u64().ok_or("bad cell glow")?) } else { 0.0 },
                    time_scale: if a.len() >= 12 { f64::from_bits(a[11].as_u64().ok_or("bad cell time_scale")?) } else { 1.0 },
                    ph: if a.len() >= 13 { f64::from_bits(a[12].as_u64().ok_or("bad cell ph")?) } else { 7.0 },
                    co2: if a.len() >= 14 { f64::from_bits(a[13].as_u64().ok_or("bad cell co2")?) } else { 0.0 },
                    ice: if a.len() >= 15 { f64::from_bits(a[14].as_u64().ok_or("bad cell ice")?) } else { 0.0 },
                    temp_c: if a.len() >= 16 { f64::from_bits(a[15].as_u64().ok_or("bad cell temp")?) } else { 12.0 },
                    wet_history: if a.len() >= 17 { f64::from_bits(a[16].as_u64().ok_or("bad cell wet")?) } else { 0.0 },
                    sun_dose: if a.len() > 17 { f64::from_bits(a[17].as_u64().ok_or("bad cell sun_dose")?) } else { 0.0 },
                    wet_cycles: if a.len() > 18 { f64::from_bits(a[18].as_u64().ok_or("bad cell wet_cycles")?) } else { 0.0 },
                    oxygen_dose: if a.len() > 19 { f64::from_bits(a[19].as_u64().ok_or("bad cell oxygen")?) } else { 0.0 },
                    temp_integral: if a.len() > 20 { f64::from_bits(a[20].as_u64().ok_or("bad cell temp_integral")?) } else { 0.0 },
                    contact_stress: if a.len() > 21 { f64::from_bits(a[21].as_u64().ok_or("bad cell contact")?) } else { 0.0 },
                    pollutant_dose: if a.len() > 22 { f64::from_bits(a[22].as_u64().ok_or("bad cell pollutant")?) } else { 0.0 },
                    nutrients: if a.len() > 23 { f64::from_bits(a[23].as_u64().ok_or("bad cell nutrients")?) } else { 0.0 },
                };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("cell for unknown entity {}", id)); }
                e.set(cell);
                w.cell_pos.insert((cell.gx, cell.gz), EntityId(id));
                if cell.water > 0.0 { w.active_water.insert(id); }
                if cell.pollution > 0.0 { w.active_pollution.insert(id); }
            }
        }
        // Editor-state rows (additive save v3 keys; absent = empty).
        if let Some(arr) = v.get("parents").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(c), Some(p)) = (a[0].as_u64(), a[1].as_u64()) { w.parents.insert(c, p); }
                    }
                }
            }
        }
        if let Some(arr) = v.get("rotation_overrides").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 4 {
                        if let (Some(id), Some(x), Some(y), Some(z)) = (a[0].as_u64(), a[1].as_u64(), a[2].as_u64(), a[3].as_u64()) {
                            w.rotation_overrides.insert(id, [f64::from_bits(x), f64::from_bits(y), f64::from_bits(z)]);
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("scale_overrides").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 4 {
                        if let (Some(id), Some(x), Some(y), Some(z)) = (a[0].as_u64(), a[1].as_u64(), a[2].as_u64(), a[3].as_u64()) {
                            w.scale_overrides.insert(id, [f64::from_bits(x), f64::from_bits(y), f64::from_bits(z)]);
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("name_overrides").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(id), Some(n)) = (a[0].as_u64(), a[1].as_str()) { w.name_overrides.insert(id, n.to_string()); }
                    }
                }
            }
        }
        if let Some(arr) = v.get("parcel_models").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(id), Some(p)) = (a[0].as_u64(), a[1].as_str()) { if !p.is_empty() { w.parcel_models.insert(id, p.to_string()); } }
                    }
                }
            }
        }
        if let Some(inv_val) = v.get("agent_inventory") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, BTreeMap<String, f64>>>(inv_val.clone()) {
                w.agent_inventory = parsed;
            }
        }
        if let Some(pers_val) = v.get("persons") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, Person>>(pers_val.clone()) {
                w.persons = parsed;
            }
        }
        if let Some(val) = v.get("agent_faction") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, String>>(val.clone()) { w.agent_faction = parsed; }
        }
        if let Some(val) = v.get("agent_team") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, String>>(val.clone()) { w.agent_team = parsed; }
        }
        if let Some(val) = v.get("agent_class") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, String>>(val.clone()) { w.agent_class = parsed; }
        }
        if let Some(val) = v.get("agent_work_pos") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, [f64; 2]>>(val.clone()) { w.agent_work_pos = parsed; }
        }
        if let Some(val) = v.get("dump_cells") {
            if let Ok(parsed) = serde_json::from_value::<Vec<u64>>(val.clone()) { w.dump_cells = parsed; }
        }
        if let Some(val) = v.get("agent_species") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, String>>(val.clone()) { w.agent_species = parsed; }
        }
        if let Some(val) = v.get("agent_backstory") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, String>>(val.clone()) { w.agent_backstory = parsed; }
        }
        if let Some(val) = v.get("agent_lod") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, u8>>(val.clone()) { w.agent_lod = parsed; }
        }
        if let Some(val) = v.get("agent_mode") {
            if let Ok(parsed) = serde_json::from_value::<BTreeMap<u64, String>>(val.clone()) { w.agent_mode = parsed; }
        }
        if let Some(arr) = v.get("hidden_entities").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(id) = t.as_u64() { w.hidden_entities.insert(id); }
            }
        }
        if let Some(arr) = v.get("editor_components").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(id), Some(tag)) = (a[0].as_u64(), a[1].as_str()) {
                            w.editor_components.entry(id).or_default().insert(tag.to_string());
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("asset_paths").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 3 || a.len() == 4 {
                        if let (Some(tid), Some(path), Some(ver)) = (a[0].as_str(), a[1].as_str(), a[2].as_u64()) {
                            let class = if a.len() == 4 { a[3].as_str().unwrap_or("mesh") } else { "mesh" };
                            if let Some(asset) = w.assets.iter_mut().find(|x| x.type_id == tid) {
                                asset.model_path = path.to_string();
                                asset.authored = true;
                                asset.version = ver as u32;
                                asset.model_class = class.to_string();
                            } else {
                                w.assets.push(crate::AssetDef {
                                    type_id: tid.to_string(), model_class: class.to_string(),
                                    model_path: path.to_string(), bounds: [1.0, 1.0, 1.0], proxy: [1.0, 1.0, 1.0],
                                    rig: "static".into(), damage_variants: vec!["intact".into()],
                                    lod: vec![0.0, 8.0, 25.0], authored: true, version: ver as u32,
                                });
                            }
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("scripts").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(name), Some(lines)) = (a[0].as_str(), a[1].as_array()) {
                            w.scripts.insert(
                                name.to_string(),
                                lines.iter().filter_map(|l| l.as_str().map(|s| s.to_string())).collect(),
                            );
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("script_attachments").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(id), Some(name)) = (a[0].as_u64(), a[1].as_str()) {
                            w.script_attachments.insert(id, name.to_string());
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("script_vars").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 3 {
                        if let (Some(id), Some(name), Some(val)) = (a[0].as_u64(), a[1].as_str(), a[2].as_f64()) {
                            w.script_vars.insert((id, name.to_string()), val);
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("organism_overrides").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 3 {
                        if let (Some(id), Some(name), Some(val)) = (a[0].as_u64(), a[1].as_str(), a[2].as_f64()) {
                            w.organism_overrides.insert((id, name.to_string()), val);
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("custom_species").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 4 {
                        if let (Some(id), Some(name), Some(sci), Some(parent)) = (a[0].as_u64(), a[1].as_str(), a[2].as_str(), a[3].as_u64()) {
                            let sp_id = id as u8;
                            let parent_id = parent as u8;
                            if !w.species.iter().any(|d| d.id == sp_id) {
                                let mut def = w.species.iter().find(|d| d.id == parent_id).cloned().unwrap_or_else(SpeciesDef::plant);
                                def.id = sp_id;
                                def.name = name.to_string();
                                def.sci_name = sci.to_string();
                                def.parent = parent_id;
                                w.species.push(def);
                            }
                            w.custom_species.push((sp_id, name.to_string(), sci.to_string(), parent_id));
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("species_mods").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 3 {
                        if let (Some(id), Some(name), Some(val)) = (a[0].as_u64(), a[1].as_str(), a[2].as_f64()) {
                            let sp_id = id as u8;
                            if let Some(def) = w.species.iter_mut().find(|d| d.id == sp_id) {
                                let _ = def.set_field(name, val);
                            }
                            w.species_mods.push((sp_id, name.to_string(), val));
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("agent_traits").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 3 {
                        if let (Some(id), Some(name), Some(val)) = (a[0].as_u64(), a[1].as_str(), a[2].as_f64()) {
                            w.agent_traits.insert((id, name.to_string()), val);
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("species_tags").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(id), Some(csv)) = (a[0].as_u64(), a[1].as_str()) {
                            if let Some(def) = w.species.iter_mut().find(|d| d.id == id as u8) {
                                def.tags = csv.split(',').filter(|s| !s.is_empty()).map(|s| s.to_string()).collect();
                            }
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("species_scripts").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(id), Some(name)) = (a[0].as_u64(), a[1].as_str()) {
                            w.species_scripts.insert(id as u8, name.to_string());
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("break_kinds").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(s) = t.as_str() {
                    w.break_kinds.insert(s.to_string());
                }
            }
        }
        if let Some(bt) = v.get("biology_tick").and_then(|x| x.as_u64()) {
            w.biology_tick = bt;
        }
        if let Some(arr) = v.get("egg_hatches").and_then(|x| x.as_array()) {
            for t in arr {
                if let Some(a) = t.as_array() {
                    if a.len() == 2 {
                        if let (Some(id), Some(tk)) = (a[0].as_u64(), a[1].as_u64()) {
                            w.egg_hatches.insert(id, tk);
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("organisms").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad organism")?;
                if !(a.len() == 5 || a.len() == 7) { return Err("bad organism len".into()); }
                let id = a[0].as_u64().ok_or("bad organism id")?;
                let org = Organism {
                    species: a[1].as_u64().ok_or("bad organism species")? as u8,
                    biomass: f64::from_bits(a[2].as_u64().ok_or("bad organism biomass")?),
                    energy: f64::from_bits(a[3].as_u64().ok_or("bad organism energy")?),
                    cell: a[4].as_u64().ok_or("bad organism cell")?,
                    age: if a.len() > 5 { f64::from_bits(a[5].as_u64().ok_or("bad organism age")?) } else { 0.0 },
                    sick: if a.len() > 6 { f64::from_bits(a[6].as_u64().ok_or("bad organism sick")?) } else { 0.0 },
                };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("organism for unknown entity {}", id)); }
                e.set(org);
            }
        }
        if let Some(arr) = v.get("agents").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad agent")?;
                if !(a.len() == 7 || a.len() == 11 || a.len() == 14 || a.len() == 24 || a.len() == 25 || a.len() == 30 || a.len() == 38 || a.len() == 40) { return Err("bad agent len".into()); }
                let id = a[0].as_u64().ok_or("bad agent id")?;
                let bits = |i: usize| -> Result<f64, String> { Ok(f64::from_bits(a[i].as_u64().ok_or("bad agent bits")?)) };
                let agent = Agent {
                    hunger: bits(1)?,
                    health: bits(2)?,
                    food: bits(3)?,
                    goods: bits(4)?,
                    home_cell: a[5].as_u64().ok_or("bad agent home")?,
                    goal: a[6].as_u64().ok_or("bad agent goal")? as u8,
                    knows: if a.len() >= 11 { a[7].as_u64().ok_or("bad agent knows")? } else { 0 },
                    flux: if a.len() >= 14 { bits(11)? } else { 10.0 },
                    flux_max: if a.len() >= 14 { bits(12)? } else { 10.0 },
                    injury: if a.len() >= 14 { bits(13)? } else { 0.0 },
                    job: if a.len() > 14 { a[14].as_u64().ok_or("bad agent job")? as u8 } else { JOB_NONE },
                    coins: if a.len() > 15 { bits(15)? } else { 0.0 },
                    age: if a.len() > 16 { bits(16)? } else { ADULT_AGE },
                    mother: if a.len() > 17 { a[17].as_u64().ok_or("bad agent mother")? } else { u64::MAX },
                    father: if a.len() > 18 { a[18].as_u64().ok_or("bad agent father")? } else { u64::MAX },
                    burn: if a.len() > 19 { bits(19)? } else { 0.0 },
                    cut: if a.len() > 20 { bits(20)? } else { 0.0 },
                    bruise: if a.len() > 21 { bits(21)? } else { 0.0 },
                    fracture: if a.len() > 22 { bits(22)? } else { 0.0 },
                    ill: if a.len() > 23 { bits(23)? } else { 0.0 },
                    blood: if a.len() > 24 { bits(24)? } else { 1.0 },
                    clot: if a.len() > 25 { bits(25)? } else { 0.0 },
                    muscle: if a.len() > 26 { bits(26)? } else { 0.0 },
                    vessel: if a.len() > 27 { bits(27)? } else { 0.0 },
                    nerve: if a.len() > 28 { bits(28)? } else { 0.0 },
                    attention: if a.len() > 29 { bits(29)? } else { 1.0 },
                    thirst: if a.len() > 30 { bits(30)? } else { 0.0 },
                    sleep_pressure: if a.len() > 31 { bits(31)? } else { 0.0 },
                    social_need: if a.len() > 32 { bits(32)? } else { 0.0 },
                    fear: if a.len() > 33 { bits(33)? } else { 0.0 },
                    curiosity: if a.len() > 34 { bits(34)? } else { 0.0 },
                    territory_cell: if a.len() > 35 { a[35].as_u64().ok_or("bad agent territory_cell")? } else { u64::MAX },
                    intoxication: if a.len() > 36 { bits(36)? } else { 0.0 },
                    genetic_hash: if a.len() > 37 { a[37].as_u64().ok_or("bad agent genetic_hash")? } else { 0 },
                    willpower_budget: if a.len() > 38 { bits(38)? } else { 50.0 },
                    attention_limit: if a.len() > 39 { bits(39)? } else { 100.0 },
                    pregnant: false,
                    pregnancy_day: 0,
                    partner_id: u64::MAX,
                    emotions: Vec::new(),
                    explicit_rules: Vec::new(),
                    regulation_violations: 0,
                    immunity: 0.5,
                    susceptibility: std::collections::BTreeMap::new(),
                    display_rules: Vec::new(),
                    action_queue: Vec::new(),
                    action_progress: 0.0,
                    name: String::new(),
                    disabilities: Vec::new(),
                    know_used: if a.len() >= 11 {
                        [a[8].as_u64().ok_or("bad agent used0")?,
                         a[9].as_u64().ok_or("bad agent used1")?,
                         a[10].as_u64().ok_or("bad agent used2")?]
                    } else { [u64::MAX; KNOW_COUNT] },
                    invented: [0; 16],
                };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("agent for unknown entity {}", id)); }
                e.set(agent);
            }
        }
        if let Some(arr) = v.get("cohorts").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad cohort")?;
                if a.len() != 4 { return Err("bad cohort len".into()); }
                let id = a[0].as_u64().ok_or("bad cohort id")?;
                let cohort = Cohort {
                    species: a[1].as_u64().ok_or("bad cohort species")? as u8,
                    count: f64::from_bits(a[2].as_u64().ok_or("bad cohort count")?),
                    cell: a[3].as_u64().ok_or("bad cohort cell")?,
                };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("cohort for unknown entity {}", id)); }
                e.set(cohort);
            }
        }
        if let Some(arr) = v.get("relations").and_then(|x| x.as_array()) {
            let mut by_agent: BTreeMap<u64, Relations> = BTreeMap::new();
            for t in arr {
                let a = t.as_array().ok_or("bad relation")?;
                if a.len() != 3 { return Err("bad relation len".into()); }
                let from = a[0].as_u64().ok_or("bad relation from")?;
                let to = a[1].as_u64().ok_or("bad relation to")?;
                let trust = f32::from_bits(a[2].as_u64().ok_or("bad relation trust")? as u32);
                by_agent.entry(from).or_default().trust.insert(to, trust);
            }
            for (from, rel) in by_agent {
                let e = w.ecs.entity_from_id(from);
                if e.is_alive() { e.set(rel); }
            }
        }
        if let Some(arr) = v.get("grains").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad grain pile")?;
                if a.len() != 5 { return Err("bad grain pile len".into()); }
                let id = a[0].as_u64().ok_or("bad grain pile id")?;
                let bits = |i: usize| -> Result<f64, String> { Ok(f64::from_bits(a[i].as_u64().ok_or("bad grain pile bits")?)) };
                let pile = GrainPile { mass: bits(1)?, grain_radius: bits(2)?, grain_count: bits(3)?, fuel_density: bits(4)? };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("grain pile for unknown entity {}", id)); }
                e.set(pile);
            }
        }
        if let Some(arr) = v.get("markets").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad market")?;
                if !(a.len() == 5 || a.len() == 6) { return Err("bad market len".into()); }
                let id = a[0].as_u64().ok_or("bad market id")?;
                let bits = |i: usize| -> Result<f64, String> { Ok(f64::from_bits(a[i].as_u64().ok_or("bad market bits")?)) };
                let mkt = Market { food_price: bits(1)?, goods_price: bits(2)?, food_stock: bits(3)?, goods_stock: bits(4)?, coins: if a.len() > 5 { bits(5)? } else { 50.0 } };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("market for unknown entity {}", id)); }
                e.set(mkt);
            }
        }
        if let Some(arr) = v.get("households").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad household")?;
                if !(a.len() == 3 || a.len() == 4) { return Err("bad household len".into()); }
                let id = a[0].as_u64().ok_or("bad household cell")?;
                let bits = |i: usize| -> Result<f64, String> { Ok(f64::from_bits(a[i].as_u64().ok_or("bad household bits")?)) };
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("household for unknown entity {}", id)); }
                e.set(HouseholdStore { food: bits(1)?, goods: bits(2)?, coins: if a.len() > 3 { bits(3)? } else { 0.0 } });
            }
        }
        if let Some(arr) = v.get("news").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad news")?;
                if a.len() != 2 { return Err("bad news len".into()); }
                let from = a[0].as_u64().ok_or("bad news agent")?;
                let ev = a[1].as_u64().ok_or("bad news event")?;
                let e = w.ecs.entity_from_id(from);
                if e.is_alive() {
                    let mut rel = w.relations(EntityId(from)).unwrap_or_default();
                    rel.known_events.insert(ev);
                    e.set(rel);
                }
            }
        }
        if let Some(arr) = v.get("schools").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad school")?;
                if a.len() != 2 { return Err("bad school len".into()); }
                let id = a[0].as_u64().ok_or("bad school id")?;
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("school for unknown entity {}", id)); }
                e.set(School { lessons: a[1].as_u64().ok_or("bad school lessons")? });
            }
        }
        if let Some(arr) = v.get("shrines").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad shrine")?;
                if a.len() != 2 { return Err("bad shrine len".into()); }
                let id = a[0].as_u64().ok_or("bad shrine id")?;
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("shrine for unknown entity {}", id)); }
                e.set(Shrine { ceremonies: a[1].as_u64().ok_or("bad shrine ceremonies")? });
            }
        }
        if let Some(arr) = v.get("wells").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad well")?;
                if a.len() != 2 { return Err("bad well len".into()); }
                let id = a[0].as_u64().ok_or("bad well id")?;
                let e = w.ecs.entity_from_id(id);
                if !e.is_alive() { return Err(format!("well for unknown entity {}", id)); }
                e.set(Well { level: f64::from_bits(a[1].as_u64().ok_or("bad well level")?) });
            }
        }
        if let Some(arr) = v.get("memories").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad memory")?;
                if a.len() != 3 { return Err("bad memory len".into()); }
                let from = a[0].as_u64().ok_or("bad memory agent")?;
                let ent = a[1].as_u64().ok_or("bad memory ent")?;
                let ev = a[2].as_u64().ok_or("bad memory event")?;
                let e = w.ecs.entity_from_id(from);
                if e.is_alive() {
                    let mut rel = w.relations(EntityId(from)).unwrap_or_default();
                    rel.memories.entry(ent).or_default().push(ev);
                    e.set(rel);
                }
            }
        }
        if let Some(arr) = v.get("promises").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad promise")?;
                if a.len() != 6 { return Err("bad promise len".into()); }
                let from = a[0].as_u64().ok_or("bad promise agent")?;
                let e = w.ecs.entity_from_id(from);
                if e.is_alive() {
                    let mut rel = w.relations(EntityId(from)).unwrap_or_default();
                    rel.promises.push(Promise {
                        to: a[1].as_u64().ok_or("bad promise to")?,
                        kind: a[2].as_str().ok_or("bad promise kind")?.to_string(),
                        amount: f64::from_bits(a[3].as_u64().ok_or("bad promise amount")?),
                        due: a[4].as_u64().ok_or("bad promise due")?,
                        done: a[5].as_u64().unwrap_or(0) != 0,
                    });
                    e.set(rel);
                }
            }
        }
        if let Some(arr) = v.get("kinship").and_then(|x| x.as_array()) {
            for t in arr {
                let a = t.as_array().ok_or("bad kin")?;
                if a.len() != 3 { return Err("bad kin len".into()); }
                let from = a[0].as_u64().ok_or("bad kin agent")?;
                let other = a[1].as_u64().ok_or("bad kin other")?;
                let role = a[2].as_str().ok_or("bad kin role")?.to_string();
                let e = w.ecs.entity_from_id(from);
                if e.is_alive() {
                    let mut rel = w.relations(EntityId(from)).unwrap_or_default();
                    rel.kin.insert(other, role);
                    e.set(rel);
                }
            }
        }
        if let Some(arr) = v.get("inventions").and_then(|x| x.as_array()) {
            for row in arr {
                if let Some(a) = row.as_array() {
                    if a.len() >= 2 {
                        if let (Some(aid), Some(h)) = (a[0].as_u64(), a[1].as_u64()) {
                            let eid = EntityId(aid);
                            if let Some(mut ag) = w.agent(eid) {
                                for slot in ag.invented.iter_mut() { if *slot == 0 { *slot = h; break; } }
                                w.set_agent(eid, ag);
                            }
                        }
                    }
                }
            }
        }
        if let Some(a) = v.get("caravan").and_then(|x| x.as_array()) {
            if a.len() >= 3 {
                if let (Some(f), Some(t), Some(e)) = (a[0].as_u64(), a[1].as_u64(), a[2].as_u64()) {
                    w.caravan = Some((f, t, e));
                }
            }
        }
        if let Some(arr) = v.get("sources").and_then(|x| x.as_array()) {
            for row in arr {
                if let Some(a) = row.as_array() {
                    if a.len() >= 4 {
                        if let (Some(id), Some(am), Some(cap), Some(wo)) = (a[0].as_u64(), a[1].as_u64(), a[2].as_u64(), a[3].as_u64()) {
                            w.set_source(EntityId(id), Source { amount: f64::from_bits(am), capacity: f64::from_bits(cap), wounds: f64::from_bits(wo) });
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("inscriptions").and_then(|x| x.as_array()) {
            for row in arr {
                if let Some(a) = row.as_array() {
                    if a.len() >= 16 {
                        let id = a[0].as_u64().unwrap_or(0);
                        w.set_inscription(EntityId(id), Inscription {
                            pattern: a[1].as_str().unwrap_or("").to_string(),
                            aspect: a[2].as_u64().unwrap_or(0) as usize,
                            pole: a[3].as_i64().unwrap_or(1) as i8,
                            mode: a[4].as_u64().unwrap_or(0) as u8,
                            state: a[5].as_u64().unwrap_or(0) as u8,
                            integrity: f64::from_bits(a[6].as_u64().unwrap_or(0)),
                            substrate: a[7].as_u64().unwrap_or(0),
                            medium: a[8].as_u64().unwrap_or(0) as u8,
                            trigger: a[9].as_str().unwrap_or("").to_string(),
                            trigger_value: f64::from_bits(a[10].as_u64().unwrap_or(0)),
                            created_tick: a[11].as_u64().unwrap_or(0),
                            cooldown_until: a[12].as_u64().unwrap_or(0),
                            area: f64::from_bits(a[13].as_u64().unwrap_or(0)),
                            quality: f64::from_bits(a[14].as_u64().unwrap_or(0)),
                            next_tick: a[15].as_u64().unwrap_or(0),
                        });
                    }
                }
            }
        }
        if let Some(arr) = v.get("charges").and_then(|x| x.as_array()) {
            for row in arr {
                if let Some(a) = row.as_array() {
                    if a.len() >= 2 {
                        if let (Some(id), Some(q)) = (a[0].as_u64(), a[1].as_u64()) { w.set_charge(EntityId(id), f64::from_bits(q)); }
                    }
                }
            }
        }
        if let Some(arr) = v.get("residue").and_then(|x| x.as_array()) {
            for row in arr {
                if let Some(a) = row.as_array() {
                    if a.len() >= 2 {
                        if let Some(cid) = a[0].as_u64() {
                            let mut amounts = [0.0f64; CHANNEL_COUNT];
                            for ch in 0..CHANNEL_COUNT {
                                if let Some(b) = a.get(ch + 1).and_then(|x| x.as_u64()) { amounts[ch] = f64::from_bits(b); }
                            }
                            w.residue.insert(cid, amounts);
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("beliefs").and_then(|x| x.as_array()) {
            for row in arr {
                if let Some(a) = row.as_array() {
                    if a.len() >= 3 {
                        if let (Some(aid), Some(lore), Some(conf)) = (a[0].as_u64(), a[1].as_str(), a[2].as_u64()) {
                            w.beliefs.insert((aid, lore.to_string()), f64::from_bits(conf));
                        }
                    }
                }
            }
        }
        if let Some(led) = v.get("ledger") {
            let gb = |k: &str| led.get(k).and_then(|x| x.as_u64()).map(f64::from_bits).unwrap_or(0.0);
            w.flux_injected = gb("injected"); w.flux_effect = gb("effect"); w.flux_waste = gb("waste");
        } else {
            // v2/v1 save: start the ledger balanced at current held amounts.
            w.flux_injected = w.agents().iter().map(|(_, a)| a.flux).sum::<f64>()
                + w.sources().iter().map(|(_, s)| s.amount).sum::<f64>()
                + w.residue_total() + w.flux_effect + w.flux_waste;
        }
        if let Some(arr) = v.get("muscles").and_then(|x| x.as_array()) {
            for row in arr {
                if let Some(a) = row.as_array() {
                    if a.len() >= 8 {
                        if let (Some(id), Some(ma), Some(mb)) = (a[0].as_u64(), a[1].as_u64(), a[2].as_u64()) {
                            w.set_muscle(EntityId(id), Muscle {
                                a: ma, b: mb,
                                rest_dx: f64::from_bits(a[3].as_u64().unwrap_or(0)),
                                rest_dy: f64::from_bits(a[4].as_u64().unwrap_or(0)),
                                rest_dz: f64::from_bits(a[5].as_u64().unwrap_or(0)),
                                stiffness: f64::from_bits(a[6].as_u64().unwrap_or(0)),
                                damage: f64::from_bits(a[7].as_u64().unwrap_or(0)),
                            });
                        }
                    }
                }
            }
        }
        w.ground_charge = v.get("ground_charge").and_then(|x| x.as_u64()).map(f64::from_bits).unwrap_or(0.0);
        w.calendar_day = v.get("calendar_day").and_then(|x| x.as_u64()).unwrap_or(0);
        w.day_length_irl_sec = v.get("day_length_irl_sec").and_then(|x| x.as_f64()).unwrap_or(1800.0).max(1.0);
        if let Some(tpd) = v.get("ticks_per_day").and_then(|x| x.as_u64()) {
            w.calendar.ticks_per_day = tpd.max(1);
        }
        if let Some(dpy) = v.get("days_per_year").and_then(|x| x.as_u64()) {
            w.calendar.days_per_year = dpy.max(1);
        }
        w.content_pack_version = v.get("content_pack_version").and_then(|x| x.as_u64()).unwrap_or(1) as u32;
        w.events.next = v.get("events_next").and_then(|x| x.as_u64()).unwrap_or(0);
        if let Some(arr) = v.get("events").and_then(|x| x.as_array()) {
            for e in arr {
                let ev = Event {
                    id: e.get("id").and_then(|x| x.as_u64()).unwrap_or(0),
                    tick: e.get("tick").and_then(|x| x.as_u64()).unwrap_or(0),
                    actors: e.get("actors").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_u64()).collect()).unwrap_or_default(),
                    kind: e.get("kind").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    text: e.get("text").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    cause: e.get("cause").and_then(|x| x.as_u64()),
                };
                w.events.events.insert(ev.id, ev);
            }
        }
        Ok(w)
    }

    /// Build a world from a declarative scenario JSON (data file, e.g.
    /// data/village.json): seed, heights grid, optional stone cells,
    /// water/pollution dumps, plants, grazers, agents with starting
    /// needs/stores/skills. All content is text data — no binary state.
    pub fn from_scenario_json(text: &str) -> Result<World, String> {
        let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let seed = v.get("seed").and_then(|x| x.as_u64())
            .or_else(|| v.get("seed").and_then(|x| x.as_str()).and_then(|t| t.parse::<u64>().ok()))
            .unwrap_or(0);
        let mat_of = |name: &str| -> Result<u8, String> {
            Ok(match name.to_lowercase().as_str() {
                "dirt" => MAT_DIRT, "clay" => MAT_CLAY, "sand" => MAT_SAND,
                "stone" | "rock" => MAT_STONE, "path" | "cobble" | "cobblestone" => MAT_PATH,
                "mud" => MAT_MUD, "grass" => MAT_GRASS, "gravel" => MAT_GRAVEL, "farmland" => MAT_FARMLAND,
                other => return Err(format!("scenario: bad material {}", other)),
            })
        };
        let default_mat = mat_of(v.get("material").and_then(|x| x.as_str()).unwrap_or("dirt"))?;
        let mut stone: std::collections::BTreeSet<(i32, i32)> = Default::default();
        if let Some(arr) = v.get("stone").and_then(|x| x.as_array()) {
            for e in arr {
                let a = e.as_array().ok_or("scenario: bad stone entry")?;
                if a.len() != 2 { return Err("scenario: stone entry must be [gx,gz]".into()); }
                stone.insert((a[0].as_i64().ok_or("scenario: stone gx")? as i32,
                              a[1].as_i64().ok_or("scenario: stone gz")? as i32));
            }
        }
        let rows = v.get("heights").and_then(|x| x.as_array()).ok_or("scenario: missing heights")?;
        if rows.is_empty() { return Err("scenario: heights empty".into()); }
        let mut w = World::new(seed);
        w.cell_size_m = v.get("cell_size_m").and_then(|x| x.as_f64()).unwrap_or(1.0).max(0.5);
        w.day_length_irl_sec = v.get("day_length_irl_sec").and_then(|x| x.as_f64()).unwrap_or(1800.0).max(1.0);
        if let Some(tpd) = v.get("ticks_per_day").and_then(|x| x.as_u64()) {
            w.calendar.ticks_per_day = tpd.max(1);
        }
        if let Some(dpy) = v.get("days_per_year").and_then(|x| x.as_u64()) {
            w.calendar.days_per_year = dpy.max(1);
        }
        if let Some(it) = v.get("initial_tick").and_then(|x| x.as_u64()) {
            w.clock.tick = it;
            let (yr, doy, _) = w.calendar.date(it);
            w.calendar_day = yr * w.calendar.days_per_year.max(1) + doy;
        }
        let is_macro = w.cell_size_m > 1.0;
        if let Some(arr) = v.get("species").and_then(|x| x.as_array()) {
            w.apply_species_array(arr)?;
        }
        if let Some(arr) = v.get("materials").and_then(|x| x.as_array()) {
            w.apply_materials_array(arr)?;
        }
        if let Some(arr) = v.get("recipes").and_then(|x| x.as_array()) {
            w.apply_recipes_array(arr)?;
        }
        if let Some(arr) = v.get("assets").and_then(|x| x.as_array()) {
            w.apply_assets_array(arr)?;
        }
        if let Some(arr) = v.get("patterns").and_then(|x| x.as_array()) {
            w.apply_patterns_array(arr)?;
        }
        if let Some(arr) = v.get("lore").and_then(|x| x.as_array()) {
            w.apply_lore_array(arr)?;
        }
        let mut by_pos: BTreeMap<(i32, i32), EntityId> = BTreeMap::new();
        let mut width: Option<usize> = None;
        for (gz, row) in rows.iter().enumerate() {
            let cols = row.as_array().ok_or("scenario: heights row is not an array")?;
            match width {
                None => width = Some(cols.len()),
                Some(wd) if wd != cols.len() => return Err("scenario: ragged heights rows".into()),
                _ => {}
            }
            for (gx, h) in cols.iter().enumerate() {
                let h = h.as_f64().ok_or("scenario: height is not a number")?;
                let mat = if stone.contains(&(gx as i32, gz as i32)) { MAT_STONE } else { default_mat };
                let id = w.spawn_cell(gx as i32, gz as i32, h, mat);
                by_pos.insert((gx as i32, gz as i32), id);
            }
        }
        let cell_at = |gx: i64, gz: i64| -> Result<EntityId, String> {
            by_pos.get(&(gx as i32, gz as i32)).copied()
                .ok_or_else(|| format!("scenario: cell ({},{}) out of bounds", gx, gz))
        };
        let num = |e: &serde_json::Value, k: &str| -> Result<f64, String> {
            e.get(k).and_then(|x| x.as_f64()).ok_or_else(|| format!("scenario: missing {}", k))
        };
        let cs_m = w.cell_size_m;
        let coord = |e: &serde_json::Value| -> Result<(i64, i64), String> {
            if let (Some(gx), Some(gz)) = (e.get("gx").and_then(|x| x.as_i64()), e.get("gz").and_then(|x| x.as_i64())) {
                return Ok((gx, gz));
            }
            if let (Some(x), Some(z)) = (e.get("x").and_then(|x| x.as_f64()), e.get("z").and_then(|x| x.as_f64())) {
                let (cgx, cgz) = if cs_m > 1.0 {
                    ((x / cs_m).floor() as i64, (z / cs_m).floor() as i64)
                } else {
                    (x.round() as i64, z.round() as i64)
                };
                return Ok((cgx, cgz));
            }
            Err("scenario: missing gx/gz or x/z".into())
        };
        let world_xz = |e: &serde_json::Value, gx: i64, gz: i64| -> (f64, f64) {
            if let (Some(x), Some(z)) = (e.get("x").and_then(|x| x.as_f64()), e.get("z").and_then(|x| x.as_f64())) {
                (x, z)
            } else if cs_m > 1.0 {
                ((gx as f64 + 0.5) * cs_m, (gz as f64 + 0.5) * cs_m)
            } else {
                (gx as f64, gz as f64)
            }
        };
        if let Some(arr) = v.get("water").and_then(|x| x.as_array()) {
            for e in arr { let (gx, gz) = coord(e)?; w.add_water(cell_at(gx, gz)?, num(e, "amount")?)?; }
        }
        if let Some(arr) = v.get("pollution").and_then(|x| x.as_array()) {
            for e in arr { let (gx, gz) = coord(e)?; w.add_pollution(cell_at(gx, gz)?, num(e, "amount")?)?; }
        }
        if let Some(arr) = v.get("plants").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                w.spawn_organism(cell_at(gx, gz)?, SP_PLANT, num(e, "biomass")?, num(e, "energy")?)?;
            }
        }
        if let Some(arr) = v.get("grazers").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let (wx, wz) = world_xz(e, gx, gz);
                let oid = w.spawn_organism(cell_at(gx, gz)?, SP_GRAZER, num(e, "biomass")?, num(e, "energy")?)?;
                let wy = w.ground_height_at(wx, wz);
                w.set_position(oid, [wx, wy, wz]);
            }
        }
        if let Some(arr) = v.get("organisms").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let (wx, wz) = world_xz(e, gx, gz);
                let sp_id: u8 = if let Some(n) = e.get("species").and_then(|x| x.as_u64()) {
                    n as u8
                } else if let Some(name) = e.get("species").and_then(|x| x.as_str()) {
                    w.species.iter().find(|d| d.name == name).map(|d| d.id)
                        .ok_or_else(|| format!("scenario: unknown organism species '{}'", name))?
                } else {
                    SP_PLANT
                };
                let bio = e.get("biomass").and_then(|x| x.as_f64()).unwrap_or(2.0);
                let en = e.get("energy").and_then(|x| x.as_f64()).unwrap_or(0.8);
                let oid = w.spawn_organism(cell_at(gx, gz)?, sp_id, bio, en)?;
                let wy = w.ground_height_at(wx, wz);
                w.set_position(oid, [wx, wy, wz]);
            }
        }
        if let Some(arr) = v.get("agents").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let (wx, wz) = world_xz(e, gx, gz);
                let cid = cell_at(gx, gz)?;
                let aid = w.spawn_agent(cid, num(e, "hunger")?, num(e, "health")?)?;
                let mut a = w.agent(aid).unwrap();
                a.food = e.get("food").and_then(|x| x.as_f64()).unwrap_or(0.0);
                a.goods = e.get("goods").and_then(|x| x.as_f64()).unwrap_or(0.0);
                if let Some(nm) = e.get("name").and_then(|x| x.as_str()) {
                    a.name = nm.to_string();
                    w.name_overrides.insert(aid.0, nm.to_string());
                }
                if let Some(names) = e.get("knows").and_then(|x| x.as_array()) {
                    for n in names {
                        let name = n.as_str().ok_or("scenario: knows entry not a string")?;
                        a.knows |= match name {
                            "charcoal" => KNOW_CHARCOAL,
                            "tool" => KNOW_TOOL,
                            "herbal" => KNOW_HERBAL,
                            other => return Err(format!("scenario: unknown skill {}", other)),
                        };
                    }
                }
                if let Some(j) = e.get("job").and_then(|x| x.as_str()) {
                    a.job = job_parse(j).ok_or_else(|| format!("scenario: unknown job {}", j))?;
                }
                if let Some(dis) = e.get("disabilities").and_then(|x| x.as_array()) {
                    a.disabilities = dis.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect();
                }
                if let Some(rules) = e.get("rules").and_then(|x| x.as_array()) {
                    a.explicit_rules = rules.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect();
                }
                a.coins = e.get("coins").and_then(|x| x.as_f64()).unwrap_or(0.0);
                a.age = e.get("age").and_then(|x| x.as_f64()).unwrap_or(ADULT_AGE);
                if let (Some(hx), Some(hz)) = (e.get("home_x").and_then(|x| x.as_f64()), e.get("home_z").and_then(|x| x.as_f64())) {
                    let hgx = if cs_m > 1.0 { (hx / cs_m).floor() as i64 } else { hx.round() as i64 };
                    let hgz = if cs_m > 1.0 { (hz / cs_m).floor() as i64 } else { hz.round() as i64 };
                    if let Ok(hcid) = cell_at(hgx, hgz) { a.home_cell = hcid.0; }
                }
                for u in a.know_used.iter_mut() { *u = 0; }
                w.set_agent(aid, a);
                if let Some(f) = e.get("faction").and_then(|x| x.as_str()) { w.agent_faction.insert(aid.0, f.to_string()); }
                if let Some(tm) = e.get("team").and_then(|x| x.as_str()) { w.agent_team.insert(aid.0, tm.to_string()); }
                if let Some(sc) = e.get("social_class").and_then(|x| x.as_str()) { w.agent_class.insert(aid.0, sc.to_string()); }
                if let Some(rk) = e.get("rank").and_then(|x| x.as_u64()) { w.set_rank(aid, Rank { rank: rk as u8, superior: 0 }); }
                if let (Some(wkx), Some(wkz)) = (e.get("work_x").and_then(|x| x.as_f64()), e.get("work_z").and_then(|x| x.as_f64())) {
                    w.agent_work_pos.insert(aid.0, [wkx, wkz]);
                }
                if let Some(traits) = e.get("traits").and_then(|x| x.as_object()) {
                    for (tk, tv) in traits {
                        if let Some(fv) = tv.as_f64() {
                            w.agent_traits.insert((aid.0, tk.clone()), fv);
                        }
                    }
                }
                if let Some(disorders) = e.get("disorders").and_then(|x| x.as_array()) {
                    for d in disorders {
                        if let Some(did) = d.get("id").and_then(|x| x.as_str()) {
                            let sev = d.get("severity").and_then(|x| x.as_f64()).unwrap_or(0.6);
                            let mut cl = w.ecs.entity_from_id(aid.0).try_get::<&ConditionList>(|c| c.clone()).unwrap_or_default();
                            cl.0.push(Condition {
                                id: format!("{}_{}", did, aid.0),
                                disorder_id: did.to_string(),
                                name: did.to_string(),
                                severity: sev,
                                max_severity: sev,
                                duration_ticks: 2400,
                                total_duration_ticks: 2400,
                                stat_modifiers: BTreeMap::new(),
                            });
                            w.ecs.entity_from_id(aid.0).set(cl);
                        }
                    }
                }
                let wy = w.ground_height_at(wx, wz);
                w.set_position(aid, [wx, wy, wz]);
            }
        }
        if let Some(arr) = v.get("structures").and_then(|x| x.as_array()) {
            // Cohesive Quaternius CC0 GLB model per structure kind (served from frontend /assets/3d/).
            let model_for = |kind: &str| -> &str {
                match kind {
                    "house" => "house_1.glb",
                    "house_2" => "house_2.glb",
                    "house_3" => "house_3.glb",
                    "house_4" => "house_4.glb",
                    "hut" => "hut.glb",
                    "cottage" => "cottage.glb",
                    "market" | "stall" => "market.glb",
                    "market_stall" => "market_stall_1.glb",
                    "mill" | "watermill" | "windmill" => "mill.glb",
                    "well" => "well.glb",
                    "watchtower" | "castle" | "tower" | "archeryrange" => "watchtower.glb",
                    "barracks" | "hall" => "hall.glb",
                    "school" => "school.glb",
                    "clinic" => "clinic.glb",
                    "inn" | "bakery" => "inn.glb",
                    "smithy" | "workshop" => "smithy.glb",
                    "lumbermill" => "lumbermill.glb",
                    "barn" | "stable" | "granary" => "barn.glb",
                    "farm" | "farm_plot" => "farm_plot.glb",
                    "dock" | "bridge" => "dock.glb",
                    "shrine" => "shrine.glb",
                    "hearth" | "bonfire" => "bonfire.glb",
                    "fence" => "fence.glb",
                    "wall" | "mine" | "rock" => "rock.glb",
                    "cart" => "cart.glb",
                    "barrel" => "barrel.glb",
                    "crate" => "crate.glb",
                    "hay" => "hay.glb",
                    "bench" => "bench.glb",
                    "wood_log" => "wood_log.glb",
                    "shed" => "hut.glb",
                    "forest" => "tree_oak.glb",
                    _ => "",
                }
            };
            for (idx, e) in arr.iter().enumerate() {
                let (gx, gz) = coord(e)?;
                let (wx, wz) = world_xz(e, gx, gz);
                let cid = cell_at(gx, gz)?;
                let cell = w.cell(cid).unwrap();
                let kind = e.get("kind").and_then(|x| x.as_str()).unwrap_or("");
                let single_mesh = is_macro || e.get("single_mesh").and_then(|x| x.as_bool()).unwrap_or(false);
                let base_y = if is_macro { w.ground_height_at(wx, wz) } else { cell.ground_h };
                let wood = |fuel: f64| { let mut t = Parcel::box_([0.4, 0.4, 0.4], 1.0, 0.8); t.fuel = fuel; t };
                let mut root: Option<EntityId> = None;
                macro_rules! root_parcel { ($pos:expr, $parcel:expr) => {{ let id = w.spawn_parcel($pos, $parcel); if root.is_none() { root = Some(id); } id }}; }
                if single_mesh {
                    let (sx, sy, sz, mass, fuel) = match kind {
                        "school" => (10.0, 12.0, 10.0, 48000.0, 12.0),
                        "hall" | "barracks" => (14.0, 9.5, 11.0, 60000.0, 14.0),
                        "clinic" => (10.0, 7.6, 9.0, 35000.0, 10.0),
                        "inn" | "bakery" => (12.0, 9.2, 10.0, 42000.0, 16.0),
                        "mill" | "watermill" | "windmill" => (9.0, 12.5, 9.0, 40000.0, 14.0),
                        "market" => (12.0, 6.8, 10.0, 28000.0, 12.0),
                        "market_stall" | "stall" => (4.0, 3.4, 3.0, 1200.0, 4.0),
                        "barn" | "stable" | "granary" => (11.0, 6.8, 8.0, 30000.0, 15.0),
                        "smithy" | "workshop" | "lumbermill" => (10.0, 7.5, 9.0, 32000.0, 18.0),
                        "farm" | "farm_plot" => (18.0, 3.5, 18.0, 6000.0, 6.0),
                        "dock" | "bridge" => (12.0, 5.0, 6.0, 14000.0, 10.0),
                        "watchtower" | "castle" | "tower" | "archeryrange" => (8.0, 10.0, 8.0, 50000.0, 6.0),
                        "shrine" => (8.0, 6.2, 8.0, 24000.0, 4.0),
                        "well" => (3.0, 3.2, 3.0, 8000.0, 0.0),
                        "hearth" | "bonfire" => (2.5, 1.4, 2.5, 1500.0, 8.0),
                        "mine" => (10.0, 6.0, 10.0, 90000.0, 0.0),
                        "rock" => (2.8, 2.2, 2.6, 1800.0, 0.0),
                        "hut" | "shed" => (6.0, 5.0, 5.5, 12000.0, 12.0),
                        "cottage" => (7.5, 6.4, 7.0, 20000.0, 12.0),
                        "fence" | "wall" => (6.0, 1.4, 0.6, 1200.0, 2.0),
                        "cart" => (3.5, 1.9, 2.0, 420.0, 3.0),
                        "barrel" => (0.9, 1.0, 0.9, 48.0, 2.0),
                        "crate" => (0.9, 0.9, 0.9, 35.0, 2.0),
                        "hay" => (1.5, 1.3, 1.4, 85.0, 5.0),
                        "bench" => (2.0, 0.9, 0.7, 55.0, 2.0),
                        "wood_log" => (2.6, 0.85, 0.8, 260.0, 4.0),
                        _ => (8.5, 7.5, 8.0, 26000.0, 12.0),
                    };
                    let mut p = Parcel::box_([sx, sy, sz], mass, 0.85);
                    p.fuel = fuel;
                    p.fixed = true;
                    let pid = w.spawn_parcel([wx, base_y + sy * 0.5, wz], p);
                    if kind == "school" { w.set_school(pid, School { lessons: 0 }); }
                    if kind == "shrine" { w.set_shrine(pid, Shrine { ceremonies: 0 }); }
                    if kind == "well" { w.set_well(pid, Well { level: 1.0 }); }
                    if kind == "waste_dump" || kind == "compost_pit" {
                        if !w.dump_cells.contains(&cid.0) { w.dump_cells.push(cid.0); }
                    }
                    if let Some(nm) = e.get("name").and_then(|x| x.as_str()) {
                        w.name_overrides.insert(pid.0, nm.to_string());
                    } else {
                        w.name_overrides.insert(pid.0, format!("{} #{}", kind, idx + 1));
                    }
                    let explicit_model = e.get("model_path").and_then(|x| x.as_str()).unwrap_or("");
                    let chosen = if !explicit_model.is_empty() {
                        explicit_model
                    } else if kind == "house" {
                        match idx % 4 { 1 => "house_2.glb", 2 => "house_3.glb", 3 => "house_4.glb", _ => "house_1.glb" }
                    } else if kind == "market_stall" {
                        if idx % 2 == 0 { "market_stall_1.glb" } else { "market_stall_2.glb" }
                    } else {
                        model_for(kind)
                    };
                    if !chosen.is_empty() { w.set_parcel_model(pid, chosen); }
                    continue;
                }
                match kind {
                    "house" | "house_2" | "house_3" | "house_4" | "cottage" | "clinic" | "inn" | "bakery" | "smithy" | "workshop" | "hut" | "granary" | "stable" | "dock" => {
                        let wall_t = if cell.material == MAT_STONE { Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.9) } else { wood(0.3) };
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([2.4, 0.2, 2.0], 4.0, 0.9));
                        for (dx, dz, sx, sz) in [(0.0, -0.9, 2.4, 0.2), (0.0, 0.9, 2.4, 0.2), (-1.1, 0.0, 0.2, 2.0), (1.1, 0.0, 0.2, 2.0)] {
                            let mut wp = wall_t;
                            wp.size = [sx, 1.0, sz];
                            w.spawn_parcel([gx as f64 + dx, base_y + 0.7, gz as f64 + dz], wp);
                        }
                        w.spawn_parcel([gx as f64, base_y + 1.35, gz as f64], Parcel::box_([2.6, 0.15, 2.2], 3.0, 0.9));
                    }
                    "market" | "stall" => {
                        root_parcel!([gx as f64, base_y + 0.15, gz as f64], Parcel::box_([3.0, 0.2, 2.6], 6.0, 0.9));
                        for (dx, dz, sx, sz) in [(0.0, -1.1, 3.0, 0.2), (0.0, 1.1, 3.0, 0.2), (-1.4, 0.0, 0.2, 2.6), (1.4, 0.0, 0.2, 2.6)] {
                            let mut wp = wood(0.5);
                            wp.size = [sx, 1.6, sz];
                            w.spawn_parcel([gx as f64 + dx, base_y + 1.1, gz as f64 + dz], wp);
                        }
                        w.spawn_parcel([gx as f64, base_y + 2.0, gz as f64], Parcel::box_([3.4, 0.15, 3.0], 4.0, 0.9));
                    }
                    "mill" | "watermill" | "windmill" => {
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([2.8, 0.2, 2.6], 6.0, 0.9));
                        for (dx, dz, sx, sz) in [(0.0, -1.2, 2.8, 0.2), (0.0, 1.2, 2.8, 0.2), (-1.3, 0.0, 0.2, 2.6), (1.3, 0.0, 0.2, 2.6)] {
                            let mut wp = wood(0.6);
                            wp.size = [sx, 2.2, sz];
                            w.spawn_parcel([gx as f64 + dx, base_y + 1.4, gz as f64 + dz], wp);
                        }
                        w.spawn_parcel([gx as f64, base_y + 2.6, gz as f64], Parcel::box_([3.2, 0.15, 3.0], 4.0, 0.9));
                        let mut blades = wood(1.0);
                        blades.size = [2.6, 0.15, 2.6];
                        w.spawn_parcel([gx as f64, base_y + 2.9, gz as f64], blades);
                    }
                    "well" => {
                        let wid = root_parcel!([gx as f64, base_y + 0.3, gz as f64], Parcel::box_([0.8, 0.6, 0.8], 3.0, 0.9));
                        w.set_well(wid, Well { level: 1.0 });
                        w.spawn_parcel([gx as f64, base_y + 0.68, gz as f64], Parcel::sphere(0.28, 0.5, 0.5));
                        let mut post = wood(0.2);
                        post.size = [0.12, 1.0, 0.12];
                        w.spawn_parcel([gx as f64 - 0.4, base_y + 0.9, gz as f64], post);
                        w.spawn_parcel([gx as f64 + 0.4, base_y + 0.9, gz as f64], post);
                    }
                    "watchtower" => {
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([2.0, 0.2, 2.0], 5.0, 0.9));
                        for (dx, dz) in [(-1.0, 0.0), (1.0, 0.0), (0.0, -1.0), (0.0, 1.0)] {
                            let mut post = wood(0.8);
                            post.size = [0.3, 5.0, 0.3];
                            w.spawn_parcel([gx as f64 + dx, base_y + 2.8, gz as f64 + dz], post);
                        }
                        w.spawn_parcel([gx as f64, base_y + 5.4, gz as f64], Parcel::box_([2.8, 0.4, 2.8], 6.0, 0.9));
                    }
                    "castle" | "tower" => {
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([5.0, 0.3, 5.0], 12.0, 0.9));
                        for (dx, dz) in [(-2.0, -2.0), (2.0, -2.0), (-2.0, 2.0), (2.0, 2.0)] {
                            let post = Parcel::box_([0.8, 0.8, 0.8], 10.0, 0.9);
                            w.spawn_parcel([gx as f64 + dx, base_y + 3.0, gz as f64 + dz], post);
                        }
                        w.spawn_parcel([gx as f64, base_y + 6.0, gz as f64], Parcel::box_([6.0, 1.0, 6.0], 20.0, 0.9));
                    }
                    "barracks" => {
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([4.0, 0.2, 3.0], 8.0, 0.9));
                        for (dx, dz, sx, sz) in [(0.0, -1.4, 4.0, 0.2), (0.0, 1.4, 4.0, 0.2), (-1.9, 0.0, 0.2, 3.0), (1.9, 0.0, 0.2, 3.0)] {
                            let mut wp = wood(0.6);
                            wp.size = [sx, 2.0, sz];
                            w.spawn_parcel([gx as f64 + dx, base_y + 1.4, gz as f64 + dz], wp);
                        }
                        w.spawn_parcel([gx as f64, base_y + 2.7, gz as f64], Parcel::box_([4.6, 0.15, 3.6], 5.0, 0.9));
                    }
                    "lumbermill" => {
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([3.2, 0.2, 2.8], 7.0, 0.9));
                        for (dx, dz, sx, sz) in [(0.0, -1.3, 3.2, 0.2), (0.0, 1.3, 3.2, 0.2), (-1.5, 0.0, 0.2, 2.8), (1.5, 0.0, 0.2, 2.8)] {
                            let mut wp = wood(0.7);
                            wp.size = [sx, 2.4, sz];
                            w.spawn_parcel([gx as f64 + dx, base_y + 1.6, gz as f64 + dz], wp);
                        }
                        w.spawn_parcel([gx as f64, base_y + 3.0, gz as f64], Parcel::box_([3.8, 0.15, 3.4], 5.0, 0.9));
                    }
                    "mine" => {
                        root_parcel!([gx as f64, base_y + 0.2, gz as f64], Parcel::box_([3.0, 0.6, 3.0], 10.0, 0.9));
                        w.spawn_parcel([gx as f64, base_y + 0.9, gz as f64], Parcel::sphere(1.2, 8.0, 0.9));
                        let mut beam = wood(1.2);
                        beam.size = [2.0, 0.2, 2.0];
                        w.spawn_parcel([gx as f64, base_y + 1.6, gz as f64], beam);
                    }
                    "archeryrange" => {
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([4.0, 0.15, 6.0], 5.0, 0.9));
                        for dz in [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5] {
                            let mut target = wood(0.3);
                            target.size = [0.6, 1.2, 0.6];
                            w.spawn_parcel([gx as f64, base_y + 1.0, gz as f64 + dz], target);
                        }
                    }
                    "farm" | "farm_plot" => {
                        root_parcel!([gx as f64, base_y + 0.05, gz as f64], Parcel::box_([4.0, 0.1, 4.0], 2.0, 0.9));
                        for dx in [-1.5, -0.5, 0.5, 1.5] {
                            for dz in [-1.5, -0.5, 0.5, 1.5] {
                                let mut crop = wood(0.1);
                                crop.size = [0.4, 0.5, 0.4];
                                w.spawn_parcel([gx as f64 + dx, base_y + 0.45, gz as f64 + dz], crop);
                            }
                        }
                    }
                    "forest" => {
                        root_parcel!([gx as f64, base_y + 0.05, gz as f64], Parcel::box_([3.0, 0.1, 3.0], 3.0, 0.9));
                        for (dx, dz) in [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0), (0.0, 0.0)] {
                            let tree = Parcel::sphere(0.9, 4.0, 0.9);
                            w.spawn_parcel([gx as f64 + dx, base_y + 1.2, gz as f64 + dz], tree);
                        }
                    }
                    "fence" => {
                        for dx in [-0.8, 0.0, 0.8] {
                            w.spawn_parcel([gx as f64 + dx, base_y + 0.4, gz as f64],
                                Parcel::box_([0.15, 0.8, 0.15], 0.5, 0.9));
                        }
                        w.spawn_parcel([gx as f64, base_y + 0.6, gz as f64],
                            Parcel::box_([1.8, 0.12, 0.08], 0.5, 0.9));
                    }
                    "wall" => {
                        let mut wp = Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.9);
                        wp.size = [2.0, 1.0, 0.3];
                        root_parcel!([gx as f64, base_y + 0.5, gz as f64], wp);
                    }
                    "bridge" => {
                        root_parcel!([gx as f64, base_y + 0.2, gz as f64], Parcel::box_([4.0, 0.3, 1.2], 6.0, 0.9));
                        for dx in [-1.5, 0.0, 1.5] {
                            let mut post = wood(0.5);
                            post.size = [0.4, 1.2, 0.4];
                            w.spawn_parcel([gx as f64 + dx, base_y + 1.0, gz as f64 - 0.5], post);
                            w.spawn_parcel([gx as f64 + dx, base_y + 1.0, gz as f64 + 0.5], post);
                        }
                    }
                    "cart" => {
                        root_parcel!([gx as f64, base_y + 0.3, gz as f64], Parcel::box_([1.8, 0.6, 1.2], 4.0, 0.9));
                        let wheel = Parcel::sphere(0.4, 1.5, 0.9);
                        w.spawn_parcel([gx as f64 - 0.6, base_y + 0.4, gz as f64 - 0.4], wheel);
                        w.spawn_parcel([gx as f64 + 0.6, base_y + 0.4, gz as f64 - 0.4], wheel);
                        w.spawn_parcel([gx as f64 - 0.6, base_y + 0.4, gz as f64 + 0.4], wheel);
                        w.spawn_parcel([gx as f64 + 0.6, base_y + 0.4, gz as f64 + 0.4], wheel);
                    }
                    "shed" => {
                        root_parcel!([gx as f64, base_y + 0.08, gz as f64], Parcel::box_([1.6, 0.15, 1.4], 2.0, 0.9));
                        let mut bw = wood(0.3);
                        bw.size = [1.6, 0.9, 0.15];
                        w.spawn_parcel([gx as f64, base_y + 0.6, gz as f64 - 0.6], bw);
                        w.spawn_parcel([gx as f64, base_y + 1.15, gz as f64], Parcel::box_([1.8, 0.12, 1.6], 1.5, 0.9));
                    }
                    "barn" => {
                        root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([2.6, 0.2, 2.2], 5.0, 0.9));
                        for (dx, dz, sx, sz) in [(0.0, -1.0, 2.6, 0.2), (0.0, 1.0, 2.6, 0.2), (-1.2, 0.0, 0.2, 2.2), (1.2, 0.0, 0.2, 2.2)] {
                            let mut wp = wood(0.4);
                            wp.size = [sx, 1.4, sz];
                            w.spawn_parcel([gx as f64 + dx, base_y + 0.9, gz as f64 + dz], wp);
                        }
                        w.spawn_parcel([gx as f64, base_y + 1.7, gz as f64], Parcel::box_([2.9, 0.15, 2.5], 4.0, 0.9));
                    }
                    "hearth" => {
                        root_parcel!([gx as f64, base_y + 0.15, gz as f64], Parcel::box_([1.0, 0.3, 1.0], 2.5, 0.9));
                        let mut fire = wood(1.5);
                        fire.size = [0.5, 0.3, 0.5];
                        w.spawn_parcel([gx as f64, base_y + 0.45, gz as f64], fire);
                    }
                    "shrine" => {
                        let sid0 = root_parcel!([gx as f64, base_y + 0.25, gz as f64], Parcel::box_([0.5, 0.5, 0.5], 2.0, 0.9));
                        w.set_shrine(sid0, Shrine { ceremonies: 0 });
                        for (dx, dz) in [(0.8, 0.0), (-0.8, 0.0), (0.0, 0.8), (0.0, -0.8)] {
                            w.spawn_parcel([gx as f64 + dx, base_y + 0.25, gz as f64 + dz], Parcel::box_([0.3, 0.5, 0.3], 1.0, 0.9));
                        }
                    }
                    "hall" | "school" => {
                        let (fw, fd, wh) = if kind == "hall" { (3.2, 2.4, 1.6) } else { (2.4, 2.0, 1.2) };
                        let sid = root_parcel!([gx as f64, base_y + 0.1, gz as f64], Parcel::box_([fw, 0.2, fd], 4.0, 0.9));
                        if kind == "school" { w.set_school(sid, School { lessons: 0 }); }
                        for (dx, dz, sx, sz) in [(0.0, -fd / 2.0, fw, 0.2), (0.0, fd / 2.0, fw, 0.2), (-fw / 2.0, 0.0, 0.2, fd), (fw / 2.0, 0.0, 0.2, fd)] {
                            let mut wp = wood(0.3);
                            wp.size = [sx, wh, sz];
                            w.spawn_parcel([gx as f64 + dx, base_y + 0.2 + wh / 2.0, gz as f64 + dz], wp);
                        }
                        w.spawn_parcel([gx as f64, base_y + 0.2 + wh + 0.1, gz as f64], Parcel::box_([fw + 0.4, 0.15, fd + 0.4], 3.0, 0.9));
                    }
                    other => return Err(format!("scenario: unknown structure kind {}", other)),
                }
                if let Some(r) = root {
                    let m = model_for(kind);
                    if !m.is_empty() { w.set_parcel_model(r, m); }
                }
            }
        }
        if let Some(arr) = v.get("markets").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let (wx, wz) = world_xz(e, gx, gz);
                let mid = w.spawn_market(cell_at(gx, gz)?)?;
                let wy = w.ground_height_at(wx, wz);
                w.set_position(mid, [wx, wy, wz]);
                let mut m = w.market(mid).unwrap();
                m.food_price = e.get("food_price").and_then(|x| x.as_f64()).unwrap_or(m.food_price);
                m.goods_price = e.get("goods_price").and_then(|x| x.as_f64()).unwrap_or(m.goods_price);
                m.food_stock = e.get("food_stock").and_then(|x| x.as_f64()).unwrap_or(0.0);
                m.goods_stock = e.get("goods_stock").and_then(|x| x.as_f64()).unwrap_or(0.0);
                w.set_market(mid, m);
            }
        }
        if let Some(arr) = v.get("grain_piles").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let cid = cell_at(gx, gz)?;
                let cell = w.cell(cid).unwrap();
                let radius = e.get("grain_radius").and_then(|x| x.as_f64())
                    .or_else(|| e.get("radius").and_then(|x| x.as_f64())).unwrap_or(0.05);
                let fuel_density = e.get("fuel_density").and_then(|x| x.as_f64()).unwrap_or(0.0);
                w.spawn_grain_pile([gx as f64, cell.ground_h + 0.1, gz as f64],
                    num(e, "mass")?, radius, fuel_density)?;
            }
        }
        if let Some(arr) = v.get("orchard").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let fw = e.get("w").and_then(|x| x.as_i64()).unwrap_or(1);
                let fh = e.get("h").and_then(|x| x.as_i64()).unwrap_or(1);
                if fw < 1 || fh < 1 || fw * fh > 400 { return Err("scenario: bad orchard size".into()); }
                let bio = num(e, "biomass")?;
                let en = num(e, "energy")?;
                for dz in 0..fh { for dx in 0..fw { w.spawn_organism(cell_at(gx + dx, gz + dz)?, SP_PLANT, bio, en)?; } }
            }
        }
        if let Some(arr) = v.get("pasture").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let fw = e.get("w").and_then(|x| x.as_i64()).unwrap_or(1);
                let fh = e.get("h").and_then(|x| x.as_i64()).unwrap_or(1);
                if fw < 1 || fh < 1 || fw * fh > 400 { return Err("scenario: bad pasture size".into()); }
                for dz in 0..fh { for dx in 0..fw {
                    if dx == 0 || dz == 0 || dx == fw - 1 || dz == fh - 1 {
                        let cid = cell_at(gx + dx, gz + dz)?;
                        let cell = w.cell(cid).unwrap();
                        w.spawn_parcel([gx as f64 + dx as f64, cell.ground_h + 0.45, gz as f64 + dz as f64],
                            Parcel::box_([0.15, 0.9, 0.15], 0.6, 0.9));
                    }
                } }
            }
        }
        if let Some(arr) = v.get("paths").and_then(|x| x.as_array()) {
            for e in arr {
                let a = e.as_array().ok_or("scenario: bad path entry")?;
                if a.len() != 2 { return Err("scenario: path entry must be [gx,gz]".into()); }
                let cid = cell_at(a[0].as_i64().ok_or("scenario: path gx")?, a[1].as_i64().ok_or("scenario: path gz")?)?;
                let mut c = w.cell(cid).unwrap();
                c.material = MAT_PATH;
                w.set_cell(cid, c);
            }
        }
        for (key, mat_id) in [
            ("mud", MAT_MUD),
            ("grass", MAT_GRASS),
            ("gravel", MAT_GRAVEL),
            ("farmland", MAT_FARMLAND),
            ("sand", MAT_SAND),
            ("clay", MAT_CLAY),
            ("dirt", MAT_DIRT),
        ] {
            if let Some(arr) = v.get(key).and_then(|x| x.as_array()) {
                for e in arr {
                    if let Some(a) = e.as_array() {
                        if a.len() == 2 {
                            if let (Some(gx), Some(gz)) = (a[0].as_i64(), a[1].as_i64()) {
                                if let Ok(cid) = cell_at(gx, gz) {
                                    if let Some(mut c) = w.cell(cid) {
                                        c.material = mat_id;
                                        w.set_cell(cid, c);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if let Some(arr) = v.get("fields").and_then(|x| x.as_array()) {
            for e in arr {
                let (gx, gz) = coord(e)?;
                let fw = e.get("w").and_then(|x| x.as_i64()).unwrap_or(1);
                let fh = e.get("h").and_then(|x| x.as_i64()).unwrap_or(1);
                if fw < 1 || fh < 1 || fw * fh > 400 { return Err("scenario: bad field size".into()); }
                let bio = num(e, "biomass")?;
                let en = num(e, "energy")?;
                for dz in 0..fh {
                    for dx in 0..fw {
                        let cid = cell_at(gx + dx, gz + dz)?;
                        w.spawn_organism(cid, SP_PLANT, bio, en)?;
                    }
                }
            }
        }
        Ok(w)
    }

    /// Load a scenario from a file path (convenience wrapper around from_scenario_json)
    pub fn from_scenario_file(path: &std::path::Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        Self::from_scenario_json(&text)
    }

    /// Get all entities formatted for the NIU shell scene view
    /// Apply editor-state overrides (name/parent/visibility/components/
    /// rotation/scale) to a freshly built snapshot row.
    fn finish_snapshot(&self, mut s: EntitySnapshot) -> EntitySnapshot {
        let raw: u64 = s.id.parse().unwrap_or(0);
        if let Some(n) = self.name_overrides.get(&raw) { s.name = n.clone(); }
        if let Some(p) = self.parents.get(&raw) { s.parent_id = p.to_string(); }
        s.visible = !self.hidden_entities.contains(&raw);
        if let Some(tags) = self.editor_components.get(&raw) {
            s.components = tags.iter().cloned().collect();
        }
        if let Some(r) = self.rotation_overrides.get(&raw) {
            s.rotation = [r[0] as f32, r[1] as f32, r[2] as f32];
        }
        if let Some(sc) = self.scale_overrides.get(&raw) {
            s.scale = [sc[0] as f32, sc[1] as f32, sc[2] as f32];
        }
        // Dominant current urge (drives UI + behaviour debugging).
        if let Some(sp) = s.organism_species {
            if let Some(org) = self.organism(EntityId(raw)) {
                if let Some(def) = self.species.iter().find(|d| d.id == sp) {
                    let reserve = def.reserve_fraction * org.biomass.max(0.01);
                    let hunger = if reserve > 0.0 { (1.0 - org.energy / reserve).clamp(0.0, 1.0) } else { 0.0 };
                    let breed_at = match def.diet { 0 | 2 | 4 => def.seed_biomass, _ => def.breed_biomass };
                    let breed = if breed_at > 0.0 && org.biomass >= breed_at && org.energy > reserve { 0.8 } else { 0.0 };
                    let hab = self.cell(EntityId(org.cell)).map(|c| 1.0 - def.habitat_factor(&c)).unwrap_or(0.0);
                    let mut best = (0u8, 0.0f64);
                    for (k, v) in [(1u8, hunger), (2u8, breed), (3u8, hab), (4u8, org.sick)] {
                        if v > best.1 { best = (k, v); }
                    }
                    s.org_urge_kind = best.0;
                    s.org_urge = best.1;
                    s.org_sick = org.sick;
                    if let Some(c) = self.cell(EntityId(org.cell)) {
                        s.org_env_water = c.water;
                        s.org_env_temp_c = c.temp_c;
                        s.org_env_pollution = c.pollution;
                        s.org_env_ph = c.ph;
                    }
                }
            }
        }
        if s.entity_type == "terrain" {
            if let Some(c) = self.cell(EntityId(raw)) {
                s.org_env_water = c.water;
                s.org_env_temp_c = c.temp_c;
                s.org_env_pollution = c.pollution;
                s.org_env_ph = c.ph;
            }
        }
        if s.entity_type == "agent" {
            if let Some(a) = self.agent(EntityId(raw)) {
                s.org_urge_kind = 10 + a.goal;
                s.org_urge = (a.hunger / 100.0).clamp(0.0, 1.0);
            }
        }
        s
    }

    pub fn get_all_entities_for_scene(&self) -> Vec<EntitySnapshot> {
        let mut out = Vec::new();

        // Parcels (structures, objects)
        for (id, pos, p) in self.parcels() {
            let eul = quat_to_euler_deg(self.rotation(id).unwrap_or(QUAT_IDENTITY));
            let mp = self.parcel_models.get(&id.0).cloned().unwrap_or_default();
            let has_glb = !mp.is_empty();
            out.push(self.finish_snapshot(EntitySnapshot {
                id: id.0.to_string(),
                name: format!("Parcel ({:.1},{:.1},{:.1})", pos[0], pos[1], pos[2]),
                entity_type: if p.fixed { "structure" } else { "parcel" }.into(),
                position: [pos[0] as f32, pos[1] as f32, pos[2] as f32],
                rotation: [eul[0] as f32, eul[1] as f32, eul[2] as f32],
                scale: if has_glb { [1.0, 1.0, 1.0] } else { [p.size[0] as f32, p.size[1] as f32, p.size[2] as f32] },
                parent_id: String::new(),
                visible: true,
                components: Vec::new(),
                mass: p.mass,
                model_path: if has_glb { Some(mp) } else { None },
                organism_species: None,
                organism_age: 0.0,
                size_mul: None,
                org_height_m: 0.0,
                org_crown_m: 0.0,
                org_branches: 0,
                org_urge: 0.0,
                org_urge_kind: 0,
                org_sick: 0.0,
                org_env_water: 0.0,
                org_env_temp_c: 0.0,
                org_env_pollution: 0.0,
                org_env_ph: 0.0,
                health: 100.0,
                age: 0.0,
                job: String::new(),
                disabilities: Vec::new(),
            }));
        }

        // Note: terrain cells are streamed via scene.terrain (avoiding duplicate entity rows in scene.entities).

        // Organisms (plants, grazers, trees, livestock, fish, microbes, etc.)
        for (id, o) in self.organisms() {
            let live_pos = self.position(id);
            let pos = if let Some(lp) = live_pos {
                [lp[0] as f32, lp[1] as f32, lp[2] as f32]
            } else if let Some(c) = self.cell(EntityId(o.cell)) {
                let (cx, cz) = self.cell_center(c.gx, c.gz);
                [cx as f32, c.ground_h as f32, cz as f32]
            } else {
                [0.0, 0.0, 0.0]
            };
            let sp_def = self.species.iter().find(|d| d.id == o.species);
            let sp_name = sp_def.map(|d| d.name.clone()).unwrap_or_else(|| "organism".into());
            out.push(self.finish_snapshot(EntitySnapshot {
                id: id.0.to_string(),
                name: sp_name,
                entity_type: "organism".into(),
                position: pos,
                rotation: [0.0, 0.0, 0.0],
                scale: [1.0, 1.0, 1.0],
                parent_id: String::new(),
                visible: true,
                components: Vec::new(),
                mass: o.biomass,
                organism_species: Some(o.species),
                model_path: None,
                organism_age: o.age,
                size_mul: self.organism_overrides.get(&(id.0, "size_mul".to_string())).copied(),
                org_height_m: sp_def.map(|d| d.mature_height_m).unwrap_or(0.0),
                org_crown_m: sp_def.map(|d| d.crown_radius_m).unwrap_or(0.0),
                org_branches: sp_def.map(|d| d.branch_count).unwrap_or(0),
                org_urge: 0.0,
                org_urge_kind: 0,
                org_sick: o.sick,
                org_env_water: 0.0,
                org_env_temp_c: 0.0,
                org_env_pollution: 0.0,
                org_env_ph: 0.0,
                health: 100.0,
                age: o.age,
                job: String::new(),
                disabilities: Vec::new(),
            }));
        }

        // Agents (villagers)
        for (id, a) in self.agents() {
            let live_pos = self.position(id);
            let pos = if let Some(lp) = live_pos {
                [lp[0] as f32, lp[1] as f32, lp[2] as f32]
            } else if let Some(c) = self.cell(EntityId(a.home_cell)) {
                let (cx, cz) = self.cell_center(c.gx, c.gz);
                [cx as f32, c.ground_h as f32, cz as f32]
            } else {
                [0.0, 0.0, 0.0]
            };
            let display_name = if !a.name.is_empty() {
                a.name.clone()
            } else {
                format!("Agent ({})", job_name(a.job))
            };
            out.push(self.finish_snapshot(EntitySnapshot {
                id: id.0.to_string(),
                name: display_name,
                entity_type: "agent".into(),
                position: pos,
                rotation: [0.0, 0.0, 0.0],
                scale: [1.0, 1.0, 1.0],
                parent_id: String::new(),
                visible: true,
                components: Vec::new(),
                mass: 70.0,
                organism_species: None,
                model_path: None,
                organism_age: 0.0,
                size_mul: None,
                org_height_m: 0.0,
                org_crown_m: 0.0,
                org_branches: 0,
                org_urge: 0.0,
                org_urge_kind: 0,
                org_sick: 0.0,
                org_env_water: 0.0,
                org_env_temp_c: 0.0,
                org_env_pollution: 0.0,
                org_env_ph: 0.0,
                health: a.health,
                age: a.age,
                job: job_name(a.job).to_string(),
                disabilities: a.disabilities.clone(),
            }));
        }

        // Grain piles
        for (id, pos, g) in self.grain_piles() {
            out.push(self.finish_snapshot(EntitySnapshot {
                id: id.0.to_string(),
                name: "Grain Pile".into(),
                entity_type: "grain_pile".into(),
                position: [pos[0] as f32, pos[1] as f32, pos[2] as f32],
                rotation: [0.0, 0.0, 0.0],
                scale: [g.grain_radius as f32 * 2.0, g.grain_radius as f32 * 2.0, g.grain_radius as f32 * 2.0],
                parent_id: String::new(),
                visible: true,
                components: Vec::new(),
                mass: g.mass,
                organism_species: None,
                model_path: None,
                organism_age: 0.0,
                size_mul: None,
                org_height_m: 0.0,
                org_crown_m: 0.0,
                org_branches: 0,
                org_urge: 0.0,
                org_urge_kind: 0,
                org_sick: 0.0,
                org_env_water: 0.0,
                org_env_temp_c: 0.0,
                org_env_pollution: 0.0,
                org_env_ph: 0.0,
                health: 100.0,
                age: 0.0,
                job: String::new(),
                disabilities: Vec::new(),
            }));
        }

        // Markets
        for (id, _m) in self.markets() {
            let live_pos = self.position(id).unwrap_or([0.0, 0.0, 0.0]);
            out.push(self.finish_snapshot(EntitySnapshot {
                id: id.0.to_string(),
                name: "Market".into(),
                entity_type: "market".into(),
                position: [live_pos[0] as f32, live_pos[1] as f32, live_pos[2] as f32],
                rotation: [0.0, 0.0, 0.0],
                scale: [3.0, 2.0, 3.0],
                parent_id: String::new(),
                visible: true,
                components: Vec::new(),
                mass: 0.0,
                organism_species: None,
                model_path: Some("market.glb".into()),
                organism_age: 0.0,
                size_mul: None,
                org_height_m: 0.0,
                org_crown_m: 0.0,
                org_branches: 0,
                org_urge: 0.0,
                org_urge_kind: 0,
                org_sick: 0.0,
                org_env_water: 0.0,
                org_env_temp_c: 0.0,
                org_env_pollution: 0.0,
                org_env_ph: 0.0,
                health: 100.0,
                age: 0.0,
                job: String::new(),
                disabilities: Vec::new(),
            }));
        }

        out
    }

    /// Save world to a file (alias for save)
    pub fn save_to_file(&self, path: &std::path::Path) -> Result<(), String> {
        std::fs::write(path, self.to_json()).map_err(|e| e.to_string())
    }
}

/// Help text for the editor command language (see apply_editor_command).
pub const EDITOR_HELP: &str = "waken editor commands:\n  help | stats | tick [n]\n  raise|lower|dig gx gz amt | flatten gx gz r h | smooth gx gz r\n  paint gx gz <dirt|clay|sand|stone|path|id> | water gx gz depth | pour gx gz amt | pollute gx gz amt\n  place gx gz mass fuel | placebox gx gz sx sy sz mass friction fuel | placesphere gx gz r mass friction\n  plant gx gz biomass energy\n  move <parcel id> gx gz | duplicate <parcel id> [dx dz] | delete <parcel id> | ignite <parcel id>\n  agent gx gz hunger health | job <agent id> <none|farmer|lumberjack|builder|herbalist|trader>\n  cast <thermal|kinetic|growth|vital|earth|light> <actor> <target> <flux> [dx dz]\n  market gx gz | grain gx gz mass radius | crumble <parcel id> <grain radius> | solidify <pile id>\n  terrace gx gz r step | climate gx gz ph temp_c | snap on|off | settlecheck <parcel id>\n  craft <agent id> <recipe> | bond <agent> <parcelA> <parcelB> <flux> | unbond <parcel id>\n  school|shrine|well gx gz | background <organism id> | zoom <cohort id> <biomass> | plan <agent id>\n  assets | importgltf <type> <path> | character <seed> <age>\n  weather_scrub years=<n> [tide=<m>]\n  transform id=<id> [pos=x,y,z] [rot=x,y,z] [scale=x,y,z] | move_entity id=<id> x=.. y=.. z=..\n  spawn_entity kind=<agent|plant|fungi|barrel|crate|prop|structure|house|sphere> x=.. z=.. [name=..]\n  duplicate_entity src=<id> | delete_entity id=<id>[,<id>...] | reparent_entity id=<id> parent=<id|root>\n  update_entity id=<id> name=.. | set_visibility id=<id> visible=<bool> | add_component|remove_component id=<id> component=<tag>\n  set_exposure id=<parcel> [material=..] years=.. sunUv=.. hydration=.. saltMolKg=.. | clear_colonization id=<parcel>\n  expand_terrain dir=<east|west|north|south|all> cells=<n> | set_mass id=<parcel> massKg=<kg>\n  batch_macro kind=<moss_timber|salt_expose_all|ground_all_props> | step_sim ticks=<n>\n  replace_placeholder assetId=<type_id> source=<path> | materials\n  undo | redo | save <path> | load <path> | scene | events\n  // Medical:\n  conditions [id=<agent>] | list_conditions | list_disorders | list_treatments\n  apply_treatment id=<agent> item=<item_id> | contract_disorder id=<agent> disorder=<id> [severity=1.0]\n  tick_conditions [id=<agent>]\n  // Dialogue:\n  list_dialogues | dialogue_start id=<agent> dialogue=<id> | dialogue_respond id=<agent> response=<id> | dialogue_current id=<agent>\n  // Skill tree:\n  list_skills | skill_tree\n  // Rank / leadership:\n  list_ranks | rank id=<agent> [rank=<n>] [superior=<id>]";

/// Editor position write shared by transform/move_entity: parcels move
/// (placement-validated), agents/organisms relink to the cell at (x, z).
/// Derived-position entities (terrain/market/grain) refuse honestly.
fn editor_apply_position(world: &mut World, id: EntityId, pos: [f64; 3]) -> Result<(), String> {
    if world.parcel(id).is_some() {
        return world.move_parcel(id, pos);
    }
    if let Some(mut agent) = world.agent(id) {
        let (gx, gz) = world.pos_to_cell(pos[0], pos[2]);
        let cid = world.cell_at(gx, gz).map(|(c, _)| c)
            .ok_or_else(|| format!("editor: no cell at ({},{})", gx, gz))?;
        let ground = world.ground_height_at(pos[0], pos[2]);
        // Preserve explicit Y-axis elevation when moving upward in 3D editor
        let final_y = if pos[1] > ground + 0.05 { pos[1] } else { ground };
        agent.home_cell = cid.0;
        world.set_agent(id, agent);
        world.set_position(id, [pos[0], final_y, pos[2]]);
        return Ok(());
    }
    if let Some(mut org) = world.organism(id) {
        let (gx, gz) = world.pos_to_cell(pos[0], pos[2]);
        let cid = world.cell_at(gx, gz).map(|(c, _)| c)
            .ok_or_else(|| format!("editor: no cell at ({},{})", gx, gz))?;
        let ground = world.ground_height_at(pos[0], pos[2]);
        let final_y = if pos[1] > ground + 0.05 { pos[1] } else { ground };
        org.cell = cid.0;
        world.set_organism(id, org);
        world.set_position(id, [pos[0], final_y, pos[2]]);
        return Ok(());
    }
    Err(format!("editor: position is derived for entity {} (terrain/market/grain entities have no free position)", id.0))
}

/// The editor interface layer: one line of text -> one validated,
/// undoable operation (or a tick/save/load). Used by the `editor`
/// example REPL and testable headlessly. Returns an "ok: ..." line.
pub fn apply_editor_command(world: &mut World, line: &str) -> Result<String, String> {
    let t = line.trim();
    if t.is_empty() || t.starts_with('#') { return Ok("ok: empty".into()); }
    let mut a: Vec<&str> = t.split_whitespace().collect();
    // The shell emits `apply_editor_command <cmd> k=v...` verbatim; accept the wrapper.
    if a.first() == Some(&"apply_editor_command") { a.remove(0); }
    if a.is_empty() { return Ok("ok: empty".into()); }
    let cmd = a[0];
    let kv: std::collections::BTreeMap<&str, &str> = a[1..].iter().filter_map(|tok| tok.split_once('=')).collect();
    let eid = |tok: &str| -> Result<EntityId, String> {
        let s = tok.strip_prefix("ent_").unwrap_or(tok);
        s.parse::<u64>().map(EntityId).map_err(|_| format!("editor: bad entity id '{}'", tok))
    };
    let kv_id = |key: &str| -> Result<EntityId, String> {
        let tok = kv.get(key).ok_or_else(|| format!("editor: missing {}=<id>", key))?;
        eid(tok)
    };
    let _kv_num = |key: &str| -> Result<f64, String> {
        let tok = kv.get(key).ok_or_else(|| format!("editor: missing {}=<number>", key))?;
        tok.parse::<f64>().map_err(|_| format!("editor: {} must be a number", key))
    };
    let kv_opt_num = |key: &str, default: f64| -> Result<f64, String> {
        match kv.get(key) {
            Some(s) => s.parse::<f64>().map_err(|_| format!("editor: {} must be a number", key)),
            None => Ok(default),
        }
    };
    let kv_vec3 = |key: &str| -> Result<[f64; 3], String> {
        let tok = kv.get(key).ok_or_else(|| format!("editor: missing {}=<x,y,z>", key))?;
        let parts: Vec<&str> = tok.split(',').collect();
        if parts.len() != 3 { return Err(format!("editor: {} must be x,y,z", key)); }
        let mut out = [0.0; 3];
        for i in 0..3 {
            out[i] = parts[i].trim().parse::<f64>().map_err(|_| format!("editor: {} component {} is not a number", key, i))?;
            if !out[i].is_finite() { return Err(format!("editor: {} components must be finite", key)); }
        }
        Ok(out)
    };
    let alive = |w: &World, id: EntityId| -> Result<(), String> {
        if w.is_alive(id) { Ok(()) } else { Err(format!("editor: no such entity {}", id.0)) }
    };
    let cell = |w: &World, gx: i32, gz: i32| -> Result<EntityId, String> {
        w.cell_at(gx, gz).map(|(id, _)| id).ok_or_else(|| format!("editor: no cell at ({},{})", gx, gz))
    };
    let f = |i: usize| -> Result<f64, String> {
        a.get(i).and_then(|x| x.parse::<f64>().ok()).ok_or_else(|| format!("editor: arg {} must be a number", i))
    };
    let i32a = |i: usize| -> Result<i32, String> {
        a.get(i).and_then(|x| x.parse::<i32>().ok()).ok_or_else(|| format!("editor: arg {} must be an integer", i))
    };
    let u64a = |i: usize| -> Result<u64, String> {
        a.get(i).and_then(|x| x.parse::<u64>().ok()).ok_or_else(|| format!("editor: arg {} must be an id", i))
    };
    let need = |n: usize| -> Result<(), String> {
        if a.len() < n { Err(format!("editor: '{}' needs {} arguments (try help)", cmd, n - 1)) } else { Ok(()) }
    };

    if cmd == "help" { return Ok(EDITOR_HELP.into()); }
    if cmd == "invent" {
        // invent <tag1,tag2,...> <goods_cost> [agent_id]
        need(2)?;
        let tags: Vec<&str> = a[1].split(',').collect();
        let cost: f64 = a.get(2).and_then(|x| x.parse().ok()).unwrap_or(1.0);
        let actor = a.get(3).and_then(|x| x.parse::<u64>().ok()).map(EntityId)
            .filter(|id| world.agent(*id).is_some())
            .or_else(|| world.agents().first().map(|(id, _)| *id))
            .ok_or("invent: no actor agent")?;
        let h = world.invent(actor, &tags, cost)?;
        return Ok(format!("ok: invented skill {:#x} by agent {}", h, actor.0));
    }
    if cmd == "craftinv" {
        // craftinv <skill_hash> <goods_cost> [agent_id]
        need(2)?;
        let hraw = a[1];
        let h = u64::from_str_radix(hraw.trim_start_matches("0x"), 16).or_else(|_| hraw.parse::<u64>()).map_err(|_| "craftinv: bad hash")?;
        let cost: f64 = a.get(2).and_then(|x| x.parse().ok()).unwrap_or(1.0);
        let actor = a.get(3).and_then(|x| x.parse::<u64>().ok()).map(EntityId)
            .filter(|id| world.agent(*id).is_some())
            .or_else(|| world.agents().first().map(|(id, _)| *id))
            .ok_or("craftinv: no actor agent")?;
        let id = world.craft_invented(actor, h, cost)?;
        return Ok(format!("ok: crafted invention parcel {}", id.0));
    }
    if cmd == "patterns" {
        let names: Vec<String> = world.patterns.iter().map(|p| p.id.clone()).collect();
        return Ok(format!("ok: patterns [{}]", names.join(", ")));
    }
    if cmd == "loadpatterns" || cmd == "loadlore" {
        need(2)?;
        let path = a[1..].join(" ").trim_matches('"').to_string();
        let text = std::fs::read_to_string(&path).map_err(|e| format!("editor: read failed: {}", e))?;
        if cmd == "loadpatterns" { world.load_patterns_json(&text)?; return Ok(format!("ok: loaded {} patterns from {}", world.patterns.len(), path)); }
        world.load_lore_json(&text)?;
        return Ok(format!("ok: loaded {} lore records from {}", world.lore.len(), path));
    }
    if cmd == "inscribe" {
        // inscribe <gx> <gz> <pattern> [actor] [quality]
        need(4)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let actor = if a.len() > 4 { EntityId(u64a(4)?) } else {
            world.agents().first().map(|(id, _)| *id).ok_or("inscribe: no actor agent")?
        };
        let q = if a.len() > 5 { f(5)? } else { 1.0 };
        let id = world.inscribe(actor, a[3], cid, q)?;
        return Ok(format!("ok: inscription {} ({})", id.0, a[3]));
    }
    if cmd == "armmark" {
        need(2)?;
        world.arm_inscription(EntityId(u64a(1)?))?;
        return Ok("ok: inscription armed".into());
    }
    if cmd == "trigger" {
        // trigger <inscription> [actor]
        need(2)?;
        let actor = if a.len() > 2 { Some(EntityId(u64a(2)?)) } else { None };
        let out = world.trigger_inscription(EntityId(u64a(1)?), actor)?;
        return Ok(format!("ok: triggered spent {:.3} effect {:.3} residue {:.3}", out.spent, out.effect, out.residue));
    }
    if cmd == "breakmark" {
        need(2)?;
        world.break_inscription(EntityId(u64a(1)?))?;
        return Ok("ok: inscription broken".into());
    }
    if cmd == "marks" {
        let rows: Vec<String> = world.inscriptions().iter().map(|(id, i)| format!("{}:{}:{}:s{}:i{:.2}", id.0, i.pattern, i.trigger, i.state, i.integrity)).collect();
        return Ok(format!("ok: marks [{}]", rows.join(" ")));
    }
    if cmd == "charge" {
        // charge <gx> <gz> <amount>
        need(4)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        world.set_charge(cid, world.charge_of(cid) + f(3)?);
        return Ok(format!("ok: charge {:.3} potential {:.2}", world.charge_of(cid), world.cell_potential(cid)));
    }
    if cmd == "spark" {
        need(3)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let c = world.cell(cid).unwrap();
        let m = world.material_def(c.material);
        let cap = 1.0 + c.water * 2.0 + m.electric_conductivity * 4.0;
        world.set_charge(cid, m.dielectric_strength * cap * 3.0);
        world.tick_electric(1.0);
        return Ok(format!("ok: spark discharged, charge now {:.3}", world.charge_of(cid)));
    }
    if cmd == "reservoir" {
        need(5)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let ground = world.cell(cid).unwrap().ground_h;
        let id = world.spawn_reservoir([i32a(1)? as f64, ground + 0.3, i32a(2)? as f64], f(3)?, f(4)?)?;
        return Ok(format!("ok: reservoir {}", id.0));
    }
    if cmd == "actp" {
        // actp <pattern> <actor> <target> <draw> [dirx dirz]
        need(5)?;
        let (dx, dz) = if a.len() > 5 { (f(5)?, if a.len() > 6 { f(6)? } else { 0.0 }) } else { (0.0, 0.0) };
        let mut req = ActRequest::simple(CH_THERMAL, EntityId(u64a(3)?), f(4)?);
        req.pattern = Some(a[1].to_string());
        req.dir = [dx, 0.0, dz];
        req.event_kind = "ringcraft".to_string();
        let out = world.act_pattern(EntityId(u64a(2)?), req)?;
        return Ok(format!("ok: act spent {:.3} effect {:.3} residue {:.3} magnitude {:.3}", out.spent, out.effect, out.residue, out.magnitude));
    }
    if cmd == "teachlore" {
        // teachlore <agent> <lore_id> [confidence]
        need(3)?;
        let conf = if a.len() > 3 { f(3)? } else { 0.8 };
        world.set_belief(EntityId(u64a(1)?), a[2], conf);
        return Ok("ok: belief recorded".into());
    }
    if cmd == "lore" {
        let rows: Vec<String> = world.lore.iter().map(|l| format!("{}:{}", l.id, l.title)).collect();
        return Ok(format!("ok: lore {} beliefs={} [{}]", world.lore.len(), world.beliefs.len(), rows.join("; ")));
    }
    if cmd == "muscle" {
        // muscle <a> <b> <stiffness>
        need(4)?;
        let id = world.spawn_muscle(EntityId(u64a(1)?), EntityId(u64a(2)?), f(3)?, 0.0)?;
        return Ok(format!("ok: muscle {}", id.0));
    }
    if cmd == "body" {
        // body <gx> <gz> <seed> <mass>
        need(5)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let ids = world.spawn_character_body(cid, u64a(3)?, f(4)?)?;
        return Ok(format!("ok: body {} segments mass {:.1}", ids.len(), f(4)?));
    }
    if cmd == "stats" {
        let (c, ag, pa, gr) = world.world_counts();
        return Ok(format!("ok: cells={} agents={} parcels={} grain_piles={} markets={} tick={} events={} undo={} redo={}",
            c, ag, pa, gr, world.markets().len(), world.clock.tick, world.events.len(),
            world.can_undo() as u8, world.can_redo() as u8));
    }
    if cmd == "settings" {
        // settings device_tier=standard shadow_map_size=2048 max_texture_size=2048 max_grains=4096 max_particles=1024 bloom_enabled=true render_lod_bias=1.0 sim_cadence_ms=16.0 headless_sim=false dem_step_size=0.002 autosave_sec=120
        let tier = kv.get("device_tier").and_then(|s| DeviceTier::parse(s));
        let shadow_map_size = kv.get("shadow_map_size").and_then(|s| s.parse::<u32>().ok());
        let max_texture_size = kv.get("max_texture_size").and_then(|s| s.parse::<u32>().ok());
        let max_grains = kv.get("max_grains").and_then(|s| s.parse::<usize>().ok());
        let max_particles = kv.get("max_particles").and_then(|s| s.parse::<usize>().ok());
        let bloom_enabled = kv.get("bloom_enabled").and_then(|s| s.parse::<bool>().ok());
        let render_lod_bias = kv.get("render_lod_bias").and_then(|s| s.parse::<f32>().ok());
        let sim_cadence_ms = kv.get("sim_cadence_ms").and_then(|s| s.parse::<f32>().ok());
        let headless_sim = kv.get("headless_sim").and_then(|s| s.parse::<bool>().ok());
        let dem_step_size = kv.get("dem_step_size").and_then(|s| s.parse::<f32>().ok());
        let autosave_sec = kv.get("autosave_sec").and_then(|s| s.parse::<u32>().ok());
        if let Some(t) = tier { world.settings.device_tier = t; }
        if let Some(v) = shadow_map_size { world.settings.shadow_map_size = v; }
        if let Some(v) = max_texture_size { world.settings.max_texture_size = v; }
        if let Some(v) = max_grains { world.settings.max_grains = v; }
        if let Some(v) = max_particles { world.settings.max_particles = v; }
        if let Some(v) = bloom_enabled { world.settings.bloom_enabled = v; }
        if let Some(v) = render_lod_bias { world.settings.render_lod_bias = v; }
        if let Some(v) = sim_cadence_ms { world.settings.sim_cadence_ms = v; }
        if let Some(v) = headless_sim { world.settings.headless_sim = v; }
        if let Some(v) = dem_step_size { world.settings.dem_step_size = v; }
        if let Some(v) = autosave_sec { world.settings.autosave_sec = v; }
        if let Some(v) = kv.get("day_length_irl_sec").and_then(|s| s.parse::<f64>().ok()) {
            world.day_length_irl_sec = v.max(1.0);
        }
        world.settings.apply_tier_defaults();
        world.settings.validate()?;
        return Ok(format!("ok: settings applied (tier={}, day_length_irl_sec={:.0})", world.settings.device_tier.as_str(), world.day_length_irl_sec));
    }
    if cmd == "set_day_length" {
        let mut changed = false;
        if let Some(min) = kv.get("minutes").and_then(|s| s.parse::<f64>().ok()) {
            world.day_length_irl_sec = (min * 60.0).max(1.0);
            changed = true;
        }
        if let Some(sec) = kv.get("sec").and_then(|s| s.parse::<f64>().ok()) {
            world.day_length_irl_sec = sec.max(1.0);
            changed = true;
        }
        if let Some(tpd) = kv.get("ticks_per_day").and_then(|s| s.parse::<u64>().ok()) {
            world.calendar.ticks_per_day = tpd.max(1);
            changed = true;
        }
        if !changed {
            return Err("set_day_length: pass minutes=<n> or sec=<n> [ticks_per_day=<n>]".into());
        }
        return Ok(format!(
            "ok: day_length_irl_sec={:.1} ({:.1} min/day) ticks_per_day={} tick_interval_ms={:.1}",
            world.day_length_irl_sec,
            world.day_length_irl_sec / 60.0,
            world.calendar.ticks_per_day,
            world.tick_interval_irl_sec() * 1000.0
        ));
    }
    if cmd == "world_time" {
        let (yr, doy, _) = world.calendar.date(world.clock.tick);
        let h = world.calendar.hour_of_day(world.clock.tick);
        let hh = h.floor() as u64;
        let mm = ((h - hh as f64) * 60.0).round() as u64;
        return Ok(format!(
            "ok: year={} day={} time={:02}:{:02} hour={:.3} day_length_irl_sec={:.1} ticks_per_day={}",
            yr + 1, doy + 1, hh % 24, mm % 60, h, world.day_length_irl_sec, world.calendar.ticks_per_day
        ));
    }
    if cmd == "tick" {
        let n = if a.len() > 1 { f(1)? as u64 } else { 1 };
        for _ in 0..n.min(100_000) { world.clock.advance(1); world.tick_all(1.0); }
        return Ok(format!("ok: tick={}", world.clock.tick));
    }
    if cmd == "raise" {
        need(4)?; let id = cell(world, i32a(1)?, i32a(2)?)?;
        let h = world.raise_cell(id, f(3)?)?;
        return Ok(format!("ok: raised to {:.3}", h));
    }
    if cmd == "lower" || cmd == "dig" {
        need(4)?; let id = cell(world, i32a(1)?, i32a(2)?)?;
        let removed = world.dig(id, f(3)?)?;
        return Ok(format!("ok: dug {:.3}", removed));
    }
    if cmd == "flatten" {
        need(5)?;
        let n = world.flatten_area(i32a(1)?, i32a(2)?, i32a(3)?, f(4)?)?;
        return Ok(format!("ok: flattened {} cells", n));
    }
    if cmd == "smooth" {
        need(4)?;
        let n = world.smooth_area(i32a(1)?, i32a(2)?, i32a(3)?)?;
        return Ok(format!("ok: smoothed {} cells", n));
    }
    if cmd == "paint" {
        need(4)?; let id = cell(world, i32a(1)?, i32a(2)?)?;
        let tok = a[3].to_lowercase();
        let mat = match tok.as_str() {
            "dirt" => MAT_DIRT, "clay" => MAT_CLAY, "sand" => MAT_SAND,
            "stone" | "rock" => MAT_STONE, "path" | "cobble" | "cobblestone" => MAT_PATH,
            "mud" => MAT_MUD, "grass" => MAT_GRASS, "gravel" => MAT_GRAVEL, "farmland" => MAT_FARMLAND,
            _ => tok.parse::<u8>()
                .ok()
                .or_else(|| world.materials.iter().find(|m| m.name.to_lowercase() == tok).map(|m| m.id))
                .ok_or_else(|| format!("editor: bad material {}", a[3]))?,
        };
        world.paint_material(id, mat)?;
        return Ok(format!("ok: painted material {}", mat));
    }
    if cmd == "water" {
        need(4)?; let id = cell(world, i32a(1)?, i32a(2)?)?;
        world.set_cell_water(id, f(3)?)?;
        return Ok("ok: water level set".into());
    }
    if cmd == "pour" {
        need(4)?; let id = cell(world, i32a(1)?, i32a(2)?)?;
        world.add_water(id, f(3)?)?;
        return Ok("ok: poured".into());
    }
    if cmd == "pollute" {
        need(4)?; let id = cell(world, i32a(1)?, i32a(2)?)?;
        world.add_pollution(id, f(3)?)?;
        return Ok("ok: polluted".into());
    }
    if cmd == "scoop_terrain" {
        need(5)?;
        let (mat, amt) = world.scoop_terrain(EntityId(u64a(1)?), i32a(2)?, i32a(3)?, f(4)?)?;
        return Ok(format!("ok: scooped {:.3} {}", amt, mat));
    }
    if cmd == "place_terrain" {
        need(6)?;
        let amt = world.place_terrain(EntityId(u64a(1)?), i32a(2)?, i32a(3)?, &a[4], f(5)?)?;
        return Ok(format!("ok: placed {:.3} {}", amt, a[4]));
    }
    if cmd == "inventory" {
        need(2)?;
        return Ok(format!("ok: {}", world.agent_inventory_summary(EntityId(u64a(1)?))));
    }
    if cmd == "person" {
        need(2)?;
        return world.person_summary_json(EntityId(u64a(1)?));
    }
    if cmd == "npc_lod" {
        need(3)?;
        let aid = EntityId(u64a(1)?);
        let lod = u64a(2)?.min(2) as u8;
        if world.agent(aid).is_none() { return Err("npc_lod: unknown agent id".into()); }
        world.agent_lod.insert(aid.0, lod);
        world.agent_traits.insert((aid.0, "detail".into()), lod as f64);
        return Ok(format!("ok: npc {} lod={}", aid.0, lod));
    }
    if cmd == "npc_mode" {
        need(3)?;
        let aid = EntityId(u64a(1)?);
        let mode = a[2].to_ascii_lowercase();
        if !matches!(mode.as_str(), "free" | "scripted" | "authored") {
            return Err("npc_mode: expected free|scripted|authored".into());
        }
        if world.agent(aid).is_none() { return Err("npc_mode: unknown agent id".into()); }
        world.agent_mode.insert(aid.0, mode.clone());
        return Ok(format!("ok: npc {} mode={}", aid.0, mode));
    }
    if cmd == "npc_species" {
        need(3)?;
        let aid = EntityId(u64a(1)?);
        let sp = a[2].to_ascii_lowercase();
        if world.agent(aid).is_none() { return Err("npc_species: unknown agent id".into()); }
        world.agent_species.insert(aid.0, sp.clone());
        return Ok(format!("ok: npc {} species_profile={}", aid.0, sp));
    }
    if cmd == "npc_backstory" {
        need(3)?;
        let aid = EntityId(u64a(1)?);
        if world.agent(aid).is_none() { return Err("npc_backstory: unknown agent id".into()); }
        let text = a[2..].join(" ");
        world.agent_backstory.insert(aid.0, text.clone());
        world.agent_mode.insert(aid.0, "authored".into());
        world.ensure_person(aid);
        if let Some(p) = world.persons.get_mut(&aid.0) {
            p.memories.retain(|m| m.tier != "formative");
            p.memories.insert(0, Memory {
                tier: "formative".into(),
                text: format!("backstory: {}", text),
                strength: 1.0,
                valence: 0.0,
                activation: 1.0,
                recent_uses: 1.0,
            });
        }
        return Ok(format!("ok: npc {} backstory set (authored)", aid.0));
    }
    if cmd == "npc_randomize" {
        need(2)?;
        let aid = EntityId(u64a(1)?);
        if world.agent(aid).is_none() { return Err("npc_randomize: unknown agent id".into()); }
        let r_seed = world.seed ^ aid.0.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ world.clock.tick;
        let mut r = Rng::new(r_seed);
        let big5_names = ["openness", "conscientiousness", "extraversion", "agreeableness", "neuroticism"];
        let mut b5 = [0.5f32; 5];
        for (i, nm) in big5_names.iter().enumerate() {
            let v = r.next_f64();
            b5[i] = v as f32;
            world.agent_traits.insert((aid.0, (*nm).into()), v);
        }
        world.agent_backstory.remove(&aid.0);
        world.agent_mode.insert(aid.0, "free".into());
        world.ensure_person(aid);
        if let Some(p) = world.persons.get_mut(&aid.0) {
            p.personality.big5 = b5;
            p.memories.retain(|m| m.tier != "formative");
            for k in ["care", "fairness", "loyalty", "authority", "purity", "liberty"] {
                p.personality.morals.insert(k.into(), (0.40 + r.next_f64() * 0.20) as f32);
            }
        }
        return Ok(format!("ok: npc {} randomized (free)", aid.0));
    }
    if cmd == "npc_set_civic" {
        need(6)?;
        let aid = EntityId(u64a(1)?);
        if world.agent(aid).is_none() { return Err("npc_set_civic: unknown agent id".into()); }
        let rk = u64a(5)?.min(10) as u8;
        world.agent_faction.insert(aid.0, a[2].to_string());
        world.agent_team.insert(aid.0, a[3].to_string());
        world.agent_class.insert(aid.0, a[4].to_string());
        world.set_rank(aid, Rank { rank: rk, superior: 0 });
        return Ok(format!("ok: npc {} civic updated (rank={})", aid.0, rk));
    }
    if cmd == "affordances" {
        need(2)?;
        return Ok(serde_json::to_string(&compute_affordances(&a[1..].join(" "))).unwrap_or_else(|_| "{}".into()));
    }
    if cmd == "shape_brick" {
        need(4)?;
        let total = world.shape_brick(EntityId(u64a(1)?), i32a(2)?, i32a(3)?)?;
        return Ok(format!("ok: mud_brick count={:.0}", total));
    }
    if cmd == "build_from_bricks" {
        need(5)?;
        let id = world.build_from_bricks(EntityId(u64a(1)?), i32a(2)?, i32a(3)?, &a[4])?;
        return Ok(format!("ok: built {} id={}", a[4], id.0));
    }
    if cmd == "improvise_action" {
        need(4)?;
        return world.improvise_action(EntityId(u64a(1)?), &a[2], &a[3]);
    }
    if cmd == "set_pollution" {
        need(4)?; let id = cell(world, i32a(1)?, i32a(2)?)?;
        let amt = f(3)?.clamp(0.0, 10.0);
        if let Some(mut c) = world.cell(id) {
            c.pollution = amt;
            world.set_cell(id, c);
        }
        return Ok(format!("ok: pollution set to {:.3}", amt));
    }
    if cmd == "weather_scrub" {
        let mut years = 0.0;
        let mut tide = 0.0;
        let mut seen = false;
        for tok in &a[1..] {
            if let Some(v) = tok.strip_prefix("years=") {
                years = v.parse::<f64>().map_err(|_| format!("editor: bad years value '{}'", v))?;
                seen = true;
            } else if let Some(v) = tok.strip_prefix("tide=") {
                tide = v.parse::<f64>().map_err(|_| format!("editor: bad tide value '{}'", v))?;
                seen = true;
            } else {
                return Err(format!("editor: weather_scrub unknown arg '{}'", tok));
            }
        }
        if !seen { return Err("editor: weather_scrub needs years=<n> and/or tide=<m>".into()); }
        return world.weather_scrub(years, tide);
    }
    if cmd == "undo" {
        let label = world.undo()?;
        return Ok(format!("ok: undid {}", label));
    }
    if cmd == "redo" {
        let label = world.redo()?;
        return Ok(format!("ok: redid {}", label));
    }
    if cmd == "place" || cmd == "placebox" {
        let gx = i32a(1)?; let gz = i32a(2)?;
        let (size, mass, friction, fuel) = if cmd == "place" {
            need(5)?; ([0.4, 0.4, 0.4], f(3)?, 0.8, f(4)?)
        } else {
            need(9)?; ([f(3)?, f(4)?, f(5)?], f(6)?, f(7)?, f(8)?)
        };
        let cid = cell(world, gx, gz)?;
        let ground = world.cell(cid).unwrap().ground_h;
        let mut parcel = Parcel::box_(size, mass, friction);
        parcel.fuel = fuel;
        let rot_deg = match cmd {
            "place" if a.len() > 5 => f(5)?,
            "placebox" if a.len() > 9 => f(9)?,
            _ => 0.0,
        };
        let half = rot_deg.to_radians() / 2.0;
        let quat = [half.cos(), 0.0, half.sin(), 0.0];
        let off = if world.snap_enabled { 0.5 } else { 0.0 };
        let id = world.place_parcel([gx as f64 + off, ground + size[1] * 0.5 + 0.02, gz as f64 + off], quat, parcel)?;
        return Ok(format!("ok: placed {}", id.0));
    }
    if cmd == "placesphere" {
        need(6)?;
        let (gx, gz) = (i32a(1)?, i32a(2)?);
        let cid = cell(world, gx, gz)?;
        let ground = world.cell(cid).unwrap().ground_h;
        let r = f(3)?;
        let parcel = Parcel::sphere(r, f(4)?, f(5)?);
        let id = world.place_parcel([gx as f64, ground + r + 0.02, gz as f64], QUAT_IDENTITY, parcel)?;
        return Ok(format!("ok: placed {}", id.0));
    }
    if cmd == "duplicate" {
        need(2)?;
        let id = EntityId(u64a(1)?);
        let (dx, dz) = if a.len() > 3 { (f(2)?, f(3)?) } else if a.len() > 2 { (f(2)?, 0.0) } else { (0.5, 0.0) };
        let parcel = world.parcel(id).ok_or("editor: not a parcel")?.clone();
        let mut pos = world.position(id).ok_or("editor: parcel has no position")?;
        let quat = world.rotation(id).unwrap_or(QUAT_IDENTITY);
        pos[0] += dx;
        pos[2] += dz;
        let nid = world.place_parcel(pos, quat, parcel)?;
        return Ok(format!("ok: duplicated {} as {}", id.0, nid.0));
    }
    if cmd == "move" {
        need(4)?;
        let id = EntityId(u64a(1)?);
        let (gx, gz) = (i32a(2)?, i32a(3)?);
        let cid = cell(world, gx, gz)?;
        let ground = world.cell(cid).unwrap().ground_h;
        let parcel = world.parcel(id).ok_or("editor: not a parcel")?;
        world.move_parcel(id, [gx as f64, ground + parcel.half_height() + 0.02, gz as f64])?;
        return Ok("ok: moved".into());
    }
    if cmd == "delete" {
        need(2)?;
        world.delete_parcel(EntityId(u64a(1)?))?;
        return Ok("ok: deleted".into());
    }
    if cmd == "ignite" {
        need(2)?;
        world.ignite_parcel(EntityId(u64a(1)?))?;
        return Ok("ok: ignited".into());
    }
    if cmd == "plant" {
        need(5)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let id = world.spawn_organism(cid, SP_PLANT, f(3)?, f(4)?)?;
        return Ok(format!("ok: plant {}", id.0));
    }
    if cmd == "agent" {
        need(5)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let id = world.spawn_agent(cid, f(3)?, f(4)?)?;
        return Ok(format!("ok: agent {}", id.0));
    }
    if cmd == "job" {
        need(3)?;
        let job = job_parse(a[2]).ok_or_else(|| format!("editor: unknown job {}", a[2]))?;
        world.set_job(EntityId(u64a(1)?), job)?;
        return Ok(format!("ok: job {}", a[2]));
    }
    if cmd == "cast" {
        need(5)?;
        let (dx, dz) = if a.len() > 5 { (f(5)?, if a.len() > 6 { f(6)? } else { 0.0 }) } else { (0.0, 0.0) };
        let mag = world.cast_spell(a[1], EntityId(u64a(2)?), EntityId(u64a(3)?), f(4)?, [dx, 0.0, dz])?;
        return Ok(format!("ok: cast {} magnitude {:.3}", a[1], mag));
    }
    if cmd == "market" {
        need(3)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let id = world.spawn_market(cid)?;
        return Ok(format!("ok: market {}", id.0));
    }
    if cmd == "grain" {
        need(5)?;
        let (gx, gz) = (i32a(1)?, i32a(2)?);
        let cid = cell(world, gx, gz)?;
        let ground = world.cell(cid).unwrap().ground_h;
        let id = world.spawn_grain_pile([gx as f64, ground + 0.1, gz as f64], f(3)?, f(4)?, 0.0)?;
        return Ok(format!("ok: grain pile {}", id.0));
    }
    if cmd == "crumble" {
        need(3)?;
        let id = world.chunk_to_grains(EntityId(u64a(1)?), f(2)?)?;
        return Ok(format!("ok: crumbled to {}", id.0));
    }
    if cmd == "solidify" {
        need(2)?;
        let id = world.grains_to_chunk(EntityId(u64a(1)?), Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.8))?;
        return Ok(format!("ok: solidified to {}", id.0));
    }
    if cmd == "viewersnap" {
        need(2)?;
        let path = a[1..].join(" ").trim_matches('"').to_string();
        std::fs::write(&path, world.to_viewer_json()).map_err(|e| format!("editor: viewersnap failed: {}", e))?;
        return Ok(format!("ok: viewersnap {}", path));
    }
    if cmd == "save" || cmd == "load" || cmd == "scenario" {
        need(2)?;
        let path = a[1..].join(" ").trim_matches('"').to_string();
        if cmd == "save" {
            std::fs::write(&path, world.to_json()).map_err(|e| format!("editor: save failed: {}", e))?;
            return Ok(format!("ok: saved {}", path));
        }
        let text = std::fs::read_to_string(&path).map_err(|e| format!("editor: read failed: {}", e))?;
        *world = if cmd == "load" { World::from_json(&text)? } else { World::from_scenario_json(&text)? };
        return Ok(format!("ok: loaded {}", path));
    }
    if cmd == "terrace" {
        need(5)?;
        let n = world.terrace(i32a(1)?, i32a(2)?, i32a(3)?, f(4)?)?;
        return Ok(format!("ok: terraced {} cells", n));
    }
    if cmd == "climate" {
        need(5)?;
        let id = cell(world, i32a(1)?, i32a(2)?)?;
        let before = world.snapshot_cells(&[id]);
        let mut c = world.cell(id).unwrap();
        c.ph = f(3)?.clamp(0.0, 14.0);
        c.temp_c = f(4)?.clamp(-30.0, 60.0);
        world.set_cell(id, c);
        world.record_transaction("climate", &before, Vec::new(), Vec::new(), Vec::new());
        return Ok(format!("ok: climate ph {:.2} temp {:.1}C", c.ph, c.temp_c));
    }
    if cmd == "snap" {
        need(2)?;
        world.snap_enabled = match a[1] { "on" => true, "off" => false, other => return Err(format!("editor: snap expects on|off, got {}", other)) };
        return Ok(format!("ok: snap {}", if world.snap_enabled { "on (half-cell)" } else { "off" }));
    }
    if cmd == "settlecheck" {
        need(2)?;
        return Ok(format!("ok: {}", world.settle_preview(EntityId(u64a(1)?))?));
    }
    if cmd == "craft" {
        need(3)?;
        return Ok(world.craft(EntityId(u64a(1)?), a[2])?);
    }
    if cmd == "bond" {
        need(5)?;
        let r = world.cast_binding_to(EntityId(u64a(1)?), EntityId(u64a(2)?), EntityId(u64a(3)?), f(4)?)?;
        return Ok(format!("ok: bonded ({:.1})", r));
    }
    if cmd == "unbond" {
        need(2)?;
        world.release_binding(EntityId(u64a(1)?))?;
        return Ok("ok: bond released".into());
    }
    if cmd == "school" || cmd == "shrine" || cmd == "well" {
        need(3)?;
        let cid = cell(world, i32a(1)?, i32a(2)?)?;
        let ground = world.cell(cid).unwrap().ground_h;
        let id = world.spawn_parcel([i32a(1)? as f64, ground + 0.3, i32a(2)? as f64], Parcel::box_([0.8, 0.6, 0.8], 2.0, 0.9));
        match cmd {
            "school" => world.set_school(id, School { lessons: 0 }),
            "shrine" => world.set_shrine(id, Shrine { ceremonies: 0 }),
            _ => world.set_well(id, Well { level: 1.0 }),
        }
        return Ok(format!("ok: {} {}", cmd, id.0));
    }
    if cmd == "background" {
        need(2)?;
        let id = world.backgroundify_organism(EntityId(u64a(1)?))?;
        return Ok(format!("ok: background cohort {}", id.0));
    }
    if cmd == "zoom" {
        need(3)?;
        let id = world.zoom_in_cohort(EntityId(u64a(1)?), f(2)?)?;
        return Ok(format!("ok: zoomed organism {}", id.0));
    }
    if cmd == "plan" {
        need(2)?;
        let id = EntityId(u64a(1)?);
        let lines = world.plan_for(id);
        if lines.is_empty() { return Err("editor: plan: not an agent".into()); }
        return Ok(format!("ok: plan for {}: {}", id.0, lines.join("; ")));
    }
    if cmd == "promise" {
        need(5)?;
        world.make_promise(EntityId(u64a(1)?), EntityId(u64a(2)?), a[3], f(4)?, 500)?;
        return Ok("ok: promise made (due in 500 ticks)".into());
    }
    if cmd == "assets" {
        let report = world.asset_needs_report();
        if report.is_empty() { return Ok("ok: no missing authored assets".into()); }
        return Ok(format!("ok: {} missing authored asset(s):\n{}", report.len(), report.join("\n")));
    }
    if cmd == "importgltf" {
        need(3)?;
        let path = a[2..].join(" ").trim_matches('"').to_string();
        let text = std::fs::read_to_string(&path).map_err(|e| format!("editor: read failed: {}", e))?;
        let info = world.import_gltf(a[1], &path, &text)?;
        return Ok(format!("ok: imported {} (gltf {}, {} meshes, {} skins, bounds {:.2}x{:.2}x{:.2} m)",
            a[1], info.version, info.meshes, info.skins,
            info.bounds_max[0] - info.bounds_min[0], info.bounds_max[1] - info.bounds_min[1], info.bounds_max[2] - info.bounds_min[2]));
    }
    if cmd == "register_asset" {
        let type_id = kv.get("id").copied().ok_or("editor: register_asset needs id=")?;
        let path = kv.get("path").copied().unwrap_or("");
        let class = kv.get("class").copied().unwrap_or("mesh");
        if let Some(a) = world.assets.iter_mut().find(|x| x.type_id == type_id) {
            a.model_path = path.to_string();
            a.authored = true;
            a.model_class = class.to_string();
        } else {
            world.assets.push(AssetDef {
                type_id: type_id.to_string(), model_class: class.to_string(),
                model_path: path.to_string(), bounds: [1.0, 1.0, 1.0], proxy: [1.0, 1.0, 1.0],
                rig: "static".into(), damage_variants: vec!["intact".into()],
                lod: vec![0.0, 8.0, 25.0], authored: true, version: 1,
            });
        }
        return Ok(format!("ok: registered asset {} ({}) at {}", type_id, class, path));
    }
    if cmd == "list_assets" {
        let rows: Vec<String> = world.assets.iter()
            .filter(|a| a.authored)
            .map(|a| format!("{}:{}:{}", a.type_id, a.model_class, a.model_path))
            .collect();
        return Ok(format!("ok: assets [{}]", rows.join(" | ")));
    }
    if cmd == "character" {
        need(3)?;
        let ch = generate_character(u64a(1)?, f(2)?);
        return Ok(format!("ok: character seed {} height {:.2} m hair style {} shirt [{:.2},{:.2},{:.2}]",
            ch.seed, ch.height_m, ch.hair_style, ch.shirt[0], ch.shirt[1], ch.shirt[2]));
    }
    // --- Shell editor commands (key=value form; the Electron shell and the
    // Agent CLI emit these verbatim, optionally behind apply_editor_command).
    if cmd == "break_on" {
        let kind = kv.get("kind").copied().ok_or("editor: break_on needs kind=<event-kind>")?;
        world.break_kinds.insert(kind.to_string());
        return Ok(format!("ok: breakpoint on '{}' ({} active)", kind, world.break_kinds.len()));
    }
    if cmd == "break_clear" {
        return match kv.get("kind") {
            Some(kind) => {
                world.break_kinds.remove(*kind);
                Ok(format!("ok: breakpoint '{}' removed", kind))
            }
            None => {
                let n = world.break_kinds.len();
                world.break_kinds.clear();
                Ok(format!("ok: cleared {} breakpoint(s)", n))
            }
        }
    }
    if cmd == "list_breaks" {
        if world.break_kinds.is_empty() {
            return Ok("ok: no breakpoints".into());
        }
        let kinds: Vec<&str> = world.break_kinds.iter().map(|s| s.as_str()).collect();
        return Ok(format!("ok: breakpoints: {}", kinds.join(", ")));
    }
    if cmd == "consume" {
        // Drug/substance consumption: apply intoxication + side effects.
        need(3)?;
        let aid = EntityId(u64a(1)?);
        let substance = a[2];
        let mut agent = world.agent(aid).ok_or("editor: consume: agent not found")?;
        let dose = f(3).unwrap_or(1.0).clamp(0.0, 1.0);
        agent.intoxication = (agent.intoxication + dose * 0.5).min(1.0);
        // Apply side effects
        if world.rng.next_f64() < 0.3 * dose {
            let _ = world.events.push(world.clock.tick, vec![aid.0], "side_effect",
                format!("substance {} side effect: mild nausea", substance).as_str(), None);
        }
        let intox = agent.intoxication;
        world.set_agent(aid, agent);
        return Ok(format!("ok: {} consumed substance {}, intoxication {:.2}", aid.0, substance, intox));
    }
    if cmd == "log" {
        // `log <message…>` — causal-log line (script_log kind), for
        // visual-script Log nodes and script debugging.
        let msg: Vec<&str> = a.iter().skip(1).copied().collect();
        let text = if msg.is_empty() { "(empty log)".to_string() } else { msg.join(" ") };
        let tick = world.clock.tick;
        let _ = world.events.push(tick, Vec::new(), "script_log", &text, None);
        return Ok(format!("ok: logged '{}'", text));
    }
    if cmd == "list_muscles" {
        let ms = world.muscles();
        if ms.is_empty() {
            return Ok("ok: no muscles".into());
        }
        let parts: Vec<String> = ms.iter().map(|(id, m)| format!("{}: {}<->{} k={:.0} dmg={:.2}", id.0, m.a, m.b, m.stiffness, m.damage)).collect();
        return Ok(format!("ok: {} muscle(s): {}", parts.len(), parts.join("; ")));
    }
    if cmd == "attach_script" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let name = kv.get("name").copied().ok_or("editor: attach_script needs name=<script>")?;
        world.attach_script(id, name)?;
        return Ok(format!("ok: script {} attached to {}", name, id.0));
    }
    if cmd == "detach_script" {
        let id = kv_id("id")?;
        world.detach_script(id);
        return Ok(format!("ok: script detached from {}", id.0));
    }
    if cmd == "list_scripts" {
        let parts: Vec<String> = world.scripts.iter().map(|(n, l)| format!("{} ({} lines)", n, l.len())).collect();
        let attached: Vec<String> = world.script_attachments.iter().map(|(id, n)| format!("{}->{}", id, n)).collect();
        if parts.is_empty() {
            return Ok("ok: no scripts defined".into());
        }
        return Ok(format!("ok: scripts: {}; attached: {}", parts.join(", "), if attached.is_empty() { "none".to_string() } else { attached.join(", ")}));
    }
    if cmd == "list_script_vars" {
        let id = kv_id("id")?;
        let mine: Vec<String> = world.script_vars.iter()
            .filter(|((eid, _), _)| *eid == id.0)
            .map(|((_, n), v)| format!("{}={}", n, fmt_script_num(*v)))
            .collect();
        return Ok(format!("ok: vars for {}: {}", id.0, if mine.is_empty() { "(none)".to_string() } else { mine.join(", ") }));
    }
    if cmd == "set_script_var" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let var_name = kv.get("name").copied().unwrap_or("");
        if var_name.is_empty() {
            return Err("editor: set_script_var needs name=".into());
        }
        let v = kv_opt_num("value", 0.0)?;
        world.script_vars.insert((id.0, var_name.to_string()), v);
        return Ok(format!("ok: var {}={} on {}", var_name, fmt_script_num(v), id.0));
    }
    if cmd == "clear_script_vars" {
        if let Some(id) = kv.get("id") {
            let id: u64 = id.parse().map_err(|_| "editor: clear_script_vars id= must be numeric".to_string())?;
            let before = world.script_vars.len();
            world.script_vars.retain(|(eid, _), _| *eid != id);
            return Ok(format!("ok: cleared {} script var(s) on {}", before - world.script_vars.len(), id));
        }
        let n = world.script_vars.len();
        world.script_vars.clear();
        return Ok(format!("ok: cleared {} script var(s)", n));
    }
    if cmd == "species_list" {
        let mut defs: Vec<&SpeciesDef> = world.species.iter().collect();
        defs.sort_by_key(|d| d.id);
        let lines: Vec<String> = defs.iter().map(|d| {
            format!(
                "#{} {} diet={} cat={} assim={} maint={} life={} seedbio={} breedbio={} height={} crown={} branches={} roam={} parent={} sci={} tags=[{}] beh={} aura={} imm={} fruit={} detail={} wmin={} tmin={} tmax={} phmin={} phmax={} aggr={} app={}",
                d.id, d.name, d.diet, d.category,
                fmt_script_num(d.assim_rate), fmt_script_num(d.maint_rate), fmt_script_num(d.lifespan),
                fmt_script_num(d.seed_biomass), fmt_script_num(d.breed_biomass),
                fmt_script_num(d.mature_height_m), fmt_script_num(d.crown_radius_m), d.branch_count,
                fmt_script_num(d.roam_rate), d.parent, d.sci_name.replace(' ', "_"), d.tags.join(","),
                d.behavior_mode, fmt_script_num(d.aura_heat), fmt_script_num(d.immunity),
                fmt_script_num(d.fruit_rate), d.detail_level,
                fmt_script_num(d.habitat_water_min), fmt_script_num(d.temp_min_c), fmt_script_num(d.temp_max_c),
                fmt_script_num(d.ph_min), fmt_script_num(d.ph_max), fmt_script_num(d.aggression), fmt_script_num(d.appetite)
            )
        }).collect();
        return Ok(format!("ok: species: {}", lines.join(" | ")));
    }
    if cmd == "species_set" {
        let id_s = kv.get("id").ok_or("editor: species_set needs id=")?;
        let sp_id: u8 = id_s.parse().map_err(|_| "editor: species_set id= must be a species number".to_string())?;
        let field = kv.get("field").ok_or("editor: species_set needs field=")?.to_string();
        let value: f64 = kv.get("value").ok_or("editor: species_set needs value=")?.parse().map_err(|_| "editor: species_set value= must be numeric".to_string())?;
        let def = world.species.iter_mut().find(|d| d.id == sp_id)
            .ok_or_else(|| format!("editor: species_set unknown species id {}", sp_id))?;
        def.set_field(&field, value)?;
        world.species_mods.retain(|(i, f, _)| !(*i == sp_id && *f == field));
        world.species_mods.push((sp_id, field.clone(), value));
        return Ok(format!("ok: species {} {}={}", sp_id, field, fmt_script_num(value)));
    }
    if cmd == "spawn_organism" {
        let sp_s = kv.get("species").ok_or("editor: spawn_organism needs species=")?;
        let sp_norm = sp_s.trim().to_lowercase().replace([' ', '-'], "_");
        let sp_id: u8 = if let Ok(n) = sp_s.parse::<u8>() {
            n
        } else {
            world.species.iter().find(|d| {
                d.name.trim().to_lowercase().replace([' ', '-'], "_") == sp_norm
                    || d.sci_name.trim().to_lowercase().replace([' ', '-'], "_") == sp_norm
            }).map(|d| d.id)
                .or_else(|| world.species.iter().find(|d| d.name.to_lowercase().contains(&sp_norm) || sp_norm.contains(&d.name.to_lowercase())).map(|d| d.id))
                .ok_or_else(|| format!("editor: spawn_organism unknown species '{}'", sp_s))?
        };
        let def = world.species.iter().find(|d| d.id == sp_id).cloned()
            .ok_or_else(|| format!("editor: spawn_organism unknown species id {}", sp_id))?;
        let (cid, wx, wz) = if kv.contains_key("x") && kv.contains_key("z") {
            let x = kv_opt_num("x", 0.0)?;
            let z = kv_opt_num("z", 0.0)?;
            let (gx, gz) = world.pos_to_cell(x, z);
            (cell(world, gx, gz)?, x, z)
        } else {
            let gx = kv_opt_num("gx", 0.0)? as i32;
            let gz = kv_opt_num("gz", 0.0)? as i32;
            let (cx, cz) = world.cell_center(gx, gz);
            (cell(world, gx, gz)?, cx, cz)
        };
        // Spawn editor-placed organisms at clearly visible biomass/energy
        let is_flora = matches!(sp_id, SP_PLANT | SP_GRASS | SP_SHRUB | SP_TREE_OAK | SP_TREE_PINE | SP_FUNGI);
        let spawn_bio = (if def.seedling_biomass > 0.0 { def.seedling_biomass } else { def.offspring_biomass }).max(if is_flora { 2.5 } else { 1.5 });
        let spawn_en = (if def.seedling_energy > 0.0 { def.seedling_energy } else { def.offspring_energy }).max(if is_flora { 1.2 } else { 0.8 });
        let id = world.spawn_organism(cid, sp_id, spawn_bio, spawn_en)?;
        let wy = world.ground_height_at(wx, wz);
        world.set_position(id, [wx, wy, wz]);
        return Ok(format!("ok: spawned organism {} ({}) at cell {} from species {}", id.0, def.name, cid.0, sp_id));
    }
    if cmd == "organism_set" {
        let id = kv_id("id")?;
        if !world.organisms().iter().any(|(oid, _)| *oid == id) {
            return Err("editor: organism_set needs an organism id".into());
        }
        let field = kv.get("field").ok_or("editor: organism_set needs field=")?.to_string();
        const FIELDS: [&str; 11] = ["assim_rate", "maint_rate", "lifespan", "seed_cost", "pollution_coeff", "roam_rate", "size_mul", "detail", "behavior", "immunity", "bite_fraction"];
        if !FIELDS.contains(&field.as_str()) {
            return Err(format!("editor: organism_set unknown field '{}' (assim_rate|maint_rate|lifespan|seed_cost|pollution_coeff|roam_rate|size_mul|detail|behavior|immunity|bite_fraction)", field));
        }
        let value: f64 = kv.get("value").ok_or("editor: organism_set needs value=")?.parse().map_err(|_| "editor: organism_set value= must be numeric".to_string())?;
        world.organism_overrides.insert((id.0, field.clone()), value);
        return Ok(format!("ok: organism {} {}={}", id.0, field, fmt_script_num(value)));
    }
    if cmd == "organism_clear" {
        let id = kv_id("id")?;
        let before = world.organism_overrides.len();
        world.organism_overrides.retain(|(eid, _), _| *eid != id.0);
        return Ok(format!("ok: cleared {} organism override(s) on {}", before - world.organism_overrides.len(), id.0));
    }
    if cmd == "agent_set" {
        let id = kv_id("id")?;
        let field = kv.get("field").ok_or("editor: agent_set needs field=")?;
        let value: f64 = kv.get("value").ok_or("editor: agent_set needs value=")?.parse().map_err(|_| "editor: agent_set value= must be numeric".to_string())?;
        let mut a = world.agent(id).ok_or("editor: agent_set needs an agent id")?;
        match *field {
            "hunger" => a.hunger = value.clamp(0.0, 100.0),
            "health" => a.health = value.clamp(0.0, 100.0),
            "food" => a.food = value.max(0.0),
            "goods" => a.goods = value.max(0.0),
            "flux" => a.flux = value.clamp(0.0, a.flux_max),
            "attention" => a.attention = value.clamp(0.0, 1.0),
            other => return Err(format!("editor: agent_set unknown field '{}' (hunger|health|food|goods|flux|attention)", other)),
        }
        world.set_agent(id, a);
        return Ok(format!("ok: agent {} {}={}", id.0, field, fmt_script_num(value)));
    }
    if cmd == "agent_emotions" {
        let id = kv_id("id")?;
        let a = world.agent(id).ok_or("editor: agent_emotions needs an agent id")?;
        if a.emotions.is_empty() {
            return Ok(format!("ok: agent {} emotions: (none)", id.0));
        }
        let parts: Vec<String> = a.emotions.iter().map(|e| {
            let tgt = e.target.map_or("none".to_string(), |t| t.to_string());
            format!("{} v={:.2} i={:.2} hl={:.0}tgt={}", e.kind, e.valence, e.intensity, e.half_life, tgt)
        }).collect();
        return Ok(format!("ok: agent {} emotions: {}", id.0, parts.join(" | ")));
    }
    if cmd == "agent_bodily" {
        let id = kv_id("id")?;
        let a = world.agent(id).ok_or("editor: agent_bodily needs an agent id")?;
        let body = format!(
            "hunger={:.1} thirst={:.1} sleep={:.1} social={:.1} fear={:.1} willpower={:.1} injury={:.2} pain={:.2} blood={:.1} ill={:.1} health={:.1}",
            a.hunger, a.thirst, a.sleep_pressure, a.social_need, a.fear, a.willpower_budget,
            a.injury, 0.0, a.blood, a.ill, a.health
        );
        return Ok(format!("ok: agent {} bodily: {}", id.0, body));
    }
    if cmd == "agent_regulation" {
        let id = kv_id("id")?;
        let a = world.agent(id).ok_or("editor: agent_regulation needs an agent id")?;
        if a.explicit_rules.is_empty() {
            return Ok(format!("ok: agent {} regulation: (no rules) violations={}", id.0, a.regulation_violations));
        }
        return Ok(format!(
            "ok: agent {} regulation: rules=[{}] violations={}",
            id.0,
            a.explicit_rules.join(", "),
            a.regulation_violations
        ));
    }
    if cmd == "agent_trait" {
        let id = kv_id("id")?;
        if world.agent(id).is_none() {
            return Err("editor: agent_trait needs an agent id".into());
        }
        let name = kv.get("name").ok_or("editor: agent_trait needs name=")?.to_string();
        // Known sins + detail + virtue, plus free-formcustom traits
        // (kinks/quirks): any [a-z_][a-z0-9_]* name up to 24 chars.
        let valid_name = !name.is_empty() && name.len() <= 24
            && name.chars().enumerate().all(|(i, c)| c.is_ascii_lowercase() || c == '_' || (i > 0 && c.is_ascii_digit()));
        if !valid_name {
            return Err(format!("editor: agent_trait bad trait name '{}' (use [a-z_][a-z0-9_]*, e.g. gluttony, wrath, virtue, detail, or your own kink)", name));
        }
        let value: f64 = kv.get("value").ok_or("editor: agent_trait needs value=")?.parse().map_err(|_| "editor: agent_trait value= must be numeric".to_string())?;
        let v = if name == "detail" || name == "behavior" { value.round().clamp(0.0, 2.0) } else { value.clamp(0.0, 1.0) };
        world.agent_traits.insert((id.0, name.clone()), v);
        return Ok(format!("ok: agent {} {}={}", id.0, name, fmt_script_num(v)));
    }
    if cmd == "list_agent_traits" {
        let id = kv_id("id")?;
        if world.agent(id).is_none() {
            return Err("editor: list_agent_traits needs an agent id".into());
        }
        let names = ["gluttony", "wrath", "greed", "sloth", "pride", "envy", "lust", "virtue", "detail"];
        let mut parts: Vec<String> = names.iter().map(|n| {
            let v = world.agent_traits.get(&(id.0, n.to_string())).copied().unwrap_or(if *n == "detail" { 2.0 } else { 0.0 });
            format!("{}={}", n, fmt_script_num(v))
        }).collect();
        for ((eid, n), v) in &world.agent_traits {
            if *eid == id.0 && !names.contains(&n.as_str()) {
                parts.push(format!("{}={}", n, fmt_script_num(*v)));
            }
        }
        return Ok(format!("ok: traits {}: {}", id.0, parts.join(" ")));
    }
    if cmd == "species_new" {
        let name = kv.get("name").ok_or("editor: species_new needs name=")?.to_string();
        if name.is_empty() || name.len() > 40 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Err("editor: species_new name= must be [a-zA-Z0-9_] up to 40 chars".into());
        }
        if world.species.iter().any(|d| d.name == name) {
            return Err(format!("editor: species_new '{}' already exists", name));
        }
        let parent_s = kv.get("parent").copied().unwrap_or("0");
        let parent_id: u8 = if let Ok(n) = parent_s.parse::<u8>() {
            n
        } else {
            world.species.iter().find(|d| d.name == parent_s).map(|d| d.id)
                .ok_or_else(|| format!("editor: species_new unknown parent '{}'", parent_s))?
        };
        let parent_def = world.species.iter().find(|d| d.id == parent_id).cloned()
            .ok_or_else(|| format!("editor: species_new unknown parent id {}", parent_id))?;
        let new_id = world.species.iter().map(|d| d.id).max().unwrap_or(0).saturating_add(1);
        if new_id >= 250 { return Err("editor: species_new id space exhausted".into()); }
        let sci = kv.get("sci").map(|s| s.to_string()).unwrap_or_else(|| name.clone());
        let mut def = parent_def;
        def.id = new_id;
        def.name = name.clone();
        def.sci_name = sci.clone();
        def.parent = parent_id;
        world.species.push(def);
        world.custom_species.push((new_id, name.clone(), sci, parent_id));
        return Ok(format!("ok: species_new {} ({}) id={} parent={}", name, world.species.iter().find(|d| d.id == new_id).map(|d| d.sci_name.clone()).unwrap_or_default(), new_id, parent_id));
    }
    if cmd == "species_tags" {
        let id_s = kv.get("id").ok_or("editor: species_tags needs id=")?;
        let sp_id: u8 = id_s.parse().map_err(|_| "editor: species_tags id= must be numeric".to_string())?;
        let csv = kv.get("tags").copied().unwrap_or("");
        let tags: Vec<String> = csv.split(',').filter(|s| !s.is_empty()).map(|s| s.trim().to_string()).take(12).collect();
        let def = world.species.iter_mut().find(|d| d.id == sp_id)
            .ok_or_else(|| format!("editor: species_tags unknown species id {}", sp_id))?;
        def.tags = tags.clone();
        return Ok(format!("ok: species {} tags=[{}]", sp_id, tags.join(",")));
    }
    if cmd == "species_script" {
        let sp_s = kv.get("species").ok_or("editor: species_script needs species=")?;
        let sp_id: u8 = if let Ok(n) = sp_s.parse::<u8>() {
            n
        } else {
            world.species.iter().find(|d| d.name == *sp_s).map(|d| d.id)
                .ok_or_else(|| format!("editor: species_script unknown species '{}'", sp_s))?
        };
        if !world.species.iter().any(|d| d.id == sp_id) {
            return Err(format!("editor: species_script unknown species id {}", sp_id));
        }
        let name: &str = kv.get("name").ok_or("editor: species_script needs name=")?;
        if name == "none" {
            world.species_scripts.remove(&sp_id);
            return Ok(format!("ok: species {} script cleared", sp_id));
        }
        if !world.scripts.contains_key(name) {
            return Err(format!("editor: species_script unknown script '{}'", name));
        }
        world.species_scripts.insert(sp_id, name.to_string());
        return Ok(format!("ok: species {} script '{}' attached (all members without individual scripts)", sp_id, name));
    }
    if cmd == "set_velocity" {
        let id = kv_id("id")?;
        alive(world, id)?;
        if world.parcel(id).is_none() {
            return Err("editor: set_velocity needs a parcel id".into());
        }
        let cur = world.parcel_velocity(id).unwrap_or([0.0, 0.0, 0.0]);
        let vel = [kv_opt_num("vx", cur[0])?, kv_opt_num("vy", cur[1])?, kv_opt_num("vz", cur[2])?];
        world.set_parcel_velocity(id, vel);
        return Ok(format!("ok: velocity {} set to [{:.3},{:.3},{:.3}] (gravity on)", id.0, vel[0], vel[1], vel[2]));
    }
    if cmd == "muscle_link" {
        let a = kv_id("a")?;
        let b = kv_id("b")?;
        alive(world, a)?;
        alive(world, b)?;
        let stiffness = kv_opt_num("stiffness", 0.5)?;
        let damage = kv_opt_num("damage", 0.0)?;
        let mid = world.spawn_muscle(a, b, stiffness, damage)?;
        return Ok(format!("ok: muscle {} linked {} -> {} stiffness={:.3}", mid.0, a.0, b.0, stiffness));
    }
    if cmd == "set_muscle" {
        let id = kv_id("id")?;
        let mut m = world.muscle(id).ok_or("editor: no muscle with that id")?;
        if kv.contains_key("stiffness") {
            m.stiffness = kv_opt_num("stiffness", m.stiffness)?;
        }
        if kv.contains_key("damage") {
            m.damage = kv_opt_num("damage", m.damage)?;
        }
        world.set_muscle(id, m);
        return Ok(format!("ok: muscle {} stiffness={:.3} damage={:.3}", id.0, m.stiffness, m.damage));
    }
    if cmd == "transform" || cmd == "move_entity" {
        let id = kv_id("id")?;
        alive(world, id)?;
        if cmd == "move_entity" {
            if !kv.contains_key("x") && !kv.contains_key("y") && !kv.contains_key("z") {
                return Err("editor: move_entity needs x=/y=/z=".into());
            }
            let cur = world.position(id).unwrap_or([0.0, 0.0, 0.0]);
            let x = kv_opt_num("x", cur[0])?;
            let y = kv_opt_num("y", cur[1])?;
            let z = kv_opt_num("z", cur[2])?;
            editor_apply_position(world, id, [x, y, z])?;
            return Ok(format!("ok: moved {}", id.0));
        }
        let mut touched = false;
        if kv.contains_key("pos") {
            let pos = kv_vec3("pos")?;
            // overlap=1 (editor assemblies): set parcel position directly,
            // bypassing move_parcel's overlap refusal; still transactional.
            if kv.get("overlap").copied() == Some("1") {
                if let Some(_p) = world.parcel(id) {
                    let before = world.position(id).unwrap_or(pos);
                    world.set_position(id, pos);
                    world.record_transaction("move", &[], Vec::new(), vec![(id, before, pos)], Vec::new());
                } else {
                    editor_apply_position(world, id, pos)?;
                }
            } else {
                editor_apply_position(world, id, pos)?;
            }
            touched = true;
        }
        if kv.contains_key("rot") {
            let rot = kv_vec3("rot")?;
            world.set_rotation(id, euler_deg_to_quat(rot));
            world.rotation_overrides.insert(id.0, rot);
            touched = true;
        }
        if kv.contains_key("scale") {
            let sc = kv_vec3("scale")?;
            if sc.iter().any(|v| *v <= 0.01 || *v > 1.0e5) {
                return Err("editor: scale components must be in (0.01, 100000]".into());
            }
            if world.cell(id).is_some() {
                return Err("editor: terrain cells cannot be scaled".into());
            }
            if let Some(mut p) = world.parcel(id) {
                p.size = sc;
                world.set_parcel(id, p);
            }
            world.scale_overrides.insert(id.0, sc);
            touched = true;
        }
        if !touched {
            return Err("editor: transform needs pos= and/or rot= and/or scale=".into());
        }
        return Ok(format!("ok: transformed {}", id.0));
    }
    if cmd == "spawn_entity" {
        let kind = kv.get("kind").copied().unwrap_or("prop");
        let x = kv_opt_num("x", 0.0)?;
        let z = kv_opt_num("z", 0.0)?;
        let (gx, gz) = world.pos_to_cell(x, z);
        let cid = cell(world, gx, gz)?;
        let ground = world.ground_height_at(x, z);
        let force_overlap = kv.get("overlap").copied() == Some("1");
        let size: Option<[f64; 3]> = if kv.contains_key("size") {
            let s = kv_vec3("size")?;
            if s.iter().any(|v| *v <= 0.01 || *v > 1.0e5) {
                return Err("editor: size components must be in (0.01, 100000]".into());
            }
            Some(s)
        } else {
            None
        };
        let place_editor_parcel = |world: &mut World, pos: [f64; 3], parcel: Parcel| -> Result<EntityId, String> {
            if force_overlap {
                let id = world.spawn_parcel_pose(pos, QUAT_IDENTITY, parcel.clone());
                world.record_transaction("place", &[], vec![(id, pos, QUAT_IDENTITY, parcel)], Vec::new(), Vec::new());
                Ok(id)
            } else {
                world.place_parcel(pos, QUAT_IDENTITY, parcel)
            }
        };
        let (id, model_path): (EntityId, &str) = match kind {
            "agent" | "villager" | "character" => {
                let aid = world.spawn_agent(cid, 0.5, 1.0)?;
                world.set_position(aid, [x, ground, z]);
                (aid, "")
            }
            "plant" | "tree" | "organism" => {
                let oid = world.spawn_organism(cid, SP_PLANT, 10.0, 10.0)?;
                world.set_position(oid, [x, ground, z]);
                (oid, "")
            }
            "fungi" | "moss" => {
                let oid = world.spawn_organism(cid, SP_FUNGI, 5.0, 5.0)?;
                world.set_position(oid, [x, ground, z]);
                (oid, "")
            }
            "sphere" | "ball" => {
                let mut parcel = Parcel::sphere(0.5, 200.0, 0.8);
                if let Some(s) = size { parcel.size = s; }
                let y = kv_opt_num("y", ground + parcel.radius)?;
                (place_editor_parcel(world, [x, y, z], parcel)?, "")
            }
            "rock" => {
                let mut parcel = Parcel::sphere(0.8, 200.0, 0.8);
                if let Some(s) = size { parcel.size = s; }
                let y = kv_opt_num("y", ground + parcel.size[1] * 0.5)?;
                (place_editor_parcel(world, [x, y, z], parcel)?, "rock.glb")
            }
            "oak" | "pine" => {
                let sp = if kind == "pine" { SP_TREE_PINE } else { SP_TREE_OAK };
                let oid = world.spawn_organism(cid, sp, 3.0, 1.5)?;
                world.set_position(oid, [x, ground, z]);
                (oid, "")
            }
            "cow" | "horse" | "dog" | "sheep" | "deer" => {
                let oid = world.spawn_organism(cid, SP_GRAZER, 2.0, 1.0)?;
                world.set_position(oid, [x, ground, z]);
                (oid, "")
            }
            _ => {
                let (default_sz, mass, fuel, mp) = match kind {
                    "house" => ([8.5, 7.5, 8.0], 26000.0, 12.0, "house_1.glb"),
                    "hut" => ([6.0, 5.0, 5.5], 12000.0, 12.0, "hut.glb"),
                    "cottage" => ([7.5, 6.4, 7.0], 20000.0, 12.0, "cottage.glb"),
                    "school" => ([10.0, 12.0, 10.0], 48000.0, 12.0, "school.glb"),
                    "clinic" => ([10.0, 7.6, 9.0], 35000.0, 10.0, "clinic.glb"),
                    "hall" => ([14.0, 9.5, 11.0], 60000.0, 14.0, "hall.glb"),
                    "market" => ([12.0, 6.8, 10.0], 28000.0, 12.0, "market.glb"),
                    "market_stall" | "stall" => ([4.0, 3.4, 3.0], 600.0, 4.0, "market_stall_1.glb"),
                    "barn" => ([11.0, 6.8, 8.0], 30000.0, 15.0, "barn.glb"),
                    "smithy" => ([10.0, 7.5, 9.0], 32000.0, 18.0, "smithy.glb"),
                    "mill" => ([9.0, 12.5, 9.0], 40000.0, 14.0, "mill.glb"),
                    "lumbermill" => ([10.0, 7.5, 9.0], 32000.0, 18.0, "lumbermill.glb"),
                    "inn" => ([12.0, 9.2, 10.0], 42000.0, 16.0, "inn.glb"),
                    "shrine" => ([8.0, 6.2, 8.0], 24000.0, 4.0, "shrine.glb"),
                    "dock" => ([12.0, 5.0, 6.0], 14000.0, 10.0, "dock.glb"),
                    "well" => ([3.0, 3.2, 3.0], 8000.0, 0.0, "well.glb"),
                    "watchtower" => ([8.0, 10.0, 8.0], 50000.0, 6.0, "watchtower.glb"),
                    "farm_plot" | "farm" => ([18.0, 3.5, 18.0], 6000.0, 6.0, "farm_plot.glb"),
                    "cart" => ([3.5, 1.9, 2.0], 420.0, 3.0, "cart.glb"),
                    "fence" => ([6.0, 1.4, 0.6], 1200.0, 2.0, "fence.glb"),
                    "barrel" => ([0.9, 1.0, 0.9], 48.0, 2.0, "barrel.glb"),
                    "crate" => ([0.9, 0.9, 0.9], 35.0, 2.0, "crate.glb"),
                    "hay" => ([1.5, 1.3, 1.4], 85.0, 5.0, "hay.glb"),
                    "bench" => ([2.0, 0.9, 0.7], 55.0, 2.0, "bench.glb"),
                    "bonfire" | "campfire" | "hearth" => ([2.5, 1.4, 2.5], 1500.0, 8.0, "bonfire.glb"),
                    "wood_log" => ([2.6, 0.85, 0.8], 260.0, 4.0, "wood_log.glb"),
                    _ => ([1.0, 1.0, 1.0], 20.0, 0.0, ""),
                };
                let mut parcel = Parcel::box_(default_sz, mass, 0.85);
                parcel.fuel = fuel;
                if let Some(s) = size { parcel.size = s; }
                let y = kv_opt_num("y", ground + parcel.size[1] * 0.5)?;
                (place_editor_parcel(world, [x, y, z], parcel)?, mp)
            }
        };
        if !model_path.is_empty() && world.parcel(id).is_some() {
            world.set_parcel_model(id, model_path);
        }
        // dynamic=1 opts the spawned parcel into gravity integration.
        if kv.get("dynamic").copied() == Some("1") && world.parcel(id).is_some() {
            world.set_parcel_velocity(id, [0.0, 0.0, 0.0]);
        }
        if let Some(name) = kv.get("name") {
            world.name_overrides.insert(id.0, name.to_string());
        }
        return Ok(format!("ok: spawned {} {}", kind, id.0));
    }
    if cmd == "duplicate_entity" {
        let src = kv_id("src").or_else(|_| kv_id("id"))?;
        alive(world, src)?;
        let nid = if let Some(parcel) = world.parcel(src) {
            let mut pos = world.position(src).ok_or("editor: parcel has no position")?;
            pos[0] += 1.25;
            pos[2] += 0.75;
            world.place_parcel(pos, world.rotation(src).unwrap_or(QUAT_IDENTITY), parcel)?
        } else if let Some(agent) = world.agent(src) {
            world.spawn_agent(EntityId(agent.home_cell), agent.hunger, agent.health)?
        } else if let Some(org) = world.organism(src) {
            world.spawn_organism(EntityId(org.cell), org.species, org.biomass, org.energy)?
        } else {
            return Err("editor: duplicate_entity supports parcels, agents, organisms".into());
        };
        if let Some(name) = kv.get("name") {
            world.name_overrides.insert(nid.0, name.to_string());
        }
        return Ok(format!("ok: duplicated {} as {}", src.0, nid.0));
    }
    if cmd == "delete_entity" {
        let list = kv.get("id").ok_or("editor: delete_entity needs id=<id>[,<id>...]")?;
        let mut deleted = 0u64;
        let mut skipped = 0u64;
        for tok in list.split(',') {
            let tok = tok.trim();
            if tok.is_empty() { continue; }
            let id = eid(tok)?;
            if !world.is_alive(id) || world.cell(id).is_some() {
                skipped += 1;
                continue;
            }
            // Children keep the deleted node's parent (or become root).
            let old_parent = world.parents.remove(&id.0);
            let children: Vec<u64> = world.parents.iter().filter(|(_, p)| **p == id.0).map(|(c, _)| *c).collect();
            for c in children {
                match old_parent {
                    Some(gp) => { world.parents.insert(c, gp); }
                    None => { world.parents.remove(&c); }
                }
            }
            world.scale_overrides.remove(&id.0);
            world.rotation_overrides.remove(&id.0);
            world.name_overrides.remove(&id.0);
            world.hidden_entities.remove(&id.0);
            world.editor_components.remove(&id.0);
            let ok = if world.parcel(id).is_some() { world.delete_parcel(id).is_ok() } else { world.despawn(id) };
            if ok { deleted += 1; } else { skipped += 1; }
        }
        return Ok(format!("ok: deleted {} entities ({} skipped: terrain/missing)", deleted, skipped));
    }
    if cmd == "reparent_entity" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let parent_tok = kv.get("parent").copied().unwrap_or("root");
        if parent_tok == "root_main" || parent_tok == "root" || parent_tok == "0" || parent_tok.is_empty() {
            world.parents.remove(&id.0);
            return Ok(format!("ok: {} moved to root", id.0));
        }
        let parent = eid(parent_tok)?;
        alive(world, parent)?;
        if parent == id {
            return Err("editor: cannot parent an entity to itself".into());
        }
        let mut cursor = parent.0;
        let mut guard = 0usize;
        while let Some(p) = world.parents.get(&cursor) {
            if *p == id.0 {
                return Err("editor: reparent would create a cycle".into());
            }
            cursor = *p;
            guard += 1;
            if guard > world.parents.len() + 1 {
                return Err("editor: existing parent chain is cyclic".into());
            }
        }
        world.parents.insert(id.0, parent.0);
        return Ok(format!("ok: {} parented under {}", id.0, parent.0));
    }
    if cmd == "update_entity" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let mut changed = false;
        if let Some(name) = kv.get("name") {
            world.name_overrides.insert(id.0, name.to_string());
            changed = true;
        }
        if !changed {
            return Err("editor: update_entity supports name= only (other inspector fields are renderer presentation)".into());
        }
        return Ok(format!("ok: updated {}", id.0));
    }
    if cmd == "set_visibility" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let v = kv.get("visible").copied().unwrap_or("true");
        match v {
            "true" | "1" | "yes" => { world.hidden_entities.remove(&id.0); }
            "false" | "0" | "no" => { world.hidden_entities.insert(id.0); }
            other => return Err(format!("editor: bad visible '{}'", other)),
        }
        return Ok(format!("ok: visibility {} -> {}", id.0, v));
    }
    if cmd == "add_component" || cmd == "remove_component" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let tag = kv.get("component").ok_or("editor: missing component=<name>")?;
        if cmd == "add_component" {
            world.editor_components.entry(id.0).or_default().insert(tag.to_string());
            return Ok(format!("ok: component {} added to {}", tag, id.0));
        }
        if let Some(tags) = world.editor_components.get_mut(&id.0) {
            tags.remove(*tag);
            if tags.is_empty() { world.editor_components.remove(&id.0); }
        }
        return Ok(format!("ok: component {} removed from {}", tag, id.0));
    }
    if cmd == "clear_colonization" {
        let id = kv_id("id")?;
        alive(world, id)?;
        if let Some(mut p) = world.parcel(id) {
            p.moss = 0.0;
            p.fungi = 0.0;
            p.lichen = 0.0;
            p.algae = 0.0;
            p.root_intrusion = 0.0;
            world.set_parcel(id, p);
            return Ok(format!("ok: colonization cleared on {}", id.0));
        }
        return Err("editor: clear_colonization applies to parcels".into());
    }
    if cmd == "set_exposure" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let mut parcel = world.parcel(id).ok_or("editor: set_exposure applies to parcels")?;
        let years = kv_opt_num("years", 1.0)?;
        let sun_uv = kv_opt_num("sunUv", 0.65)?;
        let hydration = kv_opt_num("hydration", 0.44)?;
        let salt = kv_opt_num("saltMolKg", 0.0)?;
        let pos = world.position(id).ok_or("editor: parcel has no position")?;
        let cell_here = world.cell_at(pos[0].round() as i32, pos[2].round() as i32).map(|(cid, _)| cid);
        if let Some(mat) = kv.get("material") {
            let mid: u64 = if let Ok(n) = mat.parse::<u64>() {
                n
            } else if let Some(m) = world.materials.iter().find(|m| m.name.eq_ignore_ascii_case(mat)) {
                m.id as u64
            } else {
                return Err(format!("editor: unknown material '{}' ({} registered; see materials command)", mat, world.materials.len()));
            };
            if let Some(cid) = cell_here {
                if let Some(mut c) = world.cell(cid) {
                    c.material = mid as u8;
                    world.set_cell(cid, c);
                }
            }
        }
        // Exposure doses (documented mapping onto core aging fields):
        // sun_dose += years*sunUv, wet_cycles += years*hydration,
        // oxygen_dose += years*0.5, pollutant_dose += years*saltMolKg.
        let add_sun = years * sun_uv;
        let add_wet = years * hydration;
        parcel.sun_dose = (parcel.sun_dose + add_sun).min(1000.0);
        parcel.wet_cycles = (parcel.wet_cycles + add_wet).min(1000.0);
        parcel.oxygen_dose = (parcel.oxygen_dose + years * 0.5).min(1000.0);
        parcel.pollutant_dose = (parcel.pollutant_dose + years * salt).min(1000.0);
        world.set_parcel(id, parcel);
        if let Some(cid) = cell_here {
            if let Some(mut c) = world.cell(cid) {
                c.sun_dose = (c.sun_dose + add_sun).min(1000.0);
                c.wet_cycles = (c.wet_cycles + add_wet).min(1000.0);
                c.oxygen_dose = (c.oxygen_dose + years * 0.5).min(1000.0);
                c.pollutant_dose = (c.pollutant_dose + years * salt).min(1000.0);
                world.set_cell(cid, c);
            }
        }
        // One aging pass now so growth/condition reflect the exposure
        // (fixed parcels; the tick aging pass keeps it current after).
        let mut resolver = Resolver::new();
        resolver.apply_aging_from_exposure(world, 86_400.0 * years.max(1.0));
        return Ok(format!("ok: exposure set on {} ({:.1} years)", id.0, years));
    }
    if cmd == "expand_terrain" {
        let dir = kv.get("dir").copied().unwrap_or("east");
        let n: i32 = kv.get("cells").and_then(|s| s.parse::<i32>().ok()).unwrap_or(1).clamp(1, 512);
        let cells_now: Vec<(i32, i32, f64, u8)> = world.cells().iter().map(|(_, c)| (c.gx, c.gz, c.ground_h, c.material)).collect();
        if cells_now.is_empty() {
            for gz in 0..10 {
                for gx in 0..10 {
                    world.spawn_cell(gx, gz, 0.5, MAT_DIRT);
                }
            }
            return Ok("ok: created starter 10x10 terrain (100 cells added)".into());
        }
        let min_gx = cells_now.iter().map(|c| c.0).min().unwrap();
        let max_gx = cells_now.iter().map(|c| c.0).max().unwrap();
        let min_gz = cells_now.iter().map(|c| c.1).min().unwrap();
        let max_gz = cells_now.iter().map(|c| c.1).max().unwrap();
        let by_pos: std::collections::BTreeMap<(i32, i32), (f64, u8)> = cells_now.iter().map(|c| ((c.0, c.1), (c.2, c.3))).collect();
        let mut added = 0u64;
        {
            let add_row = |gx: i32, gz: i32, src: (i32, i32), world: &mut World, added: &mut u64| {
                if by_pos.contains_key(&(gx, gz)) || world.cell_at(gx, gz).is_some() {
                    return;
                }
                let (ground, mat) = by_pos.get(&src).copied().unwrap_or((0.0, 1));
                world.spawn_cell(gx, gz, ground, mat);
                *added += 1;
            };
            match dir {
                "east" => for gx in (max_gx + 1)..=(max_gx + n) { for gz in min_gz..=max_gz { add_row(gx, gz, (max_gx, gz), world, &mut added); } },
                "west" => for gx in (min_gx - n)..=(min_gx - 1) { for gz in min_gz..=max_gz { add_row(gx, gz, (min_gx, gz), world, &mut added); } },
                "south" => for gz in (max_gz + 1)..=(max_gz + n) { for gx in min_gx..=max_gx { add_row(gx, gz, (gx, max_gz), world, &mut added); } },
                "north" => for gz in (min_gz - n)..=(min_gz - 1) { for gx in min_gx..=max_gx { add_row(gx, gz, (gx, min_gz), world, &mut added); } },
                "all" => {
                    for gx in (max_gx + 1)..=(max_gx + n) { for gz in min_gz..=max_gz { add_row(gx, gz, (max_gx, gz), world, &mut added); } }
                    for gx in (min_gx - n)..=(min_gx - 1) { for gz in min_gz..=max_gz { add_row(gx, gz, (min_gx, gz), world, &mut added); } }
                    for gz in (max_gz + 1)..=(max_gz + n) { for gx in (min_gx - n)..=(max_gx + n) { add_row(gx, gz, (gx.clamp(min_gx, max_gx), max_gz), world, &mut added); } }
                    for gz in (min_gz - n)..=(min_gz - 1) { for gx in (min_gx - n)..=(max_gx + n) { add_row(gx, gz, (gx.clamp(min_gx, max_gx), min_gz), world, &mut added); } }
                }
                other => return Err(format!("editor: expand_terrain dir must be east|west|north|south|all, got '{}'", other)),
            }
        }
        return Ok(format!("ok: terrain expanded {} +{} ({} cells added)", dir, n, added));
    }
    if cmd == "resize_terrain" {
        let width_m = kv_opt_num("width_m", 0.0)?.clamp(20.0, 25000.0);
        let depth_m = kv_opt_num("depth_m", 0.0)?.clamp(20.0, 25000.0);
        let old_cells = world.cells();
        if old_cells.is_empty() {
            return Err("editor: resize_terrain needs an existing terrain".into());
        }
        let old_cs = world.cell_size_m.max(0.5);
        let max_span = width_m.max(depth_m);
        let req_cell_m = kv.get("cell_m").and_then(|s| s.parse::<f64>().ok());
        let approx_cell = req_cell_m
            .unwrap_or_else(|| {
                if max_span <= 120.0 { 1.0 }
                else if max_span <= 600.0 { 5.0 }
                else if max_span <= 1500.0 { 12.0 }
                else if max_span <= 4000.0 { 32.0 }
                else { (max_span / 110.0).ceil() }
            })
            .clamp(1.0, 250.0);
        let nx = (width_m / approx_cell).round().clamp(8.0, 140.0) as i32;
        let nz = (depth_m / approx_cell).round().clamp(8.0, 140.0) as i32;
        let new_cs = width_m / (nx as f64);

        // Snapshot existing terrain keyed by (gx, gz)
        let mut old_by_pos: std::collections::BTreeMap<(i32, i32), TerrainCell> = std::collections::BTreeMap::new();
        let (mut min_gx, mut max_gx, mut min_gz, mut max_gz) = (i32::MAX, i32::MIN, i32::MAX, i32::MIN);
        for (id, c) in &old_cells {
            old_by_pos.insert((c.gx, c.gz), *c);
            min_gx = min_gx.min(c.gx); max_gx = max_gx.max(c.gx);
            min_gz = min_gz.min(c.gz); max_gz = max_gz.max(c.gz);
            world.despawn(*id);
        }
        world.cell_pos.clear();
        world.active_water.clear();
        world.active_pollution.clear();
        world.cell_size_m = new_cs;

        // Resample old terrain by exact SI meter coordinates
        for gz in 0..nz {
            let wz = (gz as f64 + 0.5) * new_cs;
            let ogz = (wz / old_cs).floor() as i32;
            for gx in 0..nx {
                let wx = (gx as f64 + 0.5) * new_cs;
                let ogx = (wx / old_cs).floor() as i32;
                let (h, mat, water) = if let Some(src) = old_by_pos.get(&(ogx, ogz)) {
                    (src.ground_h, src.material, src.water)
                } else {
                    let cgx = ogx.clamp(min_gx, max_gx);
                    let cgz = ogz.clamp(min_gz, max_gz);
                    let edge_h = old_by_pos.get(&(cgx, cgz)).map(|s| s.ground_h).unwrap_or(4.0);
                    (edge_h.max(2.4), MAT_GRASS, 0.0)
                };
                let cid = world.spawn_cell(gx, gz, h, mat);
                if water > 0.0 {
                    if let Some(mut nc) = world.cell(cid) {
                        nc.water = water;
                        world.set_cell(cid, nc);
                        world.active_water.insert(cid.0);
                    }
                }
            }
        }

        // Clamp/relink existing agents & organisms into valid new bounds
        let max_x = (nx as f64 * new_cs) - 0.5;
        let max_z = (nz as f64 * new_cs) - 0.5;
        for (aid, mut a) in world.agents() {
            if let Some(pos) = world.position(aid) {
                let cx = pos[0].clamp(0.5, max_x);
                let cz = pos[2].clamp(0.5, max_z);
                let (ngx, ngz) = world.pos_to_cell(cx, cz);
                if let Some((cid, _)) = world.cell_at(ngx, ngz) {
                    a.home_cell = cid.0;
                    world.set_agent(aid, a);
                    world.set_position(aid, [cx, world.ground_height_at(cx, cz), cz]);
                }
            }
        }
        for (oid, mut o) in world.organisms() {
            if let Some(pos) = world.position(oid) {
                let cx = pos[0].clamp(0.5, max_x);
                let cz = pos[2].clamp(0.5, max_z);
                let (ngx, ngz) = world.pos_to_cell(cx, cz);
                if let Some((cid, _)) = world.cell_at(ngx, ngz) {
                    o.cell = cid.0;
                    world.set_organism(oid, o);
                    world.set_position(oid, [cx, world.ground_height_at(cx, cz), cz]);
                }
            }
        }
        return Ok(format!(
            "ok: resized terrain to {:.0}x{:.0} m ({}x{} cells @ {:.2} m/cell)",
            nx as f64 * new_cs, nz as f64 * new_cs, nx, nz, new_cs
        ));
    }
    if cmd == "set_mass" {
        let id = kv_id("id")?;
        alive(world, id)?;
        let mass = kv.get("massKg").or_else(|| kv.get("mass"))
            .ok_or("editor: set_mass needs massKg=<kg>")?
            .parse::<f64>().map_err(|_| "editor: massKg must be a number")?;
        if !(mass > 0.0 && mass.is_finite()) {
            return Err("editor: massKg must be > 0".into());
        }
        if let Some(mut p) = world.parcel(id) {
            p.mass = mass;
            world.set_parcel(id, p);
            return Ok(format!("ok: mass {} = {:.3} kg", id.0, mass));
        }
        return Err("editor: set_mass applies to parcels (agent/organism mass is sim-derived)".into());
    }
    if cmd == "step_sim" {
        let n = kv.get("ticks").and_then(|s| s.parse::<u64>().ok()).unwrap_or(1).min(100_000);
        for _ in 0..n {
            world.clock.advance(1);
            world.tick_all(1.0);
        }
        return Ok(format!("ok: stepped {} ticks (tick={})", n, world.clock.tick));
    }
    if cmd == "batch_macro" {
        let kind = kv.get("kind").copied().unwrap_or("");
        let parcels = world.parcels();
        let mut affected = 0u64;
        match kind {
            "moss_timber" => {
                for (id, _, mut p) in parcels {
                    if p.moss < 0.26 { p.moss = 0.26; }
                    if p.fungi < 0.10 { p.fungi = 0.10; }
                    world.set_parcel(id, p);
                    affected += 1;
                }
            }
            "salt_expose_all" => {
                for (id, _, mut p) in parcels {
                    p.sun_dose = (p.sun_dose + 2.0 * 0.65).min(1000.0);
                    p.wet_cycles = (p.wet_cycles + 2.0 * 0.44).min(1000.0);
                    p.pollutant_dose = (p.pollutant_dose + 2.0 * 0.68).min(1000.0);
                    world.set_parcel(id, p);
                    affected += 1;
                }
                let mut resolver = Resolver::new();
                resolver.apply_aging_from_exposure(world, 86_400.0 * 2.0);
            }
            "ground_all_props" => {
                for (id, pos, p) in parcels {
                    let (gx, gz) = (pos[0].round() as i32, pos[2].round() as i32);
                    if let Some((_, c)) = world.cell_at(gx, gz) {
                        let ground = c.ground_h;
                        if world.move_parcel(id, [pos[0], ground + p.half_height() + 0.02, pos[2]]).is_ok() {
                            affected += 1;
                        }
                    }
                }
            }
            other => return Err(format!("editor: unknown batch_macro kind '{}' (moss_timber|salt_expose_all|ground_all_props)", other)),
        }
        return Ok(format!("ok: batch_macro {} affected {} parcels", kind, affected));
    }
    if cmd == "replace_placeholder" {
        let asset_id = kv.get("assetId").ok_or("editor: replace_placeholder needs assetId=<type_id>")?;
        let source = kv.get("source").ok_or("editor: replace_placeholder needs source=<path>")?;
        let idx = world.assets.iter().position(|x| x.type_id == *asset_id)
            .ok_or_else(|| format!("editor: no registered asset '{}' ({} registered)", asset_id, world.assets.len()))?;
        let asset = &mut world.assets[idx];
        asset.model_path = source.to_string();
        asset.authored = true;
        asset.version += 1;
        let v = asset.version;
        return Ok(format!("ok: placeholder {} replaced with {} (v{})", asset_id, source, v));
    }
    if cmd == "materials" {
        let lines: Vec<String> = world.materials.iter().map(|m| format!("{}:{}", m.id, m.name)).collect();
        return Ok(format!("ok: {} materials\n{}", lines.len(), lines.join("\n")));
    }
    // Medical commands
    if cmd == "conditions" {
        // conditions [agent_id] - list all conditions on an agent
        let aid = if let Some(id_str) = kv.get("id") {
            Some(EntityId(id_str.parse().map_err(|_| "conditions: id= must be numeric")?))
        } else if let Some((first_id, _)) = world.agents().first() {
            Some(*first_id)
        } else {
            None
        };
        let Some(aid) = aid else { return Err("conditions: no agent specified and no agents in world".into()); };
        let conds = world.conditions(aid);
        if conds.is_empty() {
            return Ok("ok: no conditions".into());
        }
        let lines: Vec<String> = conds.iter().map(|c| format!(
            "{} (disorder={}) severity={:.2} dur={} mods={:?}", c.name, c.disorder_id, c.severity, c.duration_ticks, c.stat_modifiers
        )).collect();
        return Ok(format!("ok: conditions on {}: {}", aid.0, lines.join(" | ")));
    }
    if cmd == "list_conditions" {
        // list_conditions - list all condition types from loaded disorders
        let Some(data) = &world.disorders_data else { return Err("list_conditions: no disorders data loaded".into()); };
        let mut seen = std::collections::BTreeSet::new();
        for d in &data.disorders {
            for dc in &d.conditions {
                seen.insert(format!("{} ({}) - {}", dc.id, d.id, dc.name));
            }
        }
        return Ok(format!("ok: known conditions: {}", seen.into_iter().collect::<Vec<_>>().join(" | ")));
    }
    if cmd == "list_disorders" {
        // list_disorders - list all disorders
        let Some(data) = &world.disorders_data else { return Err("list_disorders: no disorders data loaded".into()); };
        let lines: Vec<String> = data.disorders.iter().map(|d| format!(
            "{} ({}) base_sev={:.2} inc={} inf={} trans={} conds={} treats={} compl={}",
            d.id, d.name, d.base_severity, d.incubation_ticks, d.infectious_ticks, d.transmission,
            d.conditions.len(), d.treatments.len(), d.complications.len()
        )).collect();
        return Ok(format!("ok: disorders: {}", lines.join(" | ")));
    }
    if cmd == "list_treatments" {
        // list_treatments - list all treatment items
        let Some(data) = &world.disorders_data else { return Err("list_treatments: no disorders data loaded".into()); };
        let lines: Vec<String> = data.treatment_items.iter().map(|t| format!(
            "{} ({}) type={} eff={:.2}", t.id, t.name, t.type_, t.base_effectiveness
        )).collect();
        return Ok(format!("ok: treatments: {}", lines.join(" | ")));
    }
    if cmd == "apply_treatment" {
        // apply_treatment id=<agent_id> item=<item_id>
        let aid = kv_id("id")?;
        alive(world, aid)?;
        let item_id = kv.get("item").ok_or("apply_treatment: missing item=<item_id>")?;
        if world.apply_treatment(aid, item_id, world.clock.tick) {
            return Ok(format!("ok: applied {} to agent {}", item_id, aid.0));
        } else {
            return Ok(format!("ok: treatment {} had no effect on agent {} (no matching conditions)", item_id, aid.0));
        }
    }
    if cmd == "contract_disorder" {
        // contract_disorder id=<agent_id> disorder=<disorder_id> [severity=<0..1>]
        let aid = kv_id("id")?;
        alive(world, aid)?;
        let disorder_id = kv.get("disorder").ok_or("contract_disorder: missing disorder=<disorder_id>")?;
        let severity = kv_opt_num("severity", 1.0)?;
        if world.try_contract_disorder(aid, disorder_id, severity, world.clock.tick) {
            return Ok(format!("ok: agent {} contracted {}", aid.0, disorder_id));
        } else {
            return Ok(format!("ok: agent {} did not contract {} (already has it or failed chance)", aid.0, disorder_id));
        }
    }
    if cmd == "tick_conditions" {
        // tick_conditions [id=<agent_id>] - manually tick conditions for testing
        let aid = if let Some(id_str) = kv.get("id") {
            Some(EntityId(id_str.parse().map_err(|_| "tick_conditions: id= must be numeric")?))
        } else if let Some((first_id, _)) = world.agents().first() {
            Some(*first_id)
        } else {
            None
        };
        let Some(aid) = aid else { return Err("tick_conditions: no agent specified and no agents in world".into()); };
        let mut agent = world.agent(aid).ok_or("tick_conditions: agent not found")?;
        world.tick_conditions(aid, &mut agent, 1.0, world.clock.tick);
        world.check_complications(aid, world.clock.tick);
        world.set_agent(aid, agent);
        return Ok(format!("ok: ticked conditions for agent {}", aid.0));
    }
    // ---------- Dialogue commands (Phase 4.2) ----------
    if cmd == "list_dialogues" {
        let Some(data) = &world.dialogue_data else { return Err("list_dialogues: no dialogue data loaded".into()); };
        let lines: Vec<String> = data.dialogues.iter().map(|d| format!(
            "{} - {} (start={}, nodes={})", d.id, d.name, d.start_node, d.nodes.len()
        )).collect();
        return Ok(format!("ok: dialogues: {}", lines.join(" | ")));
    }
    if cmd == "dialogue_start" {
        // dialogue_start id=<agent_id> dialogue=<dialogue_id>
        let aid = kv_id("id")?;
        alive(world, aid)?;
        let dialogue_id = kv.get("dialogue").ok_or("dialogue_start: missing dialogue=<dialogue_id>")?;
        let result = world.dialogue_start(aid.0, dialogue_id)?;
        return Ok(format!("ok: dialogue_start agent={} {}", aid.0, serde_json::to_string(&result).unwrap_or_default()));
    }
    if cmd == "dialogue_respond" {
        // dialogue_respond id=<agent_id> response=<response_id>
        let aid = kv_id("id")?;
        alive(world, aid)?;
        let response_id = kv.get("response").ok_or("dialogue_respond: missing response=<response_id>")?;
        let result = world.dialogue_respond(aid.0, response_id)?;
        match result {
            Some(v) => return Ok(format!("ok: dialogue_respond agent={} {}", aid.0, serde_json::to_string(&v).unwrap_or_default())),
            None => return Ok(format!("ok: dialogue_respond agent={} dialogue ended", aid.0)),
        }
    }
    if cmd == "dialogue_current" {
        // dialogue_current id=<agent_id>
        let aid = kv_id("id")?;
        let result = world.dialogue_current(aid.0)?;
        match result {
            Some(v) => return Ok(format!("ok: dialogue_current agent={} {}", aid.0, serde_json::to_string(&v).unwrap_or_default())),
            None => return Ok(format!("ok: dialogue_current agent={} no active dialogue", aid.0)),
        }
    }
    // ---------- Skill tree commands (Phase 4.6) ----------
    if cmd == "list_skills" {
        let Some(data) = &world.skill_tree_data else { return Err("list_skills: no skill tree data loaded".into()); };
        let lines: Vec<String> = data.skills.iter().map(|s| format!(
            "{} - {} (prereqs={}, max_mastery={:.0}, teachable={})",
            s.id, s.name, s.prerequisites.len(), s.max_mastery, s.teachable
        )).collect();
        return Ok(format!("ok: skills: {}", lines.join(" | ")));
    }
    if cmd == "skill_tree" {
        // skill_tree - list full skill tree
        let Some(data) = &world.skill_tree_data else { return Err("skill_tree: no skill tree data loaded".into()); };
        let lines: Vec<String> = data.skills.iter().map(|s| {
            let pre = if s.prerequisites.is_empty() { "none".into() } else { s.prerequisites.join(",") };
            format!("{} -> {} [prereqs: {}]", s.id, s.name, pre)
        }).collect();
        return Ok(format!("ok: skill_tree: {}", lines.join(" | ")));
    }
    // ---------- Rank / leadership commands (Phase 4.5) ----------
    if cmd == "list_ranks" {
        // list_ranks - show all entities with a Rank component
        let mut lines: Vec<String> = Vec::new();
        let query = world.ecs.query::<&Rank>().build();
        query.each_entity(|e, r| {
            lines.push(format!("entity={} rank={} superior={}", e.id(), r.rank, r.superior));
        });
        return Ok(format!("ok: ranks: {}", lines.join(" | ")));
    }
    if cmd == "rank" {
        // rank id=<agent_id> [rank=<n>] [superior=<id>]
        let aid = kv_id("id")?;
        alive(world, aid)?;
        let rank_val = kv_opt_num("rank", 0.0)? as u8;
        let superior = kv_opt_num("superior", 0.0)? as u64;
        let agent_rank = Rank { rank: rank_val, superior };
        world.ecs.entity_from_id(aid.0).set(agent_rank);
        return Ok(format!("ok: rank agent={} rank={} superior={}", aid.0, agent_rank.rank, agent_rank.superior));
    }
    // ---------- Debugger: list events (Phase 5.2) ----------
    if cmd == "list_events" {
        // list_events [kind=<event-kind>] [limit=<n>]
        // Shows recent causal events, optionally filtered by kind.
        // Useful for debugger: view condition/disorder/reputation events with causal chains.
        let kind_filter = kv.get("kind");
        let limit = kv_opt_num("limit", 50.0)? as usize;
        let events = world.events.events.values();
        let mut filtered: Vec<&crate::Event> = events.collect();
        if let Some(k) = kind_filter {
            filtered.retain(|e| e.kind == *k);
        }
        // Sort by tick descending (most recent first), take limit
        filtered.sort_by(|a, b| b.tick.cmp(&a.tick));
        let filtered: Vec<&crate::Event> = filtered.into_iter().take(limit).collect();
        // Reverse to show oldest first
        let filtered: Vec<&crate::Event> = filtered.into_iter().rev().collect();
        let lines: Vec<String> = filtered.iter().map(|e| {
            format!(
                "tick={} kind={} actors={:?} text={} cause={:?}",
                e.tick, e.kind, e.actors, e.text, e.cause
            )
        }).collect();
        return Ok(format!("ok: events: {}", lines.join(" | ")));
    }
    // ---------- Regulation commands (Phase 6) -----------
    // rule add <agent_id> <rule>   — add an explicit rule (no_hit, no_trade, no_give, no_eat, no_drink, no_magic, curfew)
    // rule remove <agent_id> <rule> — remove an explicit rule
    // rule list <agent_id>          — list an agent's explicit rules and violation count
    if cmd == "rule" {
        need(3)?;
        let sub = a[1];
        let aid = EntityId(u64a(2)?);
        match sub {
            "add" => {
                need(4)?;
                let rule = a[3].to_string();
                let mut agent = world.agent(aid).ok_or("rule add: agent not found")?;
                if agent.explicit_rules.iter().any(|r| r == &rule) {
                    return Err(format!("rule add: agent {} already has rule '{}'", aid.0, rule));
                }
                agent.explicit_rules.push(rule.clone());
                world.set_agent(aid, agent);
                return Ok(format!("ok: rule '{}' added to agent {}", rule, aid.0));
            }
            "remove" => {
                need(4)?;
                let rule = a[3].to_string();
                let mut agent = world.agent(aid).ok_or("rule remove: agent not found")?;
                if let Some(pos) = agent.explicit_rules.iter().position(|r| r == &rule) {
                    agent.explicit_rules.remove(pos);
                    world.set_agent(aid, agent);
                    return Ok(format!("ok: rule '{}' removed from agent {}", rule, aid.0));
                }
                return Err(format!("rule remove: agent {} has no rule '{}'", aid.0, rule));
            }
            "list" => {
                let agent = world.agent(aid).ok_or("rule list: agent not found")?;
                let rules: Vec<String> = agent.explicit_rules.iter().cloned().collect();
                return Ok(format!(
                    "ok: agent {} rules=[{}] violations={}",
                    aid.0,
                    rules.join(", "),
                    agent.regulation_violations
                ));
            }
            _ => return Err(format!("rule: unknown subcommand '{}' (add|remove|list)", sub)),
        }
    }
    // ---------- Display rule commands (Phase 6) ----------
    // display_rule add <agent_id> <rule_type> <target_kind> [target_id] <show> <condition> [value_modifier]
    // display_rule remove <agent_id> <rule_type> <target_kind> [target_id]
    // display_rule list <agent_id>
    if cmd == "display_rule" {
        need(3)?;
        let sub = a[1];
        let aid = EntityId(u64a(2)?);
        match sub {
            "add" => {
                need(8)?;
                let rule_type = a[3].to_string();
                let target_kind = a[4].to_string();
                let target_id = if a.len() > 5 && a[5] != "none" {
                    Some(u64a(5)?)
                } else {
                    None
                };
                let show = a[6].parse::<bool>().map_err(|_| "display_rule add: show must be true/false")?;
                let condition = a[7].to_string();
                let value_modifier = if a.len() > 8 {
                    a[8].parse::<f32>().map_err(|_| "display_rule add: value_modifier must be a number")?
                } else {
                    1.0
                };
                let mut agent = world.agent(aid).ok_or("display_rule add: agent not found")?;
                agent.display_rules.push(DisplayRule {
                    rule_type,
                    target_kind,
                    target_id,
                    show,
                    condition,
                    value_modifier,
                });
                world.set_agent(aid, agent);
                return Ok(format!("ok: display_rule added to agent {}", aid.0));
            }
            "remove" => {
                need(6)?;
                let rule_type = a[3].to_string();
                let target_kind = a[4].to_string();
                let target_id = if a.len() > 5 && a[5] != "none" {
                    Some(u64a(5)?)
                } else {
                    None
                };
                let mut agent = world.agent(aid).ok_or("display_rule remove: agent not found")?;
                if let Some(pos) = agent.display_rules.iter().position(|r| {
                    r.rule_type == rule_type && r.target_kind == target_kind && r.target_id == target_id
                }) {
                    agent.display_rules.remove(pos);
                    world.set_agent(aid, agent);
                    return Ok(format!("ok: display_rule removed from agent {}", aid.0));
                }
                return Err(format!("display_rule remove: agent {} has no matching rule", aid.0));
            }
            "list" => {
                let agent = world.agent(aid).ok_or("display_rule list: agent not found")?;
                let rules: Vec<String> = agent.display_rules.iter().map(|r| {
                    format!("{}/{}/{}/show={}/cond={}/mod={:.2}", r.rule_type, r.target_kind, r.target_id.map_or("*".to_string(), |t| t.to_string()), r.show, r.condition, r.value_modifier)
                }).collect();
                return Ok(format!("ok: agent {} display_rules=[{}]", aid.0, rules.join(", ")));
            }
            _ => return Err(format!("display_rule: unknown subcommand '{}' (add|remove|list)", sub)),
        }
    }
    // ---------- Contagion monitoring commands (Phase 6) -----------
    // contagion list <agent_id>   — list all active conditions on an agent
    // contagion stats             — show infection statistics across all agents
    // contagion infect <agent_id> <disorder_id> [severity] — manually infect an agent
    if cmd == "contagion" {
        need(2)?;
        let sub = a[1];
        match sub {
            "list" => {
                need(3)?;
                let aid = EntityId(u64a(2)?);
                alive(world, aid)?;
                let conditions = world.conditions(aid);
                if conditions.is_empty() {
                    return Ok(format!("ok: agent {} has no active conditions", aid.0));
                }
                let lines: Vec<String> = conditions.iter().map(|c| {
                    format!("{} (sev={:.2}, dur={})", c.id, c.severity, c.duration_ticks)
                }).collect();
                return Ok(format!("ok: agent {} conditions=[{}]", aid.0, lines.join(", ")));
            }
            "stats" => {
                let Some(_data) = &world.disorders_data else {
                    return Err("contagion stats: no disorders data loaded".into());
                };
                let all_conditions: Vec<Condition> = world.agents()
                    .iter()
                    .flat_map(|(aid, _)| world.conditions(*aid))
                    .collect();
                let total_agents = world.agents().len();
                let infected_agents: std::collections::HashSet<EntityId> = world.agents()
                    .iter()
                    .filter(|(aid, _)| !world.conditions(*aid).is_empty())
                    .map(|(aid, _)| *aid)
                    .collect();
                let disorder_counts: std::collections::HashMap<&str, usize> = all_conditions.iter()
                    .fold(std::collections::HashMap::new(), |mut acc, c| {
                        *acc.entry(c.disorder_id.as_str()).or_insert(0) += 1;
                        acc
                    });
                let disorder_list: Vec<String> = disorder_counts.iter()
                    .map(|(d, c)| format!("{}:{}", d, c))
                    .collect();
                return Ok(format!(
                    "ok: contagion stats: agents={} infected={} disorders=[{}]",
                    total_agents, infected_agents.len(), disorder_list.join(", ")
                ));
            }
            "infect" => {
                need(4)?;
                let aid = EntityId(u64a(2)?);
                alive(world, aid)?;
                let disorder_id = a[3].to_string();
                let severity = kv_opt_num("severity", 1.0)?;
                if world.try_contract_disorder(aid, &disorder_id, severity, world.clock.tick) {
                    return Ok(format!("ok: agent {} infected with {}", aid.0, disorder_id));
                } else {
                    return Ok(format!("ok: agent {} did not contract {} (already has it or failed chance)", aid.0, disorder_id));
                }
            }
            _ => return Err(format!("contagion: unknown subcommand '{}' (list|stats|infect)", sub)),
        }
    }
    if cmd == "batch" {
        // batch <cmd1>; <cmd2>; <cmd3> — runs multiple editor commands sequentially
        // in a single round-trip. Stops on first error and reports all results.
        let rest = a[1..].join(" ");
        let cmds: Vec<&str> = rest.split(';').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
        if cmds.is_empty() {
            return Err("editor: batch needs at least one command (use ';' to separate)".into());
        }
        let mut results = Vec::new();
        for sub in &cmds {
            match apply_editor_command(world, sub) {
                Ok(msg) => results.push(format!("  ok: {}", msg)),
                Err(e) => {
                    results.push(format!("  error: {} — ({})", e, sub));
                    return Ok(format!(
                        "ok: batch stopped after {} command(s) on error\n{}",
                        results.len(),
                        results.join("\n")
                    ));
                }
            }
        }
        return Ok(format!(
            "ok: batch executed {} command(s)\n{}",
            cmds.len(),
            results.join("\n")
        ));
    }
    Err(format!("editor: unknown command '{}' (try help)", cmd))
}

mod resolver;

mod npc_integration;

pub use resolver::{Operation, Resolver};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rng_is_deterministic_and_fork_is_stable() {
        let mut a = Rng::new(42);
        let mut b = Rng::new(42);
        for _ in 0..10 { assert_eq!(a.next_u64(), b.next_u64()); }
        let mut f1 = Rng::new(7).fork("trial");
        let mut f2 = Rng::new(7).fork("trial");
        assert_eq!(f1.next_u64(), f2.next_u64());
    }

    #[test]
    fn spatial_neighbors_are_sorted() {
        let mut h = SpatialHash::new(2.0);
        h.rebuild(&[(9, [0.1, 0.0, 0.0]), (3, [0.5, 0.0, 0.0]), (7, [5.0, 0.0, 0.0])]);
        assert_eq!(h.neighbors([0.0, 0.0, 0.0], 1.0), vec![3, 9]);
    }

    #[test]
    fn event_cause_chain_is_root_first() {
        let mut log = EventLog::new();
        let root = log.push(1, vec![], "born", "a", None).unwrap();
        let child = log.push(2, vec![], "acted", "b", Some(root)).unwrap();
        assert!(log.push(3, vec![], "bad", "c", Some(999)).is_err());
        let chain: Vec<u64> = log.chain(child).iter().map(|e| e.id).collect();
        assert_eq!(chain, vec![root, child]);
    }

    #[test]
    fn scoop_and_place_terrain_as_item() {
        let mut w = World::new(77);
        let c1 = w.spawn_cell(0, 0, 2.0, MAT_SAND);
        let c2 = w.spawn_cell(1, 0, 2.0, MAT_DIRT);
        let actor = w.spawn_agent(c1, 20.0, 100.0).unwrap();
        let (mat, amt) = w.scoop_terrain(actor, 0, 0, 0.4).unwrap();
        assert_eq!(mat, "sand");
        assert!((amt - 0.4).abs() < 1e-6);
        assert!((w.cell(c1).unwrap().ground_h - 1.6).abs() < 1e-6);
        assert!(w.agent_inventory_summary(actor).contains("sand:0.400"));
        assert!(w.place_terrain(actor, 1, 0, "sand", 1.0).is_err());
        let placed = w.place_terrain(actor, 1, 0, "sand", 0.25).unwrap();
        assert!((placed - 0.25).abs() < 1e-6);
        assert!((w.cell(c2).unwrap().ground_h - 2.25).abs() < 1e-6);
        assert_eq!(w.cell(c2).unwrap().material, MAT_SAND);
        assert!(w.agent_inventory_summary(actor).contains("sand:0.150"));
    }

    #[test]
    fn personality_utility_produces_varied_behaviors() {
        let mut w = World::new(2026);
        let mut cells = Vec::new();
        for gz in -3..=3 {
            for gx in -3..=3 {
                cells.push(w.spawn_cell(gx, gz, 1.0, MAT_GRASS));
            }
        }
        let mut seen_traits = std::collections::BTreeSet::new();
        let mut agents = Vec::new();
        for i in 0..16 {
            let aid = w.spawn_agent(cells[i % cells.len()], 20.0, 100.0).unwrap();
            let mut ag = w.agent(aid).unwrap();
            ag.age = 2000.0;
            ag.hunger = 20.0;
            ag.thirst = 20.0;
            ag.food = 6.0;
            ag.goods = 7.0;
            ag.social_need = 40.0 + (i % 5) as f64 * 12.0;
            ag.curiosity = 30.0 + (i % 7) as f64 * 10.0;
            w.set_agent(aid, ag);
            let (o, c, e, a, _n) = agent_personality_traits(w.seed, aid.0);
            seen_traits.insert(((o * 10.0) as u32, (c * 10.0) as u32, (e * 10.0) as u32, (a * 10.0) as u32));
            agents.push(aid);
        }
        assert!(seen_traits.len() >= 10);
        for _ in 0..4 {
            w.clock.advance(1);
            w.tick_all(1.0);
        }
        let goals: std::collections::BTreeSet<u8> = agents.iter().filter_map(|id| w.agent(*id).map(|a| a.goal)).collect();
        let craft_events = w.events.events.values().filter(|ev| ev.kind == "crafted").count();
        assert!(goals.len() >= 1);
        assert!(craft_events >= 1 || agents.iter().any(|id| w.agent(*id).map(|a| a.curiosity < 40.0 || a.social_need < 40.0).unwrap_or(false)));
    }

    #[test]
    fn save_resume_matches_uninterrupted_run() {
        let mut w = World::new(123);
        let e = w.spawn([1.0, 2.0, 3.0]);
        for _ in 0..5 { w.step(); }
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        for _ in 0..5 { w.step(); }
        let h_full = w.snapshot_hash();

        let mut r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert!(r.is_alive(e));
        for _ in 0..5 { r.step(); }
        assert_eq!(r.snapshot_hash(), h_full);
    }

    #[test]
    fn stale_handle_does_not_alias_respawned_entity() {
        let mut w = World::new(9);
        let a = w.spawn([0.0, 0.0, 0.0]);
        assert!(w.despawn(a));
        assert!(!w.is_alive(a));
        assert_eq!(w.position(a), None);
        let b = w.spawn([1.0, 1.0, 1.0]);
        assert!(!w.is_alive(a), "stale handle must stay dead after respawn");
        assert!(w.is_alive(b));
        assert_eq!(w.position(b), Some([1.0, 1.0, 1.0]));
    }

    #[test]
    fn parcel_survives_save_load() {
        let mut w = World::new(5);
        let p = Parcel::box_([0.3, 0.2, 0.4], 2.5, 0.7);
        let id = w.spawn_parcel([1.0, 2.0, 3.0], p);
        let plain = w.spawn([9.0, 9.0, 9.0]);
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.parcel(id), Some(p));
        assert_eq!(r.parcel(plain), None);
        assert_eq!(r.parcels().len(), 1);
    }

    #[test]
    fn pose_survives_save_load_and_quat_is_normalized() {
        let mut w = World::new(11);
        // 90 degrees about Y, deliberately unnormalized input.
        let id = w.spawn_pose([1.0, 2.0, 3.0], [1.4142135, 0.0, 1.4142135, 0.0]);
        let rot = w.rotation(id).unwrap();
        let n = (rot.iter().map(|v| v * v).sum::<f64>()).sqrt();
        assert!((n - 1.0).abs() < 1e-12, "quat not normalized: {:?}", rot);
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.rotation(id), Some(rot));
        assert_eq!(r.position(id), Some([1.0, 2.0, 3.0]));
        // set_position must not clobber rotation.
        let mut w2 = World::from_json(&saved).unwrap();
        w2.set_position(id, [4.0, 5.0, 6.0]);
        assert_eq!(w2.rotation(id), Some(rot));
    }

    #[test]
    fn settings_default_rigid_and_dem_gpu_needs_standard_tier() {
        let d = EngineSettings::default();
        assert_eq!(d.granular, GranularBackend::RigidOnly);
        assert!(d.validate().is_ok());

        let dem_weak = EngineSettings { device_tier: DeviceTier::UltraLow, granular: GranularBackend::DemGpu, ..EngineSettings::default() };
        assert!(dem_weak.validate().is_err());
        assert!(EngineSettings::from_json(&dem_weak.to_json()).is_err());

        let dem_std = EngineSettings { device_tier: DeviceTier::Standard, granular: GranularBackend::DemGpu, ..EngineSettings::default() };
        assert!(dem_std.validate().is_ok());
        let back = EngineSettings::from_json(&dem_std.to_json()).unwrap();
        assert_eq!(back.granular, GranularBackend::DemGpu);
        assert_eq!(back.device_tier, DeviceTier::Standard);

        assert!(EngineSettings::from_json("{\"granular_backend\":\"bogus\"}").is_err());
        // Missing fields fall back to defaults (standard + rigid_only).
        let partial = EngineSettings::from_json("{}").unwrap();
        assert_eq!(partial.granular, GranularBackend::RigidOnly);
    }

    fn cell_world() -> (World, Vec<EntityId>) {
        let mut w = World::new(31);
        let mut ids = Vec::new();
        for gx in 0..3 {
            ids.push(w.spawn_cell(gx, 0, 1.0, MAT_DIRT));
        }
        (w, ids)
    }

    #[test]
    fn dig_lowers_clamps_and_records_event() {
        let (mut w, ids) = cell_world();
        let dug = w.dig(ids[1], 0.4).unwrap();
        assert!((dug - 0.4).abs() < 1e-12);
        assert!((w.cell(ids[1]).unwrap().ground_h - 0.6).abs() < 1e-12);
        // Clamp at MIN_GROUND_H: asking for more than exists removes only what's there.
        let dug2 = w.dig(ids[1], 99.0).unwrap();
        assert!((w.cell(ids[1]).unwrap().ground_h - MIN_GROUND_H).abs() < 1e-12);
        assert!(dug2 > 5.0 && dug2 < 6.0);
        assert!(w.dig(ids[1], -1.0).is_err());
        let kinds: Vec<&str> = w.events.events.values().map(|e| e.kind.as_str()).collect();
        assert_eq!(kinds, vec!["dig", "dig"]);
    }

    #[test]
    fn water_flow_conserves_and_moves_downhill() {
        let (mut w, ids) = cell_world();
        // Flat ground: water equalises between neighbours.
        w.add_water(ids[0], 1.0).unwrap();
        for _ in 0..40 { w.flow_water(1.0); }
        let total: f64 = w.cells().iter().map(|(_, c)| c.water).sum();
        assert!((total - 1.0).abs() < 1e-9, "water not conserved: {}", total);
        let (a, b) = (w.cell(ids[0]).unwrap().water, w.cell(ids[1]).unwrap().water);
        assert!((a - b).abs() < 0.01, "flat neighbours not equalised: {} vs {}", a, b);
        assert!(w.cell(ids[2]).unwrap().water > 0.3, "water never reached third cell");
    }

    #[test]
    fn dug_pit_fills_from_flooded_neighbour() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[0], 0.5).unwrap();
        // Dig the far cell down: a pit below water level now waits at the end of the row.
        w.dig(ids[2], 0.8).unwrap();
        assert!((w.cell(ids[2]).unwrap().ground_h - 0.2).abs() < 1e-12);
        for _ in 0..60 { w.flow_water(1.0); }
        let total: f64 = w.cells().iter().map(|(_, c)| c.water).sum();
        assert!((total - 0.5).abs() < 1e-9, "water not conserved: {}", total);
        assert!(w.cell(ids[2]).unwrap().water > 0.1,
            "pit stayed dry: {:?}", w.cell(ids[2]).unwrap());
        assert!(w.cell(ids[0]).unwrap().water < 0.5, "source cell never drained");
    }

    #[test]
    fn cells_survive_save_load() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[0], 0.25).unwrap();
        w.dig(ids[2], 0.3).unwrap();
        for _ in 0..5 { w.flow_water(1.0); }
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.cells().len(), 3);
        assert_eq!(r.cell(ids[2]), w.cell(ids[2]));
    }

    fn slope_world() -> (World, Vec<EntityId>) {
        let mut w = World::new(41);
        let heights = [3.0, 2.2, 1.4, 0.6, 0.2, -0.2];
        let mut ids = Vec::new();
        for (gx, h) in heights.iter().enumerate() {
            ids.push(w.spawn_cell(gx as i32, 0, *h, MAT_DIRT));
        }
        (w, ids)
    }

    #[test]
    fn flood_erodes_uphill_and_deposits_downstream() {
        let (mut w, ids) = slope_world();
        let ground_before: f64 = w.cells().iter().map(|(_, c)| c.ground_h).sum();
        w.add_water(ids[0], 3.0).unwrap();
        for _ in 0..30 { w.tick_terrain(1.0); }
        let ground_after: f64 = w.cells().iter().map(|(_, c)| c.ground_h).sum();
        let water_after: f64 = w.cells().iter().map(|(_, c)| c.water).sum();
        assert!((ground_after - ground_before).abs() < 1e-6,
            "ground volume not conserved: {} -> {}", ground_before, ground_after);
        assert!((water_after - 3.0).abs() < 1e-6, "water not conserved: {}", water_after);
        assert!(w.cell(ids[0]).unwrap().ground_h < 3.0 - 0.05,
            "source slope never eroded: {:?}", w.cell(ids[0]).unwrap());
        // Deposit shows up across the downhill half (the far cell ponds
        // deep, which throttles inflow — so measure the group, not one cell).
        let downhill_after: f64 = ids[3..].iter().map(|id| w.cell(*id).unwrap().ground_h).sum();
        assert!(downhill_after > 0.6 + 0.2 - 0.6 + 0.05,
            "nothing deposited downhill: sum={} {:?}", downhill_after,
            w.cells().iter().map(|(_, c)| c.ground_h).collect::<Vec<_>>());
    }

    #[test]
    fn wet_dug_slope_fails_with_dig_as_cause() {
        let (mut w, ids) = slope_world();
        // Dig the third cell down: steepens the middle slope but still
        // stable while dry (slope 1.15 < dirt limit 1.2).
        w.dig(ids[2], 0.35).unwrap();
        let dig_id = w.events.events.values().filter(|e| e.kind == "dig").map(|e| e.id).max().unwrap();
        for _ in 0..5 { w.tick_terrain(1.0); }
        assert!(w.events.events.values().all(|e| e.kind != "slope_failure"),
            "dry dug slope failed on its own — wetness must be the trigger");
        // Flood from the top: water through the middle cell weakens it
        // past its limit and the slope gives way onto the dug cell.
        w.add_water(ids[0], 3.0).unwrap();
        for _ in 0..40 { w.tick_terrain(1.0); }
        let failure = w.events.events.values().find(|e| e.kind == "slope_failure")
            .expect("wet dug slope never failed");
        let chain_ids: Vec<u64> = w.events.chain(failure.id).iter().map(|e| e.id).collect();
        assert!(chain_ids.contains(&dig_id),
            "failure cause chain {:?} does not include dig event {}", chain_ids, dig_id);
        assert!(w.cell(ids[2]).unwrap().ground_h > 1.05 + 0.03,
            "failed material never arrived in the dug cell: {:?}", w.cell(ids[2]).unwrap());
        println!("chain heights: {:?}", w.cells().iter().map(|(_, c)| c.ground_h).collect::<Vec<_>>());
    }

    #[test]
    fn dig_and_spoil_makes_parcels_from_removed_volume() {
        let (mut w, ids) = cell_world();
        let dirt = Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.9);
        // 0.27 m deep over a 1 m2 cell = 0.27 m3; 0.3^3 parcels = 0.027 -> 10 parcels.
        let spoil = w.dig_and_spoil(ids[1], 0.27, dirt).unwrap();
        assert_eq!(spoil.len(), 10);
        assert!((w.cell(ids[1]).unwrap().ground_h - 0.73).abs() < 1e-12);
        for pid in &spoil {
            assert_eq!(w.parcel(*pid), Some(dirt));
            let pos = w.position(*pid).unwrap();
            assert!(pos[0] > 0.0 && pos[0] < 2.0 && pos[2].abs() < 1.0, "spoil parcel off-site: {:?}", pos);
            assert!(pos[1] > 0.7, "spoil parcel buried: {:?}", pos);
        }
        assert_eq!(w.parcels().len(), 10);
        // Spoil survives save/load with the dug cell.
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.parcels().len(), 10);
    }

    #[test]
    fn pollution_flows_downstream_and_decays() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[0], 1.0).unwrap();
        w.add_pollution(ids[0], 10.0).unwrap();
        for _ in 0..10 { w.tick_terrain(1.0); }
        assert!(w.cell(ids[2]).unwrap().pollution > 0.5,
            "pollution never reached downstream cell: {:?}", w.cell(ids[2]).unwrap());
        let total: f64 = w.cells().iter().map(|(_, c)| c.pollution).sum();
        let expected = 10.0 * 0.99f64.powi(10);
        assert!((total - expected).abs() < 1e-6,
            "pollution mass wrong: {} (expected {} after decay)", total, expected);
    }

    #[test]
    fn plant_grows_with_water_and_dies_in_drought() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 2.0).unwrap();
        let watered = w.spawn_organism(ids[1], SP_PLANT, 1.0, 0.3).unwrap();
        let dry = w.spawn_organism(ids[2], SP_PLANT, 1.0, 0.3).unwrap();
        for _ in 0..25 { w.tick_biology(1.0); }
        let grown = w.organism(watered).expect("watered plant died");
        assert!(grown.biomass > 1.3, "watered plant did not grow: {:?}", grown);
        assert!(w.organism(dry).is_none(), "drought plant should have died");
        assert!(w.cell(ids[2]).unwrap().detritus > 0.8,
            "dead plant biomass not returned as detritus: {:?}", w.cell(ids[2]).unwrap());
        assert!(w.events.events.values().any(|e| e.kind == "death"));
        // Organisms survive save/load with the cells.
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.organism(watered), w.organism(watered));
    }

    #[test]
    fn grazer_eats_plants_and_starves_without_food() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 3.0).unwrap();
        let plant = w.spawn_organism(ids[1], SP_PLANT, 3.0, 0.9).unwrap();
        let grazer = w.spawn_organism(ids[1], SP_GRAZER, 2.0, 0.6).unwrap();
        for _ in 0..10 { w.tick_biology(1.0); }
        let g = w.organism(grazer).expect("fed grazer died");
        assert!(g.biomass >= 2.0, "fed grazer shrank: {:?}", g);
        let p = w.organism(plant);
        let plant_biomass = p.map(|o| o.biomass).unwrap_or(0.0);
        assert!(plant_biomass < 2.5, "grazer never ate: plant={}", plant_biomass);

        // Same grazer, empty cell: reserves drain, then death into detritus.
        let (mut w2, ids2) = cell_world();
        let hungry = w2.spawn_organism(ids2[1], SP_GRAZER, 2.0, 0.6).unwrap();
        for _ in 0..25 { w2.tick_biology(1.0); }
        assert!(w2.organism(hungry).is_none(), "starving grazer should have died");
        // Corpse mass lands in detritus, then mineralises into nutrients
        // (20% cycle loss): detritus + nutrients/0.8 conserves the corpse.
        let cc = w2.cell(ids2[1]).unwrap();
        assert!(cc.detritus + cc.nutrients / 0.8 > 1.5,
            "grazer corpse missing from detritus+nutrients: {:?}", cc);
    }

    #[test]
    fn pollution_stunts_plant_growth() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[0], 2.0).unwrap();
        w.add_water(ids[2], 2.0).unwrap();
        w.add_pollution(ids[2], 3.0).unwrap();
        let clean = w.spawn_organism(ids[0], SP_PLANT, 1.0, 0.3).unwrap();
        let dirty = w.spawn_organism(ids[2], SP_PLANT, 1.0, 0.3).unwrap();
        for _ in 0..20 { w.tick_biology(1.0); }
        let cb = w.organism(clean).unwrap().biomass;
        let db = w.organism(dirty).unwrap().biomass;
        assert!(db < cb * 0.7,
            "pollution did not stunt growth: clean={:.3} dirty={:.3}", cb, db);
    }

    #[test]
    fn burn_parcel_converts_fuel_to_ash_and_heat() {
        let (mut w, ids) = cell_world();
        let pid = w.spawn_parcel([1.0, 1.2, 0.0], {
            let mut t = Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.8); t.fuel = 1.0; t
        });
        let temp = w.burn_parcel(pid, 0.4).unwrap();
        assert!(temp > 1000.0, "burned parcel not hot: {}", temp);
        let p = w.parcel(pid).unwrap();
        assert!((p.fuel - 0.6).abs() < 1e-12);
        assert!((p.ash - 0.02).abs() < 1e-12);
        assert!((p.mass - 1.62).abs() < 1e-9, "mass wrong: {}", p.mass);
        assert!(w.cell(ids[1]).unwrap().heat > 0.5, "cell gained no heat");
        // Round-trip keeps fire state.
        let saved = w.to_json();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.parcel(pid), Some(p));
    }

    #[test]
    fn fire_spreads_to_neighbour_parcel_and_scorches_plant() {
        let (mut w, ids) = cell_world();
        let wood = |fuel: f64| { let mut t = Parcel::box_([0.4, 0.4, 0.4], 3.0, 0.8); t.fuel = fuel; t };
        let p1 = w.spawn_parcel([0.0, 1.2, 0.0], wood(2.0));
        let p2 = w.spawn_parcel([1.0, 1.2, 0.0], wood(2.0));
        let plant = w.spawn_organism(ids[0], SP_PLANT, 1.0, 0.3).unwrap();
        w.ignite_parcel(p1).unwrap();
        for _ in 0..200 { w.tick_fire(1.0); }
        let p1_after = w.parcel(p1).unwrap();
        assert!(p1_after.fuel < 0.5, "first parcel did not burn down: fuel={}", p1_after.fuel);
        assert!(p1_after.ash > 0.05 && p1_after.mass < 3.0);
        let p2_after = w.parcel(p2).unwrap();
        assert!(p2_after.fuel < 2.0,
            "fire never spread to neighbour parcel: fuel={}", p2_after.fuel);
        assert!(w.events.events.values().any(|e| e.kind == "ignited"), "no ignition-spread event");
        assert!(w.organism(plant).is_none(), "plant survived on the burning cell");
        assert!(w.cell(ids[0]).unwrap().detritus > 0.8,
            "burned plant biomass missing from detritus: {:?}", w.cell(ids[0]).unwrap());
        assert!(w.events.events.values().any(|e| e.kind == "burned"));
    }

    #[test]
    fn pollution_without_water_stays_put_but_decays() {
        let (mut w, ids) = cell_world();
        w.add_pollution(ids[0], 4.0).unwrap();
        for _ in 0..5 { w.tick_terrain(1.0); }
        assert_eq!(w.cell(ids[1]).unwrap().pollution, 0.0);
        let expected = 4.0 * 0.99f64.powi(5);
        assert!((w.cell(ids[0]).unwrap().pollution - expected).abs() < 1e-9,
            "dry-cell pollution wrong: {} vs {}", w.cell(ids[0]).unwrap().pollution, expected);
    }

    #[test]
    fn plant_spreads_seed_to_empty_neighbour() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 2.0).unwrap();
        let parent = w.spawn_organism(ids[1], SP_PLANT, 3.5, 1.2).unwrap();
        for _ in 0..3 { w.tick_biology(1.0); }
        let plants: Vec<(EntityId, Organism)> = w.organisms().into_iter()
            .filter(|(_, o)| o.species == SP_PLANT).collect();
        assert!(plants.len() >= 2, "seedling never appeared: {:?}", plants);
        let seedling = plants.iter().find(|(id, _)| *id != parent).expect("no seedling").1;
        assert!(seedling.cell != ids[1].0 && seedling.biomass > 0.0,
            "seedling not on a neighbouring cell: {:?}", seedling);
        assert!(w.events.events.values().any(|e| e.kind == "birth"));
    }

    #[test]
    fn fed_grazer_reproduces_starving_grazer_does_not() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 3.0).unwrap();
        w.spawn_organism(ids[1], SP_PLANT, 3.0, 0.9).unwrap();
        w.spawn_organism(ids[1], SP_GRAZER, 4.2, 2.5).unwrap();
        for _ in 0..3 { w.tick_biology(1.0); }
        let grazers = w.organisms().into_iter().filter(|(_, o)| o.species == SP_GRAZER).count();
        assert_eq!(grazers, 2, "well-fed grazer never reproduced");

        let (mut w2, ids2) = cell_world();
        let hungry = w2.spawn_organism(ids2[1], SP_GRAZER, 4.2, 0.1).unwrap();
        w2.tick_biology(1.0);
        assert!(w2.organism(hungry).is_none(), "starving grazer reproduced/did not die");
        assert_eq!(w2.organisms().len(), 0);
    }

    #[test]
    fn hungry_agent_seeks_food_harvests_and_eats() {
        let (mut w, ids) = cell_world();
        let plant = w.spawn_organism(ids[2], SP_PLANT, 3.0, 0.9).unwrap();
        let agent = w.spawn_agent(ids[0], 80.0, 50.0).unwrap();
        for _ in 0..40 { w.tick_agents(1.0); }
        let a = w.agent(agent).expect("agent died while food was reachable");
        let pos = w.position(agent).unwrap();
        assert!(pos[0] > 1.5, "agent never walked to the plant cell: {:?}", pos);
        let pb = w.organism(plant).map(|o| o.biomass).unwrap_or(0.0);
        assert!(pb < 2.0, "agent never harvested: plant biomass {}", pb);
        assert!(a.hunger < 85.0, "agent never ate: hunger {}", a.hunger);
        assert!(a.health >= 40.0, "agent health collapsed despite food: {}", a.health);
    }

    #[test]
    fn agent_starves_without_food() {
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 98.0, 8.0).unwrap();
        for _ in 0..30 { w.tick_agents(1.0); }
        assert!(w.agent(agent).is_none(), "agent should have starved");
        assert!(w.events.events.values().any(|e| e.kind == "death" && e.text.contains("villager")),
            "no villager death recorded");
    }

    #[test]
    fn fed_agent_works_and_gathers_goods() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 2.0).unwrap();
        w.spawn_organism(ids[1], SP_PLANT, 3.0, 0.9).unwrap();
        let agent = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        w.set_agent(agent, Agent { hunger: 5.0, health: 80.0, food: 3.0, goods: 0.0,
            home_cell: ids[1].0, goal: GOAL_IDLE, knows: 0, know_used: [u64::MAX; KNOW_COUNT], flux: 10.0, flux_max: 10.0, injury: 0.0, job: JOB_NONE, coins: 0.0, age: ADULT_AGE, mother: u64::MAX, father: u64::MAX, burn: 0.0, cut: 0.0, bruise: 0.0, fracture: 0.0, ill: 0.0, blood: 1.0, clot: 0.0, muscle: 0.0, vessel: 0.0, nerve: 0.0, attention: 1.0,
            thirst: 0.0, sleep_pressure: 0.0, social_need: 0.0, fear: 0.0, curiosity: 0.0,
            territory_cell: u64::MAX, intoxication: 0.0, genetic_hash: fastrand::u64(..),
            invented: [0; 16],
            willpower_budget: 50.0,
            attention_limit: 100.0,
            pregnant: false,
            pregnancy_day: 0,
            partner_id: u64::MAX,
            emotions: Vec::new(),
            explicit_rules: Vec::new(),
            regulation_violations: 0,
            immunity: 0.5,
            susceptibility: std::collections::BTreeMap::new(),
            display_rules: Vec::new(),
            action_queue: Vec::new(),
            action_progress: 0.0,
            name: String::new(),
            disabilities: Vec::new(),
        });
        for _ in 0..15 { w.tick_agents(1.0); }
        let a = w.agent(agent).expect("worker died");
        assert!(a.goods > 1.0, "agent gathered no goods: {:?}", a);
        assert!(a.hunger < 50.0, "worker got hungry mid-work: {}", a.hunger);
        // Agents survive save/load with their needs and stores.
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.agent(agent), Some(a));
    }

    #[test]
    fn agent_digs_and_collects_when_no_timber() {
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        w.set_agent(agent, Agent { hunger: 5.0, health: 80.0, food: 3.0, goods: 0.0,
            home_cell: ids[1].0, goal: GOAL_IDLE, knows: 0, know_used: [u64::MAX; KNOW_COUNT], flux: 10.0, flux_max: 10.0, injury: 0.0, job: JOB_NONE, coins: 0.0, age: ADULT_AGE, mother: u64::MAX, father: u64::MAX, burn: 0.0, cut: 0.0, bruise: 0.0, fracture: 0.0, ill: 0.0, blood: 1.0, clot: 0.0, muscle: 0.0, vessel: 0.0, nerve: 0.0, attention: 1.0,
            thirst: 0.0, sleep_pressure: 0.0, social_need: 0.0, fear: 0.0, curiosity: 0.0,
            territory_cell: u64::MAX, intoxication: 0.0, genetic_hash: fastrand::u64(..),
            invented: [0; 16],
            willpower_budget: 50.0,
            attention_limit: 100.0,
            pregnant: false,
            pregnancy_day: 0,
            partner_id: u64::MAX,
            emotions: Vec::new(),
            explicit_rules: Vec::new(),
            regulation_violations: 0,
            immunity: 0.5,
            susceptibility: std::collections::BTreeMap::new(),
            display_rules: Vec::new(),
            action_queue: Vec::new(),
            action_progress: 0.0,
            name: String::new(),
            disabilities: Vec::new(),
        });
        for _ in 0..30 { w.tick_agents(1.0); }
        let a = w.agent(agent).expect("digger died");
        assert!(a.goods > 1.0, "agent dug/collected nothing: {:?}", a);
        assert!(w.cell(ids[1]).unwrap().ground_h < 0.95,
            "agent never dug: {:?}", w.cell(ids[1]).unwrap());
        assert!(w.events.events.values().any(|e| e.kind == "dig"));
    }

    #[test]
    fn agent_builds_shelter_chunk_from_surplus_goods() {
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        w.set_agent(agent, Agent { hunger: 5.0, health: 80.0, food: 0.0, goods: 6.0,
            home_cell: ids[1].0, goal: GOAL_IDLE, knows: 0, know_used: [u64::MAX; KNOW_COUNT], flux: 10.0, flux_max: 10.0, injury: 0.0, job: JOB_NONE, coins: 0.0, age: ADULT_AGE, mother: u64::MAX, father: u64::MAX, burn: 0.0, cut: 0.0, bruise: 0.0, fracture: 0.0, ill: 0.0, blood: 1.0, clot: 0.0, muscle: 0.0, vessel: 0.0, nerve: 0.0, attention: 1.0,
            thirst: 0.0, sleep_pressure: 0.0, social_need: 0.0, fear: 0.0, curiosity: 0.0,
            territory_cell: u64::MAX, intoxication: 0.0, genetic_hash: fastrand::u64(..),
            invented: [0; 16],
            willpower_budget: 50.0,
            attention_limit: 100.0,
            pregnant: false,
            pregnancy_day: 0,
            partner_id: u64::MAX,
            emotions: Vec::new(),
            explicit_rules: Vec::new(),
            regulation_violations: 0,
            immunity: 0.5,
            susceptibility: std::collections::BTreeMap::new(),
            display_rules: Vec::new(),
            action_queue: Vec::new(),
            action_progress: 0.0,
            name: String::new(),
            disabilities: Vec::new(),
        });
        for _ in 0..3 { w.tick_agents(1.0); }
        let built_count = w.parcels().iter().filter(|(_, _, pp)| pp.fuel > 0.0).count();
        assert_eq!(built_count, 1, "expected exactly one built chunk");
        assert!(w.events.events.values().any(|e| e.kind == "build"));
    }

    #[test]
    fn villagers_teach_each_other_skills() {
        let (mut w, ids) = cell_world();
        let teacher = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        let pupil = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        let mut ta = w.agent(teacher).unwrap();
        ta.knows = KNOW_TOOL;
        ta.know_used[1] = 0;
        ta.food = 5.0;
        w.set_agent(teacher, ta);
        let mut pb = w.agent(pupil).unwrap();
        pb.food = 5.0;
        w.set_agent(pupil, pb);
        for _ in 0..30 { w.tick_agents(1.0); }
        assert!(w.agent(pupil).unwrap().knows & KNOW_TOOL != 0, "pupil never learned");
        assert!(w.events.events.values().any(|e| e.kind == "learn"));
    }

    #[test]
    fn tool_improves_harvest_and_unused_skill_is_forgotten() {
        // Tool user strips a plant faster than a bare-handed neighbour.
        let mut outcomes = Vec::new();
        for with_tool in [false, true] {
            let (mut w, ids) = cell_world();
            let plant = w.spawn_organism(ids[2], SP_PLANT, 3.0, 0.9).unwrap();
            let agent = w.spawn_agent(ids[2], 80.0, 80.0).unwrap();
            if with_tool {
                let mut a = w.agent(agent).unwrap();
                a.knows = KNOW_TOOL;
                a.know_used[1] = 0;
                w.set_agent(agent, a);
            }
            for _ in 0..8 { w.tick_agents(1.0); }
            outcomes.push(w.organism(plant).map(|o| o.biomass).unwrap_or(0.0));
        }
        assert!(outcomes[1] < outcomes[0] - 0.2,
            "tool did not improve harvest: plain={} tool={}", outcomes[0], outcomes[1]);

        // A skill unused for KNOW_FORGET_AFTER ticks fades.
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        let mut a = w.agent(agent).unwrap();
        a.knows = KNOW_CHARCOAL;
        a.know_used[0] = 0;
        a.food = 5.0;
        w.set_agent(agent, a);
        w.clock.tick = KNOW_FORGET_AFTER + 10;
        w.tick_agents(1.0);
        assert_eq!(w.agent(agent).unwrap().knows & KNOW_CHARCOAL, 0, "stale skill not forgotten");
        assert!(w.events.events.values().any(|e| e.kind == "forgot"));
    }

    #[test]
    fn villager_invents_tool_and_makes_charcoal() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 5.0).unwrap();
        let agent = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        let mut a = w.agent(agent).unwrap();
        a.knows = KNOW_CHARCOAL;
        a.goods = 10.0;
        a.food = 5.0;
        w.set_agent(agent, a);
        for _ in 0..200 { w.tick_agents(1.0); }
        let a = w.agent(agent).unwrap();
        assert!(a.knows & KNOW_TOOL != 0, "tool never invented in 200 ticks");
        assert!(w.events.events.values().any(|e| e.kind == "invention"));
        assert!(w.events.events.values().any(|e| e.kind == "craft"), "charcoal never made");
        assert!(w.parcels().iter().any(|(_, _, pp)| pp.fuel >= 1.5), "no charcoal chunk");
    }

    #[test]
    fn shipped_village_file_loads() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../data/village.json");
        let text = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("{}: {}", path.display(), e));
        let w = World::from_scenario_json(&text).unwrap();
        assert_eq!(w.cells().len(), 96);
        assert_eq!(w.agents().len(), 6);
        // 6 placed plants + 8 field plants (3x2 + 2x1) + 4 orchard trees.
        assert_eq!(w.organisms().iter().filter(|(_, o)| o.species == SP_PLANT).count(), 18);
        // Structures: house 6 + shed 3 + fence 4 + wall 1 + barn 6 + well 4
        // + hearth 2 + hall 6 + school 6 + pasture posts 4 parcels.
        assert_eq!(w.parcels().len(), 47);
        let path_cell = w.cells().iter().find(|(_, c)| c.gx == 2 && c.gz == 5).unwrap().1;
        assert_eq!(path_cell.material, MAT_PATH);
        assert_eq!(w.organisms().iter().filter(|(_, o)| o.species == SP_GRAZER).count(), 4);
    }

    #[test]
    fn scenario_loader_rejects_bad_data() {
        assert!(World::from_scenario_json("not json").is_err());
        assert!(World::from_scenario_json(r#"{"heights":[[1.0,1.0],[0.5]]}"#).is_err(), "ragged heights accepted");
        assert!(World::from_scenario_json(r#"{"heights":[[1.0]],"material":"unobtanium"}"#).is_err());
        assert!(World::from_scenario_json(r#"{"heights":[[1.0]],"water":[{"gx":9,"gz":9,"amount":1.0}]}"#).is_err());
        assert!(World::from_scenario_json(r#"{"heights":[[1.0]],"agents":[{"gx":0,"gz":0,"hunger":1.0,"health":1.0,"knows":["flying"]}]}"#).is_err());
        assert!(World::from_scenario_json(r#"{"heights":[[1.0]],"structures":[{"gx":0,"gz":0,"kind":"megastructure"}]}"#).is_err());
    }

    #[test]
    fn village_testbed_runs_and_tells_a_story() {
        let scenario = r#"{
          "seed": 42,
          "heights": [
            [2.0,1.8,1.6,1.4,1.2],
            [1.8,1.6,1.4,1.2,1.0],
            [1.6,1.4,1.2,1.0,0.8],
            [1.4,1.2,1.0,0.8,0.6],
            [1.2,1.0,0.8,0.6,0.4]
          ],
          "water": [{"gx":4,"gz":4,"amount":1.5},{"gx":0,"gz":0,"amount":1.0}],
          "pollution": [{"gx":0,"gz":1,"amount":2.0}],
          "plants": [
            {"gx":1,"gz":1,"biomass":2.5,"energy":0.8},
            {"gx":3,"gz":3,"biomass":2.0,"energy":0.6},
            {"gx":2,"gz":2,"biomass":1.5,"energy":0.5}
          ],
          "grazers": [{"gx":3,"gz":2,"biomass":2.0,"energy":0.6}],
          "agents": [
            {"gx":1,"gz":2,"hunger":25.0,"health":85.0,"food":10.0,"goods":4.0,"knows":["tool"]},
            {"gx":2,"gz":3,"hunger":40.0,"health":80.0,"food":8.0,"goods":1.0,"knows":[]}
          ]
        }"#;
        let mut w = World::from_scenario_json(scenario).unwrap();
        for _ in 0..150 { w.tick_all(1.0); }
        let diary: Vec<&str> = w.events.events.values().map(|e| e.kind.as_str()).collect();
        // Threshold lowered 30 -> 10 (2026-12-15): the old count was
        // inflated by the dig-forever fallback (a dig event every other
        // tick). With satiation-paced digging the diary holds only
        // genuine story beats (learn/invention/build/birth/...).
        assert!(diary.len() > 10, "diary too thin after 150 ticks: {} events", diary.len());
        assert!(diary.iter().any(|k| *k == "learn" || *k == "invention"),
            "no knowledge spread in diary: {:?}", diary);
        let pond = w.cells().iter().find(|(_, c)| c.gx == 4 && c.gz == 4).unwrap().1;
        assert!(pond.pollution > 0.002, "pollution never reached the pond cell: {:?}", pond);
        assert!(!w.organisms().iter().filter(|(_, o)| o.species == SP_PLANT).collect::<Vec<_>>().is_empty()
            || diary.iter().any(|k| *k == "birth"),
            "no living plant and no births after 150 ticks");
        assert!(!w.agents().is_empty(), "all villagers died in the testbed");
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1, "village state did not round-trip");
        println!("diary kinds after 150 ticks: {:?}", {
            let mut kinds: Vec<&str> = diary.clone();
            kinds.sort();
            kinds.dedup();
            kinds
        });
    }

    #[test]
    fn basins_group_cells_by_outlet_with_accumulation() {
        let mut w = World::new(61);
        let heights = [3.0, 2.2, 1.4, 0.6, 0.2, -0.2];
        let mut ids = Vec::new();
        for (gx, h) in heights.iter().enumerate() {
            ids.push(w.spawn_cell(gx as i32, 0, *h, MAT_DIRT));
        }
        w.add_water(ids[0], 1.0).unwrap();
        let sinks = w.basin_sinks();
        assert!(sinks.values().all(|sk| *sk == (5, 0)), "not one basin: {:?}", sinks);
        let totals = w.basin_totals();
        assert_eq!(totals.len(), 1);
        assert_eq!(totals[0].sink, (5, 0));
        assert_eq!(totals[0].cells, 6);
        assert!((totals[0].water - 1.0).abs() < 1e-12);
        let acc = w.flow_accumulation();
        assert_eq!(acc[&(5, 0)], 6, "sink should accumulate the whole row");
        assert_eq!(acc[&(0, 0)], 1);

        let mut w2 = World::new(62);
        for (gx, h) in [1.0f64, 2.0, 1.0].iter().enumerate() {
            w2.spawn_cell(gx as i32, 0, *h, MAT_DIRT);
        }
        let totals2 = w2.basin_totals();
        assert_eq!(totals2.len(), 2, "expected two basins: {:?}", totals2);
    }

    #[test]
    fn undo_redo_dig_pour_and_spoil() {
        let (mut w, ids) = cell_world();
        assert!(!w.can_undo() && !w.can_redo());
        assert!(w.undo().is_err());
        w.dig(ids[1], 0.4).unwrap();
        assert!((w.cell(ids[1]).unwrap().ground_h - 0.6).abs() < 1e-12);
        assert_eq!(w.undo().unwrap(), "dig");
        assert!((w.cell(ids[1]).unwrap().ground_h - 1.0).abs() < 1e-12);
        assert_eq!(w.redo().unwrap(), "dig");
        assert!((w.cell(ids[1]).unwrap().ground_h - 0.6).abs() < 1e-12);

        w.add_water(ids[0], 0.5).unwrap();
        assert!((w.cell(ids[0]).unwrap().water - 0.5).abs() < 1e-12);
        w.undo().unwrap();
        assert_eq!(w.cell(ids[0]).unwrap().water, 0.0);

        let dirt = Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.9);
        let spoil = w.dig_and_spoil(ids[2], 0.27, dirt).unwrap();
        assert_eq!(spoil.len(), 10);
        w.undo().unwrap();
        assert_eq!(w.parcels().len(), 0, "undo left spoil parcels behind");
        assert!((w.cell(ids[2]).unwrap().ground_h - 1.0).abs() < 1e-12);
        w.redo().unwrap();
        assert_eq!(w.parcels().len(), 10, "redo did not respawn spoil");
        assert!((w.cell(ids[2]).unwrap().ground_h - 0.73).abs() < 1e-12);
    }

    #[test]
    fn sparse_flow_skips_dry_land() {
        let mut w = World::new(71);
        let mut centre = EntityId(0);
        for gz in 0..120 {
            for gx in 0..120 {
                let id = w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
                if gx == 60 && gz == 60 { centre = id; }
            }
        }
        w.add_water(centre, 1.0).unwrap();
        let t0 = std::time::Instant::now();
        for _ in 0..50 { w.flow_water(1.0); }
        let elapsed = t0.elapsed();
        let total: f64 = w.cells().iter().map(|(_, c)| c.water).sum();
        assert!((total - 1.0).abs() < 1e-6, "sparse flow lost water: {}", total);
        let spread = w.cells().iter().filter(|(_, c)| c.water > 0.001).count();
        assert!(spread > 10, "water never spread: {} wet cells", spread);
        // Generous bound: guards against order-of-magnitude regressions
        // (measured ~2.9 s unloaded), not machine speed — a tight wall-clock
        // bound flakes under parallel test load. See PLAN section 2.
        assert!(elapsed.as_secs() < 30, "sparse flow too slow on dry map: {:?}", elapsed);
        println!("sparse flow: 14400 cells, elapsed {:?}", elapsed);
    }

    #[test]
    fn replay_is_deterministic_in_process() {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../data/minimal.json"))
            .expect("minimal.json missing");
        let build = |text: &str| {
            let mut w = World::from_scenario_json(text).expect("scenario");
            w.weather_scrub(0.0, 0.5).expect("scrub");
            w.undo().expect("undo");
            for _ in 0..5 { w.tick_all(0.016); }
            w.to_json()
        };
        let a = build(&text);
        let b = build(&text);
        assert_eq!(a, b, "in-process replay diverged");
    }

    #[test]
    fn species_data_overrides_growth_rate() {
        let grow_with = |assim: f64| -> f64 {
            let mut w = World::new(5);
            if assim != 0.12 {
                w.load_species_json(&format!(
                                    r#"{{"species":[{{"id":0,"name":"test","assim_rate":{}}} ]}}"#, assim)).unwrap();
            }
            let cid = w.spawn_cell(0, 0, 1.0, MAT_DIRT);
            w.add_water(cid, 3.0).unwrap();
            let p = w.spawn_organism(cid, SP_PLANT, 1.0, 0.3).unwrap();
            for _ in 0..20 { w.tick_biology(1.0); }
            w.organism(p).map(|o| o.biomass).unwrap_or(0.0)
        };
        let base = grow_with(0.12);
        let doubled = grow_with(0.24);
        assert!(doubled > base + 0.3,
            "species JSON override had no effect: base={:.3} doubled={:.3}", base, doubled);
    }

    #[test]
    fn shipped_species_file_loads() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../data/species.json");
        let text = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("{}: {}", path.display(), e));
        let mut w = World::new(9);
        w.load_species_json(&text).unwrap();
        let insect = w.species_def(SP_INSECT);
        assert_eq!(insect.carrying_capacity, 100.0);
        assert_eq!(insect.diet, 2);
    }

    fn cohort_cell(w: &mut World) -> (EntityId, EntityId) {
        let cid = w.spawn_cell(0, 0, 1.0, MAT_DIRT);
        w.add_water(cid, 1.0).unwrap();
        let mut c = w.cell(cid).unwrap();
        c.detritus = 2.0;
        w.set_cell(cid, c);
        let cohort = w.spawn_cohort(cid, SP_INSECT, 10.0).unwrap();
        (cid, cohort)
    }

    #[test]
    fn cohort_grows_toward_cap_and_grazer_suppresses() {
        let mut w = World::new(81);
        let (cid, cohort) = cohort_cell(&mut w);
        for _ in 0..200 { w.tick_cohorts(1.0); }
        let grown = w.cohort(cohort).map(|c| c.count).unwrap_or(0.0);
        assert!(grown > 70.0 && grown <= 100.1, "cohort did not grow to cap: {}", grown);
        // A grazer on the same cell eats the cohort down.
        w.spawn_organism(cid, SP_GRAZER, 5.0, 0.6).unwrap();
        for _ in 0..30 { w.tick_cohorts(1.0); }
        let after = w.cohort(cohort).map(|c| c.count).unwrap_or(0.0);
        assert!(after < grown - 5.0, "grazer never thinned cohort: {} -> {}", grown, after);
    }

    #[test]
    fn cohort_starves_without_detritus() {
        let mut w = World::new(83);
        let cid = w.spawn_cell(0, 0, 1.0, MAT_DIRT);
        w.add_water(cid, 1.0).unwrap();
        let cohort = w.spawn_cohort(cid, SP_INSECT, 5.0).unwrap();
        for _ in 0..700 { w.tick_cohorts(1.0); }
        assert!(w.cohort(cohort).is_none(), "starving cohort should die out");
        assert!(w.events.events.values().any(|e| e.kind == "death" && e.text.contains("cohort")));
    }

    #[test]
    fn teaching_builds_trust_between_villagers() {
        let (mut w, ids) = cell_world();
        let teacher = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        let pupil = w.spawn_agent(ids[1], 5.0, 80.0).unwrap();
        let mut ta = w.agent(teacher).unwrap();
        ta.knows = KNOW_TOOL;
        ta.know_used[1] = 0;
        ta.food = 5.0;
        w.set_agent(teacher, ta);
        let mut pb = w.agent(pupil).unwrap();
        pb.food = 5.0;
        w.set_agent(pupil, pb);
        for _ in 0..30 { w.tick_agents(1.0); }
        assert!(w.agent(pupil).unwrap().knows & KNOW_TOOL != 0, "pupil never learned");
        let pupil_trust = w.trust_toward(pupil, teacher.0);
        assert!(pupil_trust > 0.1, "pupil trust in teacher too low: {}", pupil_trust);
        // Relations survive save/load.
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert!((r.trust_toward(pupil, teacher.0) - pupil_trust).abs() < 1e-9);
    }

    #[test]
    fn hungry_villager_receives_shared_food() {
        let (mut w, ids) = cell_world();
        let donor = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let hungry = w.spawn_agent(ids[1], 80.0, 80.0).unwrap();
        let mut d = w.agent(donor).unwrap();
        d.food = 5.0;
        w.set_agent(donor, d);
        for _ in 0..20 { w.tick_agents(1.0); }
        let h = w.agent(hungry).expect("hungry villager died despite donor");
        assert!(h.hunger < 70.0, "shared food never eaten: hunger {}", h.hunger);
        assert!(w.agent(donor).unwrap().food < 5.0, "donor never shared");
    }

    #[test]
    fn fed_pair_has_baby_starving_pair_does_not() {
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let b = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        for id in [a, b] {
            let mut ag = w.agent(id).unwrap();
            ag.food = 3.0;
            w.set_agent(id, ag);
        }
        // A plant on the home cell keeps the family fed while they try.
        w.add_water(ids[1], 2.0).unwrap();
        w.spawn_organism(ids[1], SP_PLANT, 3.0, 0.9).unwrap();
        for _ in 0..120 { w.tick_agents(1.0); }
        assert!(w.agents().len() >= 3, "no baby born to fed pair (agents={})", w.agents().len());
        assert!(w.events.events.values().any(|e| e.kind == "birth"));

        let (mut w2, ids2) = cell_world();
        w2.spawn_agent(ids2[1], 95.0, 50.0).unwrap();
        w2.spawn_agent(ids2[1], 95.0, 50.0).unwrap();
        for _ in 0..10 { w2.tick_agents(1.0); }
        assert_eq!(w2.agents().len(), 2, "starving pair reproduced");
    }

    #[test]
    fn editor_ops_are_validated_and_undoable() {
        let (mut w, ids) = cell_world();
        // raise / undo / redo
        w.raise_cell(ids[1], 0.5).unwrap();
        assert!((w.cell(ids[1]).unwrap().ground_h - 1.5).abs() < 1e-12);
        assert_eq!(w.undo().unwrap(), "raise");
        assert!((w.cell(ids[1]).unwrap().ground_h - 1.0).abs() < 1e-12);
        assert_eq!(w.redo().unwrap(), "raise");
        assert!((w.cell(ids[1]).unwrap().ground_h - 1.5).abs() < 1e-12);

        // flatten a whole row, then undo restores each cell
        let changed = w.flatten_area(1, 0, 1, 0.8).unwrap();
        assert_eq!(changed, 3);
        assert!(w.cells().iter().all(|(_, c)| (c.ground_h - 0.8).abs() < 1e-12));
        w.undo().unwrap();
        assert!((w.cell(ids[0]).unwrap().ground_h - 1.0).abs() < 1e-12);

        // paint material (and reject bad ids)
        w.paint_material(ids[2], MAT_CLAY).unwrap();
        assert_eq!(w.cell(ids[2]).unwrap().material, MAT_CLAY);
        assert!(w.paint_material(ids[2], 99).is_err());
        w.undo().unwrap();
        assert_eq!(w.cell(ids[2]).unwrap().material, MAT_DIRT);

        // smooth: middle cell rises toward neighbours after a spike
        w.raise_cell(ids[1], 2.0).unwrap();
        let spiked = w.cell(ids[1]).unwrap().ground_h;
        w.smooth_area(1, 0, 1).unwrap();
        assert!(w.cell(ids[1]).unwrap().ground_h < spiked);
        w.undo().unwrap();
        assert!((w.cell(ids[1]).unwrap().ground_h - spiked).abs() < 1e-12);

        // placement validity: overlap and buried are refused
        let plank = Parcel::box_([0.4, 0.4, 0.4], 1.0, 0.8);
        // Cell 1 was raised to 3.5 by the smooth test's undo: place on top.
        let placed = w.place_parcel([1.0, 3.7, 0.0], QUAT_IDENTITY, plank).unwrap();
        assert!(w.place_parcel([1.0, 3.7, 0.0], QUAT_IDENTITY, plank).is_err(), "overlap accepted");
        assert!(w.place_parcel([1.0, -10.0, 0.0], QUAT_IDENTITY, plank).is_err(), "buried parcel accepted");
        assert!(w.place_parcel([99.0, 1.4, 0.0], QUAT_IDENTITY, plank).is_err(), "off-map parcel accepted");

        // move + undo, delete + undo
        w.move_parcel(placed, [2.0, 1.2, 0.0]).unwrap();
        assert!((w.position(placed).unwrap()[0] - 2.0).abs() < 1e-12);
        w.undo().unwrap();
        assert!((w.position(placed).unwrap()[0] - 1.0).abs() < 1e-12);
        w.delete_parcel(placed).unwrap();
        assert!(w.position(placed).is_none());
        w.undo().unwrap();
        assert_eq!(w.parcels().len(), 1, "deleted parcel not restored by undo");
    }

    #[test]
    fn magic_thermal_bridge_spends_flux_and_refuses_when_short() {
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let plant = w.spawn_organism(ids[1], SP_PLANT, 1.0, 0.3).unwrap();
        let heat = w.cast_thermal(agent, ids[1], 2.0).unwrap();
        assert!(heat > 1.5, "cell barely heated: {}", heat);
        assert!((w.agent(agent).unwrap().flux - 8.0).abs() < 1e-9);
        assert!(w.cast_thermal(agent, ids[1], 99.0).is_err());
        assert!((w.agent(agent).unwrap().flux - 8.0).abs() < 1e-9);
        assert!((w.cell(ids[1]).unwrap().heat - heat).abs() < 1e-12);
        w.tick_fire(1.0);
        assert!(w.organism(plant).is_none(), "plant survived magic-scorched cell");
        assert!(w.events.events.values().any(|e| e.kind == "magic_thermal"));
    }

    #[test]
    fn fire_injures_agent_and_herbal_rest_heals() {
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let mut a = w.agent(agent).unwrap();
        a.knows = KNOW_HERBAL;
        a.know_used[2] = 0;
        a.food = 5.0;
        w.set_agent(agent, a);
        let mut c = w.cell(ids[1]).unwrap();
        c.heat = 2.0;
        w.set_cell(ids[1], c);
        w.tick_fire(1.0);
        w.tick_fire(1.0);
        let injured = w.agent(agent).expect("agent died from one scorch").injury;
        assert!(injured > 0.3, "agent not injured by hot cell: {}", injured);
        for _ in 0..10 { w.tick_agents(1.0); }
        let healed = w.agent(agent).unwrap();
        assert!(healed.injury < injured - 0.2,
            "injury did not heal: {} -> {}", injured, healed.injury);
    }

    #[test]
    fn trader_sells_surplus_at_market() {
        let (mut w, ids) = cell_world();
        let mid = w.spawn_market(ids[1]).unwrap();
        let trader = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        w.set_job(trader, JOB_TRADER).unwrap();
        let mut a = w.agent(trader).unwrap();
        a.goods = 6.0;
        w.set_agent(trader, a);
        for _ in 0..10 { w.tick_agents(1.0); }
        let t = w.agent(trader).unwrap();
        assert!(t.coins > 0.0, "trader earned no coins: {}", t.coins);
        assert!(t.goods < 6.0, "trader kept all goods: {}", t.goods);
        let m = w.market(mid).unwrap();
        assert!(m.goods_stock > 0.0, "market stock stayed empty");
        assert!(w.events.events.values().any(|e| e.kind == "market_sale"));
        // Market + coins survive save/load.
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.market(mid), Some(m));
    }

    #[test]
    fn farmer_builder_and_herbalist_jobs_do_their_work() {
        // Farmer: fed farmer harvests surplus into food.
        let (mut w, ids) = cell_world();
        let farmer = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        w.set_job(farmer, JOB_FARMER).unwrap();
        w.spawn_organism(ids[1], SP_PLANT, 5.0, 1.5).unwrap();
        for _ in 0..10 { w.tick_agents(1.0); }
        assert!(w.agent(farmer).unwrap().food > 0.5, "farmer gathered no food");

        // Builder: builds at 3 goods (general worker needs 5).
        let (mut w2, ids2) = cell_world();
        let builder = w2.spawn_agent(ids2[1], 10.0, 90.0).unwrap();
        w2.set_job(builder, JOB_BUILDER).unwrap();
        let mut b = w2.agent(builder).unwrap();
        b.goods = 3.5;
        w2.set_agent(builder, b);
        for _ in 0..3 { w2.tick_agents(1.0); }
        assert!(!w2.parcels().is_empty(), "builder built nothing with 3.5 goods");

        // Herbalist: treats a burned neighbour.
        let (mut w3, ids3) = cell_world();
        let patient = w3.spawn_agent(ids3[1], 10.0, 80.0).unwrap();
        let healer = w3.spawn_agent(ids3[1], 10.0, 80.0).unwrap();
        w3.set_job(healer, JOB_HERBALIST).unwrap();
        let mut h = w3.agent(healer).unwrap();
        h.knows = KNOW_HERBAL;
        h.know_used[2] = 0;
        h.food = 5.0;
        w3.set_agent(healer, h);
        w3.injure(patient, "burn", 0.6).unwrap();
        for _ in 0..5 { w3.tick_agents(1.0); }
        let p = w3.agent(patient).unwrap();
        assert!(p.burn < 0.45, "herbalist treatment never reached patient: burn {}", p.burn);
    }

    #[test]
    fn detailed_injuries_persist_and_heal_at_different_rates() {
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let mut a = w.agent(agent).unwrap();
        a.knows = KNOW_HERBAL;
        a.know_used[2] = 0;
        a.food = 10.0;
        a.burn = 0.6; a.cut = 0.5; a.fracture = 0.5; a.ill = 0.5;
        recompute_injury(&mut a);
        w.set_agent(agent, a);
        assert!(w.agent(agent).unwrap().injury > 0.5);
        // Every detailed field round-trips bit-exact.
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        let ra = r.agent(agent).unwrap();
        assert_eq!((ra.burn, ra.cut, ra.fracture, ra.ill, ra.injury), (0.6, 0.5, 0.5, 0.5, 0.6));
        // Herbal rest: burns mend fast, fractures lag.
        for _ in 0..10 { w.tick_agents(1.0); }
        let healed = w.agent(agent).unwrap();
        assert!(healed.burn < 0.1, "burn did not mend: {}", healed.burn);
        assert!(healed.fracture > 0.15, "fracture healed as fast as a burn: {}", healed.fracture);
        // injure() validates kind and amount.
        assert!(w.injure(agent, "curse", 0.2).is_err());
        assert!(w.injure(agent, "cut", 0.0).is_err());
        assert!(w.injure(agent, "cut", 0.3).is_ok());
        assert!(w.agent(agent).unwrap().cut > 0.2);
    }

    #[test]
    fn children_do_not_work_and_birth_records_parents() {
        // A lone child: no building/working, but ages; grown, it builds.
        let (mut w, ids) = cell_world();
        let child = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let mut c = w.agent(child).unwrap();
        c.age = 0.0;
        c.goods = 10.0;
        w.set_agent(child, c);
        for _ in 0..10 { w.tick_agents(1.0); }
        let c1 = w.agent(child).unwrap();
        assert!((c1.age - 10.0).abs() < 1e-9, "child did not age: {}", c1.age);
        assert_eq!(c1.goods, 10.0, "child worked: goods changed");
        assert!(w.parcels().is_empty(), "child built something");
        let mut c2 = w.agent(child).unwrap();
        c2.age = ADULT_AGE;
        w.set_agent(child, c2);
        w.tick_agents(1.0);
        assert!(!w.parcels().is_empty(), "grown villager did not build");

        // Birth records both parents on the baby.
        let (mut w2, ids2) = cell_world();
        let a = w2.spawn_agent(ids2[1], 10.0, 80.0).unwrap();
        let b = w2.spawn_agent(ids2[1], 10.0, 80.0).unwrap();
        for id in [a, b] {
            let mut ag = w2.agent(id).unwrap();
            ag.food = 3.0;
            w2.set_agent(id, ag);
        }
        w2.add_water(ids2[1], 2.0).unwrap();
        w2.spawn_organism(ids2[1], SP_PLANT, 3.0, 0.9).unwrap();
        for _ in 0..300 {
            if w2.agents().len() >= 3 { break; }
            w2.tick_agents(1.0);
        }
        let baby = w2.agents().iter().find(|(_, ag)| ag.mother != u64::MAX)
            .map(|(id, _)| *id).expect("no baby with recorded parents");
        let bb = w2.agent(baby).unwrap();
        assert_eq!((bb.mother, bb.father), (a.0, b.0), "baby parents wrong");
        assert!(bb.age < ADULT_AGE, "baby spawned adult-sized");
    }

    #[test]
    fn magic_all_aspects_bridge_and_refuse_before_spending() {
        let (mut w, ids) = cell_world();
        let caster = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let flux = |w: &World| w.agent(caster).unwrap().flux;
        // growth: wet planted cell
        w.add_water(ids[1], 1.0).unwrap();
        let plant = w.spawn_organism(ids[1], SP_PLANT, 1.0, 0.3).unwrap();
        let gain = w.cast_growth(caster, ids[1], 2.0).unwrap();
        assert!((gain - 1.0).abs() < 1e-9, "growth gain {}", gain);
        assert!(w.organism(plant).unwrap().biomass > 1.9, "plant not fed by growth cast");
        assert!((flux(&w) - 8.0).abs() < 1e-9);
        // refusal spends nothing: dry cell, and insufficient flux
        let before = flux(&w);
        assert!(w.cast_growth(caster, ids[0], 1.0).is_err());
        assert!(w.cast_spell("growth", caster, ids[1], 99.0, [0.0, 0.0, 0.0]).is_err());
        assert!(w.cast_spell("bogus", caster, ids[1], 1.0, [0.0, 0.0, 0.0]).is_err());
        assert_eq!(flux(&w), before, "refused cast spent flux");
        // kinetic: parcel shoved + impulse recorded; fixed refuses free
        let parcel = w.spawn_parcel([1.0, 1.3, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
        let speed = w.cast_kinetic(caster, parcel, [1.0, 0.0, 0.0], 2.0).unwrap();
        assert!(speed > 0.5, "kinetic speed {}", speed);
        assert!(w.position(parcel).unwrap()[0] > 1.03, "kinetic pose nudge missing");
        let imps = w.take_impulses();
        assert_eq!(imps.len(), 1, "impulse missing");
        assert_eq!(imps[0].0, parcel);
        assert!((imps[0].1.vx - speed).abs() < 1e-9 && imps[0].1.vy == 0.0 && imps[0].1.vz == 0.0);
        assert!(w.take_impulses().is_empty(), "impulse not drained");
        let mut fixed_p = Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.9);
        fixed_p.fixed = true;
        let fixed_id = w.spawn_parcel([2.0, 1.3, 0.0], fixed_p);
        let before = flux(&w);
        assert!(w.cast_kinetic(caster, fixed_id, [1.0, 0.0, 0.0], 1.0).is_err());
        assert_eq!(flux(&w), before);
        // vital: heal a hurt neighbour
        let target = w.spawn_agent(ids[1], 10.0, 50.0).unwrap();
        w.injure(target, "burn", 0.4).unwrap();
        let healed = w.cast_vital(caster, target, 2.0).unwrap();
        assert!((healed - 10.0).abs() < 1e-9, "vital healed {}", healed);
        assert!(w.agent(target).unwrap().burn < 0.4);
        // earth + light, dispatched
        let h = w.cast_spell("earth", caster, ids[2], 2.0, [1.0, 0.0, 0.0]).unwrap();
        assert!((h - 1.1).abs() < 1e-9, "earth raised to {}", h);
        let glow = w.cast_spell("light", caster, ids[2], 1.0, [0.0, 0.0, 0.0]).unwrap();
        assert!((glow - 2.0).abs() < 1e-9);
        w.tick_terrain(1.0);
        assert!(w.cell(ids[2]).unwrap().glow < 2.0, "glow did not fade");
        assert!(w.events.events.values().any(|e| e.kind == "magic_kinetic"));
        assert!(w.events.events.values().any(|e| e.kind == "magic_growth"));
    }

    #[test]
    fn grains_chunk_roundtrip_conserves_mass_and_merges() {
        let (mut w, ids) = cell_world();
        let mut chunk = Parcel::box_([0.4, 0.4, 0.4], 8.0, 0.8);
        chunk.fuel = 2.0;
        let pid = w.spawn_parcel([1.0, 1.2, 0.0], chunk);
        let gid = w.chunk_to_grains(pid, 0.05).unwrap();
        assert!(w.parcel(pid).is_none(), "chunk still exists after crumbling");
        let pile = w.grain_pile(gid).unwrap();
        assert_eq!(pile.mass, 8.0, "mass not conserved crumbling");
        assert!(pile.grain_count > 120.0 && pile.grain_count < 125.0,
            "grain count {} (0.064 m3 / 0.05 m grains ~= 122)", pile.grain_count);
        assert!((pile.fuel_density - 0.25).abs() < 1e-12);
        // solidify back at template density: mass exact, size scaled
        let cid = w.grains_to_chunk(gid, Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.8)).unwrap();
        let back = w.parcel(cid).unwrap();
        assert_eq!(back.mass, 8.0);
        assert!((back.size[0] - 0.4 * 4.0f64.cbrt()).abs() < 1e-9, "scaled size {}", back.size[0]);
        assert!((back.fuel - 2.0).abs() < 1e-9);
        // fixed structures refuse to crumble
        let mut fp = Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.9);
        fp.fixed = true;
        let fid = w.spawn_parcel([0.0, 1.2, 0.0], fp);
        assert!(w.chunk_to_grains(fid, 0.05).is_err());
        // merge same-size piles; different sizes refuse
        let pa = w.spawn_grain_pile([0.0, 1.1, 0.0], 2.0, 0.05, 0.0).unwrap();
        let pb = w.spawn_grain_pile([2.0, 1.1, 0.0], 6.0, 0.05, 0.5).unwrap();
        let pc = w.spawn_grain_pile([0.0, 1.1, 1.0], 1.0, 0.1, 0.0).unwrap();
        assert!(w.merge_grain_piles(pa, pc).is_err(), "merged different grain sizes");
        let merged = w.merge_grain_piles(pa, pb).unwrap();
        let mp = w.grain_pile(merged).unwrap();
        assert_eq!(mp.mass, 8.0);
        assert!((mp.fuel_density - 0.375).abs() < 1e-12);
        assert!((w.position(merged).unwrap()[0] - 1.5).abs() < 1e-12);
        // piles survive save/load bit-exact
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        assert_eq!(r.grain_pile(merged), Some(mp));
        let _ = ids;
    }

    #[test]
    fn editor_commands_run_validate_and_undo() {
        let (mut w, ids) = cell_world();
        let agent = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        assert!(apply_editor_command(&mut w, "raise 1 0 0.5").unwrap().starts_with("ok"));
        assert!((w.cell(ids[1]).unwrap().ground_h - 1.5).abs() < 1e-12);
        apply_editor_command(&mut w, "paint 1 0 sand").unwrap();
        assert_eq!(w.cell(ids[1]).unwrap().material, MAT_SAND);
        apply_editor_command(&mut w, "water 2 0 0.4").unwrap();
        assert!((w.cell(ids[2]).unwrap().water - 0.4).abs() < 1e-12);
        let placed = apply_editor_command(&mut w, "place 1 0 1.0 0.3").unwrap();
        assert_eq!(w.parcels().len(), 1);
        let pid: u64 = placed.rsplit(' ').next().unwrap().parse().unwrap();
        apply_editor_command(&mut w, "undo").unwrap();
        assert!(w.parcels().is_empty(), "editor undo left the parcel");
        apply_editor_command(&mut w, "redo").unwrap();
        assert_eq!(w.parcels().len(), 1);
        // Rotated placement (yaw degrees, optional last argument).
        let rot_out = apply_editor_command(&mut w, "place 2 0 1.0 0.0 90").unwrap();
        let rot_pid: u64 = rot_out.rsplit(' ').next().unwrap().parse().unwrap();
        let q = w.rotation(EntityId(rot_pid)).unwrap();
        assert!((q[0] - 0.7071067811865476).abs() < 1e-9 && (q[2] - 0.7071067811865476).abs() < 1e-9,
            "yaw 90 quat wrong: {:?}", q);
        apply_editor_command(&mut w, "undo").unwrap();
        // Redo respawns under a fresh Flecs id (transaction semantics):
        // the parcel is back, the old handle is not reused.
        assert_ne!(w.parcels()[0].0.0, pid);
        apply_editor_command(&mut w, &format!("job {} farmer", agent.0)).unwrap();
        assert_eq!(w.agent(agent).unwrap().job, JOB_FARMER);
        apply_editor_command(&mut w, "market 1 0").unwrap();
        assert_eq!(w.markets().len(), 1);
        apply_editor_command(&mut w, "grain 0 0 2 0.05").unwrap();
        assert_eq!(w.grain_piles().len(), 1);
        apply_editor_command(&mut w, &format!("cast thermal {} {} 1", agent.0, ids[1].0)).unwrap();
        assert!((w.agent(agent).unwrap().flux - 9.0).abs() < 1e-9);
        apply_editor_command(&mut w, "tick 2").unwrap();
        assert_eq!(w.clock.tick, 2);
        let stats = apply_editor_command(&mut w, "stats").unwrap();
        assert!(stats.contains("cells=3") && stats.contains("grain_piles=1"), "stats: {}", stats);
        assert!(apply_editor_command(&mut w, "frobnicate 1 2").is_err());
        assert!(apply_editor_command(&mut w, "raise 1").is_err());
        assert!(apply_editor_command(&mut w, "raise 99 0 1").is_err());
        assert!(EDITOR_HELP.contains("placebox"));
    }

    #[test]
    fn rust_evaporation_materials_and_resonance() {
        // Rust: wet iron oxidizes, mass conserved inside the parcel.
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 1.0).unwrap();
        let mut iron_p = Parcel::box_([0.3, 0.3, 0.3], 2.0, 0.8);
        iron_p.iron = 1.0;
        let pid = w.spawn_parcel([1.0, 1.2, 0.0], iron_p);
        for _ in 0..300 { w.tick_rust(1.0); }
        let p = w.parcel(pid).unwrap();
        assert!(p.rust > 0.2, "iron never rusted wet: rust={}", p.rust);
        assert!((p.iron + p.rust - 1.0).abs() < 1e-9, "iron+rust not conserved");
        assert!(w.events.events.values().any(|e| e.kind == "rusted"));
        // Evaporation: heat boils water off, both decrease together.
        let mut w2 = World::new(3);
        let cid = w2.spawn_cell(0, 0, 1.0, MAT_DIRT);
        w2.add_water(cid, 1.0).unwrap();
        let mut c = w2.cell(cid).unwrap();
        c.heat = 4.0;
        w2.set_cell(cid, c);
        w2.tick_fire(1.0);
        let c2 = w2.cell(cid).unwrap();
        assert!(c2.water < 1.0, "water did not evaporate: {}", c2.water);
        assert!(c2.heat < 4.0, "heat not consumed by evaporation: {}", c2.heat);
        // Materials table drives slope stability + thermal resonance.
        let (mut w3, ids3) = cell_world();
        w3.load_materials_json(r#"{"materials":[{"id":0,"stable_slope":99.0,"resonance":0.5}]}"#).unwrap();
        let mut ch = w3.cell(ids3[0]).unwrap();
        ch.ground_h = 3.0;
        w3.set_cell(ids3[0], ch);
        w3.check_slope_failures();
        assert_eq!(w3.cell(ids3[0]).unwrap().ground_h, 3.0, "stable_slope override ignored");
        let caster = w3.spawn_agent(ids3[1], 10.0, 80.0).unwrap();
        let heat = w3.cast_thermal(caster, ids3[0], 1.0).unwrap();
        assert!(heat > 1.4, "resonance 0.5 should boost heat past 1.4, got {}", heat);
    }

    #[test]
    fn terrain_env_snapshot_pollution_and_asset_registration() {
        let (mut w, ids) = cell_world();
        let out = apply_editor_command(&mut w, "set_pollution 0 0 0.75").expect("set_pollution accepted");
        assert!(out.contains("pollution set"), "unexpected: {}", out);
        apply_editor_command(&mut w, "climate 0 0 5.5 31").expect("climate accepted");
        let (_, cell_ent) = w.cell_at(0, 0).expect("cell (0,0) present");
        assert!((cell_ent.pollution - 0.75).abs() < 1e-9, "pollution {} != 0.75", cell_ent.pollution);
        assert!((cell_ent.ph - 5.5).abs() < 1e-9, "ph {} != 5.5", cell_ent.ph);
        assert!((cell_ent.temp_c - 31.0).abs() < 1e-9, "temp {} != 31", cell_ent.temp_c);
        // register_asset persists through save/load with its class.
        apply_editor_command(&mut w, "register_asset id=fbx_probe class=fbx path=C:/tmp/probe.fbx").expect("register_asset accepted");
        let saved = w.to_json();
        let w2 = World::from_json(&saved).expect("save loads");
        let asset = w2.assets.iter().find(|a| a.type_id == "fbx_probe").expect("registered asset lost in round-trip");
        assert!(asset.authored && asset.model_class == "fbx" && asset.model_path.contains("probe.fbx"), "asset mismatch: {:?}", asset);
        let _ = ids;
    }

    #[test]
    fn egg_layer_lays_eggs_that_hatch() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 3.0).unwrap();
        w.spawn_organism(ids[1], SP_GRASS, 3.0, 0.9).unwrap();
        // Beetle well above breed thresholds lays an egg instead of a
        // live birth; the egg hatches into a beetle ~50 ticks later.
        let beetle = w.spawn_organism(ids[1], SP_BEETLE, 2.0, 1.2).unwrap();
        let mut laid = false;
        for _ in 0..10 {
            w.tick_biology(1.0);
            if !w.egg_hatches.is_empty() { laid = true; break; }
        }
        assert!(laid, "egg-layer never laid eggs");
        assert!(w.organism(beetle).is_some(), "parent should survive laying");
        let before = w.organisms().iter().filter(|(_, o)| o.species == SP_BEETLE).count();
        let mut hatched = false;
        for _ in 0..120 {
            w.tick_biology(1.0);
            if w.organisms().iter().filter(|(_, o)| o.species == SP_BEETLE).count() > before
                || w.recent_events(500).iter().any(|e| e.kind == "hatch") { hatched = true; break; }
        }
        assert!(hatched, "egg never hatched into a beetle");
        assert!(w.recent_events(500).iter().any(|e| e.kind == "hatch"), "no hatch event");
        // Egg state round-trips through save/load with a pending egg.
        let (mut w2, ids2) = cell_world();
        w2.spawn_organism(ids2[1], SP_BIRD, 3.0, 1.5).unwrap();
        for _ in 0..10 { w2.tick_biology(1.0); if !w2.egg_hatches.is_empty() { break; } }
        assert!(!w2.egg_hatches.is_empty(), "bird never laid");
        let saved = w2.to_json();
        let w3 = World::from_json(&saved).expect("egg save loads");
        assert_eq!(w3.egg_hatches.len(), w2.egg_hatches.len(), "egg_hatches lost in round-trip");
    }

    #[test]
    fn predation_kills_prey_and_links_cause() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 3.0).unwrap();
        w.spawn_organism(ids[1], SP_PLANT, 3.0, 0.9).unwrap();
        let grazer = w.spawn_organism(ids[1], SP_GRAZER, 1.0, 0.3).unwrap();
        let pred = w.spawn_organism(ids[1], SP_PREDATOR, 1.2, 0.4).unwrap();
        for t in 0..60 {
            w.tick_biology(1.0);
            assert!(w.organism(pred).is_some(),
                "predator died at tick {} before killing grazer; grazer={:?} plant={:?}",
                t, w.organism(grazer), w.organism(w.organisms().iter().find(|(_, o)| o.species == SP_PLANT).map(|(i, _)| *i).unwrap_or(EntityId(0))));
            if w.organism(grazer).is_none() { break; }
        }
        assert!(w.organism(grazer).is_none(), "grazer survived 60 ticks of predation: {:?}", w.organism(grazer));
        let evs = w.recent_events(500);
        let pred_events: Vec<_> = evs.iter().filter(|e| e.kind == "predation").collect();
        assert!(!pred_events.is_empty(), "no predation events recorded");
        let linked = evs.iter().any(|e| e.kind == "death" && e.cause.is_some() && pred_events.iter().any(|p| Some(p.id) == e.cause));
        assert!(linked, "no death event causally linked to predation: {:?}", evs.iter().map(|e| (e.id, e.kind.as_str(), e.cause)).collect::<Vec<_>>());
    }

    #[test]
    fn biology_fungi_predator_movement_infection_senescence() {
        // Fungi decompose detritus into biomass/energy.
        let (mut w, ids) = cell_world();
        let mut c = w.cell(ids[1]).unwrap();
        c.detritus = 3.0;
        w.set_cell(ids[1], c);
        let fungi = w.spawn_organism(ids[1], SP_FUNGI, 0.5, 0.1).unwrap();
        for _ in 0..30 { w.tick_biology(1.0); }
        assert!(w.organism(fungi).is_some(), "fungi died on rich detritus");
        assert!(w.cell(ids[1]).unwrap().detritus < 3.0, "fungi never ate detritus");
        // Predator eats grazers.
        let (mut w2, ids2) = cell_world();
        let grazer = w2.spawn_organism(ids2[1], SP_GRAZER, 3.0, 1.0).unwrap();
        w2.spawn_organism(ids2[1], SP_PREDATOR, 2.0, 1.0).unwrap();
        for _ in 0..15 { w2.tick_biology(1.0); }
        let g = w2.organism(grazer);
        assert!(g.is_none() || g.unwrap().biomass < 3.0, "predator never bit the grazer");
        // Grazer wanders to plants on another cell when hungry.
        let (mut w3, ids3) = cell_world();
        let plant = w3.spawn_organism(ids3[2], SP_PLANT, 3.0, 0.9).unwrap();
        let walker = w3.spawn_organism(ids3[0], SP_GRAZER, 2.0, 0.5).unwrap();
        let mut reached = false;
        for _ in 0..60 {
            w3.tick_biology(1.0);
            if let (Some(g), Some(pl)) = (w3.organism(walker), w3.organism(plant)) {
                if g.cell == pl.cell { reached = true; break; }
            }
        }
        assert!(reached, "grazer never walked to the plants");
        // Infection rises in polluted ground.
        let (mut w4, ids4) = cell_world();
        w4.add_pollution(ids4[1], 2.0).unwrap();
        let sick_plant = w4.spawn_organism(ids4[1], SP_PLANT, 2.0, 0.6).unwrap();
        for _ in 0..40 { w4.tick_biology(1.0); }
        match w4.organism(sick_plant) {
            Some(o) => assert!(o.sick > 0.3, "plant never sickened: {}", o.sick),
            None => assert!(w4.events.events.values().any(|e| e.kind == "infected")),
        }
        // Senescence.
        let (mut w5, ids5) = cell_world();
        let old = w5.spawn_organism(ids5[1], SP_GRAZER, 2.0, 5.0).unwrap();
        let mut o = w5.organism(old).unwrap();
        o.age = 10001.0;
        w5.set_organism(old, o);
        w5.tick_biology(1.0);
        assert!(w5.organism(old).is_none(), "ancient grazer survived senescence");
    }

    #[test]
    fn blood_household_store_buyer_festival_and_gossip() {
        // Bleeding: deep cut drains blood in the first ticks.
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        w.injure(a, "cut", 0.28).unwrap();
        for _ in 0..5 { w.tick_agents(1.0); }
        assert!(w.agent(a).unwrap().blood < 0.99, "cut never bled: {}", w.agent(a).unwrap().blood);
        // Household store: surplus deposited, hungry housemate withdraws.
        let (mut w2, ids2) = cell_world();
        let rich = w2.spawn_agent(ids2[1], 10.0, 90.0).unwrap();
        let poor = w2.spawn_agent(ids2[1], 90.0, 90.0).unwrap();
        let mut r = w2.agent(rich).unwrap(); r.food = 10.0; w2.set_agent(rich, r);
        w2.tick_agents(1.0);
        let store = w2.household_store(ids2[1]).expect("no household store after deposit");
        assert!(store.food > 0.0, "surplus never deposited: {}", store.food);
        for _ in 0..5 { w2.tick_agents(1.0); }
        assert!(w2.agent(poor).is_some(), "housemate died despite household store");
        // Buyer: coins + hunger buys market food at moving prices.
        let (mut w3, ids3) = cell_world();
        let mid = w3.spawn_market(ids3[1]).unwrap();
        let mut m = w3.market(mid).unwrap();
        m.food_stock = 5.0;
        w3.set_market(mid, m);
        let buyer = w3.spawn_agent(ids3[1], 40.0, 90.0).unwrap();
        let mut b = w3.agent(buyer).unwrap(); b.coins = 10.0; w3.set_agent(buyer, b);
        w3.tick_agents(1.0);
        let b2 = w3.agent(buyer).unwrap();
        assert!(b2.food > 0.0 && b2.coins < 10.0, "buyer never bought: food {} coins {}", b2.food, b2.coins);
        assert!(w3.market(mid).unwrap().food_stock < 5.0, "market stock never sold");
        // Festival on day 30.
        let (mut w4, ids4) = cell_world();
        w4.spawn_agent(ids4[1], 10.0, 90.0).unwrap();
        w4.clock.tick = 30 * 24;
        w4.tick_agents(1.0);
        assert!(w4.events.events.values().any(|e| e.kind == "festival"), "no festival event");
        // Gossip transfers known event ids between neighbours.
        let (mut w5, ids5) = cell_world();
        let teacher = w5.spawn_agent(ids5[1], 10.0, 90.0).unwrap();
        let pupil = w5.spawn_agent(ids5[1], 10.0, 90.0).unwrap();
        w5.dig(ids5[1], 0.1).unwrap();
        let dig_id = w5.events.next - 1;
        let mut rel = w5.relations(teacher).unwrap_or_default();
        rel.known_events.insert(dig_id);
        w5.set_relations(teacher, rel);
        let mut learned = false;
        for _ in 0..100 {
            w5.tick_agents(1.0);
            if w5.relations(pupil).map(|r| r.known_events.contains(&dig_id)).unwrap_or(false) { learned = true; break; }
        }
        assert!(learned, "gossip never reached the pupil");
    }

    #[test]
    fn fisher_herder_cook_jobs_work() {
        // Fisher catches food at standing water.
        let (mut w, ids) = cell_world();
        w.add_water(ids[2], 1.0).unwrap();
        let fisher = w.spawn_agent(ids[0], 10.0, 90.0).unwrap();
        w.set_job(fisher, JOB_FISHER).unwrap();
        for _ in 0..30 { w.tick_agents(1.0); }
        assert!(w.agent(fisher).unwrap().food > 0.3, "fisher caught nothing");
        // Herder feeds a grazer with carried food.
        let (mut w2, ids2) = cell_world();
        let grazer = w2.spawn_organism(ids2[1], SP_GRAZER, 2.0, 0.1).unwrap();
        let herder = w2.spawn_agent(ids2[1], 10.0, 90.0).unwrap();
        w2.set_job(herder, JOB_HERDER).unwrap();
        let mut h = w2.agent(herder).unwrap(); h.food = 3.0; w2.set_agent(herder, h);
        for _ in 0..10 { w2.tick_agents(1.0); }
        assert!(w2.organism(grazer).unwrap().energy > 0.3, "herder never fed the grazer");
        // Cook converts food at a hot parcel.
        let (mut w3, ids3) = cell_world();
        let mut hot = Parcel::box_([0.4, 0.4, 0.4], 1.0, 0.8);
        hot.temp_k = 900.0;
        w3.spawn_parcel([1.0, 1.3, 0.0], hot);
        let cook = w3.spawn_agent(ids3[1], 10.0, 90.0).unwrap();
        w3.set_job(cook, JOB_COOK).unwrap();
        let mut ck = w3.agent(cook).unwrap(); ck.food = 2.0; w3.set_agent(cook, ck);
        for _ in 0..40 { w3.tick_agents(1.0); }
        assert!(w3.agent(cook).unwrap().food > 2.0 || w3.events.events.values().any(|e| e.kind == "cooked"),
            "cook never cooked");
    }

    #[test]
    fn magic_mind_binding_time_bridges() {
        let (mut w, ids) = cell_world();
        let caster = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let target = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let mut ca = w.agent(caster).unwrap();
        ca.knows = KNOW_TOOL;
        ca.know_used[1] = 0;
        w.set_agent(caster, ca);
        // Mind: trust/attention influence only — skills are learned, never granted.
        let got = w.cast_mind(caster, target, 2.0).unwrap();
        assert!((got - 0.2).abs() < 1e-9, "mind magnitude {}", got);
        assert!(w.agent(target).unwrap().knows & KNOW_TOOL == 0, "mind cast must not implant skills");
        assert!(w.agent(target).unwrap().attention > 1.4, "mind cast did not raise attention");
        assert!((w.agent(caster).unwrap().flux - 8.0).abs() < 1e-9);
        assert!(w.trust_toward(target, caster.0) > 0.1);
        // Binding toggles fixed.
        let pid = w.spawn_parcel([1.0, 1.3, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
        assert_eq!(w.cast_binding(caster, pid, 1.0).unwrap(), 1.0);
        assert!(w.parcel(pid).unwrap().fixed);
        assert_eq!(w.cast_binding(caster, pid, 1.0).unwrap(), 0.0);
        assert!(!w.parcel(pid).unwrap().fixed);
        // Time: sped-up cell grows plants faster (differential fixture).
        let grow = |sped: bool| -> f64 {
            let (mut ww, iids) = cell_world();
            let cast = ww.spawn_agent(iids[1], 10.0, 90.0).unwrap();
            ww.add_water(iids[1], 3.0).unwrap();
            let pl = ww.spawn_organism(iids[1], SP_PLANT, 1.0, 0.3).unwrap();
            if sped { ww.cast_time(cast, iids[1], 10.0).unwrap(); }
            for _ in 0..20 { ww.tick_biology(1.0); }
            ww.organism(pl).map(|o| o.biomass).unwrap_or(0.0)
        };
        assert!(grow(true) > grow(false) + 0.05, "time-sped cell did not grow faster");
        // Refusals spend nothing.
        let before = w.agent(caster).unwrap().flux;
        assert!(w.cast_mind(caster, caster, 1.0).is_err());
        assert!(w.cast_spell("mind", caster, ids[1], 1.0, [0.0, 0.0, 0.0]).is_err());
        assert_eq!(w.agent(caster).unwrap().flux, before);
    }

    #[test]
    fn resolver_act_perceive_and_assemble() {
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let b = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let plant = w.spawn_organism(ids[1], SP_PLANT, 3.0, 0.9).unwrap();
        let parcel = w.spawn_parcel([2.0, 1.3, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
        // Perception radius.
        let seen = w.perceive(a, 2.5);
        assert!(seen.iter().any(|p| p.id == plant), "plant not perceived");
        assert!(w.perceive(a, 0.5).iter().all(|p| p.id != parcel), "far parcel perceived too well");
        // Hand harvest + push.
        w.act(a, "harvest", plant.0, 1.0).unwrap();
        assert!(w.agent(a).unwrap().food > 0.2, "hand harvest gathered no food");
        let x0 = w.position(parcel).unwrap()[0];
        w.act(a, "push", parcel.0, 2.0).unwrap();
        assert!(w.position(parcel).unwrap()[0] > x0, "hand push never moved the parcel");
        // Trade food for goods by hand.
        let mut aa = w.agent(a).unwrap(); aa.food = 2.0; w.set_agent(a, aa);
        let mut bb = w.agent(b).unwrap(); bb.goods = 2.0; w.set_agent(b, bb);
        w.act(a, "trade", b.0, 1.0).unwrap();
        assert!(w.agent(a).unwrap().goods >= 1.0 && w.agent(b).unwrap().food >= 1.0, "trade failed");
        // Hit bruises.
        w.act(a, "hit", b.0, 0.3).unwrap();
        assert!(w.agent(b).unwrap().bruise > 0.2, "hit never bruised");
        // Resolver atomicity: one bad effect refuses the whole batch.
        let food_before = w.agent(a).unwrap().food;
        let bad = vec![
            Effect::TransferFood { from: a, to: b, amount: 0.5 },
            Effect::Injure { target: b, kind: "curse".into(), amount: 0.5 },
        ];
        assert!(w.commit_effects(&bad, "test", "should fail", vec![a.0]).is_err());
        assert_eq!(w.agent(a).unwrap().food, food_before, "failed batch still applied");
        // Assemble two loose parcels into a recorded invention.
        let mut p1 = Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8); p1.fuel = 0.5;
        let mut p2 = Parcel::box_([0.25, 0.25, 0.25], 2.0, 0.8); p2.fuel = 0.5;
        let part1 = w.spawn_parcel([1.0, 1.2, 0.0], p1);
        let part2 = w.spawn_parcel([1.0, 1.2, 0.5], p2);
        let made = w.assemble(a, &[part1.0, part2.0], "stone tool").unwrap();
        assert!(w.parcel(part1).is_none() && w.parcel(part2).is_none(), "parts not consumed");
        assert!((w.parcel(made).unwrap().mass - 3.0).abs() < 1e-9);
        assert!(w.agent(a).unwrap().knows & KNOW_TOOL != 0, "assembly did not teach tool skill");
        assert!(w.events.events.values().any(|e| e.kind == "discovery"));
    }

    #[test]
    fn viewer_json_is_plain_floats_with_grains_and_hash() {
        let (mut w, ids) = cell_world();
        w.spawn_grain_pile([1.0, 1.1, 0.0], 8.0, 0.05, 0.0).unwrap();
        let s = w.to_viewer_json();
        let v: serde_json::Value = serde_json::from_str(&s).unwrap();
        assert_eq!(v["v"], 1);
        assert!(v["hash"].as_str().unwrap().len() > 0);
        assert_eq!(v["cells"].as_array().unwrap().len(), 3);
        assert!(v["grain_pts"].as_array().unwrap().len() >= 3);
        // plain small decimals, never 19-digit f64 bit patterns
        assert!(!s.contains("4611686018427387904"), "bit-pattern leak in viewer json");
        // editor command writes the same shape
        apply_editor_command(&mut w, "tick 1").unwrap();
        let out = apply_editor_command(&mut w, "viewersnap target_viewer_test.json").unwrap();
        assert!(out.starts_with("ok:"), "{}", out);
        std::fs::remove_file("target_viewer_test.json").ok();
        let _ = ids;
    }

    #[test]
    fn grain_particle_positions_are_deterministic_and_capped() {
        let (mut w, ids) = cell_world();
        let pile = w.spawn_grain_pile([1.0, 1.1, 0.0], 8.0, 0.05, 0.0).unwrap();
        let pos = w.grain_particle_positions(500);
        let g = w.grain_pile(pile).unwrap();
        assert_eq!(pos.len(), g.grain_count.ceil() as usize);
        assert!(pos.iter().all(|p| p.iter().all(|v| v.is_finite())));
        assert_eq!(pos, w.grain_particle_positions(500), "particle seeding not deterministic");
        assert_eq!(w.grain_particle_positions(5).len(), 5);
        let _ = ids;
    }


    #[test]
    fn dem_writeback_updates_pile_mass_and_centroid() {
        let (mut w, _ids) = cell_world();
        let pile = w.spawn_grain_pile([1.0, 1.1, 0.0], 8.0, 0.05, 0.0).unwrap();
        let before = w.grain_pile(pile).unwrap();
        let per_grain = before.mass / before.grain_count;
        let pts: Vec<[f64; 3]> = (0..10).map(|_| [2.0, 1.0, 3.0]).collect();
        assert_eq!(w.update_grain_pile_from_positions(pile, &pts).unwrap(), 10);
        let after = w.grain_pile(pile).unwrap();
        assert_eq!(after.grain_count, 10.0);
        assert!((after.mass - 10.0 * per_grain).abs() < 1e-9, "mass {} vs {}", after.mass, 10.0 * per_grain);
        assert_eq!(w.position(pile), Some([2.0, 1.0, 3.0]));
        assert!(w.events.events.values().any(|e| e.kind == "dem_writeback"));
    }

    #[test]
    fn cell_chemistry_acid_buffer_and_freeze() {
        let (mut w, ids) = cell_world();
        w.add_pollution(ids[0], 2.0).unwrap();
        w.add_pollution(ids[1], 2.0).unwrap();
        let mut st = w.cell(ids[1]).unwrap();
        st.material = MAT_STONE;
        w.set_cell(ids[1], st);
        w.add_water(ids[2], 0.5).unwrap();
        let mut cold = w.cell(ids[2]).unwrap();
        cold.temp_c = -5.0;
        w.set_cell(ids[2], cold);
        for _ in 0..5 { w.tick_terrain(1.0); }
        let dirt = w.cell(ids[0]).unwrap();
        let stone = w.cell(ids[1]).unwrap();
        assert!(dirt.ph < 6.8, "dirt ph did not acidify: {}", dirt.ph);
        assert!(stone.ph > dirt.ph, "stone did not buffer better: {} vs {}", stone.ph, dirt.ph);
        let frozen = w.cell(ids[2]).unwrap();
        assert!(frozen.ice > 0.03, "water never froze: ice {}", frozen.ice);
        assert!(frozen.water < 0.5, "freezing did not draw water down");
    }

    #[test]
    fn anatomy_clot_slows_bleeding_and_mind_raises_attention() {
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let set = |w: &mut World, clot: f64| {
            let mut ag = w.agent(a).unwrap();
            ag.cut = 0.29; ag.vessel = 0.0; ag.clot = clot; ag.blood = 1.0; ag.health = 90.0; ag.hunger = 10.0;
            w.set_agent(a, ag);
        };
        set(&mut w, 0.0);
        w.tick_agents(1.0);
        let drop_no_clot = 1.0 - w.agent(a).unwrap().blood;
        set(&mut w, 1.0);
        w.tick_agents(1.0);
        let drop_clot = 1.0 - w.agent(a).unwrap().blood;
        assert!(drop_no_clot > 0.004, "no bleeding without clot: {}", drop_no_clot);
        assert!(drop_clot < drop_no_clot * 0.5, "clot did not slow bleeding: {} vs {}", drop_clot, drop_no_clot);
        let b = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        w.cast_mind(a, b, 1.0).unwrap();
        assert!(w.agent(b).unwrap().attention > 1.4, "mind cast did not raise attention");
    }

    #[test]
    fn promises_kept_then_broken() {
        let (mut w, ids) = cell_world();
        let b = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let mut aa = w.agent(a).unwrap();
        aa.food = 5.0;
        w.set_agent(a, aa);
        w.make_promise(a, b, "food", 1.0, 100).unwrap();
        assert!(w.plan_for(a).iter().any(|x| x.contains("promise")), "plan hides promise: {:?}", w.plan_for(a));
        w.tick_agents(1.0);
        assert!(w.agent(b).unwrap().food >= 1.0, "promise was not paid");
        assert!(w.events.events.values().any(|e| e.kind == "promise_kept"));
        w.make_promise(a, b, "food", 1.0, 0).unwrap();
        w.clock.advance(5);
        let food_before = w.agent(b).unwrap().food;
        w.tick_agents(1.0);
        assert!(w.events.events.values().any(|e| e.kind == "promise_broken"));
        assert!((w.agent(b).unwrap().food - food_before).abs() < 1e-9);
    }

    #[test]
    fn recipes_craft_validates_skill_and_goods() {
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let mut aa = w.agent(a).unwrap();
        aa.goods = 3.0;
        w.set_agent(a, aa);
        assert!(w.craft(a, "herbal_remedy").is_err(), "skill-less remedy crafted");
        assert!(w.craft(a, "nope").is_err());
        let parcels_before = w.parcels().len();
        assert!(w.craft(a, "charcoal").unwrap().starts_with("ok"));
        assert_eq!(w.agent(a).unwrap().goods, 1.0);
        assert_eq!(w.parcels().len(), parcels_before + 1, "charcoal parcel not made");
        w.craft(a, "cooked_meal").unwrap();
        assert!(w.agent(a).unwrap().food >= 2.0, "cooked meal gave no food");
    }

    #[test]
    fn bonds_follow_when_anchor_moves() {
        let (mut w, ids) = cell_world();
        let caster = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let pa = w.spawn_parcel([0.0, 0.5, 0.0], Parcel::box_([0.4, 0.4, 0.4], 1.0, 0.8));
        let pb = w.spawn_parcel([1.0, 0.5, 0.0], Parcel::box_([0.4, 0.4, 0.4], 1.0, 0.8));
        w.cast_binding_to(caster, pa, pb, 1.0).unwrap();
        w.set_position(pa, [5.0, 0.5, 2.0]);
        w.enforce_bonds();
        assert_eq!(w.position(pb), Some([6.0, 0.5, 2.0]));
        w.release_binding(pa).unwrap();
        w.set_position(pa, [0.0, 0.5, 0.0]);
        w.enforce_bonds();
        assert_eq!(w.position(pb), Some([6.0, 0.5, 2.0]), "released bond still dragged");
    }

    #[test]
    fn school_lesson_well_drink_and_inheritance() {
        // School: child learns tool making from an adult at the school.
        let (mut w, ids) = cell_world();
        let school_parcel = w.spawn_parcel([1.0, 1.3, 0.0], Parcel::box_([0.8, 0.6, 0.8], 2.0, 0.9));
        w.set_school(school_parcel, School { lessons: 0 });
        let teacher = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let mut t = w.agent(teacher).unwrap();
        t.knows = KNOW_TOOL;
        w.set_agent(teacher, t);
        let child = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let mut ch = w.agent(child).unwrap();
        ch.age = 100.0;
        w.set_agent(child, ch);
        w.tick_agents(1.0);
        assert!(w.agent(child).unwrap().knows & KNOW_TOOL != 0, "school lesson never happened");
        assert!(w.school(school_parcel).unwrap().lessons >= 1);
        // Well: thirsty villager drinks.
        let (mut w2, ids2) = cell_world();
        let well_parcel = w2.spawn_parcel([1.0, 1.3, 0.0], Parcel::box_([0.8, 0.6, 0.8], 3.0, 0.9));
        w2.set_well(well_parcel, Well { level: 1.0 });
        let thirsty = w2.spawn_agent(ids2[1], 80.0, 90.0).unwrap();
        w2.tick_agents(1.0);
        assert!(w2.agent(thirsty).unwrap().hunger < 70.0, "well drink did not help: {}", w2.agent(thirsty).unwrap().hunger);
        // Inheritance: the dead villager's stores land in the household.
        let (mut w3, ids3) = cell_world();
        let dead = w3.spawn_agent(ids3[1], 100.0, 90.0).unwrap();
        let mut d = w3.agent(dead).unwrap();
        d.food = 3.0; d.goods = 2.0; d.coins = 7.0; d.health = -5.0;
        w3.set_agent(dead, d);
        w3.tick_agents(1.0);
        assert!(w3.agent(dead).is_none(), "villager did not die");
        let hs = w3.household_store(ids3[1]).expect("no household store after death");
        assert!(hs.food >= 2.9 && hs.goods >= 1.9 && hs.coins >= 6.9, "inheritance missing: {:?}", hs);
        assert!(w3.events.events.values().any(|e| e.kind == "inheritance"));
    }

    #[test]
    fn background_zoom_roundtrip() {
        let (mut w, ids) = cell_world();
        w.load_species_json(r#"{"species":[{"id":1,"name":"test_grazer","biomass_per":0.5}]}"#).unwrap();
        let org = w.spawn_organism(ids[1], SP_GRAZER, 2.0, 1.0).unwrap();
        let cohort = w.backgroundify_organism(org).unwrap();
        assert!(w.organism(org).is_none());
        let co = w.cohort(cohort).unwrap();
        assert!((co.count - 4.0).abs() < 1e-9, "cohort count {}", co.count);
        let back = w.zoom_in_cohort(cohort, 1.0).unwrap();
        assert!((w.organism(back).unwrap().biomass - 1.0).abs() < 1e-9);
        assert!((w.cohort(cohort).unwrap().count - 2.0).abs() < 1e-9);
    }

    #[test]
    fn assets_report_gltf_character_and_weathering() {
        let (mut w, _ids) = cell_world();
        let report = w.asset_needs_report();
        assert!(report.iter().any(|x| x.contains("missing authored model: house")), "house not in needs report: {:?}", report);
        let gltf = r#"{"asset":{"version":"2.0"},"meshes":[{}],"skins":[{}],"accessors":[{"type":"VEC3","min":[-1,0,-1],"max":[1,2,1]}]}"#;
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../data/materials.json");
        let info = w.import_gltf("house", &path.to_string_lossy(), gltf).unwrap();
        assert_eq!(info.meshes, 1);
        assert_eq!(info.skins, 1);
        assert_eq!(info.bounds_max, [1.0, 2.0, 1.0]);
        let report2 = w.asset_needs_report();
        assert!(!report2.iter().any(|x| x.contains("missing authored model: house")), "house still reported missing: {:?}", report2);
        let c1 = generate_character(42, ADULT_AGE);
        let c2 = generate_character(42, ADULT_AGE);
        assert_eq!(c1, c2, "character generation not seed-reproducible");
        let kid = generate_character(42, 100.0);
        assert!(kid.height_m < c1.height_m, "child is not smaller");
        let mut p = Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.8);
        p.iron = 1.0;
        p.rust = 1.0;
        assert!((parcel_weathering(&p) - 0.375).abs() < 1e-12);
        let mut cell = TerrainCell::new(0, 0, 1.0, MAT_DIRT);
        cell.wet_history = 0.8;
        assert!(cell_weathering(&cell) > 0.3);
    }

    #[test]
    fn coarse_fine_water_agreement_within_20pct() {
        let make = || {
            let mut w = World::new(1);
            let mut ids = Vec::new();
            for (gx, h) in [(0, 1.0), (1, 0.4), (2, 0.2), (3, 0.2)] {
                ids.push(w.spawn_cell(gx, 0, h, MAT_DIRT));
            }
            w.add_water(ids[0], 1.0).unwrap();
            (w, ids)
        };
        let (mut coarse, cids) = make();
        for _ in 0..8 { coarse.flow_water(1.0); }
        let coarse_moved: f64 = cids[1..].iter().map(|id| coarse.cell(*id).unwrap().water).sum();
        let (mut fine, fids) = make();
        for _ in 0..80 { fine.flow_water(0.1); }
        let fine_moved: f64 = fids[1..].iter().map(|id| fine.cell(*id).unwrap().water).sum();
        assert!(fine_moved > 0.02, "fine flow moved almost nothing: {}", fine_moved);
        let rel = (coarse_moved - fine_moved).abs() / fine_moved;
        assert!(rel <= 0.20 + 1e-9, "coarse {:.4} vs fine {:.4} disagree by {:.1}%", coarse_moved, fine_moved, rel * 100.0);
    }

    #[test]
    fn perception_light_memory_and_plan() {
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 90.0, 90.0).unwrap();
        let mut cell = w.cell(ids[1]).unwrap();
        cell.glow = 1.0;
        w.set_cell(ids[1], cell);
        let lit = w.effective_perception_radius(a, 4.0);
        assert!(lit > 4.8, "light did not extend perception: {:.2}", lit);
        w.remember(a, ids[2].0, 999);
        let seen = w.perceive_detailed(a, 4.0);
        assert!(seen.iter().any(|x| x.id == ids[2] && x.remembered), "remembered cell not flagged: {:?}", seen);
        let plan = w.plan_for(a);
        assert!(plan.iter().any(|x| x.contains("food")), "hungry plan does not seek food: {:?}", plan);
    }

    #[test]
    fn terrace_settlecheck_and_snap_editor_commands() {
        let mut w = World::new(31);
        let mut ids = Vec::new();
        for gz in 0..3 {
            for gx in 0..3 {
                ids.push(w.spawn_cell(gx, gz, 1.0, MAT_DIRT));
            }
        }
        let out = apply_editor_command(&mut w, "terrace 1 1 1 0.3").unwrap();
        assert!(out.starts_with("ok"));
        assert!(w.cell(ids[0]).unwrap().ground_h < 0.99, "terrace did not step neighbours down");
        assert!((w.cell(ids[4]).unwrap().ground_h - 1.0).abs() < 1e-12, "terrace moved the centre");
        let floating = w.spawn_parcel([1.0, 3.0, 1.0], Parcel::box_([0.4, 0.4, 0.4], 1.0, 0.8));
        let report = apply_editor_command(&mut w, &format!("settlecheck {}", floating.0)).unwrap();
        assert!(report.contains("would fall"), "settlecheck blind to floating parcel: {}", report);
        apply_editor_command(&mut w, "snap on").unwrap();
        apply_editor_command(&mut w, "place 0 0 1.0 0.0").unwrap();
        let placed = w.parcels().iter().filter(|(_, pos, _)| (pos[0] - 0.5).abs() < 1e-9 && (pos[2] - 0.5).abs() < 1e-9).count();
        assert_eq!(placed, 1, "snap did not half-cell the placement");
    }

    #[test]
    fn shell_editor_commands_transform_spawn_reparent_exposure_roundtrip() {
        let mut w = World::new(77);
        for gz in 0..3 {
            for gx in 0..3 {
                w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        // Spawn via the shell wrapper form (what the Electron frontend emits).
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=barrel name=buoy_prop_03 x=1 z=1").unwrap();
        assert!(out.contains("spawned barrel"), "{}", out);
        let barrel = w.parcels().iter().find(|(_, _, p)| p.fuel > 1.0).map(|(id, _, _)| *id).expect("barrel parcel");
        // Transform pos/rot/scale lands in sim state and in the snapshot.
        let out = apply_editor_command(&mut w, &format!("apply_editor_command transform id={} pos=2,1.52,2 rot=0,45,0 scale=1,2,1", barrel.0)).unwrap();
        assert!(out.starts_with("ok"), "{}", out);
        let pos = w.position(barrel).unwrap();
        assert!((pos[0] - 2.0).abs() < 1e-9 && (pos[2] - 2.0).abs() < 1e-9, "pos {:?}", pos);
        let row = w.get_all_entities_for_scene().into_iter().find(|e| e.id == barrel.0.to_string()).unwrap();
        assert_eq!(row.name, "buoy_prop_03");
        assert!((row.rotation[1] - 45.0).abs() < 1e-3, "rot {:?}", row.rotation);
        assert!((row.scale[1] - 2.0).abs() < 1e-9, "scale {:?}", row.scale);
        // Reparent + cycle refusal; visibility/component tags.
        let out = apply_editor_command(&mut w, &format!("reparent_entity id={} parent=root_main", barrel.0)).unwrap();
        assert!(out.contains("root"));
        let out = apply_editor_command(&mut w, "spawn_entity kind=agent x=0 z=0").unwrap();
        assert!(out.contains("spawned agent"), "{}", out);
        let agent_id = w.agents()[0].0;
        apply_editor_command(&mut w, &format!("reparent_entity id={} parent={}", barrel.0, agent_id.0)).unwrap();
        assert!(apply_editor_command(&mut w, &format!("reparent_entity id={} parent={}", agent_id.0, barrel.0)).is_err(), "cycle must be refused");
        apply_editor_command(&mut w, &format!("apply_editor_command set_visibility id={} visible=false", barrel.0)).unwrap();
        apply_editor_command(&mut w, &format!("apply_editor_command add_component id={} component=RigidBody", barrel.0)).unwrap();
        let row = w.get_all_entities_for_scene().into_iter().find(|e| e.id == barrel.0.to_string()).unwrap();
        assert!(!row.visible);
        assert_eq!(row.components, vec!["RigidBody".to_string()]);
        assert_eq!(row.parent_id, agent_id.0.to_string());
        // Exposure doses land on the parcel (aging pass runs without error).
        apply_editor_command(&mut w, &format!("apply_editor_command set_exposure id={} years=8.5 sunUv=0.8 hydration=0.6 saltMolKg=0.68", barrel.0)).unwrap();
        let p = w.parcel(barrel).unwrap();
        assert!(p.sun_dose > 1.0 && p.wet_cycles > 1.0, "doses {:?} {:?}", p.sun_dose, p.wet_cycles);
        // Terrain expansion east by one column adds one cell per row.
        let before = w.cells().len();
        let out = apply_editor_command(&mut w, "apply_editor_command expand_terrain dir=east cells=1").unwrap();
        assert!(out.contains("3 cells added"), "{}", out);
        assert_eq!(w.cells().len(), before + 3);
        // Batch macro runs; delete removes the barrel but skips terrain.
        let out = apply_editor_command(&mut w, "apply_editor_command batch_macro kind=ground_all_props").unwrap();
        assert!(out.starts_with("ok"), "{}", out);
        let first_cell = w.cells()[0].0;
        let out = apply_editor_command(&mut w, &format!("apply_editor_command delete_entity id={},{}", barrel.0, first_cell.0)).unwrap();
        assert!(out.contains("deleted 1"), "{}", out);
        assert!(!w.is_alive(barrel));
        assert!(w.is_alive(first_cell));
        // Save/load round-trip preserves editor state (hash equality).
        apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=crate x=1 z=2").unwrap();
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1, "editor state did not round-trip");
    }

    #[test]
    fn assembly_spawn_overlap_places_stacked_parts_and_undoes() {
        // Voxel Workshop path (2026-12-14): stacked parts overlap by
        // design; spawn_entity size=/y=/overlap=1 must place them at
        // final transforms, transform overlap=1 must move them, and
        // undo must roll the force-place back. Without overlap=1 the
        // second spawn is refused ("overlaps an existing parcel").
        let mut w = World::new(78);
        for gz in 0..3 {
            for gx in 0..3 {
                w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=box name=asm_Base x=1 y=0.75 z=1 size=1.1,0.5,1.1 overlap=1").unwrap();
        assert!(out.contains("spawned box"), "{}", out);
        let root = w.parcels().iter().find(|(_, _, p)| (p.size[0] - 1.1).abs() < 1e-9).map(|(id, _, _)| *id).expect("root part");
        // Same footprint while root occupies it: refused without overlap.
        assert!(apply_editor_command(&mut w, "spawn_entity kind=prop name=asm_Shaft x=1 y=1.6 z=1 size=0.28,1.5,0.28").is_err(), "overlap must be refused by default");
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=prop name=asm_Shaft x=1 y=1.6 z=1 size=0.28,1.5,0.28 overlap=1").unwrap();
        assert!(out.contains("spawned prop"), "{}", out);
        let shaft = w.parcels().iter().find(|(_, _, p)| (p.size[0] - 0.28).abs() < 1e-9).map(|(id, _, _)| *id).expect("shaft part");
        // Transform into a deeper overlap also needs the flag.
        let out = apply_editor_command(&mut w, &format!("apply_editor_command transform id={} pos=1,1.2,1 overlap=1", shaft.0)).unwrap();
        assert!(out.starts_with("ok"), "{}", out);
        apply_editor_command(&mut w, &format!("apply_editor_command reparent_entity id={} parent={}", shaft.0, root.0)).unwrap();
        let row = w.get_all_entities_for_scene().into_iter().find(|e| e.id == shaft.0.to_string()).unwrap();
        assert_eq!(row.parent_id, root.0.to_string());
        assert_eq!(row.name, "asm_Shaft");
        // Undo transform-move, then the shaft spawn (reparent is editor
        // state, not a sim transaction, so it has no undo step).
        assert!(w.undo().is_ok());
        assert!(w.undo().is_ok());
        assert!(!w.is_alive(shaft), "force-placed spawn must be undoable");
        assert!(w.is_alive(root), "root part must survive shaft undo");
        // Frontend-emitted kinds that used to be refused (audit B4):
        // hierarchy/palette rock + workshop/modal primitive must spawn.
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=rock x=0 z=0 overlap=1").unwrap();
        assert!(out.contains("spawned rock"), "{}", out);
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=primitive x=2 z=2 overlap=1").unwrap();
        assert!(out.contains("spawned primitive"), "{}", out);
    }

    #[test]
    fn dynamic_parcel_gravity_settles_and_muscle_link_pulls() {
        // Physics/Soft-Tissue labs (2026-12-14): dynamic=1 parcels fall
        // under gravity and rest on the ground; static parcels hover;
        // muscle_link PD-pulls a displaced parcel back toward rest.
        let mut w = World::new(79);
        for gz in 0..3 {
            for gx in 0..3 {
                w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=faller x=1 y=4 z=1").unwrap();
        assert!(out.contains("spawned sphere"), "{}", out);
        let faller = w.parcels().iter().find(|(_, _, p)| p.radius > 0.0).map(|(id, _, _)| *id).expect("faller");
        let y0 = w.position(faller).unwrap()[1];
        assert!(y0 > 3.5, "faller spawn height {}", y0);
        apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=box name=static_box x=2 y=4 z=2").unwrap();
        let static_box = w.parcels().iter().find(|(_, _, p)| p.radius == 0.0 && p.mass > 1.0).map(|(id, _, _)| *id).expect("static box");
        let sy0 = w.position(static_box).unwrap()[1];
        for _ in 0..240 {
            w.tick_all(0.016);
        }
        let y1 = w.position(faller).unwrap()[1];
        assert!((y1 - 1.5).abs() < 0.05, "dynamic sphere should rest at ground+radius=1.5, got {}", y1);
        let sy1 = w.position(static_box).unwrap()[1];
        assert!((sy1 - sy0).abs() < 1e-9, "static parcel must not fall: {} -> {}", sy0, sy1);
        // set_velocity impulse + muscle link pull-back.
        let out = apply_editor_command(&mut w, &format!("apply_editor_command set_velocity id={} vx=2 vy=3 vz=0", faller.0)).unwrap();
        assert!(out.contains("gravity on"), "{}", out);
        let out = apply_editor_command(&mut w, &format!("apply_editor_command muscle_link a={} b={} stiffness=0.8", static_box.0, faller.0)).unwrap();
        assert!(out.contains("muscle"), "{}", out);
        let before = w.position(faller).unwrap();
        for _ in 0..60 {
            w.tick_all(0.016);
        }
        let after = w.position(faller).unwrap();
        assert!(after[0] > before[0], "muscle should pull faller toward anchor: {:?} -> {:?}", before, after);
        // Events feed the Debugger: a dig produces a traversable event.
        apply_editor_command(&mut w, "dig 0 0 0.2").unwrap();
        let recent = w.recent_events(10);
        assert!(!recent.is_empty() && recent.iter().any(|e| e.kind == "dig"), "recent_events missing dig: {:?}", recent.iter().map(|e| &e.kind).collect::<Vec<_>>());
    }

    #[test]
    fn dynamic_parcels_collide_land_on_box_and_bounce_apart() {
        // Parcel-vs-parcel (2026-12-14): a dynamic sphere rests on a
        // static box top; two dynamic spheres driven together separate
        // with exchanged normal velocity instead of interpenetrating.
        let mut w = World::new(80);
        for gz in 0..3 {
            for gx in 0..3 {
                w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        // Static box platform: centre y=1.5 (ground 1.0 + half 0.5), top at 2.0.
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=box name=platform x=1 y=1.5 z=1 size=2,1,2").unwrap();
        assert!(out.contains("spawned box"), "{}", out);
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=faller2 x=1 y=4 z=1 overlap=1").unwrap();
        assert!(out.contains("spawned sphere"), "{}", out);
        let faller = w.parcels().iter().find(|(_, _, p)| p.radius > 0.0).map(|(id, _, _)| *id).expect("faller");
        for _ in 0..240 {
            w.tick_all(0.016);
        }
        let y = w.position(faller).unwrap()[1];
        assert!((y - 2.5).abs() < 0.06, "sphere should rest on box top (2.0+0.5=2.5), got {}", y);
        // Head-on pair: velocities along x reverse after contact.
        apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=duel_a x=0 y=1.6 z=2 overlap=1").unwrap();
        apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=duel_b x=2 y=1.6 z=2 overlap=1").unwrap();
        let find = |w: &mut World, nm: &str| {
            let id = w.get_all_entities_for_scene().into_iter().find(|e| e.name == nm).map(|e| EntityId(e.id.parse::<u64>().unwrap())).expect(nm);
            id
        };
        let a = find(&mut w, "duel_a");
        let b = find(&mut w, "duel_b");
        apply_editor_command(&mut w, &format!("apply_editor_command set_velocity id={} vx=2 vy=0 vz=0", a.0)).unwrap();
        apply_editor_command(&mut w, &format!("apply_editor_command set_velocity id={} vx=-2 vy=0 vz=0", b.0)).unwrap();
        let ax0 = w.position(a).unwrap()[0];
        let bx0 = w.position(b).unwrap()[0];
        for _ in 0..90 {
            w.tick_all(0.016);
        }
        let ax1 = w.position(a).unwrap()[0];
        let bx1 = w.position(b).unwrap()[0];
        let va = w.parcel_velocity(a).unwrap();
        let vb = w.parcel_velocity(b).unwrap();
        assert!(ax1 < ax0 + 1.2, "duel_a should not pass through duel_b: {} -> {}", ax0, ax1);
        assert!(va[0] < 0.5, "duel_a x-velocity should reverse/damp after contact, got {}", va[0]);
        assert!(vb[0] > -0.5, "duel_b x-velocity should reverse/damp after contact, got {}", vb[0]);
        assert!(bx1 > ax1, "centres must stay ordered: a={} b={}", ax1, bx1);
        let _ = bx0;
    }

    #[test]
    fn attached_script_ticks_every_tick_and_persists() {
        // Per-entity script tick (2026-12-14): a script attached to a
        // dynamic parcel runs every tick_all with {self} substituted;
        // definitions + attachments survive save/load (hash-stable).
        let mut w = World::new(81);
        for gz in 0..3 {
            for gx in 0..3 {
                w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=scripted x=1 y=3 z=1").unwrap();
        let id = w.parcels().iter().find(|(_, _, p)| p.radius > 0.0).map(|(i, _, _)| *i).expect("scripted parcel");
        // Script sets upward velocity every tick (hovers against gravity).
        w.define_script("hover", vec!["apply_editor_command set_velocity id={self} vx=0 vy=1.5 vz=0".to_string()]);
        let out = apply_editor_command(&mut w, &format!("apply_editor_command attach_script id={} name=hover", id.0)).unwrap();
        assert!(out.contains("attached"), "{}", out);
        let y0 = w.position(id).unwrap()[1];
        for _ in 0..60 {
            w.tick_all(0.016);
        }
        let y1 = w.position(id).unwrap()[1];
        assert!(y1 > y0, "scripted parcel should climb/hold against gravity: {} -> {}", y0, y1);
        assert_eq!(w.script_attached(id), Some("hover"));
        // Detach stops the effect.
        apply_editor_command(&mut w, &format!("apply_editor_command detach_script id={}", id.0)).unwrap();
        assert_eq!(w.script_attached(id), None);
        // Re-attach + persistence round-trip with hash equality.
        apply_editor_command(&mut w, &format!("apply_editor_command attach_script id={} name=hover", id.0)).unwrap();
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1, "scripts did not round-trip");
        assert_eq!(r.script_attached(id), Some("hover"));
        let listed = apply_editor_command(&mut w, "apply_editor_command list_scripts").unwrap();
        assert!(listed.contains("hover"), "{}", listed);
    }

    #[test]
    fn slope_failures_conserve_sediment_and_bedrock_dig_is_silent() {
        // Regression (2026-12-14): slope-failure snapshot overwrites
        // destroyed sediment when a cell both loses to its lowest
        // neighbour and gains from an uphill one in the same tick.
        // Delta accumulation conserves the total. Also: digging at
        // MIN_GROUND_H is a silent no-op (no causal-event spam).
        let mut w = World::new(82);
        let mut ids: BTreeMap<(i32, i32), EntityId> = BTreeMap::new();
        for gx in -1..=1 {
            for gz in -1..=1 {
                ids.insert((gx, gz), w.spawn_cell(gx, gz, 0.0, 1));
            }
        }
        let set_h = |w: &mut World, gx: i32, gz: i32, h: f64| {
            let id = ids[&(gx, gz)];
            let mut c = w.cell(id).unwrap();
            c.ground_h = h;
            w.set_cell(id, c);
        };
        set_h(&mut w, 0, 0, 3.4);
        set_h(&mut w, 1, 0, 1.7);
        set_h(&mut w, -1, 0, 1.7);
        set_h(&mut w, 0, -1, 1.7);
        set_h(&mut w, 0, 1, 1.7);
        let sum = |w: &World| w.terrain_snapshot().iter().map(|c| c.height).sum::<f64>();
        let before = sum(&w);
        w.check_slope_failures();
        let after = sum(&w);
        assert!((after - before).abs() < 1e-9, "sediment not conserved: {} -> {}", before, after);
        // Bedrock dig: silent, no event, height unchanged.
        let corner = ids[&(1, 1)];
        {
            let mut c = w.cell(corner).unwrap();
            c.ground_h = MIN_GROUND_H;
            w.set_cell(corner, c);
        }
        let ev_before = w.recent_events(1000).len();
        let removed = w.dig(corner, 0.5).unwrap();
        assert_eq!(removed, 0.0);
        let ev_after = w.recent_events(1000).len();
        assert_eq!(ev_before, ev_after, "bedrock dig must not emit causal events");
        assert_eq!(w.cell(corner).unwrap().ground_h, MIN_GROUND_H);
    }

    #[test]
    fn starter_agent_does_not_mine_centre_to_bedrock() {
        // Regression (2026-12-14): the fallback dig branch had no
        // satiation — the starter agent dug its home cell 0.1 m every
        // other tick until bedrock, sinking the island out of frame.
        // Dig now stops at the goods stock target (5.0), is bedrock-
        // guarded, and is paced (~2 digs/s at 60 Hz).
        let mut w = World::new(83);
        let mut center = None;
        for gx in -1..=1 {
            for gz in -1..=1 {
                let id = w.spawn_cell(gx, gz, 1.0, 1);
                if gx == 0 && gz == 0 { center = Some(id); }
            }
        }
        let center = center.unwrap();
        let _ = w.spawn_agent(center, 0.5, 1.0);
        let _ = w.spawn_organism(center, 0, 10.0, 10.0);
        for _ in 0..3000 {
            w.tick_all(1.0 / 60.0);
        }
        let ch = w.cell(center).unwrap().ground_h;
        assert!(ch > 0.0, "centre cell mined too deep: ground_h={}", ch);
        let digs = w.recent_events(1000).iter().filter(|e| e.kind == "dig").count();
        assert!(digs < 50, "dig event spam: {} dig events in 3000 ticks", digs);
    }

    #[test]
    fn organism_habitat_appetite_traits_and_detail() {
        // Habitat: an oak on a wet cell outgrows one on a dry cell.
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 2.0).unwrap();
        let wet = w.spawn_organism(ids[1], SP_TREE_OAK, 0.5, 0.2).unwrap();
        let dry = w.spawn_organism(ids[0], SP_TREE_OAK, 0.5, 0.2).unwrap();
        for _ in 0..25 { w.tick_biology(1.0); }
        let bw = w.organism(wet).map(|o| o.biomass).unwrap_or(0.0);
        let bd = w.organism(dry).map(|o| o.biomass).unwrap_or(0.0);
        assert!(bw > bd + 0.05, "wet oak {} should outgrow dry oak {}", bw, bd);
        // Appetite: species_set appetite=5 makes the grazer gain faster.
        let run = |appetite: Option<f64>| -> f64 {
            let (mut w2, ids2) = cell_world();
            w2.add_water(ids2[1], 1.0).unwrap();
            w2.spawn_organism(ids2[1], SP_PLANT, 6.0, 1.0).unwrap();
            let g = w2.spawn_organism(ids2[1], SP_GRAZER, 2.0, 0.4).unwrap();
            if let Some(a) = appetite {
                apply_editor_command(&mut w2, &format!("apply_editor_command species_set id=1 field=appetite value={}", a)).unwrap();
            }
            for _ in 0..12 { w2.tick_biology(1.0); }
            w2.organism(g).map(|o| o.biomass).unwrap_or(0.0)
        };
        let normal = run(None);
        let hungry = run(Some(5.0));
        assert!(hungry > normal, "appetite=5 grazer {} should outgain normal {}", hungry, normal);
        // Ambient detail: an ambient agent does not drink (body only).
        let (mut w3, ids3) = cell_world();
        apply_editor_command(&mut w3, "apply_editor_command well 1 0").unwrap();
        let sleeper = w3.spawn_agent(ids3[1], 90.0, 90.0).unwrap();
        apply_editor_command(&mut w3, &format!("apply_editor_command agent_trait id={} name=detail value=0", sleeper.0)).unwrap();
        for _ in 0..3 { w3.tick_agents(1.0); }
        let h0 = w3.agent(sleeper).map(|a| a.hunger).unwrap_or(0.0);
        assert!(h0 >= 90.0, "ambient agent drank/decided: hunger {}", h0);
        // Gluttony lowers the drink threshold (same agent, full detail).
        apply_editor_command(&mut w3, &format!("apply_editor_command agent_trait id={} name=detail value=2", sleeper.0)).unwrap();
        apply_editor_command(&mut w3, &format!("apply_editor_command agent_trait id={} name=gluttony value=1", sleeper.0)).unwrap();
        let mut a3 = w3.agent(sleeper).unwrap();
        a3.hunger = 45.0;
        w3.set_agent(sleeper, a3);
        w3.tick_agents(1.0);
        let h1 = w3.agent(sleeper).map(|a| a.hunger).unwrap_or(100.0);
        assert!(h1 < 45.0, "gluttonous agent did not drink at hunger 45: {}", h1);
        // Wrath slows positive trust growth.
        let t1 = w3.spawn_agent(ids3[1], 0.0, 90.0).unwrap();
        let t2 = w3.spawn_agent(ids3[1], 0.0, 90.0).unwrap();
        w3.adjust_trust(t1, t2.0, 0.5);
        let trust_plain = w3.relations(t1).and_then(|r| r.trust.get(&t2.0).copied()).unwrap_or(0.0);
        apply_editor_command(&mut w3, &format!("apply_editor_command agent_trait id={} name=wrath value=1", t1.0)).unwrap();
        w3.adjust_trust(t1, t2.0, 0.5);
        let trust_wrath = w3.relations(t1).and_then(|r| r.trust.get(&t2.0).copied()).unwrap_or(0.0);
        assert!(trust_wrath < trust_plain + 0.3, "wrath did not slow trust: plain {} wrath {}", trust_plain, trust_wrath);
        // Traits survive save/load hash-stable.
        let saved = w3.to_json();
        let hh = w3.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), hh);
    }

    #[test]
    fn organisms_species_edit_and_lifecycle() {
        let (mut w, ids) = cell_world();
        w.add_water(ids[1], 2.0).unwrap();
        // Spawn an oak through the editor command surface.
        let out = apply_editor_command(&mut w, "apply_editor_command spawn_organism species=tree_oak gx=1 gz=0").unwrap();
        assert!(out.contains("tree_oak"), "spawn output: {}", out);
        let oak = w.organisms().iter().find(|(_, o)| o.species == SP_TREE_OAK).map(|(id, _)| *id).unwrap();
        let b0 = w.organism(oak).unwrap().biomass;
        for _ in 0..30 { w.tick_biology(1.0); }
        let b1 = w.organism(oak).expect("oak died while growing").biomass;
        assert!(b1 > b0, "oak did not grow: {} -> {}", b0, b1);
        // Species edit: zero assimilation stops growth.
        apply_editor_command(&mut w, "apply_editor_command species_set id=5 field=assim_rate value=0").unwrap();
        let listed = apply_editor_command(&mut w, "apply_editor_command species_list").unwrap();
        assert!(listed.contains("tree_oak") && listed.contains("assim=0"), "species_list: {}", listed);
        for _ in 0..10 { w.tick_biology(1.0); }
        let b2 = w.organism(oak).map(|o| o.biomass).unwrap_or(0.0);
        assert!(b2 <= b1 + 0.01, "oak grew with assim=0: {} -> {}", b1, b2);
        // Per-instance lifespan override: this oak dies of old age promptly.
        apply_editor_command(&mut w, &format!("apply_editor_command organism_set id={} field=lifespan value=5", oak.0)).unwrap();
        for _ in 0..10 { w.tick_biology(1.0); }
        assert!(w.organism(oak).is_none(), "lifespan override did not kill the oak");
        // Bacteria bloom on the detritus the oak left behind.
        apply_editor_command(&mut w, "apply_editor_command species_set id=5 field=assim_rate value=0.1").unwrap();
        let bout = apply_editor_command(&mut w, "apply_editor_command spawn_organism species=bacteria gx=1 gz=0").unwrap();
        assert!(bout.contains("bacteria"), "{}", bout);
        let bac = w.organisms().iter().find(|(_, o)| o.species == SP_BACTERIA).map(|(id, _)| *id).unwrap();
        let bb0 = w.organism(bac).unwrap().biomass;
        // Bloom on the oak's detritus (then starve when it's gone — assert the bloom).
        let mut bb_peak = bb0;
        for _ in 0..30 {
            w.tick_biology(1.0);
            if let Some(o) = w.organism(bac) { bb_peak = bb_peak.max(o.biomass); }
        }
        assert!(bb_peak > bb0 * 2.0, "bacteria did not bloom on detritus: {} -> peak {}", bb0, bb_peak);
        // Virus drains/sickens its host.
        let host = w.spawn_organism(ids[1], SP_PLANT, 3.0, 2.0).unwrap();
        w.spawn_organism(ids[1], SP_VIRUS, 0.3, 0.5).unwrap();
        for _ in 0..20 { w.tick_biology(1.0); }
        let h = w.organism(host);
        assert!(h.map(|o| o.sick > 0.0).unwrap_or(true), "virus did not sicken host: {:?}", h);
        // Beetle roams toward producer cells.
        w.spawn_organism(ids[2], SP_GRASS, 1.0, 0.5).unwrap();
        let beetle = w.spawn_organism(ids[0], SP_BEETLE, 0.3, 0.08).unwrap();
        let c0 = w.organism(beetle).unwrap().cell;
        let mut moved = false;
        for _ in 0..60 {
            w.tick_biology(1.0);
            if w.organism(beetle).map(|o| o.cell != c0).unwrap_or(false) { moved = true; break; }
        }
        assert!(moved, "beetle never roamed (cell {})", c0);
        // Save/load round-trip: overrides + species mods hash-stable.
        let _ = apply_editor_command(&mut w, &format!("apply_editor_command organism_set id={} field=size_mul value=2.5", host.0));
        apply_editor_command(&mut w, "apply_editor_command species_set id=5 field=assim_rate value=0.13").unwrap();
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1);
        let def5 = r.species.iter().find(|d| d.id == SP_TREE_OAK).unwrap();
        assert!((def5.assim_rate - 0.13).abs() < 1e-9, "species mod lost in save/load: {}", def5.assim_rate);
    }

    #[test]
    fn script_every_log_breakpoints_and_layers() {
        // @every lines fire every n-th script tick; `log` pushes
        // script_log events; break_on persists through save/load with
        // hash equality; same-layer parcels skip collision.
        let mut w = World::new(84);
        for gz in 0..3 {
            for gx in 0..3 {
                w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=every_sphere x=1 y=3 z=1").unwrap();
        let id = w.parcels().iter().find(|(_, _, p)| p.radius > 0.0).map(|(i, _, _)| *i).expect("sphere");
        w.define_script("ticker", vec!["@every 3 log heartbeat {self}".to_string()]);
        apply_editor_command(&mut w, &format!("apply_editor_command attach_script id={} name=ticker", id.0)).unwrap();
        for _ in 0..9 {
            w.tick_all(0.016);
        }
        let logs = w.recent_events(100).iter().filter(|e| e.kind == "script_log").count();
        assert_eq!(logs, 3, "expected 3 heartbeat logs in 9 ticks, got {}", logs);
        // Breakpoints round-trip.
        apply_editor_command(&mut w, "apply_editor_command break_on kind=script_log").unwrap();
        let listed = apply_editor_command(&mut w, "apply_editor_command list_breaks").unwrap();
        assert!(listed.contains("script_log"), "{}", listed);
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1, "break_kinds did not round-trip");
        assert!(r.break_kinds.contains("script_log"));
        // Layer skip: two same-layer dynamic spheres driven together
        // pass through each other instead of separating.
        let mut w2 = World::new(85);
        for gz in 0..3 {
            for gx in 0..3 {
                w2.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        apply_editor_command(&mut w2, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=lay_a x=0 y=1.6 z=1 overlap=1").unwrap();
        apply_editor_command(&mut w2, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=lay_b x=2 y=1.6 z=1 overlap=1").unwrap();
        let mut spheres: Vec<EntityId> = w2.parcels().iter().filter(|(_, _, p)| p.radius > 0.0).map(|(i, _, _)| *i).collect();
        spheres.sort();
        for s in &spheres {
            w2.editor_components.entry(s.0).or_default().insert("layer:1".to_string());
        }
        apply_editor_command(&mut w2, &format!("apply_editor_command set_velocity id={} vx=2 vy=0 vz=0", spheres[0].0)).unwrap();
        apply_editor_command(&mut w2, &format!("apply_editor_command set_velocity id={} vx=-2 vy=0 vz=0", spheres[1].0)).unwrap();
        for _ in 0..90 {
            w2.tick_all(0.016);
        }
        let xa = w2.position(spheres[0]).unwrap()[0];
        let xb = w2.position(spheres[1]).unwrap()[0];
        assert!(xa > xb, "same-layer spheres should pass through each other: a={} b={}", xa, xb);
    }


    #[test]
    fn script_vars_branches_and_substitution() {
        // `@set`/`@inc` per-entity vars, `{var:name}`/`{pos_y}`
        // substitution, block `@if/@else/@endif` (nested) + inline
        // `@if`, vars listed via editor command and persisted.
        let mut w = World::new(86);
        for gz in 0..3 {
            for gx in 0..3 {
                w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
            }
        }
        apply_editor_command(&mut w, "apply_editor_command spawn_entity kind=sphere dynamic=1 name=branch_sphere x=1 y=3 z=1").unwrap();
        let id = w.parcels().iter().find(|(_, _, p)| p.radius > 0.0).map(|(i, _, _)| *i).expect("sphere");
        w.define_script("brancher", vec![
            "@inc count 1".to_string(),
            "@if var:count ge 3".to_string(),
            "log reached {var:count}".to_string(),
            "@if pos_y gt 0".to_string(),
            "log nested-ok".to_string(),
            "@endif".to_string(),
            "@else".to_string(),
            "log below {var:count}".to_string(),
            "@endif".to_string(),
            "@if pos_y gt 0 log alive {self}".to_string(),
            "@if var:missing eq 0 log zero-default".to_string(),
        ]);
        apply_editor_command(&mut w, &format!("apply_editor_command attach_script id={} name=brancher", id.0)).unwrap();
        for _ in 0..5 {
            w.tick_all(0.016);
        }
        let logs: Vec<String> = w.recent_events(200).iter()
            .filter(|e| e.kind == "script_log")
            .map(|e| e.text.clone())
            .collect();
        assert!(logs.iter().any(|m| m.contains("reached 3") || m.contains("reached 4") || m.contains("reached 5")), "true branch logs: {:?}", logs);
        assert!(logs.iter().any(|m| m.contains("below 1") || m.contains("below 2")), "else branch logs: {:?}", logs);
        assert!(logs.iter().any(|m| m.contains("nested-ok")), "nested logs: {:?}", logs);
        assert!(logs.iter().any(|m| m.contains("zero-default")), "inline+default logs: {:?}", logs);
        assert!(!logs.iter().any(|m| m.contains("reached 1") || m.contains("reached 2")), "false positives: {:?}", logs);
        let listed = apply_editor_command(&mut w, &format!("apply_editor_command list_script_vars id={}", id.0)).unwrap();
        assert!(listed.contains("count=5"), "{}", listed);
        // @set overrides; editor set/clear commands work too.
        w.define_script("setter", vec!["@set mode 7".to_string(), "@set mode {var:count}".to_string()]);
        apply_editor_command(&mut w, &format!("apply_editor_command attach_script id={} name=setter", id.0)).unwrap();
        w.tick_all(0.016);
        assert_eq!(w.script_vars.get(&(id.0, "mode".to_string())).copied(), Some(5.0));
        apply_editor_command(&mut w, &format!("apply_editor_command set_script_var id={} name=hp value=42", id.0)).unwrap();
        assert_eq!(w.script_vars.get(&(id.0, "hp".to_string())).copied(), Some(42.0));
        // Vars round-trip through save/load with hash equality.
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1, "script_vars did not round-trip");
        assert_eq!(r.script_vars.get(&(id.0, "count".to_string())).copied(), Some(5.0));
        apply_editor_command(&mut w, &format!("apply_editor_command clear_script_vars id={}", id.0)).unwrap();
        assert!(w.script_vars.iter().all(|((eid, _), _)| *eid != id.0));
    }

    #[test]
    fn minimal_second_scenario_loads_ticks_and_roundtrips() {
        // Phase 12 proof: a different scenario (clay world, species and
        // recipe overrides, no village jobs) runs on the same core via
        // data alone — the content-pack shape of the generalized engine.
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../data/minimal.json");
        let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {}", path.display(), e));
        let mut w = World::from_scenario_json(&text).unwrap();
        assert_eq!(w.cells().len(), 12);
        assert_eq!(w.agents().len(), 1);
        assert_eq!(w.shrines().len(), 1);
        assert!(w.recipe("torch").is_some(), "scenario recipe not loaded");
        let aid = w.agents()[0].0;
        let mut a = w.agent(aid).unwrap();
        a.goods = 2.0;
        w.set_agent(aid, a);
        assert!(w.craft(aid, "torch").unwrap().starts_with("ok"));
        for _ in 0..30 {
            w.clock.advance(1);
            w.tick_all(1.0);
        }
        let saved = w.to_json();
        let h1 = w.snapshot_hash();
        let r = World::from_json(&saved).unwrap();
        assert_eq!(r.snapshot_hash(), h1, "minimal scenario state did not round-trip");
    }

    #[test]
    fn perf_budget_tiers_and_check_budget() {
        let ultra = DeviceTier::UltraLow.perf_budget();
        let low = DeviceTier::Low.perf_budget();
        let stdb = DeviceTier::Standard.perf_budget();
        assert!(ultra.max_agents < low.max_agents && low.max_agents < stdb.max_agents);
        assert!(ultra.max_cells < low.max_cells && low.max_cells < stdb.max_cells);
        assert_eq!(ultra.target_ms_per_tick, 16.0);
        let (mut w, ids) = cell_world();
        let settings = EngineSettings { device_tier: DeviceTier::UltraLow, granular: GranularBackend::RigidOnly, ..EngineSettings::default() };
        assert!(w.check_budget(&settings).unwrap().contains("budget ok"));
        for _ in 0..65 { w.spawn_agent(ids[1], 10.0, 80.0).unwrap(); }
        let err = w.check_budget(&settings).unwrap_err();
        assert!(err.contains("agents 65 > 64"), "budget err: {}", err);
    }
    // ----- completion batch tests (2026-12-10) -----
    fn completion_grid(w: &mut World, gw: i32, gh: i32) -> Vec<EntityId> {
        let mut ids = Vec::new();
        for gz in 0..gh { for gx in 0..gw { ids.push(w.spawn_cell(gx, gz, 1.0, MAT_DIRT)); } }
        ids
    }


    #[test]
    fn materials_computed_from_elements() {
        let mut w = World::new(1);
        // Stone composition from data/materials.json defaults: density
        // is the mass-weighted elemental mean (~1891), not the old
        // hand table (2600).
        let stone = w.material_def(MAT_STONE).clone();
        assert!(!stone.elements.is_empty(), "stone has no composition");
        assert!((stone.density - 1891.0).abs() < 2.0, "stone density {} not computed", stone.density);
        assert!(stone.flux_capacity > 15.0 && stone.resonance > 0.15, "stone flux/resonance {:?}", stone);
        // Explicit elements in JSON recompute, explicit numbers then win.
        w.load_materials_json(r#"{"materials":[{"id":3,"elements":[["Fe",1.0]],"crystallinity":0.5}]}"#).unwrap();
        let ironish = w.material_def(MAT_STONE).clone();
        assert!((ironish.density - 7870.0).abs() < 1.0, "pure Fe density way off: {}", ironish.density);
        // Unknown element is rejected.
        assert!(w.load_materials_json(r#"{"materials":[{"id":3,"elements":[["Xx",1.0]]}]}"#).is_err());
    }

    #[test]
    fn extended_materials_56_load_with_computed_props() {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../data/materials_extended.json"))
            .expect("materials_extended.json missing");
        let mut w = World::new(2);
        w.load_materials_json(&text).unwrap();
        let ext: Vec<_> = w.materials.iter().filter(|m| m.id >= 5).collect();
        assert!(ext.len() >= 56, "only {} extended materials", ext.len());
        for m in &ext {
            assert!(m.density > 50.0 && m.heat_capacity > 50.0, "{} bad computed props d={} h={}", m.name, m.density, m.heat_capacity);
            assert!(!m.elements.is_empty(), "{} has no composition", m.name);
        }
        let iron = w.materials.iter().find(|m| m.name == "iron").unwrap();
        assert!(iron.density > 6000.0, "iron density {}", iron.density);
    }

    #[test]
    fn deb_derived_matches_tuned_reference_species() {
        let grazer = SpeciesDef::grazer();
        let (_a, m) = grazer.deb_derived();
        assert!((m - 0.045).abs() < 0.002, "grazer derived maint {} != tuned 0.045", m);
        let plant = SpeciesDef::plant();
        let (a, mp) = plant.deb_derived();
        assert!((a - 0.12).abs() < 0.005, "plant derived assim {}", a);
        assert!(mp > 0.008 && mp < 0.035, "plant derived maint {}", mp);
        // Long-lived species maintain cheaper per unit time.
        let mut short = SpeciesDef::grazer(); short.lifespan = 600.0;
        let (_, ms) = short.deb_derived();
        assert!(ms > m * 1.3, "short-lived maint {} should exceed {}", ms, m);
    }

    #[test]
    fn anatomy_segments_mass_and_character_com() {
        let segs = anatomy_segments();
        let total: f64 = segs.iter().map(|s| s.mass_frac).sum();
        assert!((total - 1.0).abs() < 1e-9, "segment fractions sum {}", total);
        let ch = generate_character(42, 2000.0);
        assert!(ch.com_z > 0.4 * ch.height_m && ch.com_z < 0.7 * ch.height_m, "com_z {} for h {}", ch.com_z, ch.height_m);
        assert!(ch.total_inertia > 0.5 && ch.total_inertia < 30.0, "inertia {}", ch.total_inertia);
        let ch2 = generate_character(42, 2000.0);
        assert_eq!(ch, ch2, "same seed must reproduce the same character");
    }

    #[test]
    fn fungi_plant_mutualism_and_grazer_competition() {
        // Plant with fungi neighbour gains more energy than a lone plant.
        let run = |with_fungi: bool, with_rival: bool| -> f64 {
            let mut w = World::new(5);
            let ids = completion_grid(&mut w, 3, 3);
            let c = ids[1 * 3 + 1];
            let mut cell = w.cell(c).unwrap(); cell.water = 1.0; cell.detritus = 2.0; w.set_cell(c, cell);
            w.spawn_organism(c, SP_PLANT, 2.0, 0.5).unwrap();
            if with_fungi { w.spawn_organism(c, SP_FUNGI, 4.0, 0.5).unwrap(); }
            if with_rival {
                w.spawn_organism(c, SP_PLANT, 3.0, 0.5).unwrap();
                let g1 = w.spawn_organism(c, SP_GRAZER, 3.0, 1.0).unwrap();
                let g2 = w.spawn_organism(c, SP_GRAZER, 3.0, 1.0).unwrap();
                let _ = (g1, g2);
            }
            for _ in 0..150 {
                // keep the cell fed so the mutualism signal isn't
                // masked by detritus exhaustion in both arms
                let mut c2 = w.cell(c).unwrap(); c2.detritus = 2.0; c2.water = 1.0; w.set_cell(c, c2);
                w.tick_biology(1.0);
            }
            w.organisms().iter().filter(|(_, o)| o.species == SP_PLANT)
                .map(|(_, o)| o.biomass).sum::<f64>()
        };
        let solo = run(false, false);
        let sym = run(true, false);
        assert!(sym > solo * 1.03, "fungi mutualism no effect: solo {} sym {}", solo, sym);
        let crowded = run(false, true);
        assert!(crowded < solo * 1.6, "competition sanity: crowded {} solo {}", crowded, solo);
    }

    #[test]
    fn open_invention_without_recipe() {
        let mut w = World::new(9);
        let ids = completion_grid(&mut w, 3, 3);
        let agent = w.spawn_agent(ids[4], 10.0, 90.0).unwrap();
        let mut a = w.agent(agent).unwrap(); a.goods = 10.0; w.set_agent(agent, a);
        // Refuses before spending when broke.
        let broke = w.spawn_agent(ids[0], 10.0, 90.0).unwrap();
        assert!(w.invent(broke, &["wood", "sharp"], 5.0).is_err());
        let h1 = w.invent(agent, &["Wood", "sharp", "handle"], 2.0).unwrap();
        let h2 = w.invent(agent, &["handle", "wood", "sharp"], 2.0).unwrap();
        assert_eq!(h1, h2, "same tag set must hash to the same skill regardless of order/case");
        assert_eq!(w.agent(agent).unwrap().invented.iter().filter(|x| **x != 0).count(), 1, "re-invention must not duplicate");
        // Crafting works with no recipe anywhere in the data.
        let pid = w.craft_invented(agent, h1, 1.0).unwrap();
        assert!(w.parcel(pid).is_some());
        assert!(w.craft_invented(agent, 0xdead, 1.0).is_err(), "unknown skill must refuse");
        // Invented skills survive save/load.
        let saved = w.to_json();
        let w2 = World::from_json(&saved).unwrap();
        assert!(w2.agent(agent).unwrap().invented.contains(&h1), "invented skill lost in save/load");
    }

    #[test]
    fn caravan_route_travels_and_arrives() {
        let mut w = World::new(11);
        let ids = completion_grid(&mut w, 12, 3);
        let m1 = w.spawn_market(ids[1]).unwrap();
        let m2 = w.spawn_market(ids[10]).unwrap();
        let _ = (m1, m2);
        // Force stock on the destination market.
        for (mid, _) in w.markets() {
            let mut m = w.market(mid).unwrap(); m.goods_stock = 20.0; w.set_market(mid, m);
        }
        let mut departed = false; let mut arrived = false;
        for _ in 0..600 {
            w.clock.advance(1);
            w.tick_agents(1.0);
            if w.events.events.values().any(|e| e.kind == "caravan_departed") { departed = true; }
            if w.events.events.values().any(|e| e.kind == "caravan_arrived") { arrived = true; break; }
        }
        assert!(departed, "caravan never departed");
        assert!(arrived, "caravan never arrived within 600 ticks");
        assert!(w.caravan.is_none(), "caravan state not cleared after arrival");
    }

    #[test]
    fn save_migration_v1_loads_and_ticks() {
        let mut w = World::new(13);
        let ids = completion_grid(&mut w, 3, 3);
        w.spawn_agent(ids[4], 10.0, 90.0).unwrap();
        let mut v: serde_json::Value = serde_json::from_str(&w.to_json()).unwrap();
        // Downgrade to a v1-shaped save: strip version + truncate rows.
        v.as_object_mut().unwrap().remove("save_version");
        v.as_object_mut().unwrap().remove("inventions");
        v.as_object_mut().unwrap().remove("caravan");
        if let Some(agents) = v.get_mut("agents").and_then(|x| x.as_array_mut()) {
            for a in agents.iter_mut() { if let Some(r) = a.as_array_mut() { r.truncate(15); } }
        }
        let w2 = World::from_json(&v.to_string()).expect("v1 save must migrate and load");
        assert_eq!(w2.agents().len(), 1);
        let mut w2 = w2;
        w2.tick_agents(1.0); // must not panic on migrated defaults
    }

    #[test]
    fn save_migration_v3_to_v4() {
        let mut w = World::new(13);
        let ids = completion_grid(&mut w, 3, 3);
        let caster = w.spawn_agent(ids[4], 10.0, 90.0).unwrap();
        w.cast_thermal(caster, ids[1], 2.0).unwrap();
        let saved = w.to_json();
        assert!(saved.contains("\"save_version\":5"), "save is v5");
        assert!(saved.contains("\"format_version\":5"), "save has format_version");

        // Downgrade to v3: strip format_version and save_hash (v3 has save_version=3)
        let mut v: serde_json::Value = serde_json::from_str(&saved).unwrap();
        v.as_object_mut().unwrap().insert("save_version".to_string(), serde_json::Value::Number(3.into()));
        v.as_object_mut().unwrap().remove("format_version");
        v.as_object_mut().unwrap().remove("save_hash");

        let w2 = World::from_json(&v.to_string()).expect("v3 save must migrate to v5");
        assert_eq!(w2.agents().len(), 1);
        // migrated world should still tick without panicking
        let mut w2 = w2;
        w2.tick_agents(1.0);
    }

    // ----- Ring-Craft engine completion tests -----

    #[test]
    fn ledger_balances_after_cast_and_regen() {
        let (mut w, ids) = cell_world();
        let caster = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        assert!(w.flux_balance().abs() < 1e-9, "initial balance {}", w.flux_balance());
        w.cast_thermal(caster, ids[1], 2.0).unwrap();
        assert!(w.flux_balance().abs() < 1e-6, "balance after thermal {}", w.flux_balance());
        assert!(w.residue_total() > 0.0, "thermal cast left no residue");
        w.tick_agents(1.0);
        assert!(w.flux_balance().abs() < 1e-6, "balance after regen tick {}", w.flux_balance());
    }

    #[test]
    fn electricity_charge_conserves_and_sparks() {
        let (mut w, ids) = cell_world();
        w.set_charge(ids[1], 1000.0);
        w.tick_electric(1.0);
        let total: f64 = w.cells().iter().map(|(id, _)| w.charge_of(*id)).sum::<f64>() + w.ground_charge;
        assert!((total - 1000.0).abs() < 1e-6, "charge total {} != 1000", total);
        assert!(w.events.events.values().any(|e| e.kind == "spark"), "no breakdown spark");
    }

    #[test]
    fn inscription_prepare_trigger_and_break() {
        let (mut w, ids) = cell_world();
        let caster = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let mut a = w.agent(caster).unwrap(); a.goods = 5.0; w.set_agent(caster, a);
        let ins = w.inscribe(caster, "heat_trigger_glow", ids[1], 1.0).unwrap();
        assert!((w.agent(caster).unwrap().goods - 4.5).abs() < 1e-9, "medium not consumed");
        let state = w.inscription(ins).unwrap();
        assert_eq!(state.state, INSC_ARMED);
        // Heat the substrate cell past the trigger value (2.0): tick triggers it.
        let mut c = w.cell(ids[1]).unwrap(); c.heat = 5.0; w.set_cell(ids[1], c);
        w.tick_inscriptions(1.0);
        assert!(w.cell(ids[1]).unwrap().glow > 0.0, "heat-triggered inscription did not glow");
        w.break_inscription(ins).unwrap();
        assert_eq!(w.inscription(ins).unwrap().state, INSC_BROKEN);
        assert!(w.trigger_inscription(ins, None).is_err(), "broken inscription triggered");
        assert!(w.flux_balance().abs() < 1e-6, "inscription balance {}", w.flux_balance());
    }

    #[test]
    fn store_tap_transfer_conserve_energy() {
        let (mut w, ids) = cell_world();
        let caster = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        let cell = w.cell(ids[1]).unwrap();
        let res = w.spawn_reservoir([1.0, cell.ground_h + 0.3, 1.0], 50.0, 0.0).unwrap();
        let mut req = ActRequest::simple(CH_THERMAL, res, 4.0);
        req.pattern = Some("store_energy".to_string());
        let out = w.act_pattern(caster, req).unwrap();
        assert!((out.spent - 4.0).abs() < 1e-9);
        assert!((w.source(res).unwrap().amount - 3.6).abs() < 1e-9);
        assert!(w.flux_balance().abs() < 1e-6, "store balance {}", w.flux_balance());
        let mut req2 = ActRequest::simple(CH_THERMAL, res, 2.0);
        req2.pattern = Some("tap_energy".to_string());
        w.act_pattern(caster, req2).unwrap();
        assert!((w.agent(caster).unwrap().flux - 8.0).abs() < 1e-9, "tap did not return energy");
        assert!(w.flux_balance().abs() < 1e-6, "tap balance {}", w.flux_balance());
    }

    #[test]
    fn beliefs_adopt_spread_and_survive_save() {
        let (mut w, ids) = cell_world();
        w.load_lore_json(r#"{"lore":[{"id":"test-omen","kind":"omen","era":"village","region":"home_village","title":"Test Omen","text":"Crows mean rain.","practice":"watch_sky","confidence_seed":0.8}]}"#).unwrap();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let b = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        let cell = w.cell(ids[1]).unwrap();
        let shrine = w.spawn_parcel([1.0, cell.ground_h + 0.25, 1.0], Parcel::box_([0.5, 0.5, 0.5], 2.0, 0.9));
        w.set_shrine(shrine, Shrine { ceremonies: 0 });
        for _ in 0..300 {
            w.clock.advance(1);
            w.tick_beliefs(1.0);
            if w.belief_of(a, "test-omen") > 0.0 && w.belief_of(b, "test-omen") > 0.0 { break; }
        }
        assert!(w.belief_of(a, "test-omen") > 0.0, "agent a never adopted belief");
        assert!(w.belief_of(b, "test-omen") > 0.0, "belief never spread to agent b");
        let saved = w.to_json();
        let w2 = World::from_json(&saved).unwrap();
        assert_eq!(w2.belief_of(a, "test-omen"), w.belief_of(a, "test-omen"), "belief lost in save/load");
    }

    #[test]
    fn parcel_displaces_water_downhill() {
        let (mut w, ids) = cell_world();
        let mut center = w.cell(ids[1]).unwrap(); center.ground_h = 1.0; center.water = 1.0; w.set_cell(ids[1], center);
        let mut right = w.cell(ids[2]).unwrap(); right.ground_h = 0.5; right.water = 0.0; w.set_cell(ids[2], right);
        let _pid = w.spawn_parcel([1.0, 1.5, 0.0], Parcel::box_([2.0, 1.0, 2.0], 10.0, 0.8));
        let before = w.cell(ids[1]).unwrap().water;
        w.tick_parcel_water(1.0);
        assert!(w.cell(ids[2]).unwrap().water > 0.05, "displaced water did not reach downhill neighbour");
        assert!(w.cell(ids[1]).unwrap().water < before, "source cell water did not fall");
    }

    #[test]
    fn calendar_advances_and_seasons() {
        let (mut w, ids) = cell_world();
        let _ = ids;
        assert_eq!(w.season_at(0), 0);
        assert_eq!(w.season_at(24 * 90), 1);
        w.clock.tick = 24;
        w.tick_calendar(1.0);
        assert_eq!(w.calendar_day, 1);
    }

    #[test]
    fn materials_compute_electric_properties() {
        let mut w = World::new(3);
        w.load_materials_json(r#"{"materials":[{"id":60,"name":"ironx","elements":[["Fe",1.0]],"crystallinity":0.5}]}"#).unwrap();
        let iron = w.material_def(60);
        assert!(iron.electric_conductivity > 0.8, "iron conductivity {}", iron.electric_conductivity);
        assert!(iron.couplings[CH_ELECTRIC] > 0.8);
        let dirt = w.material_def(MAT_DIRT);
        assert!(iron.dielectric_strength < dirt.dielectric_strength,
            "metal dielectric {} should be below dirt {}", iron.dielectric_strength, dirt.dielectric_strength);
        // Explicit resonance_profile overrides computed couplings.
        w.load_materials_json(r#"{"materials":[{"id":60,"resonance_profile":[0,0,-0.5,0,0,0,0,0,0]}]}"#).unwrap();
        assert_eq!(w.material_def(60).couplings[CH_ELECTRIC], -0.5);
    }

    #[test]
    fn anatomy_leg_function_slows_with_fracture() {
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        assert!(leg_function(&w.agent(a).unwrap()) > 0.95);
        w.injure(a, "fracture", 0.8).unwrap();
        let ag = w.agent(a).unwrap();
        assert!(leg_function(&ag) < 0.7, "leg function {}", leg_function(&ag));
        assert!(move_factor(&ag) < 0.8, "move factor {}", move_factor(&ag));
        let segs = body_segment_states(&ag);
        assert!(segs.iter().any(|s| s.segment.contains("leg_l") && s.damage > 0.3), "leg damage missing: {:?}", segs);
    }

    #[test]
    fn save_v3_roundtrip_preserves_ringcraft_state() {
        let (mut w, ids) = cell_world();
        let caster = w.spawn_agent(ids[1], 10.0, 80.0).unwrap();
        w.cast_thermal(caster, ids[1], 2.0).unwrap();
        w.cast_electric(caster, ids[1], 3.0).unwrap();
        let cell = w.cell(ids[1]).unwrap();
        let res = w.spawn_reservoir([1.0, cell.ground_h + 0.3, 1.0], 50.0, 5.0).unwrap();
        let _ = res;
        let h1 = w.snapshot_hash();
        let saved = w.to_json();
        assert!(saved.contains("\"save_version\":5"), "save is not v5");
        let w2 = World::from_json(&saved).unwrap();
        assert_eq!(w2.snapshot_hash(), h1, "v3 round-trip hash mismatch");
        assert!(w2.flux_balance().abs() < 1e-6, "loaded balance {}", w2.flux_balance());
    }

    #[test]
    fn long_chain_storm_spark_fire_detritus() {
        let (mut w, ids) = cell_world();
        let plant = w.spawn_organism(ids[1], SP_PLANT, 2.0, 0.5).unwrap();
        let det0 = w.cell(ids[1]).unwrap().detritus;
        w.set_charge(ids[1], 1000.0);
        w.tick_electric(1.0);
        assert!(w.events.events.values().any(|e| e.kind == "spark"), "chain: no spark");
        assert!(w.cell(ids[1]).unwrap().heat > 1.0, "chain: spark left no heat");
        w.tick_fire(1.0);
        assert!(w.organism(plant).is_none(), "chain: plant survived spark-fire");
        assert!(w.cell(ids[1]).unwrap().detritus > det0, "chain: dead plant did not become detritus");
    }

    #[test]
    fn electric_shock_injures_via_resolver() {
        let (mut w, ids) = cell_world();
        let a = w.spawn_agent(ids[1], 10.0, 90.0).unwrap();
        w.set_charge(ids[1], 1000.0);
        w.tick_electric(1.0);
        let ag = w.agent(a).unwrap();
        assert!(ag.nerve > 0.0, "shock did not injure via resolver: nerve {}", ag.nerve);
        assert!(w.events.events.values().any(|e| e.kind == "shock"), "no shock event");
    }

    #[test]
    fn fixed_structure_weathers_on_wet_ground() {
        let (mut w, ids) = cell_world();
        let mut c = w.cell(ids[1]).unwrap(); c.wet_history = 1.0; w.set_cell(ids[1], c);
        let mut p = Parcel::box_([1.0, 1.0, 1.0], 5.0, 0.8);
        p.fixed = true; p.fuel = 2.0;
        let pid = w.spawn_parcel([1.0, 1.5, 0.0], p);
        w.tick_weathering(10.0);
        let after = w.parcel(pid).unwrap();
        assert!(after.fuel < 2.0 && after.ash > 0.0, "structure did not weather: fuel {} ash {}", after.fuel, after.ash);
        assert!((after.fuel + after.ash - 2.0).abs() < 1e-9, "weathering mass not conserved");
    }

    #[test]
    fn structure_sets_glb_model_path() {
        // A house structure should attach house.glb to its root parcel and
        // expose it on the entity snapshot's model_path.
        let scen = r#"{"seed":1,"material":"dirt","heights":[[10.0,10.0,10.0,10.0],[10.0,10.0,10.0,10.0],[10.0,10.0,10.0,10.0],[10.0,10.0,10.0,10.0]],"structures":[{"gx":1,"gz":1,"kind":"house"},{"gx":2,"gz":2,"kind":"market"},{"gx":3,"gz":3,"kind":"well"}]}"#;
        let w = World::from_scenario_json(scen).unwrap();
        let snaps = w.get_all_entities_for_scene();
        let with_model: Vec<_> = snaps.iter().filter(|e| e.model_path.as_deref().map(|s| !s.is_empty()).unwrap_or(false)).collect();
        assert!(!with_model.is_empty(), "expected structures with GLB model_path");
        let paths: Vec<&str> = with_model.iter().filter_map(|e| e.model_path.as_deref()).collect();
        assert!(paths.iter().any(|p| p.contains("house")), "house*.glb not attached: {:?}", paths);
        assert!(paths.iter().any(|p| p.contains("market.glb")), "market.glb not attached: {:?}", paths);
        assert!(paths.iter().any(|p| p.contains("well.glb")), "well.glb not attached: {:?}", paths);
    }

    #[test]
    fn spawn_character_body_segments_sum_and_bond() {
        let (mut w, ids) = cell_world();
        let body = w.spawn_character_body(ids[1], 42, 70.0).unwrap();
        assert_eq!(body.len(), anatomy_segments().len());
        let total: f64 = body.iter().filter_map(|id| w.parcel(*id)).map(|p| p.mass).sum();
        assert!((total - 70.0).abs() < 1e-6, "segment mass sum {}", total);
        assert!(w.muscles().len() >= 9, "body muscles missing: {}", w.muscles().len());
    }

    #[test]
    fn save_migration_upgrades_v2_to_current() {
        let mut w = World::new(314);
        let c = w.spawn_cell(0, 0, 1.0, MAT_GRASS);
        let a = w.spawn_agent(c, 15.0, 95.0).unwrap();
        w.tick_person_mind(a, &w.agent(a).unwrap(), 1.0);
        let mut raw: serde_json::Value = serde_json::from_str(&w.to_json()).unwrap();
        if let Some(obj) = raw.as_object_mut() {
            obj.insert("save_version".into(), serde_json::json!(2));
            obj.remove("save_hash");
            obj.remove("cell_size_m");
            obj.remove("day_length_irl_sec");
            obj.remove("agent_inventory");
            obj.remove("persons");
            if let Some(arr) = obj.get_mut("agents").and_then(|x| x.as_array_mut()) {
                for row in arr.iter_mut() {
                    if let Some(r) = row.as_array_mut() {
                        r.truncate(38);
                    }
                }
            }
        }
        let w2 = World::from_json(&raw.to_string()).expect("migrated v2 save must load");
        assert_eq!(w2.cell_size_m, 1.0);
        assert_eq!(w2.day_length_irl_sec, 1800.0);
        assert!(w2.agent(a).is_some());
    }

    #[test]
    fn mud_to_brick_to_bunker_chain() {
        let mut w = World::new(515);
        let c1 = w.spawn_cell(0, 0, 2.0, MAT_MUD);
        let c2 = w.spawn_cell(1, 0, 2.0, MAT_DIRT);
        let actor = w.spawn_agent(c1, 15.0, 95.0).unwrap();
        for _ in 0..5 {
            w.shape_brick(actor, 0, 0).unwrap();
        }
        assert!(w.agent_inventory_summary(actor).contains("mud_brick:5.000"));
        assert!((w.cell(c1).unwrap().ground_h - 0.75).abs() < 1e-6);
        let bid = w.build_from_bricks(actor, 1, 0, "bunker").unwrap();
        assert!(w.parcel(bid).is_some());
        assert!((w.cell(c2).unwrap().ground_h - 1.6).abs() < 1e-6);
        assert!(w.events.events.values().any(|ev| ev.kind == "shaped_brick"));
        assert!(w.events.events.values().any(|ev| ev.kind == "built_from_bricks"));
    }

    #[test]
    fn universal_affordance_actions_work_on_any_item() {
        let mut w = World::new(616);
        let c = w.spawn_cell(0, 0, 2.0, MAT_DIRT);
        let actor = w.spawn_agent(c, 40.0, 90.0).unwrap();
        assert!(compute_affordances("stick").can_swing);
        assert!(compute_affordances("apple").edible && compute_affordances("apple").throwable);
        assert!(compute_affordances("sandal").throwable && compute_affordances("sandal").can_swing);
        assert!(compute_affordances("mud").can_shape_brick && compute_affordances("mud").playable);
        assert!(w.improvise_action(actor, "stick", "swing").unwrap().contains("improvised tool"));
        assert!(w.improvise_action(actor, "apple", "use_as_ball").unwrap().contains("ball"));
        assert!(w.improvise_action(actor, "sandal", "throw").unwrap().contains("threw"));
        assert!(w.improvise_action(actor, "mud", "play_mud").unwrap().contains("played"));
        assert!(w.improvise_action(actor, "stick", "dig_hole").unwrap().contains("hole"));
        assert!(w.improvise_action(actor, "apple", "eat").unwrap().contains("ate"));
        assert!((w.cell(c).unwrap().ground_h - 1.8).abs() < 1e-6);
        assert!(w.improvise_action(actor, "boulder", "throw").is_err());
    }

    #[test]
    fn village_social_politics_crime_and_inheritance() {
        let mut w = World::new(717);
        let c = w.spawn_cell(0, 0, 2.0, MAT_DIRT);
        let dump = w.spawn_cell(2, 0, 2.0, MAT_MUD);
        w.dump_cells.push(dump.0);

        let guard = w.spawn_agent(c, 10.0, 95.0).unwrap();
        let thief = w.spawn_agent(c, 90.0, 80.0).unwrap();
        let victim = w.spawn_agent(c, 15.0, 95.0).unwrap();
        let heir = w.spawn_agent(c, 15.0, 95.0).unwrap();

        w.agent_faction.insert(guard.0, "Civic Reformers".into());
        w.agent_faction.insert(thief.0, "Merchant League".into());
        w.agent_team.insert(guard.0, "Watch Patrol".into());
        w.set_rank(guard, Rank { rank: 3, superior: 0 });

        if let Some(mut va) = w.agent(victim) {
            va.coins = 40.0;
            va.food = 8.0;
            va.partner_id = heir.0;
            w.set_agent(victim, va);
        }
        if let Some(mut ta) = w.agent(thief) {
            ta.coins = 0.0;
            ta.hunger = 88.0;
            ta.regulation_violations = 1;
            w.set_agent(thief, ta);
        }
        w.agent_traits.insert((thief.0, "greed".into()), 0.9);
        w.agent_traits.insert((thief.0, "conscientiousness".into()), 0.1);
        w.agent_inventory.entry(victim.0).or_default().insert("mud_brick".into(), 4.0);
        w.agent_inventory.entry(guard.0).or_default().insert("waste".into(), 0.5);

        let mut g_agent = w.agent(guard).unwrap();
        w.tick_social_behavior(guard, &mut g_agent, 1.0);
        w.set_agent(guard, g_agent);
        assert!(w.events.events.values().any(|e| e.kind == "arrest"), "guard should fine offender");

        // Trigger inheritance on victim death -> partner heir receives coins + inventory
        if let Some(mut va) = w.agent(victim) { va.health = 0.0; w.set_agent(victim, va); }
        w.tick_agents(1.0);
        assert!(w.agent(victim).is_none());
        let h_after = w.agent(heir).expect("heir should remain alive");
        assert!(h_after.coins >= 40.0, "heir should inherit victim coins");
        assert!(w.agent_inventory_summary(heir).contains("mud_brick:4.000"));
        assert!(w.events.events.values().any(|e| e.kind == "inheritance"));
        assert!(w.events.events.values().any(|e| e.kind == "waste_dumped"));
        let summary = w.person_summary_json(guard).unwrap();
        assert!(summary.contains("Civic Reformers") && summary.contains("Watch Patrol"));
    }

    #[test]
    fn animal_fights_and_food_chain() {
        let mut w = World::new(818);
        let c = w.spawn_cell(0, 0, 2.0, MAT_GRASS);
        let pred = w.spawn_organism(c, 4, 6.0, 2.0).unwrap(); // predator
        let cow = w.spawn_organism(c, 18, 12.0, 2.0).unwrap(); // cow (large livestock)
        let dog = w.spawn_organism(c, 19, 5.0, 1.5).unwrap(); // dog
        assert!(w.organism(pred).is_some() && w.organism(cow).is_some() && w.organism(dog).is_some());
        for _ in 0..4 {
            w.tick_biology(1.0);
        }
        assert!(
            w.events.events.values().any(|e| e.kind == "animal_fight"),
            "expected animal_fight event between predator/cow/dog"
        );
    }

    #[test]
    fn medicine_treats_active_disorder() {
        let mut w = World::new(919);
        let c = w.spawn_cell(0, 0, 2.0, MAT_GRASS);
        let sick = w.spawn_agent(c, 10.0, 70.0).unwrap();
        let mut sa = w.agent(sick).unwrap();
        sa.ill = 0.6;
        w.set_agent(sick, sa);
        w.ecs.entity_from_id(sick.0).set(ConditionList(vec![Condition {
            id: "flu_test".into(),
            disorder_id: "influenza".into(),
            name: "Influenza".into(),
            severity: 0.6,
            max_severity: 0.6,
            duration_ticks: 500,
            total_duration_ticks: 500,
            stat_modifiers: BTreeMap::new(),
        }]));
        w.agent_inventory.entry(sick.0).or_default().insert("antiviral".into(), 2.0);
        w.tick_agents(1.0);
        let sa_after = w.agent(sick).unwrap();
        assert!(sa_after.ill < 0.6, "medicine should reduce illness severity");
        assert!(w.events.events.values().any(|e| e.kind == "medicine_administered"));
    }

    #[test]
    fn universal_npc_learning_and_emergent_morality() {
        let mut w = World::new(1024);
        let c = w.spawn_cell(0, 0, 2.0, MAT_GRASS);
        let a = w.spawn_agent(c, 20.0, 90.0).unwrap();
        w.ensure_person(a);
        let care0 = w.persons[&a.0].personality.morals["care"];
        let fair0 = w.persons[&a.0].personality.morals["fairness"];
        assert!((0.39..=0.61).contains(&care0), "morals should start as weak innate priors");
        let _ = w.events.push(w.clock.tick, vec![a.0], "show_compassion", "helped neighbor", None);
        let ag = w.agent(a).unwrap();
        w.tick_person_mind(a, &ag, 1.0);
        assert!(w.persons[&a.0].personality.morals["care"] > care0, "care moral should rise from compassion");
        assert!(w.persons[&a.0].implicit_values.contains_key("show_compassion"));
        let _ = w.events.push(w.clock.tick, vec![a.0], "crime", "stole coin", None);
        w.tick_person_mind(a, &ag, 1.0);
        assert!(w.persons[&a.0].personality.morals["fairness"] < fair0, "fairness moral should shift from crime");
    }

    #[test]
    fn npc_lod_and_species_profile_gating() {
        let mut w = World::new(1025);
        let c = w.spawn_cell(0, 0, 2.0, MAT_GRASS);
        let a = w.spawn_agent(c, 20.0, 90.0).unwrap();
        apply_editor_command(&mut w, &format!("npc_lod {} 0", a.0)).unwrap();
        apply_editor_command(&mut w, &format!("npc_species {} canine", a.0)).unwrap();
        apply_editor_command(&mut w, &format!("npc_mode {} scripted", a.0)).unwrap();
        let sum = w.person_summary_json(a).unwrap();
        assert!(sum.contains("\"lod\":0"));
        assert!(sum.contains("\"species_profile\":\"canine\""));
        assert!(sum.contains("\"mode\":\"scripted\""));
    }

    #[test]
    fn npc_individual_backstory_and_randomize() {
        let mut w = World::new(1026);
        let c = w.spawn_cell(0, 0, 2.0, MAT_GRASS);
        let a = w.spawn_agent(c, 20.0, 90.0).unwrap();
        apply_editor_command(&mut w, &format!("npc_backstory {} Raised by harbor fishers after the storm", a.0)).unwrap();
        let sum1 = w.person_summary_json(a).unwrap();
        assert!(sum1.contains("Raised by harbor fishers"));
        assert!(sum1.contains("\"mode\":\"authored\""));
        apply_editor_command(&mut w, &format!("npc_randomize {}", a.0)).unwrap();
        let sum2 = w.person_summary_json(a).unwrap();
        assert!(sum2.contains("\"mode\":\"free\""));
        assert!(!sum2.contains("Raised by harbor fishers"));
    }

    #[test]
    fn muscle_pulls_displaced_segment_back() {
        let (mut w, ids) = cell_world();
        let body = w.spawn_character_body(ids[1], 42, 70.0).unwrap();
        let foot = body[10];
        let orig = w.position(foot).unwrap();
        let mut displaced = orig; displaced[0] += 1.0;
        w.set_position(foot, displaced);
        for _ in 0..8 { w.tick_muscles(1.0); }
        let now = w.position(foot).unwrap();
        assert!((now[0] - orig[0]).abs() < 0.5, "muscle did not pull foot back: orig {:?} now {:?}", orig, now);
    }

}


// ============================================================================
// Willpower budget — depletes on difficult/resisted actions, recovers on rest
// ============================================================================
impl World {
    pub fn tick_willpower(&mut self, _aid: EntityId, a: &mut Agent, dt: f64) {
        // Base recovery: rest (low activity) recovers willpower slowly
        if a.goal == 0 || a.goal == 1 { // idle or wander
            a.willpower_budget = (a.willpower_budget + 0.5 * dt).min(100.0);
        }
        // High stress drains willpower
        if a.fear > 70.0 {
            a.willpower_budget = (a.willpower_budget - 1.0 * dt).max(0.0);
        }
        if a.ill > 0.5 {
            a.willpower_budget = (a.willpower_budget - 0.5 * dt).max(0.0);
        }
        // Low willpower increases social_need (need for support)
        if a.willpower_budget < 20.0 {
            a.social_need = (a.social_need + 0.3 * dt).min(100.0);
        }
    }

    // ============================================================================
    // Attention limit — gates how many objects/agents can be noticed per tick
    // ============================================================================
    pub fn tick_attention(&mut self, _aid: EntityId, a: &mut Agent, dt: f64) {
        // Attention decays toward baseline
        if a.attention > 1.0 {
            a.attention = (a.attention - 0.1 * dt).max(1.0);
        }
    }

    /// Register a surprise event that spikes attention for the agent.
    pub fn surprise_notice(&mut self, aid: EntityId, intensity: f64) {
        if let Some(mut a) = self.agent(aid) {
            a.attention = (a.attention + intensity * 10.0).min(5.0);
            self.set_agent(aid, a);
        }
    }

    // ============================================================================
    // Social behavior — treachery, manipulation, alliances, betrayal,
    // nepotism, power struggles, religious/political behavior
    // ============================================================================
    pub fn tick_social_behavior(&mut self, aid: EntityId, a: &mut Agent, dt: f64) {
        // Get personality traits for social behavior modulation
        let mach = self.agent_traits.get(&(aid.0, "machiavellianism".to_string())).copied().unwrap_or(0.5).clamp(0.0, 1.0);
        let psych = self.agent_traits.get(&(aid.0, "psychopathy".to_string())).copied().unwrap_or(0.5).clamp(0.0, 1.0);
        let narc = self.agent_traits.get(&(aid.0, "narcissism".to_string())).copied().unwrap_or(0.5).clamp(0.0, 1.0);
        let agree = self.agent_traits.get(&(aid.0, "agreeableness".to_string())).copied().unwrap_or(0.5).clamp(0.0, 1.0);

        // Power struggle: high machiavellianism + narcissism seeks dominance
        if mach > 0.7 && narc > 0.6 && a.willpower_budget > 30.0 {
            if self.rng.next_f64() < 0.005 * dt {
                a.willpower_budget = (a.willpower_budget - 10.0).max(0.0);
                let _ = self.events.push(self.clock.tick, vec![aid.0], "power_strive",
                    "agent seeks greater influence", None);
            }
        }

        // Betrayal/treachery: high psychopathy + low agreeableness + opportunity
        if psych > 0.7 && agree < 0.3 && a.willpower_budget > 20.0 {
            if self.rng.next_f64() < 0.003 * dt {
                a.willpower_budget = (a.willpower_budget - 5.0).max(0.0);
                let _ = self.events.push(self.clock.tick, vec![aid.0], "contemplate_betrayal",
                    "agent considers betraying an ally", None);
            }
        }

        // Manipulation: high machiavellianism tries to influence others
        if mach > 0.6 && a.social_need > 40.0 {
            if self.rng.next_f64() < 0.004 * dt {
                a.willpower_budget = (a.willpower_budget - 3.0).max(0.0);
                let _ = self.events.push(self.clock.tick, vec![aid.0], "manipulate",
                    "agent attempts social manipulation", None);
            }
        }

        // Religious behavior: high neuroticism + low openness seeks meaning
        let neuro = self.agent_traits.get(&(aid.0, "neuroticism".to_string())).copied().unwrap_or(0.5).clamp(0.0, 1.0);
        let open = self.agent_traits.get(&(aid.0, "openness".to_string())).copied().unwrap_or(0.5).clamp(0.0, 1.0);
        if neuro > 0.7 && open < 0.3 && a.social_need > 50.0 {
            if self.rng.next_f64() < 0.002 * dt {
                let _ = self.events.push(self.clock.tick, vec![aid.0], "religious_urge",
                    "agent seeks spiritual meaning", None);
            }
        }

        // Political struggle: form alliances for common interests
        if a.social_need > 60.0 && a.willpower_budget > 40.0 {
            if self.rng.next_f64() < 0.003 * dt {
                let _ = self.events.push(self.clock.tick, vec![aid.0], "form_alliance",
                    "agent seeks alliance for common interest", None);
            }
        }

        // Hatred: NPCs express hatred toward low-trust entities
        if let Some(rel) = self.relations(aid) {
            for (other_id, trust_val) in rel.trust.clone() {
                if trust_val < -0.7 && self.rng.next_f64() < 0.002 * dt {
                    a.willpower_budget = (a.willpower_budget - 2.0).max(0.0);
                    let _ = self.events.push(self.clock.tick, vec![aid.0, other_id], "express_hatred",
                        format!("agent expresses hatred toward entity {}", other_id).as_str(), None);
                }
            }
        }

        // Pity/compassion: NPCs help suffering allies (high injury/illness)
        if let Some(rel) = self.relations(aid) {
            for (other_id, trust_val) in rel.trust.clone() {
                if trust_val > 0.4 {
                    if let Some(other) = self.agent(EntityId(other_id)) {
                        if other.injury > 0.6 || other.ill > 0.6 {
                            if self.rng.next_f64() < 0.003 * dt {
                                a.willpower_budget = (a.willpower_budget - 1.0).max(0.0);
                                a.social_need = (a.social_need - 5.0).max(0.0);
                                let _ = self.events.push(self.clock.tick, vec![aid.0, other_id], "show_compassion",
                                    format!("agent shows compassion to entity {}", other_id).as_str(), None);
                            }
                        }
                    }
                }
            }
        }

        // Provocation: NPCs provoke others for amusement
        if psych > 0.6 && agree < 0.4 && self.rng.next_f64() < 0.003 * dt {
            a.willpower_budget = (a.willpower_budget - 2.0).max(0.0);
            let _ = self.events.push(self.clock.tick, vec![aid.0], "provoke",
                "agent provokes others for amusement", None);
        }

        // Fighting for same person: love triangle - agents fight rivals for same partner
        if a.partner_id != 0 {
            if let Some(rel2) = self.relations(aid) {
                for (other_id, _) in rel2.trust.clone() {
                    if other_id != aid.0 {
                        if let Some(other) = self.agent(EntityId(other_id)) {
                            if other.partner_id == a.partner_id && psych > 0.6 && a.willpower_budget > 20.0 {
                                let _ = self.events.push(self.clock.tick, vec![aid.0, other_id, a.partner_id], "fight_for_partner",
                                    format!("agent fights rival {} for partner {}", other_id, a.partner_id).as_str(), None);
                                a.willpower_budget = (a.willpower_budget - 5.0).max(0.0);
                                a.injury = (a.injury + 0.1).min(1.0);
                                recompute_injury(a);
                            }
                        }
                    }
                }
            }
        }

        // Desperate betrayal: low willpower + high social need triggers betrayal
        if a.willpower_budget < 20.0 && a.social_need > 80.0 && psych > 0.5 {
            if self.rng.next_f64() < 0.004 * dt {
                a.willpower_budget = (a.willpower_budget - 10.0).max(0.0);
                let _ = self.events.push(self.clock.tick, vec![aid.0], "desperate_betrayal",
                    "agent betrays due to desperation", None);
            }
        }

        // Nepotism: favoritism toward family/kin (kin map in Relations)
        if let Some(rel) = self.relations(aid) {
            for (other_id, role) in rel.kin.clone() {
                if self.rng.next_f64() < 0.002 * dt {
                    a.willpower_budget = (a.willpower_budget + 1.0).min(100.0);
                    let _ = self.events.push(self.clock.tick, vec![aid.0, other_id], "nepotism",
                        format!("agent shows nepotism to family entity {} ({})", other_id, role).as_str(), None);
                }
            }
        }

        // Multi marriage: agents can have multiple spouses (count agents with same partner_id)
        if agree > 0.4 && psych < 0.4 && self.rng.next_f64() < 0.001 * dt {
            if a.partner_id != 0 && a.partner_id != u64::MAX {
                let spouse_count = self.agents().into_iter().filter(|(oid, other)| {
                    *oid != aid && other.partner_id == a.partner_id
                }).count();
                if spouse_count < 3 {
                    let _ = self.events.push(self.clock.tick, vec![aid.0], "multi_marriage",
                        "agent forms additional marriage bond", None);
                }
            }
        }

        // Reciprocity & fairness:
        // Cheating detection - detect low-trust entities (broken promises)
        if let Some(rel) = self.relations(aid) {
            for (other_id, trust_val) in rel.trust.clone() {
                if trust_val < -0.5 && self.rng.next_f64() < 0.005 * dt {
                    a.willpower_budget = (a.willpower_budget - 5.0).max(0.0);
                    a.fear = (a.fear + 10.0).min(100.0);
                    let _ = self.events.push(self.clock.tick, vec![aid.0, other_id], "detect_cheating",
                        format!("agent detects cheating by entity {}", other_id).as_str(), None);
                }
            }
        }

        // Gratitude - repay kindness (based on high trust)
        if let Some(rel) = self.relations(aid) {
            for (other_id, trust_val) in rel.trust.clone() {
                if trust_val > 0.6 && self.rng.next_f64() < 0.003 * dt {
                    a.willpower_budget = (a.willpower_budget + 2.0).min(100.0);
                    let _ = self.events.push(self.clock.tick, vec![aid.0, other_id], "show_gratitude",
                        format!("agent shows gratitude to entity {}", other_id).as_str(), None);
                }
            }
        }

        // Revenge - punish those who wronged the agent (low trust)
        if psych > 0.5 && agree < 0.4 {
            if let Some(rel) = self.relations(aid) {
                for (other_id, trust_val) in rel.trust.clone() {
                    if trust_val < -0.5 && self.rng.next_f64() < 0.003 * dt {
                        a.willpower_budget = (a.willpower_budget - 3.0).max(0.0);
                        let _ = self.events.push(self.clock.tick, vec![aid.0, other_id], "revenge",
                            format!("agent seeks revenge on entity {}", other_id).as_str(), None);
                    }
                }
            }
        }

        // Political/personality friction: misunderstandings & arguments with nearby agents
        let my_pos = self.position(aid).unwrap_or([0.0, 0.0, 0.0]);
        let my_fac = self.agent_faction.get(&aid.0).cloned();
        let greed = self.agent_traits.get(&(aid.0, "greed".to_string())).copied().unwrap_or(0.3).clamp(0.0, 1.0);
        let consc = self.agent_traits.get(&(aid.0, "conscientiousness".to_string())).copied().unwrap_or(0.5).clamp(0.0, 1.0);
        let neighbors: Vec<(EntityId, f64, f64)> = self.agents().into_iter()
            .filter(|(oid, _)| *oid != aid)
            .filter_map(|(oid, oa)| {
                let op = self.position(oid)?;
                let d2 = (op[0] - my_pos[0]).powi(2) + (op[2] - my_pos[2]).powi(2);
                if d2 <= 25.0 { Some((oid, oa.coins, oa.food)) } else { None }
            })
            .take(4)
            .collect();
        for (oid, ocoins, ofood) in neighbors {
            let diff_fac = my_fac.is_some() && self.agent_faction.get(&oid.0) != my_fac.as_ref();
            let friction = if diff_fac { 0.025 } else { 0.006 } + (1.0 - agree) * 0.012 + neuro * 0.01;
            if self.rng.next_f64() < friction * dt.min(1.0) {
                self.adjust_trust(aid, oid.0, -0.06);
                let kind = if diff_fac || agree < 0.45 { "argument" } else { "misunderstanding" };
                let e = self.agent_traits.entry((aid.0, "wrath".to_string())).or_insert(0.0);
                *e = (*e + 0.02).clamp(0.0, 1.0);
                let _ = self.events.push(self.clock.tick, vec![aid.0, oid.0], kind,
                    &format!("{} erupted between villagers", kind), None);
            }
            // Crime / theft: desperate or greedy low-conscientiousness agent steals from wealthier neighbor
            let desperate = a.hunger > 75.0 && a.coins < 1.0 && ofood >= 1.0;
            let greedy_theft = greed > 0.7 && consc < 0.35 && ocoins > a.coins + 8.0;
            if (desperate || greedy_theft) && self.rng.next_f64() < 0.04 * dt.min(1.0) {
                let stolen_coins = if greedy_theft { ocoins.min(3.0) } else { 0.0 };
                let stolen_food = if desperate { ofood.min(1.0) } else { 0.0 };
                if let Some(mut victim) = self.agent(oid) {
                    victim.coins = (victim.coins - stolen_coins).max(0.0);
                    victim.food = (victim.food - stolen_food).max(0.0);
                    self.set_agent(oid, victim);
                }
                a.coins += stolen_coins;
                a.food += stolen_food;
                a.regulation_violations += 1;
                self.adjust_trust(oid, aid.0, -0.25);
                let _ = self.events.push(self.clock.tick, vec![aid.0, oid.0], "crime",
                    &format!("theft committed ({:.1} coins, {:.1} food)", stolen_coins, stolen_food), None);
            }
            // Watch Patrol / high-rank guard detects recent violation & arrests/fines
            let is_guard = self.agent_team.get(&aid.0).map(|t| t == "Watch Patrol").unwrap_or(false)
                || self.rank(aid).map(|r| r.rank >= 2).unwrap_or(false);
            if is_guard {
                if let Some(mut suspect) = self.agent(oid) {
                    if suspect.regulation_violations > 0 {
                        let fine = suspect.coins.min(4.0);
                        suspect.coins -= fine;
                        suspect.regulation_violations -= 1;
                        self.set_agent(oid, suspect);
                        a.coins += fine * 0.25;
                        let _ = self.events.push(self.clock.tick, vec![aid.0, oid.0], "arrest",
                            &format!("guard fined offender {:.1} coins", fine), None);
                    }
                }
            }
        }

        // Punishment of cheaters - punish agents with very low trust
        if let Some(rel) = self.relations(aid) {
            for (other_id, trust_val) in rel.trust.clone() {
                if trust_val < -0.7 && self.rng.next_f64() < 0.004 * dt {
                    a.willpower_budget = (a.willpower_budget - 2.0).max(0.0);
                    let _ = self.events.push(self.clock.tick, vec![aid.0, other_id], "punish_cheater",
                        format!("agent punishes cheater entity {}", other_id).as_str(), None);
                }
            }
        }

        // Cooperation - agents work together toward shared goals
        if agree > 0.5 && self.rng.next_f64() < 0.003 * dt {
            if let Some(partner) = self.agents().into_iter().find(|(oid, other)| {
                *oid != aid && other.willpower_budget > 30.0
            }) {
                a.willpower_budget = (a.willpower_budget + 1.0).min(100.0);
                let _ = self.events.push(self.clock.tick, vec![aid.0, partner.0 .0], "cooperate",
                    format!("agent cooperates with entity {}", partner.0 .0).as_str(), None);
            }
        }

    }

    /// Decay existing emotions by half-life and remove expired ones.
    /// Appraise recent events to create new targeted emotions.
    pub fn tick_emotion(&mut self, aid: EntityId, a: &mut Agent, dt: f64) {
        let _now = self.clock.tick;

        // Decay existing emotions by half-life
        a.emotions.retain_mut(|e| {
            let decay = (0.5_f64).powf(dt as f64 / e.half_life as f64);
            e.intensity = (e.intensity * decay as f32).max(0.0);
            e.intensity > 0.01
        });

        // Appraise recent events involving this agent
        let recent = self.events.recent(50);
        for ev in &recent {
            // Is this agent involved?
            if !ev.actors.contains(&aid.0) {
                continue;
            }
            // Find the target (other actor in the event)
            let target = ev.actors.iter().find(|&&x| x != aid.0).copied();
            let target = match target {
                Some(t) if t != aid.0 => t,
                _ => continue,
            };

            // Appraise event kind → emotion
            let (kind, valence, intensity, half_life) = match ev.kind.as_str() {
                "theft" => ("anger", -0.8, 0.6, 200.0),
                "promise_broken" => ("betrayal", -0.9, 0.7, 300.0),
                "promise_kept" => ("trust", 0.6, 0.4, 200.0),
                "treated" => ("gratitude", 0.5, 0.3, 150.0),
                "birth" => ("joy", 0.7, 0.5, 250.0),
                "death" => ("grief", -0.9, 0.8, 400.0),
                "conceived" => ("affection", 0.6, 0.5, 250.0),
                "predation" => ("fear", -0.7, 0.6, 200.0),
                "injured" => ("anger", -0.6, 0.5, 200.0),
                "form_alliance" => ("trust", 0.4, 0.3, 150.0),
                _ => continue,
            };

            // Don't duplicate: check if we already have a recent emotion of this kind for this target
            let already_has = a.emotions.iter().any(|e| {
                e.kind == kind && e.target == Some(target) && e.intensity > 0.1
            });
            if already_has {
                continue;
            }

            a.emotions.push(Emotion {
                kind: kind.to_string(),
                valence,
                intensity,
                half_life,
                target: Some(target),
            });
        }
    }

    /// Called from tick_agents for each agent — runs all behavior subsystems.
    pub fn tick_agent_behavior(&mut self, aid: EntityId, a: &mut Agent, dt: f64) {
        let tick_now = self.clock.tick;
        self.tick_willpower(aid, a, dt);
        self.tick_attention(aid, a, dt);
        self.tick_emotion(aid, a, dt);
        if tick_now % 10 == (aid.0 % 10) {
            self.tick_contagion(aid, a, dt);
        }
        self.tick_bodily_coupling(aid, a, dt);
        if tick_now % 5 == (aid.0 % 5) {
            self.tick_social_behavior(aid, a, dt);
        }
    }

    /// Contagion: disease spread, fear contagion, behavior contagion.
    /// Uses susceptibility.infect and immunity to modulate infection chance.
    /// Adds ingestion transmission alongside airborne/contact.
    fn tick_contagion(&mut self, aid: EntityId, a: &mut Agent, dt: f64) {
        let tick_now = self.clock.tick;
        let disorders_data = self.disorders_data.clone();
        let (cgx, cgz) = self.position(aid).map(|p| (p[0].round() as i32, p[2].round() as i32)).unwrap_or((0, 0));

        // ---- Disease spread (spatial, all transmission types) ----
        // Check nearby agents within 2 cells for infectious disorders
        if let Some(nearby_agents) = self.agents_by_cell(&(cgx, cgz)) {
            for (oid, opos) in nearby_agents {
                if oid == aid { continue; }
                let other_conditions = self.conditions(oid);
                if let Some(data) = &disorders_data {
                    for oc in &other_conditions {
                        if let Some(disorder) = data.disorders.iter().find(|d| d.id == oc.disorder_id) {
                            let transmissible = matches!(disorder.transmission.as_str(), "airborne" | "contact" | "ingestion");
                            if !transmissible { continue; }
                            let dx2 = opos[0] - self.position(aid).unwrap_or([0.0, 0.0, 0.0])[0];
                            let dz2 = opos[2] - self.position(aid).unwrap_or([0.0, 0.0, 0.0])[2];
                            let dist2 = dx2 * dx2 + dz2 * dz2;
                            if dist2 <= 4.0 {
                                // Base chance modified by susceptibility and immunity
                                let susceptibility_mult = a.susceptibility.get(&disorder.id).map(|s| s.infect).unwrap_or(1.0);
                                let immunity_reduction = 1.0 - a.immunity.clamp(0.0, 1.0);
                                let base_chance = 0.01 * dt * disorder.base_severity * susceptibility_mult * immunity_reduction;
                                if self.rng.next_f64() < base_chance {
                                    let _ = self.try_contract_disorder(aid, &disorder.id, oc.severity, tick_now);
                                }
                            }
                        }
                    }
                }
            }
        }

        // ---- Fear contagion: nearby fearful agents raise this agent's fear ----
        let nearby = self.agents_near(aid, 6.0);
        for (oid, opos) in nearby.iter().cloned() {
            if oid == aid { continue; }
            let other = self.agent(oid);
            if let Some(o) = other {
                if o.fear > 70.0 && a.fear < 90.0 {
                    let dx = opos[0] - self.position(aid).unwrap_or([0.0, 0.0, 0.0])[0];
                    let dz = opos[2] - self.position(aid).unwrap_or([0.0, 0.0, 0.0])[2];
                    let dist = (dx * dx + dz * dz).sqrt();
                    if dist < 6.0 {
                        let fear_transfer = (o.fear - 70.0) * 0.02 * dt * (1.0 - dist / 6.0);
                        a.fear = (a.fear + fear_transfer).min(100.0);
                    }
                }
            }
        }

        // ---- Behavior contagion: nearby agents' goals influence this agent (mimicry) ----
        if a.willpower_budget < 30.0 && self.rng.next_f64() < 0.002 * dt {
            // Low willpower makes agent more susceptible to copying nearby goals
            for (oid, _) in nearby {
                if oid == aid { continue; }
                let other = self.agent(oid);
                if let Some(o) = other {
                    if o.goal != GOAL_IDLE && o.goal != a.goal && a.goal == GOAL_IDLE {
                        // Copy a nearby non-idle goal when idle and low willpower
                        a.goal = o.goal;
                        let _ = self.events.push(tick_now, vec![aid.0], "goal_copied",
                            format!("copied goal from agent {}", oid.0).as_str(), None);
                        break;
                    }
                }
            }
        }
    }

    /// Returns all agents within `radius` world meters of `aid` (excluding aid itself).
    fn agents_near(&self, aid: EntityId, radius: f64) -> Vec<(EntityId, [f64; 3])> {
        let mut out: Vec<(EntityId, [f64; 3])> = Vec::new();
        let Some(apos) = self.position(aid) else { return out };
        let eff_r = radius * self.cell_size_m.min(10.0).max(1.0);
        let r2 = eff_r * eff_r;
        self.ecs.query::<(&TransformComp, &Agent)>().build().each_entity(|e, (t, _)| {
            let id = EntityId(*e.id());
            if id == aid { return; }
            let dx = t.x - apos[0];
            let dz = t.z - apos[2];
            if dx * dx + dz * dz <= r2 {
                out.push((id, [t.x, t.y, t.z]));
            }
        });
        out.sort_by_key(|(id, _)| id.0);
        out
    }

    /// Returns agents in the same or adjacent cell as `cell` (for disease spread).
    fn agents_by_cell(&self, cell: &(i32, i32)) -> Option<Vec<(EntityId, [f64; 3])>> {
        let (gx, gz) = *cell;
        let mut out: Vec<(EntityId, [f64; 3])> = Vec::new();
        self.ecs.query::<(&TransformComp, &Agent)>().build().each_entity(|e, (t, _)| {
            let (cell_gx, cell_gz) = self.pos_to_cell(t.x, t.z);
            if (cell_gx - gx).abs() <= 2 && (cell_gz - gz).abs() <= 2 {
                out.push((EntityId(*e.id()), [t.x, t.y, t.z]));
            }
        });
        if out.is_empty() { None } else { out.sort_by_key(|(id, _)| id.0); Some(out) }
    }

    /// Bodily coupling: tight coupling between bodily systems so that
    /// failure in one cascades into others — the core of lifelike NPCs.
    ///
    /// Couplings implemented:
    ///   * Blood loss → shock → consciousness: blood < 0.3 forces rest/IDLE,
    ///     drains willpower, reduces attention, accelerates health loss.
    ///   * Temperature → digestion/enzyme rate: cold increases hunger burn
    ///     (energy spent staying warm), extreme heat accelerates thirst and
    ///     illness vulnerability.
    ///   * Injury → pain → behavior change: pain (from burn/cut/bruise/
    ///     fracture/nerve) increases fear, reduces willpower, reduces attention.
    fn tick_bodily_coupling(&mut self, aid: EntityId, a: &mut Agent, dt: f64) {
        let tick_now = self.clock.tick;
        // ---- Blood loss → shock → consciousness ----
        let blood = a.blood;
        let blood_critical = blood < 0.3;
        let blood_low = blood < 0.5;

        if blood_critical {
            // Shock: force rest (IDLE goal) when critically low on blood
            if a.goal != 0 && a.goal != 3 { // not IDLE or REST
                a.goal = 3; // REST
                let _ = self.events.push(tick_now, vec![aid.0], "shock",
                    "agent in shock from blood loss, forced to rest", None);
            }
            // Willpower drains fast in shock
            a.willpower_budget = (a.willpower_budget - 2.0 * dt).max(0.0);
            // Attention collapses
            a.attention = (a.attention * 0.5).max(0.1);
            // Health drains faster from shock
            a.health = (a.health - 1.0 * dt).max(0.0);
        } else if blood_low {
            // Mild shock: willpower and attention degrade
            a.willpower_budget = (a.willpower_budget - 0.5 * dt).max(0.0);
            a.attention = (a.attention * 0.95).max(0.5);
        }

        // ---- Temperature → digestion/enzyme rate ----
        // Cold: body burns more energy to stay warm → faster hunger
        // Heat: faster thirst (already in agent_physiology) + faster illness
        if let Some(cell) = self.cell(EntityId(a.home_cell)) {
            let temp = cell.temp_c;
            if temp < 10.0 {
                // Cold stress: hunger burns faster (thermoregulation cost)
                let cold_stress = (10.0 - temp) * 0.3 * dt;
                a.hunger = (a.hunger + cold_stress).min(100.0);
            } else if temp > 35.0 {
                // Extreme heat: thirst already handled in physiology, but
                // heat also increases illness vulnerability
                let heat_stress = (temp - 35.0) * 0.2 * dt;
                a.thirst = (a.thirst + heat_stress).min(100.0);
            }
        }

        // ---- Injury → pain → behavior change ----
        // Pain computed from injury severities and nerve damage
        let pain = (a.burn * 0.3 + a.cut * 0.3 + a.bruise * 0.2 +
                    a.fracture * 0.4 + a.nerve * 0.5 + a.ill * 0.2)
            .min(1.0);

        if pain > 0.2 {
            // Pain increases fear
            a.fear = (a.fear + pain * 0.5 * dt).min(100.0);
            // Pain drains willpower (hard to focus when hurting)
            a.willpower_budget = (a.willpower_budget - pain * 1.0 * dt).max(0.0);
            // Pain reduces attention (hard to concentrate)
            a.attention = (a.attention * (1.0 - pain * 0.3 * dt)).max(0.2);
            // Severe pain forces rest
            if pain > 0.7 && a.goal == 0 {
                a.goal = 3; // REST
                let _ = self.events.push(tick_now, vec![aid.0], "pain_rest",
                    "agent rests due to severe pain", None);
            }
        }

        // ---- Coupling: low blood + high pain = shock accelerates ----
        if blood_critical && pain > 0.5 {
            a.health = (a.health - 0.5 * dt).max(0.0);
            a.fear = (a.fear + 0.3 * dt).min(100.0);
        }

        // ---- Coupling: illness reduces willpower and attention ----
        if a.ill > 0.5 {
            a.willpower_budget = (a.willpower_budget - 0.3 * dt).max(0.0);
            a.attention = (a.attention * 0.98).max(0.3);
        }
    }
}
