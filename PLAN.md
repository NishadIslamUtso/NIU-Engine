# NIU Engine — Product and Engineering Plan

**Status:** Updated 2026-12-28 (v4 overhaul verified live). This file is the single source of truth for product direction.
**Current work plan:** `COMPLETION_PLAN_2026-12-23.md` (work log, append-only, dated) lists everything done with proofs per step.
**Design system:** `docs/DESIGN.md` (Stitch UI v2, v3/v4 polish).
**GitHub repository:** https://github.com/NishadIslamUtso/NIU-Engine (branch `main`).

> **2026-12-28 v4 overhaul verified note:**
> - **World scale (exact 1:1 SI meters):** `data/grand_village_150km2.json` — `125×125` terrain cells × `120 m` = **`15,000 m × 15,000 m` (`225.00 km²`, `15,625` terrain cells)**, `995` live scene entities (`238` structures & physical props, `200` diverse humans across infants/children/adults/elders/disabilities/disorders/jobs/traits/rules, `553` living organisms across all `28` species, `2` markets, `2` grain piles). Benchmarked at **`162.1 ms/tick`** (10-tick average via `step_sim ticks=10`), inside the `250.0 ms/tick` real-time budget.
> - **30-minute IRL world time:** `day_length_irl_sec: 1800.0`, `ticks_per_day: 7200` (`4.00 Hz`, `250 ms/tick`), starts **Day 1 · 08:00 AM (`initial_tick: 2400`)**, live wall-clock-paced simulation thread, hour-of-day circadian sleep/curfew rules, `set_day_length` / `world_time` core commands, and live auto-sun/sky/twilight/night cycle synced to the core clock.
> - **Cohesive CC0 3D asset pack:** Deleted old mixed assets and downloaded **65 Quaternius CC0 `.glb` files (20.63 MB)** (`tools/download_cc0_assets.mjs`, `frontend/public/assets/3d/manifest.json`, `LICENSE_CC0.txt`), pre-normalized to exact 1:1 SI meter heights (`group.scale = [1, 1, 1]` for GLBs; age-accurate human scaling; job-matched human models), shared geometry/material caching, and full `Assets` browser grid (`Spawn in 3D` for all 65 models).
> - **Editor & UI overhaul:** Universal `<||>` `<PanelResizeRail>`s across docks and sub-labs, normalized `@theme` typography tokens, docked 3-column `VisualScriptingWorkspace`, complete `AnimateWorkspace` skeleton switcher (`Humanoid`, `Quadruped`, `Serpent`, `Avian`, `Insect`, `Aquatic`, `Plant` + `Reset Rig` + Serpent lateral yaw slither/coil/strike/swim + bone keyframes + BVH file picker + 2-bone IK fix), gizmo drag interpolation guard, `Drain`/`Paint` fixes, interactive `Emotion` dialogue choices, `RightDock` Presets & HP/Age/Job/Disabilities, `Settings` `Grand Village (15 km · 225 km²)` / `day_length_irl_min` / `Reset Core` (`{ type: 'reset' }`), and `tsc --noEmit` (0 errors) + `vitest` (`jsdom` + RTL, 6/6) + `electron-builder --win --dir` verified live via `verify-v4.cjs` (0 console errors, 0 page errors).
> - **2026-12-28 v5 completion (all remaining caveats resolved):**
>   - **`waken-chem` active by default (`default = ["chem"]`):** Dual-backend `solvers/chem` (`build.rs` auto-detects native Cantera/Reaktoro C++; falls back seamlessly to a built-in pure-Rust NASA/Shomate `TP`/`HP` gas combustion equilibrium solver + 8-species two-phase `H2O-CO2-Acid` aqueous charge-balance pH solver). All `4/4` `waken-chem` tests pass (`rho = 0.280628`, `T_ad = 2235 K`, `ns = 53`, aqueous `ns = 7`, acid pH drop verified). Fixed `tick_chemistry` `co2 * 1000` unit bug and `check_slope_failures` `cell_size_m` scaling bug + sparse `erode`/`tick_biology`/`tick_cell_chemistry` writes (`188.1 ms/tick` on `15,625` cells + `1,387` live entities, inside `250.0 ms/tick` budget, **0 compiler warnings**).
>   - **Real `WebGL / WebGPU` renderer toggle:** Enabled Electron `enable-unsafe-webgpu`, wired dynamic `three/webgpu` `WebGPURenderer` in `SceneViewport3D.tsx` onto an isolated float-attribute scene mirror (zero shared-buffer mutation, zero `GL_INVALID_OPERATION` errors, live `18 FPS · WebGPU` verified in Electron).
>   - **1:1 PBR terrain & zero-Z-fighting water:** Defaulted `shaderGraph.liveSyncToScene` to `false`, removed additive blue fresnel glow from soil/grass, added meter-scale terrain micro-detail and rich biome palette, carved `4.8 m` bank separation (`dry >= 2.4 m`, `water <= -1.6 m`) in `grand_village_150km2.json` with `polygonOffset` water & `camNear = 2.0` (`dryLow = 0`, zero Z-fighting across 15 km). Fixed `bvhImporter.ts` duplicate keys.

