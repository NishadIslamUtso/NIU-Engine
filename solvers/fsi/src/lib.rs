//! waken-fsi: Chrono::FSI SPH fluid-solid coupling behind a small stateful
//! session API (C++ shim in `fsi_session.cpp`, pattern from the upstream
//! demo_FSI-SPH_ObjectDrop, BSD-3).
//!
//! Coordinates are Chrono-native **Z-up** (x,y horizontal, z up) — the same
//! convention as waken-dem; Y-up world mapping is the caller's job.
//! Two-way coupling: the SPH fluid exerts real forces on rigid boxes
//! (`body_force`) and the boxes displace the fluid.

use std::ffi::c_void;
use std::ptr::NonNull;

mod ffi {
    use std::ffi::c_void;

    extern "C" {
        pub fn sphs_new(spacing: f64, step_size: f64, max_velocity: f64) -> *mut c_void;
        pub fn sphs_add_box(
            s: *mut c_void,
            id: u64,
            px: f64, py: f64, pz: f64,
            sx: f64, sy: f64, sz: f64,
            qw: f64, qx: f64, qy: f64, qz: f64,
            mass: f64,
        ) -> i32;
        pub fn sphs_construct(s: *mut c_void, dx: f64, dy: f64, dz: f64, ox: f64, oy: f64, oz: f64) -> i32;
        pub fn sphs_initialize(s: *mut c_void) -> i32;
        pub fn sphs_step(s: *mut c_void, meta_dt: f64) -> i32;
        pub fn sphs_body_pose(s: *mut c_void, id: u64, pos3: *mut f64, quat4_wxyz: *mut f64) -> i32;
        pub fn sphs_body_vel(s: *mut c_void, id: u64, vel3: *mut f64) -> i32;
        pub fn sphs_body_force(s: *mut c_void, id: u64, force3: *mut f64) -> i32;
        pub fn sphs_free(s: *mut c_void);
    }
}

fn check(rc: i32, what: &str) -> Result<(), String> {
    if rc == 0 {
        Ok(())
    } else {
        Err(format!("{what} failed (rc={rc})"))
    }
}

/// A live SPH tank + rigid-body FSI session. Create with [`SphSession::open`],
/// add boxes, `construct` the fluid block, `initialize`, then `step`.
pub struct SphSession {
    ptr: NonNull<c_void>,
    /// Core parcel ids seeded (maintained by the caller for writeback).
    seeded: Vec<u64>,
}

// SAFETY: SphSession owns a C++ session via a raw pointer. The session is
// exclusively owned by the sim thread (via SolverState in niu-core) and never
// accessed from multiple threads. The C++ FSI session is not thread-safe, but
// we ensure single-threaded access by keeping it in SolverState which lives on
// the sim thread. This makes Send/Sync safe for our usage pattern.
unsafe impl Send for SphSession {}
unsafe impl Sync for SphSession {}

impl SphSession {
    /// Open a session: particle `spacing` (m), fixed CFD/MBD `step_size` (s),
    /// and the SPH `max_velocity` used for the time-step estimate (m/s).
    pub fn open(spacing: f64, step_size: f64, max_velocity: f64) -> Result<Self, String> {
        let raw = unsafe { ffi::sphs_new(spacing, step_size, max_velocity) };
        let ptr = NonNull::new(raw).ok_or_else(|| "sphs_new failed (no CUDA device?)".to_string())?;
        Ok(Self { ptr, seeded: Vec::new() })
    }

    fn as_ptr(&self) -> *mut c_void {
        self.ptr.as_ptr()
    }

    /// Add a rigid box (Z-up position/size, quaternion wxyz, mass in kg).
    pub fn add_box(
        &mut self,
        id: u64,
        pos: [f64; 3],
        size: [f64; 3],
        quat_wxyz: [f64; 4],
        mass: f64,
    ) -> Result<(), String> {
        check(
            unsafe {
                ffi::sphs_add_box(
                    self.as_ptr(), id,
                    pos[0], pos[1], pos[2],
                    size[0], size[1], size[2],
                    quat_wxyz[0], quat_wxyz[1], quat_wxyz[2], quat_wxyz[3],
                    mass,
                )
            },
            "sphs_add_box",
        )
    }

    /// Create the fluid block filling `domain` (x,y,z extents) from `origin`
    /// (bottom point, x/y centered as in the upstream demo). Top stays open.
    pub fn construct(&mut self, domain: [f64; 3], origin: [f64; 3]) -> Result<(), String> {
        check(
            unsafe { ffi::sphs_construct(self.as_ptr(), domain[0], domain[1], domain[2], origin[0], origin[1], origin[2]) },
            "sphs_construct",
        )
    }

    pub fn initialize(&mut self) -> Result<(), String> {
        check(unsafe { ffi::sphs_initialize(self.as_ptr()) }, "sphs_initialize")
    }

    /// Advance the coupled system by `meta_dt` seconds (communication step;
    /// internally the fixed CFD/MBD step divides it).
    pub fn step(&mut self, meta_dt: f64) -> Result<(), String> {
        check(unsafe { ffi::sphs_step(self.as_ptr(), meta_dt) }, "sphs_step")
    }

