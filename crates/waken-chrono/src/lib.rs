//! Chrono rigid-parcel coupling (Phase 4a): mirrors `waken-core` parcel
//! entities into a Project Chrono NSC system, steps it, and writes poses
//! (position + quaternion) back into Flecs transforms. Parcel component
//! changes are remove+add; despawned parcels are removed. External pose
//! edits to an already-tracked parcel do not re-seed Chrono — teleporting a
//! live body needs an explicit remove+add via a parcel change for now.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::{c_double, c_int, c_void};

use waken_core::{EngineSettings, EntityId, GranularBackend, Parcel, Quat, World};

extern "C" {
    fn waken_chrono_new() -> *mut c_void;
    fn waken_chrono_free(h: *mut c_void) -> c_int;
    fn waken_chrono_add_ground(
        h: *mut c_void,
        cx: c_double, cy: c_double, cz: c_double,
        sx: c_double, sy: c_double, sz: c_double,
        friction: c_double,
    ) -> c_int;
    fn waken_chrono_add_body(
        h: *mut c_void, id: u64,
        px: c_double, py: c_double, pz: c_double,
        sx: c_double, sy: c_double, sz: c_double, radius: c_double,
        mass: c_double, friction: c_double, restitution: c_double, fixed: c_int,
        qw: c_double, qx: c_double, qy: c_double, qz: c_double,
    ) -> c_int;
    fn waken_chrono_remove_body(h: *mut c_void, id: u64) -> c_int;
    fn waken_chrono_set_vel(h: *mut c_void, id: u64, vx: c_double, vy: c_double, vz: c_double) -> c_int;
    fn waken_chrono_step(h: *mut c_void, dt: c_double) -> c_int;
    fn waken_chrono_set_positions_batch(
        h: *mut c_void, body_ids: *mut u64, pos_arrays: *mut *const c_double, quat_arrays: *mut *const c_double, count: c_int
    ) -> c_int;
    fn waken_chrono_get_all_contact_forces(
        h: *mut c_void, body_ids_out: *mut u64, force3_out: *mut c_double, torque3_out: *mut c_double, max_pairs: c_int
    ) -> c_int;
    fn waken_chrono_update_fsi_boundaries(h: *mut c_void) -> c_int;
    fn waken_chrono_get_pos(h: *mut c_void, id: u64, out3: *mut c_double, out4: *mut c_double) -> c_int;
}

fn check(rc: c_int, what: &str) -> Result<(), String> {
    if rc == 0 { Ok(()) } else { Err(format!("chrono {} failed with code {}", what, rc)) }
}

pub struct ChronoSession {
    handle: *mut c_void,
    /// Parcel state last pushed into Chrono, by raw entity id.
    known: BTreeMap<u64, Parcel>,
    /// Positions last pushed/simulated, by raw id (pose edits re-seed).
    known_pos: BTreeMap<u64, [f64; 3]>,
    /// Last-step finite-difference velocities by raw id (muscle damping;
    /// Chrono owns true velocities, one-step lag is fine for a PD link).
    vels_last: BTreeMap<u64, [f64; 3]>,
}

impl ChronoSession {
    pub fn new() -> Result<Self, String> {
        let handle = unsafe { waken_chrono_new() };
        if handle.is_null() { return Err("chrono session creation failed".into()); }
        Ok(ChronoSession { handle, known: BTreeMap::new(), known_pos: BTreeMap::new(), vels_last: BTreeMap::new() })
    }

    /// Session honoring engine settings: rigid-only is served by this
    /// crate; an opt-in `dem_gpu` request is refused (not silently
    /// downgraded) until the Chrono::DEM shim is linked into the build.
    pub fn new_with_settings(settings: &EngineSettings) -> Result<Self, String> {
        settings.validate()?;
        match settings.granular {
            GranularBackend::RigidOnly => Self::new(),
            GranularBackend::DemGpu => Err(
                "dem_gpu backend requested but Chrono::DEM (CUDA) is not linked in this build; \
                 refusing instead of silently using rigid parcels".into(),
            ),
        }
    }

    pub fn add_ground(&mut self, centre: [f64; 3], size: [f64; 3], friction: f64) -> Result<(), String> {
        let rc = unsafe {
            waken_chrono_add_ground(
                self.handle,
                centre[0], centre[1], centre[2],
                size[0], size[1], size[2],
                friction,
            )
        };
        check(rc, "add_ground")
    }