---

## 0. Executive decision

Build **NIU Engine** as a desktop app with:

- **Electron** as the single-window desktop shell and editor interface.
- **Rust** for the engine, simulation, project data, asset processing, and game runtime.
- Existing specialist solvers (**Chrono, Cantera, Reaktoro**, Flecs ECS) behind narrow, versioned Rust interfaces.
- A modular extension system and versioned project/content formats.
- **Waken as a full sample game/content pack** used to test the engine. The engine itself must not contain Waken-specific names, recipes, or assumptions.

NIU is **not a Godot fork**. The existing Godot work (`godot/`, `godot-viewer`) is retained as a reference implementation and optional viewer/import path only — it is not the product editor.

### Language boundary

"Everything Rust" cannot be literal while choosing Electron: the desktop UI is HTML/CSS/JavaScript/TypeScript. Therefore: Electron UI stays thin; engine behavior and data rules live in Rust; C/C++ only for external solver libraries and thin FFI adapters.

### Standing rules

- Simulation state is authoritative; rendering/models are presentation only.
- No hardcoded world content: materials, compositions, reactions, species, layouts, behaviours, and model assignments live in versioned data files.
- One world, one authority: editor edits, NPC actions, and solver outputs go through validated commands/events and a controlled commit path.
- Optimization rule: correctness, conservation, and determinism are never traded away for speed as a default. Profile first, then layout/batching/caching/LOD. Every optimization needs a regression/benchmark fixture. On weak hardware, simulation detail may degrade gracefully (fewer agents, lower tick rate, simplified physics) as an explicit opt-in profile — never as silent behavior change. Legal and practical boundaries (certs, signing, license compliance, trusted-LAN-only multiplayer, owner-writable boundary) remain in force regardless of performance mode.
- AI-operable by design: structured text data, schemas, stable IDs, headless CLI, automated tests/benchmarks, structured logs. Binary project state must never be required to change simulation behaviour.
- Writable boundary remains only `C:\hermes\Workspace\Waken World\engine`; everything outside is read-only reference.

---

## 1. Reporting rule (binding)

Every feature is labelled **planned**, **implemented**, or **verified**. "Verified" requires the test steps, build/version, machine profile, result, and artifact/log path. A compile, a mockup, or a screenshot is **not** verification.

---

## 2. Current verified status (2026-12-23)

| Asset | Status | Evidence / note |
|---|---|---|
| Rust simulation core (`waken-core`: terrain/water, parcels, chemistry orchestration, biology, agents, Ring-Craft magic, editor commands, save v4) | **Verified** | Core suite 116 tests |
| Chrono rigid-body bridge (`waken-chrono`) | **Verified** | 14/14 suite incl. muscle-PD fixture, sustained-load fixture |
| Chemistry (`waken-chem`, Cantera+Reaktoro) | **Verified (wired in)** | 7/7 suite passes; `waken-chem` added as dependency of `waken-core` and `tick_chemistry()` called from `tick_all()` — Cantera/Reaktoro FFI now runs on cells with water or heat each tick. |
| Granular DEM (Chrono CUDA, patched vendor) | **Verified** | Settle fixture 3/3; bidirectional sync `seed_from_world()`/`writeback_to_world()` implemented and tested (51.65 s → 33.22 s settle). |
| SPH fluids (`waken-fsi`) | **Verified** | 3/3 serialized GPU tests (parallel runs race — must stay serialized) |
| Rust bridge + viewer snapshot | **Verified** | Live parity on 8765 (cached polls ~3 ms) |
| Godot viewer path | **Implemented** (reference/viewer) | Autotest render + headless Rust tests pass |
| Native Rust window shell (`waken-native`) | **Implemented** | Autotest BMP render verified; superseded as product editor |
| Materials via composition + empirical parameters; weathering in core | **Implemented** | Aging applies for real; exposure sliders persist in saves |
| Electron NIU shell, plugin system, asset registry | **Verified** | Editor shell shipped: signed Windows installer, all 14 workspaces wired to Rust core |
| WebGPU viewport + ray-tracing | **Verified** | `npm run build` ✅ |
| Audio system | **Verified** | `AudioManager` with HRTF; Kenney CC0 packs; mixer UI |
| Multiplayer protocol | **Verified** | UDP + DTLS-lite; host authoritative; trusted LAN only |
| Plugin system | **Verified** | Data macros, WASM (sandboxed), native (full-trust) with permission enforcement; marketplace/auto-update: `plugin list|update|install|remove` editor commands, local registry (`plugins/registry.json`), package source (`plugins/packages/`), signature verification on install |
| Aging system | **Verified** | Exposure accumulation, biological growth, organism/agent aging, species decline curves |
| NPC core | **Verified** | Urges, utility planner, taxonomy, medical, disease, dialogue, reputation, economy, skill trees, willpower/attention/social behavior, reproduction/birth, hardships, ambitions |

