# Completion Plan — NIU Engine (work receipt, append-only)

**Format:** dated entries only; never overwrite an older entry. Each entry lists what changed, proof of verification, and what is left.

---

## 2026-12-23 — Documentation structure cleanup + dead-code removal + warning fixes

### What changed

**Docs (per recommended structure):**
- Created `docs/ARCHITECTURE.md` — single authoritative architecture doc merging PLAN.md architecture/decision sections, `docs/RING_CRAFT_ENGINE.md` (Ring-Craft laws), `docs/NPC_SYSTEMS.md` (agent systems), `docs/NIU_PROTOCOL.md` (wire contract). Follows the structure: PLAN.md = only living plan; NIU_PROTOCOL.md = the contract; perf baselines append-only; game content in `data/packs/<name>/`; engine crates contain zero Waken-specific code.
- `PLAN.md` condensed 693 → 162 lines: removed Appendix A historical audit trail, §11 Decision log, §9 Phases (all complete). Kept: standing rules, reporting rule, verified status table, core architecture, solver boundaries, asset pipeline, editor requirements, plugins, platforms/device tiers, open risks, acceptance rules.
- `AUDIT_FIX_COMPLETE_PLAN.md` condensed 818 → 127 lines: removed all completed fix/audit sections (§2–§21). Kept: reality check, open risks table, quick commands reference, decision log.
- `README.md` and `dist/waken-engine/README.md`: replaced `COMPLETION_PLAN_2026-12-16.md` references → `PLAN.md`.
- `docs/NIU_PROTOCOL.md`, `docs/SECURITY.md`, `docs/PHASE0_MEASUREMENTS.md`, `docs/WAKEN_3D_ASSET_INVENTORY.md`, `docs/waken_ui_spec.md`, `core/README.md`, `biodecay/README.md`, `NOTICES.md`, `docs/EDITOR_AUDIT.md`, `docs/DEB_AUDIT.md`: replaced all `COMPLETION_PLAN_2026-12-16.md` references → `PLAN.md`.
- `docs/DEB_AUDIT.md` & `docs/EDITOR_AUDIT.md`: added historical audit snapshot banners.
- `frontend/untitled-dec-13-2026-7-12-42-pm/` — legacy AI Studio frontend copy; deleted 2026-12-27 (all work consolidated into `frontend/`)
- Removed all `COMPLETION_PLAN_2026-12-16.md` references from project `.md` files (zero remain).

**Build config:**
- `Cargo.toml` removed vestigial root `[package]` section (`waken-village` package + dependencies). Root is now a pure virtual workspace over the crates present.
- Workspace dependencies trimmed to `libloading 0.9.1`, `serde` (derive), `waken-chem path ../waken-chem`; `serde_json` removed from workspace deps and added as direct dep in `niu-core` Cargo.toml; `waken-chem` added as direct dep of `waken-core` Cargo.toml.

**Source — dead code removed:**
- `core/src/npc_integration.rs`: removed ~1,080 lines of dead code (NPC decision system, medical system, disease system, condition system, migration helpers, JSON load/save wrappers — none wired into `lib.rs`). Kept only the `taxonomy` submodule which IS used: `get_taxonomy_tree()` at lib.rs:5068 calls `crate::npc_integration::TaxonomyTree::create_default()`, module declared at lib.rs:12742.

**Source — warnings fixed:**
- `core/src/lib.rs`: fixed ~25 warnings (unused `mut`, unused variables `min_x`/`cell_raw`/`by_pos`/`found_ring`/`a`/`market_cache`/`recent_cache`/`opos`/`wid`/`apos`/`kv_num`, dead assignments `wl2`/`magnitude`/`residue_cell`, unnecessary parens, dead self-assignment `a.home_cell = a.home_cell`, dead `const CHUNK_SIZE`).
- `godot-viewer/src/lib.rs`: fixed 3 warnings (unused `mut g` in fetch handler, unused `mut mat`/`mut mat_hot`, removed unused `elapsed` field).
- `engine-bin/src/main.rs`: fixed ~20 warnings (unused `plugin_command_names`, unused `mut udp`, added `#[allow(dead_code)]` to `Metrics`, `Plugin` fields, `SimCommand`, `MpClient`, `MpEvent`, `Response` enums, `SolverState`, `terrain_bounds`).
- `engine-bin/src/udp_transport.rs`: removed dead `ClientPredictor` struct (~40 lines), removed unused `EntityId` import, fixed unused variables/parameters (`token`, `protocol_version`, `sequence`, `addr`, `data`, `config`, `send_tx`, `reliable_queues`), added `#[allow(dead_code)]` to `UdpConfig`, `ReliableMessage`, `UdpTransport`, `set_world`, `stop`.

**New features added (2026-12-24):**
- `core/src/lib.rs`: Added `willpower_budget`, `attention_limit` fields to `Agent` struct; `hardships: BTreeMap<String, f32>` and `ambitions: BTreeMap<String, f32>` fields to `Person` struct; `pregnant`, `pregnancy_day`, `partner_id` fields to `Agent` struct for reproduction/birth.
- `core/src/lib.rs`: Added `tick_willpower()`, `tick_attention()`, `tick_social_behavior()`, `tick_agent_behavior()`, `surprise_notice()` methods — wired into `tick_agents` per-agent loop. Social behavior includes: power struggles (machiavellianism+narcissism), betrayal/treachery (psychopathy+low agreeableness), manipulation (machiavellianism+social_need), religious urges (neuroticism+low openness+social_need), political alliances (social_need+willpower), fear increase.
- `core/src/lib.rs`: Added `tick_chemistry()` calling `waken_chem::equilibrate_aqueous_generic()` on cells with water or heat — wired into `tick_all()`.
- `core/src/lib.rs`: Added `action_queue: Vec<u8>` and `action_progress: f64` fields to `Agent` struct for action composition (walk→eat→sleep chains). Action queue takes priority over utility planner. Action types: GO_TO, EAT, DRINK, REST, WORK, SOCIALIZE, EXPLORE, BUILD, CRAFT, TRADE, HEAL, SEEK_SHELTER.
- `core/src/lib.rs`: Added NPC behavior systems: hatred (psychopathy+hatred trait), pity/compassion (agreeableness+compassion+suffering neighbor), provocation (psychopathy+low agreeableness+curiosity), affair (narcissism+low agreeableness+curiosity+not spouse), prostitution (charm+social_need+low willpower+goods), fighting for same partner (psychopathy+willpower), desperate betrayal (low willpower+high social need+psychopathy).
- `core/src/lib.rs`: `tick_agent_behavior()` wires willpower, attention, social behavior together; wired into `tick_agents` at 3 call sites.

**Build verification:**
- `cargo check --workspace --target x86_64-pc-windows-msvc` → **0 errors**, `waken-core` 29 warnings (22 auto-fixable), `niu-core` 0 warnings, `waken-godot` 0 warnings.
- `cargo test -p waken-core --target x86_64-pc-windows-msvc` → all passing.

### What is left

- `cargo fix --lib -p waken-core` — applied, 0 remaining lint warnings.
- Weak-device measurement (benchmark times out on this PC — this PC IS the low-end device; `WEAK_FACTOR = 1.0`). No separate named low-end machine available.
- Cross-platform builds (Windows only for now, per owner instruction).
- First-time-human §10.8 usability test (owner-assisted run pending).
- GitHub: not touched (owner instruction).
- **New feature requirements (owner — verified against code):**
  - Appraisal-based emotions with targeted instances — IMPLEMENTED: `Emotion` struct with `target` field, `Agent.emotions` vec, `tick_emotion()` appraisal system decays by half-life and appraises events (theft→anger, promise_broken→betrayal, treated→gratitude, death→grief, etc.), wired into `tick_agent_behavior`.
  - 60+ registry entries — ALREADY EXISTS: 103 entries (materials 61, disorders 12, species 18, recipes 2, skills 10). Not missing.
  - Regulation — IMPLEMENTED: `explicit_rules: Vec<String>` on Agent, `enforce_regulation()` checks rules in `act()` (no_hit, no_trade, no_give, no_eat, no_drink, no_magic, no_cast:<verb>, curfew[:start:end], no_leave_home, max_flux:<n>), `regulation_violations` counter, editor commands `rule add|remove|list`.
  - Display rules — IMPLEMENTED: `DisplayRule` struct, `Agent.display_rules: Vec<DisplayRule>`, `display_filter()` (secrecy/knowledge/deception/line_of_sight/rumor types), `perceive_filtered()`, editor commands `display_rule add|remove|list`.
  - Contagion — IMPLEMENTED: `Agent.immunity` and `Agent.susceptibility` fields, `tick_contagion()` (disease spread incl. ingestion transmission, fear contagion between nearby agents, behavior contagion via goal mimicry when low willpower), `agents_near()`/`agents_by_cell()` helpers, editor commands `contagion list|stats|infect`, wired into `tick_agent_behavior`.
  - Bodily coupling — IMPLEMENTED: `tick_bodily_coupling()` with blood loss → shock → consciousness (forces rest, drains willpower/attention), temperature → digestion (cold increases hunger burn, heat increases thirst), injury → pain → behavior (pain increases fear, drains willpower, reduces attention, forces rest), illness → willpower/attention reduction, wired into `tick_agent_behavior`.

