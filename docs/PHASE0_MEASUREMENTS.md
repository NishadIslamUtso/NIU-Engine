# Phase 0 measurements (2026-12-13)

Measured on the owner host — the only machine measured so far. Numbers are
host+build specific; weak-device figures elsewhere in PLAN §8 remain
**estimates** until a named low-end target machine is measured (open item).

Update (2026-12-16): the owner has declared this machine the weak target
(Ryzen 7 7435HS, 8 GB RAM, RTX 3050 Laptop 4 GB, about 0.8 GB RAM free
during measurement). Release budget benchmark that day: village tick
0.95 ms/op (target 16 ms), tick_agents x256 2.62 ms, tick_biology
x1024 plants 3.93 ms, flow_water 120x120 cells 12.7 ms,
village save+load round trip 10.2 ms. Editor FPS/memory measurement and
tier tuning from these numbers are tracked in `PLAN.md` §8.

| Item | Value |
|---|---|
| Host CPU | AMD Ryzen 7 7435HS (8 cores / 16 threads) |
| Host RAM | 7.8 GB |
| OS | Windows 11 |
| Core binary | niu-core **debug** build (unoptimized; release will differ) |
| Shell | Electron 28 at measurement time (upgraded to Electron 32 by 2026-12-27), `frontend/` React editor (three.js WebGL viewport) |

## Renderer frame rate (in-app, CDP rAF count over 5 s)

- 144.2 fps and 127 fps (two runs) while the editor displayed the starter
  30×30 m preview terrain. In-editor HUD showed the same range (~145 FPS).
- rAF is throttled by Chromium when the window is occluded/backgrounded;
  with a locked/paused desktop session it reads as timeout — always measure
  with the window visible (launch flags used for the tour:
  `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding
  --disable-background-timer-throttling --run-all-compositor-stages-before-draw`).

## Core tick times (paused manual ticks, dt=0.016, via `tools/bench_tick.mjs`)

| Scenario | Terrain cells | Entities | Tick time (avg) |
|---|---|---|---|
| starter world (in-app metrics) | 9 | 11 | 0.83 ms |
| `data/minimal.json` | 12 | 20 | 1.43 ms |
| `data/village.json` | 96 | 173 | 11.09 ms |
| `data/big_village.json` | 1536 | 1959 | 94.20 ms |

Wall time matched core-reported time (single-threaded sim). Setup
(scenario load) ≤ 0.25 s even for big_village.

## Phase 0 gate checklist (PLAN §9)

- [x] Test app launches (Electron shell + FRONTEND editor).
- [x] 3D object/scene in one window (three.js viewport rendering Rust scene).
- [x] Calls Rust (hello/status/scene/tick/command/save/load all exercised
  in-app via the bridge during the CDP tour, zero console errors).
- [x] Saves/reopens (in-app bridge save→load round-trip; headless byte-exact
  replay proof in `engine-bin/tests/stdio_protocol.rs`).
- [x] Measured frame/tick times recorded (this file).
- [x] Transport decided + logged (stdio supervised process, PLAN §11).
- [x] Viewport path measured: Electron WebGL renderer chosen for the editor;
  a native Rust renderer in-window remains a later, separately measured option.
- [ ] Named low-end target machine measured (owner's weak PC — pending).
