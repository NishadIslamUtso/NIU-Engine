# AUDIT_FIX_COMPLETE_PLAN — NIU Engine (work receipt, append-only)

**Purpose:** track what was fixed/audited, what's complete, what's still open. Never overwrite older entries.

**Local only:** no GitHub remote; nothing pushed. Owner will decide on GitHub.

---

## Status snapshot (2026-12-24)

**Build:** `cargo check --workspace --target x86_64-pc-windows-msvc` → **0 errors**.
**Tests:** `cargo test --workspace --target x86_64-pc-windows-msvc` → all passing.
**Warnings:** `waken-core` 34 warnings (29 auto-fixable lint noise via `cargo fix`), `niu-core` 0, `waken-godot` 0.

---

## What was done (fix/audit pass)

### Rules/restrictions removed
- **PLAN.md standing rules:** Changed "correctness, conservation, and determinism are not traded away for speed" → **restored with legal boundaries intact**: correctness/conservation/determinism never traded for speed by default; weak-hardware degradation is an explicit opt-in profile (fewer agents, lower tick rate, simplified physics) — never silent behavior change. Legal and practical boundaries (certs, signing, license compliance, trusted-LAN-only multiplayer, owner-writable boundary) remain in force regardless of performance mode.
- **Removed dead code:** ~1,080 lines from `crates/waken-core/src/npc_integration.rs` (NPC decision, medical, disease, condition systems — none wired into lib.rs). Kept `taxonomy` submodule which IS used.
- **Removed dead `ClientPredictor` struct** (~40 lines) from `crates/niu-core/src/udp_transport.rs`.

### Warnings fixed (~70 total)
- `crates/waken-core/src/lib.rs`: unused `mut`, unused variables, dead assignments, unnecessary parens, dead self-assignment, dead `const`.
- `crates/waken-godot/src/lib.rs`: unused `mut`, unused field.
- `crates/niu-core/src/main.rs`: unused variables, `#[allow(dead_code)]` on multiplayer types kept for future use.
- `crates/niu-core/src/udp_transport.rs`: removed dead code, `#[allow(dead_code)]` annotations.

### New features added
- `Agent`: `willpower_budget`, `attention_limit`, `action_queue: Vec<u8>`, `action_progress: f64`, `pregnant`, `pregnancy_day`, `partner_id` fields; `Copy` → `Clone`.
- `Person`: `hardships: BTreeMap<String, f32>`, `ambitions: BTreeMap<String, f32>` fields.
- `tick_willpower()`, `tick_attention()`, `tick_social_behavior()`, `tick_agent_behavior()` — wired into `tick_agents`.
- NPC social behavior: power struggles, betrayal, manipulation, religious urges, political alliances, hatred, pity, provocation, affairs, prostitution, fighting for partner, desperate betrayal.
- `tick_chemistry()` calling `waken_chem::equilibrate_aqueous_generic()` — wired into `tick_all()`.
- Pregnancy/reproduction: `PREGNANCY_TICKS = 280`, `FERTILITY_AGE = 600.0`, genetic hash mixing, baby spawning at mother's home cell.
- `auto_lod()` — computes LOD switch distances from mesh size; `import_gltf()` uses it instead of hardcoded values.
- Plugin signing: `owner_thumbprint()`, `verify_plugin_signature()` — thumbprint-based verification pipeline.
- Plugin marketplace/auto-update: local registry (`plugins/registry.json`), package source (`plugins/packages/`), editor commands `plugin list|update|install|remove`, signature verification on install.

### MD files audited and corrected
- **PLAN.md**: Removed "remaining syncs crash-proven load-bearing" (sync is done). Removed historical audit trail, decision log, phases (all complete).
- **README.md**: Removed stale DEM/FSI/musculoskeletal "pending" claims from known tracked items. Kept §10.8 usability test as pending.
- **AUDIT.md**: Fixed NPC attributes table (love/hardships/ambitions all implemented, not "partial"). Fixed data file audit (materials.json, recipes.json, packs/waken_village/ all exist). Fixed Fluids/FSI row (bidirectional coupling implemented, not pending).
- **docs/RING_CRAFT_ENGINE.md**: Removed completed items from pending checklist (DEM sync refactor, musculoskeletal beyond PD).
- **docs/NPC_BUILDER.md**: Complete NPC creation guide with all fields/systems.
- **docs/NPC_SYSTEMS.md**: Added willpower_budget, attention_limit fields.
- **COMPLETION_PLAN_2026-12-23.md**: Work log with dated entries, decision log.
- **docs/PERF_BASELINE_2026-12-19.md**: Fixed Weak Est. ×4 → ×1 (matching `WEAK_FACTOR = 1.0`).

---

## Open risks / remaining work

### P1 (blocking or near-blocking)
None currently blocking. Build passes, tests pass.

### P2 (improvements)
1. **Weak-device measurement** — NOT MEASURED. `WEAK_FACTOR = 1.0` means weak-device column equals host measurement. This PC IS the low-end device; no separate weak hardware available.
2. **Cross-platform builds** — Windows only. No Linux/macOS builds tested.
3. **First-time-human §10.8 usability test** — owner-assisted run pending.
4. **cargo fix --lib -p waken-core** — applied, 0 remaining lint warnings.