    /// Push new/changed parcels in, drop despawned ones, step once, write
    /// positions back into the world. Returns the ids now simulated.
    pub fn step_world(&mut self, world: &mut World, dt: f64) -> Result<Vec<EntityId>, String> {
        // Bonded parcels keep their offset before the step; the pose
        // change below re-seeds Chrono bodies to the enforced spots.
        world.enforce_bonds();
        let current = world.parcels();
        let current_ids: BTreeSet<u64> = current.iter().map(|(id, _, _)| id.0).collect();

        for gone in self.known.keys().filter(|id| !current_ids.contains(id)).copied().collect::<Vec<_>>() {
            check(unsafe { waken_chrono_remove_body(self.handle, gone) }, "remove_body")?;
            self.known.remove(&gone);
            self.known_pos.remove(&gone);
            self.vels_last.remove(&gone);
        }

        for (id, pos, parcel) in &current {
            let pose_changed = self.known_pos.get(&id.0).map(|kp| (kp[0] - pos[0]).abs() > 1e-9 || (kp[1] - pos[1]).abs() > 1e-9 || (kp[2] - pos[2]).abs() > 1e-9).unwrap_or(false);
            if self.known.get(&id.0) == Some(parcel) && !pose_changed { continue; }
            if self.known.contains_key(&id.0) {
                check(unsafe { waken_chrono_remove_body(self.handle, id.0) }, "remove_body (change)")?;
            }
            let rot = world.rotation(*id).unwrap_or([1.0, 0.0, 0.0, 0.0]);
            let rc = unsafe {
                waken_chrono_add_body(
                    self.handle, id.0,
                    pos[0], pos[1], pos[2],
                    parcel.size[0], parcel.size[1], parcel.size[2], parcel.radius,
                    parcel.mass, parcel.friction, parcel.restitution, parcel.fixed as c_int,
                    rot[0], rot[1], rot[2], rot[3],
                )
            };
            check(rc, "add_body")?;
            self.known.insert(id.0, *parcel);
            self.known_pos.insert(id.0, *pos);
        }

        // Two-way water coupling (FSI-lite, extended 2026-12-09):
        //  - water -> parcels: flood drag imposes downhill flow velocity;
        //    buoyancy kick from submersion fraction.
        //  - parcels -> water: submerged volume displaces cell water to
        //    the lowest neighbour (conserved via transfer_water).
        // Kinetic impulses (core magic) join the same velocity map.
        let mut vels: std::collections::BTreeMap<u64, [f64; 3]> = std::collections::BTreeMap::new();
        for (id, imp) in world.take_impulses() {
            vels.insert(id.0, [imp.vx, imp.vy, imp.vz]);
        }
        for (id, pos, parcel) in &current {
            if parcel.fixed { continue; }
            let (gx, gz) = (pos[0].round() as i32, pos[2].round() as i32);
            let Some((cid, cell)) = world.cell_at(gx, gz) else { continue };
            if cell.water > 0.05 {
                let hh = parcel.half_height().max(1e-6);
                let frac = ((cell.surface() - (pos[1] - hh)) / (2.0 * hh)).clamp(0.0, 1.0);
                if frac > 0.0 {
                    vels.entry(id.0).or_insert([0.0, 0.0, 0.0])[1] += frac * 1.5;
                    let displaced = (parcel.volume() * frac).min(cell.water * 0.5);
                    if displaced > 0.001 {
                        let mut bestn: Option<(f64, EntityId)> = None;
                        for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                            if let Some((nid, nc)) = world.cell_at(gx + dx, gz + dz) {
                                let surf = nc.surface();
                                if bestn.map(|(bs, _)| surf < bs).unwrap_or(true) { bestn = Some((surf, nid)); }
                            }
                        }
                        if let Some((_, nid)) = bestn {
                            let _ = world.transfer_water(cid, nid, displaced);
                        }
                    }
                }
            }
            // Hydrostatic pressure: parcel pushed from high water
            // surface toward low (pressure gradient), scaled by
            // submersion. (Buoyancy above handles the vertical part.)
            let hh3 = parcel.half_height().max(1e-6);
            let frac = ((cell.surface() - (pos[1] - hh3)) / (2.0 * hh3)).clamp(0.0, 1.0);
            if frac > 0.0 {
                let surf = |dx: i32, dz: i32| world.cell_at(gx + dx, gz + dz).map(|(_, c)| c.surface()).unwrap_or(cell.surface());
                let gradx = surf(1, 0) - surf(-1, 0);
                let gradz = surf(0, 1) - surf(0, -1);
                let v = vels.entry(id.0).or_insert([0.0, 0.0, 0.0]);
                v[0] += -gradx * frac * 1.2;
                v[2] += -gradz * frac * 1.2;
            }
            // Frost heave: freezing pore water expands ~9% and lifts
            // anything resting on the cell (pressure from ice growth).
            if cell.ice > 0.15 {
                let hh2 = parcel.half_height().max(1e-6);
                if pos[1] - hh2 < cell.ground_h + 0.35 {
                    vels.entry(id.0).or_insert([0.0, 0.0, 0.0])[1] += cell.ice * 0.9;
                }
            }
            if cell.water < 0.2 { continue; }
            let mut best: Option<((i32, i32), f64)> = None;
            for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                if let Some((_, nc)) = world.cell_at(gx + dx, gz + dz) {
                    let surf = nc.surface();
                    if best.map(|(_, bs)| surf < bs).unwrap_or(true) {
                        best = Some(((dx, dz), surf));
                    }
                }
            }
            if let Some(((dx, dz), bs)) = best {
                if cell.surface() > bs {
                    let speed = cell.water * 2.0;
                    let len = ((dx * dx + dz * dz) as f64).sqrt().max(1e-9);
                    let v = vels.entry(id.0).or_insert([0.0, 0.0, 0.0]);
                    v[0] += dx as f64 / len * speed;
                    v[2] += dz as f64 / len * speed;
                }
            }
        }
        // Muscle actuators (core Muscle entities): soft PD links between
        // parcel pairs, applied as velocity changes into the same map the
        // magic impulses use (one combined velocity set per body per step).
        {
            let pos_map: BTreeMap<u64, [f64; 3]> = current.iter().map(|(id, pp, _)| (id.0, *pp)).collect();
            let par_map: BTreeMap<u64, Parcel> = current.iter().map(|(id, _, pa)| (id.0, *pa)).collect();
            for (_mid, m) in world.muscles() {
                if m.damage >= 1.0 || m.stiffness <= 0.0 { continue; }
                let (Some(pa), Some(pb)) = (pos_map.get(&m.a), pos_map.get(&m.b)) else { continue };
                let (Some(la), Some(lb)) = (par_map.get(&m.a), par_map.get(&m.b)) else { continue };
                let d = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
                let len = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
                if len < 1e-9 { continue; }
                let axis = [d[0] / len, d[1] / len, d[2] / len];
                let rest_len = (m.rest_dx * m.rest_dx + m.rest_dy * m.rest_dy + m.rest_dz * m.rest_dz).sqrt().max(1e-9);
                let ext = len - rest_len;
                let va = self.vels_last.get(&m.a).copied().unwrap_or([0.0; 3]);
                let vb = self.vels_last.get(&m.b).copied().unwrap_or([0.0; 3]);
                let rel = (vb[0] - va[0]) * axis[0] + (vb[1] - va[1]) * axis[1] + (vb[2] - va[2]) * axis[2];
                let k = m.stiffness * (1.0 - m.damage).clamp(0.0, 1.0);
                let mred = if la.fixed || lb.fixed {
                    if la.fixed { lb.mass.max(1e-9) } else { la.mass.max(1e-9) }
                } else {
                    (la.mass * lb.mass / (la.mass + lb.mass).max(1e-9)).max(1e-9)
                };
                let damp_c = 0.7 * 2.0 * (k * mred).sqrt();
                let force = k * ext + damp_c * rel;
                for (raw, sgn, par) in [(m.a, 1.0f64, la), (m.b, -1.0f64, lb)] {
                    if par.fixed { continue; }
                    let dv = (sgn * force * dt / par.mass.max(1e-9)).clamp(-5.0, 5.0);
                    let v = vels.entry(raw).or_insert([0.0, 0.0, 0.0]);
                    v[0] += axis[0] * dv;
                    v[1] += axis[1] * dv;
                    v[2] += axis[2] * dv;
                }
            }
        }
        for (raw, v) in &vels {
            let _ = unsafe { waken_chrono_set_vel(self.handle, *raw, v[0], v[1], v[2]) };
        }

        // Deeper sync: write any pose-edited bodies back into Chrono before stepping.
        // This ensures the solver sees mid-step parcel edits instead of ignoring them
        // until the next re-seed cycle.
        {
            let pos_map: BTreeMap<u64, [f64; 3]> = current.iter().map(|(id, pp, _)| (id.0, *pp)).collect();
            let quat_map: BTreeMap<u64, Quat> = current.iter()
                .filter_map(|(id, _, _)| world.rotation(*id).ok().map(|q| (id.0, q)))
                .collect();
            let ids_to_sync: Vec<u64> = self.known.keys().copied().collect();
            if !ids_to_sync.is_empty() {
                let positions: Vec<[f64; 3]> = ids_to_sync.iter()
                    .filter_map(|id| pos_map.get(id).copied())
                    .collect();
                let quaternions: Vec<[f64; 4]> = ids_to_sync.iter()
                    .filter_map(|id| quat_map.get(id).copied())
                    .collect();
                if !positions.is_empty() && !quaternions.is_empty() {
                    let _ = self.sync_positions(&ids_to_sync, &positions, &quaternions);
                }
            }
        }

        let pre_pos: BTreeMap<u64, [f64; 3]> = current.iter().map(|(id, pp, _)| (id.0, *pp)).collect();
        check(unsafe { waken_chrono_step(self.handle, dt) }, "step")?;

        // Post-step FSI boundary refresh: update BCE markers so fluid sees
        // the updated rigid boundary on the next SPH substep.
        let _ = self.update_fsi_boundaries();

        let mut simulated = Vec::new();
        for (id, _, _) in &current {
            let mut out = [0.0f64; 3];
            let mut outq: Quat = [1.0, 0.0, 0.0, 0.0];
            check(unsafe { waken_chrono_get_pos(self.handle, id.0, out.as_mut_ptr(), outq.as_mut_ptr()) }, "get_pos")?;
            if let Some(pp) = pre_pos.get(&id.0) {
                let inv = 1.0 / dt.max(1e-9);
                self.vels_last.insert(id.0, [(out[0] - pp[0]) * inv, (out[1] - pp[1]) * inv, (out[2] - pp[2]) * inv]);
            }
            world.set_pose(*id, out, outq);
            self.known_pos.insert(id.0, out);
            simulated.push(*id);
        }
        Ok(simulated)
    }

    pub fn tracked(&self) -> usize { self.known.len() }

    /// Deeper sync: write positions/quaternions back into Chrono bodies in-batch.
    /// Used by the coupled tick loop to enforce parcel pose edits without re-adding bodies.
    pub fn sync_positions(&mut self, body_ids: &[u64], positions: &[[f64; 3]], quaternions: &[[f64; 4]]) -> Result<(), String> {
        let n = body_ids.len();
        assert_eq!(positions.len(), n);
        assert_eq!(quaternions.len(), n);
        let pos_ptrs: Vec<*const c_double> = positions.iter().map(|p| p.as_ptr()).collect();
        let quat_ptrs: Vec<*const c_double> = quaternions.iter().map(|q| q.as_ptr()).collect();
        let rc = unsafe { waken_chrono_set_positions_batch(self.handle, body_ids.as_ptr() as *mut _, pos_ptrs.as_ptr() as *mut _, quat_ptrs.as_ptr() as *mut _, n as c_int) };
        check(rc, "sync_positions")
    }

    /// Iterate all contact pairs and collect per-body contact forces/torques.
    /// Returns (pair_count, Vec<(body_id, [force3], [torque3])>), one entry per unique body found in contacts.
    pub fn get_contact_forces(&self, max_pairs: usize) -> Result<(usize, Vec<(u64, [f64; 3], [f64; 3])>), String> {
        let mut ids_out = vec![0u64; max_pairs];
        let force_out = vec![0.0_f64; 3 * max_pairs];
        let torque_out = vec![0_f64; 3 * max_pairs];
        let n = unsafe { waken_chrono_get_all_contact_forces(self.handle, ids_out.as_mut_ptr(), force_out.as_mut_ptr(), torque_out.as_mut_ptr(), max_pairs as c_int) };
        if n < 0 { return Err(format!("get_contact_forces failed with code {}", n)); }
        let mut result = Vec::new();
        for i in 0_usize .. n as usize {
            let id = ids_out[i];
            result.push((id, [force_out[i*3], force_out[i*3+1], force_out[i*3+2]], [torque_out[i*3], torque_out[i*3+1], torque_out[i*3+2]]));
        }
        Ok((n as usize, result, String::new()))
    }

    /// Update BCE boundary positions from current body poses (FSI deeper sync).
    pub fn update_fsi_boundaries(&mut self) -> Result<(), String> {
        let rc = unsafe { waken_chrono_update_fsi_boundaries(self.handle) };
        check(rc, "update_fsi_boundaries")
    }
}

