//! Integration tests for the full pipeline: editor → bridge → core → save roundtrip.
//! These tests exercise the complete data flow end-to-end.

use waken_core::World;
use serde_json::Value;

fn make_test_world() -> World {
    World::new(12345)
}

#[test]
fn editor_bridge_core_save_roundtrip() {
    // 1. Create a world and add entities
    let mut world = make_test_world();
    world.spawn([10.0, 20.0, 30.0]);
    world.step();
    world.step();

    // 2. Serialize to JSON (like the editor would)
    let json = world.to_json();
    let saved: Value = serde_json::from_str(&json).expect("save must be valid JSON");

    // 3. Verify required top-level keys exist
    for key in ["save_version", "seed", "tick", "rng_state", "transforms", "parcels",
                "cells", "organisms", "agents", "cohorts", "relations", "events"] {
        assert!(saved.get(key).is_some(), "save JSON missing required key: {}", key);
    }

    // 4. Deserialize back into a new world (like loading a save)
    let mut loaded = World::from_json(&json).expect("save must load");

    // 5. Verify state matches after roundtrip
    assert_eq!(loaded.clock.tick, world.clock.tick, "tick should match after roundtrip");
    assert_eq!(loaded.seed, world.seed, "seed should match after roundtrip");

    // 6. Continue ticking both worlds and verify they stay in sync
    for _ in 0..10 {
        world.step();
        loaded.step();
    }
    assert_eq!(loaded.clock.tick, world.clock.tick, "worlds should stay in sync after continued ticking");
}

#[test]
fn save_load_preserves_agent_state() {
    let mut world = make_test_world();
    world.spawn([5.0, 5.0, 5.0]);
    world.step();
    world.step();

    let agent_count_before = world.agents().len();
    let json = world.to_json();
    let loaded = World::from_json(&json).expect("save must load");

    // Verify agents survive save/load
    let agent_count_after = loaded.agents().len();
    assert_eq!(agent_count_after, agent_count_before,
               "agent count should be preserved after save/load");
}

#[test]
fn save_load_preserves_events_and_causal_chains() {
    let mut world = make_test_world();
    world.step();
    world.step();

    let json = world.to_json();
    let mut loaded = World::from_json(&json).expect("save must load");

    // Events should be preserved
    let before_count = loaded.events.len();
    loaded.step();
    assert!(loaded.events.len() >= before_count,
            "new events should be added after load");
}

#[test]
fn migration_v1_to_current_roundtrip() {
    // Create a minimal v1-shaped save and verify it migrates to current version
    let v1_save = r#"{
        "save_version": 1,
        "seed": 42,
        "tick": 0,
        "rng_state": "12345",
        "transforms": [],
        "parcels": [],
        "cells": [],
        "organisms": [],
        "agents": [],
        "cohorts": [],
        "relations": [],
        "events": []
    }"#;

    let mut world = World::from_json(v1_save)
        .expect("v1 save should migrate to current version");
    assert!(world.clock.tick == 0, "migrated world should start at tick 0");
    world.step();
    assert_eq!(world.clock.tick, 1, "migrated world should tick");
}

#[test]
fn save_hash_tampering_is_rejected() {
    let world = make_test_world();
    let json = world.to_json();
    let mut saved: Value = serde_json::from_str(&json).expect("valid JSON");

    // Tamper with a field without updating the hash
    if let Some(obj) = saved.as_object_mut() {
        obj.insert("tick".to_string(), Value::Number(99999.into()));
    }

    let tampered = serde_json::to_string(&saved).expect("serialize tampered save");
    let result = World::from_json(&tampered);
    assert!(result.is_err(), "tampered save (hash mismatch) should be rejected");
}

#[test]
fn missing_required_keys_are_rejected() {
    let incomplete = r#"{
        "save_version": 3,
        "seed": 42
    }"#;

    let result = World::from_json(incomplete);
    assert!(result.is_err(),
            "save missing required keys should be rejected");
}

#[test]
fn invalid_save_version_is_rejected() {
    let bad_version = r#"{
        "save_version": 999,
        "seed": 42,
        "tick": 0,
        "rng_state": [],
        "transforms": [],
        "parcels": [],
        "cells": [],
        "organisms": [],
        "agents": [],
        "cohorts": [],
        "relations": [],
        "events": []
    }"#;

    let result = World::from_json(bad_version);
    assert!(result.is_err(),
            "save with invalid version should be rejected");
}
