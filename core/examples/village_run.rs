// Runs the shipped village testbed and records every frame + the event
// diary as JSON for the HTML viewer (tools/village_viewer.html).
// Usage: village_run <output.json> [ticks]
use std::collections::BTreeMap;
use waken_core::{World, SP_PLANT};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out_path = args.get(1).cloned().unwrap_or_else(|| "village_viewer_data.json".into());
    let total_ticks: u64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(600);
    let every: u64 = 2;

    let village_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/village.json");
    let text = std::fs::read_to_string(&village_path).expect("read village.json");
    let mut w = World::from_scenario_json(&text).expect("load village");

    // Grid geometry from cells.
    let cells0 = w.cells();
    let width = cells0.iter().map(|(_, c)| c.gx).max().unwrap_or(0) + 1;
    let height = cells0.iter().map(|(_, c)| c.gz).max().unwrap_or(0) + 1;
    let mut mats: Vec<u8> = Vec::new();
    let cell_index = |w: &World| -> BTreeMap<(i32, i32), waken_core::TerrainCell> {
        w.cells().into_iter().map(|(_, c)| ((c.gx, c.gz), c)).collect()
    };
    {
        let m = cell_index(&w);
        for gz in 0..height {
            for gx in 0..width {
                mats.push(m[&(gx, gz)].material);
            }
        }
    }

    let mut frames: Vec<serde_json::Value> = Vec::new();
    let record = |w: &World, tick: u64, frames: &mut Vec<serde_json::Value>| {
        let m = cell_index(w);
        let mut h = Vec::new();
        let mut wat = Vec::new();
        let mut pol = Vec::new();
        let mut det = Vec::new();
        let mut heat = Vec::new();
        let mut glow = Vec::new();
        let mut ph = Vec::new();
        let mut tmp = Vec::new();
        let mut ice = Vec::new();
        for gz in 0..height {
            for gx in 0..width {
                let c = m[&(gx, gz)];
                h.push((c.ground_h * 1000.0).round() as i32);
                wat.push((c.water * 1000.0).round() as i32);
                pol.push((c.pollution * 1000.0).round() as i32);
                det.push((c.detritus * 1000.0).round() as i32);
                heat.push((c.heat * 1000.0).round() as i32);
                glow.push((c.glow * 1000.0).round() as i32);
                ph.push((c.ph * 100.0).round() as i32);
                tmp.push(((c.temp_c + 30.0) * 10.0).round() as i32);
                ice.push((c.ice * 1000.0).round() as i32);
            }
        }
        let orgs: Vec<serde_json::Value> = w.organisms().iter().map(|(id, o)| {
            let pos = w.position(*id).unwrap_or([0.0, 0.0, 0.0]);
            serde_json::json!([pos[0], pos[2], (o.biomass * 1000.0).round() as i32, o.species])
        }).collect();
        let agents: Vec<serde_json::Value> = w.agents().iter().map(|(id, a)| {
            let pos = w.position(*id).unwrap_or([0.0, 0.0, 0.0]);
            serde_json::json!([pos[0], pos[2], a.hunger.round() as i32, a.health.round() as i32, a.food.round() as i32,
                a.job, a.coins.round() as i32, (a.injury * 1000.0).round() as i32, a.age.round() as i32, (a.blood * 1000.0).round() as i32])
        }).collect();
        let parcels: Vec<serde_json::Value> = w.parcels().iter().map(|(_, pos, pp)| {
            serde_json::json!([pos[0], pos[2], if pp.temp_k > 700.0 { 1 } else { 0 },
                (pp.size[0] * 1000.0).round() as i32, (pp.size[1] * 1000.0).round() as i32,
                (pp.size[2] * 1000.0).round() as i32, (pp.radius * 1000.0).round() as i32])
        }).collect();
        let grains: Vec<serde_json::Value> = w.grain_piles().iter().map(|(_, pos, g)| {
            serde_json::json!([pos[0], pos[2], g.mass.round() as i32, (g.grain_radius * 1000.0).round() as i32])
        }).collect();
        let markets: Vec<serde_json::Value> = w.markets().iter().map(|(id, _)| {
            let pos = w.position(*id).unwrap_or([0.0, 0.0, 0.0]);
            serde_json::json!([pos[0], pos[2]])
        }).collect();
        frames.push(serde_json::json!({
            "tick": tick, "h": h, "w": wat, "p": pol, "d": det, "heat": heat, "glow": glow, "ph": ph, "tmp": tmp, "ice": ice,
            "orgs": orgs, "agents": agents, "parcels": parcels, "grains": grains, "markets": markets,
        }));
        let _ = SP_PLANT;
    };

    record(&w, 0, &mut frames);
    for tick in 1..=total_ticks {
        w.clock.advance(1);
        // Weather: a little rain every 10 turns keeps the watershed alive.
        if tick % 10 == 0 {
            let mut rng = w.rng.fork(&format!("rain:{}", tick));
            let gx = (rng.next_f64() * width as f64) as i32;
            let gz = (rng.next_f64() * height as f64) as i32;
            if let Some(cid) = w.cells().iter().find(|(_, c)| c.gx == gx && c.gz == gz).map(|(id, _)| *id) {
                let _ = w.add_water(cid, 0.8);
            }
        }
        w.tick_all(1.0);
        if tick % every == 0 {
            record(&w, tick, &mut frames);
        }
    }

    let mut events: Vec<serde_json::Value> = Vec::new();
    for i in 0..w.events.len() {
        if let Some(e) = w.events.get(i as u64) {
            events.push(serde_json::json!({
                "tick": e.tick, "kind": e.kind, "text": e.text,
            }));
        }
    }

    let data = serde_json::json!({
        "meta": { "w": width, "h": height, "mats": mats, "ticks": total_ticks },
        "frames": frames,
        "events": events,
    });
    std::fs::write(&out_path, serde_json::to_string(&data).unwrap()).expect("write output");
    eprintln!("village_run: {} frames, {} events -> {}", frames.len(), events.len(), out_path);
}
