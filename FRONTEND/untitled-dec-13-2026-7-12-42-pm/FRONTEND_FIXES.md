# NIU Engine frontend — Google Studio mistakes found & fixed

> Status 2026-12-16: historical fix log (2026-12-13/14 passes). Current
> frontend state and remaining work are tracked in the engine-root
> `PLAN.md`. Where this log and the owner differ,
> the owner wins.

Scope of this pass: **only** `engine/FRONTEND/` was touched. Intent sources read first:
`Uploads/convo google studio.txt` (owner ↔ Gemini conversation), the 5 Uploads screenshots,
the 8 Stitch design mockups in `Uploads/stitch_niu_engine_3d_scene_editor/`, and
`engine/PLAN.md` (§0 Electron shell + thin UI, §3 one Rust authority, §6 editor requirements).
Owner decisions from the convo that govern this pass:

- Keep the exact Godot-4 look/layout/fonts/sizes from the design prototypes and **all**
  workspaces (3D, Shaders, Animate, SoftTissue, Particles, Physics, Voxel, Items, Script,
  AssetLib, Debugger, Agent, Plugins, Settings). Do not redesign or trim screens.
- Nothing announced over the viewport screen; compact fit on a computer screen; controls work.
- Owner will build Electron next; everything possible should be Rust-based. So the renderer
  must be Electron-ready and must not own simulation/world logic.

## Mistakes found in the Google Studio build

1. **Simulated in TypeScript.** `useNiuEngine.tsx` stepped buoyancy, rigid settle, NPC patrol,
   aging and colonization in a JS interval (`stepSimTicks`), viewport sway animated agents
   during play. PLAN §3: Rust owns the world; the renderer renders snapshots.
2. **Fake save format.** Renderer invented `niu.save.v3` JSON + localStorage autosave.
   Real saves are Rust-core files (`save_scene`/`load_scene`, save_version in `hello`).
3. **Fake undo.** Transaction stacks of whole-world JS snapshots, not Rust commands.
4. **Wrong transport, hardcoded.** `fetch('http://127.0.0.1:8765/live/cmd')` + `/live/snapshot`
   expecting the JS save shape. niu-core speaks stdio JSON-lines (protocol v1); no HTTP exists.
   Outgoing edit commands were never forwarded (Gemini admitted this).
5. **Hardcoded demo world in engine code.** `initialWorld.ts` built a coastal village
   (cabin/pine/barrel/villager kinds) as the default scene. PLAN §0: engine contains no
   Waken/demo-specific names or content; content is data/packs.