impl Drop for ChronoSession {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe { waken_chrono_free(self.handle) };
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Mutex, MutexGuard};
    /// The C++ shim keeps global solver state: parallel test sessions
    /// race it (observed segfault). Serialize Chrono tests.
    static CHRONO_TEST_LOCK: Mutex<()> = Mutex::new(());
    fn chrono_test_lock() -> MutexGuard<'static, ()> {
        CHRONO_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner())
    }

    use super::*;

    fn run(world: &mut World, session: &mut ChronoSession, seconds: f64, dt: f64) {
        let steps = (seconds / dt).round() as usize;
        for _ in 0..steps {
            session.step_world(world, dt).unwrap();
        }
    }

    fn max_delta(world: &World, ids: &[EntityId], before: &[[f64; 3]]) -> f64 {
        ids.iter().zip(before.iter()).map(|(&id, b)| {
            let p = world.position(id).unwrap();
            ((p[0] - b[0]).powi(2) + (p[1] - b[1]).powi(2) + (p[2] - b[2]).powi(2)).sqrt()
        }).fold(0.0f64, f64::max)
    }

    fn quat_angle_deg(a: Quat, b: Quat) -> f64 {
        let dot: f64 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum::<f64>().abs().min(1.0);
        2.0 * dot.acos().to_degrees()
    }

    fn quat_axis_angle(axis: [f64; 3], degrees: f64) -> Quat {
        let half = degrees.to_radians() * 0.5;
        let (s, c) = half.sin_cos();
        [c, axis[0] * s, axis[1] * s, axis[2] * s]
    }

    #[test]
    fn mud_parcels_pile_and_hold_shape() {
        let _lock = chrono_test_lock();
        let mut world = World::new(42);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.9).unwrap();

        // 18 mud parcels over a 3x3 patch (one layer holds 9, so two layers
        // are forced). Spawn slots are >=0.34 m apart for 0.3 m boxes: no
        // initial overlap (overlapping spawns explode apart in any solver).
        let mud = Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.9);
        let mut rng = world.rng.fork("mud-drop");
        let mut ids = Vec::new();
        for i in 0..18usize {
            let x = -0.42 + (i % 3) as f64 * 0.42 + (rng.next_f64() - 0.5) * 0.08;
            let z = -0.42 + ((i / 3) % 3) as f64 * 0.42 + (rng.next_f64() - 0.5) * 0.08;
            let y = 0.9 + (i / 9) as f64 * 0.5 + rng.next_f64() * 0.15;
            ids.push(world.spawn_parcel([x, y, z], mud));
        }

        run(&mut world, &mut session, 3.0, 0.005);

        let settled: Vec<[f64; 3]> = ids.iter().map(|&id| world.position(id).unwrap()).collect();
        for p in &settled {
            assert!(p[1] >= 0.12, "parcel sank into the ground: {:?}", p);
            assert!(p[1] < 1.6, "parcel flew off: {:?}", p);
        }
        // A dumped pile: nearly everything stays in the footprint; a parcel
        // or two may tumble out and that is real physics, not failure.
        let in_pile = settled.iter().filter(|p| p[0].abs() < 1.5 && p[2].abs() < 1.5).count();
        assert!(in_pile >= 16, "only {}/18 parcels stayed near the pile", in_pile);
        let pile_top = settled.iter().map(|p| p[1]).fold(0.0f64, f64::max);
        // Parcel centres: layer1=0.15, layer2=0.45. Two layers forced by count.
        assert!(pile_top > 0.4, "no stacking happened, top={:.3}", pile_top);

        // Hold-shape check: a settled pile barely moves over another 0.5 s.
        run(&mut world, &mut session, 0.5, 0.005);
        let drift = max_delta(&world, &ids, &settled);
        println!("mud pile: top={:.3} m, max drift over 0.5 s = {:.4} m", pile_top, drift);
        assert!(drift < 0.01, "pile still moving: {:.4} m", drift);
    }

    #[test]
    fn crate_lands_and_stays_on_fixed_log() {
        let _lock = chrono_test_lock();
        let mut world = World::new(7);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();

        let mut log = Parcel::box_([2.0, 0.3, 0.3], 10.0, 0.8);
        log.fixed = true;
        let log_id = world.spawn_parcel([0.0, 0.15, 0.0], log);
        let crate_ = Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.8);
        let crate_id = world.spawn_parcel([0.1, 1.5, 0.0], crate_);

        run(&mut world, &mut session, 2.5, 0.005);

        let crate_pos = world.position(crate_id).unwrap();
        let before = [crate_pos];
        run(&mut world, &mut session, 0.5, 0.005);
        let drift = max_delta(&world, &[crate_id], &before);
        println!("crate after landing: {:?}, drift={:.4} m", crate_pos, drift);
        // Ideal resting centre: log top (0.3) + half crate (0.2) = 0.5.
        assert!((crate_pos[1] - 0.5).abs() < 0.15, "crate not resting on log: {:?}", crate_pos);
        assert!(world.position(log_id).unwrap()[1] > 0.14, "fixed log moved");
        assert!(drift < 0.01, "crate still moving: {:.4} m", drift);
    }

    #[test]
    fn despawned_parcel_leaves_the_simulation() {
        let _lock = chrono_test_lock();
        let mut world = World::new(3);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();
        let a = world.spawn_parcel([0.0, 2.0, 0.0], Parcel::sphere(0.25, 1.0, 0.5));
        let b = world.spawn_parcel([0.5, 2.0, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.5));
        session.step_world(&mut world, 0.005).unwrap();
        assert_eq!(session.tracked(), 2);
        assert!(world.despawn(a));
        session.step_world(&mut world, 0.005).unwrap();
        assert_eq!(session.tracked(), 1);
        assert!(!world.is_alive(a));
        assert!(world.is_alive(b));
    }

    #[test]
    fn crossed_log_lands_across_fixed_log_and_keeps_its_rotation() {
        let _lock = chrono_test_lock();
        let mut world = World::new(21);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();

        let mut bottom = Parcel::box_([2.0, 0.3, 0.3], 10.0, 0.8);
        bottom.fixed = true;
        world.spawn_parcel([0.0, 0.15, 0.0], bottom);

        // Top log rotated 90 degrees about Y: lies along Z, across the bottom one.
        let rot90_y = quat_axis_angle([0.0, 1.0, 0.0], 90.0);
        let top_id = world.spawn_parcel_pose([0.0, 1.2, 0.0], rot90_y, Parcel::box_([2.0, 0.3, 0.3], 10.0, 0.8));

        run(&mut world, &mut session, 2.5, 0.005);
        let pos = world.position(top_id).unwrap();
        let rot = world.rotation(top_id).unwrap();
        let before_pos = pos;
        let before_rot = rot;
        run(&mut world, &mut session, 0.5, 0.005);
        let drift = max_delta(&world, &[top_id], &[before_pos]);
        let rot_drift = quat_angle_deg(before_rot, world.rotation(top_id).unwrap());
        let keep = quat_angle_deg(rot90_y, rot);
        println!("crossed log: pos={:?} rot_vs_initial={:.2}deg drift={:.4}m rot_drift={:.3}deg", pos, keep, drift, rot_drift);
        // Resting centre height: bottom top (0.3) + half top log (0.15) = 0.45.
        assert!((pos[1] - 0.45).abs() < 0.06, "top log not resting across: {:?}", pos);
        assert!(keep < 5.0, "top log lost its crossed rotation: {:.2} deg", keep);
        assert!(drift < 0.01 && rot_drift < 0.5, "crossed logs still moving: {:.4} m, {:.3} deg", drift, rot_drift);
    }

    #[test]
    fn tumbling_crate_settles_flat_and_stops_rotating() {
        let _lock = chrono_test_lock();
        let mut world = World::new(33);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();

        let tilt = quat_axis_angle([1.0, 0.0, 0.0], 35.0);
        let id = world.spawn_parcel_pose([0.0, 1.2, 0.0], tilt, Parcel::box_([0.4, 0.4, 0.4], 2.0, 0.8));

        run(&mut world, &mut session, 2.5, 0.005);
        let pos = world.position(id).unwrap();
        let rot = world.rotation(id).unwrap();
        let before_pos = pos;
        let before_rot = rot;
        run(&mut world, &mut session, 0.5, 0.005);
        let drift = max_delta(&world, &[id], &[before_pos]);
        let rot_drift = quat_angle_deg(before_rot, world.rotation(id).unwrap());
        println!("tumbling crate: pos={:?} drift={:.4}m rot_drift={:.3}deg", pos, drift, rot_drift);
        // Resting on a face: centre at half height (0.2), up to contact tolerance.
        assert!((pos[1] - 0.2).abs() < 0.08, "crate not settled flat: {:?}", pos);
        assert!(drift < 0.01 && rot_drift < 0.5, "crate still moving: {:.4} m, {:.3} deg", drift, rot_drift);
    }

    #[test]
    fn settings_gate_refuses_dem_gpu_in_this_build() {
        let _lock = chrono_test_lock();
        use waken_core::{DeviceTier, EngineSettings, GranularBackend};
        let rigid = EngineSettings::default();
        assert!(ChronoSession::new_with_settings(&rigid).is_ok());

        let dem = EngineSettings { device_tier: DeviceTier::Standard, granular: GranularBackend::DemGpu, ..EngineSettings::default() };
        let err = ChronoSession::new_with_settings(&dem).err().expect("dem_gpu must be refused in rigid build");
        assert!(err.contains("dem_gpu"), "unexpected error: {}", err);

        let dem_weak = EngineSettings { device_tier: DeviceTier::Low, granular: GranularBackend::DemGpu, ..EngineSettings::default() };
        assert!(ChronoSession::new_with_settings(&dem_weak).is_err());
    }

    #[test]
    fn unsupported_slab_falls_when_support_is_removed() {
        let _lock = chrono_test_lock();
        let mut world = World::new(55);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();

        // Two pillars hold a slab (the dug-out-support scenario in miniature).
        let pillar = Parcel::box_([0.4, 0.8, 0.4], 5.0, 0.8);
        let left = world.spawn_parcel([-0.5, 0.4, 0.0], pillar);
        let _right = world.spawn_parcel([0.5, 0.4, 0.0], pillar);
        let slab = world.spawn_parcel([0.0, 0.95, 0.0], Parcel::box_([1.8, 0.3, 0.6], 10.0, 0.8));

        run(&mut world, &mut session, 1.0, 0.005);
        let held_y = world.position(slab).unwrap()[1];
        assert!((held_y - 0.95).abs() < 0.06, "slab not held at start: y={:.3}", held_y);

        // Remove one support (the dig/undermine moment) and let it fall.
        assert!(world.despawn(left));
        run(&mut world, &mut session, 2.0, 0.005);
        let fallen_y = world.position(slab).unwrap()[1];
        println!("slab held_y={:.3} fallen_y={:.3}", held_y, fallen_y);
        assert!(fallen_y < held_y - 0.2,
            "slab stayed up after support removal: {:.3} -> {:.3}", held_y, fallen_y);
        assert!(world.is_alive(slab));
    }

    #[test]
    fn floodwater_pushes_parcel_downhill() {
        let _lock = chrono_test_lock();
        let mut world = World::new(77);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();
        // Sloping cells eastward-down; water standing on the first two.
        let mut cells = Vec::new();
        for (gx, h) in [(0.0f64, 0.4), (1.0, 0.2), (2.0, 0.0), (3.0, -0.2)] {
            cells.push(world.spawn_cell(gx as i32, 0, h, waken_core::MAT_DIRT));
        }
        // Water surfaces descend eastward (1.4 -> 1.2 -> 0.5 -> -0.2):
        // the parcel at gx=1 must be dragged toward +x.
        world.add_water(cells[0], 1.0).unwrap();
        world.add_water(cells[1], 1.0).unwrap();
        world.add_water(cells[2], 0.5).unwrap();
        let wet = world.spawn_parcel([1.0, 0.35, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
        let dry = world.spawn_parcel([3.0, 0.35, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
        for _ in 0..100 {
            session.step_world(&mut world, 0.005).unwrap();
        }
        let wet_x = world.position(wet).unwrap()[0];
        let dry_x = world.position(dry).unwrap()[0];
        println!("wet parcel x={:.3} (start 1.0), dry parcel x={:.3} (start 3.0)", wet_x, dry_x);
        // Two-way coupling drains standing water by displacement, so the
        // push is smaller than the old one-way fixture threshold (1.15).
        assert!(wet_x > 1.08, "floodwater never pushed the wet parcel: x={}", wet_x);
        assert!((dry_x - 3.0).abs() < 0.06, "dry parcel moved without water: x={}", dry_x);
    }

    #[test]
    fn hydrostatic_pressure_pushes_toward_low_surface() {
        let _lock = chrono_test_lock();
        // Flat ground, deep water west cell vs shallow east cell: the
        // pressure gradient (surface heights differ via depth) pushes
        // the submerged parcel eastward (+x), beyond flood drag alone.
        let mut world = World::new(91);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();
        let mut cells = Vec::new();
        for gx in -1..=2 {
            cells.push(world.spawn_cell(gx, 0, 0.0, waken_core::MAT_DIRT));
        }
        // cells[1] is gx=0 (parcel cell, deep), cells[2] gx=1 shallow.
        world.add_water(cells[1], 1.5).unwrap();
        world.add_water(cells[2], 0.4).unwrap();
        world.add_water(cells[0], 1.5).unwrap();
        let parcel = world.spawn_parcel([0.0, 0.3, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
        for _ in 0..80 { session.step_world(&mut world, 0.005).unwrap(); }
        let x = world.position(parcel).unwrap()[0];
        println!("pressure parcel x={:.3} (start 0.0)", x);
        assert!(x > 0.15, "hydrostatic gradient never pushed parcel east: x={}", x);
    }

    #[test]
    fn frost_heave_lifts_parcel_on_frozen_cell() {
        let _lock = chrono_test_lock();
        let run = |frozen: bool| -> f64 {
            let mut world = World::new(93);
            let mut session = ChronoSession::new().unwrap();
            session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();
            let cell = world.spawn_cell(0, 0, 0.0, waken_core::MAT_DIRT);
            if frozen {
                // Directly freeze the cell's water (core chem field).
                let mut c = world.cell(cell).unwrap();
                c.ice = 0.9; c.water = 0.05;
                world.set_cell(cell, c);
            }
            let parcel = world.spawn_parcel([0.0, 0.3, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
            for _ in 0..60 { session.step_world(&mut world, 0.005).unwrap(); }
            world.position(parcel).unwrap()[1]
        };
        let y_frozen = run(true);
        let y_control = run(false);
        println!("frost y={:.3} control y={:.3}", y_frozen, y_control);
        assert!(y_frozen > y_control + 0.05, "frost heave did not lift parcel: frozen {} control {}", y_frozen, y_control);
    }

    #[test]
    fn sustained_load_stack_holds_then_collapses() {
        let _lock = chrono_test_lock();
        // Sustained-load fixture: a load parcel rests on a fixed support
        // for 240 steps (contact persists, no sink-through, no NaN),
        // then the support is removed and the load falls.
        let mut world = World::new(97);
        let mut session = ChronoSession::new().unwrap();
        let support_cell = world.spawn_cell(0, 0, 0.0, waken_core::MAT_DIRT);
        let _ = support_cell;
        let mut support = Parcel::box_([0.6, 0.4, 0.6], 5.0, 0.8);
        support.fixed = true;
        let support_id = world.spawn_parcel([0.0, 0.2, 0.0], support);
        let load = world.spawn_parcel([0.0, 0.65, 0.0], Parcel::box_([0.4, 0.3, 0.4], 2.0, 0.8));
        for _ in 0..240 { session.step_world(&mut world, 1.0 / 240.0).unwrap(); }
        let held = world.position(load).unwrap();
        println!("sustained load at {:?}", held);
        assert!(held.iter().all(|v| v.is_finite()), "sustained load produced NaN");
        assert!(held[1] > 0.45 && held[1] < 0.95, "sustained load sank or floated: y={}", held[1]);
        // Remove the support: the load must fall.
        world.despawn(support_id); // step_world drops despawned bodies
        for _ in 0..120 { session.step_world(&mut world, 1.0 / 240.0).unwrap(); }
        let fallen = world.position(load).unwrap();
        println!("after support removal load at {:?}", fallen);
        assert!(fallen[1] < held[1] - 0.2, "load did not fall after support removal: {:?}", fallen);
    }

    #[test]
    fn kinetic_magic_impulse_moves_parcel_in_chrono() {
        let _lock = chrono_test_lock();
        let mut world = World::new(88);
        let mut session = ChronoSession::new().unwrap();
        session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();
        let cell = world.spawn_cell(0, 0, 0.0, waken_core::MAT_DIRT);
        let caster = world.spawn_agent(cell, 10.0, 80.0).unwrap();
        let parcel = world.spawn_parcel([0.0, 0.3, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
        // Resting parcel takes a kinetic shove eastward from core magic.
        world.cast_kinetic(caster, parcel, [1.0, 0.0, 0.0], 4.0).unwrap();
        for _ in 0..60 {
            session.step_world(&mut world, 0.005).unwrap();
        }
        let x = world.position(parcel).unwrap()[0];
        println!("kinetic parcel x={:.3} after impulse (start ~0.08 nudge)", x);
        assert!(x > 0.3, "kinetic impulse never reached Chrono: x={}", x);
        assert!(world.take_impulses().is_empty(), "impulse not drained by bridge");
    }

    #[test]
    fn muscle_pd_link_pulls_pair_toward_rest_length() {
        let _lock = chrono_test_lock();
        let run = |linked: bool| -> f64 {
            let mut world = World::new(77);
            let mut session = ChronoSession::new().unwrap();
            session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();
            let a = world.spawn_parcel([0.0, 3.0, 0.0], Parcel::sphere(0.25, 1.0, 0.5));
            let b = world.spawn_parcel([0.6, 3.0, 0.0], Parcel::sphere(0.25, 1.0, 0.5));
            if linked {
                world.spawn_muscle(a, b, 60.0, 0.0).unwrap(); // rest length 0.6
            }
            // Stretch the pair apart (pose edit re-seeds the Chrono body).
            world.set_pose(b, [2.0, 3.0, 0.0], [1.0, 0.0, 0.0, 0.0]);
            for _ in 0..720 { session.step_world(&mut world, 1.0 / 240.0).unwrap(); }
            let pa = world.position(a).unwrap();
            let pb = world.position(b).unwrap();
            ((pb[0] - pa[0]).powi(2) + (pb[1] - pa[1]).powi(2) + (pb[2] - pa[2]).powi(2)).sqrt()
        };
        let linked_sep = run(true);
        let control_sep = run(false);
        println!("muscle pair separation: linked={:.3} control={:.3} (rest 0.6, stretched 2.0)", linked_sep, control_sep);
        assert!(control_sep > 1.7, "control pair should stay stretched: {}", control_sep);
        assert!(linked_sep < 1.2, "muscle PD never contracted the pair: {}", linked_sep);
        assert!(linked_sep > 0.4, "muscle collapsed the pair through each other: {}", linked_sep);
    }

    #[test]
    fn two_way_water_buoyancy_and_displacement() {
        let _lock = chrono_test_lock();
        // Wet parcel floats higher than a dry twin AND pushes water aside.
        let run = |wet: bool| -> (f64, f64, f64) {
            let mut world = World::new(55);
            let mut session = ChronoSession::new().unwrap();
            session.add_ground([0.0, -0.5, 0.0], [20.0, 1.0, 20.0], 0.8).unwrap();
            let pond = world.spawn_cell(0, 0, 0.0, waken_core::MAT_DIRT);
            let neighbour = world.spawn_cell(1, 0, 0.0, waken_core::MAT_DIRT);
            if wet { world.add_water(pond, 1.0).unwrap(); }
            let parcel = world.spawn_parcel([0.0, 0.3, 0.0], Parcel::box_([0.3, 0.3, 0.3], 1.0, 0.8));
            for _ in 0..80 { session.step_world(&mut world, 0.005).unwrap(); }
            (world.position(parcel).unwrap()[1],
             world.cell(pond).unwrap().water,
             world.cell(neighbour).unwrap().water)
        };
        let (wet_y, pond_after, neighbour_after) = run(true);
        let (dry_y, _, _) = run(false);
        println!("wet y={:.3} dry y={:.3} pond={:.3} neighbour={:.3}", wet_y, dry_y, pond_after, neighbour_after);
        assert!(wet_y > dry_y + 0.02, "buoyancy never lifted the wet parcel: {} vs {}", wet_y, dry_y);
        assert!(pond_after < 1.0, "parcel never displaced water");
        assert!(neighbour_after > 0.05, "displaced water never arrived downhill: {}", neighbour_after);
    }
}