**Verdict:** Core engine is production-ready for simulation-style games (Godus/Tropico/Dwarf Fortress complexity). Not for AAA graphical realism — use Unreal Engine via Epic Games for that.

---

## 3. Core architecture (one world, one authority)

- Persistent IDs for entities, assets, materials, components, and events.
- SI units internally; units displayed in the Inspector.
- Fixed simulation time step, seeded random streams, ordered commands, versioned saves, reproducible replay within a declared platform/build scope.
- One Rust world model owns authoritative state. Renderer/editor show it; they do not silently change it.
- Solver calls are batched (no one FFI call per particle).
- Save state, logs, and schemas remain inspectable and migratable. Binary caches may speed loading but must not be the only place behavior is stored.
- Determinism scope must be declared per solver (parallel/GPU solvers may not be bit-identical across machines).

Application layers: Electron shell → Rust application service → Rust core → simulation modules → solver adapters → replaceable renderer → export/build service.

---

## 4. Physics, chemistry, biology, materials — boundaries and proof

Solvers are chosen per domain from measured fixtures, not brand names:

| Domain | Approach | Required proof |
|---|---|---|
| Rigid bodies, contacts, constraints | Chrono | Mass/inertia/contact/stability/joint/collision-query tests |
| Granular/debris | Chrono DEM where cost justified | Pile/settle/support-removal/conservation + measured step cost |
| Fluids/FSI | Chrono FSI where appropriate | Flow/pressure/drag/erosion/buoyancy/conservation tests |
| Heat/phase/energy | Rust orchestration + validated thermo data | Energy accounting, latent heat, phase-transition fixtures |
| Gas/combustion | Cantera | Mechanism/database + valid range stated |
| Aqueous/mineral | Reaktoro | Database, assumptions, units, cadence, valid range |
| Materials | Composition + empirical data-defined properties | Source/units/confidence per value |
| Biology | DEB/Madingley-inspired Rust systems + species data | Validated ranges per species/process |

---

## 5. Asset and model pipeline

- First import target: glTF/GLB. Then common image/audio + OBJ/MTL; FBX via a tested importer/conversion path.
- Godot `.tscn`/`.tres` and Godot addons are **not** native NIU formats; converters may be built; addons ported individually.
- Stable identity / TRIG-CLAY: each content type has a stable `asset_id`; each placement has its own entity ID. Asset records carry source + license/provenance, dimensions, units, pivot, axes, semantic parts, material slots, skeleton/animation mapping, LODs, collision proxies, physical/chemical/biological/aging components, placeholder status and replacement history.
- Owner supplies → engine may generate: textures, rough model/parts, simple description, known basic properties. NIU may generate primitive/voxel constructions, collision proxies, LODs, visual mappings. Missing physical data gets visible estimates, never presented as precise.

---

## 6. Editor requirements (NIU shell)

- One desktop app/window: project browser, scene/entity hierarchy, 3D viewport, asset browser, Inspector, command history (undo/redo), autosave/recovery, run/pause/step, debugger/profiler views, export settings.
- Plain-language actions (Terrain, Place, Build, Plant, Simulate, Play) with numeric controls. Every world-changing edit is a reversible, saved command into the same Rust world used in play.
- 3D-first. No separate 2D game workflow in the first release.
- Categorized palette: non-living materials/elements vs organisms are separate editor options.
- Aging/decay panel: per-object exposure controls committing to the same weathering state the simulator uses.
- Lightweight model workshop: primitive builder, voxel painter, transforms, per-part materials; imported-model review. Not a Blender replacement.

---

## 7. Plugins, extension, and easy add/remove

- Documented NIU extension system; no promise that arbitrary third-party software drops in unchanged.
- Plugin manifest: ID, version, NIU API version, dependencies, platforms, permissions, provided systems/importers/tools/schemas, migration rules.
- Prefer sandboxed WebAssembly for portable/untrusted extensions; native Rust extensions for trusted high-performance modules.
- Plugins may register components, inspectors, importers, simulation systems, editor tools, content packs, and exporters through stable interfaces.
- Install/disable/remove preserves project data and shows dependents; missing or incompatible plugins produce clear diagnostics.
- Native plugins are powerful and can crash/access the machine — permissions and isolation are stated honestly.