6. **Electron-unready.** Vite `base` unset (file:// breaks), Google Fonts + Material Symbols
   from CDN (offline breaks), AI-Studio template deps (`@google/genai`, `express`, `dotenv`,
   `motion` unused), `react-example` package name, 0.0.0.0 dev host.
7. **Toasts announced over the viewport** (owner: nothing announced on that screen).
8. **Chunky density.** Oversized gutters, top tabs could overflow/overlap on smaller screens.
9. **Dishonest labels.** Roadmap claimed browser solvers + HTTP IPC; Settings claimed a
   JS "Save v3" desktop export; Prepare Export faked success; Debugger/BottomDock labelled
   a JS hash as a save hash.
10. **Template README** (AI Studio banner + GEMINI_API_KEY instructions).

## Fixed in this pass (all inside FRONTEND)

- **Bridge layer** `src/bridge/protocol.ts` (exact mirror of `niu-core` Request/Response +
  `waken-core` EntitySnapshot) and `src/bridge/niuBridge.ts`:
  `ElectronBridge` (typed `window.niu`, no fetch/ports) and `MockBridge` (browser preview:
  empty world, refuses sim/edit/save with explicit errors, contains no simulation).
- **Hook (`useNiuEngine.tsx`)**: JS physics/aging/interval loop deleted; play/pause/step/reset
  call the bridge; while playing the renderer only re-pulls `scene` snapshots (250 ms).
  Snapshot mapper `protocolEntitiesToNodes` — fields the core doesn't send stay neutral,
  never invented. Edits: Electron mode sends `command` to Rust and re-pulls (local mutator
  NOT applied); mock mode keeps local edits explicitly labelled preview. Undo/redo route to
  bridge commands in Electron mode (honest "not in core yet" errors), local stacks only in mock.
  Save: `saveSceneViaBridge` (native dialog owned by Electron main at implementation);
  export/import renamed to Rust scene-snapshot shape; localStorage autosave deleted.
  Weather scrub is a bridge command; JS aging math removed from that path.
- **Viewport**: agent sway now runs only during Animate rig *preview*, never during sim play.
- **No viewport announcements**: toast overlay removed; `notify()` also writes to the Output log.
- **Generic kinds**: `cabin/barrel/pine/villager` → `structure/prop/plant/agent` everywhere
  (types, mesh factory shapes by kind remain presentation); default scene is now a blank grid
  (`buildInitialSnapshot` → blank; demo entity builder stubbed empty). `initialWorld.ts`
  header marks all remaining contents demo/preview data.
- **Electron readiness**: Vite `base: './'`, dev host 127.0.0.1:3000; fonts + Material Symbols
  bundled locally via Fontsource/`material-symbols` imports in `main.tsx` (no CDN links in
  `index.html`); template deps removed; honest title/description.
- **Density**: gutter tokens tightened (md 12→10, lg 16→12, xl 24→16), `.toolbar-scroll`
  (top tabs scroll instead of overlapping) and `.fill-scroll` utilities added.
- **Honest labels**: Roadmap modal, Settings export section (Prepare Export no longer fakes
  success), Debugger/BottomDock hash labels, AgentBridge/BottomDock/App bridge buttons.
- **Docs**: this file + rewritten app `README.md`.

Kept deliberately (per convo): every workspace screen, Godot-4 layout/fonts/tokens, dock
resizing, authored-rig preview playback, particle/physics preview canvases. Preview screens
are authoring previews — solving is Rust. Demo material specs/palette data stay as labelled
preview pack data until Rust serves real packs.

## Rust-first check (what must be Rust vs what may stay TS)

Must be Rust (implementation phase, after approval — nothing here was changed outside FRONTEND):

| Concern | Owner |
|---|---|
| Tick, physics (Chrono rigid/DEM/FSI), chemistry (Cantera/Reaktoro), buoyancy, aging/exposure/condition, colonization, NPC motion | niu-core / waken-core solvers |
| Terrain generation + heights/water in snapshots | Rust core (protocol gap below) |
| Save/load files, autosave policy | Rust core `save_scene`/`load_scene`; Electron main dialogs |
| Undo/redo | Rust core command stack |
| Materials, palette categories, asset registry, TRIG-CLAY identity | Rust packs/registry |
| Plugin execution (Wasm/native) | Rust host (PLAN Phase 8) |

TS renderer (correct as-is): panels/docks, viewport rendering from snapshots, gizmos,
selection, graph/rig *authoring* UI, preview playback of authored rigs, preview particle
visualization clearly labelled preview.

## Implementation contract (next step, after owner approval)

1. Electron main: supervise `niu-core.exe` over stdio JSON-lines; preload exposes exactly
   `window.niu = { call(req), saveScene(), loadScenePath() }` (see `src/bridge/niuBridge.ts`).
   No HTTP server, no port. Replace the mismatched HTTP scaffold in `engine/niu-shell/`.
2. Rust protocol gaps to close in niu-core/waken-core:
   - `scene` response carries entities only — editor needs terrain heights/water/materials
     (viewport terrain is empty until this lands; frontend already handles hasTerrain=false).
   - Editor command parity: spawn/move/rotate/scale/duplicate/delete/reparent, terrain
     brushes + expand, weather_scrub, undo/redo — verify `apply_editor_command` coverage.
   - Verify `entities`/`metrics` wire shapes against live core (serde internally-tagged
     tuple variants) and align `protocol.ts` if needed.
3. Palette/materials/assets come from Rust packs via bridge (replace demo data in
   `initialWorld.ts`); save/open via native dialogs; autosave policy in main/core.

## Layout, skeleton style, and encoding (second pass, per owner screenshots)

Verified on the owner's actual screen (1920×1080, Chrome maximized) after this pass:
Inspector fully on-screen, top-bar Tier/Bridge text complete, no overlapping panels.

- **Exact Stitch sizes restored.** Theme tokens are byte-identical to the Stitch exports
  (gutters 2/4/8/12/16/24px; fonts 11–16px Red Hat Text / Lato / Spline Sans Mono).
  An earlier tightening pass was reverted — sizes now copy the prototypes, not agent guesses.
- **Fit fix.** The center grid track is `minmax(0, 1fr)` and every dock/viewport column
  carries `min-w-0`, so at narrow widths the viewport shrinks/scrolls its toolbars instead
  of pushing the Inspector off-screen. Measured via CDP at 1280/1100/1024/900/800 CSS px:
  `body.scrollWidth == innerWidth` at every width; only intentional scroll containers overflow.
- **Skeleton style copied.** Animate center view is now a flat 2D canvas copied from the
  Stitch rig prototype: `#1B2129→#14181F` gradient, projected ground grid, round-cap bones
  (`#94A3B8`, selected `#9ECAFF`, ghost `rgba(158,202,255,0.35)`), thickness table
  (Pelvis/Spine/Chest 9–10 … Hand 4), joint dots with red/green selection rings, dashed
  COM + foot-contact ellipses, dashed pouch tether `#FFC875`, soft-tissue ellipses and
  PD-muscle fiber overlays, orbit (RMB/Alt-drag) + wheel zoom + click-to-pick (22px).
  Camera defaults copied: yaw 0.58, pitch 0.24, dist 4.6. The old Three.js shaded
  mannequin view was removed. Bone data typo `Splant_*` → `Spine_*` fixed at source.
- **Encoding repaired.** Text scripts run without BOM-safe UTF-8 handling double-encoded
  symbols (`Â·`, `Â°`, `Ã—`, `Î£Ï„`); all `src/` files repaired to proper UTF-8
  (`· ° × Σ τ Δ` verified on screen). Future text scripts must use .NET UTF-8 no-BOM writes.

## Audit fixes (pass 3 — every screen checked handler-by-handler)
- Tier guard enforced: `dem_gpu` option disabled below Standard tier and auto-reverts to `rigid_only` on tier change (was banner-only).
- Header button restored to prototype: 📸 Snapshot (exports Rust-shaped scene snapshot). Ctrl+S remains the bridge save.
- Bake PD → Clip: real local preview bake (samples FK pose rules across clip duration into timeline keyframes; message states Rust PD bake runs at implementation).
- Compile WGSL: real frontend graph compiler — validates output node/edges/cycles and generates WGSL text from the graph (node samplers marked TODO for Rust compile).
- Compile Graph (Particles): real validation (emitter/solver/output presence, dangling edges, cycle check); status stays "Not compiled" until it passes.
- Bake LODs (Items): real local LOD proxy markers per entity (decimation in Rust exporter).
- Script: "Compile & Hot-Reload" → "Save & Validate" (JSON schema-validated; scripts get bracket sanity check; Rust compile honestly stated as engine-toolchain work).
- Animate status pill: "waken-chrono PD-Muscle" → "Rig preview (FK)" (no longer overclaims solving).
- Skeleton panel renamed "Skeleton". New: Import Rig/Animation (.glb/.gltf) — parses bones (name-normalized: Hips→Pelvis, LeftUpLeg→Thigh_L, …), hierarchy, rest rotations, lengths and animation clips from AssetFurnace-style glTF exports; Rig SIZE slider (0.5–2.0×); Add Bone kinds (PD Muscle / Soft Jiggle / Rigid Connector presets); Insert Above (inserts a bone between selected and parent, splitting the offset — rotating it moves only the upper subtree, legs stay); Bone Shape & Jiggle inspector (Shape Capsule/Box/Sphere/Line, Length, Radius, per-bone jiggle toggle + amplitude with midpoint jiggle overlay).
- Encoding fully clean (Δ, §, τ, Σ all correct).

## Run preview

`npm install` → `npm run dev` (browser, MockBridge) or `npm run build` (Electron-ready
`dist/` with relative paths).

## Backend completion (2026-12-13)

Contract items 1–3 are done on the Rust/shell side:

- **Electron main done** (`engine/niu-shell/`): stdio supervisor with FIFO
  matching (deliberately no per-call timeout — abandoning a call desyncs
  responses), native save/open dialogs, single-instance lock. Preload
  exposes exactly `window.niu = { call, saveScene, loadScenePath }` and is
  compiled to `dist/main/preload.js` via `tsconfig.preload.json`. Launch
  verified: window titled "NIU Engine" with a live niu-core child.
  Overrides: `NIU_CORE_PATH`, `NIU_FRONTEND_URL`/`NIU_DEV_URL`,
  `NIU_FRONTEND_INDEX`. Full contract: `engine/docs/NIU_PROTOCOL.md`.
- **Terrain gap closed**: `scene` (scene_version 2) carries `terrain[]`
  (gx/gz/height/water/material/heat/pollution); the hook builds
  `TerrainState` from it on every pull. Materials are still core ids
  rendered as strings until Rust serves named packs (palette gap remains).
- **`load_scene` fixed**: reads the save format via `World::from_json`
  (was the scenario loader); pauses and syncs the tick counter.
- **`weather_scrub` implemented in core**: years advance in Rust weekly
  steps; tide is one undoable transaction. `undo`/`redo` already existed
  in core. `duplicate <parcel id> [dx dz]` added. Rotate/scale/reparent/
  generic-spawn do not exist in the core parcel model (documented in
  NIU_PROTOCOL.md) — UI for them should say so honestly until the model grows.
- **Wire shapes verified** against the live core (`entities`/`metrics`
  matched protocol.ts); headless stdio integration test passes.

Still open (visual/UI pass, owner): in-editor measured frame/tick numbers,
UI save/reopen click-through, materials/palette from Rust packs.

## Completion pass (2026-12-13, backend session)

- **Mount hydration fixed**: the hook now probes the bridge on mount in
  Electron mode and pulls the authoritative scene once, so hierarchy/items
  populate from Rust on launch (verified live: starter world lists in
  Items). Core data plugins are fetched via the bridge `plugins` command
  and shown in the Plugin Manager strip (verified: example-terrace-pack).
- **Physics copy corrected**: preview playback wording now states Rust
  (Project Chrono) authority via the bridge.
- **All 14 workspaces toured in Electron via CDP**: render clean, zero
  console errors across the whole session; screenshots in
  `engine/exports/tour/`. Empty states are labelled mock/empty stock, not
  failures. Agent proposal templates and demo registries remain preview
  data pending the owner's refining pass (labelled in-app).
- **Autosave**: Electron main snapshots via the core every 2 minutes to
  userData (`niu-autosave.json` + `.bak` rotation); recovery is explicit
  via Open — nothing loads silently on startup.
- **Packaged build verified**: Windows NSIS installer built
  (`niu-shell/dist/`) and launch-tested (window + core child + bundled
  frontend/core resources).

## Demo-data & transforms pass (2026-12-14, backend session)

- **Electron mode starts clean**: initial snapshot, assets, plugins,
  agent proposals, causal events, discoveries, and virtual files start
  EMPTY in Electron (Rust is authoritative); browser/mock mode keeps
  the labelled preview datasets. No demo entities flash or mix into
  the real hierarchy.
- **Transforms/reparent/spawn/etc. now execute in the core** (see
  `docs/NIU_PROTOCOL.md` editor vocabulary): viewport TransformControls
  drags, duplicate/delete/reparent, visibility and component tags,
  exposure aging, terrain expansion, batch macros, placeholder
  replacement. Verified live in the packaged app (spawn + transform
  round-trip through the bridge, zero console errors).
- **Agent templates target reality**: the set_exposure template uses
  the live selected entity (no hardcoded `ent_0142`), spawn uses
  starter-world coordinates.
- **Honest local-only paths**: terrain/water display toggles apply to
  the local snapshot only (logged as display-only); inspector
  presentation fields without a core command warn instead of sending
  a fake `update_entity`.
- **Code plugins visible**: Plugin Manager core strip now also lists
  the shipped WASM/native example packs via bridge `plugins` +
  hello capabilities (bundled in the installer).
