> **Historical audit snapshot (2026-12-14).** This document records the editor audit vs Unity 6 / Godot 4 / Unreal 5 as it stood at that date. All B1-B10 fixes listed below have been applied; preview screens have been rewired to real core systems. Current editor state is described in `PLAN.md` §6 and §2; this file is kept for provenance only.

# NIU Editor audit vs Unity 6 / Godot 4 / Unreal 5 (2026-12-14)

> Status 2026-12-16: historical audit snapshot. The B1-B10 broken list and
> preview-screen items below were fixed in later passes (see PLAN.md dated
> log). Current status is tracked in `PLAN.md` §2 and §6. Do not
> treat this file as current state.

Method: every screen/option inventoried from frontend code and classified
REAL (reaches the Rust core and the core accepts it), LOCAL-ONLY (honest
frontend/display state), PREVIEW/MOCK (browser simulation or fake data
presented as editor tooling), or BROKEN (wired but the core refuses /
misleading success). Judged against the editor feature sets users expect
from Unity, Godot 4 and Unreal 5.

## Where NIU is genuinely ahead

- **Authoritative deterministic core.** Edits go to Rust `niu-core`,
  scene is re-pulled from it, undo/redo lives in the core, save/load is
  hash-verified. Unity/Godot play-mode edits are local and discarded;
  Unreal PIE is a separate world. NIU has one truth and replay.
- **Measured materials + aging.** Inspector/Items expose density,
  heat capacity, toughness, exposure dose → condition, colonization —
  computed from the 61-material calibrated registry (source/confidence
  on every material). No mainstream editor simulates material aging;
  they fake it with textures/shaders. NIU's is real (`set_exposure`
  round-trips through the core and persists in saves).
- **Volume-conserving terrain/water/grains + weather scrub.** Core
  terrain commands (`raise/dig/flatten/paint/water/weather_scrub`)
  conserve mass and are replay-deterministic — beyond stock
  Unity/Godot terrain (heightfield editing only).
- **Code plugins that really load.** Data macros + sandboxed WASM +
  native packs load in the shipped core and advertise capabilities
  (verified in the packaged app). Comparable in spirit to Godot
  GDExtension / Unreal modules, with a sandbox Godot lacks.
- **Voxel Workshop now stamps real core assemblies** (2026-12-14):
  per-part `spawn_entity … size=/y=/overlap=1` + rotation + reparent,
  verified live (4/4 lantern parts, correct transforms/parents).

## Broken in Electron (fix first — core already supports most of this)

| # | Screen/option | Problem | Fix |
|---|---|---|---|
| B1 | Viewport terrain brushes Raise/Dig/Flatten/Smooth/Terrace/Pour/Drain/Paint | Sculpt only the renderer snapshot; wiped by next pull. Core has `raise/lower/dig/flatten/smooth/paint/water/pour` but viewport never sends them | Send stroke-end commands to core (drag = live preview local, commit on release) |
| B2 | Inspector Transform Position/Rotation inputs | Send `position=`/`rotation=`; core expects `pos=`/`rot=` → refused every keystroke (Scale works) | Rename keys in RightDock |
| B3 | Inspector Name/Mass/Placement | Frontend guard refuses ("presentation-only") though core has `update_entity name=` and `set_mass` | Route through those commands |
| B4 | `kind=rock` / `kind=primitive` spawns (hierarchy +Rock, palette Boulder/recipes, Items spawn, ModelWorkshop modal) | Core `spawn_entity` refuses unknown kinds | Add core aliases (`rock`→sphere parcel, `primitive`→prop) or map in frontend |
| B5 | Physics "Commit Poses to Scene" | Sends bare `commit_physics_poses` (no poses, no core handler) → always refused, yet UI toasts success | Send per-body `transform` batch (works today) or remove button |
| B6 | Undo/Redo buttons (top bar, History pane) | Bound to mock-only local stack → greyed out in Electron though Ctrl+Z/Y work via core | Enable from bridge undo availability |
| B7 | Open Scene (.niu.json) | Electron parses then refuses; bridge `loadScenePath` exists, never called | Wire menu/button to native dialog + `load_scene` |
| B8 | Snapshot button | Downloads lossy entity JSON; real save hides on Ctrl+S | Label honestly; add visible Save/Save-As via bridge dialog (exists) |
| B9 | Settings categories | Sidebar highlight only; all five sections always render (gating bug). Nothing persists anywhere | Fix gating; persist settings (localStorage/file) |
| B10 | Agent Bridge CLI | Local 9-command parser; optimistic `ok:true`; core's dozens of commands (transform, raise, place, weather_scrub…) rejected locally as "Unknown" | Route unknown actions verbatim to bridge (like Voxel's `runBridgeCommands`) |

## Preview-only screens (work as toys, must be labelled; several labels currently overclaim)

- **Physics lab** — browser Y-fall toy (no body-body collision/torque).
  Mislabels: "120 Hz" (runs 60/180 Hz), "Browser RK" (semi-implicit
  Euler), fake Contacts/Buoyancy gizmos, Δm forced to 0 while running,
  footnote claims Chrono runs in Rust via bridge — `niu-core` never
  calls `waken-chrono`; DEM/rigid are not in the shipped tick loop.
- **Soft-Tissue lab** — independent per-point springs (no neighbour
  coupling, no mesh). Fake kPa table, fake "Volume", uncalibrated
  "mm", "1.5 g" drop test, click always pokes centre. No disclaimer.