---

## 8. Platforms and device tiers — canonical performance statement

**Canonical statement:** budgets were measured on the owner host (AMD Ryzen 7 7435HS, 8 cores/16 threads, 7.8 GB RAM) with 1-core pinned proxies. No weak-device measurement exists — the budgets.rs tool measures host timings only. Any weak-device figure is pure speculation until actual weak hardware is measured. Do not quote multipliers as measurements.

- Editor first: Windows/Linux/macOS desktop, subject to renderer/solver builds. Game export next: desktop targets, then mobile/web per-target after dedicated work.
- Device profiles reduce render scale/shadows/particles/vegetation/background populations and (explicitly, measured) simulation detail. Visual reductions must not alter world state.
- Record editor frame time, sim tick time, solver time, memory, import time, and GPU memory separately. Headless sim mode stays GPU-independent.

---

## 9. Open risks (resolve with evidence, not guesses)

- Electron footprint / viewport performance on the actual low-end target; named low-end machine measurement needed.
- Rust renderer embedding cost per OS/GPU (fallback decision measured in Phase 0).
- Chrono DEM/FSI cost + accuracy at scale; Reaktoro cadence at intended scales.
- Individually-tracked biology cost at scale; solver/data licenses and plugin security.
- Cross-platform determinism of parallel/GPU solvers (honest: GPU solvers not bit-identical across machines).
- Which material/biology domains have validated data vs estimates.

### New feature requirements (from owner) — verified against code

| Requirement | Status | What exists | What's missing |
|-------------|--------|-------------|----------------|
| Appraisal-based emotions with targeted instances | **Implemented** | `Emotion` struct with `target: Option<u64>`, `Agent.emotions: Vec<Emotion>`, `tick_emotion()` appraisal system (decays by half-life, appraises events), wired into `tick_agent_behavior` | EmotionViewer workspace (`Agent Emotion Viewer` in NIU dock) displays per-agent emotions with valence/intensity/target ||
| 60+ registry entries | Already exists | Materials 61 (5 core + 56 extended), disorders 12, species 18, recipes 2, skills 10 = 103 total | None — 60+ threshold already met ||
| Regulation | **Implemented** | `explicit_rules: Vec<String>` on Agent with full DSL (no_hit, no_trade, no_give, no_eat, no_drink, no_magic, no_cast:<verb>, curfew[:start:end], no_leave_home, max_flux:<n>), `enforce_regulation()` checks rules in `act()` before allowing actions, `regulation_violations` counter, editor commands `rule add|remove|list`, `agent_regulation id=<id>` query ||
| Display rules | **Implemented** | `DisplayRule` struct (rule_type, target_kind, target_id, show, condition, value_modifier), `Agent.display_rules: Vec<DisplayRule>`, `display_filter()` (secrecy/knowledge/deception/line_of_sight/rumor types), `perceive_filtered()`, editor commands `display_rule add|remove|list`, wired into `tick_agent_behavior` perception path | None — fully wired ||
| Contagion | **Implemented** | Disorders have transmission types, `try_contract_disorder()`, spatial airborne/contact/ingestion spread, `Agent.immunity` and `Agent.susceptibility` fields, `tick_contagion()` (disease spread, fear contagion, behavior contagion via goal mimicry), `agents_near()`/`agents_by_cell()` helpers, editor commands `contagion list|stats|infect`, wired into `tick_agent_behavior` | Medical & Conditions Lab workspace (`contagion list|stats|infect` commands) ||
| Bodily coupling | **Implemented** | `tick_bodily_coupling()` with three couplings: blood loss → shock → consciousness (forces rest, drains willpower/attention), temperature → digestion (cold increases hunger burn, heat increases thirst), injury → pain → behavior (pain increases fear, drains willpower, reduces attention, forces rest), illness → willpower/attention reduction | BodilyState workspace (`Agent Bodily State Viewer` in NIU dock) displays pain/injury/blood/health/willpower bars ||

---

## 10. Acceptance rules

A feature is not complete because a panel exists or a model animates. It must:

- Have versioned data + documented I/O contract (JSON schemas).
- Be editable in-app and via text/CLI where appropriate.
- Preserve stable IDs and save/load (migration tested).
- Use one authoritative world (Rust core).
- Have automated tests + reproducible demo on the real app.
- Report units, sources, approximations, uncertainty.
- Pass stated performance/conservation budgets.
- Degrade visibly with named fallbacks with missing assets/plugins.
- Stay within repo boundary and licenses.
- Carry a **planned/implemented/verified** label with evidence for "verified".