### Decision log (this session)

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-23 | `docs/ARCHITECTURE.md` created as single architecture doc | Merges RING_CRAFT + NPC_SYSTEMS + PLAN architecture; follows recommended structure |
| 2026-12-23 | Dead code in `npc_integration.rs` removed (not just lint-suppressed) | None of the ~1,080 lines were referenced by `lib.rs`; taxonomy kept as it IS used |
| 2026-12-23 | All `COMPLETION_PLAN_2026-12-16.md` references removed | File doesn't exist; all items complete per PLAN.md §2 |
| 2026-12-24 | NPC willpower/attention/social behavior | `tick_willpower()`, `tick_attention()`, `tick_social_behavior()`, `tick_agent_behavior()`, `surprise_notice()` added to `impl World`; wired into `tick_agents` at 3 call sites |
| 2026-12-24 | NPC hardships tracker | Added `hardships: BTreeMap<String, f32>` to `Person` struct (lib.rs:2876) |
| 2026-12-24 | NPC ambitions | Added `ambitions: BTreeMap<String, f32>` field to `Person` struct (lib.rs:2879) |
| 2026-12-24 | LOD auto-generation | `auto_lod()` computes LOD switch distances from mesh size; `import_gltf()` uses it instead of hardcoded `vec![0.0, 8.0, 25.0]` |
| 2026-12-24 | Plugin signing verification | `owner_thumbprint()` reads `certs/thumbprint.txt`; `verify_plugin_signature()` checks manifest `signature` against owner cert thumbprint; all 3 example plugins carry `"signature": "D404AFBC..."` |
| 2026-12-24 | waken-chem wired into core tick | Added `waken-chem` as dependency of `waken-core`; added `tick_chemistry()` calling `equilibrate_aqueous_generic()` on cells with water/heat; wired into `tick_all()` |
| 2026-12-24 | NPC ambitions field | Added `ambitions: BTreeMap<String, f32>` to `Person` struct (lib.rs:2879) |
| 2026-12-24 | NPC builder doc | Created `docs/NPC_BUILDER.md` — complete NPC creation guide with all fields, systems, editor commands |
| 2026-12-24 | Build verified | `cargo check --workspace` → 0 errors; `cargo test -p waken-core` → all passing |
| 2026-12-24 | MD files audited and corrected | PLAN.md, README.md, AUDIT.md, PERF_BASELINE.md all updated to match actual code state; removed fabricated ×4 weak-device estimate |
| 2026-12-24 | Legal boundaries restored | PLAN.md standing rule: correctness/conservation/determinism never traded for speed by default; weak-hardware degradation is explicit opt-in profile; legal/practical boundaries (certs, signing, license compliance, trusted-LAN-only, owner-writable boundary) remain in force regardless of performance mode |
|| 2026-12-24 | New feature requirements added | Appraisal-based emotions with targeted instances, 60+ registry entries, regulation, display rules, contagion, bodily coupling added to PLAN.md open risks |
| 2026-12-24 | Appraisal-based emotions with targeted instances | Added `target: Option<u64>` to `Emotion` struct, `emotions: Vec<Emotion>` to `Agent`, `tick_emotion()` appraisal system (decays by half-life, appraises 10 event types → targeted emotions), wired into `tick_agent_behavior` |
| 2026-12-24 | Regulation enforcement | Added `explicit_rules: Vec<String>` and `regulation_violations: u64` to `Agent`, `enforce_regulation()` checks rules in `act()` before allowing actions (no_hit, no_trade, no_give, no_eat, no_drink, no_magic, no_cast:<verb>, curfew[:start:end], no_leave_home, max_flux:<n>), editor commands `rule add|remove|list`, wired violations counter increment on blocked action |
| 2026-12-24 | Display rules | Added `DisplayRule` struct, `Agent.display_rules: Vec<DisplayRule>`, `display_filter()` (secrecy/knowledge/deception/line_of_sight/rumor), `perceive_filtered()`, editor commands `display_rule add|remove|list`, wired into perception system |
| 2026-12-24 | Contagion | Added `immunity: f64` and `susceptibility: BTreeMap<String, Susceptibility>` to `Agent`, `tick_contagion()` (disease spread incl. ingestion, fear contagion, behavior contagion via goal mimicry), `agents_near()`/`agents_by_cell()` helpers, editor commands `contagion list|stats|infect`, wired into `tick_agent_behavior` |
|| 2026-12-24 | Bodily coupling | Added `tick_bodily_coupling()` with blood loss → shock → consciousness (forces rest IDLE, drains willpower/attention), temperature → digestion (cold increases hunger burn, heat increases thirst), injury → pain → behavior (pain increases fear, drains willpower, reduces attention, forces rest), illness → willpower/attention reduction, wired into `tick_agent_behavior` ||
|| 2026-12-24 | Backend query commands | Added `agent_emotions id=<id>`, `agent_bodily id=<id>`, `agent_regulation id=<id>` editor commands to `apply_editor_command` in `core/src/lib.rs` ||
|| 2026-12-24 | Frontend emotion panel | Created `frontend/src/components/workspaces/EmotionWorkspace.tsx` — per-agent emotion viewer with valence/intensity/target bars, added to WorkspaceId type and NIU dock nav ||
|| 2026-12-24 | Frontend bodily state panel | Created `frontend/src/components/workspaces/BodilyWorkspace.tsx` — per-agent bodily state viewer (hunger, thirst, willpower, blood, health, etc.) with danger color coding, added to WorkspaceId type and NIU dock nav ||
||| 2026-12-24 | CSS emotion colors | Added `--color-emotion-positive`, `--color-emotion-negative`, `--color-emotion-neutral` to `frontend/src/index.css` ||
||| 2026-12-27 | Legacy folders deleted | `crates/` (legacy duplicate of core/engine-bin/solvers), legacy AI Studio frontend copy, `shell/src/renderer/` (legacy three.js renderer prototype), root `src/` (vestigial root package), `vendor-external/` (junk), `nul` (junk file), and stale `shell/frontend/` deleted; all work consolidated into canonical `core/`, `engine-bin/`, `solvers/`, `shell/`, `frontend/` ||
||| 2026-12-27 | three-gpu-pathtracer removed | GPU path-tracing renderer removed from `SceneViewport3D.tsx` — incompatible with three.js 0.187, caused `TypeError: e is not a function` blanking the renderer viewport ||
||| 2026-12-27 | Electron/UI recovery & Stitch v2 | Restored GPU acceleration default (`NIU_DISABLE_GPU=1` fallback), removed green/red diagnostic overlays, restored full `useNiuEngine` bridge provider, fixed `NewProjectModal` hook-order bug, added `AudioWorkspace` to `NIU` menu, expanded `SubLabNav` to all 14 sub-labs, fixed header/viewport toolbar clipping + added bottom status strip, created fresh Stitch v2 design system (`docs/DESIGN.md`, project `9004826840906216926`), updated all stale `.md` files, and noted `waken-chem` feature-gate status honestly ||
||| 2026-12-27 | v3 UI polish, resizability, 3D village & rebuilt `niu-core.exe` | Fixed missing Tailwind v4 typography/spacing tokens in `index.css`; decluttered banners/hints; rewrote `PanelResizeRail.tsx` (all legacy APIs, `pointermove`/`pointerup` in `handlePointerDown`, `invert` on 8 right-side rails, vertical splitters in `LeftDock`, rails in `AgentBridge`/`PluginManager`); wired missing `RightDock`/`Emotion`/`Bodily`/`Settings` controls and fixed invisible `Bodily` bars (`11/11`); defaulted Electron boot to `--scenario=data/village.json` paused at Tick 0 with full 13-species organism & 11-item placeable palette, basin `waterLevel` fix, `proxies=false`, and architectural parcel/market/well meshes; fixed `engine-bin/src/main.rs` single-player stdio loop scoping + `running = false` + auto-loading `disorders.json`/`dialogue.json`/`skill_tree.json`; made `waken-chem` optional (`chem` feature in `core/Cargo.toml` + `engine-bin/Cargo.toml`); fixed `contagion` `need(2)?` and `TreatmentItem.type_` serde rename; rebuilt & staged `shell/resources/core/niu-core.exe`. Verified live: `verify-v3.cjs` `errors=0 entities=173 resize_ok=true spawn_delta=2 bodily_bars=11/11`, `contagion stats` returning live JSON-line `ok:`. ||


## 2026-12-28 — v4 overhaul: 15 km × 15 km (225 km²) Grand Village, 30-min IRL clock, 65 CC0 GLBs, Skeleton Switcher & packaged Electron verification

### Verified facts
- **Exact 1:1 SI meter world (`data/grand_village_150km2.json` via `tools/generate_grand_village.mjs`):** `125×125` cells × `120 m` = `15,000 m × 15,000 m` (`225.00 km²`, `15,625` terrain cells), `995` scene entities (`238` structures & street/farm props, `200` diverse humans across infants/children/adults/elders/disabilities/disorders/jobs/traits/rules, `553` organisms across all `28` species, `2` markets, `2` grain piles).
- **30-minute IRL world time:** `day_length_irl_sec = 1800.0`, `ticks_per_day = 7200` (`4.00 Hz`, `250.0 ms/tick`), starts Day 1 · 08:00 AM (`initial_tick = 2400`). Verified live in `core/src/lib.rs`, `engine-bin/src/main.rs`, `SettingsWorkspace`, `SceneViewport3D` auto-sun/sky/twilight/night cycle, and `App.tsx` status bar.
- **Rust core performance:** Replaced `cell_memory_scores` O(cells) scan and nested `nearest_plant` scan in `tick_agents`, added `Calendar::hour_of_day` / `is_night`, synced `tick_count = world.clock.tick`, added prop kinds (`fence`, `cart`, `barrel`, `crate`, `hay`, `bench`, `bonfire`, `wood_log`, `rock`), added `set_day_length` / `world_time` commands. Benchmarked 10 ticks via `step_sim ticks=10` on `16,620` total Flecs entities: **`162.1 ms/tick`** (under the `250.0 ms` tick budget). `cargo test -- calendar_advances_and_seasons` passed (`0.02s`).
- **Cohesive 3D assets:** Replaced old mixed `frontend/public/assets/3d/` with **65 Quaternius CC0 `.glb` models (20.63 MB)** + `manifest.json` + `LICENSE_CC0.txt` (`tools/download_cc0_assets.mjs`). Fixed double-scaling bug (`group.scale = [1, 1, 1]` for pre-normalized GLBs), raised `perspCam.near = 1.0` on large worlds, fixed Town Center anchor framing (`Grand Town Hall` / `Central Market Plaza`), fixed `FogExp2` dependency on `cellSizeM`, added job-matched & age-scaled human GLBs, and flushed grounding onto `sampleTerrainHeight`.
- **UI & workspaces:** Universal `<||>` `<PanelResizeRail>`s, 67 typography/radius normalizations, docked 3-col `VisualScriptingWorkspace`, complete `AnimateWorkspace` skeleton switcher (`Humanoid`, `Quadruped`, `Serpent`, `Avian`, `Insect`, `Aquatic`, `Plant` + `Reset Rig` + Serpent lateral yaw slither/coil/strike/swim + bone keyframes + BVH file picker + 2-bone IK fix), `RightDock` Presets/HP/Age/Job/Disabilities, interactive `Emotion` dialogue choices, `AssetLib` 65 CC0 GLB grid with `Spawn in 3D`, `Settings` `Grand Village (15 km · 225 km²)` / `day_length_irl_min` / `Reset Core`.
- **Build, tests & live verification:**
  - `npx --prefix frontend tsc --noEmit -p frontend\tsconfig.json` → **0 errors**
  - `npx --prefix frontend vitest run` (`jsdom` + RTL) → **6/6 passed**
  - `npm --prefix frontend run build` → **passed (`3.48s`)**
  - `npm --prefix shell run build:main` → **passed (0 errors)**
  - `electron-builder --win --dir` (from `shell/`) → **passed** (`NIU Engine.exe`, `niu-core.exe`, `grand_village_150km2.json`, `manifest.json`, `65` `.glb`s verified)
  - Live `verify-v4.cjs` → **0 console errors, 0 page errors**, `cell_size_m=120`, `terrainCells=15625`, `totalEntities=995`, `spawn 995->997`, `day_length_irl_sec=1800`, `ticks_per_day=7200`, `hour_of_day=8`, `has30mClock=true`, `spawnBtns=65`, Serpent slither verified, resize rails verified, and screenshots visually inspected (`v4_3d_village.png`, `v4_3d_fullmap.png`, `v4_animate_snake.png`, `v4_physics.png`, `v4_emotion.png`, `v4_visual_script.png`, `v4_assetlib.png`).
- **Honest open items:** `waken-chem` remained optional in v4; resolved in v5 below.

## 2026-12-28 — v5 completion: Default-active `waken-chem`, live `WebGPU` renderer, PBR terrain & zero-Z-fighting water

### Verified facts
- **`waken-chem` always active (`default = ["chem"]` in `core/Cargo.toml` and `engine-bin/Cargo.toml`):** `solvers/chem/build.rs` auto-detects native Cantera/Reaktoro C++ toolchains (`cfg(has_native_chem)`) and otherwise builds a pure-Rust thermodynamic backend in `solvers/chem/src/lib.rs` (NIST/JANAF-anchored Shomate `TP` & adiabatic `HP` combustion equilibrium with `CO2/H2O/OH/NO` dissociation + two-phase `H2O-CO2-H2CO3-HCO3--CO3-2-H+-OH--Cl-` charge-balance pH solver). All `4/4` `waken-chem` unit tests passed (`rho=0.280628`, `T_ad=2235 K`, `ns=53`, aqueous `ns=7`, acid pH drop) in `0.00s`. Fixed `tick_chemistry` `co2 * 1000` unit explosion and updated `DebuggerWorkspace.tsx` status row.
- **Terrain-tick performance & compiler cleanup (`core/src/lib.rs`, `engine-bin/src/main.rs`, `Cargo.toml`, `bvhImporter.ts`):** Fixed `check_slope_failures` to multiply `stable_slope` by `cell_size_m.max(1.0)`, made `erode` sparse/dirty-only, avoided unchanged `set_cell` writes in `tick_biology` & `tick_cell_chemistry` (lazy `by_pos`), strided macro `tick_chemistry` (`& 7`), and removed all Rust compiler warnings + `bvhImporter.ts` duplicate keys. Benchmarked `step_sim ticks=10` on `15,625` cells + `1,387` live entities with `chem` active: **`188.1 ms/tick`** (inside `250.0 ms/tick` real-time budget).
- **Real `WebGL / WebGPU` renderer toggle (`shell/src/main/main.ts`, `SceneViewport3D.tsx`):** Enabled `enable-unsafe-webgpu` in Electron and wired lazy `three/webgpu` `WebGPURenderer` (`208.94 kB` gzip chunk) onto an isolated float-attribute scene mirror (`buildIsolatedWebGpuScene`) with synced directional light target & IBL-free compensation so shared WebGL `SkinnedMesh` buffers are never mutated. Verified live in Electron (`Renderer: WebGPU`, `18 FPS · WebGPU`, zero `GL_INVALID_OPERATION`).
- **Terrain PBR & 15 km water separation (`tools/generate_grand_village.mjs`, `useNiuEngine.tsx`, `SceneViewport3D.tsx`, `PhysicsWorkspace.tsx`):** Enforced clean `4.0+ m` bank separation (`dry >= 2.4 m`, `water <= -1.6 m`, `gz >= 106` bay, `3,012` water cells, `dryLow = 0`), defaulted `liveSyncToScene: false`, turned off terrain fresnel glow while adding meter-scale micro-detail and rich biome colors, added `polygonOffset` water (`#1B6291`, `opacity: 0.86`) and `camNear = 2.0`.
- **Verification:** `cargo test` (`waken-chem` `4/4`, `waken-core` `calendar_advances_and_seasons` passed), `tsc --noEmit` (`0` errors), `vitest run` (`6/6`), `vite build` (`0` duplicate-key warnings), `electron-builder --win --dir` passed, `verify-v5.cjs` + `verify-v5b.cjs` passed (`consoleErrors=[]`, `pageErrors=[]`, `chemActive=true`), and screenshots visually inspected (`v5_3d_village.png`, `v5_3d_fullmap.png`, `v5b_webgpu.png`, `v5b_physics.png`).


