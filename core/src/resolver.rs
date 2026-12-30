use crate::{EntityId, Parcel, World, TerrainCell, MIN_GROUND_H, SP_FUNGI, InjuryType, BiologicalGrowthType, ResidueType, OperationResult};
use std::collections::BTreeMap;

/// A pending world operation that must go through the resolver.
/// All world mutations must be expressed as Operations.
#[derive(Debug, Clone, PartialEq)]
pub enum Operation {
    // Cell operations
    SetCell { id: EntityId, cell: TerrainCell },
    AddWater { id: EntityId, amount: f64 },
    RemoveWater { id: EntityId, amount: f64 },
    SetCellMaterial { id: EntityId, material: u8 },
    ModifyCellHeight { id: EntityId, delta: f64 },

    // Parcel operations
    SetParcel { id: EntityId, parcel: Parcel },
    CreateParcel { pos: [f64; 3], parcel: Parcel, entity_id: Option<EntityId> },
    DespawnParcel { id: EntityId },
    MoveParcel { id: EntityId, pos: [f64; 3] },
    RotateParcel { id: EntityId, quat: [f64; 4] },

    // Entity operations
    SpawnEntity { entity_id: Option<EntityId> },
    DespawnEntity { id: EntityId },
    SetPosition { id: EntityId, pos: [f64; 3] },
    SetRotation { id: EntityId, quat: [f64; 4] },

    // Agent operations
    CreateAgent { cell: EntityId, hunger: f64, health: f64 },
    SetAgentJob { id: EntityId, job: u8 },
    SetAgentGoal { id: EntityId, goal: u8 },
    ModifyAgentFlux { id: EntityId, delta: f64 },
    ModifyAgentInjury { id: EntityId, injury_type: InjuryType, delta: f64 },
    ApplyImpulse { id: EntityId, impulse: [f64; 3] },

    // Organism operations
    CreateOrganism { cell: EntityId, species: u8, biomass: f64 },
    SetOrganismBiomass { id: EntityId, biomass: f64 },
    ModifyOrganismHealth { id: EntityId, delta: f64 },

    // Weathering/Aging (NEW: exposure-history based)
    ApplyExposure {
        id: EntityId,
        sun_dose: f64,
        wet_cycles: f64,
        oxygen_dose: f64,
        temp_integral: f64,
        contact_stress: f64,
        pollutant_dose: f64,
    },
    ApplyBiologicalGrowth {
        id: EntityId,
        growth_type: BiologicalGrowthType,
        amount: f64,
    },

    // Biological
    SpawnOrganism { cell: EntityId, species: u8, biomass: f64 },
    DespawnOrganism { id: EntityId },

    // Magic/Residue
    CastSpell { caster: EntityId, target: EntityId, pattern: u64, flux: f64 },
    AddResidue { pos: (i32, i32), amount: f64, residue_type: ResidueType },

    // Chunk operations
    LoadChunk { gx: i32, gz: i32 },
    UnloadChunk { gx: i32, gz: i32 },
    SetChunkLOD { gx: i32, gz: i32, lod: u8 },

    // Compound operations
    Batch(Vec<Operation>),
}

/// The Resolver is the **sole writer** to the world state.
/// All mutations must go through this resolver.
/// It validates, orders, and applies operations atomically.
/// It does NOT own the World; it operates on a mutable reference.
pub struct Resolver {
    pending: Vec<Operation>,
    tick: u64,
    validation_errors: Vec<String>,
}

impl Resolver {
    pub fn new() -> Self {
        Self {
            pending: Vec::new(),
            tick: 0,
            validation_errors: Vec::new(),
        }
    }

    /// Queue an operation for validation and application.
    pub fn queue(&mut self, op: Operation) {
        self.pending.push(op);
    }

    /// Queue multiple operations as a batch (atomic).
    pub fn queue_batch(&mut self, ops: Vec<Operation>) {
        self.pending.push(Operation::Batch(ops));
    }

