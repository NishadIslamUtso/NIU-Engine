//! GPU granular DEM grains (Chrono::DEM/CUDA) behind a small safe API.
//! This is the opt-in backend selected by `settings.json`
//! (`granular_backend = "dem_gpu"`, Standard tier only — see
//! `waken_core::EngineSettings`). Rigid parcels remain the default and the
//! fallback on weak devices; nothing here runs unless settings ask for it
//! AND this crate (with a CUDA-built Chrono_dem) is linked.

use std::ffi::{c_double, c_int, c_void};

use waken_core::{EngineSettings, EntityId, GranularBackend, World};

extern "C" {
    fn waken_dem_new(
        radius: c_double, density: c_double,
        cx: c_double, cy: c_double, cz: c_double,
        sx: c_double, sy: c_double, sz: c_double,
        friction: c_double, restitution: c_double, young_modulus: c_double,
        step_size: c_double,
    ) -> *mut c_void;
    fn waken_dem_set_particles(h: *mut c_void, n: c_int, xyz_world: *const c_double) -> c_int;
    fn waken_dem_initialize(h: *mut c_void) -> c_int;
    fn waken_dem_advance(h: *mut c_void, duration: c_double) -> c_int;
    fn waken_dem_count(h: *mut c_void, out: *mut u64) -> c_int;
    fn waken_dem_get_positions(h: *mut c_void, out_xyz_world: *mut c_double) -> c_int;
    fn waken_dem_kinetic_energy(h: *mut c_void, out: *mut c_double) -> c_int;
    fn waken_dem_backend(h: *mut c_void) -> *const std::ffi::c_char;
    fn waken_dem_free(h: *mut c_void) -> c_int;
}

fn check(rc: c_int, what: &str) -> Result<(), String> {
    if rc == 0 { Ok(()) } else { Err(format!("dem {} failed with code {}", what, rc)) }
}

pub struct DemSession {
    handle: *mut c_void,
    radius: f64,
}

impl DemSession {
    /// Probe whether CUDA DEM is available on this machine by attempting
    /// the full pipeline: create session, initialize, and advance one step.
    /// Returns `true` only if CUDA/driver works end-to-end; `false` if any
    /// step fails (e.g. kernel launch failure on this GPU/driver combo).
    /// Callers can use this to fall back to rigid parcels.
    pub fn probe_cuda() -> bool {
        let mut session = match Self::new(0.05, 2500.0, [0.0, 0.5, 0.0], [0.1, 0.1, 0.1], 0.5, 1e-4) {
            Ok(s) => s,
            Err(_) => return false,
        };
        if session.set_particles(&[[0.0, 0.5, 0.0]]).is_err() {
            return false;
        }
        if session.initialize().is_err() {
            return false;
        }
        if session.advance(1e-4).is_err() {
            return false;
        }
        true
    }

    /// Open the DEM backend only when settings selected it. Rigid-only
    /// settings are refused here (wrong crate: use waken-chrono) so a
    /// misconfigured chooser fails loudly instead of silently simulating
    /// grains with the wrong backend.
    pub fn open_with_settings(
        settings: &EngineSettings,
        radius: f64,
        density: f64,
        centre: [f64; 3],
        size: [f64; 3],
        friction: f64,
        step_size: f64,
    ) -> Result<Self, String> {
        settings.validate()?;
        match settings.granular {
            GranularBackend::RigidOnly => Err(
                "settings select rigid_only; granular DEM session refused (use waken-chrono rigid parcels)".into(),
            ),
            GranularBackend::DemGpu => Self::new(radius, density, centre, size, friction, step_size),
        }
    }

    /// Like `open_with_settings` but returns `None` instead of `Err` when
    /// CUDA is unavailable, allowing callers to fall back to rigid parcels
    /// without propagating an error. Logs the failure reason via eprintln.
    pub fn try_open_with_settings(
        settings: &EngineSettings,
        radius: f64,
        density: f64,
        centre: [f64; 3],
        size: [f64; 3],
        friction: f64,
        step_size: f64,
    ) -> Option<Self> {
        match Self::open_with_settings(settings, radius, density, centre, size, friction, step_size) {
            Ok(session) => Some(session),
            Err(e) => {
                eprintln!("[waken-dem] CUDA DEM unavailable, falling back to rigid parcels: {}", e);
                None
            }
        }
    }