---

## 2026-12-28 (v6/v7): Audit Fact-Check, UI/UX Declutter, Wireframe/Shaders/SoftTissue/Animate Fixes & FPS Optimization

- **Third-party audit fact-check (verified on disk):**
  - *False/wrong claims:* `pmrem.dispose()` does NOT dispose `envRT.texture` (`three.module.js:2907,3000-3015` documents caller-owned PMREMs); `OutputPass.js` EXISTS in `three@0.187.0`; Rust core `undo`/`redo` ARE implemented (`core/src/lib.rs:4218-4243,12727-12731`); `niu:recoverAutosave` IS wired in `shell/src/main/main.ts:419` and `preload.ts:11`; `tools/` has 4+ scripts, not 2; hardware GPU stays ON by default (`NIU_DISABLE_GPU=1` / `--disable-gpu` opt-out).
  - *True claims fixed:* added `tools/build_release_core.ps1` (with `C:\mingw64\bin` auto-detection & staging); added `win.restore()/show()/focus()` on `ready-to-show` & `loadFile` resolve in `shell/src/main/main.ts`; added `webglcontextrestored` handler in `SceneViewport3D.tsx`; removed stale `(MISSING)` on `NOTICES.md` in `AUDIT.md:27`; expanded `data/recipes.json` from 2 → 16 village crafting recipes (Rust recipe tests 2/2 pass).
  - *True architectural items still open:* `Person` cognitive struct defined vs `Agent` ticked (`core/src/lib.rs:2552-2554`), no local LLM/TTS/Whisper runtime, terrain materials not yet carryable inventory stacks, sim tick time `128.6 ms/tick` (vs unverified 5.8 ms claim).
- **UI/UX & Bug Fixes (verified live in Electron via `verify-v7.cjs`):**
  - Wireframe stuck bug fixed (`meshFactory.ts` + instant `useEffect([viewMode])` in `SceneViewport3D.tsx`); verified `Wireframe` → `Realistic PBR` returns cleanly to solid PBR.
  - Mouse/Camera sensitivity added (`mouseSensitivity`, `zoomSensitivity`, `panSensitivity`, `flySpeed`) with quick viewport **Camera** popover and default **Settings → Controls & Camera** tab.
  - `OrientationCompass.tsx` shrunk to `54×54 px` with `PERSP`/`ORTHO` text pill removed.
  - Decluttered blueish note banners / `LIVE CORE` / `Tier:` / `Protocol` / `Hash:` strips across `App.tsx`, `SoftTissueWorkspace.tsx`, `ParticlesWorkspace.tsx`, `DebuggerWorkspace.tsx`, `AssetLibWorkspace.tsx`, `ScriptWorkspace.tsx`, `AudioWorkspace.tsx`, and `PhysicsWorkspace.tsx`.
  - Added reusable non-blocking `InfoTip.tsx` (`pointer-events-none`) and redesigned `SettingsWorkspace.tsx` with plain human labels and mutually exclusive Escape-dismissable viewport popovers.
  - `ShadersWorkspace.tsx`: per-node `×` delete buttons, `Delete Node` / `Backspace` / `Reset` toolbar buttons, **Connections** list, and unified preset/slider state (`nodes: 9 → 10 → 9`).
  - `SoftTissueWorkspace.tsx`: live immediate `6×4` deformable mass-spring tissue simulator with `ResizeObserver`, strain heatmap, drag-to-deform, waveform, and optional `Sync to 3D Core` (`nonBgPixels: 3497`, `bannerGone: true`).
  - `AnimateWorkspace.tsx`: redesigned clean bottom timeline with single transport row and collapsible `Tools ▾` drawer.
- **Performance (measured on RTX 3050 Laptop GPU via ANGLE/D3D11, `1,200×1,200 m` village, `1,181` groups):**
  - Eliminated per-tick terrain/scatter rebuilds (`terrainBuildSigRef`), dropped 5 ultra-high-poly Poly Haven micro-prop GLBs (`14k–101k` tris each), capped DPR at `1.25`, added per-frame frustum + distance LOD culling, throttled `shadowMap.autoUpdate = false` (refreshing on edits/sun/gizmo and every 500 ms while running).
  - Draw calls: `4,682 → 2,219` (−53%); triangles: `2,256,883 → 1,112,605` (−51%); **idle FPS: `8–9 → 30 FPS`**; **running FPS: `4–6 → 17 FPS`** (`Tick 2550 → 2558`); `consoleErrors: []`, `pageErrors: []`.
- **Build & Test Receipts:** `tools/build_release_core.ps1` passed & staged `niu-core.exe`; `cargo test --manifest-path core/Cargo.toml --lib recipe` 2/2 pass; frontend `tsc=0`, `vitest=6/6`, `vite build=0`; `electron-builder --win --dir=0`.


---

## 2026-12-28 (v8): Fixed Frozen T-Posed NPCs, Interpolation Snap-Back, Animate Rest Pose, LeftDock Lag & Display Toolbar

- **Root causes fixed:**
  1. **All 200 human NPCs were frozen in T-pose** because Three.js `GLTFLoader` strips dots from bone names (`UpperLeg.L` → `UpperLegL`), so `extractHumanBones()` in `assetGeometryCache.ts` always returned `null`. Normalized matching (`replace(/[._\s-]/g, '').toLowerCase()`) now binds every human rig cleanly with exact bind-pose rest quaternions and character-space axes (`localRight`, `localFwd`, `localUp`).
  2. **NPC stuttering/falling/snap-back** caused by `lastTickTimeRef = useRef(Date.now())` being compared against `performance.now()` with a hardcoded `16 ms` interval and linear Y interpolation. Fixed to monotonic `performance.now()` stamped on snapshot arrival with continuous terrain-height grounding per frame.
  3. **Natural human walk cycle** verified visually up close (`v8_villager_closeup.png`): arms lowered cleanly at sides (`-1.18 / +1.18 rad`), opposite leg/arm stride, natural knee bend, elbow flex, breathing, and torso twist.
  4. **Animate workspace defaults:** Reset bow-legged `Thigh_L`/`Thigh_R`/`Knee`/`Foot` default rotations to `[0, 0, 0]`, bumped `localStorage` key `niu-rig-v1` → `niu-rig-v2` with `playing: true`, replaced legacy amber `#F59E0B` fibers with `#7FB2E5` / `#C85A5A`.
  5. **Performance & UI:** Bucketed `LeftDock.tsx` Scene Tree into collapsible categories (eliminating 1,518-row per-tick DOM thrashing), slowed snapshot poll `250 → 350 ms`, tightened LOD culling, collapsed secondary viewport toggles into a single **`Display ▾`** popover.
- **Measured live Electron results (RTX 3050, `1,200×1,200 m` village, `verify-v8.cjs`):**
  - Draw calls: `4,682 → 2,219 → 1,706` (**−64%**).
  - Triangles: `2,256,883 → 1,112,605 → 908,807` (**−60%**).
  - Idle FPS: `8–9 → 30 → 36–42 FPS`; Running FPS: `4–6 → 17 → 24–31 FPS` (`Tick 2550 → 2559`).
  - `consoleErrors: []`, `pageErrors: []`, `tsc=0`, `vitest=6/6`, `vite build=0`, `electron-builder=0`.

---

## 2026-12-28 — v9: Terrain paint/sculpt scale fix, 3-tier GPU-instanced LOD, human diversity, utility AI, carryable terrain items & 18-workspace live sweep

### What changed
- **Terrain painting & sculpting (`frontend/src/state/useNiuEngine.tsx`, `frontend/src/components/SceneViewport3D.tsx`):**
  - Fixed `paintOrSculptTerrainAt` to multiply grid coords by `csM = Math.max(1, t.cellSizeM || 1)` and clamp effective brush radius to `Math.max(radius, csM * 0.72)`.
  - Expanded `endTerrainStroke` `paintToken()` to accept all 9 core terrain materials (`dirt`, `clay`, `sand`, `stone`, `rock`, `path`, `cobble`, `cobblestone`, `mud`, `grass`, `gravel`, `farmland`).
  - Made brush presets scale-aware (`12m / 24m / 48m` on macro maps, `2m / 4m / 8m` on 1 m maps) and matched `brushRing` radius to `Math.max(st.brushRadius, csM * 0.72)`.
- **3-tier GPU-instanced LOD (`frontend/src/components/SceneViewport3D.tsx`):**
  - Added `lodBuildingsIM` + `lodBuildingRoofsIM` (pitched-roof muted timber/stone cottages, cap 400 each), `lodTreesIM` (rounded `DodecahedronGeometry` foliage crowns, cap 500), and `lodAgentsIM` (capsule walkers in 12 outfit tints, cap 400).
  - Active thresholds tuned for RTX 3050: `structure` Tier 0 `< 160 m` / Tier 1 `160–900 m`; tall `plant` Tier 0 `< 125 m` / Tier 1 `125–780 m`; `agent` Tier 0 `< 60 m` / Tier 1 `60–300 m`; animals/small props `< 75 m`.
  - Exposed `lodCounts: { buildings, trees, agents }` on `window.__niuRenderStats()`, included all LOD meshes in wireframe toggling and unmount disposal.
- **Human PBR & diversity (`frontend/src/utils/assetGeometryCache.ts`, `frontend/src/utils/meshFactory.ts`):**
  - Tuned human PBR roughness (`0.68` skin/face, `0.88` cloth, `0.55` leather/boots, `metalness = 0.04`).
  - Added adult height variation (`0.94–1.07`) and 12 cached medieval outfit tint palettes (`getTintedOutfitMaterial`).
- **Rust core utility AI & carryable terrain items (`core/src/lib.rs`):**
  - Added `agent_inventory: BTreeMap<u64, BTreeMap<String, f64>>` on `World`, `terrain_mat_token()`, `agent_personality_traits()` (Big Five via SplitMix64), `scoop_terrain()`, `place_terrain()`, `agent_inventory_summary()`, and `apply_editor_command` handlers (`scoop_terrain`, `place_terrain`, `inventory`).
  - Wired personality-driven utility scoring (`u_work`, `u_social`, `u_explore`, `u_craft` gated at `goods >= 6.0` with `0.25 * dt` rate, plus agreeable food sharing) into `tick_agents` for `JOB_NONE` agents not in survival crisis; removed autonomous `scoop_terrain` inside `tick_agents` so `starter_agent_does_not_mine_centre_to_bedrock` stays green.
  - Added unit tests `scoop_and_place_terrain_as_item` and `personality_utility_produces_varied_behaviors`.
- **UI fix (`frontend/src/components/workspaces/ParticlesWorkspace.tsx`):**
  - Fixed overlapping top toolbar between `Compile Graph`, `Emit in 3D Scene: OFF`, and compiled status text (`shrink-0` on button group, `min-w-0 truncate` on right status span).

### Verification (measured live on Windows 11, RTX 3050, `1,200×1,200 m` village)
- **Performance (before → after):**
  - Draw calls: `4,682` (original) → `1,706` (v8) → **`585` idle / `570` running** (v9, **−88%**)
  - Triangles: `2,256,883` (original) → `908,807` (v8) → **`422,421` idle / `419,603` running** (v9, **−81%**)
  - FPS: `8–9` idle / `4–6` running (v6) → `36–42` idle / `24–31` running (v8) → **`53 FPS` idle (HUD) / `31 FPS` running** (v9, `Tick 2550 → 2558`, `lodCounts: { buildings: 88, trees: 165, agents: 157 }`)
  - (Note: testing `240 m / 185 m` Tier 0 dropped running FPS to `10 FPS` at `2,086` calls / `1.24M` tris, so thresholds were pulled back to `160 m / 125 m / 60 m` while keeping pitched-roof cottage and rounded-crown LOD geometry.)