    /// Validate all pending operations without applying.
    /// Returns true if all would succeed.
    pub fn validate(&self, world: &World) -> bool {
        for op in &self.pending {
            if self.validate_op(world, op).is_err() {
                return false;
            }
        }
        true
    }

    fn validate_op(&self, world: &World, op: &Operation) -> Result<(), String> {
        match op {
            Operation::SetCell { id, cell } => {
                if !world.is_alive(*id) { return Err("cell not alive".into()); }
                if cell.ground_h < MIN_GROUND_H { return Err("ground height below minimum".into()); }
                if cell.water < 0.0 { return Err("negative water".into()); }
                Ok(())
            }
            Operation::AddWater { id, amount } => {
                if *amount < 0.0 { return Err("negative water amount".into()); }
                if !world.is_alive(*id) { return Err("cell not alive".into()); }
                Ok(())
            }
            Operation::RemoveWater { id, amount } => {
                if *amount < 0.0 { return Err("negative water amount".into()); }
                if !world.is_alive(*id) { return Err("cell not alive".into()); }
                if let Some(c) = world.cell(*id) {
                    if c.water < *amount { return Err("insufficient water".into()); }
                } else { return Err("cell not found".into()); }
                Ok(())
            }
            Operation::SetParcel { id, parcel } => {
                if !world.is_alive(*id) { return Err("parcel not alive".into()); }
                if parcel.size.iter().any(|&s| s <= 0.0) { return Err("invalid parcel size".into()); }
                if parcel.mass < 0.0 { return Err("negative mass".into()); }
                Ok(())
            }
            Operation::CreateParcel { pos: _, parcel, entity_id } => {
                if parcel.size.iter().any(|&s| s <= 0.0) { return Err("invalid parcel size".into()); }
                if parcel.mass < 0.0 { return Err("negative mass".into()); }
                if let Some(id) = entity_id {
                    if world.is_alive(*id) { return Err("entity id already in use".into()); }
                }
                Ok(())
            }
            Operation::DespawnParcel { id } => {
                if !world.is_alive(*id) { return Err("parcel not alive".into()); }
                Ok(())
            }
            Operation::CreateAgent { cell, .. } => {
                if !world.is_alive(*cell) { return Err("cell not alive".into()); }
                Ok(())
            }
            Operation::ApplyExposure { sun_dose, wet_cycles, oxygen_dose, .. } => {
                if *sun_dose < 0.0 || *wet_cycles < 0.0 || *oxygen_dose < 0.0 {
                    return Err("exposure values cannot be negative".into());
                }
                Ok(())
            }
            Operation::ApplyBiologicalGrowth { amount, .. } => {
                if *amount < 0.0 { return Err("growth amount cannot be negative".into()); }
                Ok(())
            }
            Operation::LoadChunk { gx, gz } => {
                if *gx < -1000 || *gx > 1000 || *gz < -1000 || *gz > 1000 {
                    return Err("chunk coordinates out of bounds".into());
                }
                Ok(())
            }
            Operation::UnloadChunk { gx, gz } => {
                if *gx < -1000 || *gx > 1000 || *gz < -1000 || *gz > 1000 {
                    return Err("chunk coordinates out of bounds".into());
                }
                Ok(())
            }
            Operation::SetChunkLOD { gx, gz, lod } => {
                if *gx < -1000 || *gx > 1000 || *gz < -1000 || *gz > 1000 {
                    return Err("chunk coordinates out of bounds".into());
                }
                if *lod > 3 {
                    return Err("LOD level must be 0-3".into());
                }
                Ok(())
            }
            Operation::Batch(ops) => {
                for op in ops { self.validate_op(world, op)?; }
                Ok(())
            }
            _ => Ok(()),
        }
    }