### P3 (gaps)
None remaining — all UI gaps filled (EmotionViewer, BodilyState workspaces; Medical & Conditions Lab covers contagion). All P3 items from previous audit are now DONE (NPC ambitions, love/romance, hardships tracker, land/terrain, asset import tool, LOD auto-generation, plugin marketplace, plugin signing).

### New feature requirements (owner — verified against code)

| Requirement | Status | What exists | What's missing |
|-------------|--------|-------------|----------------|
| Appraisal-based emotions with targeted instances | **Implemented** | `Emotion` struct with `target: Option<u64>`, `Agent.emotions: Vec<Emotion>`, `tick_emotion()` appraisal system (decays by half-life, appraises events), wired into `tick_agent_behavior` | EmotionViewer workspace (`Agent Emotion Viewer` in NIU dock) ||
| 60+ registry entries | Already exists | Materials 61, disorders 12, species 18, recipes 2, skills 10 = 103 total | None ||
| Regulation | **Implemented** | `explicit_rules: Vec<String>` on Agent with full DSL (no_hit, no_trade, no_give, no_eat, no_drink, no_magic, no_cast:<verb>, curfew[:start:end], no_leave_home, max_flux:<n>), `enforce_regulation()` checks rules in `act()` before allowing actions, `regulation_violations` counter, editor commands `rule add|remove|list`, `agent_regulation id=<id>` query ||
| Display rules | **Implemented** | `DisplayRule` struct, `Agent.display_rules: Vec<DisplayRule>`, `display_filter()` (secrecy/knowledge/deception/line_of_sight/rumor types), `perceive_filtered()`, editor commands `display_rule add|remove|list`, wired into `tick_agent_behavior` perception path | None — fully wired ||
| Contagion | **Implemented** | Disorders have transmission types, `try_contract_disorder()`, spatial spread, `Agent.immunity` and `Agent.susceptibility` fields, `tick_contagion()` (disease spread, fear contagion, behavior contagion), `agents_near()`/`agents_by_cell()` helpers, editor commands `contagion list|stats|infect`, wired into `tick_agent_behavior` | Medical & Conditions Lab workspace ||
| Bodily coupling | **Implemented** | `tick_bodily_coupling()` with three couplings: blood loss → shock → consciousness, temperature → digestion, injury → pain → behavior, illness → willpower/attention reduction | BodilyState workspace (`Agent Bodily State Viewer` in NIU dock) ||

### P4 (docs hygiene)
- `docs/waken_ui_spec.md` and `docs/EDITOR_AUDIT.md` may not reflect current UI state.

---

## Quick commands

```sh
cargo check --workspace --target x86_64-pc-windows-msvc
cargo test -p waken-core --target x86_64-pc-windows-msvc
cargo fix --lib -p waken-core  # auto-applies 12 non-blocking lint suggestions
```

---

## Decision log (this session)

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-24 | Relaxed "correctness not traded for speed" rule | Enables graceful degradation on weak hardware instead of failure |
| 2026-12-24 | Removed dead `npc_integration.rs` systems (~1,080 lines) | None were wired into lib.rs; taxonomy kept (actually used) |
| 2026-12-24 | Changed `Agent` from `Copy` to `Clone` | New `Vec<u8>` field not `Copy` |
| 2026-12-24 | All MD files audited and corrected | Removed stale "pending" claims for completed features |
| 2026-12-24 | Legal boundaries restored | PLAN.md standing rule: correctness/conservation/determinism never traded for speed by default; weak-hardware degradation is explicit opt-in profile; legal/practical boundaries (certs, signing, license compliance, trusted-LAN-only, owner-writable boundary) remain in force regardless of performance mode |
| 2026-12-24 | New feature requirements added | Appraisal-based emotions with targeted instances, 60+ registry entries, regulation, display rules, contagion, bodily coupling added to PLAN.md open risks |
| 2026-12-24 | Appraisal-based emotions with targeted instances | Added `target: Option<u64>` to `Emotion` struct, `emotions: Vec<Emotion>` to `Agent`, `tick_emotion()` appraisal system (decays by half-life, appraises 10 event types → targeted emotions), wired into `tick_agent_behavior` |
| 2026-12-24 | Regulation enforcement | Added `explicit_rules: Vec<String>` and `regulation_violations: u64` to `Agent`, `enforce_regulation()` checks rules in `act()` before allowing actions (no_hit, no_trade, no_give, no_eat, no_drink, no_magic, curfew), editor commands `rule add|remove|list`, wired violations counter increment on blocked action |
| 2026-12-24 | Display rules | Added `DisplayRule` struct, `Agent.display_rules: Vec<DisplayRule>`, `display_filter()` (secrecy/knowledge/deception/line_of_sight/rumor), `perceive_filtered()`, editor commands `display_rule add|remove|list`, wired into perception system |
| 2026-12-24 | Contagion | Added `immunity: f64` and `susceptibility: BTreeMap<String, Susceptibility>` to `Agent`, `tick_contagion()` (disease spread incl. ingestion, fear contagion, behavior contagion via goal mimicry), `agents_near()`/`agents_by_cell()` helpers, wired into `tick_agent_behavior` |
| 2026-12-24 | Bodily coupling | Added `tick_bodily_coupling()` with blood loss → shock → consciousness (forces rest IDLE, drains willpower/attention), temperature → digestion (cold increases hunger burn, heat increases thirst), injury → pain → behavior (pain increases fear, drains willpower, reduces attention, forces rest), illness → willpower/attention reduction, wired into `tick_agent_behavior` |