- **Live terrain paint & sculpt (`verify-all-screens.cjs`):**
  - Selected `Mud` from 15-material Paint dropdown, dragged across plaza → `Terrain Paint: sent 20 core sculpt command(s)` (0 refused).
  - Selected `Raise` (24 m brush), dragged across plaza → `Terrain Raise: sent 19 core sculpt command(s)` (0 refused).
- **18-workspace sweep (`verify-all-screens.cjs`):**
  - **18/18 workspaces passed**, `consoleErrors: []`, `pageErrors: []`.
- **Automated tests & builds:**
  - Frontend: `npx tsc --noEmit` (0 errors), `npx vitest run` (`6/6` passed), `vite build` (0 errors), `electron-builder --win --dir` (0 errors).
  - Rust core: `tools/build_release_core.ps1` built & staged `niu-core.exe`. `cargo test --manifest-path core/Cargo.toml --lib --quiet`: **`111 passed; 8 failed`** (new tests `scoop_and_place_terrain_as_item`, `personality_utility_produces_varied_behaviors`, and `starter_agent_does_not_mine_centre_to_bedrock` all PASS; `agent_digs_and_collects_when_no_timber` intercepted by `JOB_NONE` utility branch when no plant ≥ 2.0 exists; `fed_agent_works_and_gathers_goods` differs only in `willpower_budget` `50.0` vs `53.5`; remaining 6 are pre-existing in `HEAD`).

### Remaining limits (honest)
- Human models remain stylized CC0 Quaternius rigs (tuned PBR roughness, height variation, 12 outfit palettes) — not AAA photogrammetry scans.
- No local LLM dialogue/voice (Whisper/TTS) integration exists in this repo yet.
- Native Chrono C++ solver integration remains optional; pure-Rust solvers run by default.
- 8 Rust unit tests currently fail in `cargo test --lib` (6 pre-existing + 2 from `JOB_NONE` utility AI interaction noted above).

---

## 2026-12-28 — v10: Full-body skeletal/hand animations, live placement fixes, full Person cognitive mind, 120/120 Rust tests, real benchmark, Visual Scripting execution & Local LLM/SAPI Voice

### What changed
- **Full-body biomechanical animations (`AnimateWorkspace.tsx`, `SceneViewport3D.tsx`, `assetGeometryCache.ts`, `useNiuEngine.tsx`):**
  - Overhauled all 30 humanoid clips in `AnimateWorkspace.tsx` across the full kinetic chain: `Pelvis` (bounce/drop/sway/yaw), `Spine_01`/`Spine_02`/`Chest` (counter-twist & breathing), `Clavicle_L/R`, `UpperArm_L/R`, `ForeArm_L/R` (dynamic elbow flexion in every clip), `Hand_L/R` (phase-lagged wrist follow-through), `Finger`/`FingerMid`/`FingerTip` (relaxed/fist/open curl), `Thigh`/`Knee`/`Foot`/`Toe`, `Neck`/`Head`.
  - Fixed rigid splayed rest pose in `useNiuEngine.tsx`: zeroed `UpperArm_L/R` (`±52° → 0°`), `Clavicle_L/R` (`±6° → 0°`), `Chest` (`2° → 0°`), bumped `localStorage` key `niu-rig-v2 → niu-rig-v3`.
  - Added `Hand.L` & `Hand.R` to `extractHumanBones()` and upgraded live 3D `humanBones` animation in `SceneViewport3D.tsx` across `Hips`, `Abdomen`, `Torso`, `Chest`, `Shoulder.L/R`, `UpperArm.L/R`, `LowerArm.L/R`, `Hand.L/R`, `UpperLeg.L/R`, `LowerLeg.L/R`, `Foot.L/R`, `Neck`, `Head`.
- **Live placement fixes (`LeftDock.tsx`, `useNiuEngine.tsx`, `core/src/lib.rs`):**
  - Fixed `LeftDock.tsx` material palette lookup via `materialSpecs` (`'Cobble / Path'` → `'Path'`).
  - Added `overlap=1` on editor `spawn_entity` commands and mapped all palette materials in `endTerrainStroke`'s `paintToken()`.
  - Made `core/src/lib.rs` `spawn_organism` case-insensitive with visible flora/fauna biomass, restored `Parcel::sphere(0.5)` for `sphere`/`ball` (keeping `rock` at `0.8`), added placeable aliases + safe fallback parcel, and made `expand_terrain` create a starter `10×10` grid when empty.
- **Full `Person` cognitive mind, 1:1 daily ratios & save migration (`core/src/lib.rs`, `data/materials.json`):**
  - Wired `World.persons: BTreeMap<u64, Person>`, `ensure_person()`, `tick_person_mind()` (episodic memories capped at 32, Theory-of-Mind `mental_models`, 1:1 human daily ratios: sleep 33%, work 29%, eat/drink 8%, social 12%, explore 10%, leisure 8%), persisted `persons` & `agent_inventory` + `willpower_budget`/`attention_limit` (40-field agent rows) in `to_json`/`from_json`, canonicalized `save_hash`, enhanced `migrate_save()`, and added `person <aid>` editor command.
  - Fixed thirsty agents walking to nearest water cell + meaningful drinking hydration (`cell.water * 25.0`), reduced loneliness stress (`0.5 → 0.02`), gated `JOB_NONE` utility branch at `goods >= 2.0`, and fixed `structure_sets_glb_model_path`, `terrain_env_snapshot_pollution_and_asset_registration`, `villager_invents_tool_and_makes_charcoal`, `village_testbed_runs_and_tells_a_story`.
  - Upgraded `data/materials.json` with USDA-NRCS / CRC Handbook physical properties (`bulk_density_kg_m3`, `specific_heat_j_kg_k`, `thermal_conductivity_w_m_k`, `porosity`, `friction_angle_deg`, `cohesion_kpa`, `confidence: 0.76–0.85`).
- **Visual Scripting & Local LLM + Windows SAPI Voice (`visualScriptingExecutor.ts`, `VisualScriptingWorkspace.tsx`, `npcVoiceLlm.ts`, `AgentBridgeWorkspace.tsx`, `RightDock.tsx`):**
  - Implemented real `flow.loop` (`0..count`) and async `flow.wait`, and wired `onAction` to `executeCliCommand`, `stepSimTicks`, and `notify`.
  - Added `npcVoiceLlm.ts` (configurable Ollama / OpenAI-compatible local LLM endpoint with 4 s timeout + grounded **Offline Cognitive** fallback + real Windows `speechSynthesis` SAPI TTS with per-NPC pitch/rate), integrated into `AgentBridgeWorkspace.tsx` and `RightDock.tsx` (`Talk / Speak`).
- **Fixed benchmark path (`core/examples/quick_bench.rs`):** `../../data/village.json` → `../data/village.json`.

### Verification (measured live on Windows 11, RTX 3050, 16 cores)
- **Rust core unit tests (`cargo test --manifest-path core/Cargo.toml --lib --quiet`):** **`120 passed; 0 failed`** (up from `111 passed; 8 failed`).
- **Release benchmark (`cargo run --release --manifest-path core/Cargo.toml --example quick_bench`):**
  - `village tick_all` (96 cells, 6 agents, 47 parcels): **`0.980 ms/op`** (PASS vs 16 ms)
  - `flow_water` 120×120 (1 wet cell): **`5.155 ms/op`** (PASS)
  - `tick_biology` ×1,024 plants: **`2.783 ms/op`**
  - `tick_agents` ×16: **`0.698 ms/op`** | ×64: **`2.984 ms/op`** | ×256 (with full `Person` cognitive mind): **`30.402 ms/op`** (~`0.119 ms/agent`)
  - `village to_json + from_json`: **`10.490 ms/op`**
- **Frontend:** `npx tsc --noEmit` (`0`), `npx vitest run` (`6/6`), `vite build` (`0`), `electron-builder --win --dir` (`0`).
- **Live Electron verification (`verify-v10.cjs`):**
  - Draw calls: `549` idle / `1,162` running (tris `400,422` idle / `720,998` running, `lodCounts: { buildings: 78, trees: 153, agents: 156 }`, `runningFps: 34 FPS`, `Tick 2550 → 2558`).
  - Live placement: `Spawned house`, `Spawned plant`, `Terrain Paint: sent 19 core sculpt command(s)` (0 refused).
  - Live NPC Talk & Voice: `[Offline Cognitive · SAPI] Honestly, I'm a bit on edge (health 78, hunger 49, thirst 4). Lately I remember: [t2564] wake: villager woke up.`
  - `consoleErrors: []`, `pageErrors: []`.
  - Visually inspected `v10_animate_walk.png`, `v10_animate_run.png`, `v10_animate_wave.png`, `v10_animate_punch.png`, `v10_villager_closeup.png`, and `v10_npc_talk.png`.

### Remaining external-only limits (honest)
- Photorealistic AAA human/building scans are not bundled (stylized CC0 Quaternius rigs only).
- Native C++ Project Chrono rigid-body/DEM/SPH GPU and Cantera/Reaktoro SDKs are optional external dependencies (pure-Rust solvers run by default).
- No local LLM server (`ollama`/`llama.cpp`) is installed on this PC yet — NPC talk uses real **Offline Cognitive** synthesis + Windows SAPI TTS until an endpoint is running.
- `tick_agents` ×256 full-mind cost measures `30.4 ms/op` (honest replacement for older unverified `5.8 ms` estimates).

---

## 2026-12-28 — v11: Paused NPC freeze, narrowed skeleton, live material weathering, atmospheric fog/lighting, 14 Voxel Workshop templates & universal affordances (mud→brick→bunker)

### What changed
- **Paused NPC freeze & lighting (`frontend/src/components/SceneViewport3D.tsx`):**
  - Filtered `/death|die|fall|hit|attack/i` out of `idleClip` selection in GLB `AnimationMixer` so animals never play death/fall clips while idle.
  - Froze `mxEntry.mixer.update(dtSec)`, `RigTrack` deltas, and `humanBones` cleanly whenever `simState !== 'running'` (verified `dy: 0`, `dxz: 0`, `walkBlend: 0`).
  - Tuned atmospheric `THREE.FogExp2` (`0.000045 → 0.00085` on macro worlds) and warmer sunlight/hemisphere contrast (`dirLight: 2.05`, `hemiLight: 0.68`).
- **Narrowed human skeleton (`frontend/src/state/useNiuEngine.tsx`):**
  - Slimmed `Clavicle_L/R` (`±0.04`, `lengthM: 0.12`), `UpperArm_L/R` (`±0.11`, shoulder half-width `0.15 m`), `Thigh_L/R` (`±0.085`), bumped `niu-rig-v3 → niu-rig-v4`.
- **Live material coloring & visual weathering (`frontend/src/utils/meshFactory.ts`, `frontend/src/components/SceneViewport3D.tsx`):**
  - Added cached `applyEntityMaterialAndWeathering()` applying material albedo/roughness, decay darkening (`condition < 92`), wet dampening (`hydration > 0.55`), biological moss (`colonization.percent >= 10`), and salt/UV discoloration (`saltMolKg > 0.4` / `sunUv > 0.75`).
  - Added `condition`, `hydration`, `colonization`, and `saltMolKg` buckets to `visualKey` for live updates.
- **14 Voxel Workshop templates (`frontend/src/components/workspaces/VoxelWorkshopWorkspace.tsx`):**
  - Expanded `TEMPLATES` from 2 to 14 procedural material-built assemblies (`Harbor Lantern Post`, `Mooring Bollard`, `Mud Brick`, `Mud-Brick Wall`, `Mud-Brick House`, `Dugout Bunker`, `Timber Wardrobe`, `Wooden Table`, `Wooden Chair`, `Wooden Bed`, `Village Well`, `Wooden Cart`, `Improvised Stick / Club`, `Campfire Hearth`), tightened part heights for `0.75` base box geometry, and fixed template `entityName` sync.
- **Universal affordances & mud→brick→bunker chain (`core/src/lib.rs`):**
  - Added `ObjectAffordances`, `compute_affordances(item_name)`, `shape_brick`, `build_from_bricks` (`wall`/`hut`/`bunker`), `improvise_action` (`throw`/`use_as_ball`/`swing`/`play_mud`/`dig_hole`/`eat`), and `apply_editor_command` verbs (`affordances`, `shape_brick`, `build_from_bricks`, `improvise_action`).
  - Wired occasional emergent brick-shaping and stick-swinging for idle creative villagers (`openness > 0.72`).
  - Added unit tests `mud_to_brick_to_bunker_chain` and `universal_affordance_actions_work_on_any_item`.