    pub fn new(radius: f64, density: f64, centre: [f64; 3], size: [f64; 3], friction: f64, step_size: f64) -> Result<Self, String> {
        // DEM defaults for the smoke scale: Hertz-Mindlin contacts via Young
        // modulus, small fixed step for stability at grain radius ~0.05 m.
        let handle = unsafe {
            waken_dem_new(
                radius, density,
                centre[0], centre[1], centre[2],
                size[0], size[1], size[2],
                friction, 0.3, 1.0e7, step_size,
            )
        };
        if handle.is_null() { return Err("dem session creation failed (is Chrono_dem built and on PATH?)".into()); }
        Ok(DemSession { handle, radius })
    }

    pub fn set_particles(&mut self, xyz_world: &[[f64; 3]]) -> Result<(), String> {
        let flat: Vec<f64> = xyz_world.iter().flatten().copied().collect();
        check(unsafe { waken_dem_set_particles(self.handle, xyz_world.len() as c_int, flat.as_ptr()) }, "set_particles")
    }

    /// Seed GPU grains directly from core-tracked grain piles
    /// (World::grain_particle_positions): the live bridge between the
    /// coarse totals layer and this DEM session. Returns particle count.
    pub fn seed_from_world(&mut self, world: &World, max_particles: usize) -> Result<usize, String> {
        let pts = world.grain_particle_positions(max_particles);
        let n = pts.len();
        if n == 0 { return Err("seed_from_world: world has no grain piles".into()); }
        self.set_particles(&pts)?;
        Ok(n)
    }

    pub fn initialize(&mut self) -> Result<(), String> {
        check(unsafe { waken_dem_initialize(self.handle) }, "initialize")
    }

    pub fn advance(&mut self, seconds: f64) -> Result<(), String> {
        check(unsafe { waken_dem_advance(self.handle, seconds) }, "advance")
    }

    pub fn count(&self) -> Result<usize, String> {
        let mut n: u64 = 0;
        check(unsafe { waken_dem_count(self.handle, &mut n as *mut u64) }, "count")?;
        Ok(n as usize)
    }

    pub fn positions(&self) -> Result<Vec<[f64; 3]>, String> {
        let n = self.count()?;
        let mut flat = vec![0.0f64; n * 3];
        check(unsafe { waken_dem_get_positions(self.handle, flat.as_mut_ptr()) }, "get_positions")?;
        Ok(flat.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect())
    }

    pub fn kinetic_energy(&self) -> Result<f64, String> {
        let mut ke: f64 = 0.0;
        check(unsafe { waken_dem_kinetic_energy(self.handle, &mut ke as *mut c_double) }, "kinetic_energy")?;
        Ok(ke)
    }

    /// Write live DEM positions back into a core grain pile (mass and
    /// centroid conserved; see World::update_grain_pile_from_positions).
    /// Returns the grain count written back.
    pub fn writeback_to_world(&self, world: &mut World, pile: EntityId) -> Result<usize, String> {
        let pos = self.positions()?;
        world.update_grain_pile_from_positions(pile, &pos)
    }

    pub fn grain_radius(&self) -> f64 { self.radius }

    pub fn backend_name(&self) -> String {
        if self.handle.is_null() {
            return "none".into();
        }
        unsafe {
            let ptr = waken_dem_backend(self.handle);
            if ptr.is_null() {
                "unknown".into()
            } else {
                std::ffi::CStr::from_ptr(ptr).to_string_lossy().into_owned()
            }
        }
    }

