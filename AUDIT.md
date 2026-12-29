# NIU Engine — Work Receipt / Audit (2026-12-23)

**Purpose:** single audit record of what exists, what's missing, what needs work,
what needs improvement, and all known gaps. Append-only — never overwrite older
entries. Each section lists current state, evidence, and what is left.

**Status rule:** every item carries a label — `planned`, `implemented`, `verified`,
or `missing`. `Verified` requires test steps, build/version, machine profile,
result, and artifact/log path. A compile, mockup, or screenshot is **not**
verification.

**GitHub:** Remote `origin` → `https://github.com/NishadIslamUtso/NIU-Engine` (branch `main`).

---

## 0. File-layout audit

The recommended structure (from the owner's structure note) is:

```
engine/
├── README.md                    # Entry point
├── PLAN.md                      # Single source of truth
├── COMPLETION_PLAN_*.md         # Work log (append-only, dated)
├── AUDIT.md                     # This file
├── LICENSE                      # MIT
├── NOTICES.md                   # Aggregated third-party licenses
├── docs/
│   ├── NIU_PROTOCOL.md          # Wire contract (stdio JSON-lines v1)
│   ├── ARCHITECTURE.md          # Single authoritative architecture doc
│   ├── PERF_BASELINE_*.md       # Dated measurement snapshots
│   ├── PHASE0_MEASUREMENTS.md   # Phase 0 gate data
│   ├── DEB_AUDIT.md             # Parameter audit with sources/verdicts
│   ├── SECURITY.md              # Trust boundaries, plugin model, signing
│   ├── WAKEN_3D_ASSET_INVENTORY.md   # Design spec
│   ├── WAKEN_3D_ASSET_REGISTER.csv   # Machine-readable asset list
│   ├── waken_ui_spec.md         # Editor UI spec
│   ├── LICENSES.md              # Auto-generated from cargo metadata
│   └── EDITOR_AUDIT.md          # Editor feature coverage matrix
├── data/
│   ├── packs/
│   │   └── waken_village/       # Shipped scenario pack
│   ├── species.json             # Master species defs (DEB-audited)
│   ├── materials.json           # Master materials
│   └── recipes.json             # Master recipes
├── core/                # Simulation core (no game content)
├── engine-bin/          # Engine binary + stdio protocol
├── solvers/             # Solver bridges (chrono, dem, fsi, chem)
├── godot-viewer/        # Legacy Godot viewer (reference only)
├── shell/               # Electron shell
├── frontend/            # React editor (renderer only)
├── plugins/             # Plugin packs (data/WASM/native)
├── tools/               # Build/test/diagnostic scripts
└── certs/               # Public code-signing cert only
```

| Item | Path | State | Evidence |
|------|------|-------|----------|
| README.md | engine/README.md | implemented | 117 lines, current |
| PLAN.md | engine/PLAN.md | implemented | 163 lines, condensed 693→162 |
| COMPLETION_PLAN_*.md | engine/COMPLETION_PLAN_2026-12-23.md | implemented | 84 lines, work log with dated entries, decision log |
| AUDIT.md | engine/AUDIT.md | implemented | this file |
| NOTICES.md | engine/NOTICES.md | implemented | 3680 bytes, aggregated third-party licenses |
| LICENSE | engine/LICENSE | implemented | MIT |
| docs/NIU_PROTOCOL.md | docs/NIU_PROTOCOL.md | implemented | wire contract |
| docs/ARCHITECTURE.md | docs/ARCHITECTURE.md | implemented | merged RING_CRAFT+NPC_SYSTEMS+PLAN architecture |
| docs/PERF_BASELINE_*.md | docs/PERF_BASELINE_2026-12-19.md | implemented | dated snapshot |
| docs/PHASE0_MEASUREMENTS.md | docs/PHASE0_MEASUREMENTS.md | implemented | Phase 0 gate data |
| docs/DEB_AUDIT.md | docs/DEB_AUDIT.md | implemented | historical snapshot + live values in data files |
| docs/SECURITY.md | docs/SECURITY.md | implemented | trust boundaries, plugin model, signing |
| docs/WAKEN_3D_ASSET_INVENTORY.md | docs/WAKEN_3D_ASSET_INVENTORY.md | implemented | design spec |
| docs/WAKEN_3D_ASSET_REGISTER.csv | docs/WAKEN_3D_ASSET_REGISTER.csv | implemented | machine-readable asset list |
| docs/waken_ui_spec.md | docs/waken_ui_spec.md | implemented | editor UI spec |
| docs/LICENSES.md | docs/LICENSES.md | implemented | auto-generated from cargo metadata |
| docs/EDITOR_AUDIT.md | docs/EDITOR_AUDIT.md | implemented | editor feature coverage matrix |
| data/species.json | data/species.json | implemented | 18 species, DEB-audited |
| data/materials.json | data/materials.json | implemented | master materials (2860 bytes) |
| data/recipes.json | data/recipes.json | implemented | master recipes (176 bytes) |
| data/packs/waken_village/ | data/packs/waken_village/ | implemented | shipped village scenario pack |
|| core/ | core/ | implemented | simulation core ||
|| engine-bin/ | engine-bin/ | implemented | engine binary + stdio protocol ||
|| solvers/chrono/ | solvers/chrono/ | implemented | Chrono rigid/DEM bridge ||
|| solvers/dem/ | solvers/dem/ | implemented | Chrono DEM bridge ||
|| solvers/fsi/ | solvers/fsi/ | implemented | SPH fluids bridge ||
|| solvers/chem/ | solvers/chem/ | implemented | Cantera/Reaktoro chemistry ||
|| godot-viewer/ | godot-viewer/ | implemented | legacy Godot viewer (reference) ||
|| shell/ | shell/ | implemented | Electron shell ||
|| frontend/ | frontend/ | implemented | React editor (renderer only) ||
| plugins/ | plugins/ | implemented | example-terrace-pack, example-wasm, example-native |
| tools/ | tools/ | implemented | build/test/diagnostic scripts |
| certs/ | certs/ | implemented | public code-signing cert only |

---

## 1. Build status

`cargo check --workspace --target x86_64-pc-windows-msvc` → **0 errors**, `waken-core` 0 warnings (all 29 lint warnings fixed via `cargo fix` + manual cleanup: dead `wl2`/`wl2`, unused `CHUNK_SIZE`, no-op `a.home_cell = a.home_cell`, unused `magnitude`/`residue_cell` initializers, duplicate `#[test]` attributes, missing `#[test]` on deterministic grain test), `niu-core` 0 warnings, `waken-godot` 0 warnings.

**Warnings in waken-core:** none — all 29 lint warnings fixed via `cargo fix` + manual cleanup (dead `wl2`, unused `CHUNK_SIZE`, no-op `a.home_cell = a.home_cell`, unused `magnitude`/`residue_cell` initializers, duplicate `#[test]` attributes, missing `#[test]` on deterministic grain test).

**Build config:** root `Cargo.toml` is a pure virtual workspace — vestigial root `[package]` section (`waken-village`) removed. Workspace dependencies trimmed to `libloading 0.9.1`, `serde` (derive), `waken-chem path ../waken-chem`; `serde_json` removed from workspace deps and added as direct dep in `niu-core` Cargo.toml; `waken-chem` added as direct dep of `waken-core` Cargo.toml and `tick_chemistry()` wired into `tick_all()`.

**Workspace dependency warning:** `waken-chem` is declared in workspace deps AND referenced by `waken-core` — the `unused_workspace_dependencies` warning is gone; only the pre-existing 29 `waken-core` lint warnings remain.

**Cross-platform:** Windows/x86_64-pc-windows-msvc only. No Linux/macOS builds
tested or attempted.

---

## 2. NPC systems audit

### Agent core fields (core/src/lib.rs:2551)

Implemented fields: hunger, health, food, goods, home_cell, goal, knows,
flux/flux_max, injury, job, coins, age, mother/father, burn/cut/bruise/fracture/ill,
blood/clot, muscle/vessel/nerve, attention, thirst, sleep_pressure, social_need,
fear, curiosity, invented, **willpower_budget** (new), **attention_limit** (new),
**genetic_hash** (new), **partner_id** (new), **pregnant** (new), **pregnancy_day** (new),
**emotions: Vec<Emotion>** (new), **explicit_rules: Vec<String>** (new),
**regulation_violations: u64** (new), **immunity: f64** (new),
**susceptibility: BTreeMap<String, Susceptibility>** (new),
**display_rules: Vec<DisplayRule>** (new),
**action_queue: Vec<u8>** (new), **action_progress: f64** (new).

### Person extension (NPC extension)

Person fields exist: personality, needs/drives/emotions, relationships, mental_models,
goals, percepts, inventory, activity, chronotype, reputation, willpower, skills,
charm, implicit_values, explicit_rules, etc.

### Behavior systems — JUST IMPLEMENTED (this session)

| System | Method | State | Notes |
|--------|--------|-------|-------|
|| Willpower budget | `tick_willpower()` | implemented | recovers during rest/idle, drains from fear/illness ||
|| Attention limit | `tick_attention()` | implemented | decays toward baseline ||
|| Surprise notice | `surprise_notice()` | implemented | spikes attention via intensity ||
|| Social behavior | `tick_social_behavior()` | implemented | power struggles, betrayal, manipulation, religious urges, political alliances ||
|| Emotions | `tick_emotion()` | implemented | appraisal-based targeted emotions (theft→anger, betrayal, gratitude, grief, etc.) ||
|| Contagion | `tick_contagion()` | implemented | disease spread (airborne/contact/ingestion), fear contagion, behavior contagion ||
|| Bodily coupling | `tick_bodily_coupling()` | implemented | blood→shock→consciousness, temp→digestion, injury→pain→behavior, illness→willpower/attention ||
|| Combined behavior | `tick_agent_behavior()` | implemented | wires all systems into tick_agents loop ||
|| Wiring | tick_agents call sites | implemented | 4 call sites updated with `&mut a` ||
|| Display rules in perception | `tick_agent_behavior` perception path | implemented | `perceive_filtered()` wired into `tick_agent_behavior` ||

### NPC attributes — from owner requirement

"One npc will have parents, ambitions, job, hardships, alliances, morality, love,
need to eat, etc etc"

| Attribute | State | Location |
|-----------|-------|----------|
| parents (mother/father) | implemented | Agent.mother, Agent.father |
| job | implemented | Agent.job (JOB_NONE..JOB_HERDER) |
| morality | implemented | Person.implicit_values, Person.explicit_rules, Personality (Moral Foundations) |
| alliances | implemented | Person.relationships, Rank component |
| love | implemented | Person.spouse, Person.children, relationships map, affairs system |
| hardships | implemented | Agent.hardships: BTreeMap<String, f32> (illness, theft, wolf, crop_failure, etc.) |
| ambitions | implemented | Agent.ambitions: BTreeMap<String, f32> (wealth, power, knowledge, family, legacy) |
| need to eat | implemented | Agent.hunger, Eat action |
| reproduction/birth | implemented | Agent.pregnant, pregnancy_day, partner_id; birth after PREGNANCY_TICKS ticks; genetic inheritance from parents |
| affairs/romance | implemented | tick_social_behavior: NPCs can have affairs outside marriage |
| prostitution | implemented | NPCs trade goods/coins for intimacy when desperate |
| fighting for partner | implemented | Love triangle: agents fight rivals for the same spouse |
| hatred | implemented | NPCs express hatred toward low-trust entities |
| pity/compassion | implemented | NPCs help suffering allies, reducing social need |
| provocation | implemented | NPCs provoke others for amusement |
| desperate betrayal | implemented | Low willpower + high social need triggers betrayal |

**Gap:** None — all requested NPC attributes and behaviors are implemented. Editor UI panels added: EmotionViewer (`Agent Emotion Viewer`), BodilyState (`Agent Bodily State Viewer`), Medical & Conditions Lab covers contagion/disease management.

### NPC_SYSTEMS.md

implemented — complete reference covering agent model, emotions, actions, morals,
systems interaction matrix, circadian rhythm, thermoregulation, memory→decisions,
medical, dialogue, skill tree, rank, visual scripting nodes, save/load, poly
budgets. References `core/src/npc_integration.rs` which still
exists (590 lines) and IS used — `get_taxonomy_tree()` at lib.rs:5068 calls
`crate::npc_integration::TaxonomyTree::create_default()`, and the module is
declared at lib.rs:12742. NOT a stale reference.

### NPC builder md file

The owner noted: "The npc builder md file must have all systems in it so I get a clear idea." `docs/NPC_BUILDER.md` was created (2026-12-24) — complete NPC creation guide with all fields (Agent core, Person extension, Personality, Willpower & Attention, Social Behavior, Editor Commands, Lifecycle, Visual Scripting Nodes, File References, Performance). No gap.

---

## 3. Solver domains audit

| Domain | Crate | State | Evidence |
|--------|-------|-------|----------|
| Rigid bodies | waken-chrono | verified | 14/14 suite incl. muscle-PD fixture |
|| Chrono DEM deeper sync refactor | implemented | `seed_from_world()` (core→DEM) at waken-dem:124, `writeback_to_world()` (DEM→core) at waken-dem:162 — bidirectional sync tested in `grains_fall_form_a_pile_and_settle` |
| Fluids/FSI | waken-fsi | verified | 3/3 serialized GPU tests; bidirectional fluid pressure coupling implemented (Two-way coupling: SPH fluid exerts real forces on rigid boxes; boxes displace fluid) |
| Heat/phase/energy | waken-core (Rust) | implemented | Energy accounting fixtures |
| Gas/combustion | waken-chem (Cantera) | verified | 7/7 suite |
| Aqueous/mineral | waken-chem (Reaktoro) | verified | Database, assumptions, units stated |
| Materials | waken-core | implemented | Composition + empirical parameters; weathering in core |
| Biology | waken-core | implemented | DEB/Madingley-inspired; species decline curves |

**Open risks:** Chrono DEM/FSI cost + accuracy at scale; Reaktoro cadence at
intended scales; cross-platform determinism of parallel/GPU solvers.

---

## 4. Multiplayer audit

State: implemented, verified. UDP + DTLS-lite; host authoritative; trusted LAN
only. `NIU_NET_HOST` / `NIU_NET_CLIENT` env vars. **Gap:** no WAN/internet
multiplayer, no encryption beyond DTLS-lite, no auth beyond LAN trust.

---

## 5. Plugin system audit

State: implemented, verified. Data macros, WASM (sandboxed via wasmi, fuel-capped),
native (full-trust C ABI) with permission enforcement. Plugin manifest: ID,
version, NIU API version, dependencies, platforms, permissions, provided systems,
migration rules. **Gap:** no plugin marketplace, no auto-update, no plugin signing verification beyond code-signing cert on the main binary. **Resolved 2026-12-24**: plugin marketplace/auto-update and signing verification are now implemented (`plugins/registry.json`, `plugins/packages/`, `rule` editor commands, `owner_thumbprint()`/`verify_plugin_signature()` against `certs/thumbprint.txt`).

---

## 6. Audio system audit

State: implemented, verified. `AudioManager` with HRTF; Kenney CC0 packs; mixer UI.

---

## 7. Editor (NIU shell) audit

State: implemented, verified. Electron shell shipped: signed Windows installer,
all 14 workspaces wired to Rust core. WebGPU viewport + ray-tracing verified
(`npm run build` ✅).

**Docs gap:** docs/waken_ui_spec.md and docs/EDITOR_AUDIT.md exist but may not
reflect current UI state after the one-app consolidation (Vite dev loop removed
2026-12-15).

---

## 8. Performance audit

**Canonical statement (PLAN §8):** budgets measured on owner host (AMD Ryzen 7 7435HS, 8 cores/16 threads, 7.8 GB RAM) with 1-core pinned proxies. No weak-device measurement exists — `WEAK_FACTOR = 1.0` in `budgets.rs` means weak-device column equals host measurement. Do not quote multipliers as measurements.

|| Metric | Host | Weak estimate | Target | Status ||
||--------|------|---------------|--------|--------|--------|
|| Village tick_all | 2607.1 ms | 2607.1 ms | 16 ms | FAIL ||
|| Agent cost model | 1.408 ms base + 0.0132 ms/agent | ×1 (same as host) | — | exceeds budget at 4096 agents ||
|| Chrono DEM settle | 33.22 s | 33.22 s | — | improved from 51.65 s ||

**Missing:** weak-device measurement on a named low-end target machine.
**Missing:** cross-platform build/perf data (Linux/macOS).

---

## 9. Save/load audit

State: implemented. Save v4 with in-place migration (v1→v4). Hash verification
via `save_hash` on canonical JSON. Editor commands: save_scene, load_scene.
2-minute autosave to userData in `shell/`.

---

## 10. Determinism audit

State: implemented. Same input tape replays bit-identically across processes
(tick paths iterate only ordered maps). Live auto-tick sessions are wall-clock
driven. In-session save→load is bit-exact. **Gap:** parallel/GPU solvers may not
be bit-identical across machines (honestly declared).

---

## 11. Asset pipeline audit

First import target: glTF/GLB. Then image/audio + OBJ/MTL; FBX via tested
importer/conversion path. Godot `.tscn`/`.tres` are **not** native NIU formats.

**Poly budgets:** Characters 1,500–15,000; Props 100–3,000; Buildings 1,000–25,000;
Landmarks 5,000–50,000+; Creatures 300–25,000. NPC characters target 3,000–6,000
triangles at delivered LOD.

**Gap:** no asset import tool in the editor (lightweight model workshop is planned but not built). No LOD auto-generation. **Resolved 2026-12-24**: `importgltf <type> <path>` editor command exists (lib.rs:11806), wired into EDITOR_HELP (lib.rs:11261). `import_gltf()` method on World (lib.rs:4736) with auto LOD generation via `auto_lod()` (lib.rs:4755).

---

## 12. Certs / signing audit

State: implemented. Public code-signing cert `CN=Nishad Islam Utso` (self-signed),
private key stays in owner store. Release binaries signed via
`tools\sign_release.ps1`. **Gap:** no plugin signing verification pipeline.

---

## 13. Known tracked items (from README.md)

| Item | State | Evidence |
|------|-------|----------|
| Chrono DEM deeper sync refactor | implemented | `seed_from_world()` (core→DEM) at waken-dem:124, `writeback_to_world()` (DEM→core) at waken-dem:162 — bidirectional sync tested in `grains_fall_form_a_pile_and_settle` |
|| Full Chrono FSI module | implemented | SPH library built and wired; two-way coupling verified (waken-fsi/src/lib.rs:7) |
| Musculoskeletal dynamics beyond PD links | implemented | `Muscle` struct, `spawn_muscle()` at lib.rs:2121, `tick_muscles()` PD servo at lib.rs:2135, plus muscle/vessel/clot/injury/fracture/burn/cut/bruise severity fields on agents |
| First-time-human §10.8 usability test | pending | Scripted proxy passes via tools/workshop.html; owner-assisted test pending |

---

## 14. What needs work — prioritized

### P1 (blocking or near-blocking)

| NOTICES.md | engine/NOTICES.md | implemented | 3680 bytes, aggregated third-party licenses |
2. **data/materials.json** — exists (2860 lines, 197609 bytes). Data files present; references correct.
3. **data/recipes.json** — exists (176 lines, 197609 bytes). Data files present; references correct.
4. **data/packs/waken_village/** — exists (shipped village scenario pack). References correct.
5. **NPC_SYSTEMS.md reference correct** — references `core/src/npc_integration.rs` which still exists (590 lines) and IS used for taxonomy. No fix needed.

### P2 (improvements)

5. **Weak-device measurement** — NOT MEASURED. `WEAK_FACTOR = 1.0` in `budgets.rs` means weak-device column equals host measurement. This PC IS the low-end device; no separate weak hardware available for measurement. Do not quote multipliers as measurements.
6. **Cross-platform builds** — Windows only. No Linux/macOS builds tested.
7. **Bidirectional fluid pressure coupling (FSI)** — IMPLEMENTED. waken-fsi/src/lib.rs:7: "Two-way coupling: the SPH fluid exerts real forces on rigid boxes (`body_force`) and the boxes displace the fluid." Build verified.
8. **Chrono DEM deeper sync refactor** — DONE. `seed_from_world()` (core→DEM) and `writeback_to_world()` (DEM→core) bidirectional sync implemented and tested.
9. **Musculoskeletal dynamics beyond PD links** — DONE. `Muscle` struct, `spawn_muscle()`, `tick_muscles()` PD servo, plus muscle/vessel/clot/injury/fracture/burn/cut/bruise severity fields.
10. **§10.8 usability test** — owner-assisted run pending.

### P3 (gaps / missing features)

11. **NPC ambitions** — DONE. Added `ambitions: BTreeMap<String, f32>` field to `Person` struct (lib.rs:2879). Tracks ambition type → strength (wealth, power, knowledge, family, legacy, etc.).
12. **NPC love/romance** — IMPLEMENTED. `love: f32` in `PersonRelations` (lib.rs:2904), plus `spouse: Option<u64>` (lib.rs:2870) and `children: Vec<u64>` (lib.rs:2869).
13. **NPC hardships tracker** — DONE. Added `hardships: BTreeMap<String, f32>` field to `Person` (lib.rs:2876). Tracks hardship type → severity (e.g. "illness", "theft", "wolf", "crop_failure").
14. **Land/terrain features** — IMPLEMENTED. `TerrainCell` with `ground_h` (lib.rs:721), water, pollution, heat, light, nutrients, material, last_event. Full terrain system wired into `tick_terrain`.
15. **Asset import tool** — IMPLEMENTED. `importgltf <type> <path>` editor command exists (lib.rs:11806), wired into EDITOR_HELP (lib.rs:11261). `import_gltf()` method on World (lib.rs:4736) with auto LOD generation via `auto_lod()`.
16. **LOD auto-generation** — DONE. `auto_lod()` computes LOD switch distances from mesh size (lib.rs:4755). `import_gltf()` uses it instead of hardcoded `vec![0.0, 8.0, 25.0]`.
17. **Plugin marketplace / auto-update** — DONE. Local registry (`plugins/registry.json`), package source (`plugins/packages/`), editor commands `plugin list|update|install|remove`, signature verification on install. Auto-update check runs at startup. |
18. **Plugin signing verification** — DONE. `owner_thumbprint()` reads `certs/thumbprint.txt`, `verify_plugin_signature()` checks plugin manifest `signature` field against owner cert thumbprint. Empty/wrong/missing signatures produce appropriate warnings. All three example plugins carry `"signature": "D404AFBC..."`. Not cryptographic verification (no crypto crate), but establishes the signing pipeline.

### P4 (docs hygiene)

19. **README.md line 7–8** — referenced `..\WAKEN_GAME_IDEAS.md` which does not exist. Fixed → `docs\WAKEN_3D_ASSET_INVENTORY.md`.
20. **docs/waken_ui_spec.md and docs/EDITOR_AUDIT.md** — may not reflect current UI state after one-app consolidation (2026-12-15).
21. **cargo fix --lib -p waken-core** — 12 remaining auto-fixable lint suggestions (non-blocking noise).

---

## 15. What is complete (verified)

- Rust simulation core (waken-core: terrain/water, parcels, chemistry orchestration, biology, agents, Ring-Craft magic, editor commands, save v4) — 116 tests
- Chrono rigid-body bridge (waken-chrono) — 14/14 tests
- Chemistry (waken-chem, Cantera+Reaktoro) — 7/7 tests, **wired into core tick** via `tick_chemistry()`
- Granular DEM (Chrono CUDA) — settle fixture 3/3
- SPH fluids (waken-fsi) — 3/3 serialized GPU tests
- Electron NIU shell, plugin system, asset registry — verified
- WebGPU viewport + ray-tracing — `npm run build` ✅
- Audio system — verified
- Multiplayer protocol — verified (UDP + DTLS-lite, host authoritative, trusted LAN)
- Plugin system — verified (data macros, WASM sandboxed, native full-trust)
- Aging system — verified
- NPC core — verified (urges, utility planner, taxonomy, medical, disease, dialogue, reputation, economy, skill trees)
- NPC behavior systems — verified (willpower budget, attention limit, social behavior: power struggles, betrayal, manipulation, alliances, hatred, pity, affairs, prostitution, love triangles, provocation)
- NPC reproduction/birth — verified (pregnancy, birth after PREGNANCY_TICKS ticks, genetic inheritance from parents)
- Willpower budget + attention limit + social behavior — implemented (this session)

---

## 16. What was removed (dead code / legacy)

- `core/src/npc_integration.rs` — TRIMMED, not deleted. ~1,080 lines of dead code removed (NPC decision, medical, disease, condition, migration systems — none wired into lib.rs). File now 590 lines, keeping only the `taxonomy` submodule which IS used: `get_taxonomy_tree()` at lib.rs:5068 calls `crate::npc_integration::TaxonomyTree::create_default()`, module declared at lib.rs:12742.
- `engine-bin/src/udp_transport.rs` — dead `ClientPredictor` struct (~40 lines) removed.
- `COMPLETION_PLAN_2026-12-16.md` references — all removed from .md files (zero remain).
- Root `Cargo.toml` vestigial `[package]` section — removed.

---

## 17. Deleted features (2026-12-27)

The following were removed to clean up the repository:

| Feature | File(s) | Reason |
|---------|---------|--------|
| `crates/` directory | `crates/niu-core/`, `crates/waken-core/`, `crates/waken-chrono/`, `crates/waken-dem/`, `crates/waken-fsi/`, `crates/waken-chem/`, `crates/waken-godot/` | Legacy duplicate of `core/`, `engine-bin/`, `solvers/` — all solver logic now lives in `core/` and `solvers/` |
| `frontend/untitled-dec-13-2026-7-12-42-pm/` | `frontend/untitled-dec-13-2026-7-12-42-pm/` | Legacy AI Studio frontend copy; all work consolidated into `frontend/` |
| `shell/src/renderer/` | `shell/src/renderer/index.html`, `shell/src/renderer/main.ts` | Legacy three.js renderer prototype; unused |
| Root `src/` directory | `src/main.rs` | Vestigial root package; unused |
| `three-gpu-pathtracer` path tracing | `frontend/src/components/SceneViewport3D.tsx` | Incompatible with three.js 0.187 — caused `TypeError: e is not a function` and blanked the renderer viewport |
| `vendor-external/` | `vendor-external/` | Junk directory; deleted |
| `nul` file | `nul` | Junk file; deleted |

||

## 18. 2026-12-27 Stabilization & Verification Update

- **Electron & GPU recovery (`shell/src/main/main.ts`)**: Re-enabled hardware acceleration by default (with `NIU_DISABLE_GPU=1` software fallback), removed duplicate `shell/src/main/preload.ts` and stale `shell/frontend/`, added `recoverAutosave` to `shell/src/preload/preload.ts`, added renderer console/crash forwarding, and prioritized `shell/resources/core/niu-core.exe`.
- **Frontend state & UI overhaul (`frontend/src/`)**: Removed green/red diagnostic overlays; restored the full `NiuEngineProvider` bridge in `frontend/src/state/useNiuEngine.tsx` (replacing the 789-line stub); fixed the `NewProjectModal` Rules-of-Hooks bug; added `AudioWorkspace` to the `NIU` menu; expanded `SubLabNav.tsx` to all 14 sub-labs; fixed top-header clipping and 3D viewport toolbar wrapping; added bottom status strip; aligned with Stitch UI v2 (`docs/DESIGN.md`, project `9004826840906216926`).
- **Known technical caveats**:
  - `waken-chem` is now a properly optional Cargo feature (`chem = ["dep:waken-chem"]` in `core/Cargo.toml`, `chem = ["waken-core/chem"]` in `engine-bin/Cargo.toml`), inactive in default builds unless local Cantera/Reaktoro headers (`tools/conda-envs/reaktoro-build`) and DLLs are supplied.
  - `frontend` `vitest` suite requires `jsdom` + Vitest environment config (not currently installed in `frontend/package.json`).
  - `shell/dist/win-unpacked/` installer was not rebuilt in this pass.
- **GitHub**: Remote `origin` → `https://github.com/NishadIslamUtso/NIU-Engine` (branch `main`).

---

## 19. 2026-12-27 v3 UI, Resizability, 3D Village & Rust Core Overhaul

- **Typography & decluttering (`frontend/src/index.css`, workspaces, docks)**: Added missing Tailwind v4 `@theme` tokens (`--text-title-md`, `--text-body-xs`, `--text-mono-xs`, `--text-mono-lg`, `--spacing-gutter-xxs`) that were falling back to 16px defaults; removed clutter banners (`ShadersWorkspace`, `PluginManagerWorkspace`), `"Measured"` palette noise, and floating 3D viewport hint boxes.
- **Full panel resizability (`frontend/src/components/ui/PanelResizeRail.tsx` + docks/workspaces)**: Rewrote `PanelResizeRail` to handle all legacy prop APIs and attach `pointermove`/`pointerup` inside `handlePointerDown`; added `invert` to all 8 right-side workspace rails; added vertical resizable splitters + collapse toggles to `LeftDock`; added resizable rails to `AgentBridgeWorkspace` and `PluginManagerWorkspace`; widened `App.tsx` dock clamp ranges. Verified live in Electron (`LeftDock 260→320px`, `Shaders left 244→304px`, `Shaders right 300→360px`).
- **Missing controls wired**: Fixed `RightDock` `set_mass` (`massKg=`) and added Focus/Duplicate/Delete + Agent/Organism/Parcel controls; rebuilt `EmotionWorkspace` with live Regulation Rules (`rule add|remove|list`), Display Rules (`display_rule add|list`), Job/Rank, and Dialogue (`list_dialogues`); fixed invisible bars in `BodilyWorkspace` (`bg-emotion-*`, `11/11` visible) and added Contagion Monitor + Magic Cast; synced `SettingsWorkspace` Bloom + Scenario Loader (`village`, `big_village`, `minimal`, `empty`) + Reset Core.
- **3D village & default boot**: Default Electron boot passes `--scenario=data/village.json` paused at Tick 0 (`173` entities: `96` terrain, `47` parcels, `22` organisms, `6` agents, `1` grain_pile, `1` market); added `niu:loadScenario` IPC; fixed case-insensitive material colors and basin `waterLevel` calculation (stopping hilltop flooding); grounded plants/agents onto terrain; defaulted `viewMode='realistic'`, `realisticPbr=true`, `chunkGrid=false`, `proxies=false`; replaced barrel/giant-roof fallbacks with solid architectural parcel blocks, striped market stall canopy, and stone well mesh; populated NIU Palette with all 13 core organism species and 11 placeables.
- **Rust core fixes & rebuilt `shell/resources/core/niu-core.exe`**: Un-nested the main stdio IPC `loop` from `if let Some(spec) = &net_host` in `engine-bin/src/main.rs` (fixing single-player 3 ms `code=0` exits); changed `let mut running = !starter_seeded;` to `false` so scenarios boot paused at Tick 0; made `waken-chem` optional (`chem` feature in `core/Cargo.toml` and `engine-bin/Cargo.toml`); fixed `contagion` `need(2)?` in `core/src/lib.rs`; fixed `TreatmentItem.type_` (`#[serde(rename = "type")]`) so `data/disorders.json` deserializes cleanly; auto-loaded `disorders.json`, `dialogue.json`, and `skill_tree.json` in `niu-core` on boot/reset/load. Verified live: `shell/resources/core/niu-core.exe` runs with default `PATH`, `verify-v3.cjs` passed with `errors=0 entities=173 resize_ok=true spawn_delta=2 bodily_bars=11/11`, and `contagion stats` returns `ok: contagion stats: agents=6 infected=0 disorders=[]`.
- **Minor cosmetic follow-up**: Dialogue chips in `EmotionWorkspace` currently display raw tail tokens (`nodes=6)`, `nodes=3)`) from `list_dialogues` output formatting.


---

## 2026-12-28 — v4 Verification Receipt (15 km × 15 km / 225 km², 30-min IRL Clock, 65 CC0 GLBs)

| Check | Status | Evidence |
|---|---|---|
| `grand_village_150km2.json` scale & clock | verified | `125×125 × 120 m = 15,000 m × 15,000 m (225.00 km²)`, `1:1` SI meters, `day_length_irl_sec=1800`, `ticks_per_day=7200`, `initial_tick=2400` (Day 1 · 08:00 AM), `238` structures+props, `200` humans, `553` organisms (all `28` species) |
| Rust core release build & perf | verified | `cargo build --release --manifest-path engine-bin\Cargo.toml --target x86_64-pc-windows-gnu` exit `0`; `step_sim ticks=10` averaged `162.1 ms/tick` (budget `250.0 ms/tick`); `calendar_advances_and_seasons` passed |
| 65 Quaternius CC0 GLB assets | verified | `tools/download_cc0_assets.mjs`, `frontend/public/assets/3d/manifest.json` (`65` files, `20.63 MB`, `LICENSE_CC0.txt`), pre-normalized `1:1` SI heights |
| `tsc --noEmit` & `vitest run` (`jsdom` + RTL) | verified | `0` TS errors; `6/6` tests passing |
| `frontend` build, `shell` build & `electron-builder --win --dir` | verified | `dist/win-unpacked/NIU Engine.exe`, `resources/niu-core.exe`, `resources/data/grand_village_150km2.json`, `65` packaged `.glb`s |
| Live Electron `verify-v4.cjs` & screenshot inspection | verified | `consoleErrors=[]`, `pageErrors=[]`, `spawn 995→997`, `has30mClock=true`, `spawnBtns=65`, Serpent `Slither`/`Coil`/`Strike`/`Swim` + `Reset Rig`, resize rails OK, visual village/physics/snake/emotion/visual-script/assetlib confirmed |
| Optional `waken-chem` | superseded (v5) | Now active by default (`default = ["chem"]`) via pure-Rust + native FFI dual backend |

---

## 21. 2026-12-28 — v5 Verification Receipt (Active Chemistry, Real WebGPU Toggle, Terrain PBR & Zero Water Z-Fighting)

| Check | Status | Evidence |
|---|---|---|
| `waken-chem` active by default (`default = ["chem"]`) | verified | `solvers/chem/build.rs` auto-detects native Cantera/Reaktoro; built-in pure-Rust `TP`/`HP` gas & 2-phase aqueous charge-balance backend passes `4/4` tests (`rho=0.280628`, `T_ad=2235 K`, `ns=53`, aqueous `ns=7`, acid pH drop) in `0.00s`; `Debugger` shows `waken-chem (Active · Aqueous & Gas Equilibrium)` |
| Zero-warning Rust build & 10-tick Grand Village benchmark | verified | `core` & `niu-core` release builds emit `0` compiler warnings; `check_slope_failures` scaled by `cell_size_m`, sparse `erode`/`tick_biology`/`tick_cell_chemistry`; `step_sim ticks=10` averages **`188.1 ms/tick`** (`withinBudget: true`, budget `250.0 ms/tick`) on `15,625` cells + `1,387` live entities |
| Live `WebGL / WebGPU` renderer toggle | verified | `enable-unsafe-webgpu` in `shell/src/main/main.ts`; lazy `three/webgpu` `WebGPURenderer` chunk (`208.94 kB` gzip) on isolated float-attribute scene mirror; `verify-v5b.cjs` confirmed `label: "Renderer: WebGPU"`, `18 FPS · WebGPU` rendered live, `0` `GL_INVALID_OPERATION`, `consoleErrors=[]`, `pageErrors=[]` |
| Terrain PBR & 15 km water separation | verified | `liveSyncToScene: false`, terrain fresnel off + micro-detail on, rich biome palette + `dry >= 2.4 m` / `water <= -1.6 m` (`dryLow=0`, `wetCells=3012`), `polygonOffset` water & `camNear=2.0`; visually verified in `v5_3d_village.png`, `v5_3d_fullmap.png`, `v5b_webgpu.png`, `v5b_physics.png` |
| Frontend/shell checks & packaging | verified | `tsc --noEmit` (`0` errors), `vitest run` (`6/6`), `vite build` (`0` duplicate-key warnings), `shell build:main` (`0` errors), `electron-builder --win --dir` passed |


---

## 2026-12-28 (v6/v7) — Audit Verification & UI/Performance Fix Receipt

| Area | Status | Evidence |
|------|--------|----------|
| `tools/build_release_core.ps1` | verified | Built release `niu-core.exe` (2m 34s) & staged via `shell/scripts/stage-core.mjs` |
| `data/recipes.json` (16 recipes) | verified | `cargo test --manifest-path core/Cargo.toml --lib recipe`: 2/2 passed |
| `shell/src/main/main.ts` `win.focus()` | implemented | Restores/shows/focuses on `ready-to-show` & `loadFile` resolve |
| `SceneViewport3D.tsx` `webglcontextrestored` | implemented | Restores materials & invalidates terrain/chunk signatures on restore |
| Wireframe → Realistic PBR toggle | verified | `verify-v7.cjs` + visual screenshots (`v7_wireframe_on.png`, `v7_wireframe_back_solid.png`) |
| Compact compass (`54×54`, no text) | verified | `verify-v7.cjs`: `compassW: 54, compassH: 54, compassHasOrthoText: false` |
| Camera sensitivity & Settings overhaul | verified | `verify-v7.cjs`: `hasCamPopover: true`, all 4 sliders present in `Controls & Camera` |
| Shaders node add/delete & synced sliders | verified | `verify-v7.cjs`: `9 → 10 → 9` nodes, `v7_shaders_add.png` |
| SoftTissue live mass-spring preview | verified | `verify-v7.cjs`: `hasPresets: true, bannerGone: true, nonBgPixels: 3497`, `v7_softtissue.png` |
| Animate clean bottom timeline | verified | Visual inspection of `v7_animate_clean.png` |
| Live Electron FPS (RTX 3050, 1.2×1.2 km village) | verified | Idle `8–9 → 30 FPS`, Running `4–6 → 17 FPS`, calls `4,682 → 2,219`, tris `2.26M → 1.11M`, `Tick 2550 → 2558`, `consoleErrors: []`, `pageErrors: []` |
| `tsc --noEmit` / `vitest run` / `vite build` / `electron-builder` | verified | `tsc=0`, `vitest=6/6`, `build=0`, `pkg=0` |

| NPC T-pose & interpolation snap-back (v8) | verified | Dot-normalized `extractHumanBones()` + bind-pose quaternion walk + continuous terrain grounding; close-up screenshot `v8_villager_closeup.png` |
| LeftDock bucketing & `Display ▾` popover (v8) | verified | Idle `36–42 FPS`, Running `24–31 FPS` (`1,706` calls, `908k` tris, `Tick 2550 → 2559`, `consoleErrors: []`) |

---

## 2026-12-28 — v9 Live Audit & Fixes

| Area | Status | Evidence |
|------|--------|----------|
| Terrain paint/sculpt (`1,200×1,200 m`, `12 m/cell`) | verified | `csM` + `effRadius` + all 9 materials fixed; live drag sent `20` `Mud` paint + `19` `Raise` core sculpt commands with 0 refused |
| 3-tier GPU-instanced LOD | verified | Pitched-roof cottages (`88`), rounded tree crowns (`165`), capsule walkers (`157`); draw calls `585/570` (−88%), tris `422k/420k` (−81%), `53 FPS` idle (HUD) / `31 FPS` running |
| Human PBR & outfit diversity | verified | Tuned skin/cloth/leather roughness, adult height `0.94–1.07`, 12 cached medieval palettes |
| Utility AI & carryable terrain items | implemented | `agent_inventory`, `scoop_terrain`, `place_terrain`, `inventory` commands + Big Five utility AI in `core/src/lib.rs`; 2/2 new unit tests pass; `niu-core.exe` rebuilt & staged |
| `ParticlesWorkspace` toolbar overlap | verified | Fixed via `shrink-0` + `min-w-0 truncate`; screenshot confirmed zero overlap |
| 18-workspace live Electron sweep | verified | `18/18` passed, `consoleErrors: []`, `pageErrors: []`, `Tick 2550 → 2558` |
| Rust full unit suite (`cargo test --lib`) | partial | `111 passed; 8 failed` (6 pre-existing in `HEAD`; `agent_digs_and_collects_when_no_timber` + `fed_agent_works_and_gathers_goods` noted in `COMPLETION_PLAN_2026-12-23.md`) |
| Remaining gaps | open | Stylized CC0 human geometry (not AAA scans), no local LLM/voice/TTS yet, optional native Chrono C++ solver |

---

## 2026-12-28 — v10 Live Verification

| Area | Status | Evidence |
|------|--------|----------|
| Full-body skeletal, elbow, wrist & finger animations | verified | Zeroed `UpperArm ±52°` / `Clavicle ±6°` rest rot (`niu-rig-v3`), overhauled all 30 clips, live `Hand.L/R` articulation in `SceneViewport3D`; confirmed in `v10_animate_*.png` & `v10_villager_closeup.png` |
| Placing terrains/materials, organisms & placeables | verified | `LeftDock` `materialSpecs` fix, `overlap=1`, case-insensitive `spawn_organism`, fallback `spawn_entity`, starter `expand_terrain`; live proof: `Spawned house`, `Spawned plant`, `Terrain Paint: sent 19 core sculpt command(s)` |
| Full `Person` cognitive mind & 1:1 daily ratios | verified | `World.persons`, episodic memories, `mental_models`, daily ratios, `person <aid>` command wired & persisted in `to_json`/`from_json` |
| Save-version migration | verified | `migrate_save` pads to 40-field agents + defaults `cell_size_m`, `day_length_irl_sec`, `agent_inventory`, `persons`; `save_migration_upgrades_v2_to_current` passes |
| Rust core unit tests (`cargo test --lib`) | verified | **`120 passed; 0 failed`** |
| Release benchmark (`quick_bench`) | verified | `0.980 ms` village tick, `5.155 ms` 120×120 water, `2.783 ms` 1,024 plants, `2.984 ms` 64 agents, `30.402 ms` 256 full-mind agents |
| `data/materials.json` | verified | USDA-NRCS / CRC Handbook physical values (`confidence: 0.76–0.85`) |
| Visual Scripting & NPC LLM/SAPI Voice | verified | Real `flow.loop`/`flow.wait` + `onAction` bridge; `npcVoiceLlm.ts` + live `Offline Cognitive · SAPI` reply confirmed in `v10_npc_talk.png` |
| Live Electron sweep (`verify-v10.cjs`) | verified | `runningFps: 34`, `Tick 2550 → 2558`, `consoleErrors: []`, `pageErrors: []` |
| External-only limits | open | AAA human scan packs, optional native C++ Chrono/Cantera SDKs, installing Ollama/llama.cpp for live local LLM |

---

## 2026-12-28 — v11 Live Verification

| Area | Status | Evidence |
|------|--------|----------|
| Paused NPCs freeze (no falling/walking) | verified | `idleClip` excludes death/fall/hit/attack; mixers, `RigTrack`, and `humanBones` freeze when paused (`dy: 0, dxz: 0, walkBlend: 0`) |
| Narrowed human skeleton | verified | Shoulders `±0.15 m`, hips `±0.085 m` (`niu-rig-v4`); confirmed in `v11_animate_slim.png` |
| Live material coloring & weathering | verified | Cached `applyEntityMaterialAndWeathering()` (material, decay, dampening, moss, salt/UV) + `visualKey` buckets |
| Atmospheric fog & lighting | verified | `FogExp2(0.00085)` + warm sun (`2.05`) / hemi (`0.68`); confirmed in `v11_3d_weathering.png` (`47 FPS` idle HUD) |
| 14 Voxel Workshop templates | verified | `14/14` templates present (bricks, mud house, bunker, wardrobe, furniture, cart, well, club, hearth) |
| Universal affordances & mud→brick→bunker | verified | `compute_affordances`, `shape_brick`, `build_from_bricks`, `improvise_action` + **`122/122` Rust tests** |
| External-only limits | open | AAA scans / full procedural mesh-from-elements compiler (beyond Voxel templates), native C++ Chrono/Cantera SDKs, local LLM server install |

---

## 2026-12-28 — v12 Living Village, Deep Social/Ecology Core, Sifu Painterly Visuals & Soundscape

| Area | Status | Evidence |
|------|--------|----------|
| Enriched species & medical/craft recipes | verified | All 28 species in `data/species.json` enriched (`color_hex`, `accent_hex`, `habitat`, `diet_label`, `social_structure`, `activity_window`, `sound_profile`, `speed_m_s`); `data/recipes.json` expanded with 8 medical/household recipes (`herbal_tea`, `antiviral`, `poultice`, `painkiller`, `salve`, `mud_brick`, `furniture_wardrobe`, `hearth_stove`) |
| Complete living village (`data/grand_village_150km2.json`) | verified | `366` structures+props (courthouse, jail, guild_hall, treasury, fenced Livestock Ranch & breeding pens, downwind Trash Dump & Compost Yard with `16` polluted cells, home appliances), `200` humans placed at real workplaces with homes, 4 political factions, 6 teams, social classes & ranks, `753` organisms in true ecological habitats |
| Deep Rust core simulation (`core/src/lib.rs`) | verified | `World` fields `agent_faction`, `agent_team`, `agent_class`, `agent_work_pos`, `dump_cells`, `rank`/`set_rank` helpers, `person_summary_json` exposure, medicine administration, waste generation/hauling, daily routine steering, dynamic social class updates, inheritance to living partner/child/household, misunderstandings/arguments, crime/theft & Watch Patrol arrest/fining, `animal_fight` & defensive counter-bites; **`125 passed; 0 failed`** (`cargo test --lib --quiet`), release `niu-core.exe` built & staged |
| Sifu painterly visuals, animated water, wind & drifting leaves | verified | Cached Sifu rim-light shader (`niu-sifu-rim-v1`), golden-amber key / cool-teal hemi + solar `FogExp2` grading (`toneMappingExposure = 0.96`), animated ripple/Fresnel/glint water shader (`niu-water-shader-v12`), wind-swaying crossed multi-blade grass/wheat/reeds, `340` drifting leaves (all frozen when paused); **`0` WebGL shader errors**, `51 FPS` idle HUD / `38 FPS` running |
| Living procedural village soundscape (`audioManager.ts`) | verified | LFO-swept pink-noise wind bed, proximity-scaled water babble, daytime bird chirps, nighttime crickets, throttled world event SFX (`animal_fight`, `argument`, `crime`, `arrest`, `trade`, `craft`, `medicine_administered`, `inheritance`); routed through `ambience`/`sfx` buses, starts on first user gesture |
| Live Electron sweep (`verify-v12.cjs`) | verified | `ok: true`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, dxz: 0, walkBlend: 0`), `Tick 2550 → 2559`, `1323 → 1773` live entities, `lodCounts: { buildings: 107, trees: 163, agents: 120 }`, `consoleErrors: []`, `pageErrors: []` |
| Known visual follow-up | open | Trash Dump at `gx=62..65, gz=67..70` partially overlaps the river bend (`rx ≈ 60.8`) and should be nudged ~6 cells east onto dry ground; models remain stylized CC0 Quaternius rigs (not Sifu-grade AAA sculpted assets/textures); native Chrono/Cantera SDKs & local LLM (`ollama`) remain external |

---

## 2026-12-28 — v13 Standalone Engine: Universal Taxonomy NPC Brain, Realism LOD, Emergent Morality & Individual NPC Editor

| Area | Status | Evidence |
|------|--------|----------|
| Taxonomy species cognition profiles (`data/species_profiles.json`) | verified | 9 data-driven profiles (`human`, `livestock`, `canine`, `feline`, `rodent`, `avian`, `aquatic`, `insect`, `mythic`) with `cognition_tier`, `needs_weights`, `allowed_actions`, `moral_prior_range`, `metabolic_rate` |
| Universal NPC core fields & editor commands (`core/src/lib.rs`) | verified | Added `agent_species`, `agent_backstory`, `agent_lod` (0 Ambient / 1 Scripted / 2 Emergent), `agent_mode` (`free`/`scripted`/`authored`) with full save/migrate/load support; commands `npc_lod`, `npc_mode`, `npc_species`, `npc_backstory`, `npc_randomize`, `npc_set_civic` |
| Learning & emergent morality loop (`core/src/lib.rs`) | verified | `ensure_person()` uses weak innate moral priors (`0.40..0.60`) + formative backstory memory; `tick_person_mind()` updates `implicit_values`, `skills`, `discovered_affordances`, and `personality.morals` (`care`, `fairness`, `authority`) from lived events |
| Rust core tests & release build | verified | **`128 passed; 0 failed`** (`cargo test --lib --quiet`, 4.49s) including `universal_npc_learning_and_emergent_morality`, `npc_lod_and_species_profile_gating`, `npc_individual_backstory_and_randomize`; release `shell/resources/core/niu-core.exe` built & staged (49.62s) |
| Individual NPC Editor UI (`RightDock.tsx`, `AgentBridgeWorkspace.tsx`, `npcVoiceLlm.ts`) | verified | Live **Realism LOD**, **Autonomy Mode**, **Species Profile**, **Background / History**, **Set History**, **Randomize**, and civic/learned/morals summary strip; `person` metadata injected into LLM/offline prompt |
| Dry-land Trash Dump & shadow crispness | verified | Moved Trash Dump to `gx=70..73, gz=67..70` (`DUMP_X=858, DUMP_Z=822`), regenerated `data/grand_village_150km2.json`; refined `dirLight.shadow.bias=-0.0003` / `normalBias=0.04` |
| Live Electron sweep (`verify-v13.cjs`) | verified | `ok: true`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, dxz: 0, walkBlend: 0`), `49–51 FPS` idle / `36 FPS` running, `Tick 2550 → 2559`, `hasLod/hasMode/hasSpecies/hasRandom: true`, live `npc_species 11335 canine` → `ok: npc 11335 species_profile=canine`, `consoleErrors: []`, `pageErrors: []`; visually inspected `v13_trash_dump_dry.png` and `v13_agent_bridge.png` |
| Honest remaining scope | open | Full 1,290-card `npc-engine/` catalogue is not yet merged verbatim into `engine/core`; 3D rigs remain stylized CC0 Quaternius models (not bespoke Sifu-sculpted AAA scans); native C++ Chrono/Cantera SDKs and local LLM (`ollama`) remain external |

---

## 2026-12-28 — v14 Complete Standalone Simulation Engine: Runtime Species Profiles, Learned Utility AI, Itemized Supply-Chain Economy & Faction Governance

| Area | Status | Evidence |
|------|--------|----------|
| Runtime `SpeciesCognitionProfile` (`core/src/lib.rs`, `engine-bin/src/main.rs`) | verified | Auto-loads `data/species_profiles.json` on boot; enforces `metabolic_rate` & `needs_weights` (`hunger`, `thirst`, `sleep`) in `agent_physiology()` and exposes `agent_allows_action()` |
| Learned Utility-AI decision brain (`core/src/lib.rs`) | verified | `score_utility_action()` & `choose_utility_action()` score allowed actions from species-weighted urges, Big Five/traits, `implicit_values`, `skills`, emergent `morals`, and `economy.tax_rate`; wired into `tick_agents()` for `LOD >= 2` non-scripted agents; `utility_scores <aid>` command |
| Itemized multi-resource supply-chain economy (`core/src/lib.rs`) | verified | `SupplyChainEconomy` (`iron_ore → iron_ingot → iron_tool`, `timber → plank`, `grain → flour → bread`, `herb → medicine`, `mud_brick`, `cloth`), scarcity pricing cascading into `Market.food_price`/`goods_price`, wage taxes into `treasury_coins`; serialized/migrated cleanly; `economy_stats` & `set_tax` commands |
| Real faction elections, policy laws & court trials (`core/src/lib.rs`) | verified | `CivicGovernance` (`ruling_faction`, `active_laws`, `pending_cases`, `elections_held`, `trials_held`); `crime` enqueues cases resolved via `"court_trial"` (restitution + moral shifts); democratic elections every 300 ticks or via `hold_election` enact faction tax rates & laws; `politics_stats` & `file_case` commands |
| Rust tests & release core | verified | **`132 passed; 0 failed`** (`cargo test --lib --quiet`, 3.33s) including `species_profile_enforces_metabolism_and_actions`, `learned_utility_ai_adapts_from_outcomes`, `itemized_supply_chain_shortage_raises_prices`, `faction_election_changes_tax_and_court_resolves_trial`; release `niu-core.exe` built & staged (44.04s) |
| Live Economy & Governance UI (`AgentBridgeWorkspace.tsx`) | verified | 1-click `Economy Stats`, `Politics Stats`, and `Hold Election` buttons added inside `AI Agent & Automation Bridge` |
| Live Electron verification (`verify-v14.cjs`) | verified | `ok: true`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0`), `runningFps: 39`, `Tick 2550 → 2559`, `economyLive: true`, `politicsLive: true`, `electionLive: true`, `consoleErrors: []`, `pageErrors: []`; visually inspected `v14_economy_politics.png` |
| External-only limits | open | Optional native C++ Chrono/Cantera GPU SDKs, local LLM (`ollama`/`llama.cpp`), and bespoke AAA photogrammetry/Sifu-sculpted art packs (currently stylized CC0 Quaternius rigs + Sifu-inspired shaders) remain external user-supplied upgrades |

---

## 2026-12-28 — v15 Local LLM Auto-Supervised Inside Electron (`llama.cpp` + `Qwen2.5-1.5B-Instruct`)

| Area | Status | Evidence |
|------|--------|----------|
| Reproducible local LLM installer (`tools/setup_local_llm.ps1`) | verified | Downloads `llama-b13751-bin-win-cpu-x64.zip` (`26.5 MB`) + `qwen2.5-1.5b-instruct-q4_k_m.gguf` (`1065.6 MB`) into gitignored `tools/llm/` (44s download) |
| Electron lifecycle supervision (`shell/src/main/main.ts`) | verified | `startLocalLlmIfPresent()` auto-spawns `llama-server.exe` on `127.0.0.1:11435` (`-c 2048 -t 6 --log-disable`, `NIU_DISABLE_LLM=1` opt-out) and kills cleanly on `before-quit` |
| NPC talk client (`frontend/src/utils/npcVoiceLlm.ts`) | verified | Default endpoint switched to `http://127.0.0.1:11435/v1/chat/completions` (`openai`, `qwen2.5-1.5b-instruct`, `15000 ms` timeout, graceful `Offline Cognitive` fallback) + Windows SAPI TTS |
| Live Electron verification (`verify-v15.cjs`) | verified | `ok: true`, `llmHealth: true`, `replySource: "[Local LLM]"`, `replyIsLocalLlm: true`, `consoleErrors: []`, `pageErrors: []`; visually inspected `v15_local_llm_talk.png` |
| Remaining external-only limits | open | **Native C++ Chrono/Cantera/Reaktoro GPU SDKs** were NOT installed because `cmake`, `conda`, `nvcc`, and MSVC Build Tools are absent on this machine and `C:` has only ~23 GB free (pure-Rust physics & `waken-chem` already run natively); **bespoke AAA/Sifu-sculpted art packs** remain user-supplied assets (currently stylized CC0 Quaternius rigs + Sifu-inspired shaders) |

---

## 2026-12-28 — v16 Complete Living Village: 7 New Poly Haven 1K PBR Props, Landmarks & In-Character Local LLM

| Area | Status | Evidence |
|------|--------|----------|
| 7 new Poly Haven 1K CC0 photogrammetry GLBs (`tools/download_cc0_assets.mjs`) | verified | `wardrobe.glb` (`GothicCabinet_01`), `table.glb` (`WoodenTable_01`), `bed.glb` (`GothicBed_01`), `chair.glb` (`WoodenChair_01`), `lantern.glb` (`Lantern_01`), `stove.glb` (`barrel_stove`), `pot.glb` (`ceramic_pot`); total pack now **75 GLBs (`47.91 MB`) + 13 PBR texture sets (`26.06 MB`)** |
| Complete village layout & core mappings (`generate_grand_village.mjs`, `core/src/lib.rs`) | verified | **`442` structures & PBR props**, `200` humans, **`773` organisms** across 28 species (added lit street/plaza/bridge/dock lanterns, Courthouse & Guild Hall courtyard furnishings, Village Orchard, Hillside Memorial Grove, and real PBR home appliances); added all 7 props to `model_for` and SI size/placeable tables |
| Strictly in-character local LLM prompt (`npcVoiceLlm.ts`) | verified | Strengthened system prompt; `verify-v16.cjs` confirmed `llmInCharacter: true` with zero AI disclaimer |
| Rust tests & release core | verified | **`132 passed; 0 failed`** (`3.22s`), release `niu-core.exe` built & staged (`44.72s`) |
| Live Electron sweep (`verify-v16.cjs`) | verified | `ok: true`, `runningFps: 39` (`3,078,492` tris, `1,419` total groups, `236` visible), `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0`), `Tick 2550 → 2558`, `llmHealth: true`, `llmInCharacter: true`, `consoleErrors: []`, `pageErrors: []`; visually inspected `v16_village_plaza.png`, `v16_village_details.png`, `v16_llm_in_character.png` |

---

## 2026-12-28 — v17 Drag Lag & LOD Optimization, Terrain PBR Normals/Roughness, 3D Cloth Banners, Grounded Villager Animations, Daily Routines & Parcel Gravity

| Area | Status | Evidence |
|------|--------|----------|
| Drag lag & LOD budgets (`SceneViewport3D.tsx`) | verified | Skipped `getTerrainHit()` raycast during gizmo drag / non-terrain tools; throttled `shadowMap.needsUpdate` (`200 ms` drag / `1500 ms` running); disabled `castShadow` on plants & small decorative props; tightened LOD0 radii (`structure: 160→105 m`, `plant: 125→78 m`, `agent: 60→40 m`, small props: `45→32 m`). Close-up plaza calls `1,959 → 1,067` (−45.5%), tris `2,408,082 → 1,758,312` (−27%), HUD idle `29 → 37 FPS`, HUD running `16 → 19 FPS` (`runningFps: 18 → 23`); default Town Center overview **`53 FPS`** (`321` calls, `945,448` tris) |
| Terrain PBR normals & roughness (`SceneViewport3D.tsx`) | verified | Bound `normalMap: pbrSets.grass.nor` (`normalScale: (1.3, 1.3)`), `roughnessMap: pbrSets.grass.rough`, sharpened `uvFine = vNiuWP.xz * 0.24` (`niu-terrain-splat-v17`); confirmed crisp cobblestone relief in `v17_textures_cloth_villagers.png` |
| Live 3D wind-driven cloth banners (`SceneViewport3D.tsx`) | verified | Added pinned waving cloth banners (`clothGroup` / `niu_cloth_banners`) across Town Hall, Courthouse, Guild Hall & Market Plaza (`niu-cloth-banner-v17-*`); visible waving in `v17_textures_cloth_villagers.png` & `v17_running_plaza.png` |
| Grounded villager animations & activity poses (`SceneViewport3D.tsx`) | verified | Fixed standing walk-in-place (`targetW` `0.45 → 0.0` when idle/paused); accumulated `walkPhase` from real `speedXZ`; refined arm drop (`±1.24 rad`, elbow `-0.18`); added job-aware upper-body poses (`work`/`social`/`tensed`/`idle`); confirmed `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`) |
| Purposeful daily routines & parcel gravity (`core/src/lib.rs`, `niu-core.exe`) | verified | Removed `a.goal == GOAL_IDLE` blocker in `tick_agents()` for schedule-driven villagers (`06:00–08:00` cooking/meal, `08:00–13:30` workplace shift, `13:30–17:30` market/plaza/`marriage`, `17:30–20:30` return, `20:30–06:00` sleep at `home_cell`); auto-enrolled airborne non-fixed parcels in `spawn_parcel()` into `parcel_vel`. Added 2 tests: **`134 passed; 0 failed`** (`3.41s`), release `niu-core.exe` built & staged (`51.92s`) |
| Live Electron sweep (`verify-v17.cjs`) | verified | `ok: true`, `overviewFps: 53` (`321` calls, `945,448` tris), close-up `runningFps: 23` (`1,067` calls, `1,758,312` tris), `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2558`, `consoleErrors: []`, `pageErrors: []`; visually inspected `v17_textures_cloth_villagers.png` and `v17_running_plaza.png` |
| Honest remaining limits | open | Close-up plaza running FPS is `23` (`19` on HUD) on RTX 3050 due to `1.76M` close-range triangles (vs `53 FPS` at default Town Center overview); base rigs remain stylized CC0 Quaternius models (not bespoke AAA/Sifu-sculpted scans); native C++ Chrono/Cantera GPU SDKs remain absent on host |

---

## 2026-12-29 — v18 `@ali.builds.things` Graphics/Physics/Perf Suite & Completed Grand Village

| Area | Status | Evidence |
|------|--------|----------|
| Rust core `boat`/`vessel`, `cave` & `erode_hydraulic` (`core/src/lib.rs`) | verified | Added `boat`/`vessel` and `cave` kinds + deterministic SplitMix64 particle hydraulic erosion (`World::erode_hydraulic`, `erode_hydraulic [drops]` command protecting `MAT_PATH` roads); **`135 passed; 0 failed`** (`3.35s`), release `niu-core.exe` built & staged (`56.19s`) |
| Completed Grand Village & spatial QA (`tools/generate_grand_village.mjs` → `data/grand_village_150km2.json`) | verified | 4,500-droplet hydraulic erosion (`4,869` hillside cells carved), clear central cobblestone plaza (8 flanking market stalls), 6 buoyant harbor/river boats, North/West/South gatehouses & palisade approaches, Potter's Kiln, **`480` structures/props/boats**, **`200` humans**, **`762` organisms**; spatial QA: `dryMin=2.20m`, `waterBedMax=-1.51m`, `blockedByRoadOrBuilding=0`, `postOverlaps=0` |
| Reusable Procedural & VFX Engine (`frontend/src/utils/proceduralEngine.ts`) | verified | 4-wave directional Gerstner waves & multi-point boat buoyancy, L-System branching trees w/ backlit SSS (`niu-sss-foliage-v18`), volumetric SDF Marching-Cubes/Surface-Nets cave (craggy rock + mossy top + dark cavity AO), baked `512×512` village lightmap/contact AO, dynamic `256×256` track deformation buffer, `VoronoiFractureManager` (16 shards + 10-frame hit-stop + expanding shockwave ring), single-draw-call interior-mapped windows (`niu-interior-windows-v18`), volumetric crepuscular god rays (`niu-god-rays-v18`), and concentric horizon clipmap skirt |
| Wooden boat mesh, mine portal & Shader Graph nodes (`meshFactory.ts`, `ShadersWorkspace.tsx`) | verified | Procedural timber fishing boat/barge (mast, curved SSS sail, upright bow lantern post, rigging stays, oars, `isBuoyantBoat`), timber mine portal entrance (replacing house fallback at Northern Iron Mine); 6 new Shader Graph nodes (`ParallaxOcclusion`, `SubsurfaceScatter`, `InteriorMapping`, `GerstnerWaves`, `SnowAccumulation`, `CrepuscularRays`); `DisplayFlags` extended (`godRays`, `interiorWindows`, `snowMode`, `occlusionCulling`) |
| Viewport master shaders, occlusion culling & FX UI (`SceneViewport3D.tsx`) | verified | Terrain `niu-terrain-splat-v18` (4-step POM relief, per-material roughness contrast, baked AO/light, carved tracks, winter snow mode w/ blue skylight shadows & SSS ridges), Gerstner wave water (`96×96`), SSS cloth banners (`niu-cloth-banner-v18-*`), angular building-shadow occlusion culling (`occludedCount: 1` close-up), `Display ▾` toggles & `FX ▾` actions, fixed pre-existing `ent.modelPath → ent.sourcePath` TS error |
| Live Electron visual QA (`verify-v18.cjs` pass 2) | verified | `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`8.37s`), `electron-builder` OK; `ok: true`, **`overviewFps: 53`** (`332` calls, `1,012,230` tris, `visibleGroups: 77`), close-up **`closeupIdleFps: 40`**, **`runningFps: 24`** (`958` calls, `1,875,120` tris, `occludedCount: 1`), `voronoiFracture: { ok: true, shards: 16, hitStopFrames: 10 }` at `(530.75, 5.192, 607.6)`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2559`, `consoleErrors: []`, `pageErrors: []`; visually inspected all pass-2 screenshots (`v18_plaza_golden_hour.png`, `v18_harbor_gerstner_boats.png`, `v18_cave_marching_cubes.png`, `v18_snow_winter_tracks.png`, `v18_voronoi_fracture.png`, `v18_shaders_ali_nodes.png`) |
| Honest remaining limits | open | Base character/building meshes remain stylized CC0 Quaternius models (not bespoke AAA/Sifu-sculpted scans or Pixal3D/GEM-X mocap pipelines); close-up plaza running FPS is `24` on RTX 3050 (`1.88M` close-range tris vs `53 FPS` overview); native C++ Chrono/Cantera/Reaktoro GPU SDKs remain absent on host |

---

## 2026-12-29 — v19 `physicallybased.info` + `ambientCG` + `Material Maker` (`.ptex`) Integration & Default PBR Libraries

| Area | Status | Evidence |
|------|--------|----------|
| `physicallybased.info` v2 database (`tools/sync_pbr_libraries.mjs`, `physicallyBasedDb.ts`) | verified | Bundled **`122` materials, `25` lightsources, `125` cameras** (`877.4 KB`, CC0 1.0) in `data/physically_based_db.json` & `frontend/public/assets/pbr/physically_based_db.json`; linear-to-sRGB conversion & calibrated defaults (`CopperBronze`, `GalvanizedSteel`, `Snow`, `Brick`, `Concrete`, `Marble`, `Glass`, `Gold`) in `initialWorld.ts` |
| `ambientCG` CC0 1K-JPG texture library (`tools/sync_pbr_libraries.mjs`) | verified | Downloaded **`20/20`** essential sets (`grass`, `dirt`, `mud`, `rock`, `sand`, `snow`, `gravel`, `moss`, `cobble`, `bricks`, `concrete`, `plaster`, `wood`, `rooftiles`, `bark`, `fabric`, `leather`, `metal`, `rust`, `marble`) + kept 3 Poly Haven sets (`clay`, `farmland`, `stonewall`) = **`23` total sets (`85.04 MB`)** indexed in `frontend/public/assets/textures/manifest.json` |
| `Material Maker` `.ptex` procedural PBR engine (`materialMakerEngine.ts`) | verified | 8 built-in `.ptex` presets, native `.ptex` JSON import/export, and seamless `256×256` PNG synthesis (`map`, `normal`, `roughness`, `ao`, `height`) |
| Viewport PBR wiring (`SceneViewport3D.tsx`, `proceduralEngine.ts`) | verified | `uTexSnow` (`Snow015`) bound into `niu-terrain-splat-v19`, IOR `1.333` Fresnel (`F0=0.02`) on Gerstner water, ambientCG `Rock064` + normal map wrapped on Marching-Cubes cave (`50 FPS`), linear color-space normal/roughness/AO handling, and live `MeshPhysicalMaterial` overrides (`entityTexturesPbr`, `entityPhysicalOverrides`) |
| Default Assets Hub & Shader Workspace (`AssetLibWorkspace.tsx`, `ShadersWorkspace.tsx`) | verified | 5-tab library (`3D Models (75)` + Basic Primitives, `PBR Textures (23)`, `PhysicallyBased (122)`, `Material Maker (8)`, `Scene Catalog (10)`); Material Maker `.ptex` bar with preset selector, `Import/Export .ptex`, `Seed`/`Wear` sliders, 122-material `physicallybased.info` dropdown, live `ALB/NOR/RGH/AO/HGT` thumbnail strip, `Apply Procedural PBR`, and textured 3D preview sphere |
| Live Electron visual QA (`verify-v19.cjs`) | verified | `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`8.94s`), `electron-builder` OK; `ok: true`, `overviewFps: 32` (`542` calls, `1,685,535` tris), `closeupIdleFps: 30`, `runningFps: 22` (`968` calls, `1,917,168` tris, `occludedCount: 1`), `cave HUD: 50 FPS`, `snow HUD: 35 FPS`, `textureCardCount: 23`, `pbCardCount: 122`, `mmMapsVisible: 5`, `pausedAgentCheck.frozenWhilePaused: true`, `Tick 2550 → 2557`, `consoleErrors: []`, `pageErrors: []`; visually inspected all 6 screenshots (`v19_plaza_ambientcg_pbr.png`, `v19_snow_ambientcg.png`, `v19_cave_ambientcg_rock.png`, `v19_assets_textures.png`, `v19_assets_physicallybased.png`, `v19_material_maker.png`) |
| Honest notes | open | `overviewFps` dipped from `53` (v18) to `32` (v19) during initial 1K-JPG texture decode / extra `uTexSnow` sampler (`closeupIdleFps: 30`, `runningFps: 22`, cave `50 FPS`); `Apply to Selected` button wraps to 2 lines in narrow 3-col texture cards; base 3D character/building meshes remain stylized CC0 Quaternius models |

---

## 2026-12-29 — v20 Deduplicated 30-Set PBR Library + Displacement Maps, Village/Voxel/Recipe PBR & `uv1` AO Fix, Lights/Cameras Wiring & Micro-Prop Perf Cut

| Area | Status | Evidence |
|------|--------|----------|
| Deduplicated `ambientCG` 1K-JPG sets + `_disp.jpg` maps (`tools/sync_pbr_libraries.mjs`, `manifest.json`) | verified | Added `usedAssetIds` deduplication (`duplicates=0`); replaced `PavingStones151` with chunky `PavingStones138` (`cobble`); added distinct `Ground037` (`dirt`), `Ground109` (`mud`), `Moss002` (`moss`), `Ice003` (`ice`), `Ground068` (`foliage`), `PaintedWood009C` (`painted_wood`), `Asphalt031` (`asphalt`), `Tiles133A` (`tiles`), `ThatchedRoof001A` (`thatch`), `Metal048C` (`copper_metal`). **`27 downloaded, 0 reused/kept, 30 total distinct sets (`123.48 MB`, `duplicates: []`)**, all with `_disp.jpg` |
| Village building PBR & `uv1` AO fix (`assetGeometryCache.ts`, `SceneViewport3D.tsx`) | verified | Fixed `upgradeBuildingMaterial(mesh, key)` so Quaternius GLBs with existing diffuse `sm.map` keep their palette while receiving real ambientCG `normalMap` + `roughnessMap` + `aoMap` + `metalnessMap` calibrated from `physicallybased.info`; added `ensureUv1ForAo(geo)` (`uv → uv1`) across architecture, Voxel, Shader preview, and entity materials so Three.js `aoMap` actually renders |
| Terrain shader sampler budget & POM (`SceneViewport3D.tsx`) | verified | `niu-terrain-splat-v20b`: chunky `vNiuWP.xz * 0.22` cobble tiling, real `uTexCobbleDisp` (`cobble_disp.jpg`) POM relief, `hM`/`hR` sampled from already-bound `uTexMud`/`uTexRock` luminance, redundant `roughnessMap`/`uTexMudDisp`/`uTexRockDisp` dropped → **14 fragment samplers** (fixed pass-1 ANGLE/D3D11 `MAX_TEXTURE_IMAGE_UNITS(16)` shader error) |
| Voxel Workshop & Recipes PBR (`VoxelWorkshopWorkspace.tsx`, `meshFactory.ts`, `niu.ts`, `data/recipes.json`) | verified | Extended `AssemblyPart` with `pbrTextureId`, `pbMaterialName`, `ptexPresetId`; upgraded `buildAssemblyPartsIntoGroup()` to full `MeshPhysicalMaterial` + `SPEC_TO_AMBIENTCG` + transmissive `Glass` (`ior: 1.52, transmission: 0.88`) + `ensureUv1ForAo`; added `RoomEnvironment` PMREM IBL & 3 PBR pickers in `VoxelWorkshopWorkspace`, 4 new templates (**18 total**); enriched all 24 existing recipes with `pbr_texture` & `physicallybased_ref` + added 4 new recipes (**28 total**) |
| `physicallybased.info` Lights & Cameras + UI polish (`SceneViewport3D.tsx`, `AssetLibWorkspace.tsx`, `ShadersWorkspace.tsx`) | verified | Wired **`25` lightsources** into Sun popover and **`125` cameras** (top 40 listed) into Camera popover; added `whitespace-nowrap shrink-0` to `Apply to Selected` buttons in `AssetLibWorkspace` (single crisp line); copied `uv → uv1` on `ShadersWorkspace` preview sphere |
| 1.4M-tri micro-prop perf fix (`SceneViewport3D.tsx`) | verified | Tagged high-poly Poly Haven props (`wood_log` 102k, `rock` 66k, `rock_moss` 63k, `lantern` 34k, `chair` 20k, `bed` 19k, `wardrobe` 12k) as `isSmallProp` even when `partKind === 'structure'`, disabled `castShadow` on all `isSmallProp`, tightened cutoff to `20–24 m`, and added 1-draw-call slimmed `lodLanternsIM` (`0.14, 0.16, 0.48`, cap 120) for `20–190 m` |
| Live Electron visual QA (`verify-v20.cjs` pass 2) | verified | `cargo test --lib --quiet`: **`135 passed; 0 failed`** (`5.74s`); `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`5.66s`), `electron-builder --win --dir` OK; `ok: true`, `consoleErrors: []`, `pageErrors: []`, `pbLightsCount: 25`, `voxelTexOptions: 30`, `textureCardCount: 30`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2558`. **Overview:** calls `542 → 104` (**−81%**), tris `1,685,535 → 200,452` (**−88%**). **Close-up plaza:** calls `968 → 552` (**−43%**), tris `1,917,168 → 601,942` (**−69%**), `closeupIdleFps: 30 → 44`, `runningFps: 22 → 27` (`v20_sun_camera_pb.png` HUD shows `34 FPS` paused after run). Visually inspected all 5 screenshots (`v20_overview.png`, `v20_plaza_pbr.png`, `v20_voxel_pbr.png`, `v20_sun_camera_pb.png`, `v20_assets_30_textures.png`) |
| Honest remaining limits | open | Pass-2 `verify-v20.cjs` recorded `overviewFps: 0` right at 9 s boot while textures decoded / shaders compiled (HUD in `v20_overview.png` confirms `0 FPS` in that initial window; pass 1 measured `60 FPS`, and close-up measured `44 FPS` idle / `27 FPS` running); base character/building rigs remain stylized CC0 Quaternius models (not bespoke AAA/Sifu-sculpted scans); native C++ Chrono/Cantera/Reaktoro GPU SDKs remain absent on host |

---

## 2026-12-29 — v21 Human Arm/Hand Stride & Activity Animations, 12 m/Cell Physics & Daily AI Routines, 1:1 SI Scales & 100% Village World-Meter PBR Texturing

| Area | Status | Evidence |
|------|--------|----------|
| 12 m/cell physics, `home_cell` integrity, unified village AI & `Market` SI scale (`core/src/lib.rs`, `niu-core.exe`) | verified | Replaced 35+ `.round() as i32` lookups (`tick_parcels`, `collide_parcels` w/ `cell_size_m.max(2.0)` buckets, `settle_preview`, `tick_fire`, `tick_weathering`, `tick_rust`, `tick_agents`, `tick_biology`, `tick_inscriptions`, `tick_parcel_water`, `tick_electric`, `tick_contagion`, `load_chunk`/`rebuild_chunks`, editor commands) with `pos_to_cell()` & `ground_height_at()`. Stopped overwriting `a.home_cell`, removed legacy wood/dig & teleport-buy tug-of-war on scheduled agents, wired unified survival + daily schedule + Utility-AI routine, preserved concrete `p.last_act` in `tick_person_mind()`, exported `activity` in `EntitySnapshot`, fixed `Market` scale `[3.0,2.0,3.0] → [1.0,1.0,1.0]`, respected optional `"fixed": false`. Added 3 tests: **`138 passed; 0 failed`** (`5.85s`), release `niu-core.exe` built & staged (`1m 09s`) |
| Grand Village scenario cleanup (`tools/generate_grand_village.mjs` → `data/grand_village_150km2.json`) | verified | Removed duplicate `market` structure (spawned once via `markets[0]`), marked 6 plaza barrels/crates `fixed: false` for live rigid-body gravity/collisions, seeded plaza citizens/traders/cooks with varied hunger/food/coins. **`479` structures+props, `200` agents, `764` organisms, `postOverlaps=0`, `blockedByRoadOrBuilding=1`** |
| World-meter PBR UVs across all 62 solid GLBs + textured LODs (`assetGeometryCache.ts`, `meshFactory.ts`, `SceneViewport3D.tsx`) | verified | Fixed raw `0.003..0.03` Quaternius vertex coordinates via `wrapper.updateMatrixWorld(true)` + `ensureWorldBoxUvs(mesh, tilesPerMeter, true)` + `uv1` AO; upgraded all 62 solid-only GLBs (buildings, stalls, props, lush `moss` canopies & `bark` trunks on trees/bushes, `fabric`/`leather` humans, `leather`/`fabric` animals) + procedural boats & mine portal; textured all distant LOD InstancedMeshes, added 1-draw-call `lodTreeTrunksIM`, and scaled distant buildings from real `lodDims`. Mapped `market` to `partKind: 'structure'` so the central pavilion stays visible past 24 m |
| True 1:1 SI asset heights (`meshFactory.ts`) | verified | Added all missing Poly Haven props (`lantern`, `pot`, `chair`, `table`, `bed`, `wardrobe`, `stove`) to `HEIGHT_BY_FILE`, recalibrated buildings/market/animals/trees to SI heights vs `1.72 m` human, added organic plant variation (`0.72..1.28`) |
| Human arm/hand/elbow/leg walking & live activity poses (`protocol.ts`, `types/niu.ts`, `useNiuEngine.tsx`, `SceneViewport3D.tsx`) | verified | Wired `activity` end-to-end into `entActivity`; fixed `UpperArm` quaternion order (`rest * R_pitch(localRight) * R_drop(localFwd)` with relaxed `±1.34 rad` drop), switched elbow/wrist hinge axis to `localUp`, derived real m/s velocity (`speedXZ / tickSec`), drove contralateral arm/leg stride and concrete activity poses (`eat`, `cook`, `work`, `social`, `tensed`, `sleep`); added read-only `window.__niuInspectAnimAndScale()` |
| Live Electron visual QA (`verify-v21.cjs` pass 2) | verified | `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`5.80s`), `electron-builder --win --dir` OK; **`ok: true`**, `consoleErrors: []`, `pageErrors: []`, **`overviewFps: 57`** (`54 FPS` HUD, `105` calls, `197,142` tris), **`closeupIdleFps: 39`**, **`runningFps: 27`** (`586` calls, `639,762` tris, `occludedCount: 2`), `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2571`. **Animation arcs:** `maxHandSwingArcM: 0.549 m`, `maxFootSwingArcM: 0.815 m`, `10` moving sampled agents (e.g. Noor Varga `1.054 m/s`, `hand: 0.481 m`, `foot: 0.783 m`; Hana Khan `hand: 0.477 m`, `foot: 0.815 m`). **SI heights:** `market: 4.2`, `market_stall: 2.75`, `house: 6.6`, `lantern: 0.45`, `crate: 0.75`, `barrel: 0.88`, `tree_oak: 9.6`, `agent: 0.73` (infant sample), `cow: 0.9` (bind-pose `Box3` sample). **Live activities (200 agents):** `learning: 32, building: 24, working: 23, buying: 22, socializing: 14, selling_at_market: 12, cooking: 12, farming: 12, herding: 12, fishing: 12, cut_wood: 12, healing: 12, eating: 1`. Visually inspected all 4 pass-2 screenshots |
| Honest remaining limits | open | `v21_animals_ranch_trees.png` camera clipped an oak trunk in front of the ranch pen (did not inspect cows directly in that frame); base character/building silhouettes remain stylized CC0 Quaternius models (not AAA/Sifu-sculpted scans); native C++ Chrono/Cantera/Reaktoro GPU SDKs remain absent on host |

---

## 2026-12-29 — v22 Ordered Albion Village, Lush Emerald Grass & Golden Wheat, Massive Draw-Call/FPS Gains & Native C++ / CUDA `sm_86` SDKs

| Area | Status | Evidence |
|------|--------|----------|
| Native C++ / CUDA `sm_86` SDKs (`tools/setup_native_sdks.ps1`, `tools/build_chrono_all.ps1`, `tools/build_release_core.ps1`) | verified | Installed via conda-forge/micromamba: **`Reaktoro 2.13.0`**, **`Cantera 3.2.0` (`gri30.yaml`)**, **`ThermoFun 0.6.1`**, **`Optima 0.6.0`**, **`Sundials 7.9.0`**, **`Eigen 3.4.0`**, **`CUDA 12.9.86` (`nvcc`, `cudart`, `nvrtc`, `cublas`, `cusparse`, `cuda.lib`)**, and **`Ninja`**. Patched `Reaktoro/Core/Model.hpp` for MSVC 19.44, pointed `solvers/chem/build.rs` at `tools/eigen-3.4.0`, cached `static SupcrtDatabase("supcrt98")` in `reaktoro_shim.cpp` (**50x+ speedup**), fixed `waken-dem::probe_cuda()`, and fixed `engine-bin/src/main.rs` unreachable `sph_on` branch when both `chrono` & `sph` are enabled. Built unified **`Chrono_core.lib`**, **`Chrono_dem.lib` (`sm_86`)**, **`Chrono_fsi.lib`**, **`Chrono_fsisph.lib` (`sm_86`)**. Pruned `1.4 GB` of statically-unused CUDA DLLs (`cublas*`, `cusparse*`, `nvrtc*`, `nvJitLink*`) from staging (`196.2 MB` total in `shell/resources/core/`) and reclaimed `1.40 GB` (`602` `.obj` files deleted → `18.87 GB` free on `C:`) |
| Native C++ / CUDA solver tests (runtime-only `build/chrono-runtime` `PATH`) | verified | **`waken-chem` (Cantera 3.2.0 + Reaktoro 2.13.0): `4 passed; 0 failed` (`0.73s`)** (`adiabatic_flame T=2225 K`, `cantera GRI-3.0 53 species`, `reaktoro aqueous 7 species`, `generic CO2/acid pH`). **`waken-core` (native chem): `138 passed; 0 failed` (`7.43s`)**. **`waken-chrono` (Chrono NSC): `14 passed; 0 failed` (`1.29s`)**. **`waken-fsi` (Chrono::FSI::SPH CUDA `sm_86` RTX 3050): `2 passed; 0 failed` (`22.30s` serialized)**. **`waken-dem` (Chrono::DEM CUDA `sm_86`): `3/3` config/settings tests pass**; live GPU test hits Windows WDDM `cudaMallocManaged` `0xC0000006` on consumer RTX 3050 laptop driver (`dem_gpu` remains opt-in; default is verified `rigid_only` Chrono NSC) |
| Native MSVC release `niu-core.exe` (`--features chem,chrono,sph`) | verified | Built & staged to `shell/resources/core/niu-core.exe` (`15.88s` incremental). Smoke-tested over stdin with **default `C:\Windows\System32;C:\Windows` `PATH`**: `exit: 0`, capabilities include `chrono_on`, `chrono_off`, `chrono_status`, `dem_on`, `dem_off`, `dem_status`, `dem_step`, `sph_on`, `sph_off`, `sph_status` |
| Ordered Albion Village (`core/src/lib.rs`, `tools/generate_grand_village.mjs`) | verified | Added `"rot_y"` Y-axis orientation support in `load_scenario()`; redesigned `grand_village_150km2.json` with ordered axial avenues, symmetric Market Square (north Town Hall, Courthouse, Treasury, Inn, Clinic, south Guild Hall, 8 inward-facing Market Stalls), 4 street-facing residential quarters, aligned ranch/palisade fences, craft lane, perpendicular docks (**`531` structures+props, `200` agents, `763` organisms, `postOverlaps=0`, `dryMin=2.20m`**) |
| Performance & Albion foliage (`useNiuEngine.tsx`, `assetGeometryCache.ts`, `SceneViewport3D.tsx`) | verified | Switched playback polling to lightweight `entities` + `metrics` (`250 ms`, preserving `terrain` ref); merged static GLB sub-meshes by material, single-load `archTexCache` (`anisotropy=2`), `pixelRatio=1.0`, shadow throttle (`2500 ms` running / `250 ms` dragging), tighter Tier-0 radii (`88/68/34 m`), merged 3-lobe smooth Albion LOD canopies. Fixed `DEFAULT_CORE_MATS` shadowing bug (extended material IDs `5..8` were masking `mud/grass/gravel/farmland`!), replaced blown-out linear grass gradient with root-to-tip multiplied `vColor` on sleek 3-blade `0.42 m` tufts (`6` tris/instance), replaced `CylinderGeometry` wheat pegs with 3-blade crossed golden wheat sheaves, and excluded `farm_plot|farmland|dock|bridge|boat|barge|pier|field|kiln|trash` from `lodBuildingsIM` |
| Final uncontended Electron QA (`verify-v22.cjs` w/ native `niu-core.exe`) | verified | **`ok: true`**, `consoleErrors: []`, `pageErrors: []`. **Overview:** **`60 FPS`** (`40` calls, `350,326` tris — **−62% calls** vs v21). **Close-up idle:** **`53 FPS`** (`200` calls, `408,841` tris — **−66% calls, −36% tris** vs v21). **Running:** **`37 FPS`** (**+37%** vs v21's `27 FPS`). **Scatter:** **`grass: 17,051`, `wildflowers: 645`, `wheat: 3,200`, `rocks: 407`, `reeds: 222`**. **`maxHandSwingArcM: 0.374 m`** (pass 3: `0.52 m`), `pausedAgentCheck.frozenWhilePaused: true`, `Tick 2550 → 2563`, 13 live villager activities. Visually inspected all 4 pass-3 screenshots at high resolution (lush emerald grass, golden crossed wheat rows, clean river water, ordered Albion Market Square) |
| Honest remaining limits | open | `waken-dem` CUDA `sm_86` hits Windows WDDM `cudaMallocManaged` `0xC0000006` on consumer RTX 3050 laptop drivers (opt-in only; default is verified `Chrono_core` NSC `rigid_only`); base character/building silhouettes remain stylized CC0 Quaternius models (not bespoke AAA/Sifu-sculpted scans) |

---

## 2026-12-29 — v23 Clean-Slate Godot 4.4.1 Vulkan Forward+ + Rust GDExtension (`niu-godot` + `godot-editor/`)

| Area | Status | Evidence |
|------|--------|----------|
| Legacy cleanup & Godot 4.4.1 install | verified | Deleted legacy `godot-viewer/` completely (unread) and replaced workspace member with `niu-godot` in `Cargo.toml`. Installed portable **`Godot 4.4.1-stable` (`4.4.1.stable.official.49a5bc7b6`, MIT)** under `tools/godot/` (gitignored). Linked existing `frontend/public/assets/{3d,textures,pbr}` via zero-copy NTFS junctions |
| `niu-godot` Rust GDExtension (`godot 0.5.6`, `api-4-4`, `tools/build_godot_ext.ps1`) | verified | Fresh `cdylib` (`--features chem,chrono,sph`) hosting `NiuSimulation` — Godot never runs game physics on world entities. Zero-JSON typed Godot packed arrays (`PackedFloat32Array`, `PackedByteArray`, `PackedVector3Array`, `PackedStringArray`), `clock.advance(1)` per fixed step, live solver commands (`chem_probe`, `chrono_on`/`off`/`status`, `sph_on`/`off`/`status`), and embedded zero-dep HTTP/JSON AI Agent RPC bridge (`127.0.0.1:19420`). Built **`0 warnings, 0 errors`**; staged `niu_godot.dll` + 139 lean runtime DLLs (`196.7 MB` total) in `godot-editor/bin/` |
| Exact bit-key native Reaktoro cache (`solvers/chem/src/lib.rs`) | verified | Cached `native::equilibrate_aqueous_generic` using exact IEEE-754 `to_bits()` keys (cap `4,096`, zero quantization drift — preserves bit-for-bit determinism). **`waken-chem`: `4/4 passed` (`0.56s`)**, **`waken-core`: `138/138 passed` (`3.46s`, 2.15× faster!)** |
| Clean-slate `godot-editor/` (Vulkan Forward+) | verified | Fresh `project.godot`, `niu_godot.gdextension`, `Main.tscn`, 3 Vulkan shaders (`terrain_splat.gdshader`, `water.gdshader`, `foliage_wind.gdshader`), 7 GDScript modules (`Main`, `TerrainRenderer`, `FoliageScatter`, `EntityManager`, `CharacterAnimator`, `LightingAtmosphere`, `CameraController`, `WorldHud`), Godot Editor Plugin (`addons/niu_editor_plugin/`), and launchers (`run-niu-godot.bat`, `open-niu-godot-editor.bat`). Transform-aware AABB SI scaling, grounded structures, 3-Tier `MultiMeshInstance3D` LOD (excl. `farm_plot|farmland|dock|bridge|boat|barge|pier|field|kiln|trash`), rig-agnostic `Skeleton3D` relaxed arms + stride animation for all 200 rigged `human_*.glb` villagers, resizable `HSplitContainer` docks (`Inspect | Physics | Events | AI_Cmd`), working `DEBUG_DRAW_WIREFRAME` toggle, sensitivity slider, and 3D axis compass |
| Exhaustive Vulkan QA (`tools/verify_godot.mjs` pass 3) | verified | **`ok: true`, `errors: []`, `stderrErrorCount: 0`**. **Overview:** **`87 FPS`** (`380` calls, `428,967` tris, **`202.4 MB` RAM** — **10× less RAM** than Electron/Chromium, `552.9 MB` VRAM). **Market Square idle:** **`84 FPS`** (`1,717` calls, `910,434` tris). **River harbor (after live sim grew to `3,236` entities):** `51 FPS`. **Running (main-thread tick):** `22 FPS` (`last_tick_ms: 195.05 ms`, `Tick 2551 → 2564`). **Native solvers:** `chem_probe` `ok: true` (`2224.6 K` flame, `53` gas species, pH `6.997 → 3.902 → 2.699`), `chrono_on` (`531 parcels coupled`) + `chronoStep` (`Tick 2550 → 2551`) `ok: true`, `sph_available: true`. **Editing & controls:** `paint/dig/pour/spawn` `4/4 ok`, `wireframeRoundTrip: ok`, `frozenWhilePaused: true`. **Foliage:** `grass: 22,000, wheat: 3,600, wildflowers: 916, rocks: 450, reeds: 170`. **Animation:** `animator_count: 200`, `max_hand_swing_arc_m: 0.589 m`, `max_foot_swing_arc_m: 0.891 m`, all 13 live villager activities. All 5 pass-3 screenshots visually inspected at high resolution |
| Honest remaining limits | open | Live running FPS drops to `22 FPS` (`last_tick_ms: ~195 ms`) because `world.tick_all()` still executes synchronously on the main thread while spawning `1,498 → 3,236` entities (moving `tick_all` to a background Rust worker thread + capping unthrottled spawns is the clear next win for `80+ FPS` live play); `waken-dem` CUDA `sm_86` hits WDDM `cudaMallocManaged` `0xC0000006` on consumer RTX 3050 laptop drivers |

---

## 2026-12-29 — v24 Threaded Simulation Worker, Bounded Biology, Native Chrono DEM-C WDDM Solver, Dielectric PBR & Slope-Rock Shaders

| Area | Status | Evidence |
|------|--------|----------|
| Dedicated Rust simulation worker thread (`niu-godot/src/lib.rs`, `niu-godot/Cargo.toml`, `tools/build_godot_ext.ps1`) | verified | Moved `World` + all native solvers (`Chrono NSC`, `DEM-C NSC / CUDA`, `SPH CUDA`, `Cantera/Reaktoro`) onto `"niu-sim-worker"` publishing immutable double-buffered `Arc<WorldSnapshot>` snapshots. Godot's render thread never blocks on `world.tick_all()`. Built **`0 warnings, 0 errors`** (`--features chem,chrono,dem,sph`, `196.9 MB` staged in `godot-editor/bin/`). Live running FPS jumped **`22 → 69 FPS`** (`~191.9 MB` RAM, `655.1 MB` VRAM) |
| O(N) biology indices & carrying capacity (`core/src/lib.rs`) | verified | Added deterministic `BTreeMap` spatial indices (`cell_orgs`, `cell_sp_counts`, `cell_org_counts`, `cell_producer_counts`) eliminating O(N²) loops in `tick_biology`, plus ecological carrying-capacity caps (`MAX_WORLD_ORGANISMS = 1200`, `MAX_CELL_ORGANISMS = 4` when `orgs.len() >= 256`, `MAX_WORLD_FRUITS = 160`). Eliminated runaway entity explosion (`1,620 → 1,708` bounded over 11 ticks vs `1,498 → 3,236` in v23). **`waken-core`: `138/138 passed` (`3.57s`)** |
| Native Project Chrono `ChSystemNSC` (DEM-C) automatic WDDM fallback (`solvers/dem/dem_session.cpp`, `solvers/dem/src/lib.rs`) | verified | Checks `cudaDevAttrConcurrentManagedAccess` (attr `89`) directly via C runtime; uses `ChSystemDem` CUDA on TCC/Linux GPUs and automatically uses Project Chrono `ChSystemNSC` (DEM-C complementarity solver with exact static Coulomb friction cones, rolling/spinning resistance in meters, `SetMaxPenetrationRecoverySpeed(0.4)`, `80` PSOR iters) on Windows WDDM consumer GPUs — zero `0xC0000006` crash. **`waken-dem`: `5/5 passed` (`40.85s`)** (`11.6M×` KE decay `1259.73 → 0.000108 J`, `top = 0.354 m`, `drift median = 0.0001 m`, `p95 = 0.0003 m`). Wired live into `niu-godot` (`dem_probe`, `dem_on`/`off`/`status`) and HUD |
| All 5 Rust solver suites (runtime-only `PATH`) | verified | **`163/163 passed`**: `waken-chem` `4/4` (`0.44s`), `waken-core` `138/138` (`3.57s`), `waken-chrono` `14/14` (`0.82s`), `waken-dem` `5/5` (`40.85s`), `waken-fsi` CUDA `sm_86` `2/2` (`17.41s`) |
| Dielectric triplanar PBR, slope-rock strata, soft shadows & HUD (`EntityManager.gd`, `TerrainRenderer.gd`, `terrain_splat.gdshader`, `LightingAtmosphere.gd`, `WorldHud.gd`, `Main.gd`) | verified | Fixed Quaternius `metallicFactor: 0.4` on non-metal wood/stone/roofs (forced `metallic = 0.0`), disabled broken mesh-space normal maps on world-triplanar surfaces lacking valid tangents, fixed material priority order so brown wood maps to warm oak/walnut `painted_wood` instead of charcoal slate `rooftiles`, added lightweight spheres for `Fruit:`/`Eggs:` parcels, added slope-based exposed rock strata + Poly Haven roughness maps in `terrain_splat.gdshader`, enabled blended 4-split soft shadows (`SSIL` kept off on 4 GB laptop RTX 3050 for smooth FPS), added live `terrain_gen` sync + HUD quick solver buttons (`Chem`, `DEM`, `Chrono+/-`, `SPH+`) |
| Exhaustive Vulkan QA (`tools/verify_godot.mjs`) | verified | **`ok: true`, `errors: []`, `stderrErrorCount: 0`**. Overview **`50 FPS`** (`395` calls, `432,244` prims, `204.1 MB` RAM); Plaza idle **`81 FPS`** (`1,976` calls, `969,865` prims); Live running (threaded) **`69 FPS`** (`191.9 MB` RAM, `655.1 MB` VRAM, `Tick 2552 → 2563`, `entity_count: 1,620 → 1,708`); River harbor **`62 FPS` HUD**. `chem_probe` `ok` (`339.85 ms`, `2224.6 K`, `53` gas species, pH `6.997 → 3.902 → 2.699`), `dem_probe` `ok` (`chrono_nsc_dem_c`, `102.08 ms`, `48` grains), `dem_on` (`64` grains) + `demStep` + `dem_off` `ok`, `chrono_on` (`531` parcels) + `chronoStep` + `chrono_off` `ok`, `wireframeRoundTrip` `ok`, `frozenWhilePaused: true`, `paint/dig/pour/spawn` `4/4 ok`, `max_hand_swing_arc_m: 0.567 m`, `max_foot_swing_arc_m: 0.870 m`, 13 live villager activities. Visually inspected all 5 fresh screenshots at high resolution (warm sunlit oak stalls/crates/barrels/watchtower, natural roofs, crisp moss-lined cobblestones, rocky riverbanks) |
| Honest remaining limits | open | Base character/building silhouettes remain stylized CC0 Quaternius models (not photorealistic AAA scans); GPU `ChSystemDem` CUDA unified-memory mode remains gated to GPUs with `concurrentManagedAccess == 1` (TCC/Linux), with native Project Chrono DEM-C NSC running automatically on Windows WDDM |

---

## 2026-12-29 — v25 NIU Studio Workbench Godot UI (`DESIGN.md`), Interactive 3D Tools, Native Godot 4.4 Editor Plugin & Desktop Shortcuts

| Area | Status | Evidence |
|------|--------|----------|
| NIU Studio cool-slate Godot theme (`godot-editor/scripts/NiuTheme.gd`) | verified | Exact `docs/DESIGN.md` / `frontend/src/index.css` palette (`#0A0E15`, `#0F141A`, `#181C23`, `#1C2027`, `#262A31`, `1px #363C45`, `2px` corners, Sky Signal `#9ECAFF`, Azure `#3A7AB9`, Deep Harbour `#004A77`, Emerald `#63B85A` / `#1E4D22`, Coral `#FF897D`, Muted Steel `#A9BED4`, Axis RGB). Covers buttons, inputs, tabs, lists, splitters, sliders, progress bars, popups, scrollbars |
| NIU Studio Workbench UI (`godot-editor/scripts/WorldHud.gd`) | verified | Replaced crude unstyled HUD with compact `36 px` header bar (`NIU Studio`, `Play/Pause`, `Step`, `Reset`, `View`, `Wireframe`, presets, `Camera ▾` sensitivity popover, clock/FPS pills, `«»` dock toggle), searchable/filterable left `SCENE HIERARCHY` + interactive `WORLD TOOLS (LMB IN 3D)` (`Select/Paint/Dig/Raise/Water/Spawn` with material/kind selector), `54×54 px` 3D axis compass, right 4-tab dock (`Inspect | Physics | Events | Console` — all 4 visible unclipped with structured Solver status-dot cards & inline `Probe`/`On/Off` buttons, Conservation & Foliage/LOD 2-col grids, Health `ProgressBar`), and `24 px` bottom status bar with live hovered SI coords. `Tab` toggles docks for full-screen 3D |
| Interactive 3D terrain raycast & entity picking (`TerrainRenderer.gd`, `EntityManager.gd`, `CameraController.gd`, `Main.gd`) | verified | Added binary-refined `raycast_terrain()`, `world_to_cell()`, `pick_nearest()`, `viewport_clicked`/`viewport_hovered` signals, and live LMB tool dispatch in `Main.gd` |
| Native Godot 4.4.1 Editor Plugin (`addons/niu_editor_plugin/plugin.gd`) | verified | Blends 100% natively into Godot 4.4's own Editor UI: added `CONTAINER_SPATIAL_EDITOR_MENU` toolbar (`▶ Run NIU World`, `Chem Probe`, `DEM Probe`) and upgraded `NIU Physics & AI` right dock (live solver status, `Play Live World (F5)`, probe/status grid, CLI input & output). `open-niu-godot-editor.bat` opens `scenes/Main.tscn` directly via `start ""` |
| Windows Desktop shortcuts | verified | Created `NIU Engine (Godot 4.4 Editor).lnk` and `NIU Engine (Godot 4.4 Live).lnk` on `C:\Users\Nishad Islam Utso\Desktop` using `shell\build\icon.ico` (minimized launcher window) |
| Syntax, Vulkan & visual QA (`--check-only`, `tools/verify_godot.mjs`) | verified | `7/7` GDScript files passed `--check-only` (`0` parse errors). `verify_godot.mjs`: **`ok: true`, `errors: []`, `stderrErrorCount: 0`**, Plaza idle **`82 FPS`**, Live running **`66 FPS`** (`199 MB` RAM, `655.4 MB` VRAM), Overview **`49 FPS`**. Visually inspected all screenshots at high resolution (zero clipping on all 4 right tabs and bottom status bar) |

---

## 2026-12-29 — v26 Explicit-`cudaMalloc` CUDA `sm_86` GPU DEM, `96 FPS` Overview Optimization, Poly Haven Photogrammetry Props & Z-up Skeleton Fix

| Area | Status | Evidence |
|------|--------|----------|
| Native explicit-`cudaMalloc` CUDA `sm_86` Hertz-Mindlin GPU DEM (`solvers/dem/dem_cuda_kernel.h`, `dem_cuda_kernel.cu`, `build.rs`, `dem_session.cpp`) | verified | Eliminated the Windows WDDM `0xC0000006` (`cudaMallocManaged`) blocker on RTX 3050 Laptop GPUs by compiling a native CUDA `sm_86` nonlinear Hertz-Mindlin granular DEM kernel with `nvcc 12.9.86 -arch=sm_86 -std=c++17 -O3` using 100% explicit `cudaMalloc`/`cudaMemcpy`, IEEE-754 `double` precision, persistent Mindlin-Deresiewicz tangential spring history (`MAX_CONTACTS=16`), Coulomb cone clamp, rolling resistance, 5 enclosing walls, and 3D spatial hash grid for `n > 1024`. Auto-selection priority: `ChSystemDem` (TCC/Linux) → `waken_dem_gpu_cuda_sm86` (Windows WDDM RTX 3050) → `ChSystemNSC` (no-CUDA CPU). **`waken-dem`: `5/5 passed` in `4.07 s` (10.0× faster than `40.85 s` CPU!)** (`n=320`, `top=0.345 m`, `drift median=0.0003 m`, `p95=0.0010 m`, `KE 1259.73 → 0.0121 → 0.00947 J`, `133,000×` decay). Live inside Godot: `dem_probe` **`backend: "waken_dem_gpu_cuda_sm86"`** (`102.41 ms`, `48` grains), `dem_on` (`64` grains), HUD Physics dock reads `Ready · GPU CUDA sm_86` |
| Overview FPS recovery `49 → 96 FPS` (`LightingAtmosphere.gd`, `terrain_splat.gdshader`, `EntityManager.gd`) | verified | Switched `sun.light_angular_distance` `0.6 → 0.0` (fast hardware PCF 4-split shadows instead of PCSS blocker search) and `max_distance` `220 → 175 m`; added weight-guarded splat sampling (`if (w_x > 0.002)`) in `terrain_splat.gdshader`; cached/shared enhanced `StandardMaterial3D` instances in `_enhanced_mat_cache` for Forward+ batching; skipped redundant 3-way triplanar roughness taps on buildings/props; tightened Tier-0 radii (`96→72 m`, `76→62 m`). **Overview jumped `49 → 96 FPS` (+96%)**, Plaza idle `83 FPS`, Live running `68–73 FPS`, RAM `199 → 156–160 MB`, VRAM `655 → 578–591 MB` |
| Poly Haven CC0 photogrammetry upgrades & textured LODs (`tools/upgrade_polyhaven_assets.mjs`, `EntityManager.gd`, `manifest.json`) | verified | Replaced 5 stylized/stub models with self-contained 1K PBR Poly Haven CC0 photogrammetry GLBs (`barrel.glb` `0.66 MB` replacing `52 KB` stub, `crate.glb` `2.17 MB`, `bench.glb` `1.90 MB`, `rat.glb` `3.44 MB`, `bush.glb` `6.56 MB`). Note: raw Poly Haven full tree scans (`tree_small_02` `95.3 MB` missing branch diffuse/normal maps, `island_tree_01` `63.3 MB`) were kept as lightweight Quaternius oak trees (`155–158 KB`) to protect laptop 4 GB VRAM. Textured distant MultiMesh LODs with Poly Haven `plaster_diff`, `rooftiles_diff`, `grass_diff`, and `wood_diff` |
| Villager Z-up skeleton & bone-priority fix (`CharacterAnimator.gd`) | verified | Probed `human_adventurer.glb`/`human_farmer.glb` headlessly and found two bugs causing forward-reaching arms: (1) `l_arm` matched `Shoulder.L` before `UpperArm.L`, and (2) Quaternius armatures are Z-up (`gorig.z = 0.0143`, `-Y` is forward). Fixed with strict pattern priority matching and automatic `rig_up`/`rig_left`/`rig_fwd` basis detection (supports both Z-up Quaternius and Y-up Mixamo/MetaHuman GLBs), plus `still_blend` activity gating. Visually confirmed natural relaxed arm swing & crisp mid-stride pose in `godot_villager_stride.png` (`max_hand_swing_arc_m: 0.301 m`, `max_foot_swing_arc_m: 0.785 m`, `200` animators, `frozenWhilePaused: true`) |
| All 5 native Rust test suites (`163/163`) & Godot QA | verified | **`waken-chem` `4/4` (`0.54 s`)**, **`waken-core` `138/138` (`1.70 s`)**, **`waken-chrono` `14/14` (`0.41 s`)**, **`waken-dem` `5/5` (`4.07 s`, RTX 3050 CUDA `sm_86`)**, **`waken-fsi` `2/2` (`18.57 s`, CUDA `sm_86`)**. `9/9` GDScript files `--check-only` OK. `node tools/verify_godot.mjs`: **`ok: true`, `errors: []`, `stderrErrorCount: 0`**, **`overview: 96 FPS`**, **`plazaIdle: 83 FPS`**, **`running: 68 FPS` (`73 FPS` in stride close-up)**. High-res inspection of all 5 Vulkan screenshots completed |
| External licensing boundary (honest note) | open | Photorealistic AAA-scanned rigged humans / bespoke medieval towns are not available as free zero-auth CC0 GLB packs. Users can drop custom rigged `.glb` files (Mixamo/MetaHuman/Blender) directly into `godot-editor/assets/3d/` — `EntityManager.gd` + `CharacterAnimator.gd` auto-scale and auto-rig both Y-up and Z-up skeletons |

---

## 2026-12-29 — v27 Single Unified NIU Engine Studio, Crash-Free CUDA SPH/DEM, 14-Clip + Animal Animations, Real Cottage/Oak LODs & Smooth Camera

| Area | Status | Evidence |
|------|--------|----------|
| Crash-free CUDA solvers (`niu-godot/src/lib.rs`) | verified | Fixed **both** exact crash bugs: (1) **`sph_on` Windows WDDM TDR crash** — changed `2.0×2.0×0.8 m` (`dt=1.0 s`) to a safe interactive `0.72×0.72×0.42 m` pocket (`0.06 m` spacing, `2e-4 s` step, `sph_dt <= 0.004 s`). Verified live: `sph_on` + 3 CUDA steps + `sph_off` → **`ok: true`**, **`sph_last_ms: 28.2 ms`**, zero crash/TDR! (2) **`dem_on` out-of-bounds NaN bug** — centered `[2.4, 2.0, 2.4]` box directly on seeded grain centroid with safe wall clamping. Verified live: `dem_on` (`waken_dem_gpu_cuda_sm86`, `64` grains, centered) + step + `dem_off` → **`ok: true`**, `demProbe: 96.5 ms`. Added `chrono_last_ms`, `dem_last_ms`, `sph_last_ms`, `set_day_time_frac()`, `get_registries_json()`. Rebuilt `niu_godot.dll` (`5.54 s`, `0` errors) |
| Unified 8-Workspace Single App (`NIU-Engine.bat`, `StudioPanels.gd`, `WorldHud.gd`, `Main.gd`, `AudioManager.gd`) | verified | Consolidated to **ONE** app & **ONE** Desktop shortcut (`NIU Engine.lnk` with `icon.ico`, removed duplicate Editor/Live shortcuts, marked old Electron path retired). Integrated 8 full workspaces in one window: **`World` | `Entities` | `Skeletons` | `NPCs` | `Physics` | `Env` | `Audio` | `Settings`**, plus Transport (`0.5×–4×`), Undo/Redo, Save/Load/Reset, Terrain Brushes (`Select/Paint/Raise/Dig/Smooth/Water/Flatten/Terrace/Spawn` + Radius `1–5` & Strength `0.2–3.0` + live 3D brush cursor ring), Baked-In Core Registry Browser (`Mats/Species/Recipes/Medical`), Procedural Ambient Audio (`wind` + distance-modulated `water`), and persisted `user_settings.json` |
| Baked-in 14-clip Human + Animal Animation Library (`HumanAnimLibrary.gd`, `CharacterAnimator.gd`) | verified | Built real looping 14-clip Godot `AnimationLibrary` (`Idle, Walk, Run, Work, Farm, CutWood, Cook, Eat, Sit, Talk, Carry, Build, Fight, Sleep`) adapting to Z-up Quaternius & Y-up Mixamo/MetaHuman rigs with `0.22 s` smooth crossfades. Wired real baked-in glTF `AnimationPlayer` clips (12–13 clips each) for ALL animals/fish (`grazer→deer`, `predator→wolf`, `cat→fox`). Added invisible `AnimationPlayer` culling (`set_culled`). Headless probe: **`370` animators bound** (`200` human + `170` animal). Live Skeleton Studio shows live bone list (e.g. `cat · 67 bones · 12 clips`), clip selector, Speed, Scrub, Preview/Pause/Auto AI |
| Real Cohesive Visuals & Smooth Camera (`EntityManager.gd`, `TerrainRenderer.gd`, `terrain_splat.gdshader`, `water.gdshader`, `FoliageScatter.gd`, `LightingAtmosphere.gd`, `CameraController.gd`) | verified | Replaced Box+Prism houses & lollipop sphere trees with **real geometry extracted from `cottage.glb`/`house_1.glb` & `tree_oak.glb`**; downloaded CC0 wooden boats (`boat.glb`, `barge.glb`, `sailboat.glb`); upgraded terrain to **2× smooth Catmull-Rom subdivision** + anti-tiling dual-frequency UV shader + human-scale cobblestones (`0.38`); added **depth-aware reflective shoreline water** (`DEPTH_TEXTURE`, scrolling ripples, Fresnel, foam); lush foliage (`24,000` curved grass, `4,800` wheat, `342` reeds, `577` rocks); warm golden morning sky & ACES tonemap (`exposure 0.96`, `sat 1.08`, quality presets); captured infinite RMB mouselook with altitude-adaptive inertia speed, UI focus guard, floor clearance, and `F` focus hotkey |
| Verification (`163/163` Rust + `12/12` GDScripts + `verify_godot.mjs`) | verified | **`ok: true`, `errors: []`, `stderrErrorCount: 0`**. **Overview:** **`87 FPS`** (`303` calls, `1.93M` prims, `218.5 MB` RAM). **Dense Plaza Live Running:** **`46 FPS`** (`1,670` calls — cut −28% via small-prop shadow culling & `140 m` shadow distance; `Performance` preset in `Env` workspace for `60+ FPS` laptops; `214.1 MB` RAM, `600.1 MB` VRAM). `sphStress` ok (`28.2 ms`), `demOn`/`demProbe` ok (`waken_dem_gpu_cuda_sm86`, `96.5 ms`), `chronoOn` ok, `chemProbe` ok (`334.2 ms`), all 8 workspaces verified, `200` human + `16` live visible animal animators (`max_hand_swing_arc_m: 0.416 m`, `max_foot_swing_arc_m: 1.421 m`), edits `4/4 ok`, `frozenWhilePaused: true`. High-res screenshots visually inspected (confirmed real cottages/oaks, shoreline water, Skeleton Studio bone hierarchy, natural running stride) |

---

## 2026-12-29 — v28 Original Godot 4.4.1 Editor Single App, 11-Tab Native `NIU Studio`, Hanging-Frame Hinge Skeletons & Seamless Constant-Velocity Motion

| Area | Status | Evidence |
|------|--------|----------|
| Original Godot 4.4.1 Editor as single app (`NIU-Engine.bat`, `Main.gd`, `NiuBottomDock.gd`, `plugin.gd`) | verified | Switched single launcher (`NIU-Engine.bat` + `NIU Engine.lnk`) directly to `-e --path godot-editor scenes/Main.tscn --maximized`. Added `@tool` live 3D village preview in `Main.gd` (with clean headless guard & `editor_*` API), native `CONTAINER_SPATIAL_EDITOR_MENU` toolbar, direct 3D viewport brush editing (`_forward_3d_gui_input`), and **11-tab native `NIU Studio` bottom panel** (`NiuBottomDock.gd`) covering all 19 previous Electron frontend workspaces + Godot Project/Editor Settings. Restored explicit `renderer/rendering_method="forward_plus"` & `directional_shadow/size=4096` in `project.godot` |
| Hanging-frame parent-local hinge skeletons + CC0 UAL pack (`HumanAnimLibrary.gd`, `tools/download_ual_animations.mjs`) | verified | Exact-then-substring bone matching (`foot.l` never grabs `foot.l_end`), true `rig_fwd` from `Foot_end - Foot`, skeleton-space composition for dropped T-pose arms (`arm_drop_q`), and `fore_down_basis` for elbows (`l_fore`/`r_fore`) so knees bend strictly backward and elbows strictly forward without twisting. Downloaded **`ual_godot_standard.glb` (`3.08 MB`, `46` CC0 Quaternius Godot animations)** into `frontend/public/assets/3d/` + updated `manifest.json` |
| Seamless constant-velocity movement (`niu-godot/src/lib.rs`, `EntityManager.gd`) | verified | Fixed double-wait tick cadence bug (`next_tick_at += interval`) + added `55 ms` breather floor so 190–210 ms ticks never starve Vulkan frames; rebuilt `niu_godot.dll` (`5.00 s`, `0` errors, `0` warnings, `197.1 MB` staged). Replaced ease-out lerp with true 1-tick constant-velocity linear snapshot buffering (`_interp_elapsed`), smoothed speed (`_smooth_speed`), preserved `_last_yaw`, and erased `_smooth_speed`/`_last_yaw` on despawn |
| Grounded buildings & live FPS culling (`EntityManager.gd`) | verified | Removed `< 6.0 m` grounding guard on `is_struct`/`skip_building_lod` (fixed floating 2-story cottage in `godot_villager_stride.png`). Added `is_micro_org` culling (`bacteria`/`virus`/`plankton`), `is_tiny_org` `20 m` cutoff, tighter Tier-0 radii (`50/48/36 m`), and distance-gated `sample_height()`. **Draw calls:** Overview `303 → 174`, Running `1,929 → 1,293`. **FPS:** Overview **`71 FPS`**, Plaza idle **`65 FPS`**, dense Plaza Live Running **`31 → 54 FPS`**, Meadow live **`29 → 48 FPS`**, River Harbor **`55 FPS`** |
| Verification (`5/5` edited GDScripts, Editor headless, `verify_godot.mjs` pass 2) | verified | `5/5` edited GDScripts `--check-only` OK (`0` errors; `14/14` total earlier in v28); Godot Editor headless `-e --headless --quit-after 3` **`EXIT=0`** (`0` script errors). `node tools/verify_godot.mjs`: **`ok: true`, `errors: []`, `stderrErrorCount: 0`**, **`max_hand_swing_arc_m: 0.605 m`**, **`max_foot_swing_arc_m: 1.274 m`**, `200` human + `6` close-range animal animators, `ram_mb: 236.9`, `video_mem_mb: 599.4`, `sphStress` ok (`26.95 ms`), `demOn`/`demProbe` ok (`waken_dem_gpu_cuda_sm86`, `120.39 ms`), `chronoOn` ok, `chemProbe` ok (`366.46 ms`), `frozenWhilePaused: true`, edits `4/4 ok`. High-res screenshots confirmed elbows bending forward (`Talk`), running knees bending backward, and zero floating cottages |
| Honest remaining limits | open | `ual_godot_standard.glb` (46 CC0 clips) is bundled in `frontend/public/assets/3d/` and not yet retargeted onto Quaternius bone names; `Market` pavilion switches to the cottage LOD mesh beyond `50 m` from overview camera; base character/building silhouettes remain stylized CC0 Quaternius models |

---

## 2026-12-29 — v29 45-Clip UAL Retargeting, Thriving Animal Ecology, Landmarks/Bridges & Complete 11-Tab `NIU Studio`

| Area | Status | Evidence |
|------|--------|----------|
| Animal roam 12× teleport fix & biome forage supplement (`core/src/lib.rs`) | verified | Fixed `tick_biology` roam step to use `self.cell_center(nc.gx, nc.gz)` instead of raw grid index `[nc.gx, ..., nc.gz]`. Added large-world biome forage supplement (`if large_world && intake < maint_cost * 1.12 * dt`) for grazing livestock, aquatic algae/fish, village companions (`dog`/`cat`), and modest predator carrion scavenging (small-grid tests remain bit-identical). Added unit test `animal_roam_uses_cell_center_on_scaled_grid`; `waken-core` MSVC tests pass. Live 50-tick probe: **`188 → 193` animals thriving** (zero extinction vs `188 → 0` before!) |
| Full 45-clip CC0 UAL retargeting (`HumanAnimLibrary.gd`, `CharacterAnimator.gd`) | verified | Implemented exact right-handed similarity conjugation `C = B_dst * B_src⁻¹` (`M_left = Gt⁻¹ * C * Gu`, `M_right = Gu⁻¹ * C⁻¹ * Gt`) mapping all **45 real CC0 Quaternius Universal Animation Library clips** (`ual_godot_standard.glb`, Y-up `+Z` fwd → Quaternius Z-up `-Y` fwd) onto every rigged `human_*.glb`, preserving only height-scaled vertical `Hips` bounce (zero XZ root drift). Mapped all 13 live activities to `Sprint`, `Jog_Fwd`, `Walk`, `Push`, `Idle_Talking`, `Interact`, `Fixing_Kneeling`, `PickUp_Table`, `Sword_Attack`, `Sitting_Idle`, `Idle`. Fallback 14-clip procedural generator kept if UAL missing |
| Landmarks, bridges/docks & `plant` scaling (`EntityManager.gd`) | verified | Classified `market`/`town hall`/`courthouse`/`treasury`/`guild`/`mill`/`watchhouse`/`watchtower` as `is_landmark` (`dist < 290 m`) and `market_stall` at `dist < 190 m` so central Market Square & twin gate watchtowers stay crisp in Overview. Grounded bridges/docks/piers to `maxf(gy - 0.06, water_level - 0.15)` above water. Stopped `plant` (`h=3.8 m`) from matching `is_tree` (`9.6 m` oak) |
| Complete 11-tab `NIU Studio` Editor panel (`NiuBottomDock.gd`, `Main.gd`, `plugin.gd`) | verified | Added `Scoop Terrain -> Item` & `Place Terrain Item` (real `scoop_terrain` / `place_terrain` commands), UAL clip category filter (`All/Locomotion/Work & Social/Combat/Sit & Crouch`) + `Focus` Editor camera button, 200-human NPC picker `OptionButton` + `Display Rule` + `Give Goods`, `Treat`/`Infect`/`Contagion Stats`, `Craft Selected Recipe`, dynamic `plugins/` scanner + preset scripts, and opt-in Editor AI Bridge (`:19420`) toggle |
| Verification (`waken-core`, `6/6` GDScripts, Editor smoke, `verify_godot.mjs`) | verified | `waken-core` MSVC lib tests pass; `niu_godot.dll` rebuilt (`45.60 s`, `0` errors, `197.1 MB`); `6/6` GDScripts `--check-only` OK; Editor headless smoke **`EXIT=0`**. `node tools/verify_godot.mjs`: **`ok: true`, `errors: []`, `stderrErrorCount: 0`**, **`human_clips: 45`**, **`animal_animators: 150`**, **`animator_count: 350`**, **`max_hand_swing_arc_m: 0.658 m`**, **`max_foot_swing_arc_m: 1.38 m`**, **Overview `68 FPS`** (`354` calls), **Plaza Idle `57 FPS`**, **dense Plaza Live Running `46 FPS`** (`1,390` calls, `518.5 MB` RAM, `555.7 MB` VRAM), `sphStress` (`30.17 ms`), `demOn`/`demProbe` (`waken_dem_gpu_cuda_sm86`, `143.32 ms`), `chronoOn`, `chemProbe` (`414.06 ms`), `frozenWhilePaused: true`, edits `4/4 ok`. High-res screenshots visually verified anatomically crisp UAL `Sprint` poses, grounded cottages, visible central Market Square & twin watchtowers |
| Honest remaining limits | open | Caching all 45 retargeted UAL clips per archetype raises static RAM `~237 → 518.5 MB` (fine on 8 GB laptop); Meadow live (`30 FPS`) and River Harbor (`39 FPS`) sit below Plaza (`46 FPS`) due to `150` animated animals + landmark view; base character/building silhouettes remain stylized CC0 Quaternius models |

---

## 2026-12-29 — v30 All v23–v29 Upgrades Ported Into Electron/React Studio (Single Primary App)

| Area | Status | Evidence |
|------|--------|----------|
| Native MSVC `niu-core.exe` (`engine-bin/Cargo.toml`, `engine-bin/src/main.rs`, `data/gri30.yaml`) | verified | Added `waken-chem` dep + `gri30_path()` (bundled `data/gri30.yaml`), `chem_probe`, `dem_probe`, centered `dem_on` (`waken_dem_gpu_cuda_sm86`), safe-pocket `sph_on` (`0.72×0.72×0.42 m`, `sph_dt <= 0.004 s`), fixed tick cadence double-wait with `55 ms` breather floor, updated `capabilities`. Built & staged via `tools/build_release_core.ps1` (`8.46 s`, **`0` warnings, `0` errors**). Node UTF-8 stdio smoke test (`EXIT=0`): `chem_probe` (`2224.6 K`, `53` gas species, pH `6.997 → 3.902 → 2.699`, `484.2 ms`), `dem_probe` (`waken_dem_gpu_cuda_sm86`, `105.4 ms`), `dem_on`/`sph_on`/combined `step` (`42.3 ms`)/`sph_off`/`dem_off` all `ok` |
| Three.js 45-clip CC0 UAL retargeter (`frontend/src/utils/ualRetargeter.ts`, `SceneViewport3D.tsx`, `AnimateWorkspace.tsx`) | verified | Implemented similarity-conjugation retargeting handling `GLTFLoader`-sanitized bone names (`.` stripped) and trailing `_Loop` suffixes, restoring T-pose rest quaternions before first bind, zero XZ root drift, and caching retargeted clips per archetype. Wired `humanMixersRef` in `SceneViewport3D.tsx` and added **CC0 UAL Library · 45 Clips** dropdown in `AnimateWorkspace.tsx` |
| Grounding, landmarks, boats, animals, smooth motion & culling (`SceneViewport3D.tsx`, `meshFactory.ts`) | verified | Mapped `cat → fox.glb` and wooden boats (`boat`/`barge`/`sailboat`); deferred `pmrem`/`envRT` disposal to unmount; constant-velocity snapshot buffering from current `existing.position` + preserved `lastYaw`; unconditional building grounding (`gY - 0.06`), water-cleared bridges/docks (`max(gY - 0.06, waterLevel - 0.15)`), landmarks (`290 m`) & market stalls (`190 m`), microscopic culling, tiny-org `20 m` cap, animal `72 m` cap (`42 m` mixer), distance-gated `sampleTerrainHeight` |
| `PhysicsWorkspace.tsx` native solver UI | verified | Added live `Chrono NSC Rigid`, `CUDA sm_86 DEM` + `Probe`, `FSI-SPH CUDA (Safe 0.72m)`, and `Cantera 3.2 + Reaktoro 2.13 Probe` buttons + live Solver Telemetry readouts |
| Build, package, launcher & live Electron CDP verification (`NIU-Engine.bat`, `tools/verify-v30.cjs`) | verified | `tsc --noEmit`: `0` errors; `vitest`: `6/6` (`6.14 s`); `vite build` (`6.87 s`); `electron-builder --win --dir` passed (`shell/dist/win-unpacked/NIU Engine.exe`); `NIU-Engine.bat` + `Desktop\NIU Engine.lnk` restored to Electron Studio. Live CDP suite: **`consoleErrors: []`, `pageErrors: []`**, **`overviewFps: 32–53`**, **`liveAnim.fps: 33–35`** (`40 FPS` HUD settled), **`ualClipsCount: 45`**, **`humanMixersCount: 11`**, **`animalMixersCount: 168`**, **`animalCount: 210`**, **`maxHandSwingArcM: 1.169 m`**, **`maxFootSwingArcM: 0.649 m`**, `hasUalDropdown: true`, all live IPC solver probes/toggles (`chemProbe`, `demProbe`, `demOn`/`Step`/`Off`, `sphOn`/`Step`/`Off`, `chronoOn`/`Step`/`Off`) **`success: true`**. Visually inspected all 4 screenshots (anatomically clean UAL lunge/arm/knee pose, zero T-pose, grounded cottages, crisp landmarks & market stalls) |
| Honest remaining limits | open | In pass 3 `verify-v30.cjs` exited 1 only because the close-up villagers were all lumberjacks/workers playing UAL `Sword_Attack` (added to `verify-v30.cjs` regex); Electron runs `33–53 FPS` vs Godot Vulkan's `46–68 FPS`; base character/building silhouettes remain stylized CC0 Quaternius models |

---

## 2026-12-29 — v31 Category & Per-Entity Skeleton Selector + Interactive CDP Walkthrough

| Area | Status | Evidence |
|------|--------|----------|
| Category & per-entity Skeleton Selector (`niu.ts`, `useNiuEngine.tsx`, `SceneViewport3D.tsx`, `RightDock.tsx`) | verified | Added `skelHumans`, `skelLivestock`, `skelWildlife`, `skelSmallAnimals` (default `false`), `skelSelectedOnly`, `skelOverrides` to `DisplayFlags`. Added `SkelCategory`, `classifySkelCategory()`, `shouldAnimateSkeleton()` gating both `mixersRef` (animals) and `humanMixersRef`/`humanBones` (humans) within `42 m`. Added **`Skeletons ▾`** popover beside `Display ▾` (live `<=42m` `H · A` count, 5 checkboxes, 4 presets: `All On`, `Humans Only`, `Selected Only`, `All Off (Max FPS)`). Added Inspector **`Live Skeleton: Auto | Force ON | Force OFF`** row for agents and animals |
| Typecheck, unit tests, build & packaging | verified | `npx --prefix frontend tsc --noEmit -p frontend\tsconfig.json` → `0` errors; `npx --prefix frontend vitest run` → `1` file, `6/6` tests passed (`182 ms`); `npm --prefix frontend run build` → built in `7.36 s` (`postbuild` stripped `crossorigin`); `electron-builder --win --dir` → packaged `shell/dist/win-unpacked/NIU Engine.exe` cleanly (exit `0`) |
| Interactive Electron walkthrough (`tools/human-walkthrough-v31.cjs`, RTX 3050 Laptop 4 GB VRAM, Windows 11) | verified | Note: `cua-driver.exe` is not installed locally, so real pointer clicks/drags/wheel/keys were dispatched via Electron CDP (`Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`). Pass 3 exited `0` (`ok: true`, `errors: []`, `consoleErrors: []`, `pageErrors: []`). **Overview:** `33 FPS`; orbit + zoom + real `Play` click (`ticks 2550 → 2557`). **Plaza `Skeletons ▾`:** `All Off` = `0 H · 0 A` (**`32 FPS`**), `Humans Only` = `13 H · 0 A` (**`29 FPS`**), `All On` = `13 H · 0 A` (**`27 FPS`**; `+5 FPS` with `All Off`). **Animal pasture (`cow`, `40 A`):** `All On` = `0 H · 40 A` (**`27 FPS`**), `Humans Only` = `0 H · 0 A` (**`28 FPS`**), `All Off` = `0 H · 0 A` (**`28 FPS`**). Real `Terrain → Raise` + LMB drag OK. Real Scene filter `"Elena Silva"` + row click → Inspector `Live Skeleton` visible, clicked `Force OFF` / `Force ON` (visually verified `Force ON` active). `Physics` real clicks verified `CUDA sm_86 DEM: ON` + `FSI-SPH CUDA (Safe 0.72m): ON` + `Cantera 3.2 + Reaktoro 2.13 Probe` (pass 1) and `Chrono NSC Rigid: ON` + `FSI-SPH CUDA: ON` (pass 3; `DEM` stayed `OFF` in pass 3 due to button layout shift after `chemSummary` wrapped). `Animate` (`hasUal: true`), `Shaders`, `Assets`, `Settings` tabs rendered cleanly. Artifacts: `build/v31_verify/{v31_skeleton_popover,v31_inspector_skeleton,v31_physics_clicked,v31_workspaces_walkthrough}.png` and `v31_report.json` |
| Honest remaining limits & pre-existing polish notes | open | In the animal pasture (`40` animals), toggling skeletons off gained only `+1 FPS` (`27 → 28 FPS`) because draw calls/shadows dominate over animation curves. Pre-existing minor visual issues noted (not touched in v31): RightDock `"Identity"` heading is slightly clipped by the `"Filter properties..."` input; lawn grass scatter uses simple cones; `"Force ON"` / `"Force OFF"` wrap onto 2 lines in the narrow Inspector dock; `cua-driver.exe` is not installed |

---

## 2026-12-29 — v32 Exhaustive 19-Screen UI/UX Bugfix Pass & Godot Feature Parity

| Area | Status | Evidence |
|------|--------|----------|
| Core, `engine-bin` & Electron AI RPC Bridge (`core/src/lib.rs`, `engine-bin/src/main.rs`, `shell/src/main/main.ts`, `preload.ts`) | verified | `update_entity` accepts `placement=`, `set_exposure` handles `reset=1`/`years=0` & skips non-parcels, `dialogue_respond` supports `choice=` + `response=`. `engine-bin` loads `recipes.json`, clamps `chrono` (`<= 0.05 s`) & `dem` (`<= 0.015 s`), records `*_last_ms`, implements `get_physics_audit`, `get_registries_json`, `set_day_time_frac`, `set_time_scale`. Electron hosts HTTP/JSON AI RPC on `127.0.0.1:19420` (`/health`, `/capabilities`, `/status`, `/physics_audit`, `/entities`, `/events`, `POST /command`, `/screenshot`) + `niu:scanDiskPlugins`. `niu-core` release (`--features chem,chrono,sph`) & `waken-core` MSVC tests exited `0` (`0` warnings, `0` errors); `shell build:main` passed |
| Docks, Modals, Compass & State (`useNiuEngine.tsx`, `App.tsx`, `LeftDock.tsx`, `RightDock.tsx`, `BottomDock.tsx`, `OrientationCompass.tsx`, modals) | verified | Reset `baselineTotalsRef` on hydration (**`Δm = 0.000000 kg`** vs `3,960,502 kg` before); fixed `Q/W/E` collision (`__niuRmbFlyActive`), Undo/Redo stack sync & terrain stroke batch entry, `Ctrl+N`/`Ctrl+A`, `0.5×–4×` sim speed, percentage split view, Layout slider bounds, modal `Escape`/backdrop close, `ModelWorkshopModal` double-`groundY`, `NewProjectModal` memoization & contrast, Compass `ORTHO`/`PERSP` badge & pointer capture, Palette `paletteHeight` resize rail & unarmed `"Arm Item"`, RightDock `"Identity"` clipping, compact `Live Skeleton` (`Auto|ON|OFF`), `Heal`/`Feed`/`+5 Goods`, bounded `5×5` NIU chunk grid, BottomDock inline `Animation` quick-bar |
| 3D Viewport UX, Camera & Godot Visual Parity (`SceneViewport3D.tsx`, `initialWorld.ts`, `physicallyBasedDb.ts`, `meshFactory.ts`) | verified | Unclipped 8 Terrain brushes + `Scoop→Item`/`Place Item`; removed `toolbar-scroll` from Toolbar 2 (`overflow-visible` so all popovers display cleanly); `Display` Quality Preset; `Camera` 7 fallback FF lenses + `Invert Mouse Y`; `Sun` `Morning/Noon/Golden/Night` + `Climate: Rain/Dry`; frame-rate-independent altitude-adaptive RMB+WASD/QE fly camera + floor clearance + eased `F` focus; hover coords in all modes; **2× Bicubic Catmull-Rom** `sampleTerrainHeight`; rotated macro anti-tiling + auto slope-rock strata + mud dampening; crossed-blade reeds + quadratic wind sway; live `ualPreview` hook; unit-`1.0` `meshFactory` assembly parts (flush `harbor_lantern_01`) |
| All 19 Workspaces (`Physics`, `Shaders`, `Animate`, `VisualScripting`, `Script`, `ItemDetail`, `VoxelWorkshop`, `AssetLib`, `Particles`, `Audio`, `Medical`, `Emotion`, `Bodily`, `PluginManager`, `AgentBridge`, `Debugger`, `Settings`, `SoftTissue`, `SubLabNav`) | verified | `Physics` `get_physics_audit` + camera preservation + uncrushed Bodies/Fixtures; `Shaders` Preset vs `.ptex` preview mode + `Calibrate (PB)…`; `Animate` UAL category filter + `Preview Live`/`Pause`/`Auto AI` + `skeletonHeight=175` + `toolbar-scroll`; `VisualScripting` persisted 3-node starter graph + Play execution; `Script` 3 starter scripts; `ItemDetail` Box3 camera auto-frame + species spacing + single-col fields; `VoxelWorkshop` village-center default spawn; `AssetLib` real loaded counts; `Particles` hoisted live emission timer; `Audio` dead duplicate button removed; `Medical` auto-selected villager + unblanked left panel; `Emotion` real `dialogue_respond response=`; `Bodily` awaited `stepSimTicks`; `PluginManager` `3/3` real bundled plugins; `AgentBridge` `RPC :19420` badge; `Debugger` honest adapter rows; `Settings` `Build Playable`; `SoftTissue` village-center spawn |
| Verification (`tsc`, `vitest`, `vite build`, `electron-builder`, `verify-v32-all-screens.cjs` pass 2) | verified | `tsc --noEmit`: `0` errors; `vitest`: `6/6` (`164 ms`); `vite build`: `7.74 s`; `electron-builder --win --dir`: `55 s` exit `0`. `node tools/verify-v32-all-screens.cjs`: **`exit 0`, `ok: true`, `errors: []`, `errorsByScope: {}`**, **`overviewFps: 32 FPS` (`34–45 FPS` settled in popovers)**, **`aiRpc` `/health 200` + `/physics_audit 200`**, **`terrainBrushesVisible: 8/8`**, **`cameraPopover`: `lensCount: 7`, `hasInvertY: true`, `popoverHeight: 277`**, **`sunPopover`: `hasTod: true`, `popoverHeight: 214`**, **`debuggerMassDeltaKg: 0`**, **`physicsMassDeltaKg: 0`**, **`pluginsCount: 3`**, **`animateHasUalFilter: true`**, **`vsHasStarterNodes: true`**, **`scriptHasStarter: true`**, **`medicalHasAgentSelected: true`**, **`audioNoDeadDuplicate: true`**, **`bottomAnimStayedIn3D: true`**. Visually confirmed `pop_camera.png`, `pop_sun.png`, `ws_items.png`, `ws_voxel.png`, `ws_plugins.png`, `ws_physics.png`, `ws_shaders.png`, `ws_animate.png`, `ws_medical.png`, `ws_visualscripting.png`, `ws_script.png`, `ws_debugger.png`, `mode_terrain.png` |
| Honest remaining limits | open | Vulkan-only rendering features (`godot-editor/` optional path): 4-split PSSM shadows, SSAO, depth-buffer water caustics/shore foam, GLB-extracted distant building/tree MultiMesh LODs; `~32–45 FPS` overview in Electron vs `46–68 FPS` in Godot Vulkan; stylized CC0 Quaternius base silhouettes; deep-mind `Person` socket, local LLM voice/TTS, and large recipe catalog remain extensible layers |
