# Waken Workshop — UI Brief (hand this to any AI/dev)

> Status 2026-12-16: historical brief. The implemented editor UI differs in
> places (Layout Editor, fullscreen, unified top bar, split view). Current
> work is tracked in `COMPLETION_PLAN_2026-12-16.md` at the engine root.
> Note: this file is a byte-identical duplicate of root `UI_SPEC.md`;
> dedupe is recorded in the completion plan audit table.

Goal: rebuild the editor UI + viewport of the Waken game engine to the
quality of the reference screenshots: a **bright low-poly clay village
diorama** inside a **dark professional editor shell** ("Low-End Preview
Mode"). This brief is the complete spec; file paths are in
`C:\hermes\Workspace\Waken World\engine\`.

## Visual reference (what "good" looks like)

- Viewport: floating island of faceted low-poly terrain — **green grass
  majority, tan dirt paths, blue pond(s), brown cliff skirt**, rolling
  hills, bright blue→cream sky gradient, warm sun with soft shadows,
  distance fog.
- Village: many small houses with **pitched terracotta/dark roofs** and
  pale walls, pine trees (green cones), a well with little roof, market
  stall, fences, tiny villagers. Foreground chunk detailed; far chunks
  simplified grey-brown proxies.
- Chrome: very dark slate panels (#0d1117 / #151b23), orange accent
  (#e8a33d), rounded pills/cards, small caps section headers.

## Layout (CSS grid, 100vh, no page scroll; panels scroll internally)

```
┌ Header: logo · Low-End Preview Mode · world stats · ●LIVE · chips:
│   Viewport: Unlit Clay + Low-Res Mips | Chunk Mode: Active Only (1×1)
│   | VRAM ~91MB/2048MB | FPS 56 | ⟲ View ─────────────────────────────┐
├ Left 230px ─────┬ Center viewport ──────────────┬ Right 306px ───────┤
│ OUTLINER        │ 3D island (WebGL canvas)      │ SELECTED GROUND    │
│  World tree:    │  bottom-left hover tooltip    │ SELECTION          │
│  focus chunk    │  bottom-center playback bar   │ RENDER             │
│  expanded w/    │  bottom-right Controls box    │  Render Mode ▾     │
│  models+counts  │                               │  ☑ Streaming       │
│  … N unloaded   │                               │  Radius slider     │
│ FOLLOW HOVER    │                               │ SUN & LIGHT        │
│ DRAG ONTO MAP   │                               │  azimuth/elev/     │
│  🌲👤🏠🪨🧱🌾💧 │                               │  intensity/ambient │
│ VIEW/GROUND/    │                               │  sliders, shadows  │
│ WATER/BUILD     │                               │ SIMULATION stats   │
│ tool buttons    │                               │ VILLAGE DIARY      │
├─────────────────┴───────────────────────────────┴────────────────────┤
│ Status: Active Chunk: Sector_D3 (High Detail) · counts · VRAM Opt.  │
└──────────────────────────────────────────────────────────────────────┘
```

## Controls (must all work)

| Input | Action |
|---|---|
| Left-drag | active tool (paint terrain / place / move object) |
| Right-drag | orbit camera |
| Middle-drag | pan |
| Wheel | zoom |
| Double-click ground | move orbit target to that point |
| F / ⟲ View | reset camera |
| 1–9 | tools: Raise Lower Flatten Terrace Smooth Paint Water Place Orbit |
| Esc | Select tool |
| Space | play/pause sim |
| Ctrl+Z / Ctrl+Y | undo / redo (one per stroke) |
| R | rotate placement 15° steps |
| Del / Ctrl+D | delete / duplicate selection |
| H | toggle Controls help box |

Tools: Orbit, Raise, Lower/Dig, Flatten, Terrace, Smooth, Paint
material, Add water, Drain water, Place object, Select, Move object
(drag parcels on terrain), Crumble→grains, Delete.
Brush size 0/1/2 cells, stroke-interpolated (no gaps), one undo step
per stroke, autosave to localStorage, crash recovery.

## Drag & drop palette

Chips (HTML5 draggable): Tree, Person, Cottage, Stone, Plank, Grain,
Water. Drop on terrain → raycast point → place via the same command
path as the Place tool (Cottage loads `tools/assets/cottage.glb` and
also sends a matching editor `placebox` in live mode).

## Terrain & chunk streaming rules

- World is a 1 m-cell heightfield (core sim owns heights/materials/
  water; renderer never writes sim state).
- Rendered smooth-shaded (indexed mesh, smooth normals), subdivided
  2×/cell in hydrated chunks, 1× in proxy/unloaded.
- Auto-paint: grass on dirt/clay (noise patches), tan = path/sand near
  water, grey rock on steep slopes. Per-face or blended vertex colors
  both acceptable if patches read crisp.
- Island skirt: brown cliff sides around the map border.
- Water: translucent blue surface following terrain height in cells
  with water > 0.
- Chunks: 4×4 cells (small worlds) or 8×8 (≥25-cell worlds). States:
  **Hydrated** (focus chunk ± mode), **Proxy** (neighbors: grey-tinted,
  lower tessellation), **Unloaded** (far: dark tint). Mode selector:
  Active 1×1 / Nearby 3×3 / All. Outliner lists focus±1 chunks with
  eye toggles (force-unload), pin-on-click focus, and a summary line
  for the rest. Dashed outline around the focus chunk in-viewport —
  **no text labels drawn over the scene**.

## Objects in scene (instanced where many)

Pine trees (trunk+2 cones, from organism entities), villagers
(capsules colored by job, child-scaled), grain piles (cones), market
stalls (box+roof), parcels (boxes; village houses detected from
foundation slabs → cottage GLB in hydrated chunks, box+pyramid-roof
proxy elsewhere, their wall parcels hidden), user GLBs (merged
primitives with per-primitive PBR base colors, damage-state tinting:
Intact/Damaged/Destroyed preview).

## Sun & Light (Inspector)

Azimuth 0–360°, elevation 10–80°, sun intensity 0–4, ambient 0–1.5,
cast-shadows toggle. Drives one directional light + hemisphere light.
Default: az 135°, el 48°, int 2.7, amb 0.55.

## Live simulation bridge (already implemented — keep compatible)

`tools/run_live.bat` → builds Rust editor → starts
`tools/bridge_server.py` (stdlib Python, port 8765) → opens
`workshop.html?live=1`. Bridge spawns the long-lived Rust `editor`
process (cwd `tools/`), optionally loads `WAKEN_SCENARIO` env file
(copied to `.live_scenario.json`). Protocol:

- `POST /live/cmd {"cmds":["tick 5", ...]}` → runs each editor command
  line in the Rust world, then `save` → responds
  `{"out": "...", "save": <full world JSON>}`.
- Workshop replaces its view from `save` (cells/agents/parcels/
  organisms/grains/markets/transforms; f64-bits encoded numbers).
- Editor command set: see `EDITOR_HELP` in
  `crates/waken-core/src/lib.rs` (raise/dig/paint/pour/place/move/
  delete/grain/plant/agent/job/cast/craft/bond/school/well/shrine/
  tick/undo/redo/save/...). Every edit = one undoable transaction.
- Recording mode (no `?live=1`): loads `village_viewer_data.json`
  frames, smooth interpolation between frames, clickable diary seeks.

## Worlds & assets

- Big world: `data/big_village.json` (48×32, generator
  `tools/gen_big_village.py`): rolling hills, pond basin SE, roads,
  16 houses + barn/hall/school/shrine/well/hearth, orchard, pasture,
  fields, 150 trees, 16 villagers with jobs.
- Small world: `data/village.json` (12×8 starter).
- Props: Sculta (pure-Rust, GPL-3.0 — external tool only, in
  `vendor-external/forma`, not linked) scripts
  `tools/asset_scripts/{cottage,well,cart,tower}.sculta` →
  `tools/assets/*.glb` (+ PNG previews), ~2 ms each, watertight.
- Renderer tech: three.js r160 vendored at `tools/vendor/three/`
  (module + importmap), custom scene code in `tools/workshop3d.js`,
  UI/logic in `tools/workshop.html`. 2D canvas fallback retained.

## Acceptance checklist (screenshot-verifiable)

1. Island fills ≥70% of viewport width; green-dominant ground with
   readable tan paths; pond blue visible; skirt sides brown.
2. ≥5 pitched-roof houses, pine trees, well identifiable in focus
   chunk; villagers visible as small colored figures near houses.
3. Left panel above the fold: compact outliner (≤9 sector rows +
   summary), Follow-hover button, full drag palette, tool groups.
4. Right panel: Render section, Sun & Light sliders, Simulation
   counters (Tick/Villagers/Objects/Organisms/Grain/Markets), diary,
   Models & Assets with loaded-model list.
5. Header chips live: LIVE dot, Viewport mode, Chunk Mode, VRAM
   estimate, real FPS. Bottom status bar: active chunk + counts.
6. Interactions: orbit/pan/zoom smooth; paint stroke continuous;
   drag-drop a Tree chip onto ground places a tree; Move tool drags
   a house parcel; sun azimuth slider visibly swings shadows;
   Play advances the Rust world tick counter in LIVE mode.
7. No text rendered inside the 3D scene. No console errors.