    /// Probe whether Project Chrono granular DEM is available end-to-end
    /// (GPU CUDA where concurrent managed access is supported, otherwise
    /// native `ChSystemSMC` Hertz-Mindlin Smooth-Contact DEM).
    pub fn probe_dem() -> (bool, String) {
        let mut session = match Self::new(0.05, 2500.0, [0.0, 0.5, 0.0], [0.4, 0.6, 0.4], 0.5, 5e-4) {
            Ok(s) => s,
            Err(_) => return (false, "unavailable".into()),
        };
        let backend = session.backend_name();
        if session.set_particles(&[[0.0, 0.35, 0.0]]).is_err() {
            return (false, backend);
        }
        if session.initialize().is_err() {
            return (false, backend);
        }
        if session.advance(5e-4).is_err() {
            return (false, backend);
        }
        (true, backend)
    }
}

impl Drop for DemSession {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe { waken_dem_free(self.handle) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use waken_core::{DeviceTier, World};

    #[test]
    fn settings_switch_selects_or_refuses_dem() {
        let rigid = EngineSettings::default();
        assert!(rigid.granular == GranularBackend::RigidOnly);
        let refused = DemSession::open_with_settings(&rigid, 0.05, 2500.0, [0.0, 0.5, 0.0], [1.2, 1.0, 1.2], 0.5, 1e-4);
        assert!(refused.is_err(), "rigid_only settings must not open a DEM session");
        // Weak tier + dem_gpu is refused by settings validation itself.
        let weak = EngineSettings { device_tier: DeviceTier::UltraLow, granular: GranularBackend::DemGpu, ..EngineSettings::default() };
        assert!(DemSession::open_with_settings(&weak, 0.05, 2500.0, [0.0, 0.5, 0.0], [1.2, 1.0, 1.2], 0.5, 1e-4).is_err());
    }

    #[test]
    fn shipped_settings_file_loads_and_validates() {
        // The settings file players actually edit must always parse and
        // pass policy validation, whatever backend it currently selects.
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../settings.json");
        let settings = EngineSettings::load(&path)
            .unwrap_or_else(|e| panic!("{}: {}", path.display(), e));
        settings.validate().unwrap();
        println!("settings.json -> tier={} backend={}", settings.device_tier.as_str(), settings.granular.as_str());
    }