    /// Apply all pending operations atomically.
    /// Returns (applied_count, errors).
    pub fn commit(&mut self, world: &mut World) -> (usize, Vec<String>) {
        if !self.validate(world) {
            self.validation_errors.clear();
            return (0, vec!["validation failed".into()]);
        }

        let mut applied = 0;
        let mut errors = Vec::new();

        let ops: Vec<Operation> = self.pending.drain(..).collect();
        for op in ops {
            match self.apply_op(world, op) {
                Ok(_) => {
                    applied += 1;
                }
                Err(e) => {
                    errors.push(e);
                    break;
                }
            }
        }

        self.tick = world.clock.tick;
        (applied, errors)
    }

    fn apply_op(&mut self, world: &mut World, op: Operation) -> Result<OperationResult, String> {
        match op {
            Operation::SetCell { id, cell } => {
                world.set_cell(id, cell);
                Ok(OperationResult { success: true, message: "cell set".into(), affected_ids: vec![id], causation_id: None })
            }
            Operation::AddWater { id, amount } => {
                if let Some(mut c) = world.cell(id) {
                    c.water = (c.water + amount).min(10.0);
                    world.set_cell(id, c);
                    Ok(OperationResult { success: true, message: "water added".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("cell not found".into()) }
            }
            Operation::RemoveWater { id, amount } => {
                if let Some(mut c) = world.cell(id) {
                    c.water = (c.water - amount).max(0.0);
                    world.set_cell(id, c);
                    Ok(OperationResult { success: true, message: "water removed".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("cell not found".into()) }
            }
            Operation::SetCellMaterial { id, material } => {
                if let Some(mut c) = world.cell(id) {
                    c.material = material;
                    world.set_cell(id, c);
                    Ok(OperationResult { success: true, message: "material set".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("cell not found".into()) }
            }
            Operation::ModifyCellHeight { id, delta } => {
                if let Some(mut c) = world.cell(id) {
                    c.ground_h = (c.ground_h + delta).max(MIN_GROUND_H);
                    world.set_cell(id, c);
                    Ok(OperationResult { success: true, message: "height modified".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("cell not found".into()) }
            }
            Operation::SetParcel { id, parcel } => {
                world.set_parcel(id, parcel);
                Ok(OperationResult { success: true, message: "parcel set".into(), affected_ids: vec![id], causation_id: None })
            }
            Operation::CreateParcel { pos, parcel, entity_id } => {
                let id = if let Some(id) = entity_id { id } else { world.spawn(pos) };
                world.set_parcel(id, parcel);
                Ok(OperationResult { success: true, message: "parcel created".into(), affected_ids: vec![id], causation_id: None })
            }
            Operation::DespawnParcel { id } => {
                world.despawn(id);
                Ok(OperationResult { success: true, message: "parcel despawned".into(), affected_ids: vec![id], causation_id: None })
            }
            Operation::MoveParcel { id, pos: _ } => {
                if let Some(p) = world.parcel(id) {
                    world.set_parcel(id, p);
                    Ok(OperationResult { success: true, message: "parcel move queued".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("parcel not found".into()) }
            }
            Operation::SpawnEntity { entity_id } => {
                let id = if let Some(id) = entity_id { id } else { world.spawn([0.0, 0.0, 0.0]) };
                Ok(OperationResult { success: true, message: "entity spawned".into(), affected_ids: vec![id], causation_id: None })
            }
            Operation::DespawnEntity { id } => {
                world.despawn(id);
                Ok(OperationResult { success: true, message: "entity despawned".into(), affected_ids: vec![id], causation_id: None })
            }
            Operation::SetPosition { id, pos } => {
                world.set_pose(id, pos, [1.0, 0.0, 0.0, 0.0]);
                Ok(OperationResult { success: true, message: "position set".into(), affected_ids: vec![id], causation_id: None })
            }
            Operation::SetRotation { id, quat } => {
                if let Some(pos) = world.position(id) {
                    world.set_pose(id, pos, quat);
                    Ok(OperationResult { success: true, message: "rotation set".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("entity has no position".into()) }
            }
            Operation::ApplyExposure { id, sun_dose, wet_cycles, oxygen_dose, temp_integral, contact_stress, pollutant_dose } => {
                if let Some(mut p) = world.parcel(id) {
                    p.sun_dose = (p.sun_dose + sun_dose).min(1000.0);
                    p.wet_cycles = (p.wet_cycles + wet_cycles).min(1000.0);
                    p.oxygen_dose = (p.oxygen_dose + oxygen_dose).min(1000.0);
                    p.temp_integral = (p.temp_integral + temp_integral).min(1e6);
                    p.contact_stress = (p.contact_stress + contact_stress).min(1000.0);
                    p.pollutant_dose = (p.pollutant_dose + pollutant_dose).min(1000.0);
                    world.set_parcel(id, p);
                    Ok(OperationResult { success: true, message: "exposure applied".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("parcel not found".into()) }
            }
            Operation::ApplyBiologicalGrowth { id, growth_type, amount } => {
                if let Some(mut p) = world.parcel(id) {
                    match growth_type {
                        BiologicalGrowthType::Moss => p.moss = (p.moss + amount).min(1.0),
                        BiologicalGrowthType::Fungi => p.fungi = (p.fungi + amount).min(1.0),
                        BiologicalGrowthType::Roots => p.root_intrusion = (p.root_intrusion + amount).min(1.0),
                        BiologicalGrowthType::Algae => p.algae = (p.algae + amount).min(1.0),
                        BiologicalGrowthType::Lichen => p.lichen = (p.lichen + amount).min(1.0),
                        BiologicalGrowthType::Corrosion => p.corrosion = (p.corrosion + amount).min(1.0),
                    }
                    world.set_parcel(id, p);
                    Ok(OperationResult { success: true, message: "growth applied".into(), affected_ids: vec![id], causation_id: None })
                } else { Err("parcel not found".into()) }
            }
            Operation::LoadChunk { gx, gz } => {
                world.load_chunk(gx, gz);
                Ok(OperationResult { success: true, message: "chunk loaded".into(), affected_ids: Vec::new(), causation_id: None })
            }
            Operation::UnloadChunk { gx, gz } => {
                world.unload_chunk(gx, gz);
                Ok(OperationResult { success: true, message: "chunk unloaded".into(), affected_ids: Vec::new(), causation_id: None })
            }
            Operation::SetChunkLOD { gx, gz, lod } => {
                world.set_chunk_lod(gx, gz, lod);
                Ok(OperationResult { success: true, message: "chunk LOD set".into(), affected_ids: Vec::new(), causation_id: None })
            }
            Operation::Batch(ops) => {
                let mut results = Vec::new();
                for op in ops {
                    match self.apply_op(world, op) {
                        Ok(r) => results.push(r),
                        Err(e) => return Err(format!("batch failed: {}", e)),
                    }
                }
                Ok(OperationResult { success: true, message: "batch applied".into(), affected_ids: Vec::new(), causation_id: None })
            }
            _ => Err("operation not yet implemented in resolver".into()),
        }
    }

    /// Apply exposure-history aging to parcels based on their accumulated exposure.
    /// This is the main aging operation called during the simulation tick.
    pub fn apply_aging_from_exposure(&mut self, world: &mut World, dt: f64) {
        // Living fungi colonize parcels on their cell: organism presence feeds
        // parcel condition, on top of the abiotic exposure growth below.
        let mut fungi_by_cell: BTreeMap<u64, f64> = BTreeMap::new();
        for (_, org) in world.organisms() {
            if org.species == SP_FUNGI {
                *fungi_by_cell.entry(org.cell).or_insert(0.0) += org.biomass;
            }
        }
        let parcels: Vec<_> = world.parcels().into_iter().map(|(id, pos, p)| (id, pos, p.clone())).collect();
        let mut parcels_by_cell: BTreeMap<(i32, i32), Vec<(EntityId, Parcel)>> = BTreeMap::new();
        for (pid, pos, p) in &parcels {
            let (pgx, pgz) = world.pos_to_cell(pos[0], pos[2]);
            parcels_by_cell.entry((pgx, pgz)).or_default().push((*pid, *p));
        }
        let mut fungi_spread: Vec<(EntityId, f64)> = Vec::new();
        let tick_now = world.clock.tick;

        for (pid, pos, p) in parcels {
            let (gx, gz) = world.pos_to_cell(pos[0], pos[2]);

            let (cid, cell_sun_dose, cell_wet_cycles, cell_oxygen_dose, cell_temp_integral, cell_contact_stress, cell_pollutant_dose) =
                if let Some((cid, cell)) = world.cell_at(gx, gz) {
                    (
                        cid,
                        cell.sun_dose,
                        cell.wet_cycles,
                        cell.oxygen_dose,
                        cell.temp_integral,
                        cell.contact_stress,
                        cell.pollutant_dose,
                    )
                } else { continue };

            // Copy cell exposure to parcel so it accumulates over time
            // (applies to all parcels, not just fixed)
            let mut p2 = p;
            p2.sun_dose = (p2.sun_dose + cell_sun_dose * 0.01 * dt).min(10000.0);
            p2.wet_cycles = (p2.wet_cycles + cell_wet_cycles * 0.01 * dt).min(10000.0);
            p2.oxygen_dose = (p2.oxygen_dose + cell_oxygen_dose * 0.01 * dt).min(10000.0);
            p2.temp_integral = (p2.temp_integral + cell_temp_integral * 0.01 * dt).min(10000.0);
            p2.contact_stress = (p2.contact_stress + cell_contact_stress * 0.01 * dt).min(10000.0);
            p2.pollutant_dose = (p2.pollutant_dose + cell_pollutant_dose * 0.01 * dt).min(10000.0);

            let fungi_bio = fungi_by_cell.get(&cid.0).copied().unwrap_or(0.0);

            if p2.sun_dose < 0.01 && p2.wet_cycles < 0.01 && p2.oxygen_dose < 0.01 && fungi_bio < 0.01 {
                // Still need to save the exposure update
                world.set_parcel(pid, p2);
                continue;
            }

            let rust_rate = if p2.iron > 0.001 {
                (0.00045 * dt * (1.0 + p2.sun_dose * 0.05) * (1.0 + p2.wet_cycles * 0.25) * (1.0 + p2.oxygen_dose * 0.04)).min(0.02)
            } else { 0.0 };

            let rot_rate = if p2.fuel > 0.0 {
                (0.00018 * dt * p2.wet_cycles * (1.0 + p2.temp_integral * 0.01)).min(0.01)
            } else { 0.0 };

            let moss_growth = (0.00035 * dt * p2.wet_cycles.min(6.0) * (0.4 + p2.oxygen_dose.min(4.0) * 0.2)).min(0.008);
            let fungi_growth = (0.00014 * dt * p2.wet_cycles.min(6.0) * (0.3 + p2.pollutant_dose.min(3.0))).min(0.005)
                + (fungi_bio * 0.001 * dt.min(86_400.0)).min(0.05); // living colonization pressure, dt-clamped
            let root_intrusion = (p2.contact_stress * p2.wet_cycles * 0.0001 * dt).min(0.01);

            // Bidirectional fungi colonization (A6):
            // Parcel -> Organism: high parcel fungi spawns new fungi organisms (capped on macro worlds)
            if p2.fungi > 0.3 && p2.fuel > 0.1 && world.rng.next_f64() < 0.01 * dt.min(1.0) {
                let is_macro = world.cell_size_m > 1.0;
                let can_spawn = if is_macro {
                    let all_orgs = world.organisms();
                    all_orgs.len() < 800 && all_orgs.iter().filter(|(_, o)| o.species == SP_FUNGI).count() < 28
                } else {
                    true
                };
                if can_spawn {
                    let cell_id = world.cell_at(gx, gz).map(|(id, _)| id);
                    if let Some(cell_id) = cell_id {
                        let pos = [gx as f64, p2.half_height() + 0.05, gz as f64];
                        if let Ok(new_id) = world.spawn_organism(cell_id, SP_FUNGI, 0.1, 0.1) {
                            world.set_position(new_id, pos);
                        }
                    }
                }
            }
            // Organism -> Parcel: fungi organisms spread to neighboring parcels on same cell (indexed, no nested world.parcels() scan)
            if fungi_bio > 0.05 {
                if let Some(peers) = parcels_by_cell.get(&(gx, gz)) {
                    let spread = (fungi_bio * 0.0005 * dt.min(86_400.0)).min(0.01);
                    for (n_pid, n_p) in peers {
                        if *n_pid != pid && n_p.fungi < 0.5 && n_p.fuel > 0.0 {
                            fungi_spread.push((*n_pid, spread));
                        }
                    }
                }
            }

            // Lichen growth: slow, needs moisture + light + clean air
            let lichen_growth = (0.00008 * dt * p2.wet_cycles.min(5.0) * p2.sun_dose.min(5.0)).min(0.002);
            // Algae growth: needs water + light + nutrients
            let algae_growth = (0.00010 * dt * p2.wet_cycles.min(5.0) * p2.sun_dose.min(5.0)).min(0.003);
            // Corrosion: salt + moisture + oxygen on metal
            let corrosion_growth = if p2.iron > 0.001 {
                (0.00015 * dt * p2.wet_cycles.min(5.0) * (0.2 + p2.pollutant_dose.min(3.0))).min(0.003)
            } else { 0.0 };

            if p2.iron > 0.001 {
                let conv = (p2.iron * rust_rate).min(p2.iron);
                p2.iron -= conv;
                p2.rust += conv;
            }
            if p2.fuel > 0.0 {
                let rot = (p2.fuel * rot_rate).min(p2.fuel);
                p2.fuel -= rot;
                p2.ash += rot;
            }
            p2.moss = (p2.moss + moss_growth).min(1.0);
            p2.fungi = (p2.fungi + fungi_growth).min(1.0);
            p2.root_intrusion = (p2.root_intrusion + root_intrusion).min(1.0);
            p2.lichen = (p2.lichen + lichen_growth).min(1.0);
            p2.algae = (p2.algae + algae_growth).min(1.0);
            p2.corrosion = (p2.corrosion + corrosion_growth).min(1.0);

            let total_damage: f64 = (p2.rust / (p2.iron + p2.rust + 1e-9))
                + p2.ash / (p2.fuel + p2.ash + 1e-9)
                + p2.moss * 0.5
                + p2.fungi * 0.3
                + p2.lichen * 0.2
                + p2.algae * 0.15
                + p2.corrosion * 0.4
                + p2.root_intrusion * 0.25;
            p2.toughness = (1.0 - total_damage * 0.8).max(0.1);
            p2.strength = (1.0 - total_damage * 0.6).max(0.1);
            p2.integrity = (1.0 - total_damage * 0.7).max(0.05);

            // Structural collapse when decayed integrity drops to critical threshold
            if p2.integrity <= 0.08 && !world.parcel_vel.contains_key(&pid.0) {
                p2.fixed = false;
                world.parcel_vel.insert(pid.0, [0.0, -0.1, 0.0]);
                let _ = world.events.push(
                    tick_now,
                    vec![pid.0],
                    "structure_collapse",
                    "parcel collapsed from severe structural decay",
                    None,
                );
            }

            world.set_parcel(pid, p2);
        }
        for (n_pid, spread) in fungi_spread {
            if let Some(mut n_p) = world.parcel(n_pid) {
                n_p.fungi = (n_p.fungi + spread).min(1.0);
                world.set_parcel(n_pid, n_p);
            }
        }
    }
}