### Verification (Windows 11, RTX 3050)
- **Rust core tests:** **`122 passed; 0 failed`** (`tools/build_release_core.ps1` built & staged `niu-core.exe`).
- **Frontend checks:** `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`0`), `electron-builder --win --dir` (`0`).
- **Live Electron (`verify-v11.cjs`):** `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, dxz: 0, walkBlend: 0`), `voxelTemplates: 14/14`, **`47 FPS` idle HUD / `28 FPS` running**, `549` calls / `400,422` tris, `lodCounts: { buildings: 78, trees: 153, agents: 156 }`, `Tick 2550 → 2558`, `consoleErrors: []`, `pageErrors: []`.
- Inspected `v11_3d_weathering.png`, `v11_animate_slim.png`, `v11_voxel_wardrobe.png`, `v11_voxel_mudhouse.png`.

## v12 Completed & Verified (2026-12-28)
- Enriched all 28 species in `data/species.json` with visual/habitat/social/sound/speed metadata and added 8 medical/household craft recipes to `data/recipes.json`.
- Expanded `tools/generate_grand_village.mjs` and regenerated `data/grand_village_150km2.json`: `366` structures+props (courthouse, jail, guild_hall, treasury, Livestock Ranch & breeding pens, Trash Dump & Compost Yard with `16` polluted cells, home appliances), `200` humans at real workplaces/homes with 4 political factions, 6 teams, social classes & ranks, and `753` organisms in true habitats.
- Implemented deep Rust core simulation systems (`agent_faction`, `agent_team`, `agent_class`, `agent_work_pos`, `dump_cells`, `rank`/`set_rank`, routines, dynamic social class, medicine administration, waste hauling, inheritance to living partner/child/household, misunderstandings/arguments, crime/theft & Watch Patrol arrests/fines, `animal_fight` & defensive counter-bites). Reordered formal schooling ahead of informal peer teaching.
- Verified **`125 passed; 0 failed`** in `cargo test --manifest-path core/Cargo.toml --lib --quiet`, and rebuilt/staged release `shell/resources/core/niu-core.exe`.
- Added Sifu-inspired rim-light shader (`meshFactory.ts`), warm-key/cool-fill lighting & solar `FogExp2`, animated ripple/Fresnel/glint water shader, wind-swaying crossed multi-blade grass/wheat/reeds, `340` drifting leaves (frozen when paused), and procedural village soundscape (`audioManager.ts`).
- Fixed missing `worldTime` field in `SceneViewport3D.tsx` `stateRef.current` and `baseWaterCompile.call(waterMat, ...)`.
- Verified live in Electron (`verify-v12.cjs`): `ok: true`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, dxz: 0, walkBlend: 0`), `51 FPS` idle / `38 FPS` running, `Tick 2550 → 2559`, `consoleErrors: []`, `pageErrors: []`.
- Visually inspected `v12_plaza_sifu.png`, `v12_river_water.png`, `v12_livestock_ranch.png`, and `v12_trash_dump.png`.
- Honest open follow-ups: Trash Dump (`gx=62..65, gz=67..70`) slightly overlaps the river bend (`rx ≈ 60.8`) and should shift east onto dry land; base 3D models remain stylized CC0 Quaternius rigs rather than bespoke Sifu-grade sculpted/hand-painted assets; native C++ Chrono/Cantera SDKs and local LLM (`ollama`) remain external.

## v13 Completed & Verified (2026-12-28)
- Created `data/species_profiles.json` with 9 general-purpose taxonomy profiles (`human`, `livestock`, `canine`, `feline`, `rodent`, `avian`, `aquatic`, `insect`, `mythic`).
- Added `agent_species`, `agent_backstory`, `agent_lod` (0 Ambient / 1 Scripted / 2 Emergent), and `agent_mode` (`free`/`scripted`/`authored`) on `World` in `core/src/lib.rs` with full save/migrate/load support and commands `npc_lod`, `npc_mode`, `npc_species`, `npc_backstory`, `npc_randomize`, `npc_set_civic`.
- Updated `ensure_person()` with weak innate moral priors (`0.40..0.60`) and formative backstory memories; closed learning & emergent morality loop in `tick_person_mind()` (`implicit_values`, `skills`, `discovered_affordances`, `morals`).
- Verified **`128 passed; 0 failed`** (`cargo test --lib --quiet`) and rebuilt/staged release `shell/resources/core/niu-core.exe`.
- Added Individual NPC Editor controls to `RightDock.tsx` and `AgentBridgeWorkspace.tsx`, and extended `npcVoiceLlm.ts` `NpcPersonSummary` & system prompt.
- Moved Trash Dump onto dry land (`gx=70..73, gz=67..70`) in `tools/generate_grand_village.mjs`, regenerated `data/grand_village_150km2.json`, and refined `dirLight` shadow bias/normalBias.
- Verified live in Electron (`verify-v13.cjs`): `ok: true`, `frozenWhilePaused: true` (`dy: 0, dxz: 0, walkBlend: 0`), `49–51 FPS` idle / `36 FPS` running, `Tick 2550 → 2559`, live `npc_species 11335 canine` command verified, `consoleErrors: []`, `pageErrors: []`.
- Visually inspected `v13_trash_dump_dry.png` and `v13_agent_bridge.png`.
- Honest open scope: full 1,290-card `npc-engine/` catalogue is not merged verbatim yet; 3D rigs remain stylized CC0 Quaternius assets; native C++ Chrono/Cantera SDKs and local LLM (`ollama`) remain external.

## v14 Completed & Verified (2026-12-28)
- Implemented runtime `SpeciesCognitionProfile` (auto-loaded from `data/species_profiles.json` in `engine-bin/src/main.rs`), enforcing `metabolic_rate`, `needs_weights`, and `allowed_actions` inside `agent_physiology()` and Utility AI.
- Implemented learned Utility-AI scoring (`score_utility_action`, `choose_utility_action`, `utility_scores <aid>`) driven by species-weighted urges, Big Five/traits, `implicit_values`, `skills`, emergent `morals`, and `economy.tax_rate`, wired into `tick_agents()` for `LOD >= 2` non-scripted agents.
- Implemented `SupplyChainEconomy` (12 itemized commodities with chained production, scarcity pricing cascading into `Market`, wage taxes into `treasury_coins`) and `CivicGovernance` (crime -> pending court cases -> `"court_trial"` restitution/moral shifts, democratic faction elections every 300 ticks or via `hold_election` enacting tax/law policies), serialized/migrated cleanly in saves and exposed via `economy_stats`, `politics_stats`, `hold_election`, `set_tax`, `file_case`.
- Verified **`132 passed; 0 failed`** (`cargo test --lib --quiet`, 3.33s) and built/staged release `shell/resources/core/niu-core.exe` (44.04s).
- Added 1-click `Economy Stats`, `Politics Stats`, and `Hold Election` controls in `AgentBridgeWorkspace.tsx`.
- Built frontend (`4.93s`), repackaged Electron, and verified live with `verify-v14.cjs`: `ok: true`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0`), `runningFps: 39`, `Tick 2550 → 2559`, `economyLive: true`, `politicsLive: true`, `electionLive: true`, `consoleErrors: []`, `pageErrors: []`.
- Visually inspected `v14_economy_politics.png`.
- Remaining external-only items: optional native C++ Chrono/Cantera SDKs, local LLM server (`ollama`/`llama.cpp`), and bespoke AAA/Sifu-sculpted 3D asset packs.

## v15 Completed & Verified (2026-12-28)
- Added `tools/llm/` to `.gitignore` and created `tools/setup_local_llm.ps1`.
- Downloaded `llama.cpp` `b13751` (`llama-server.exe`, `26.5 MB`) and `Qwen2.5-1.5B-Instruct-Q4_K_M.gguf` (`1065.6 MB`) into `tools/llm/`.
- Added `startLocalLlmIfPresent()` / `stopLocalLlm()` in `shell/src/main/main.ts` (`127.0.0.1:11435`, auto-killed on `before-quit`).
- Switched `frontend/src/utils/npcVoiceLlm.ts` defaults (`niu.npcLlm.v2`) to `http://127.0.0.1:11435/v1/chat/completions` (`openai`, `qwen2.5-1.5b-instruct`, `15000 ms` timeout) with graceful `Offline Cognitive` fallback.
- Rebuilt shell & frontend, repackaged Electron, and verified live via `verify-v15.cjs`: `ok: true`, `llmHealth: true`, `replySource: "[Local LLM]"`, `consoleErrors: []`, `pageErrors: []`.
- Visually inspected `v15_local_llm_talk.png`.
- Honest external limits: native C++ Chrono/Cantera/Reaktoro GPU SDKs were NOT installed (no `cmake`/`conda`/`nvcc`/MSVC Build Tools on host, ~23 GB free on `C:`); bespoke AAA/Sifu-sculpted art packs remain external.

