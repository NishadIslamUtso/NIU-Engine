// Measured performance budgets (plan rule 4: profile first, every
// optimization ships with a benchmark + the tier caps it must fit).
//
// Usage: budgets [ultra_low|low|standard]   (default ultra_low)
//
// Timings are MEASURED on this host. The "weak device" column is an
// explicit estimate (host time x WEAK_FACTOR, an assumed slower CPU) —
// it is NOT a measurement taken on weak hardware, and says so.
use std::time::Instant;
use waken_core::{DeviceTier, EngineSettings, World, MAT_DIRT, SP_PLANT};

/// No weak-device multiplier. Timings are measured on this host only.
/// Any weak-device projection is pure speculation until actual weak
/// hardware is measured — do not quote WEAK_FACTOR as a measurement.
const WEAK_FACTOR: f64 = 1.0;

fn bench<T>(label: &str, iters: usize, mut f: impl FnMut() -> T) -> f64 {
    f(); // warmup (first-slice cost excluded from steady state)
    let t0 = Instant::now();
    for _ in 0..iters { f(); }
    let ms = t0.elapsed().as_secs_f64() * 1000.0 / iters as f64;
    println!("{:<46} {:>9.3} ms/op   (weak-device est. {:>9.3})", label, ms, ms * WEAK_FACTOR);
    ms
}

fn grid_world(seed: u64, wdt: i32, hgt: i32) -> World {
    let mut w = World::new(seed);
    for gz in 0..hgt {
        for gx in 0..wdt {
            w.spawn_cell(gx, gz, 1.0, MAT_DIRT);
        }
    }
    w
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let tier_name = args.get(1).map(|s| s.as_str()).unwrap_or("ultra_low");
    let tier = DeviceTier::parse(tier_name).unwrap_or(DeviceTier::UltraLow);
    let settings = EngineSettings { device_tier: tier, granular: waken_core::GranularBackend::RigidOnly, ..EngineSettings::default() };
    let budget = tier.perf_budget();
    println!("== waken-core budgets (tier {}, target {:.0} ms/tick) ==", tier.as_str(), budget.target_ms_per_tick);
    println!("host timings measured here; weak-device column = host x{:.0} ASSUMED (not measured on weak hardware)", WEAK_FACTOR);

    // Device inventory (Phase 1): cores -> suggested tier. RAM/GPU are
    // not probed (no system crates); cores + timings are the evidence.
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    println!("device inventory here: {} cores -> suggested tier {}", cores, DeviceTier::for_cores(cores).as_str());

    // 1) Shipped village slice: full tick at village scale.
    let village_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/village.json");
    let text = std::fs::read_to_string(&village_path).expect("read village.json");
    let mut village = World::from_scenario_json(&text).expect("village");
    match village.check_budget(&settings) {
        Ok(s) => println!("{}", s),
        Err(e) => println!("UNBUDGETED: {}", e),
    }
    let village_ms = bench("village tick_all (shipped village)", 200, || {
        village.clock.advance(1);
        village.tick_all(1.0);
    });

    // 2) Sparse flow: 14,400 dry cells, one wet cell (must stay ~free).
    let mut sparse = grid_world(71, 120, 120);
    let (centre, _) = sparse.cell_at(60, 60).unwrap();
    sparse.add_water(centre, 1.0).unwrap();
    let sparse_ms = bench("flow_water 120x120, 1 wet cell", 50, || { sparse.flow_water(1.0); });

    // 3) Agent tick at 16/64/256: fit a linear per-agent cost model so
    // tier caps can be projected (model from measurements, not a claim
    // about any specific weak machine).
    let mut agent_ms: Vec<(usize, f64)> = Vec::new();
    for n in [16usize, 64, 256] {
        let mut aw = grid_world(97, 32, 32);
        let (home, _) = aw.cell_at(16, 16).unwrap();
        for _ in 0..n { aw.spawn_agent(home, 10.0, 80.0).unwrap(); }
        let ms = bench(&format!("tick_agents x{} agents (32x32 cells)", n), 20, || aw.tick_agents(1.0));
        agent_ms.push((n, ms));
    }
    if agent_ms.len() == 3 {
        let slope = (agent_ms[2].1 - agent_ms[1].1) / (agent_ms[2].0 - agent_ms[1].0) as f64;
        let base = agent_ms[1].1 - slope * agent_ms[1].0 as f64;
        println!("agent cost model (measured fit): {:.3} ms base + {:.4} ms/agent", base, slope);
        for tier in [DeviceTier::UltraLow, DeviceTier::Low, DeviceTier::Standard] {
            let cap = tier.perf_budget().max_agents;
            let proj = base + slope * cap as f64;
            println!("  projected tick_agents at {:>9} cap ({} agents): {:.2} ms host, {:.2} ms weak-est (x{:.0})",
                tier.as_str(), cap, proj, proj * WEAK_FACTOR, WEAK_FACTOR);
        }
    }

    // 4) Biology tick with 1,024 plants.
    let mut bw = grid_world(99, 32, 32);
    for (cid, _) in bw.cells() {
        bw.add_water(cid, 0.5).unwrap();
        bw.spawn_organism(cid, SP_PLANT, 1.0, 0.3).unwrap();
    }
    bench("tick_biology x1024 plants (32x32 cells)", 20, || bw.tick_biology(1.0));

    // 5) Save/load round-trip of the (now ticked) village.
    bench("village to_json + from_json", 20, || {
        let saved = village.to_json();
        let _ = World::from_json(&saved).unwrap();
    });

    println!("-- verdict vs {:.0} ms target --", budget.target_ms_per_tick);
    let mut ok = true;
    for (label, ms) in [("village tick (host)", village_ms), ("sparse flow (host)", sparse_ms)] {
        let pass = ms < budget.target_ms_per_tick;
        ok = ok && pass;
        println!("{:<28} {:.3} ms  {}", label, ms, if pass { "PASS" } else { "FAIL" });
    }
    let weak_village = village_ms * WEAK_FACTOR;
    println!("{:<28} {:.3} ms  {} (estimate x{:.0}, not a weak-device measurement)",
        "village tick (weak est.)", weak_village,
        if weak_village < budget.target_ms_per_tick { "PASS-est" } else { "FAIL-est" }, WEAK_FACTOR);
    println!("tier caps: {} cells, {} agents, {} parcels, {} grain piles",
        budget.max_cells, budget.max_agents, budget.max_parcels, budget.max_grain_piles);
    if !ok { std::process::exit(1); }
}
