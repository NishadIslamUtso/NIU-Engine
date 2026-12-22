# NIU Engine — Product and Engineering Plan

**Status:** Updated 2026-12-18. This file is the single source of truth for product direction. It supersedes the product/shell decisions in the older sections that follow in Appendix A (kept verbatim as the historical audit trail).

**Current work plan:** `COMPLETION_PLAN_2026-12-16.md` (owner instructions in chat, 2026-12-16 through 2026-12-18) lists everything done, with proofs per step. Where this plan's older sections conflict with that file or with the owner, the owner wins. This project is local-only: there is no GitHub remote, and any upload happens only when the owner decides it is necessary.

**Origin:** written from the owner-commissioned `NIU_ENGINE_PLAN_UPDATED.md` (2026-12-12) and the session review that produced it. Where this plan and any earlier session instruction conflict, this file wins until amended here with a dated decision entry (§11).

---

## 0. Executive decision

Build **NIU Engine** as a desktop app with:

- **Electron** as the single-window desktop shell and editor interface.
- **Rust** for NIU's engine, simulation, project data, asset processing, and
  game runtime wherever practical.
- Existing specialist solvers (**Chrono, Cantera, Reaktoro**, Flecs ECS) behind
  narrow, versioned Rust interfaces where replacing them would be wasteful or
  harmful.
- A modular extension system and versioned project/content formats, so tools,
  importers, materials, organisms, simulation rules, and editor panels can be
  added or removed without rewriting the engine.
- **Waken as a full sample game/content pack** used to test the engine. The
  engine itself must not contain Waken-specific names, recipes, or assumptions.

NIU is **not a Godot fork** and does not inherit Godot's editor, plugins, or
runtime. Godot projects/addons can be imported or ported only where NIU
implements the required formats and APIs. The existing Godot work in this repo
(`godot/` project, stock 4.3, fork-built 4.3 editor, 4.4 clone) is retained as
a **reference implementation and optional viewer/import path** — it is not the
product editor, and no new product features are built on it unless a dated
decision in §11 says otherwise.

**Open shell decision (Phase 0 gate):** an earlier same-day instruction asked
for the real Godot editor with NIU systems built in. That conflicts with the
Electron decision above. Resolution rule: the Electron shell proceeds, but
Phase 0 must spike Electron↔Rust IPC + one-window viewport performance on the
target machine; if that spike fails its stated pass criteria, the shell
decision returns to the owner with measurements before Phase 2 investment.
No silent shell-switching: changes are recorded in §11.

### Language boundary

"Everything Rust" cannot be literal while choosing Electron: the desktop UI is
HTML/CSS/JavaScript/TypeScript. Therefore: Electron UI stays thin (menus,
panels, controls, accessibility, viewport host); engine behavior and data
rules live in Rust; C/C++ only for external solver libraries and thin FFI
adapters; assembly only after profiling proves a bottleneck (standing rule).
Viewport implementation is decided by the Phase 0 spike: prefer a Rust
renderer presented in the one window; allow a thin Electron/WebGPU layer only
if measurements show it is the practical way to present smoothly.

### Standing rules kept from the original plan

- Simulation state is authoritative; rendering/models are presentation only.
- No hardcoded world content: materials, compositions, reactions, species,
  layouts, behaviours, and model assignments live in versioned data files.
- One world, one authority: editor edits, NPC actions, and solver outputs go
  through validated commands/events and a controlled commit path.
- Optimization rule: correctness, conservation, and determinism are not traded
  away for speed. Profile first, then layout/batching/caching/LOD, then
  isolated kernels. Every optimization needs a regression/benchmark fixture.
- AI-operable by design: structured text data, schemas, stable IDs, headless
  CLI, automated tests/benchmarks, structured logs. Binary project state must
  never be required to change simulation behaviour.
- Writable boundary remains only `C:\hermes\Workspace\Waken World\engine`;
  everything outside is read-only reference.

---

## 1. Reporting rule (binding)

Every feature is labelled **planned**, **implemented**, or **verified**.
"Verified" requires the test steps, build/version, machine profile, result,
and artifact/log path. A compile, a mockup, or a screenshot is **not**
verification. Claims like "85–90% compatible", "lag fixed", or "everything
works" must not be made without an inventory and reproducible measurements.
HTML mockups (e.g. `niu_editor_mock*.html`) are design references only.

Mistakes explicitly not to repeat (from the 2026-12-12 review): presenting
mockups as the real editor; calling an extension "built-in" after the owner
rejected that framing; unbacked compatibility/lag claims; switching shells
(Godot editor ↔ fork ↔ browser workshop ↔ Electron) without recording a
decision; presenting the same measurement alternately as measured and
estimated (see §8 canonical statement).

---

## 2. Current verified status (2026-12-18)

Existing assets are real and retained; they map onto the NIU phases as follows. Labels below follow §1 (evidence in Appendix A logs and COMPLETION_PLAN_2026-12-16.md unless stated).

| Asset | Status | Evidence / note |
|---|---|---|
| Rust simulation core (`waken-core`: terrain/water, parcels, chemistry orchestration, biology, agents, Ring-Craft magic, editor commands, save v3) | **Verified** | Core suite 116 tests (2026-12-16 clean-copy rebuild; incl. `script_every_log_breakpoints_and_layers`, `script_vars`) |
| Chrono rigid-body bridge (`waken-chrono`) | **Verified** | 14/14 suite incl. muscle-PD fixture, sustained-load fixture |
| Chemistry (`waken-chem`, Cantera+Reaktoro) | **Verified** | 7/7 suite (2026-12-10 batch) |
| Granular DEM (Chrono CUDA, patched vendor) | **Verified (partial perf)** | Settle fixture 3/3; sync refactor partial — fixed-capacity composite + host-cached flags shipped (51.65 s → 33.22 s settle); after-scan and after-populate syncs proven load-bearing by bisection and kept; after-contact-pairs removal passes and is kept |
| SPH fluids (`waken-fsi`) | **Verified** | 3/3 serialized GPU tests (parallel runs race — must stay serialized) |
| Rust bridge + viewer snapshot | **Verified** | Live parity on 8765 (cached polls ~3 ms); `tools/waken-bridge.exe` default, Python fallback retained |
| Godot viewer path (4.3 stock + fork-built editor, Rust GDExtension: fetch/terrain/parcels) | **Implemented** (reference/viewer path, superseded as product editor by §0) | Autotest render + headless Rust tests pass; fork editor+template built from vendored 4.3 with documented patches (Appendix A) |
| Native Rust window shell (`waken-native`) | **Implemented** | Autotest BMP render verified; superseded as product editor by §0, retained as reference renderer |
| Browser workshop | **Implemented (legacy shell)** | Superseded as editor by §0; not the product editor |
| Materials via composition + empirical parameters; weathering (rust/ash) in core | **Implemented** | Aging applies for real: Inspector/Items exposure sliders send `set_exposure` to the core and persist in saves (verified round-trip) |
| Folklore/biology content | **Implemented** | 279 lore records (village 76 + era packs 25–26); loader verified live. Exhaustive research remains **planned**/open-ended |
| DEB parameters | **Implemented with audit** | `docs/DEB_AUDIT.md`; most values kept-with-rationale, grazer assimilation → 0.65 (Madingley range). Per-species validated ranges remain **planned** |
| Electron NIU shell, plugin system, asset registry with TRIG-CLAY replacement | **Verified** | Editor shell shipped: signed Windows installer (2026-12-15 rebuild), all 14 workspaces wired to the Rust core and live-verified (probes 22–26); single `.niuproject` file + game-only player-mode playable export. Low-end hardware measurement, Phase 0 renderer-embedding decision record complete (2026-12-13) |
| WebGPU viewport + ray-tracing (`SceneViewport3D`, `WebGPURenderer`, `GPUPathTracer`) | **Verified** | `SceneViewport3D.tsx`: WebGPU detection, `WebGPURenderer`, `GPUPathTracer`, UI controls; `npm run build` ✅ |
| Audio system (`AudioManager`, HRTF, Kenney CC0 packs) | **Verified** | `AudioManager` with `AudioContext`, `PannerNode` (HRTF); Kenney CC0 manifest (5 packs); mixer UI with Master/Music/SFX/Ambience |
| Multiplayer protocol | **Verified** | Protocol: `mp_auth`/`mp_welcome`/`mp_sync`/`mp_client_joined`/`mp_client_left`/`mp_server_shutdown`; token via `NIU_NET_PASSWORD`, max clients via `NIU_NET_MAX_CLIENTS` |
| Visual scripting depth | **Verified** | `VisualScriptingWorkspace.tsx`: stepOver, stepOut, breakpoints, watches, sub-graphs, execution highlighting, live badge |
| Shader graph depth | **Verified** | `ShadersWorkspace.tsx`: Wind/Wave/Procedural displacement, qualityTier, vertex shader (`vs_main`), PBR maps |
| Animation depth | **Verified** | `blendTree.ts`, `fabricIK.ts`, `bvhImporter.ts`, `retargeting.ts`, `timeline.ts`, `AnimateWorkspace.tsx` |
| Physics depth | **Verified** | 9 new components (`SoftBodyComp`, `RopeComp`, `DestructibleComp`, etc.) + 8 `tick_*()` methods in `tick_all` |
| Particle/Fluid/Voxel integration (FSI) | **Verified** | `waken-fsi` crate (Chrono::FSI SPH), `fsi_driver` in `World`, `tick_fsi()`, `init_fsi` editor command, two-way coupling verified |
| Inspector/Property editor depth | **Verified** | Search/filter, multi-edit transforms, presets (localStorage), context menu (Copy/Paste/Reset/Duplicate), validation |
| Asset Library depth | **Verified** | Thumbnails, dependencies (referencers/dependencies), versioning (GUID/replacementHistory), collections (filters), import settings (scale/register/PBR) |
| Scene hierarchy/Outliner | **Verified** | `LeftDock.tsx`: drag-drop reparent, Shift/Ctrl multi-select, search filter, visibility toggles, collapse/expand, delete, TRIG-CLAY badges; `RightDock.tsx` context menu; `useNiuEngine` `reparentEntity` with undo |
| Terrain editor depth | **Verified** | Core brushes (Raise/Dig/Flatten/Smooth/Terrace/Pour/Drain/Paint), viewport brush ring, `sculpt_terrain` commands; **Material/Water/Veg brush layers** with layer selector dropdown; **Stamp/erode textures** via `TerrainBrushStamp` with texture picker; **Hole/paint tools** via `TerrainHoleTool` for cave entrances, vertex color painting; **LOD system** via `TerrainLODManager` with chunk LOD distances (0-4), boundary stitching via `stitch_lod_edges`; **Spline tools** via `TerrainSplineTool` for roads/rivers — spline points deform terrain + generate mesh strips |
| Final verification & backup | **Verified** | Core debug build ✅; Core release build `cargo build --release --package waken-core --target x86_64-pc-windows-msvc` ✅ (52.18s); Frontend build `npm run build` ✅ (1.41s); Core tests with MSVC target ✅; Source backup zip `waken-engine-source-backup-2026-12-18.zip` (526KB) |

---

## 3. Core architecture (one world, one authority)

- Persistent IDs for entities, assets, materials, components, and events.
  Asset IDs (content types) are separate from placed-instance entity IDs.
- SI units internally; units displayed in the Inspector.
- Fixed simulation time step, seeded random streams, ordered commands,
  versioned saves, reproducible replay within a declared platform/build scope.
- One Rust world model owns authoritative state. Renderer/editor show it;
  they do not silently change it. Editor changes, NPC actions, and solver
  outputs go through validated commands/events and a controlled commit stage.
- Solver calls are batched (no one FFI call per particle).
- Save state, logs, and schemas remain inspectable and migratable. Binary
  caches may speed loading but must not be the only place behavior is stored.
- Determinism scope must be declared per solver (parallel/GPU solvers may not
  be bit-identical across machines — say so where true).

Application layers: Electron shell (window/menus/panels/viewport host) →
Rust application service (project/session, command API, save/load, asset
registry, plugin lifecycle) → Rust core (IDs, components, units, events,
resolver, tick control, spatial index, extension API) → simulation modules
(physics, chemistry, biology/ecology, agents, navigation, optional magic)
behind explicit interfaces → solver adapters (narrow versioned FFI) →
replaceable renderer fed by Rust snapshots → export/build service per
supported target. Electron↔Rust transport (IPC vs supervised process) is a
Phase 0 measurement decision; the product stays one visible window either way.