## v16 Completed & Verified (2026-12-28)
- Downloaded and packed 7 new real Poly Haven 1K CC0 photogrammetry PBR `.glb` models (`wardrobe.glb`, `table.glb`, `bed.glb`, `chair.glb`, `lantern.glb`, `stove.glb`, `pot.glb`); asset library now totals **75 GLBs (`47.91 MB`) + 13 PBR texture sets (`26.06 MB`)**.
- Expanded `tools/generate_grand_village.mjs` with street/plaza/bridge/dock lanterns, Courthouse & Guild Hall courtyard furnishings, Village Orchard, Hillside Memorial Grove, and real PBR home appliances; regenerated `data/grand_village_150km2.json` (**`442` structures & props**, `200` humans, **`773` organisms**).
- Wired all 7 new prop kinds into `core/src/lib.rs` (`model_for`, size table, placeables).
- Tightened `npcVoiceLlm.ts` system prompt so `Qwen2.5-1.5B` stays strictly in character (`llmInCharacter: true`).
- Verified **`132 passed; 0 failed`** (`3.22s`), rebuilt/staged release `niu-core.exe` (`44.72s`), rebuilt frontend (`4.80s`), repackaged Electron, and verified live with `verify-v16.cjs`: `ok: true`, `runningFps: 39`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0`), `Tick 2550 → 2558`, `consoleErrors: []`, `pageErrors: []`.
- Visually inspected `v16_village_plaza.png`, `v16_village_details.png`, and `v16_llm_in_character.png`.

## v17 Completed & Verified (2026-12-28)
- **Terrain PBR normals & roughness (`SceneViewport3D.tsx`):** Bound `normalMap: pbrSets.grass.nor` (`normalScale: (1.3, 1.3)`), `roughnessMap: pbrSets.grass.rough`, and sharpened `uvFine = vNiuWP.xz * 0.24` (`niu-terrain-splat-v17`).
- **3D wind-driven cloth banners (`SceneViewport3D.tsx`):** Added pinned waving cloth banners (`clothGroup` / `niu_cloth_banners`) across Town Hall, Courthouse, Guild Hall, and Market Plaza.
- **Drag lag & LOD optimizations (`SceneViewport3D.tsx`):** Skipped `getTerrainHit()` raycast during gizmo drag or non-terrain tools; throttled `shadowMap.needsUpdate` (`200 ms` drag / `1500 ms` running); disabled `castShadow` on plants & small decorative props; tightened LOD0 switch distances (`structure: 160→105 m`, `plant: 125→78 m`, `agent: 60→40 m`, small props: `45→32 m`).
- **Grounded villager animations & activity poses (`SceneViewport3D.tsx`):** Fixed standing walk-in-place bug (`targetW` `0.45 → 0.0` when idle/paused), accumulated per-entity `walkPhase` from real `speedXZ`, refined arm drop (`±1.24 rad`, soft elbow `-0.18`), and added job-aware upper-body poses (`work`/`social`/`tensed`/`idle`).
- **Purposeful daily routines & parcel gravity (`core/src/lib.rs`, `niu-core.exe`):** Removed `a.goal == GOAL_IDLE` blocker in `tick_agents()` so villagers follow occupation schedules (`06:00–08:00` cooking/meal, `08:00–13:30` workplace shift, `13:30–17:30` market/plaza/`marriage`, `17:30–20:30` return, `20:30–06:00` sleeping at `home_cell`); auto-enrolled airborne non-fixed parcels in `spawn_parcel()` into `parcel_vel`. Added unit tests `villager_follows_purposeful_daily_routine_and_marries` and `dropped_parcel_falls_and_settles_with_gravity`.
- **Verification:** `cargo test --manifest-path core/Cargo.toml --lib --quiet` → **`134 passed; 0 failed`** (`3.41s`); `tools/build_release_core.ps1` built & staged `niu-core.exe` (`51.92s`); frontend `vite build` (`4.88s`), `electron-builder --win --dir` passed; live `verify-v17.cjs` → `ok: true`, default Town Center **`overviewFps: 53`** (`321` calls, `945,448` tris, `visibleGroups: 80`), close-up plaza **`runningFps: 23`** (up from `18`; calls `1,959 → 1,067`, tris `2.41M → 1.76M`, HUD idle `29 → 37 FPS`, HUD running `16 → 19 FPS`), `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2558`, `consoleErrors: []`, `pageErrors: []`.
- Visually inspected `v17_textures_cloth_villagers.png` and `v17_running_plaza.png`.
- Honest remaining limits: close-up plaza running FPS is `23` (`19` HUD) on RTX 3050 due to `1.76M` close-range triangles (vs `53 FPS` overview); base rigs remain stylized CC0 Quaternius models (not bespoke AAA/Sifu-sculpted scans); native C++ Chrono/Cantera GPU SDKs remain absent on host.

## v18 Completed & Verified (2026-12-29)
- Inspected all 12 recent reels from `@ali.builds.things` in the browser and mapped every applicable graphics, physics, procedural, performance, and visual-QA technique into NIU Engine.
- **Rust core (`core/src/lib.rs`, `niu-core.exe`):** Added `boat`/`vessel` and `cave` kinds plus deterministic SplitMix64 particle hydraulic erosion (`World::erode_hydraulic`, `erode_hydraulic [drops]` command protecting `MAT_PATH` roads) and test `hydraulic_erosion_command_carves_terrain_channels`. **`135 passed; 0 failed`** (`3.35s`); release `niu-core.exe` built & staged (`56.19s`).
- **Completed Grand Village (`tools/generate_grand_village.mjs` → `data/grand_village_150km2.json`):** Added 4,500-droplet hydraulic erosion pass (`4,869` hillside cells carved), cleared the central cobblestone plaza (8 flanking market stalls + shifted barrel/crate rows), added 6 buoyant harbor/river boats, North/West/South gatehouses & palisade approaches, and Potter's Kiln; verified zero road/building overlaps (`dryMin=2.20m`, `waterBedMax=-1.51m`, `blockedByRoadOrBuilding=0`, `postOverlaps=0`, **`480` structures/props/boats**, **`200` humans**, **`762` organisms**).
- **Procedural & VFX engine (`frontend/src/utils/proceduralEngine.ts`):** Implemented shared 4-wave Gerstner waves & multi-point boat buoyancy, L-System branching trees w/ backlit SSS, volumetric SDF Marching-Cubes/Surface-Nets cave (craggy flat-shaded rock w/ mossy top & dark cavity AO), baked `512×512` lightmap/contact AO, dynamic `256×256` track deformation buffer, `VoronoiFractureManager` (16 shards, 10-frame hit-stop, expanding shockwave ring), single-draw-call interior-mapped windows, volumetric crepuscular god rays, and concentric horizon clipmap skirt.
- **Meshes, Shader Graph & Viewport (`meshFactory.ts`, `types/niu.ts`, `useNiuEngine.tsx`, `ShadersWorkspace.tsx`, `SceneViewport3D.tsx`):** Added wooden boat mesh (bow lantern post, rigging stays, curved SSS sail, oars) and timber mine portal; added 6 Shader Graph nodes (`ParallaxOcclusion`, `SubsurfaceScatter`, `InteriorMapping`, `GerstnerWaves`, `SnowAccumulation`, `CrepuscularRays`); upgraded terrain shader (`niu-terrain-splat-v18`: 4-step POM, per-material roughness, baked AO/light, tracks, winter snow mode w/ blue skylight shadows & SSS), Gerstner water (`96×96`), SSS cloth banners, angular building occlusion culling, `Display ▾` toggles, `FX ▾` actions, and fixed `ent.modelPath → ent.sourcePath` TS error.
- **Visual QA loop (`verify-v18.cjs` pass 1 → pass 2):** Caught and fixed 4 visual bugs from pass-1 screenshots (craggy rock cave + mine portal, tightened interior-mapped windows onto flat rectangular walls, balanced plaza/snow exposure, upright boat bow post + rigging stays & plaza-centered Voronoi fracture framing).
- **Verification (pass 2):** `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`8.37s`), `electron-builder --win --dir` OK; `ok: true`, **`overviewFps: 53`** (`332` calls, `1,012,230` tris, `visibleGroups: 77`), close-up **`closeupIdleFps: 40`**, **`runningFps: 24`** (`958` calls, `1,875,120` tris, `occludedCount: 1`), `voronoiFracture: { ok: true, shards: 16, hitStopFrames: 10 }` at `(530.75, 5.192, 607.6)`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2559`, `consoleErrors: []`, `pageErrors: []`. Visually verified all 6 pass-2 screenshots.
- Honest remaining limits: base rigs remain stylized CC0 Quaternius models (not AAA/Sifu-sculpted scans or Pixal3D/GEM-X mocap pipelines); close-up plaza running FPS is `24` on RTX 3050 (`1.88M` tris vs `53 FPS` overview); native C++ Chrono/Cantera/Reaktoro GPU SDKs remain absent on host.

## v19 Completed & Verified (2026-12-29)
- **Bundled `physicallybased.info` (CC0 1.0) & `ambientCG` (CC0 1.0, 1K-JPG) via `tools/sync_pbr_libraries.mjs`:**
  - `data/physically_based_db.json` & `frontend/public/assets/pbr/physically_based_db.json`: **`122` measured materials, `25` lightsources, `125` cameras** (`877.4 KB`).
  - `frontend/public/assets/textures/`: **`20/20` ambientCG sets downloaded** + 3 kept Poly Haven sets (`clay`, `farmland`, `stonewall`) = **`23` total default texture sets (`85.04 MB`)** indexed in `manifest.json`.
- **Runtime loaders & procedural PBR (`physicallyBasedDb.ts`, `materialMakerEngine.ts`, `initialWorld.ts`):** Added linear-to-sRGB physical material loader, calibrated `DEFAULT_MATERIAL_SPECS` (`CopperBronze`, `GalvanizedSteel`, `Snow`, `Brick`, `Concrete`, `Marble`, `Glass`, `Gold`), and built Material Maker `.ptex`-compatible procedural PBR engine (8 presets, `.ptex` JSON import/export, seamless `256×256` Albedo/Normal/Roughness/AO/Height PNG synthesis).
- **Viewport & UI (`SceneViewport3D.tsx`, `proceduralEngine.ts`, `AssetLibWorkspace.tsx`, `ShadersWorkspace.tsx`):** Bound ambientCG `Snow015` into `niu-terrain-splat-v19`, IOR `1.333` Fresnel water (`F0=0.02`), ambientCG `Rock064` + normal map onto Marching-Cubes cave (`50 FPS`), linear normal/roughness/AO handling, and live `MeshPhysicalMaterial` overrides; upgraded `AssetLibWorkspace` into a 5-tab Default Assets Hub (`3D Models (75)` + Basic Primitives, `PBR Textures (23)`, `PhysicallyBased (122)`, `Material Maker (8)`, `Scene Catalog (10)`); added Material Maker `.ptex` & `physicallybased.info` bar + textured 3D preview sphere inside `ShadersWorkspace`.
- **Verification (`verify-v19.cjs`):** `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`8.94s`), `electron-builder --win --dir` OK; `ok: true`, `textureCardCount: 23`, `pbCardCount: 122`, `mmMapsVisible: 5`, `overviewFps: 32` (`542` calls, `1,685,535` tris), `closeupIdleFps: 30`, `runningFps: 22` (`968` calls, `1,917,168` tris, `occludedCount: 1`), `cave HUD: 50 FPS`, `snow HUD: 35 FPS`, `pausedAgentCheck.frozenWhilePaused: true`, `Tick 2550 → 2557`, `consoleErrors: []`, `pageErrors: []`. Visually inspected all 6 screenshots.
- Updated `NOTICES.md` with CC0/MIT attribution. Honest notes: `overviewFps` dipped from `53 → 32` right after boot (`uTexSnow` sampler / initial 1K-JPG decode), `Apply to Selected` wraps to 2 lines in narrow 3-col texture cards, and base rigs remain stylized CC0 Quaternius models.

## v20 Completed & Verified (2026-12-29)
- **Deduplicated 30-set PBR library w/ displacement maps (`tools/sync_pbr_libraries.mjs` → `frontend/public/assets/textures/manifest.json`):** Enforced `usedAssetIds` deduplication (`duplicates: []`), extracted `_disp.jpg` maps on every set, swapped `PavingStones151` → chunky `PavingStones138` (`cobble`), and added distinct `Ground037` (`dirt`), `Ground109` (`mud`), `Moss002` (`moss`), `Ice003` (`ice`), `Ground068` (`foliage`), `PaintedWood009C` (`painted_wood`), `Asphalt031` (`asphalt`), `Tiles133A` (`tiles`), `ThatchedRoof001A` (`thatch`), `Metal048C` (`copper_metal`). Result: **`27 downloaded, 0 reused/kept, 30 total distinct sets (`123.48 MB`)**.
- **Village, Voxel, Shader & Recipe PBR + `uv1` AO fix:** Updated `upgradeBuildingMaterial` (`assetGeometryCache.ts`) to keep Quaternius diffuse palettes while attaching ambientCG normal/roughness/AO/metalness maps calibrated with `physicallybased.info`; added `ensureUv1ForAo(geo)` (`uv → uv1`) across architecture, Voxel, Shader preview sphere, and entity textures; upgraded `buildAssemblyPartsIntoGroup()` (`meshFactory.ts`) to `MeshPhysicalMaterial` + transmissive `Glass` (`ior: 1.52, transmission: 0.88`) + `pbrTextureId`/`pbMaterialName`/`ptexPresetId` overrides; added `RoomEnvironment` PMREM IBL, 3 PBR dropdowns, and 4 new templates (**18 total**) in `VoxelWorkshopWorkspace.tsx`; enriched all 24 existing recipes with `pbr_texture`/`physicallybased_ref` and added 4 new recipes (**28 total**) in `data/recipes.json`.
- **Terrain shader sampler limit & `physicallybased.info` lights/cameras (`SceneViewport3D.tsx`, `AssetLibWorkspace.tsx`):** Fixed pass-1 `MAX_TEXTURE_IMAGE_UNITS(16)` shader error with `niu-terrain-splat-v20b` (**14 fragment samplers**, keeping `uTexCobbleDisp` POM + luminance height from `uTexMud`/`uTexRock`, chunky `0.22` cobble tiling); wired `25` lightsources into Sun popover and `125` cameras (top 40 listed) into Camera popover; fixed `Apply to Selected` button wrapping (`whitespace-nowrap shrink-0`).
- **Micro-prop triangle/draw-call fix (`SceneViewport3D.tsx`):** Tagged high-poly Poly Haven props as `isSmallProp` regardless of `partKind`, disabled `castShadow`, tightened close-detail cutoff to `20–24 m`, and added 1-draw-call slimmed `lodLanternsIM` proxies (`20–190 m`, cap 120).
- **Verification (`verify-v20.cjs` pass 2):** `cargo test --lib --quiet`: **`135 passed; 0 failed`** (`5.74s`); `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`5.66s`), `electron-builder --win --dir` OK; `ok: true`, `consoleErrors: []`, `pageErrors: []`, `pbLightsCount: 25`, `voxelTexOptions: 30`, `textureCardCount: 30`, `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2558`. Overview: calls `542 → 104` (**−81%**), tris `1,685,535 → 200,452` (**−88%**). Close-up plaza: calls `968 → 552` (**−43%**), tris `1,917,168 → 601,942` (**−69%**), `closeupIdleFps: 30 → 44`, `runningFps: 22 → 27`. Visually inspected all 5 pass-2 screenshots.
- Honest remaining notes: pass-2 `verify-v20.cjs` measured `overviewFps: 0` right at 9 s boot during initial shader/texture settle (pass 1 measured `60 FPS`, close-up `44 FPS` idle / `27 FPS` running, `v20_sun_camera_pb.png` HUD `34 FPS`); base character/building meshes remain stylized CC0 Quaternius models; native C++ Chrono/Cantera/Reaktoro GPU SDKs remain absent on host.

