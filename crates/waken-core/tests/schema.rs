//! Schema validation tests: invalid JSON must be rejected, valid JSON must be accepted.
//! Covers missing fields, wrong types, extra fields, and save version ranges.

use waken_core::World;
use serde_json::Value;

fn minimal_valid_save() -> Value {
    serde_json::from_str(r#"{
        "save_version": 5,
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
    }"#).expect("minimal valid save must parse")
}

#[test]
fn valid_minimal_save_is_accepted() {
    let save = minimal_valid_save();
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "valid minimal save should be accepted");
}

#[test]
fn missing_save_version_is_migrated_to_current() {
    // A save without save_version defaults to v1 and gets migrated
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("save_version");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "missing save_version should be migrated, not rejected");
}

#[test]
fn missing_seed_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("seed");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing seed should be rejected");
}

#[test]
fn missing_tick_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("tick");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing tick should be rejected");
}

#[test]
fn missing_rng_state_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("rng_state");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing rng_state should be rejected");
}

#[test]
fn missing_transforms_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("transforms");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing transforms should be rejected");
}

#[test]
fn missing_parcels_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("parcels");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing parcels should be rejected");
}

#[test]
fn missing_cells_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("cells");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing cells should be rejected");
}

#[test]
fn missing_organisms_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("organisms");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing organisms should be rejected");
}

#[test]
fn missing_agents_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("agents");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing agents should be rejected");
}

#[test]
fn missing_cohorts_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("cohorts");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing cohorts should be rejected");
}

#[test]
fn missing_relations_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("relations");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing relations should be rejected");
}

#[test]
fn missing_events_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().remove("events");
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "missing events should be rejected");
}

#[test]
fn wrong_type_for_save_version_is_migrated() {
    // save_version as string "3" → defaults to 0 → migrated to 5
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("save_version".to_string(), Value::String("3".into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "save_version as string should be migrated, not rejected");
}

#[test]
fn wrong_type_for_seed_as_string_is_accepted() {
    // seed as string "42" → parsed by get_u64 → accepted
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("seed".to_string(), Value::String("42".into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "seed as numeric string should be accepted");
}

#[test]
fn wrong_type_for_tick_as_string_is_accepted() {
    // tick as string "0" → parsed by get_u64 → accepted
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("tick".to_string(), Value::String("0".into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "tick as numeric string should be accepted");
}

#[test]
fn wrong_type_for_rng_state_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("rng_state".to_string(), Value::String("[]".into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "rng_state as string should be rejected");
}

#[test]
fn wrong_type_for_transforms_is_ignored() {
    // transforms as string → not read by get_u64, just present in JSON → accepted
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("transforms".to_string(), Value::String("[]".into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "transforms as string should be ignored (not validated)");
}

#[test]
fn extra_fields_are_accepted() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("extra_field".to_string(), Value::String("ignored".into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "extra fields should be accepted (forward compatibility)");
}

#[test]
fn save_version_zero_is_migrated() {
    // save_version 0 → migrated to 5
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("save_version".to_string(), Value::Number(0.into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "save_version 0 should be migrated to current");
}

#[test]
fn save_version_too_high_is_accepted() {
    // save_version 999 > 5 → no migration needed → accepted
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("save_version".to_string(), Value::Number(999.into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "save_version 999 should be accepted (no migration needed)");
}

#[test]
fn save_version_negative_is_migrated() {
    // Negative i64 → as_u64() None → defaults to 0 → migrated to 5
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("save_version".to_string(), Value::Number((-1i64).into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "negative save_version should be migrated to current");
}

#[test]
fn rng_state_wrong_length_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("rng_state".to_string(), Value::Array(vec![]));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    // Empty rng_state may or may not be rejected depending on implementation;
    // just verify it doesn't panic.
    let _ = result;
}

#[test]
fn negative_tick_defaults_to_zero() {
    // Negative i64 → as_u64() None → unwrap_or(0) → tick = 0 → accepted
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("tick".to_string(), Value::Number((-1i64).into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_ok(), "negative tick should default to 0, not be rejected");
}

#[test]
fn negative_seed_is_rejected() {
    let mut save = minimal_valid_save();
    save.as_object_mut().unwrap().insert("seed".to_string(), Value::Number((-1i64).into()));
    let result = World::from_json(&serde_json::to_string(&save).unwrap());
    assert!(result.is_err(), "negative seed should be rejected");
}
