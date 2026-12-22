//! Determinism tests: same seed + same inputs must produce identical state.
//! Critical for multiplayer replay, save verification, and bug reproduction.

use waken_core::World;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

fn make_deterministic_world(seed: u64) -> World {
    World::new(seed)
}

fn tick_world_n_times(world: &mut World, n: usize) {
    for _ in 0..n {
        world.step();
    }
}

fn world_state_hash(world: &World) -> u64 {
    let mut hasher = DefaultHasher::new();
    world.clock.tick.hash(&mut hasher);
    world.seed.hash(&mut hasher);
    world.events.len().hash(&mut hasher);

    // Hash all agent positions and key state
    for (id, agent) in world.agents() {
        id.0.hash(&mut hasher);
        world.position(id).map(|p| {
            p[0].to_bits().hash(&mut hasher);
            p[1].to_bits().hash(&mut hasher);
            p[2].to_bits().hash(&mut hasher);
        });
        agent.hunger.to_bits().hash(&mut hasher);
        agent.health.to_bits().hash(&mut hasher);
        agent.food.to_bits().hash(&mut hasher);
        agent.thirst.to_bits().hash(&mut hasher);
        agent.sleep_pressure.to_bits().hash(&mut hasher);
        agent.fear.to_bits().hash(&mut hasher);
        agent.curiosity.to_bits().hash(&mut hasher);
        agent.social_need.to_bits().hash(&mut hasher);
    }

    hasher.finish()
}

#[test]
fn same_seed_produces_identical_state() {
    let mut w1 = make_deterministic_world(424242);
    let mut w2 = make_deterministic_world(424242);

    tick_world_n_times(&mut w1, 50);
    tick_world_n_times(&mut w2, 50);

    assert_eq!(world_state_hash(&w1), world_state_hash(&w2),
               "same seed must produce identical state after 50 ticks");
}

#[test]
fn different_seed_produces_different_state() {
    let mut w1 = make_deterministic_world(111);
    let mut w2 = make_deterministic_world(222);

    tick_world_n_times(&mut w1, 30);
    tick_world_n_times(&mut w2, 30);

    let hash1 = world_state_hash(&w1);
    let hash2 = world_state_hash(&w2);
    eprintln!("seed=111 hash={:x}, seed=222 hash={:x}", hash1, hash2);
    assert!(hash1 != hash2,
            "different seeds should produce different states");
}

#[test]
fn save_load_is_deterministic() {
    let mut w1 = make_deterministic_world(777);
    tick_world_n_times(&mut w1, 20);

    let json = w1.to_json();
    let mut w2 = World::from_json(&json).expect("save must load");

    // Both worlds should have identical state after load
    assert_eq!(world_state_hash(&w1), world_state_hash(&w2),
               "save/load must preserve exact state");

    // Continue ticking both — they must stay in sync
    tick_world_n_times(&mut w1, 30);
    tick_world_n_times(&mut w2, 30);
    assert_eq!(world_state_hash(&w1), world_state_hash(&w2),
               "worlds must stay in sync after continued ticking from same load");
}

#[test]
fn replay_is_deterministic_across_restarts() {
    // Simulate: run 20 ticks, save, load, run 20 more ticks
    // Compare against: run 40 ticks uninterrupted
    let mut uninterrupted = make_deterministic_world(555);
    tick_world_n_times(&mut uninterrupted, 40);
    let final_hash = world_state_hash(&uninterrupted);

    let mut restarted = make_deterministic_world(555);
    tick_world_n_times(&mut restarted, 20);
    let json = restarted.to_json();
    let mut restarted2 = World::from_json(&json).expect("save must load");
    tick_world_n_times(&mut restarted2, 20);

    assert_eq!(world_state_hash(&restarted2), final_hash,
               "restarted run must match uninterrupted run");
}

#[test]
fn multi_agent_interaction_is_deterministic() {
    let mut w1 = make_deterministic_world(999);
    let mut w2 = make_deterministic_world(999);

    // Spawn agents in both worlds identically
    for _ in 0..5 {
        w1.spawn([0.0, 0.0, 0.0]);
        w2.spawn([0.0, 0.0, 0.0]);
    }

    tick_world_n_times(&mut w1, 60);
    tick_world_n_times(&mut w2, 60);

    assert_eq!(world_state_hash(&w1), world_state_hash(&w2),
               "multi-agent interactions must be deterministic");
}

#[test]
fn event_log_is_deterministic() {
    let mut w1 = make_deterministic_world(31337);
    let mut w2 = make_deterministic_world(31337);

    tick_world_n_times(&mut w1, 25);
    tick_world_n_times(&mut w2, 25);

    // Compare event logs
    assert_eq!(w1.events.len(), w2.events.len(),
               "event count must be deterministic");
    let n = w1.events.len();
    let e1s = w1.events.recent(n);
    let e2s = w2.events.recent(n);
    for (e1, e2) in e1s.iter().zip(e2s.iter()) {
        assert_eq!(e1.kind, e2.kind, "event kind must match");
        assert_eq!(e1.tick, e2.tick, "event tick must match");
    }
}