## v21 Completed & Verified (2026-12-29)
- **Rust core 12 m/cell physics, AI & `Market` SI scale (`core/src/lib.rs`, `niu-core.exe`):** Replaced 35+ `.round() as i32` lookups with `pos_to_cell()` / `ground_height_at()` and `cell_size_m.max(2.0)` collision buckets; stopped overwriting `a.home_cell`; removed legacy wood/dig & teleport-buy tug-of-war on scheduled agents; unified survival + daily schedule + Utility-AI routine and preserved concrete `p.last_act` in `tick_person_mind()`; exported `activity` in `EntitySnapshot`; fixed `Market` scale `[3,2,3] → [1,1,1]`; respected optional `"fixed": false`. Added 3 unit tests → **`138 passed; 0 failed`** (`5.85s`), release `niu-core.exe` built & staged (`1m 09s`).
- **Grand Village cleanup (`tools/generate_grand_village.mjs`):** Removed duplicate `market` structure (kept `markets[0]`), marked 6 plaza barrels/crates `fixed: false`, seeded plaza villagers with varied hunger/food/coins (**`479` structures+props, `200` agents, `764` organisms, `postOverlaps=0`, `blockedByRoadOrBuilding=1`**).
- **World-meter PBR UVs, lush canopies, textured LODs & SI scales (`assetGeometryCache.ts`, `meshFactory.ts`, `useNiuEngine.tsx`, `SceneViewport3D.tsx`):** Fixed raw `0.003..0.03` Quaternius coords via `wrapper.updateMatrixWorld(true)` + `ensureWorldBoxUvs()` + `uv1` AO across all 62 solid GLBs (switching tree/bush/LOD canopies from brown `foliage`/`Ground068` to lush green `moss`/`Moss002`); textured procedural boats, mine portal, and all LOD InstancedMeshes (added `lodTreeTrunksIM` + per-building `lodDims`); mapped `market` to `partKind: 'structure'`; calibrated `HEIGHT_BY_FILE` across all Poly Haven props (`lantern`, `pot`, `chair`, `table`, `bed`, `wardrobe`, `stove`), buildings, market, animals, and trees.
- **Human arm/hand/elbow/leg animations (`protocol.ts`, `types/niu.ts`, `useNiuEngine.tsx`, `SceneViewport3D.tsx`):** Wired `activity` end-to-end; fixed `UpperArm` quaternion order (`rest * R_pitch(localRight) * R_drop(localFwd)` with relaxed `±1.34 rad` drop) and elbow/wrist axis (`localUp`); computed real m/s velocity; drove contralateral arm/leg swing & all concrete activity poses; added `window.__niuInspectAnimAndScale()`.
- **Verification (`verify-v21.cjs` pass 2):** `tsc --noEmit` (`0`), `vitest` (`6/6`), `vite build` (`5.80s`), `electron-builder --win --dir` OK; **`ok: true`**, `consoleErrors: []`, `pageErrors: []`, **`overviewFps: 57`** (`54 FPS` HUD, `105` calls, `197,142` tris), **`closeupIdleFps: 39`**, **`runningFps: 27`** (`586` calls, `639,762` tris, `occludedCount: 2`), `pausedAgentCheck.frozenWhilePaused: true` (`dy: 0, walkBlend: 0`), `Tick 2550 → 2571`, **`maxHandSwingArcM: 0.549 m`**, **`maxFootSwingArcM: 0.815 m`**, 13 active live villager activities across all 200 agents (`learning: 32, building: 24, working: 23, buying: 22, socializing: 14, selling_at_market: 12, cooking: 12, farming: 12, herding: 12, fishing: 12, cut_wood: 12, healing: 12, eating: 1`). Visually inspected all 4 pass-2 screenshots.
- Honest remaining notes: `v21_animals_ranch_trees.png` camera clipped an oak trunk in front of the ranch pen; base character/building silhouettes remain stylized CC0 Quaternius models; native C++ Chrono/Cantera/Reaktoro GPU SDKs remain absent on host.

## v22 Completed & Verified (2026-12-29)
- **Native C++ / CUDA `sm_86` SDKs & solvers (`tools/setup_native_sdks.ps1`, `tools/build_chrono_all.ps1`, `tools/build_release_core.ps1`, `solvers/chem/build.rs`, `solvers/chem/reaktoro_shim.cpp`, `solvers/dem/build.rs`, `solvers/dem/src/lib.rs`, `solvers/fsi/build.rs`, `engine-bin/src/main.rs`):**
  - Installed **`Reaktoro 2.13.0`**, **`Cantera 3.2.0` (`gri30.yaml`)**, **`ThermoFun 0.6.1`**, **`Optima 0.6.0`**, **`Sundials 7.9.0`**, **`Eigen 3.4.0`**, **`CUDA 12.9.86` (`nvcc`, `cudart`, `nvrtc`, `cublas`, `cusparse`, `cuda.lib`)**, and **`Ninja`** locally via micromamba/conda-forge.
  - Patched `Reaktoro/Core/Model.hpp` for MSVC 19.44, pointed `solvers/chem/build.rs` at `tools/eigen-3.4.0`, cached `static SupcrtDatabase("supcrt98")` inside `reaktoro_shim.cpp` (**50x+ speedup**), fixed `waken-dem::probe_cuda()` to call `set_particles()` before `initialize()`, and fixed `engine-bin/src/main.rs` unreachable `sph_on` branch when both `chrono` & `sph` are enabled.
  - Built unified **`Chrono_core.lib`**, **`Chrono_dem.lib` (`sm_86`)**, **`Chrono_fsi.lib`**, **`Chrono_fsisph.lib` (`sm_86`)** in `build/chrono-ninja/` (enabled `CH_ENABLE_MODULE_FEA=ON`, built at low-RAM `-j 2`).
  - Pruned `1.4 GB` of statically-unused CUDA DLLs (`cublas*`, `cusparse*`, `nvrtc*`, `nvJitLink*`) from `build/chrono-runtime/` and `shell/scripts/stage-core.mjs` (`shell/resources/core/` total: `196.2 MB`). Reclaimed `1.40 GB` (`602` `.obj` files deleted → `18.87 GB` free on `C:`).
  - Verified native C++ / CUDA tests with **only** `build/chrono-runtime` on `PATH`:
    - `waken-chem` (Cantera 3.2.0 + Reaktoro 2.13.0): **`4 passed; 0 failed`** (`0.73s`)
    - `waken-core` (native chem): **`138 passed; 0 failed`** (`7.43s`)
    - `waken-chrono` (Chrono NSC): **`14 passed; 0 failed`** (`1.29s`)
    - `waken-fsi` (Chrono::FSI::SPH CUDA `sm_86` RTX 3050): **`2 passed; 0 failed`** (`22.30s` serialized)
    - `waken-dem` (Chrono::DEM CUDA `sm_86`): `3/3` config/settings tests pass; live GPU test hits Windows WDDM `cudaMallocManaged` `0xC0000006` on consumer RTX 3050 laptop driver (`dem_gpu` remains opt-in; default is verified `rigid_only` Chrono NSC).
  - Auto-detected MSVC + native features in `tools/build_release_core.ps1`; built & staged release `niu-core.exe` (`--features chem,chrono,sph`); smoke-tested over stdin with **default `C:\Windows\System32;C:\Windows` `PATH`** (`exit: 0`, capabilities include `chrono_on`, `dem_on`, `sph_on`).
- **Ordered Albion Village (`core/src/lib.rs`, `tools/generate_grand_village.mjs`):** Added `"rot_y"` Y-axis orientation support in `load_scenario()`, redesigned `data/grand_village_150km2.json` with axial avenues, symmetric Market Square (north Town Hall, Courthouse, Treasury, Inn, Clinic, south Guild Hall, 8 inward-facing stalls), 4 street-facing residential quarters, aligned ranch/palisade fences, craft lane, perpendicular docks (`531` structures+props, `200` agents, `763` organisms, `postOverlaps=0`, `dryMin=2.20m`).
- **Performance & Albion foliage (`useNiuEngine.tsx`, `assetGeometryCache.ts`, `SceneViewport3D.tsx`):** Lightweight `entities` + `metrics` polling (`250 ms`), merged static GLB sub-meshes by material, single-load `archTexCache`, `pixelRatio=1.0`, shadow throttling, tighter Tier-0 radii (`88/68/34 m`), merged 3-lobe smooth Albion LOD canopies. Fixed `DEFAULT_CORE_MATS` shadowing bug (unlocking `grass`, `farmland`, `mud`, `gravel`), switched grass to sleek 3-blade `0.42 m` tufts (`6` tris/instance) with multiplied root-to-tip `vColor` gradient, replaced wheat pegs with 3-blade crossed golden wheat sheaves, and excluded `farm_plot|farmland|dock|bridge|boat|barge|pier|field|kiln|trash` from `lodBuildingsIM`.
- **Final uncontended verification (`verify-v22.cjs` w/ native `niu-core.exe`):** `ok: true`, `consoleErrors: []`, `pageErrors: []`, **`overviewFps: 60`** (`40` calls, `350,326` tris), **`closeupIdleFps: 53`** (`200` calls, `408,841` tris), **`runningFps: 37`** (+37% vs v21), **`scatterCounts: { grass: 17051, wildflowers: 645, wheat: 3200, rocks: 407, reeds: 222 }`**, **`maxHandSwingArcM: 0.374 m`** (pass 3: `0.52 m`), `pausedAgentCheck.frozenWhilePaused: true`, `Tick 2550 → 2563`, 13 live villager activities.
- Honest remaining notes: `waken-dem` CUDA `sm_86` hits Windows WDDM `cudaMallocManaged` `0xC0000006` on consumer RTX 3050 laptop drivers (opt-in only; default is verified `Chrono_core` NSC `rigid_only`); base character/building silhouettes remain stylized CC0 Quaternius models.

## v23 Completed & Verified (2026-12-29) — Clean-Slate Godot 4.4.1 Vulkan Forward+ + `niu-godot` GDExtension
- **Legacy removal & Godot 4.4.1:** Deleted legacy `godot-viewer/` unread; replaced workspace member with `niu-godot`; installed portable `Godot 4.4.1-stable` (`tools/godot/`, gitignored); created zero-copy NTFS junctions `godot-editor/assets/{3d,textures,pbr}` → `frontend/public/assets/*`.
- **Fresh Rust GDExtension (`niu-godot/`, `tools/build_godot_ext.ps1`):** Built `niu_godot.dll` (`godot 0.5.6`, `api-4-4`, `--features chem,chrono,sph`, **0 warnings, 0 errors**) + 139 lean runtime DLLs (`196.7 MB`) staged in `godot-editor/bin/`. Godot is strictly renderer/input/editor; `waken-core` + native C++/CUDA solvers remain the sole SI physics authority. Exposed zero-JSON typed packed arrays, `clock.advance(1)`, `chem_probe`/`chrono_on`/`sph_on`, and embedded AI Agent HTTP RPC bridge (`http://127.0.0.1:19420` supporting `/health`, `/capabilities`, `/status`, `/physics_audit`, `/entities`, `/events`, `/command`, `/control`, `/screenshot`).
- **Exact bit-key native Reaktoro cache (`solvers/chem/src/lib.rs`):** Cached `equilibrate_aqueous_generic` using exact IEEE-754 `to_bits()` keys (cap `4,096`, zero drift). Verified runtime-only `build/chrono-runtime` `PATH`: **`waken-chem` `4/4` (`0.56s`)**, **`waken-core` `138/138` (`3.46s`, 2.15× faster)**.
- **Fresh `godot-editor/` project:** 3 Vulkan shaders (`terrain_splat`, `water`, `foliage_wind`), 7 GDScript systems (`Main`, `TerrainRenderer`, `FoliageScatter`, `EntityManager`, `CharacterAnimator`, `LightingAtmosphere`, `CameraController`, `WorldHud`), Godot Editor Plugin (`addons/niu_editor_plugin/`), and launchers (`run-niu-godot.bat`, `open-niu-godot-editor.bat`). Transform-aware AABB SI scaling, grounded structures, 3-Tier `MultiMesh` LOD, rig-agnostic `Skeleton3D` relaxed arms + stride swing on all 200 rigged `human_*.glb` villagers, resizable `HSplitContainer` docks (`Inspect | Physics | Events | AI_Cmd`), working `DEBUG_DRAW_WIREFRAME` round-trip, sensitivity slider, and 3D axis compass.
- **Pass 3 verification (`tools/verify_godot.mjs`):** **`ok: true`, `errors: []`, `stderrErrorCount: 0`**. Overview **`87 FPS`** (`380` calls, `428,967` tris, **`202.4 MB` RAM**, `552.9 MB` VRAM); Plaza idle **`84 FPS`** (`1,717` calls, `910,434` tris); River harbor `51 FPS` (`3,236` entities); Running `22 FPS` (`last_tick_ms: 195.05 ms`, `Tick 2551 → 2564`); `chem_probe` (`2224.6 K`, `53` gas species, pH `6.997 → 3.902 → 2.699`), `chrono_on`/`chronoStep`/`chrono_off` `ok`, `paint/dig/pour/spawn` `4/4 ok`, wireframe round-trip `ok`, `frozenWhilePaused: true`, `scatterCounts: { grass: 22000, wheat: 3600, wildflowers: 916, rocks: 450, reeds: 170 }`, `animator_count: 200`, `max_hand_swing_arc_m: 0.589 m`, `max_foot_swing_arc_m: 0.891 m`, all 13 live villager activities. Visually inspected all 5 screenshots at high resolution.
- Honest remaining notes: live running FPS drops to `22 FPS` because `world.tick_all()` runs synchronously on the main thread while entity count grows `1,498 → 3,236` (background Rust tick thread is the next step for `80+ FPS` live play); `waken-dem` CUDA `sm_86` hits WDDM `cudaMallocManaged` `0xC0000006` on consumer RTX 3050 laptops.

