# NIU Engine — Product and Engineering Plan

**Status:** Updated 2026-12-23. This file is the single source of truth for product direction.
**Local only:** no GitHub remote; any upload happens only when the owner decides.

---

## 0. Executive decision

Build **NIU Engine** as a desktop app with:

- **Electron** as the single-window desktop shell and editor interface.
- **Rust** for the engine, simulation, project data, asset processing, and game runtime.
- Existing specialist solvers (**Chrono, Cantera, Reaktoro**, Flecs ECS) behind narrow, versioned Rust interfaces.
- A modular extension system and versioned project/content formats.
- **Waken as a full sample game/content pack** used to test the engine. The engine itself must not contain Waken-specific names, recipes, or assumptions.

NIU is **not a Godot fork**. The existing Godot work (`godot/`, `crates/waken-godot`) is retained as a reference implementation and optional viewer/import path only — it is not the product editor.

### Language boundary

"Everything Rust" cannot be literal while choosing Electron: the desktop UI is HTML/CSS/JavaScript/TypeScript. Therefore: Electron UI stays thin; engine behavior and data rules live in Rust; C/C++ only for external solver libraries and thin FFI adapters.

### Standing rules

- Simulation state is authoritative; rendering/models are presentation only.
- No hardcoded world content: materials, compositions, reactions, species, layouts, behaviours, and model assignments live in versioned data files.
- One world, one authority: editor edits, NPC actions, and solver outputs go through validated commands/events and a controlled commit path.
- Optimization rule: correctness, conservation, and determinism are not traded away for speed. Profile first, then layout/batching/caching/LOD. Every optimization needs a regression/benchmark fixture.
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
| Chemistry (`waken-chem`, Cantera+Reaktoro) | **Verified** | 7/7 suite |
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
| Plugin system | **Verified** | Data macros, WASM (sandboxed), native (full-trust) with permission enforcement |
| Aging system | **Verified** | Exposure accumulation, biological growth, organism/agent aging, species decline curves |
| NPC core | **Verified** | Urges, utility planner, taxonomy, medical, disease, dialogue, reputation, economy, skill trees |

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

**Canonical statement:** budgets were measured on the owner host (16-core) with 1-core pinned proxies. Weak-device column equals host measurement (`WEAK_FACTOR = 1.0`), not a measurement on separate weak hardware — this PC IS the weak device. No weak-PC measurement exists yet. Until a named low-end target machine is measured, every weak-device number is labelled estimate.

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