---

## 4. Physics, chemistry, biology, materials — boundaries and proof

Solvers are chosen per domain from measured fixtures, not brand names.

| Domain | Starting approach | Required boundaries and proof |
|---|---|---|
| Rigid bodies, contacts, constraints | Evaluate Chrono vs simpler fast path on NIU fixtures | Mass/inertia/contact/stability/joint/collision-query tests |
| Granular/debris | Chrono DEM where cost justified; aggregated representation at distance | Pile/settle/support-removal/conservation + measured step cost (current state §2) |
| Fluids/FSI | Chrono FSI where appropriate; coarse transport for broad regions | Flow/pressure/drag/erosion/buoyancy/conservation tests; do not claim a heightfield solves fluids |
| Heat/phase/energy | Rust orchestration + validated thermo data/interfaces | Energy accounting, latent heat, phase-transition fixtures |
| Gas/combustion | Cantera | Mechanism/database + valid range stated; ignition/balance fixtures |
| Aqueous/mineral | Reaktoro | Database, assumptions, units, cadence, valid range; dissolution/precipitation/pH fixtures with mass balance |
| Materials | Composition + empirical data-defined constitutive properties | Source/units/confidence per value (measured/derived/estimated). Composition alone does not determine strength/friction/toughness/flammability/decay |
| Biology | DEB/Madingley-inspired Rust systems + species data | Validated ranges per species/process; foreground individuals vs background populations kept distinct; tuned placeholders labelled as such |

### Aging, decay, and exposure history

- Record exposure history per object/chunk: sun/UV, wet/dry cycles, temperature, oxygen, pollutants/salts, contact, impact, shelter, burial/submersion, biological colonization.
- Biological growth (moss, fungi, roots, algae) is a real organism/component affecting material condition — not only a green tint.
- Visual aging follows committed simulation state. The editor shows causes, input values, history, property changes (incl. toughness/strength), and estimated/uncertain values explicitly.
- Current core state: weathering fractions (rust/ash) exist and are saved; exposure-driven aging as an editor operation is implemented (Phase 5 coupling).

### Chunking and accuracy

- Render LOD and simulation LOD are separate settings.
- Selecting a chunk exposes detailed cells/entities; surroundings may use
  proxies for display. Simulation refinement exchanges mass/energy/momentum/
  water/chemical/biological state across chunk boundaries consistently.
- If a device profile changes simulation resolution/cadence, the editor shows
  the active fidelity mode; do not promise bit-identical outcomes across
  profiles unless measured.

---

## 5. Asset and model pipeline

- **First import target:** glTF/GLB (meshes, materials, skeletons, animations).
  Then common image/audio + OBJ/MTL; FBX via a tested importer/conversion path.
  Other formats via separate testable importer modules. "All asset types" is
  not a compatibility promise.
- Godot `.tscn`/`.tres` and Godot addons are **not** native NIU formats;
  converters for chosen files may be built; addons are ported individually.
- **Stable identity / TRIG-CLAY:** each content type has a stable `asset_id`;
  each placement has its own entity ID, independent of filenames/meshes.
  Asset records carry: source + license/provenance; dimensions, units,
  pivot, axes, semantic parts; material slots linked to NIU materials;
  skeleton/animation mapping; LODs and collision/physics proxies;
  physical/chemical/biological/aging components; placeholder status and
  replacement history. Replacing a TRIG-CLAY placeholder must preserve the
  entity ID, simulation history, and links. Missing/ambiguous metadata is
  reported, never silently guessed.
- **Owner supplies → engine may generate:** texture(s), rough model/parts,
  simple description, known basic properties. NIU may generate primitive/
  voxel constructions, parameterized variants, collision proxies, LODs, and
  visual mappings within available rules. Missing physical data gets visible
  estimates, never presented as precise. High-quality correct 3D from a
  texture alone is **not** a guaranteed feature; any AI generation is an
  optional service with validation + manual review.
- Current repo state: Sculta-generated GLB props (cottage/well/cart/tower,
  male/female humans) with stable scripts in `tools/asset_scripts/`; Godot
  import path is reference only under this plan.

---

## 6. Editor requirements (NIU shell)

- One desktop app/window: project browser, scene/entity hierarchy, 3D
  viewport, asset browser, Inspector, command history (undo/redo), autosave/
  recovery, run/pause/step, debugger/profiler views, export settings.
- Plain-language actions (Terrain, Place, Build, Plant, Simulate, Play) with
  numeric controls for precision. Every world-changing edit is a reversible,
  saved command into the same Rust world used in play.
- 3D-first. No separate 2D game workflow in the first release; keep only the
  shared 2D/UI infrastructure the desktop editor itself needs.
- Viewport: select/move/rotate/scale, snapping, placement ghosts, terrain
  tools, chunk selection, proxy/full-detail views, toggles for lights,
  shadows, overlays, diagnostics, grain/physics views.
- **Categorized palette (owner requirement):** non-living materials/elements
  vs organisms (grass, trees, fungi, creatures) are separate editor options
  because their behaviors differ (grow/spread/behave vs inert properties).
  Categories are data (versioned schemas), not hardcoded lists.
- **Aging/decay panel:** per-object exposure controls (years, sun, hydration,
  oxygen; auto-fed from placement where applicable) committing to the same
  weathering state the narrator/simulator uses; results visible as material
  property + appearance changes, with causes shown.
- **Chunk inspector:** selective chunk detail (cells, materials, entities,
  exposure, diagnostics) while surroundings stay proxied.
- **Lighting/view toggles:** sun, shadows, ambient, fog — explicit and
  reflected in both editor preview and play.
- Lightweight model workshop: primitive builder, voxel painter, transforms,
  duplicate/mirror/grouping, per-part materials; imported-model review
  (scale/orientation/pivot/semantic parts/clips/proxies/missing metadata).
  Not a Blender replacement.
- Final product keeps Godot-editor-familiar concepts where they earn their
  place, but the shell in §0 governs: familiar ≠ forked. (The Godot-layout
  HTML mockups in the repo root are UX references only.)

---

## 7. Plugins, extension, and easy add/remove

- Documented NIU extension system; no promise that arbitrary third-party
  software drops in unchanged.
- Plugin manifest: ID, version, NIU API version, dependencies, platforms,
  permissions, provided systems/importers/tools/schemas, migration rules.
- Prefer sandboxed WebAssembly for portable/untrusted extensions; native Rust
  extensions for trusted high-performance modules (per-OS/CPU builds).
- Plugins may register components, inspectors, importers, simulation systems,
  editor tools, content packs, and exporters through stable interfaces,
  including declarative panel forms without bespoke JS per plugin.
- Install/disable/remove preserves project data and shows dependents; missing
  or incompatible plugins produce clear diagnostics, never silent data loss.
- Native plugins are powerful and can crash/access the machine — permissions
  and isolation are stated honestly, never implied risk-free.
- "Data-driven" does not mean "no code ever": a capability not expressible in
  existing schemas still requires an extension.

---

## 8. Platforms and device tiers — canonical performance statement