- **Particles lab** — graph editor is local-only; Compile is a local
  acyclicity check that emission ignores; bottom preview ignores the
  graph entirely; Repose Angle is a no-op; sliders use invented units.
- **Shaders** — graph nodes never render; only `roughness`/`fresnel`
  scalars leak into the viewport. Compile emits constant `vec4(0.5)`
  WGSL. Apply button works but only as `set_exposure`.
- **Animate** — 2D canvas FK/IK toy; timelines drive nothing in the 3D
  scene (viewport only sways agents ±0.04 rad); keyframes store no
  values; Bake is a stub.
- **Script** — textarea over in-memory files; bracket-balance check
  runs *after* saving; Run ticks the core without the script bytes.
- **Debugger** — seed fake causal events never fed by core ticks;
  hardcoded solver table; "Run Conservation Check" is a toast.
- **Plugins manager** — edits a local manifest registry disjoint from
  the real core plugins (read-only strip is real). Install/toggle/
  uninstall are fake.
- **AssetLib** — parses GLB/OBJ locally for preview; never sends bytes
  to core or disk; Replace Placeholder flips local state even when the
  core refuses. Filesystem dock is in-memory virtual files only.

Honest positives among previews: viewport display toggles (Lit/PBR/
Sun/Shadows/Fog/Chunk Grid/Water/Proxies, camera views, snap) are
legitimately local editor view state — Unity/Godot view options are
local too. Expand-terrain, gizmo transforms, hierarchy ops, exposure
apply, weather scrub are REAL.

## Missing vs Unity / Godot 4 / Unreal 5 (judgment)

| Capability | Unity 6 | Godot 4 | Unreal 5 | NIU today |
|---|---|---|---|---|
| Prefabs / instancing with overrides | Prefab variants | Scene instancing, inherited scenes | Blueprint actors, prefab assets | **Missing.** Workshop stamps loose parcels; no prefab asset, no re-edit, re-spawn duplicates |
| Asset pipeline | Import settings, GUIDs, dependency graph, thumbnails | Import dock, remap files, filesystem dock (real disk) | Content Browser, references, cooking | **Preview.** Local parse only; nothing persists; no GUIDs/settings/dependencies |
| Visual scripting that runs | Bolt (deprecated) | VisualScript removed; GDScript editor w/ debugger | Blueprint (full, debuggable) | **Missing.** Script screen never runs/attaches; no visual script graph that executes |
| Shader/material editor that applies | Shader Graph → real materials | VisualShader → real materials | Material editor → real materials | **Preview.** Graph doesn't render; 2 scalars leak through |
| Animation system | Animator + Timeline, apply to scene | AnimationPlayer/Tree, tracks+keys apply | Sequencer, control rig | **Preview.** Canvas-only; no scene application, no saved clips |
| Particles bound to sim | ParticleSystem/Shuriken, VFX Graph | GPUParticles3D, real | Niagara (full simulation) | **Preview.** Local toy; core DEM/fluid exist but no emitter binding |
| Physics editor | PhysX materials, layers, joints UI | Physics materials, layers, joints | Chaos, physics assets | **Missing UI.** No bodies/shapes/layers/joints editing; lab is a toy (core rigid/DEM exist, not exposed per-body) |
| Terrain editing | Terrain tools → real terrain data | (plugin) | Landscape tools → real data | **Broken wiring.** Core sculpting exists; editor brushes don't send it (B1) |
| Profiler/debugger | Profiler windows, break points | Debugger (remote, breakpoints) | Blueprint debugger, perf tools | **Missing.** Local metrics + fake events; no breakpoints/profiler graphs |
| Play modes | Play/edit modes, target platforms | Run scene/current, remote deploy | PIE, simulate | **Partial.** Play ticks core in editor viewport; Stop resets world; no game view/build from editor (export is a stub) |
| Project persistence | Project files on disk | project.godot on disk | .uproject on disk | **Missing.** Settings/files/plugins/assets are session state; only scene save (Ctrl+S) persists |
| Multi-viewport / 2D view | Game/Scene split, 2D mode | 2D + 3D + game view | Multiple viewports, cinematic | **Missing.** Single 3D viewport only |

## Priority order (plain)

1. **Wire terrain brushes to the core** (B1) — the editor's main job;
   core commands already exist and are deterministic.
2. **Fix the refused-by-typo batch** (B2 keys, B4 kind aliases, B3
   name/mass routing) — small patches, several screens healed at once.
3. **Honest labels or removal** for Physics/Soft-Tissue/Particles/
   Shaders/Animate/Script/Debugger preview claims (esp. the Chrono
   footnote, Δm=0, fake units) — trust is the product.
4. **Save/Open/Undo buttons that match reality** (B6–B8) and settings
   persistence + sidebar fix (B9).
5. **Agent CLI passthrough** (B10) — one-line routing change makes the
   whole core language available to agents from the UI.
6. **Physics commit via transform batch** (B5) — frontend-only today;
   DEM-in-core is the bigger separate step (wire `waken-dem` commands
   into `niu-core` tick, then the lab can be real).
7. Then the platform features: prefabs, real asset import/persistence,
   script attach/run (WASM plugin model is the natural vehicle),
   profiler overlay from existing bridge `metrics`.

Bottom line: the *engine core* (sim, terrain, materials/aging,
plugins, deterministic saves) is ahead of stock editors in its
differentiators and fully wired. The *editor surface* is roughly
half real, half labelled-or-not preview — the gaps are mostly
wiring and honesty, not missing simulation.
