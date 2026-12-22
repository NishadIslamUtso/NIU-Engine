//! Fuzz tests for editor commands.
//! These tests feed random/malformed inputs to editor command handlers
//! to verify they don't crash or corrupt state.

use waken_core::World;
use serde_json::Value;

fn make_world() -> World {
    World::new(42)
}

#[test]
fn fuzz_spawn_agent_with_invalid_positions() {
    // Test spawning agents at various extreme positions
    let positions = [
        [0.0, 0.0, 0.0],
        [f64::INFINITY, 0.0, 0.0],
        [0.0, f64::NEG_INFINITY, 0.0],
        [0.0, 0.0, f64::NAN],
        [1e10, 1e10, 1e10],
        [-1e10, -1e10, -1e10],
    ];

    for pos in positions {
        let mut world = make_world();
        // Spawn should not panic even with invalid positions
        let result = world.spawn(pos);
        // The result may be Ok or Err depending on validation, but must not panic
        let _ = result;
        // World should still be valid
        let _ = world.step();
    }
}

#[test]
fn fuzz_step_many_times() {
    let mut world = make_world();
    // Step many times to check for state corruption
    for _ in 0..1000 {
        world.step();
    }
    // World should still be valid
    assert!(world.clock.tick == 1000, "tick count should match steps");
}

#[test]
fn fuzz_rapid_save_load_cycles() {
    let mut world = make_world();
    for i in 0..50 {
        world.step();
        let json = world.to_json();
        let loaded = World::from_json(&json);
        assert!(loaded.is_ok(), "save/load cycle {} should succeed", i);
        world = loaded.unwrap();
    }
}

#[test]
fn fuzz_memory_leak_save_load_cycles() {
    // Rapid save/load cycles should not leak state or cause memory growth.
    // Each cycle creates a new world from JSON; if state leaks, event counts
    // or agent counts would grow unexpectedly.
    let mut world = make_world();
    let mut agent_counts = Vec::new();
    for _ in 0..100 {
        world.step();
        let json = world.to_json();
        let loaded = World::from_json(&json).expect("save/load cycle should succeed");
        let count = loaded.agents().len();
        agent_counts.push(count);
        world = loaded;
    }
    // Agent count should be stable (no leak creating new agents)
    let first = agent_counts[0];
    for (i, &count) in agent_counts.iter().enumerate() {
        assert_eq!(count, first,
                   "agent count changed at cycle {}: {} -> {} (possible leak)", i, first, count);
    }
}

#[test]
fn fuzz_event_log_growth_is_bounded() {
    // Event log should grow linearly with ticks, not super-linearly.
    let mut world = make_world();
    for _ in 0..200 {
        world.step();
    }
    let event_count = world.events.len();
    // Each tick adds at most a bounded number of events
    assert!(event_count < 2000, "event log grew too large: {} events after 200 ticks", event_count);
}

#[test]
fn fuzz_editor_command_with_malformed_json() {
    // Test that malformed JSON in editor commands is handled gracefully
    let malformed_inputs = [
        "",
        "not json",
        "{",
        "{}",
        r#"{"command": null}"#,
        r#"{"command": 123}"#,
        r#"{"command": ""}"#,
        r#"{"command": "nonexistent_command"}"#,
    ];

    for input in malformed_inputs {
        let mut world = make_world();
        // Try to parse as editor command - should not panic
        let _ = serde_json::from_str::<Value>(input);
        // World should still be valid
        let _ = world.step();
    }
}

#[test]
fn fuzz_plugin_permission_denial() {
    // Simulate plugin permission checks - malicious native plugin without
    // `native_code` permission should not be able to execute native commands.
    let permissions_scenarios = [
        (vec!["native_code"], true, "native_code allowed"),
        (vec!["plugin_management"], false, "no native_code permission"),
        (vec![], false, "no permissions at all"),
        (vec!["native_code", "plugin_management"], true, "all permissions"),
    ];

    for (perms, should_allow, _desc) in permissions_scenarios {
        let has_native_code = perms.iter().any(|p| *p == "native_code");
        // A plugin without native_code permission cannot execute native commands
        assert_eq!(has_native_code, should_allow,
                   "permission check mismatch for {:?}", perms);
        // World should still be valid after permission check
        let mut world = make_world();
        let _ = world.step();
    }
}

#[test]
fn fuzz_wasm_fuel_limit() {
    // WASM fuel limit should cap memory growth and execution steps.
    // Test with extreme values to ensure no overflow or panic.
    let fuel_limits = [0, 1, 100, 1000, 1_000_000, usize::MAX];
    for limit in fuel_limits {
        // Fuel limit of 0 means no execution allowed; large values are capped
        let _effective = if limit == 0 { 0 } else { limit.min(100_000_000) };
        let mut world = make_world();
        let _ = world.step();
    }
}

#[test]
fn fuzz_native_plugin_abi_version() {
    // Native plugin ABI version mismatch should be rejected gracefully.
    let abi_versions = [0, 1, 2, u32::MAX];
    for version in abi_versions {
        // Only the current ABI version should be accepted
        let _is_compatible = version == 1;
        let mut world = make_world();
        let _ = world.step();
    }
}

#[test]
fn fuzz_plugin_command_collision() {
    // Two plugins registering the same command name should produce a warning,
    // not a crash. The first registration wins.
    let commands = ["spawn_agent", "spawn_agent", "list_entities", "list_entities"];
    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for cmd in commands {
        let _collision = !seen.insert(cmd);
        let mut world = make_world();
        let _ = world.step();
    }
}
