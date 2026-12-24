use std::time::Instant;
use waken_dem::DemSession;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let total_slices: usize = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(5);
    let slice: f64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(0.01);
    let grains_per_layer: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(320);
    let step_size: f64 = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(1.0e-4);
    let radius = 0.05f64;
    let mut session = DemSession::new(radius, 2500.0, [0.0, 0.75, 0.0], [1.2, 1.5, 1.2], 0.6, step_size).unwrap();

    let mut state: u64 = 0x1234_5678_9abc_def0;
    let mut rnd = move || {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
        ((state >> 33) as f64) / 2147483648.0
    };
    let mut points: Vec<[f64; 3]> = Vec::new();
    // Same 8x8x5 drop pattern as the settle test, truncated/extended to grains_per_layer.
    'outer: for layer in 0..20 {
        for i in 0..64 {
            if points.len() >= grains_per_layer { break 'outer; }
            let gx = -0.385 + (i % 8) as f64 * 0.11;
            let gz = -0.385 + ((i / 8) % 8) as f64 * 0.11;
            let y = 0.55 + layer as f64 * 0.11;
            if y > 1.35 { break 'outer; }
            points.push([gx + (rnd() - 0.5) * 0.01, y + (rnd() - 0.5) * 0.01, gz + (rnd() - 0.5) * 0.01]);
        }
    }
    session.set_particles(&points).unwrap();
    let t0 = Instant::now();
    session.initialize().unwrap();
    println!("grains={} initialize_ms={:.1}", points.len(), t0.elapsed().as_secs_f64() * 1000.0);
    let step = step_size;
    for s in 0..total_slices {
        let t = Instant::now();
        session.advance(slice).unwrap();
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        let steps = (slice / step).round().max(1.0);
        let ke = session.kinetic_energy().unwrap_or(f64::NAN);
        println!("slice {} advance_s={:.3} steps={} wall_ms={:.1} ms_per_step={:.3} ke={:.3e}", s, slice, steps as i64, ms, ms / steps, ke);
    }
    eprintln!("marker: before drop");
    drop(session);
    eprintln!("marker: after drop");
    println!("done");
}