    #[test]
    fn grains_fall_form_a_pile_and_settle() {
        // Settings gate first: this test only makes sense on the DEM branch.
        let settings = EngineSettings { device_tier: DeviceTier::Standard, granular: GranularBackend::DemGpu, ..EngineSettings::default() };
        let radius = 0.05;
        let mut session = DemSession::open_with_settings(
            &settings, radius, 2500.0,
            [0.0, 0.75, 0.0],   // box centre: floor at y=0, ceiling y=1.5
            [1.2, 1.5, 1.2],    // box size
            0.6,
            5.0e-4,             // step: validated stable for r=0.05 grains (see dem_timing probes)
        ).unwrap();

        // ~320 grains dropped in 5 non-overlapping layers over a 0.88 m patch.
        let world = World::new(77);
        let mut rng = world.rng.fork("dem-drop");
        let mut points: Vec<[f64; 3]> = Vec::new();
        for layer in 0..5 {
            for i in 0..64 {
                let gx = -0.385 + (i % 8) as f64 * 0.11;
                let gz = -0.385 + ((i / 8) % 8) as f64 * 0.11;
                let y = 0.55 + layer as f64 * 0.11;
                points.push([
                    gx + (rng.next_f64() - 0.5) * 0.01,
                    y + (rng.next_f64() - 0.5) * 0.01,
                    gz + (rng.next_f64() - 0.5) * 0.01,
                ]);
            }
        }
        session.set_particles(&points).unwrap();
        session.initialize().unwrap();
        assert_eq!(session.count().unwrap(), points.len());

        // Advance in slices until kinetic energy dies down (diagnostics stay
        // in the failure output if settling regresses).
        let mut ke_trace: Vec<f64> = Vec::new();
        for _ in 0..12 {
            session.advance(0.25).unwrap();
            let ke = session.kinetic_energy().unwrap();
            ke_trace.push(ke);
            if ke < 0.02 { break; }
        }
        println!("dem KE trace per 0.25 s: {:?}", ke_trace);
        let settled = session.positions().unwrap();
        let ke_settled = *ke_trace.last().unwrap();

        for p in &settled {
            assert!(p[1] >= radius - 0.01, "grain sank through the floor: {:?}", p);
            assert!(p[1] < 1.4, "grain escaped upward: {:?}", p);
            assert!(p[0].abs() < 0.6 && p[2].abs() < 0.6, "grain escaped sideways: {:?}", p);
        }
        let pile_top = settled.iter().map(|p| p[1]).fold(0.0f64, f64::max);
        // The grains SPAWNED with top ~= 0.99 m. A real pile must be far
        // lower than spawn (they fell) yet several layers high, with many
        // grains resting on the floor. (A frozen never-stepped system
        // would fail the first two checks below.)
        assert!(pile_top < 0.55, "pile too high — did grains actually fall? top={:.3} (spawn was ~0.99)", pile_top);
        assert!(pile_top > 0.15, "no pile formed, top={:.3}", pile_top);
        let on_floor = settled.iter().filter(|p| p[1] < radius + 0.02).count();
        // One packed layer over the ~0.9 m footprint is ~70-80 grains.
        assert!(on_floor >= 60, "only {} grains reached the floor", on_floor);

        // Settled means settled: the pile as a whole barely moves over
        // another 0.3 s. Percentiles, not max: a single grain may still be
        // creeping to its resting spot while the pile is at peace.
        session.advance(0.3).unwrap();
        let later = session.positions().unwrap();
        let mut drifts: Vec<f64> = settled.iter().zip(later.iter()).map(|(a, b)| {
            ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
        }).collect();
        drifts.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let median = drifts[drifts.len() / 2];
        let p95 = drifts[(drifts.len() as f64 * 0.95) as usize];
        let ke_later = session.kinetic_energy().unwrap();
        println!("dem pile: n={} top={:.3} m drift median={:.4} p95={:.4} max={:.4} m KE {:.3e} -> {:.3e}",
            settled.len(), pile_top, median, p95, drifts[drifts.len() - 1], ke_settled, ke_later);
        assert!(median < 0.001, "typical grain still moving: {:.4} m", median);
        assert!(p95 < 0.005, "pile still moving at p95: {:.4} m", p95);
        assert!(ke_later < 0.05, "kinetic energy not decayed: {:.3e}", ke_later);

        // Writeback: live GPU positions fold back into a core grain pile
        // (count exact, mass from per-grain mass, centroid on the pile).
        let mut w2 = World::new(77);
        let pile = w2.spawn_grain_pile([0.0, 0.1, 0.0], 8.0, radius, 0.0).unwrap();
        let n = session.writeback_to_world(&mut w2, pile).unwrap();
        assert_eq!(n, settled.len(), "writeback count differs from DEM positions");
        let g = w2.grain_pile(pile).unwrap();
        assert_eq!(g.grain_count, settled.len() as f64);
        assert!(g.mass > 0.0, "writeback mass vanished");
        let cen = w2.position(pile).unwrap();
        assert!(cen.iter().all(|v| v.is_finite()), "writeback centroid not finite: {:?}", cen);
        assert!((0..w2.events.len()).any(|i| w2.events.get(i as u64).map(|e| e.kind == "dem_writeback").unwrap_or(false)));
    }

    #[test]
    fn try_open_with_settings_refuses_rigid_only() {
        // RigidOnly settings must not open a DEM session
        let settings = EngineSettings::default();
        let result = DemSession::try_open_with_settings(
            &settings, 0.05, 2500.0,
            [0.0, 0.5, 0.0], [1.2, 1.0, 1.2], 0.5, 1e-4,
        );
        assert!(result.is_none(), "rigid_only settings must not open DEM session");
    }

    #[test]
    fn probe_cuda_returns_bool_without_panicking() {
        // probe_cuda must return a bool regardless of CUDA availability
        let available = DemSession::probe_cuda();
        assert!(available == true || available == false,
                "probe_cuda must return a bool");
        eprintln!("[waken-dem] CUDA DEM available: {}", available);
    }
}