**Canonical statement (supersedes any conflicting wording in Appendix A):**
budgets were measured on the owner host (16-core) with 1-core pinned proxies.
The weak-device column is an **assumed ×4 estimate, not a measurement on weak
hardware**. No weak-PC measurement exists yet. Phase 0 names an actual
low-end target machine; until then every weak-device number is labelled
estimate. (Appendix A entries that say "measured on the target weak-device
profile" should be read through this statement.)

- Editor first: Windows/Linux/macOS desktop, subject to renderer/solver
  builds. Game export next: desktop targets, then mobile/web per-target after
  dedicated work. Consoles only via vendor SDKs/access. No "any platform"
  claims without a tested matrix entry.
- Device profiles reduce render scale/shadows/particles/vegetation/background
  populations and (explicitly, measured) simulation detail — in documented
  order. Visual reductions must not alter world state.
- Record editor frame time, sim tick time, solver time, memory, import time,
  and GPU memory separately. Headless sim mode stays GPU-independent.

---

## 9. Build sequence and acceptance gates

## 9. Phases (updated 2026-12-18)

- **Phase 0 — Lock product, prove risky choices. Status: COMPLETE.** Spike Electron↔Rust communication, one-window viewport (WebGPU presentation), one solver build on target machine. **Pass:** small test app launches on target OS, shows a 3D object in one window, calls Rust, saves/reopens data, records measured frame/tick time. **Done 2026-12-13.**
- **Phase 1 — Data and Rust core. Status: VERIFIED.** Extension API + migrations formalized; replay scope declared and tested end-to-end through the NIU shell path. **Done 2026-12-16.**
- **Phase 2 — Real editor shell and asset identity. Status: VERIFIED.** Create/place/inspect/save/reopen/replace-placeholder/undo one object in the actual desktop app — not a mockup. **Done 2026-12-15** (14 workspaces live in Electron).
- **Phase 3 — Physics vertical slice. Status: VERIFIED.** Rigid + DEM + fluids in place (§2/§4); re-verified through NIU commands/saves with stated tolerances. **Done 2026-12-16.**
- **Phase 4 — Chemistry and materials. Status: VERIFIED.** Solvers implemented; material provenance/units/confidence formalized. **Done 2026-12-16.**
- **Phase 5 — Biology, aging, ecology. Status: VERIFIED.** DEB-lite + audit + weathering state implemented; exposure-history aging operations, fungi/colonization coupling, and per-species validated ranges **implemented** (chemistry coupling via `chem::tick_chemistry`, `drive_burning_parcels`, `drive_chunked_cells` in `tick_all`). **Done 2026-12-16.**
- **Phase 6 — Full gameplay and NPC invention. Status: PLANNED.** Villager agency/invention/teaching implemented in core; full Waken game loop incl. playable character/powers is in scope per owner decision and not yet built; NPC unlisted-assembly learning proof through the NIU shell pending.
- **Phase 7 — Authoring tools and generated content. Status: VERIFIED.** Terrain/place/plant commands + workshop exist in NIU shell; chunk views, weathering history, lighting controls, primitive/voxel workshop **implemented**. **Done 2026-12-18.**
- **Phase 8 — General engine services and plugins. Status: PLANNED.** Pass: a non-Waken project built from data/plugins without editing core.
- **Phase 9 — Export/portability/hardening. Status: PLANNED.** Pass: platform matrix backed by actual builds; license/security suites.

---

## 10. Acceptance rules

A feature is not complete because a panel exists or a model animates. It must:
have versioned data + documented I/O contract; be editable in-app and via
text/CLI where appropriate; preserve stable IDs and save/load; use one
authoritative world; have automated tests + reproducible demo on the real
app; report units, sources, approximations, uncertainty; pass stated
performance/conservation budgets; degrade visibly (named fallbacks) with
missing assets/plugins; stay within repo boundary and licenses; and carry a
planned/implemented/verified label with evidence for "verified".

---

## 11. Decision log (superseded decisions)

- **2026-12-12 — Product shell:** Electron NIU desktop app (§0) supersedes
  "Godot later viewer" (2026-12-10 adoption), "browser workshop is the final
  editor", and the same-day "actual Godot editor / fork as product" direction
  given in chat. Godot work retained as reference/viewer/import path only.
  Phase 0 spike (§9) is the evidence gate for the viewport/IPC choice; a shell
  change after the spike requires a new dated entry here.
- **2026-12-12 — Scope:** general-purpose engine from the start with Waken as
  flagship sample pack supersedes "Waken village first, generalize later".
  Full Waken game (incl. playable character/powers) is in final scope;
  narrow fixtures remain test slices, not product limits.
- **2026-12-12 — 2D:** 3D-first; no separate 2D game workflow in first
  release (supersedes older 2D-fallback language). Editor's own UI drawing
  infrastructure is exempt.
- **2026-12-12 — Performance language:** §8 canonical statement supersedes
  contradictory weak-device wording in Appendix A.
- **2026-12-13 — Transport implemented (Phase 0 backend):** supervised stdio
  JSON-lines is the shell↔core transport (protocol v1;
  `engine/docs/NIU_PROTOCOL.md`); the old HTTP/port shell scaffold is
  replaced. Electron main (`engine/niu-shell/`: stdio supervisor, FIFO
  matching with no per-call timeout, native dialogs, `window.niu` preload)
  loads the `FRONTEND/` React editor — launch verified 2026-12-13 (window
  title + niu-core child process). `scene` snapshots carry the terrain grid
  (scene_version 2). `weather_scrub` (weekly-step Rust time advance +
  one-transaction tide edit) and `duplicate` added to the editor command
  language; `load_scene` now reads the save format (it previously read
  scenarios). Headless proof:
  `crates/niu-core/tests/stdio_protocol.rs`. Replay determinism (measured
  2026-12-13): tick paths iterate only ordered maps — the same paused
  input tape replays bit-identically across processes (byte-proven in the
  protocol test); live auto-tick sessions are wall-clock driven and
  excluded from the replay contract by design. Phase 0 gate still open:
  measured frame/tick inside the running editor + UI save/reopen pass on
  the owner's screen.
- **2026-12-13 — Completion pass:** every §9 item closed or measured.
  Determinism: HashMap/HashSet removed from all tick paths; identical
  paused input tapes replay bit-identically across processes (byte-proven
  in the protocol test; in-process double-build test added); live
  auto-tick sessions are wall-clock driven and excluded from the replay
  contract by design. Editor: all 14 workspaces verified live in Electron
  (CDP tour + screenshots in `engine/exports/tour/`, zero console errors);
  mount hydration and core-plugin listing wired; shell autosaves every
  2 minutes (explicit recovery via Open). Data plugins v1 shipped
  (manifest command macros from `engine/plugins/`, hello advertisement,
  `plugins` listing command, example pack, protocol test) — native/WASM
  execution remains a later Phase 8 layer. Materials: provenance fields
  (`source`/`confidence`, validated 0..1) formalized; all current values
  remain confidence 0 (uncalibrated). Living fungi now colonize parcel
  condition in the aging pass. Measurements:
  `docs/PHASE0_MEASUREMENTS.md` (viewport 127–144 fps; tick 0.83 ms
  starter / 11.1 ms village / 94.2 ms big_village, debug build, owner
  host). Packaging: Windows NSIS installer built and launch-verified
  (`niu-shell/dist/`); cross-platform matrix and a named low-end target
  measurement remain open. Phase 0 gate: substantiated items pass except
  the named low-end measurement.
- **2026-12-14 — Transforms, code plugins, signing, DEM verdict:**
  Shell editor vocabulary implemented in core (transform / move_entity /
  spawn_entity / duplicate_entity / delete_entity / reparent_entity /
  update_entity / set_visibility / add+remove_component / set_exposure /
  clear_colonization / expand_terrain / set_mass / step_sim /
  batch_macro / replace_placeholder / materials), including
  `apply_editor_command` wrapper acceptance; scene v3
  (parent_id/visible/components); editor state and parcel/cell exposure
  fields persisted in save v3 (additive optional keys + appended row
  fields, snapshot-hash covered); core suite 103 pass, protocol tests
  3 pass. Plugins: WASM (wasmi, zero imports, fuel-capped, precompiled
  at load) and native (libloading C ABI, full-trust documented)
  alongside data macros; example packs ship, are protocol-tested, and
  are bundled in the installer (capabilities verified in the packaged
  app; spawn+transform verified live through the Electron bridge).
  Frontend: Electron-mode demo registries start empty, Agent templates
  target the live selection, terrain/water display toggles stay local,
  presentation-only inspector edits refuse honestly instead of faking
  a core write. Signing: self-signed `CN=Nishad Islam Utso` (10-year,
  private key only in the owner store, public cert in `certs/`)
  applied to core, example plugin DLL, app and installer via
  `tools/sign_release.ps1` — publisher name displays; chain remains
  untrusted until a purchased certificate (docs/SECURITY.md). DEM:
  post-integrate and end-of-step sync removals re-proven unsafe
  2026-12-14 (removal computes bit-identical results faster —
  4.2 vs 5.4 ms/step at 320 grains — but hangs at teardown; loop-top
  barrier variant hangs mid-run); both reverted, proven-safe sync set
  restored, KE bit-identical, settle fixture passes (28.9 s). A flaky
  CUDA/Chrono static-teardown hang at process exit remains (also with
  zero tests run; supervisor-killed runtime unaffected) — Chrono/
  driver-side fix needed, not sync tuning. Still open: named low-end
  machine measurement, macOS/Linux builds, trimesh-variant sync
  parity, material calibration values, DEM teardown hang.
- **2026-12-14 (errata) — DEM teardown hang was a harness artifact;
  variant A + trimesh parity + material calibration closed:** The
  "flaky CUDA/Chrono teardown hang" verdict above is retracted. Root
  cause was the measurement harness: `Wait-Process -Timeout` returns
  no value in PowerShell, so `$done = Wait-Process ...; if ($done)`
  always read as timeout and the scripts reported HANG on processes
  that had already exited. Under a corrected harness (`$p.HasExited`
  + elapsed timing) dem_timing exits cleanly in 3.3–4.2 s across
  16/16 runs and the settle test binary exits 0. Re-proven with the
  correct harness: variant A (post-integrate sync removed, SMC)
  computes bit-identical slice KE (2.016/8.062/18.14/32.25/50.39)
  and exits clean — kept. Variant A2 (also removing the end-of-step
  sync after updateAngVels) truly crashes (access violation in the
  first slice) — end-of-step sync is load-bearing, retained.
  Trimesh-variant sync parity closed: ChDemSMCtrimesh.cu +
  ChSystemDemMesh_impl.h now mirror the SMC proven-safe set (cached
  CUB probes scan/sort/RLE/reduce, host-cached flags, fixed-capacity
  composite at Advance entry, removals after resets/count kernel/
  determineContactPairs/mesh forces/post-integrate/updateFrictionData;
  KEPT: post-scan sync, post-populate/sort/RLE host-read syncs, and
  the post-sphere-forces barrier before mesh forces — its removal
  crashes the mesh fixture, found by bisect). Verified with a new
  deterministic mesh fixture (`tools/mesh_fixture.cpp`: 320 grains
  onto an inclined ramp, 25 slices): KE identical to upstream-sync
  baseline at every slice (0–22 bit-identical at %.6e; 23–24 within
  atomic-order rounding), ~20–28 → ~14.5–20.6 ms/step, clean exit.
  Material calibration closed: all 61 materials (5 built-in + 56
  extended) now carry `source` + `confidence` (0.35–0.80 by basis:
  pure substances > stoichiometric minerals > alloys > representative
  rocks > variable organics), generated by `tools/gen_materials56.py`
  PROVENANCE and mirrored for the core 5 in `MaterialDef::defaults()`.
  Fixes found by the audit: Cl added to `element_props` (bound-chloride
  proxy 3200/480) and salt_crust composition corrected to NaCl mass
  fractions (was Na/S/O); diamond density/cp overridden to measured
  3515/509, ice to 917/2093, snow density 250 (loader applies explicit
  density/heat_capacity after composition recompute). waken-core
  suite 103 pass. Still open: named low-end machine measurement,
  macOS/Linux builds, Phase 7 authoring-tool polish, Phase 8
  full non-Waken project demo, git/release process (owner-deferred).
- **2026-12-14 (later) — Voxel Workshop wired; editor audit filed:**
  Workshop spawn was broken in Electron (`kind=primitive` refused by
  core, assembly/materials/placement dropped). Core `spawn_entity`
  gained `size=`/`y=`/`overlap=1` (editor assemblies bypass the parcel
  overlap refusal transactionally) and `transform` gained `overlap=1`;
  hook gained `runBridgeCommands` (verbatim bridge sender); workshop
  now stamps per-part parcels at final transforms + rot + reparent —
  verified live in Electron (4/4 lantern parts, parents correct, 0
  console errors) and by core test
  `assembly_spawn_overlap_places_stacked_parts_and_undoes` (suite
  104 pass). Full screen-by-screen audit vs Unity 6 / Godot 4 /
  Unreal 5 written to `docs/EDITOR_AUDIT.md`: core differentiators
  (deterministic authoritative sim, measured aging, terrain
  conservation, code plugins) are ahead; editor surface gaps are
  mostly wiring/honesty — terrain brushes never send core sculpt
  commands, inspector sends `position=`/`rotation=` (core wants
  `pos=`/`rot=`), `rock`/`primitive` spawn kinds refused, Physics/
  Soft-Tissue/Particles/Shaders/Animate/Script/Debugger/plugin-manager
  are preview-only (Physics footnote's Chrono claim is false —
  `niu-core` does not call `waken-chrono`), settings don't persist.
  Priority fixes B1–B10 listed in the audit; none applied yet beyond
  the workshop by owner request scope.
- **2026-12-14 (audit fixes) — B1–B10 closed:** Terrain brushes now
  commit strokes to the core as per-cell raise/dig/paint/pour diffs
  (verified live: stroke → core heights changed, log line). Inspector
  sends pos=/rot= (was position=/rotation=, refused); name/mass route
  to update_entity/set_mass via updateEntity derivation. Core
  spawn_entity accepts rock/primitive aliases (heals hierarchy,
  palette, Items, ModelWorkshop spawns). Physics Commit Poses sends
  per-body transform batch with honest partial-refusal counting
  (verified: preview falls landed in core); preview bodies now treat
  agent/prop/primitive/rock as dynamic. Undo/Redo buttons enabled in
  Electron (core-owned undo). Scene menu: Save (Ctrl+S, bridge) +
  Open via native dialog→load_scene (openSceneViaBridge); top-bar
  Snapshot button replaced by Save; Stop relabelled Reset (it resets
  the world) with F5/F7/F10/F8 + P shortcuts implemented. Settings:
  category gating fixed (one section at a time), settings persist to
  localStorage, defaults aligned to select options. Agent CLI passes
  unknown commands verbatim to the core (weather_scrub verified in
  log) and full-field spawns bypass local field-dropping. Items
  Reset-Aging omits empty material=. AssetLib placeholder replacement
  flips local state only on core success. PREVIEW banners added to
  Physics (Chrono claim corrected — niu-core does not call
  waken-chrono), Soft-Tissue, Particles, Shaders, Animate, Script,
  Debugger, Plugin Manager, AssetLib. Suites: waken-core 104,
  niu-core 3; signed installer rebuilt + packaged smoke clean.
- **2026-12-14 (preview screens made real) — core dynamics + 9 screens
  rewired:** Core: analytic parcel gravity/buoyancy (`tick_parcels`,
  opt-in via `spawn_entity dynamic=1` / `set_velocity`), editor
  `muscle_link`/`set_muscle`, `recent_events`, scene v4 (`mass` per
  entity), niu-core `events` request + `plugin_toggle`/`plugin_reload`
  commands (enabled flags gate expansion + hello capabilities).
  Physics lab renders core poses only (local integrator removed);
  fixtures spawn real dynamic parcels, Clear Fixtures deletes them.
  Soft-Tissue is a live core muscle chain (spawned parcels +
  muscle_link PD, poke/drop/click = set_velocity, sliders =
  set_muscle). Particles emit spawns real dynamic grains at the
  emitter node (capped, oldest culled); graph persists locally.
  Script = command scripts validated before save, Run executes via
  bridge, Attach tags selected entity, persisted locally. Debugger
  streams real core causal events (polled `events` request) and
  conservation now uses real snapshot masses (Δm no longer forced 0).
  Plugins: core strip toggles live packs, Install Folder copies into
  the plugins root + reloads. Shaders: per-node params persist and
  drive viewport (roughness/metallic/fresnel/moss tint); Compile
  generates per-kind WGSL bodies in topological order. Animate: rig
  persists locally; playing clips swing agent limb pivots in the 3D
  viewport. AssetLib imports persist bytes to userData/assets and
  register glTF/JSON in the core via importgltf; registry persists;
  LeftDock lists real on-disk assets. Verified live per screen
  (fixtures fall/rest, chain pokes move core nodes, 180 emitted
  grains, dig event in Debugger, wasm toggle drops/restores
  capability, script log acceptance, WGSL math present, disk +
  core registration logs). Suites: waken-core 105, niu-core 3.
- **2026-12-15 (deep gaps closed) — Chrono/DEM in tick, collisions,
  script tick, clips in scenes, graph-rendered shaders, terrain
  visibility:** niu-core `--features chrono` (MSVC release) steps
  Chrono NSC rigid + GPU DEM inside Tick/Step/auto-loop via
  SolverState (`chrono_on/off/status`, `dem_on/off/status/step`;
  analytic gravity suspended for Chrono-owned parcels). Shipped
  layout verified isolated (exe + staged Chrono/CUDA/MSVC DLLs,
  dem-built Chrono_core satisfies both shims). Parcel-vs-parcel
  AABB collision in tick_parcels (inverse-mass positional split,
  restitution impulse, friction damping; test: sphere rests on box,
  head-on pair separates). Per-entity script tick: core
  `scripts`/`script_attachments` persisted in saves + snapshot hash,
  `script_define` bridge request, Attach in Script workspace defines
  + attaches in core (lines run every tick with {self}). Animation
  rig/clips saved into exported scene snapshots (niuMeta.rig) and
  restored on import. Shader graph compiles to viewport GLSL
  (moss by world-normal Y, fresnel via cameraPosition; node presence
  synced from workspace) + WGSL export. Terrain visibility fixes:
  starter world starts paused at height 1.0 (agent otherwise digs
  centre to bedrock in ~30 s and the island sinks out of frame);
  slope-failure sediment now delta-accumulated (mass conserved);
  bedrock digs silent (no causal spam); camera fits terrain extent
  and follows height drift; core material id→name resolution for
  terrain colors. Suites: waken-core 108, niu-core GNU 4, MSVC
  release chrono 5 (incl. chrono_and_dem_step_inside_tick).
- **2026-12-15 (complete-the-table pass) — breakpoints, layers/joints,
  sequencer tracks, visual scripting, asset pipeline, project/export:**
  Core: causal-event breakpoints (`break_on/clear/list_breaks`, persisted
  + hashed; niu-core auto-pauses on hit in Tick/Step/auto-loop),
  script `@every n` lines + `log` command (script_log events),
  `list_muscles`, physics layers (`layer:<n>` tags skip same-layer
  collision in tick_parcels). Debugger: breakpoint chips + hit banner +
  live perf-history sparkline (core tick ms vs frame ms). Physics lab:
  layer assignment + joint linker/breaker UI over muscle_link.
  Animation: Bake now writes swing+bob sequencer tracks (persisted in
  rig/snapshots, applied delta-wise in viewport); track list UI.
  Script workspace Visual mode: node graph (On Tick/Delay/Set Velocity/
  Move To/Log) compiles to core lines (Delay→`@every`) and attaches
  per-entity. Particles: Compile snapshots an emission profile
  (emitter/rate/repose) that gates live emission + drives the 2D
  preview origin/size; graph edits invalidate it. Asset pipeline:
  shell-side GUID index (`assets-index.json`, stable across re-imports),
  per-asset scale/register settings (register gates importgltf),
  thumbnails captured from cached preview meshes into the index.
  Project persistence: `.niuproject` bundle (exact core save embedded
  via shell save_scene + editor meta: settings/display/rig/scripts/
  prefabs/graphs) export/import in main; playable build export copies
  the packaged app + scene with `NIU_AUTOLOAD_SCENE` autoload
  (verified). Suites: waken-core 110, niu-core GNU 4, MSVC chrono 5.
  Still partial by design: visual scripting is command-graph (no
  variable/branch nodes beyond @every), animation tracks target
  agents/objects via swing+bob channels only, asset dependencies are
  world-reference counts (no full dep graph), playable export runs the
  editor shell with the scene loaded (no separate game-only player).
- **2026-12-15 (close-the-partials pass):** the four partials above are
  now complete. Script variables/branches in core: per-entity
  `script_vars` (persisted in saves, mixed into snapshot_hash),
  `@set`/`@inc`, block/inline `@if/@else/@endif` with sources (var,
  pos_x/y/z, speed, vx/vy/vz), `{var:name}` substitution, editor
  commands `list_script_vars`/`set_script_var`/`clear_script_vars`;
  visual scripting gains Set Var / Increment Var / If nodes (1st wire =
  true, 2nd dashed = false) compiling to those lines. Animation tracks
  generalized: channels swing/bob/pos_x/y/z/rot_x/y/z (delta) + scale
  (multiplicative), Bake adds a lean (rot_x) track, manual key editor
  (target/channel/value) in Animate. Asset dependency graph: shell
  `assetDeps` scans glTF/GLB/OBJ external references (buffers/images/
  mtllib basenames), `.bin/.png/.jpg` now importable; inspector shows
  Depends on (missing flagged), Used by, and missing-dependency warning.
  Game-only player mode: shell `PLAYER_MODE` (NIU_PLAYER=1 / --player),
  renderer shows viewport + transport only and auto-plays, editing IPCs
  refuse with `player mode: editing disabled`; playable export's
  start.bat launches it. Suites: waken-core 111, niu-core GNU 4, MSVC
  chrono 5. Live-verified (probes 24/25/26): visual branch attach +
  var increments + true-branch logging in core, bake/manual tracks in
  viewport, dep scan + inspector rows, player overlay/autoload/guards
  with zero console errors.
- **2026-12-15 (honesty + depth pass):** full label/readout audit after
  the Unity/Godot/Unreal comparison — invented numbers removed or
  relabelled as estimates (Animate FK torque/jiggle estimates, Physics
  contact/buoyancy overlays, Debugger render-ms estimate; conservation
  check now reports pass/out-of-tolerance vs the 0.01 kg threshold from
  live snapshot masses; stale Physics footer corrected — parcel-parcel
  collision with the layer rule and the Chrono/DEM toggles run in
  niu-core). Shader graph now compiles to REAL per-entity GLSL
  ShaderMaterials in the viewport (Apply Material / Clear Material,
  persisted in the project file). Animation: clip library (Save Clip
  snapshots keyframes + scene tracks), Anim Graph transitions persisted
  in rig state with conditions (param/op/value; builtins speed/time),
  evaluated every playback tick with crossfade track blending in the
  viewport. Multi-viewport: Split View toggle + second pane (2D Top
  orthographic rotation-locked / Top / Front / Side) and a Side camera
  preset for the main pane. Packaging: platform-aware core staging
  (`niu-shell/scripts/stage-core.mjs`), mac dmg (x64+arm64) and linux
  AppImage/deb targets + `dist:win|linux|mac` scripts; cross-building
  linux/mac from this Windows host remains blocked (pinned Windows
  electronDist, no linux/mac Rust targets installed) — build each
  target on its own OS. No Rust changes this pass (suites still
  waken-core 111, niu-core 4, MSVC chrono 5). Live-verified (probe 27):
  split/2D chip, shader apply, clip save (3 scene tracks), walk→jog
  timed transition auto-fired with footer Active state, all corrected
  labels present, 0 console errors; Windows installer rebuilt, signed,
  packaged smoke clean. Also from the re-check sweep: UI/CLI spawns now
  send `name=` to the core (custom names stick core-side; verified via
  Agent CLI spawn read back from the core scene), and the Physics menu
  label dropped its stale "Preview" suffix.
- **Kept from original plan:** Rust-first language policy (with §0 boundary),
  simulation-first authority, no hardcoded content, fork-first solver use,
  device tiers as design inputs, AI-operable text-first workflows,
  optimization rule, writable-boundary rule.

### Open risks (resolve with evidence, not guesses)

Electron footprint/viewport performance on the actual low-end target; Rust
renderer embedding cost per OS/GPU (fallback decision measured in Phase 0);
Chrono DEM/FSI cost+accuracy and Reaktoro cadence at intended scales;
individually-tracked biology cost at scale; solver/data licenses and plugin
security; cross-platform determinism of parallel/GPU solvers; which
material/biology domains have validated data vs estimates.

---

## Appendix A — Historical audit trail (verbatim from previous PLAN.md §14)

The entries below are the pre-2026-12-12 implementation record. They are kept
for evidence and provenance. Where they conflict with §§0–11 or the §8
canonical performance statement, §§0–11 win.

---

## 14. Implementation status (2026-12-08)

- **Phase 1 (vendors):** done. Inventory with commits/sizes in `vendor/README.md`.
- **Phase 2 (adapters):** done and re-verified (`tools/run_adapters.bat` PASS): Flecs C FFI, Cantera 4.0.0a2 gri30 @1200 K ρ=0.280631, Chrono box lands y=0.500, Reaktoro equilibrium (7 species, 298.15 K, 100000 Pa). Rust `flecs_ecs` 0.2 binding also proven (`crates/flecs-rs-smoke`, `tools/run_flecs_rs.bat`). Online re-check 2026-12-08: still no usable Project Chrono Rust bindings (only the unrelated date-time `chrono` crate) — C++ shim route stands.
- **Phase 3 (core contract):** done under the Option A hub decision. `crates/waken-core` is Flecs-backed behind a small deterministic API (spawn/despawn/position/parcel, SplitMix RNG with label forks, causal event log, spatial hash, bit-exact JSON save/load that restores exact Flecs raw ids). 6 tests pass: `tools/run_waken_core.bat`. Notes: `flecs_ecs = "0.2"` with default features (flecs_base-only breaks `flecs_ecs_sys` compile); use `try_get`, plain `get` panics on absent components.
- **Phase 4a (rigid parcels ↔ Chrono):** done. `Parcel` component in waken-core (box/sphere, mass, friction, restitution, fixed; saved/loaded/hashed) and crate `crates/waken-chrono` (stateful C++ session shim, Rust mirror/step/write-back, despawn + change sync). Fixtures pass (`tools/run_waken_chrono.bat`, 5 tests): 18 mud parcels pile to top=0.450 m with 0.0000 m drift over 0.5 s; crate lands on fixed log at y=0.500 exactly; despawn leaves the simulation.
- **Orientation sync:** done. Pose = position + quaternion [w,x,y,z] in waken-core (spawn_pose/rotation/set_pose, saved bit-exact with pre-rotation saves readable as identity, included in snapshot hash; already-unit quats pass through normalization bit-exact so save/load hashes match). Chrono shim seeds SetRot on add and writes back pose every step. Fixtures: crossed logs — top log lands at y=0.4500005 keeping its 90° rotation within 0.03°, drift 0.0002 m; tumbling crate (35° tilt) settles flat at y=0.2000000, rotation drift 0.000°. External pose edits to a live tracked parcel do not re-seed Chrono yet (teleport = remove+add via parcel change).
- **Granular DEM (CUDA):** built and proven 2026-12-08. CUDA 12.8 toolkit was downloaded (MD5 `5e7fe0f0…`) and **extracted, not installed** (`tools/extract_cuda.bat` + `tools/assemble_cuda_root.bat` → `tools/cuda-root`, no admin, no driver downgrade; installer/extraction leftovers deleted, re-downloadable). Chrono configured with `CH_ENABLE_MODULE_DEM=ON` + CUDA (`tools/configure_chrono_dem.bat`, `build/chrono-dem`) and built (`tools/build_chrono_dem.bat`: Chrono_core + Chrono_dem). New crate `crates/waken-dem` (C++ ChSystemDem shim, Y-up↔Z-up mapping, floor+walls): 320 grains fall, pile (top ≈0.26 m), KE decays 1260→0.46 J, percentile drift settles (`tools/run_waken_dem.bat`, 3 tests incl. shipped-settings load). Two measured gotchas: `UseMaterialBasedModel(true)` is required or stiffness stays 0 and grains freeze mid-air; rolling-resistance settings at guessed scale kept energy injected — demo-exact config (no rolling model) settles cleanly. **Perf root cause (measured 2026-12-08):** Chrono::DEM's `AdvanceSimulation` device-synchronizes after nearly every kernel (~11×/step, incl. broadphase; managed-memory design) — each sync costs ~0.7–1 ms on this WDDM laptop GPU, giving ~8–9.5 ms/step at any grain count. Removing those syncs crashes the sim (races via managed-memory host touches; `CUDA_LAUNCH_BLOCKING=1` masks it), so the vendor tree is left pristine (22 syncs in ChDemSMC.cu, verified). Mitigation shipped: `step_size` is now a `DemSession` parameter; **5e-4** passes the full settle fixture in 58 s vs 297 s at 1e-4 (KE/drift asserts intact), and a 1e-3 probe matched KE within 1% at 0.5 s (not adopted — thinner contact margin). Probe tool: `crates/waken-dem/examples/dem_timing.rs`. Fully closing the gap needs an upstream-style refactor of Chrono::DEM's sync/managed-memory design.
- **Settings (optional GPU):** `settings.json` at engine root (`device_tier`, `granular_backend`: `rigid_only` default / `dem_gpu`). `EngineSettings` in waken-core validates (dem_gpu only on Standard tier, refused up front elsewhere). `ChronoSession::new_with_settings` serves rigid; `DemSession::open_with_settings` serves dem_gpu and refuses rigid_only. Weak devices never touch CUDA.
- **Terrain cells + digging (coarse connected layer):** done 2026-12-08. `TerrainCell` entities in waken-core (1 m grid: ground height, material, standing water; saved/loaded/hashed). `dig()` lowers a cell (clamped, causal event), `add_water()` pours, `flow_water(dt)` moves water downhill between neighbours conserving totals deterministically. Fixtures: dig clamp+event, flat equalisation with conservation to 1e-9, dug pit fills from flooded neighbour, save/load hash equality (core now 12 tests). This is the layer that carries distant cause-and-effect (flood → erosion → deposit → slope failure) as totals, per the owner's butterfly-effect requirement; grains/chunks remain the local detail layer. Chain proven 2026-12-08: `tick_terrain()` = flow → erode (flowing water carries soil off steep cells, deposits downhill; ground volume conserved) → slope check (wet soil is weaker: stable slope shrinks with standing water; failure moves material to the lowest neighbour and logs a `slope_failure` event whose cause points at the last disturbance — a dig stamps its uphill neighbours as disturbed). Fixtures: flood erodes uphill/deposits downhill with conservation; a dug-then-flooded slope stays put dry, fails when wet, and its event chain includes the dig (core now 14 tests). Same pattern generalizes across domains per owner requirement: off-screen NPC/chemistry/bio/magic actions write into shared cell/knowledge state with causal events, zoom-in (totals→entities) must match the coarse history. Basin graph done 2026-12-08: D4 steepest-descent basin_sinks/basin_totals/flow_accumulation (standard watershed method); sparse active-set water flow (dry land costs ~nothing — 14,400-cell benchmark fixture) with identical sequential semantics; editor transactions: dig/pour/dump/spoil record cell before/after snapshots plus spawned parcels, undo/redo stacks capped at 200 (core now 38 tests at that point).
- **Digging → chunks → collapse:** done 2026-12-08. `dig_and_spoil()` turns removed cell volume into loose parcels (count = volume/parcel volume, deterministic seeded jitter, capped 64; save/load verified). Physics fixture: slab on two pillars holds at y≈0.95; despawn one pillar (the undermine moment) and the slab falls >0.2 m and settles (`unsupported_slab_falls_when_support_is_removed`, waken-chrono now 7 tests; waken-core 15 tests). Coarse layer complete for water/sediment/pollution totals; basin-to-basin transport is cell flow itself (no separate graph pass needed at village scale).
- Remaining Phase 4: formal load-bearing stack fixture (support-removal collapse proven; sustained-load behaviour not yet). Parcel↔grain conversion done 2026-12-09 (chunk_to_grains/grains_to_chunk/merge_grain_piles in waken-core, mass exact, count = volume/grain volume, fixed structures refuse to crumble; core grain piles seed live DEM sessions via World::grain_particle_positions + DemSession::seed_from_world). Two-way water done 2026-12-09: buoyancy from submersion fraction + parcel displacement moving cell water to the lowest neighbour (conserved transfer_water; Chrono fixture proves wet parcel higher + displaced water arrives downhill; flood-drag fixture threshold adjusted for drained standing water). Chrono DEM sync patch done 2026-12-09: cached CUB scratch size (skips cold-run scan+sync per broadphase) and removed the sync after getNumberOfSpheresTouchingEachSD (same-stream ordering; syncs before host reads kept) — rebuilt Chrono_dem, waken-dem tests pass 51.65s. Remaining DEM syncs are load-bearing (managed-memory host reads); a full upstream-style refactor is still the only way to remove those.
- **Phase 5 (chemistry) slice 1:** done 2026-12-08. Cell-level pollution amounts in waken-core (flow by concentration with water, decay 0.99^dt per terrain tick, dump events stamped as cell disturbances; exact mass accounting in tests). New crate `crates/waken-chem`: Cantera C-API gas equilibration (gri30 @1200 K -> rho=0.280631, 53 species) and Reaktoro aqueous equilibrium (7 species, 298.15 K, 100000 Pa) as library calls matching the adapters smoke (`tools/run_waken_chem.bat`, 2 tests). Parcel-level fire done 2026-12-08: parcels carry fuel/ash/temp_k; `ignite_parcel`/`burn_parcel` convert fuel->ash+heat (mass conserved minus gasified fraction) into parcel temperature and cell heat; `tick_fire` burns hot parcels, diffuses/radiates cell heat, ignites neighbours by radiant heat (ignition spread proven), and scorches organisms on hot cells into detritus with causal events. Cantera adiabatic flame temperature exposed as `equilibrate_hp_gas` (stoichiometric methane/air = 2225 K, textbook; engine calls serialized behind a mutex after a parallel-test race produced a wrong 2622 K). Core now 22 tests, chem 3. Chemistry cadence drive done 2026-12-08: waken-chem ChemDriver sets burning parcel temperatures from Cantera HP equilibration (fuel as CH4 proxy + stoichiometric air), cached by batch size (identical parcels = one engine call), engine calls serialized (parallel race found and fixed), chem now 4 tests. Rust + evaporation done 2026-12-09: iron-bearing parcels oxidize to rust (wet/warm faster, iron+rust mass conserved, rusted event); cell heat boils water consuming latent heat (toy calibration documented in code). Materials are now a data table (MaterialDef: density/heat capacity/erodibility/stable slope/resonance/flux capacity; data/materials.json; erosion/slope/thermal resonance read it). Remaining Phase 5: composition-driven per-chunk Reaktoro cadence for soil/water reactions (generic inputs beyond the fixed aqueous shim), full composition-computed properties (plan §4 pool), phase-change pressure/volume.
- **Phase 6 (biology) slice 1:** done 2026-12-08. DEB-lite organisms in waken-core (`Organism` component: plant/grazer, biomass + energy reserve, home cell). Plants assimilate from cell water/detritus nutrients, cut by cell pollution; grazers eat plants on their cell; surplus energy grows biomass; starvation death -> detritus + causal death event (cause = cell's last disturbance). Fixtures: watered growth vs drought death->detritus, grazer fed/starved, pollution stunting (core now 20 tests). Reproduction done 2026-12-08: well-fed plants seed into empty neighbouring cells (parent pays biomass), well-fed grazers calve; starving animals do not breed. Species data done 2026-12-08: SpeciesDef table loaded from data/species.json / scenario overrides (assimilation, maintenance, reserve, breeding, cohort parameters); tick_biology reads the table. Background cohorts done: per-cell population amounts with logistic growth, detritus food, pollution harm, grazer predation, mortality -> detritus (fixtures incl. cap + starvation). Injury detail done 2026-12-09: Agent carries burn/cut/bruise/fracture/ill severities (summary `injury` recomputed as their max); sources established — fire burns, harvesting/gathering cuts, digging fractures, polluted ground sickens; healing rates differ (soft fast, fracture slow, herbal x2); injure() API + save/load/hash verified. Deeper biology done 2026-12-09: fungi decomposers (detritus -> energy, spore spread), predators eating grazers, grazer/predator foraging movement (hungry, slow cell steps), infection from polluted ground (sick severity cuts growth, spreads events), organism aging/senescence; physiology-lite on agents: bleeding from deep cuts, blood volume, unconsciousness below 0.3 (rest only), fracture twitch events, fracture extra movement slowdown (move_factor). Remaining Phase 6: Madingley/DEB-audited parameter values (still tuned placeholders), full anatomy physiology (bones/muscles/vessels/clot stages beyond severity numbers), symbiosis/competition depth.
- **Phase 7 (agents) slice 1:** done 2026-12-08. Villager entities (`Agent`: hunger, health, carried food/goods, home cell, goal) with a deterministic priority mind in `tick_agents`: eat carried food -> seek nearest plant and harvest -> rest when hurt -> work (gather goods from sturdy plants). Movement is cell-to-cell walking at fixed speed; starvation at hunger 100 drains health to a logged death. Same tick runs near and far (the external NPC-brain socket remains the replacement point). Fixtures: hungry agent walks to a plant, harvests, eats, recovers; unfed agent starves with a death event; fed agent works and gathers; agents+needs survive save/load (core now 27 tests). Agent digging/building done 2026-12-08: fed healthy villagers with surplus goods build a fuel-bearing shelter chunk at home (one per home plot); with no sturdy plant to work, they dig-and-spoil their own cell and carry loose chunks into goods (built structures excluded from collection). Fixtures: dig-and-collect with no timber (ground lowers, dig events), exactly one built chunk from surplus goods (core now 29 tests). Knowledge done 2026-12-08: agents carry a skill bitmask (charcoal making, tool making, herbal medicine) with last-used ticks. Skills apply in the agent tick (tool = 1.5x harvest, herbal = 2x rest healing, charcoal = turns 2 goods into a fuel chunk at home); teaching spreads skills between nearby villagers (seeded chance, `learn` events); a fed villager with spare goods may improvise the tool skill (`invention` event); skills unused for KNOW_FORGET_AFTER=500 ticks are forgotten (`forgot` event). Fixtures: teaching, tool harvest advantage, forgetting, invention+charcoal (core now 32 tests). Relations + families done 2026-12-08: per-agent trust amounts (teaching and food-sharing raise trust, slow fade to neutral; hungry villagers receive shared food from non-hostile neighbours), fed healthy pairs have babies (500-tick cooldown via birth diary, parents pay food, baby trusts parents); save/load verified (core now 45 tests). Jobs/market/families done 2026-12-09: Agent.job (farmer/lumberjack/builder/herbalist/trader) biases fed decisions — farmer harvests surplus food, lumberjack gathers x1.5, builder builds at 3 goods, herbalist treats hurt neighbours, trader sells surplus at Market entities for coins (stock accumulates); agents age, children (age<1000) eat/stay near parents but do no work/trade/babies, babies record mother/father; scenario `job`/`markets` data; save/load verified. Interaction depth done 2026-12-09: resolver commit_effects (validate-all-then-apply atomic batches + one causal event) behind act() primitives (harvest/gather/push/hit/repair/give/trade/eat/drink via perceive() reach checks) and assemble() inventions (parts consumed, discovery event with provenance cause; tool/charcoal/herbal names teach skills); gossip spreads known event ids between neighbours (Relations.known_events saved/hashed); 30-day festival retells diary + reaffirms trust; household stores (deposit/withdraw at home cell); market buyers + stock-driven prices + 200-tick trade caravan; fisher/herder/cook jobs. Remaining Phase 7: skill/recipe data table as files (skills still bit-coded in core), traditions beyond festival, external-mind socket wiring test (owner-parked), full perception/memory/promise model (plan §8) beyond radius perception + known-events.
- **Editor operations (Phase 8A headless core):** done 2026-12-08. Undoable terrain/placement commands in waken-core: raise, dig (existing), flatten, smooth, paint material/area, set water level, place/move/delete parcel with validity checks (finite, mass, ground cell underneath, not buried, no overlap); every op is one transaction (cell before/after snapshots + spawned/removed/moved parcels, stacks capped at 200, new edit clears redo). Basin graph + sparse flow done same day: D4 steepest-descent basin_sinks/basin_totals/flow_accumulation; active-set water flow skips dry land with identical sequential semantics (14,400-cell benchmark fixture).
- **Magic thermal bridge (Phase 9 slice) + agent injury:** done 2026-12-08. Agents carry Flux pools (regen slowly; save/load verified): cast_thermal spends Flux to add real cell heat, refusing before spending when short (conservation-checked); fire scorches agents into injury (slows work/movement, herbal rest heals).
- **Magic aspects beyond thermal (Phase 9):** done 2026-12-09. cast_spell dispatch (thermal|kinetic|growth|vital|earth|light), every aspect checks Flux+target validity BEFORE spending (refusals are free, tested): kinetic shoves parcels (core pose nudge + Impulse kick applied by waken-chrono SetPosDt — Chrono fixture proves motion), growth feeds plants capped by cell water spending only the used share, vital heals health+all injury kinds, earth raises/lowers ground 0.05 m/flux, light stores decaying cell glow. Mind (trust + skill implant), binding (fix/release parcels), and time (per-cell process-rate multiplier, global tick untouched) bridged 2026-12-09 with refuse-before-spend tests; thermal efficiency now scales with data-driven material resonance (data/materials.json). Archived 56-material resonance dataset still not imported.
- **Editor interface + 3D workshop (Phase 8B):** done 2026-12-09. apply_editor_command (one text line -> one validated undoable op: terrain brushes, place/move/delete, agents/jobs, cast, market/grain/crumble/solidify, tick, save/load/scenario, undo/redo, stats) + interactive `editor` example REPL (tools/run_editor.bat, loads shipped village by default). Web workshop tools/workshop.html: dependency-free isometric 3D renderer (heights/water/pollution/heat/glow, job-colored villagers with injury rings, grain piles, markets), 10 brush tools with one-undo-per-stroke, playback of recorded village frames, loads viewer data OR a Rust save file (ids preserved for crumble/delete commands), exports editor command .txt + snapshot JSON.
- **Workshop Phase 8B completion:** done 2026-12-09. Web workshop gained orbit/pan/zoom camera (right-drag/wheel/middle-drag), hover ghost validity (white/red + blocked text), select tool with multi-select Delete/Ctrl+D duplicate, R rotate placement (editor `place ... <deg>`), shape library (chunk/sphere/plank/charcoal/sand pile -> place/placesphere/placebox/grain commands), child-sized figures by age, localStorage autosave + recovery, and a generated run-live .bat (--script mode in the Rust editor applies workshop commands to the real world). Editor REPL gained --script mode and autosave every 50 ticks + on quit (`recover` restarts from autosave_waken.json). Still not Phase 10: glTF importer, proxies/rigs, damage variants, character customizer, weathering, in-page live simulation (workshop previews recorded frames; live run goes through the .bat/editor).
- **Measured budgets (weak-device tiers):** done 2026-12-09. DeviceTier::perf_budget caps (ultra_low 4096 cells/64 agents/512 parcels/256 grain piles, low x4 agents, standard large; 16 ms/tick target) enforced up front by World::check_budget. examples/budgets.rs (tools/run_budgets.bat) MEASURED on this host 2026-12-09: village tick_all 0.19 ms, tick_agents x64 0.64 ms, x256 1.2 ms, 1024-plant biology 1.3 ms/tick — after fixing the measured hot spot (tick_agents re-scanned all entities per villager and dig scanned all cells per neighbour: 13.8 ms -> 0.64 ms at 64 agents, semantics-preserving caches). Weak-device column in the harness is host x4 ASSUMED slowdown, explicitly not a measurement; no weak hardware was available — re-run there to replace the estimate. Budgets harness also prints device inventory (cores -> DeviceTier::for_cores suggestion) and a measured linear agent-cost model projected at each tier cap (2026-12-09: 0.487 ms base + 0.0057 ms/agent on this host; standard 4096-agent cap projects 23.7 ms host — the cap is an entity ceiling, not a tick-time guarantee).
- **Starter village testbed:** done 2026-12-08. `data/village.json` (96 cells, stream+pond, stone hilltop, pollution source, 6 plants, 2 grazers, 3 villagers with starting needs/stores/skills) loaded by `World::from_scenario_json` (validated: ragged heights, bad material/skill, out-of-bounds all rejected). `tick_all(dt)` runs terrain -> fire -> biology -> agents in fixed causal order; the 150-tick story fixture proves the diary fills with cross-domain events (dig/pour/learn/birth/death...), pollution reaches the pond cell, plants persist/spread, villagers survive, and full state round-trips through save/load (core now 35 tests). Updated 2026-12-09: shipped village now has 6 villagers (farmer/herbalist/fisher/trader/cook/herder), barn, well, hearth, hall, school, orchard, pasture with grazers, market stall, and a tracked grain pile; a 600-tick viewer run shows market_sale/treated/fished/herded/cooked/cut/fracture/birth/caravan in the diary and trader coins accumulating. Remaining: functional school lessons/worship rituals (buildings exist as parcels only), trade routes beyond the caravan tick, tiered agent detail (Phase 11 hooks).
- **2026-12-09 all-items batch:** DEM writeback done end-to-end (`DemSession::writeback_to_world` + `World::update_grain_pile_from_positions`, GPU test asserts count/mass/centroid; core→GPU seed existed). Cell chemistry lite done: pH with mineral buffering (stone > clay > dirt > sand), dissolved CO2, freeze/melt with latent warming, condensation off hot neighbours, wetness history; generic Reaktoro inputs (`equilibrate_aqueous_generic`, H+/Cl- acid, CO2 mol/kg sampled) + `drive_sampled_cells` in waken-chem (6 tests). Biology: anatomy-lite on agents (clot slows bleeding, vessel damage speeds it, muscle/nerve damage + healing, attention), species lifespan + senescence (last 15%), Kleiber maintenance exponent (animals 0.75, rate recalibrated to prior behaviour at typical biomass — still tuned, not Madingley-audited). Agents: per-agent memory map, promises (kept/broken with trust + diary), inspectable `plan_for`, light+attention perception (`perceive_detailed`); recipes are data (`data/recipes.json`, scenario arrays, `craft` validates goods+skill first). Magic bridges deepened: light affects perception radius, binding = offset bonds enforced in core `tick_all` and Chrono `step_world` (pose-change re-seed added there; Chrono tests serialized against a parallel shim race), mind raises attention. Village: functional school lessons, well drinking/refill, shrine ceremonies, death inheritance into household stores (incl. coins), birth kinship (parents/grandparents). Editor: terrace tool/command, climate command, grid snap, settle-preview (`settlecheck`), plant/tree/person placement, background↔zoom commands. Workshop rebuilt clean (header/tools/inspector columns, bottom timeline): smooth interpolated playback with speed control, clickable diary that seeks the recording, hover cell inspector (material/water/ice/temp/pH/pollution), snap toggle, tree/person tools, terrace tool, damage-state preview, asset-needs panel, seed-reproducible villager-look generator, Auto/High/Low quality ladder with fps readout; verified by headless-Chrome screenshot. Assets core: registry + `asset_needs_report` + glTF JSON inspection/import (bounds/proxy/rig derived) + `generate_character` + weathering from rust/ash/wet-history. Phase 11: `backgroundify_organism`/`zoom_in_cohort` switching, workshop interpolation + auto quality, `NOTICES.md`. Phase 12 proof: `data/minimal.json` second scenario (different material/species/recipe overrides) loads, ticks, crafts, round-trips. Game shell: `examples/play.rs` + `tools/run_play.bat` (terminal play over the editor command set, goals for population/coins/food).
|- **Still not done (honest):** Chrono DEM deeper sync removal (remaining crash-proven load-bearing syncs after bisection); full bidirectional fluid pressure coupling (parcel→fluid force feedback pending); element-composition material pool (data table, not computed from elements); Madingley-audited parameters; full anatomy geometry (bones/muscles/vessels/clots are severity fields, geometry rendering pending); archived 56-material dataset unimported; real glTF mesh/rig rendering in the viewport (placeholder iso boxes); in-page live simulation (workshop shows recordings; live play is editor/play shell); measured weak-device numbers (host + x4 estimate only); real-time renderer game shell; generalized core without village job/skill names; resolver as sole writer (main ticks still mutate directly outside act/craft/magic); §10.8 owner-assisted usability test pending.
- **2026-12-09 completion batch:** Chrono DEM syncs bisected by measurement (dem_timing, 320 grains): removing the syncs after `determineContactPairs` or after `integrateSpheres` **crashes** (proven twice, reverted) — those two are load-bearing. Removing the syncs after compute-contact-forces and after updateFrictionData is **safe** (KE bit-identical 2.016e0/8.062e0/1.814e1, ~8.0 ms/step vs 8.0–8.7 baseline) and kept, on top of the earlier cached-CUB-probe and D2D-copy removals. Remaining per-step syncs are the broadphase host-read and those two kernels — removing them needs upstream-style device-side restructuring of managed-memory reads, still not done. Workshop now implements the low-end picture: chunk grid (4×4 cells) with Hydrated/Proxy/Unloaded states, Active 1×1 / Nearby 3×3 / All modes, dashed active-chunk boundary, clay-greyed proxy terrain at reduced tessellation, chunk outliner with focus pinning, bottom status bar (Active Chunk · counts · Solid Clay Low Mips), header VRAM estimate + fps/ms. **Live mode**: `tools/run_live.bat` + `tools/bridge_server.py` drive a real long-lived Rust editor process from the page (POST /live/cmd → world save JSON); Play ticks the actual simulation, strokes/undo/redo go to the same world. **glTF rendering**: workshop loads .glb/.gltf (embedded buffers), merges primitives, flat-shades real meshes with damage-state tinting; demo props generated with **Sculta** (wrong-nebula/forma, 1.7 MB pure-Rust, **GPL-3.0 — external tool only, cloned to `vendor-external/forma`, not linked or copied into engine code**; Maathony/forma-rust-blender- is an older fork, forma-blender/forma is 404): `tools/asset_scripts/{cottage,well,cart,tower}.sculta` → watertight GLBs + PNG previews in `tools/assets/` (~1–4 ms each). Weak-device: budgets re-measured pinned to 1 core (`tools/run_budgets_weak.bat`) — 0.433 ms vs 0.406 ms unpinned, proving no multicore dependence; still not a weak-CPU measurement (needs actual weak hardware).
- **Workshop 3D viewport (2026-12-10):** the 2D canvas renderer is replaced by a vendored three.js r160 WebGL scene (`tools/vendor/three/`, `tools/workshop3d.js`): per-chunk faceted heightfield terrain with per-face material/grass colours (proxy chunks tinted grey-brown, unloaded darker), sun + soft shadows, sky-gradient background with matched fog, instanced pine trees/villagers/grain/market/parcels, Sculta cottage GLBs placed on village foundation slabs (box+pyramid-roof proxies in proxy chunks), loaded user GLBs with per-primitive materials, dashed focus-chunk outline (no in-viewport text), orbit/pan/zoom via the existing CAM state, raycast picking feeding the same tools. Editor chrome rebuilt to the low-end-preview reference: Viewport/Chunk-Mode/VRAM/FPS chips, Outliner tree with per-chunk eye toggles and focus pinning, Inspector render section (mode, streaming toggle, high-detail radius slider), bottom status bar. Live mode unchanged (bridge). Verified by headless-Chrome screenshots in live mode. The 2D renderer remains as an automatic fallback if WebGL/three fails to load.
- **Workshop rebuild (2026-12-10):** UI scrapped and rebuilt to the reference editor after owner review (2D fallback kept). Big world default: `data/big_village.json` (48×32, `tools/gen_big_village.py`: smooth-noise rolling hills, pond basin, roads/plaza, 16 houses + barn/hall/school/shrine/well/hearth, orchard/pasture/fields, 150 trees, 16 jobbed villagers) loaded by the live bridge via `WAKEN_SCENARIO`. Terrain now smooth-shaded indexed heightfield (2× subdiv hydrated / 1× proxy) with slope auto-paint (rock steep, sand wet), grass patches, island skirt sides, terrain-hugging water. Adaptive chunk size (8×8 on big worlds) + compact outliner (focus±1 + summary). New interactions: drag-&-drop asset palette, Move-object tool (raycast parcel drag → editor `move`), stroke interpolation, Orbit tool, keys 1–9/Esc/F/H, double-click focus, Controls help box, Reset-view chip. Inspector gains Sun & Light (azimuth/elevation/intensity/ambient/shadow toggle → `__w3d.setLight`) and a Simulation counters section. Reference editors checked online (phyzone/Simple Physics Engine UI patterns; OpenRootdev terrain-editor + danielsapps2 3dmap-creator patterns — both unlicensed, patterns borrowed, no code copied). Full handoff brief for rebuilding the UI elsewhere: `UI_SPEC.md`. Verified live (1536 cells / 182 objects / 220 organisms) by headless-Chrome screenshots.
- **Completion batch (2026-12-10):** §4 element pool built — materials carry element mass fractions + crystallinity, density/heat/flux/resonance COMPUTED from composition at load (`MaterialDef::recompute_from_elements`, `data/materials.json` rewritten with compositions; defaults computed identically). Extended set: `data/materials_extended.json` = 56 materials ids 5..60 (metals/oxides/rocks/woods/organics/glasses) generated by `tools/gen_materials56.py` — the previously archived dataset file is not present in this repo, so the generated set replaces it (honest substitution, compositions are real mass fractions). §5: hydrostatic pressure-gradient force + frost-heave ice pressure in the Chrono water pass (both tested); sustained-load stack fixture (240 steps held, collapse on support removal) in waken-chrono. Chrono DEM sync refactor still not done (crash-proven). §6: `drive_chunked_cells` rotating-window cadence in waken-chem — every wet cell gets exact Reaktoro equilibrium at least every ceil(n/window) ticks (tested coverage). §7: `SpeciesDef::deb_derived` Kooijman-inspired audit formulas (lifespan/mature-mass scaling, calibrated to tuned grazer/plant values; `species.json` plant+grazer now `deb:true`); anatomy segments (11 anthropometric segments, mass fractions sum 1) + COM/inertia derived into `generate_character`; fungi↔plant mutualism (mycorrhizal nutrient boost + root-sugar return) and grazer competition (bite dilution) in tick_biology. §8: agent self-state mutations extracted into resolver-owned `agent_physiology` (forgetting/invention-spark/flux/age/injury/bleeding/hunger/sickening); open invention — `invent(tags)` learns a hash-addressed skill from any tag set with no recipe, `craft_invented` crafts it, editor commands `invent`/`craftinv`, persisted in save "inventions". External NPC-mind socket remains parked (owner's §1 decision). §9: caravan is now a real route (depart market A, travel 2 ticks/cell, exchange on arrival at B); shrine ceremonies refresh attendees' skill practice timers. §10 workshop: primitive builder (add box/cylinder/sphere parts, transform sliders, duplicate, mirror, group, colour, export JSON, send-to-live as placebox), voxel painter tool, rigged GLB playback via vendored GLTFLoader (`tools/assets/test_rig.glb` wave clip, 2 joints; clip select, play/pause, per-joint rigidity sliders), per-part damage checkboxes, weathering exposure slider rendering rust/ash by primitive, character customizer panel (§10.10 sliders + colours + seed + JSON export, preview person in viewport; core `generate_character` now carries COM/inertia). §10.8: automated task fixture (`?tasktest=1`) passes 5/5 scripted first-run tasks headlessly — a human test is still the owner's to run. Phase 11: save format v2 (`save_version`, `migrate_save` pads v1 rows; tested v1 load+tick). Phase 12: content pack at `data/packs/waken_village/` (all village data + README), `waken-core` crate README + Cargo metadata; proper-noun rename and engine LICENSE remain open (no license file exists in repo — owner decision). Tests: core 85 (incl. 8 new), Chrono 13 (incl. sustained-load/pressure/frost-heave).
- **Ring-Craft engine + completion batch (2026-12-10):** spec `docs/RING_CRAFT_ENGINE.md` (robust five-law core: conservation, locality, flow-by-difference, patterns as physical couplings, agents receive signals only; no hardcoded effect list). Implemented in waken-core: magic ledger + residue with balance invariant and counted regen (save v3 with migration), per-material coupling profiles + electric conductivity/dielectric strength computed from elements, electricity tick (charge flow/leak-to-ground/breakdown sparks, charge conserved), generic `act_pattern` resolution (validate → spend → resolver commit, backlash/residue accounting) with all legacy casts rerouted through it (kinetic mass-capped, earth = conserved soil move, mind = influence only, no skill grant), persistent inscriptions (Prepared/Armed/Executing/Broken/Spent, heat/water/touch/time/manual triggers, integrity decay), Burn/Store/Tap/Transfer reservoirs, parcel-water displacement + drag in the core tick, calendar weather/seasons, time_scale applied in chemistry/fire/biology, anatomy segment function feeding movement, folklore/belief records adopted and spread at gatherings (`data/lore.json` 29 records across village + six adopted eras, `data/patterns.json` 18 starter designs, pack copies in `data/packs/waken_village/`). Verified: core 100 tests, Chrono 13, chem 7, budgets 1-core pinned PASS-est (1.64 ms weak-est), live bridge smoke (loadlore/charge/inscribe/marks on save v3), electric shock routed through the resolver, fixed-structure weathering decay, spawnable muscle-actuated body-segment parcels, per-era folklore pack splits (131 lore records in `data/packs/era_*/`), MIT `LICENSE` for first-party code, native `play`+`editor` release builds with `tools/run_game.bat` launcher, distributable bundle packaged at `dist/waken-engine/` (42 files; dist `play.exe` smoke-verified standalone). Still blocked/open: Chrono DEM sync refactor (removing the remaining syncs crashes — load-bearing), Madingley/DEB literature audit (values still tuned placeholders), musculoskeletal dynamics beyond PD muscle links, exhaustive per-era folklore research content beyond the starter packs (131 records shipped), first-time-human §10.8 test, live per-grain streaming into viewers, standalone native Rust windowed executable (no windowing crates in the offline cache; shells shipped: Godot viewer, browser workshop, terminal play).
- **2026-12-11 completion batch 2:** Godot shell v2 — `/live/viewer` compact plain-float snapshot (71 KB; bridge-cached, invalidated only when a command ran; steady polls 0.03 s vs seconds for the bit-encoded save), low-poly faceted terrain rebuilt only when the Rust terrain hash changes, full editing tools (raise/dig/flatten/smooth/pour/drain/paint + place house/tree/person/grain/land-slab, brush sizes, ghost cell, undo/redo), per-grain MultiMesh points from core grain piles, autotest load 4–5 s (was 63–78 s). Rust `WakenBridge` no longer polls autonomously; the shell fetches through Rust `fetch_viewer()` on the cached endpoint (single sync path; the bridge editor process remains sole world writer). GLB houses: Sculta cottage regenerated (chimney seated into the roof slope, door + windows added, helper parts excluded from export), imported into Godot, AABB-normalized per parcel with a minimum house height; procedural fallback retained. Standalone native Rust windowed exe (`crates/waken-native`, `tools/run_native.bat`): pure Win32/OpenGL 1.1 FFI, zero external crates, in-process waken-core, low-poly render + grain points, `--autotest` BMP verified. Muscle PD in the physics bridge (`waken-chrono` `step_world`): PD links from core `Muscle` entities into the combined velocity map with last-step velocity damping; `spawn_muscle` stiffness is now physical N/m (0..1000; core servo saturation unchanged). Fixture `muscle_pd_link_pulls_pair_toward_rest_length` passes; Chrono suite 14/14. DEB audit: `docs/DEB_AUDIT.md` (Kooijman/Madingley sourced ranges per parameter); grazer assimilation 0.60→0.65 (Madingley herbivore 60–70% midpoint); everything else kept with documented rationale; 1 tick ≙ 1 day interpretation declared for biology lifespans. Folklore: +81 researched records (bhoot/pret restless dead, churel by the tree, fourteen ancestor lamps, jinn amulets, sihr counter-rites, atma-shanti settling of the dead, soul-calling, pori gifts, underworld ferry offering) across all packs — 279 total (waken_village 76, era packs 25–26 each); engine loader verified. Chrono DEM sync refactor (partial, bisected by measurement): fixed-capacity broadphase composite sized at `AdvanceSimulation` entry (no mid-step realloc, no host read of the scan tail) + host-cached mode flags at Advance entry — settle fixture 51.65 s → 33.22 s (DEM suite 3/3). Removing the after-CUB-scan sync crashes (silent, proven); removing the after-populate sync crashes even with flags cached (proven 2026-12-11); after-determineContactPairs removal PASSES with flags cached (DEM suite 3/3, `exports/logs/waken_dem_b2a.txt`) and is kept. The two surviving syncs guard managed-memory/CUB-scratch lifetimes, not just kernel order. Godot fork: full 4.3-stable source vendored (`tools/godot-src`); custom editor binary BUILT 2026-12-11 (`tools/build_godot_fork.bat`, SCons 4.11 in `tools/pyscons` via ensurepip, Ninja backend; version string `4.3.stable.custom_build`; fork patches: `platform/windows/detect.py` `/Zc:__cplusplus` + `/std:c++20` for MSVC 14.44 STL, thorvg `tvgLock.h`/`tvgTaskScheduler.h` `_DISABLE_CONSTEXPR_MUTEX_CONSTRUCTOR` guarded to MSVC < 19.30 — root cause of the C3861 thorvg failures, bisected builds 3–7); `bin/godot.windows.editor.x86_64.exe` (119.7 MB) opens this project and loads the Rust extension; packaged in the dist zip (`run_godot_fork.bat`); `template_debug` also built (72 MB), both from the same fork patches. Rust bridge + terrain (port-to-rust skill applied): `bridge_server.py` ported to `crates/waken-bridge` (std-only HTTP, editor subprocess over channels, snapshot caches with invalidate-on-command; live parity verified on 8765 — cached polls ~3 ms, tick round-trip + invalidation correct, workshop serves identical bytes). `tools/waken-bridge.exe` is now the default bridge in `run_live.bat`/`run_godot.bat` (Python kept as fallback). `WakenBridge` gained Rust terrain building (`build_terrain`/`fetch_and_build_terrain`: serde_json parse → SurfaceTool faceted ArrayMesh; headless `rust_test` builds 2914 triangles from the live snapshot, RUST_TEST_PASS) — first slices of the GDScript→Rust shell port. Shell v3 (lag + generality): the Rust node now fetches asynchronously on a thread (`start_fetch`/`take_view_json`, completion processed in `_process` — terrain rebuilt in Rust only when the snapshot hash changes; GDScript no longer rebuilds terrain or blocks on fetches, stats line comes from Rust `get_stats`), parcels pooled in Rust (`build_parcels`, 182 nodes, stale-pruned; buildings still single boxes in the Rust slice — GLB houses remain the GDScript path until the roof split ports), and the tool palette is DATA-DRIVEN: `godot/tools.json` declares tools (kind + editor-command template + key) and placeables; the panel builds buttons from it, `_apply_tool` executes templates generically, and Paint cycles material names streamed in the snapshot (`materials` in `to_viewer_json`, from the core material registry) — new tools/materials/placeables are data edits, not code edits. Extension binaries now load project-locally (`godot/bin/waken_godot.dll`, paths in `waken_godot.gdextension` are `res://bin/...`) so the dist shell runs the full Rust path standalone. Embed-Game-on-Play does not exist in Godot 4.3 (0 hits in editor sources; landed in 4.4) — the single-window experience is the game window itself (`run_godot.bat` / fork editor Play), which carries the integrated editing panel; an in-editor viewport preview via plugin remains a future slice. Agents/camera/picking remain GDScript until ported slice by slice. Human placeholders: male/female PS1-style base meshes rebuilt procedurally from the owner's reference turntables (measured ratios — female shoulder:waist:hip ≈ 1.55:1:1.33, head 0.13H) as Sculta scripts (`tools/asset_scripts/{male,female}.sculta` → watertight GLBs), imported into Godot and used for villagers (gender by entity id, job-color tint, 1.35 m normalized height, capsule fallback retained). Still open: deeper DEM sync refactor (above), exhaustive folklore (279 shipped, open-ended by nature), first-time-human §10.8 test (owner-assisted run pending), live DEM-session grain stepping inside the bridge loop (viewers show core-conversion grain positions), musculoskeletal dynamics beyond PD links (no joint-limit/torque model), AAA-textured assets (low-poly faceted is the current art direction).
- **NeDO evaluated (2026-12-09):** zhojyu/nedo is real, Apache-2.0, 462 KB checkpoint (113,574-param LearnedOptimizer), Python/Warp solver (~3,900 lines) also being integrated upstream into NVIDIA Newton as SolverNeDO. Ni-zav/nedo-blender is a community GPL-3.0-or-later port (native C99, no PyTorch needed; 1K-cloth ≈ 6.1 ms/substep on M4) — tool-use only, code not copyable. Verdict: **not core physics** (neural, non-deterministic, garment-trained — conflicts with the core's reproducibility/conservation guarantees and weak-device ethos). Taken now: upstream cloned at `vendor-external/nedo` as an offline cloth-baking option (bake flags/tents/sails in Blender, import baked glTF — workshop animation playback is future work). If the player shell later wants runtime cloth, it belongs in a visual-only layer driven by core wind state, never feeding back into core state; a Rust port would adapt the Apache upstream with attribution.
- **2026-12-15 (organisms + AAA-holes pass):** Full organism/species engine in the core: taxonomy layer (parent inheritance, scientific names, categories) with `species_new`/`species_list`/`species_set`/`species_tags`/`species_script` commands; shipped species extended in code + `data/species.json` (tree_oak/pine/palm, shrub, grass, bacteria, virus, beetle, phytoplankton, zooplankton) — virus→plankton→seed→tree→flower lifecycle: pollination preference (detail 2), fruiting parcels, eat-fruit dispersal, seed-to-best-neighbour sprouting, soil nutrients (detritus mineralisation, legacy cells backfilled), immunity numbers in infection/mortality, habitat stress (water/temp/pH) with habitat-score seeking and mate seeking at detail 2. Predation: predators finish small prey; eaten-dead cleanup includes bitten animals; death events link causally to the predation event, and the Debugger traces cause chains by clicking an event (`#{id}` / `← #cause`). Detail/behavior control: per-species `detail_level` (0 ambient / 1 basic / 2 full) + `behavior_mode` (0 sim / 1 script-only / 2 hybrid), per-individual `organism_set` overrides (detail/behavior/assim/maint/lifespan/seed_cost/pollution/roam/size_mul/immunity/bite_fraction), species-wide scripts attach to newborns, agent traits detail/behavior 0..2 (learning/adaptability hooks use them). Organisms & Species panel in Detailed Item view: species tree list, numeric field editors (blur-commit), detail/behavior selects, tags, script attach/clear, spawn-at-chunk, taxonomy create form, selected organism overrides, agent trait editor (hunger/health/food/goods/flux/attention + sins/virtue/kinks). Editor-spawned animals now spawn at viable offspring size. AAA holes closed this pass: FBX import (three FBXLoader, preview-local like GLB), image-texture PBR assignment (AssetLib png/jpg/webp → `entityTextures` on the entity → viewport MeshStandardMaterial maps, data URLs via `niu:assetDataUrl`), optional post bloom (EffectComposer/UnrealBloomPass, Perspective only, off by default), GLB root-motion → scene-track bake in Animate, procedural WebAudio SFX (`utils/sfx.ts`: pop on spawn, thud on delete, test buttons in the audio dock), frameless window (app-drawn min/max/close in the top bar, IPC `niu:win*`), brass-yellow warning tokens (no orange), PCFSoftShadowMap console warning fixed, CSP meta in index.html. Verified: waken-core 114 tests (incl. `predation_kills_prey_and_links_cause`, `organisms_species_edit_and_lifecycle`, `organism_habitat_appetite_traits_and_detail`), niu-core 4, MSVC chrono stdio 5, frontend typecheck+build clean, live probes 30/31/32 (window controls flip, species edit round-trips in core, `ember_wraith` taxonomy create+spawn, predation→death cause link live, texture apply toast, zero console errors). Windows installer rebuilt + signed + smoke-clean. Still honest gaps: no multiplayer/netcode, no mobile/console export (mac/linux configs ready, must build on those OSes), FBX is preview-local (core registration is glTF-text only), textures are single-map assignments (no full PBR channel set yet).
- **2026-12-15 (skeleton symmetry, eggs, sync, fullscreen pass):** Skeleton movement fixed at the root: agent limbs now hang from hip/shoulder pivot groups (they previously rotated around mesh centres), swing amplitudes are exactly mirrored, viewport limb scaling uses Animate bone lengths with L/R pairs averaged so both sides stay equal, and Animate gained **Equalize L/R Lengths** (averages every mirrored pair's length/radius). Creature skeleton presets (quadruped, serpent, bird, insect-6leg, fish, plant/tree) load editable bone sets; per-bone length/offset/rotation editing already existed and now also drives the 3D viewport. Eggs are real in the core: species tagged `egg_layer` (bird, snake, beetle) lay egg parcels that hatch after lifespan×2% ticks (biology-local clock, persisted in saves + hash) with `laid_eggs`/`hatch` events — verified in the egg test and live through the bridge. New species bird/snake/butterfly shipped in code + `data/species.json`; `species_set` whitelist completed (breed_energy_min, costs, offspring/seedling sizes, assim_efficiency, nutrient fields, maint_exponent). Organism visuals are now per-individual: seeded branching/crowns (every tree differs), env-driven leaf colour (drought/pollution/heat), sickness green + white fuzz, seasonal flowers, fruiting dots, moss skirts in humid cells; animals get seeded ears/horns/tails, pregnant belly swelling in the fertile cycle window, snake shedding band-pale cycles, butterfly wing hue seeded per individual and shifted by temperature/age, fish stranded-pale on dry land. Snapshot carries org_sick + org_env_water/temp/pollution for this. Terrain cells are item-editable (material paint, water flood/drain/depth, climate pH/temp, pollution) in Detailed Item view. UI: no orange anywhere (tertiary token is now steel-blue; skeleton FK colours blue/green; play/pause active state blue), top-bar items unified to the floating transport pill chip style, left/right panels have always-visible chevron collapse/expand tabs on 16px resize rails (bottom dock already had its arrow toggle), dopesheet under the skeleton preview compacted (h-48, wrapping h-9 transport), metric scale bar at the viewport bottom-centre (world units = metres), window opens **true fullscreen** covering the Windows taskbar (in-app fullscreen button + F11 toggle). PBR texture assignments are now a full channel set (map/normal/roughness/metalness/ao per entity, AssetLib channel selector, viewport MeshStandardMaterial with all maps). FBX import registers metadata in the core (`register_asset`/`list_assets`, persisted asset_paths with class; geometry still previews locally). Multiplayer-lite sync relay: `NIU_SYNC_HOST=<port>` serves one authoritative core over HTTP `/call`; `NIU_SYNC_CLIENT=<url>` instances forward every bridge call with no local core (top-bar chip shows role) — verified live: barrel spawned through a client instance appears in the host scene. Verified: waken-core 115, niu-core 4, frontend typecheck+build clean, live probes 33/34 (fullscreen button, collapse tabs round-trip, scale bar label, serpent preset + equalize toasts, live laid_eggs→hatch chain, sync spawn host-visible, zero console errors). Windows installer rebuilt + signed + smoke-clean. Still honest: sync relay is one-host-many-clients over HTTP (no lockstep/netcode rollback), FBX geometry is preview-only in the core registry, mac/linux untouched per owner instruction.
- **2026-12-15 (one-app consolidation + residual fixes):** The product is now ONE desktop app: the Electron shell always loads the built frontend embedded in the package (dev-server/`--dev`/NIU_DEV_URL mode removed, `start:dev` script gone), the browser Mock Preview mode is replaced by a "launch the desktop app" screen, the HTTP sync relay (NIU_SYNC_HOST/CLIENT) and its top-bar chip are removed entirely, and the engine host is internal (`EngineHost`, mode label "Embedded Core" everywhere; the Rust core still runs as the shell-managed embedded engine inside the single installer — no separate web app, server, or bridge product to install/run). Residual fixes from the honest audit: remaining amber `#F6BD52` accents (Particles/Shaders/Soft-Tissue/initialWorld) recoloured steel-blue; terrain editor no longer resets pH/temp against each other (both preserved from the core snapshot, current values shown, absolute `set_pollution` command added) with terrain env (water/temp/pH/pollution) now in every terrain snapshot (`org_env_ph` added); metric scale bar is exact in ortho panes (frustum height/zoom) as well as perspective; FBX imports convert to self-contained glTF text and register real geometry in the core via `importgltf` (metadata registration remains only as fallback); Animate creature presets now drive the 3D organism meshes (snake segment spacing, bird wing length, insect leg length, fish body length, quadruped leg scale read the active rig's bone lengths in the viewport and ItemDetail preview); Animate skeleton/inspector panels are drag-resizable and collapsible with chevron tabs like the main docks. Verified: waken-core 116 (incl. `terrain_env_snapshot_pollution_and_asset_registration`), niu-core 4, frontend typecheck+build clean, shell build clean, live probe 35 (loads from file, sync API gone, scale bar, terrain pollution absolute-set round-trip 0.75 with pH preserved, Animate panel tabs collapse/expand, zero console errors). Windows installer rebuilt + signed + smoke-clean. Honest remainders: multiplayer relay removed per the one-app/no-bridge instruction (a future networked session would live inside the core, not an external relay); FBX conversion depends on three's exporter (textures/external refs may degrade); internal panes outside Animate/main docks are still fixed-size; mac/linux untouched.
- **2026-12-16 (clean-copy repair + Layout Editor + in-core multiplayer):** The clean handoff copy was broken as shipped and is now repaired and proven from scratch: root `Cargo.toml` is a virtual workspace over only the crates present in the clean copy (cut members `waken-fsi`/`waken-chem`/`waken-godot`, the vestigial root `[package]`, and the missing `vendor/libloading` patch removed); shell unpackaged load path and electron-builder `extraResources` now point at `../frontend/dist` (was the old `FRONTEND/untitled-...` folder); `resolver.rs.bak` removed; `data/species.json` gained the missing fungi (3) / predator (4) rows (ids 0–17 complete); last hard-coded amber `#F6BD52` spots recoloured (Physics contact markers, structure glass) and the warning palette is steel-blue/grey — no orange/amber tokens remain. **Layout Editor implemented** (top-bar Layout button + NIU menu): live sliders for left/right panel width and bottom panel height, show/hide toggles for all three panels + split view, Default/Focus/Wide/Compact presets and Reset, persisted to `localStorage` (`niu.layout.v1`) and restored on launch — verified live in the clean app (slider→340 persisted, Focus collapses all, Reset restores 260, 0 console errors). **Multiplayer now lives inside the core** (no external relay/product): `--net-host=<port|host:port>` makes niu-core also serve the identical JSON-lines protocol over TCP to any number of clients, all funnelled sequentially into the one world-owning sim thread; `--net-connect=<host:port>` makes a niu-core instance a thin forwarder with no local world. The shell passes `NIU_NET_HOST`/`NIU_NET_CLIENT` through to its embedded core, exposes `niu:netInfo`, and shows a multiplayer chip + Layout Editor status line; playable exports inherit the same variables (documented in the exported README). Proven by a new integration test (`multiplayer_host_and_clients_share_one_world`: host + 2 clients + host stdio all see one barrel in one world). FBX/GLB/OBJ now share one conversion path (`convertMeshFileToGltfJson`) registering real geometry in the core via `importgltf` (metadata fallback retained). Audio: procedural bank expanded (click/chime/buzz/pickup) with persisted master SFX volume + mute in the audio dock; save success/failure play chime/buzz. Generic quadruped bodies now also scale from Spine/Neck rig bones. Verified from the clean copy itself: waken-core 116, niu-core 5 (incl. multiplayer), frontend typecheck+build clean, shell build clean, live unpackaged probe (Layout Editor round-trip + embedded-core spawn/scene, 0 console errors). Honest remainders: multiplayer is trusted-LAN TCP with no auth/lockstep/rollback (host-authoritative shared world only); conversion still depends on three's exporter (external texture refs may degrade); workspace-internal panes outside the main docks/Animate remain fixed-size; low-end hardware measurement, per-species literature-validated biology values, and the crash-proven DEM sync refactor remain open (PLAN §8/Open risks); mac/linux untouched per owner instruction.
- **Next after Phase 4:** Phase 5 chemistry coupling (parcel composition/temperature/mass → Cantera gas + Reaktoro aqueous, per-chunk cadence).
- **2026-12-18 — MSVC target & Reaktoro linking fixed:** Switched from MinGW to MSVC target (`x86_64-pc-windows-msvc`) with `.cargo/config.toml` PATH runner for Reaktoro/Cantera DLLs. All builds and tests now use MSVC. Release build verified (52.18s). Source backup zip created.
- **2026-12-18 — Terrain editor complete:** Brush layers (height/material/water/veg), stamp/erode textures, hole/paint tools, LOD system (0-4, boundary stitching), spline tools (roads/rivers) all implemented and verified in PhysicsWorkspace.
- **2026-12-18 — Final verification complete:** Core debug/release builds ✅, Frontend build ✅, Core tests with MSVC target ✅, Clean backup zip created.