    /// Body pose: Z-up position and quaternion (w,x,y,z).
    pub fn body_pose(&self, id: u64) -> Result<([f64; 3], [f64; 4]), String> {
        let mut pos = [0.0; 3];
        let mut quat = [1.0, 0.0, 0.0, 0.0];
        check(
            unsafe { ffi::sphs_body_pose(self.as_ptr(), id, pos.as_mut_ptr(), quat.as_mut_ptr()) },
            "sphs_body_pose",
        )?;
        Ok((pos, quat))
    }

    /// Body linear velocity (Z-up, m/s).
    pub fn body_vel(&self, id: u64) -> Result<[f64; 3], String> {
        let mut vel = [0.0; 3];
        check(unsafe { ffi::sphs_body_vel(self.as_ptr(), id, vel.as_mut_ptr()) }, "sphs_body_vel")?;
        Ok(vel)
    }

    /// Fluid force currently applied to the body by the SPH solver (N, Z-up).
    pub fn body_force(&self, id: u64) -> Result<[f64; 3], String> {
        let mut force = [0.0; 3];
        check(unsafe { ffi::sphs_body_force(self.as_ptr(), id, force.as_mut_ptr()) }, "sphs_body_force")?;
        Ok(force)
    }

    /// Record a seeded body id for later writeback.
    pub fn seed_box(&mut self, id: u64) {
        if !self.seeded.contains(&id) {
            self.seeded.push(id);
        }
    }

    /// Get the list of seeded body ids.
    pub fn seeded_ids(&self) -> &[u64] {
        &self.seeded
    }

    // --- Coordinate transforms (Z-up <-> Y-up) ---
    // World is Y-up; Chrono is Z-up. Right-handed mapping:
    // chrono = (x, -z, y), world = (x, z, -y). Quaternion vector
    // part follows the same axis remap (angle preserved, proper rotation).

    pub fn to_chrono_pos(p: [f64; 3]) -> [f64; 3] {
        [p[0], -p[2], p[1]]
    }

    pub fn to_world_pos(p: [f64; 3]) -> [f64; 3] {
        [p[0], p[2], -p[1]]
    }

    pub fn to_chrono_quat(q: [f64; 4]) -> [f64; 4] {
        [q[0], q[1], -q[3], q[2]]
    }

    pub fn to_world_quat(q: [f64; 4]) -> [f64; 4] {
        [q[0], q[1], q[3], -q[2]]
    }
}

impl Drop for SphSession {
    fn drop(&mut self) {
        unsafe { ffi::sphs_free(self.as_ptr()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A light box dropped into the SPH tank: it falls in, the fluid pushes
    /// back (measured force), and it ends up lower, finite, and not through
    /// the floor. Mirrors upstream demo_FSI-SPH_ObjectDrop at smaller scale.
    #[test]
    fn sph_object_drop_floats_with_real_fluid_force() {
        let spacing = 0.05;
        let step = 1e-4;
        let meta = 5.0 * step;
        let mut s = SphSession::open(spacing, step, 4.0).expect("open sph session (CUDA required)");
        // 0.20 x 0.20 x 0.10 box at density 500 kg/m3 -> mass 2 kg, dropped
        // with its center at z=0.92 over a 0.8-deep tank (fluid top ~0.8).
        s.add_box(1, [0.0, 0.0, 0.92], [0.20, 0.20, 0.10], [1.0, 0.0, 0.0, 0.0], 2.0)
            .expect("add box");
        s.seed_box(1);
        s.construct([0.6, 0.6, 0.8], [0.0, 0.0, 0.0]).expect("construct fluid");
        s.initialize().expect("initialize");

        let (start, _) = s.body_pose(1).expect("start pose");
        for _ in 0..2000 {
            s.step(meta).expect("step");
        }
        let (end, quat) = s.body_pose(1).expect("end pose");
        let vel = s.body_vel(1).expect("vel");
        let force = s.body_force(1).expect("force");
        let speed = (vel[0] * vel[0] + vel[1] * vel[1] + vel[2] * vel[2]).sqrt();

        assert!(end.iter().all(|v| v.is_finite()), "pose finite: {end:?}");
        assert!(quat.iter().all(|v| v.is_finite()), "quat finite: {quat:?}");
        assert!(end[2] < start[2] - 0.02, "box sank into fluid: {} -> {}", start[2], end[2]);
        assert!(end[2] > 0.10, "box did not fall through floor: z={}", end[2]);
        assert!(speed < 6.0, "fluid slowed the box (speed {speed})");
        assert!(force[2] > 0.5, "fluid pushes up on submerged box (fz={})", force[2]);
    }

    #[test]
    fn sph_empty_tank_steps() {
        let mut s = SphSession::open(0.05, 1e-4, 4.0).expect("open sph session (CUDA required)");
        s.construct([0.4, 0.4, 0.4], [0.0, 0.0, 0.0]).expect("construct fluid");
        s.initialize().expect("initialize");
        for _ in 0..20 {
            s.step(5e-4).expect("step empty tank");
        }
    }
}