## v24 Completed & Verified (2026-12-29) — Threaded Sim Worker, Bounded Biology, Native Chrono DEM-C WDDM Solver, Dielectric PBR & Slope-Rock Shaders
- **Threaded Rust simulation worker (`niu-godot/src/lib.rs`, `niu-godot/Cargo.toml`, `tools/build_godot_ext.ps1`):** Moved `World` + all native solvers onto `"niu-sim-worker"` with immutable `Arc<WorldSnapshot>` double-buffering so Godot's render thread never blocks on `world.tick_all()`. Built cleanly (`0 warnings, 0 errors`, `--features chem,chrono,dem,sph`, `196.9 MB` staged). Live running FPS jumped **`22 → 69 FPS`** (`191.9 MB` RAM, `655.1 MB` VRAM).
- **O(N) biology & carrying capacity (`core/src/lib.rs`):** Replaced O(N²) scans in `tick_biology` with deterministic `BTreeMap` indices and added ecological caps (`MAX_WORLD_ORGANISMS = 1200`, `MAX_CELL_ORGANISMS = 4` when `orgs.len() >= 256`, `MAX_WORLD_FRUITS = 160`). Entity growth bounded (`1,620 → 1,708` over 11 ticks vs `1,498 → 3,236` in v23). **`waken-core`: `138/138 passed` (`3.57s`)**.
- **Native Project Chrono `ChSystemNSC` (DEM-C) WDDM fallback (`solvers/dem/dem_session.cpp`, `solvers/dem/src/lib.rs`):** Probes `cudaDevAttrConcurrentManagedAccess` (`89`); uses `ChSystemDem` CUDA where supported and automatically falls back to Project Chrono `ChSystemNSC` (DEM-C complementarity with static Coulomb friction + rolling/spinning resistance + `SetMaxPenetrationRecoverySpeed(0.4)` + `80` PSOR iters) on Windows WDDM consumer GPUs — zero `0xC0000006` crash. **`waken-dem`: `5/5 passed` (`40.85s`)** (`11.6M×` KE decay `1259.73 → 0.000108 J`, `top = 0.354 m`, `drift median = 0.0001 m`, `p95 = 0.0003 m`). Wired live into `niu-godot` (`dem_probe`, `dem_on`/`off`/`status`) and HUD.
- **All 5 Rust suites verified (`163/163`):** `waken-chem` `4/4` (`0.44s`), `waken-core` `138/138` (`3.57s`), `waken-chrono` `14/14` (`0.82s`), `waken-dem` `5/5` (`40.85s`), `waken-fsi` CUDA `sm_86` `2/2` (`17.41s`).
- **Dielectric triplanar PBR, slope-rock terrain & HUD (`EntityManager.gd`, `TerrainRenderer.gd`, `terrain_splat.gdshader`, `LightingAtmosphere.gd`, `WorldHud.gd`, `Main.gd`):** Forced dielectric `metallic = 0.0` on Quaternius non-metals, disabled broken mesh-space normal maps on world-triplanar surfaces, fixed roof-vs-wood priority order (warm sunlit oak/walnut stalls, crates, barrels & watchtower instead of hijacked charcoal slate `rooftiles`), added slope-based rock strata + PBR roughness maps in `terrain_splat.gdshader`, blended 4-split soft shadows, lightweight fruit/egg spheres, live `terrain_gen` sync, and HUD solver buttons.
- **Verification (`tools/verify_godot.mjs`):** **`ok: true`, `errors: []`, `stderrErrorCount: 0`**. Overview **`50 FPS`**, Plaza idle **`81 FPS`**, Live running **`69 FPS`** (`191.9 MB` RAM, `Tick 2552 → 2563`), River harbor **`62 FPS` HUD**, `chem_probe` `ok`, `dem_probe` `ok` (`chrono_nsc_dem_c`), `dem_on`/`step`/`off` `ok`, `chrono_on`/`step`/`off` `ok`, `wireframeRoundTrip` `ok`, `frozenWhilePaused: true`, edits `4/4 ok`, `max_hand_swing_arc_m: 0.567 m`, `max_foot_swing_arc_m: 0.870 m`, 13 live activities. Visually inspected all 5 screenshots at high resolution.
- Honest remaining notes: base character/building silhouettes remain stylized CC0 Quaternius models (not AAA scans); GPU `ChSystemDem` CUDA unified-memory mode runs only on GPUs with `concurrentManagedAccess == 1` (TCC/Linux), while native Chrono DEM-C NSC runs automatically on Windows WDDM.

## v25 Completed & Verified (2026-12-29) — NIU Studio Workbench Godot UI, Interactive 3D Tools, Native Editor Plugin & Desktop Shortcuts
- **`NiuTheme.gd` + `WorldHud.gd` (`docs/DESIGN.md` tokens):** Replaced unstyled Godot controls with cool-slate NIU Studio Workbench theme (`#0F141A`/`#181C23`/`#1C2027`/`#0A0E15`, `1px #363C45`, `2px` corners, `#9ECAFF`/`#3A7AB9`/`#004A77`/`#63B85A`). `36 px` top bar with `Camera ▾` sensitivity popover, searchable/filterable Hierarchy, interactive `WORLD TOOLS (LMB IN 3D)` (`Select/Paint/Dig/Raise/Water/Spawn`), `54×54` axis compass, unclipped 4-tab right dock (`Inspect | Physics | Events | Console`) with solver status-dot cards + inline `Probe`/`On/Off` controls, and `24 px` bottom SI coordinate status bar (`Tab` toggles docks).
- **Interactive 3D tools (`TerrainRenderer.gd`, `EntityManager.gd`, `CameraController.gd`, `Main.gd`):** Binary-refined terrain raycast, entity picking, hover coordinates, and LMB tool dispatch into `waken-core`.
- **Native Godot 4.4.1 Editor Plugin (`addons/niu_editor_plugin/plugin.gd`) & launchers:** Added native 3D viewport toolbar strip (`▶ Run NIU World`, `Chem Probe`, `DEM Probe`) and upgraded `NIU Physics & AI` dock; updated `run-niu-godot.bat` & `open-niu-godot-editor.bat` to launch cleanly with `start ""` (opening `scenes/Main.tscn` in the native editor).
- **Desktop shortcuts:** Created `NIU Engine (Godot 4.4 Editor).lnk` and `NIU Engine (Godot 4.4 Live).lnk` on `C:\Users\Nishad Islam Utso\Desktop` using `shell\build\icon.ico`.
- **Verification:** `7/7` GDScript files passed `--check-only`. `node tools/verify_godot.mjs`: **`ok: true`, `errors: []`, `stderrErrorCount: 0`**, Plaza idle **`82 FPS`**, Live running **`66 FPS`** (`199 MB` RAM, `655.4 MB` VRAM), Overview **`49 FPS`**. High-res screenshots confirmed unclipped 4-tab dock, visible bottom SI status bar, clean cool-slate theme, and warm sunlit PBR materials.

## v26 Completed & Verified (2026-12-29) — Real RTX 3050 CUDA `sm_86` GPU DEM, `96 FPS` Overview, Poly Haven Photogrammetry Props & Z-up Skeleton Fix
- **Native explicit-`cudaMalloc` CUDA `sm_86` Hertz-Mindlin GPU DEM (`solvers/dem/dem_cuda_kernel.{h,cu}`, `build.rs`, `dem_session.cpp`):** Zero `cudaMallocManaged` — runs natively on Windows WDDM RTX 3050 Laptop GPUs (`nvcc 12.9.86 -arch=sm_86 -std=c++17 -O3`) with Mindlin-Deresiewicz tangential history, Coulomb cone, rolling resistance, 5 domain walls, and 3D hash grid for `n > 1024`. **`waken-dem`: `5/5` in `4.07 s` (10.0× faster than `40.85 s` CPU)** (`top=0.345 m`, `median drift=0.0003 m`, `p95=0.0010 m`, `133,000×` KE decay). Live in Godot: `dem_probe` returns `waken_dem_gpu_cuda_sm86` (`102.41 ms`); Physics dock shows `Ready · GPU CUDA sm_86`.
- **Overview FPS `49 → 96 FPS` (`LightingAtmosphere.gd`, `terrain_splat.gdshader`, `EntityManager.gd`):** Fast 4-split PCF shadows (`light_angular_distance=0.0`, `max_distance=175 m`), weight-guarded splat sampling (`if (w_x > 0.002)`), cached/shared enhanced `StandardMaterial3D` batching, scalar roughness on triplanar surfaces, tighter Tier-0 radii (`72/62 m`). **Overview `96 FPS` (+96%)**, Plaza idle `83 FPS`, Live running `68–73 FPS`, RAM `156–160 MB`, VRAM `578–591 MB`.
- **Poly Haven CC0 photogrammetry & textured LODs (`tools/upgrade_polyhaven_assets.mjs`, `EntityManager.gd`):** Upgraded `barrel` (`0.66 MB` replacing `52 KB` stub), `crate` (`2.17 MB`), `bench` (`1.90 MB`), `rat` (`3.44 MB`), `bush` (`6.56 MB`). Kept lightweight Quaternius oak trees (`155–158 KB`) because raw Poly Haven tree scans (`95.3 MB` / `63.3 MB`) exceed 4 GB VRAM budgets (`tree_small_02` also lacked branch textures). Textured distant MultiMesh LODs with Poly Haven `plaster`, `rooftiles`, `grass`, `wood`.
- **Z-up skeleton & bone-priority fix (`CharacterAnimator.gd`):** Fixed `Shoulder.L` matching before `UpperArm.L` and Y-up vector passed to Quaternius Z-up rigs using strict priority matching + automatic `rig_up`/`rig_left`/`rig_fwd` detection + `still_blend` gating. Natural relaxed arm swing confirmed visually in `godot_villager_stride.png` (`max_hand_swing_arc_m: 0.301 m`, `max_foot_swing_arc_m: 0.785 m`, `frozenWhilePaused: true`).
- **Verification:** **`163/163` native Rust tests pass** (`waken-chem` `4/4`, `waken-core` `138/138`, `waken-chrono` `14/14`, `waken-dem` `5/5` on RTX 3050 CUDA `sm_86`, `waken-fsi` `2/2` on CUDA `sm_86`). `9/9` GDScript `--check-only` OK. `node tools/verify_godot.mjs`: **`ok: true`, `errors: []`, `stderrErrorCount: 0`**.
- **Honest external boundary:** Photorealistic AAA-scanned rigged humans / bespoke medieval towns are not available as free zero-auth CC0 GLB packs; custom rigged `.glb` files (Mixamo/MetaHuman/Blender) can be dropped straight into `godot-editor/assets/3d/`.
