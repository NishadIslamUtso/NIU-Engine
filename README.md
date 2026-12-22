# NIU Engine

A general-purpose game engine: deterministic coupled simulation (terrain/water,
rigid parcels — Project Chrono, granular DEM, SPH fluids, gas/aqueous chemistry,
DEB-lite biology, agents, generative magic) on one Flecs-backed Rust core,
driven by an Electron editor. The engine contains **no game-specific content**;
games ship as data packs (the Waken world sim is a parked sample client — see
`..\WAKEN_GAME_IDEAS.md`).

## ⚠️ Can this make a full AAA game with AAA graphical realism?

**No — not on graphical realism.** This engine is a cell/grid-based simulation
with an Electron frontend and a Rust renderer. It **cannot** match GTA V/VI or
Unreal Engine 5 graphical fidelity, and that is an architectural limitation, not
a bug to fix. If you want Unreal Engine 5–level AAA graphics, use **Unreal
Engine via Epic Games** rather than trying to build AAA rendering on top of this
Rust/Electron core.

**Yes — on deep simulation realism.** NPC psychology (needs, urges, personality,
memory-weighted decisions), medical/disease systems, aging, memory, economy,
multiplayer, deterministic saves, and plugin security are all implemented at a
sophisticated level. It is production-ready for simulation-style games
(Godus/Tropico/Dwarf Fortress complexity), not for AAA visual fidelity.

**Plan and status:** `PLAN.md` (phases, §8 performance canonical statement,
§11 dated decision log); current work plan `COMPLETION_PLAN_2026-12-16.md`.
**Wire contract:** `docs\NIU_PROTOCOL.md`.

## Architecture

- `crates\niu-core\` — engine binary. Owns the world on a simulation thread;
  speaks **stdio JSON-lines** (protocol v1) to the shell. No HTTP, no ports.
- `crates\waken-core\` — simulation core: world state, tick systems, editor
  command language (`help` via `EDITOR_HELP`), save v3 with in-place migration.
- `crates\waken-chrono|waken-dem|waken-fsi|waken-chem\` — solver bridges
  (Chrono rigid/DEM, SPH fluids, Cantera/Reaktoro chemistry).
- `niu-shell\` — Electron shell: supervises niu-core over stdio (FIFO-matched
  calls, native save/open dialogs, 2-minute autosave to userData), exposes
  `window.niu = {call, saveScene, loadScenePath}` via preload.
- `FRONTEND\` — the React editor (renderer only; all simulation in Rust).
- `plugins\` — plugins (`<name>\plugin.json`): data-macro, WASM (sandboxed),
  and native (full-trust) command packs. Ships `example-terrace-pack`
  (macros), `example-wasm`, and `example-native`. See `plugins\README.md`.
- `certs\` — public code-signing certificate (`CN=Nishad Islam Utso`,
  self-signed; private key stays in the owner store). Release binaries
  are signed via `tools\sign_release.ps1`.
- `data\` — scenarios, materials, species, recipes, patterns, asset registry.
- `tools\` — workshop/bridge runners, build/test wrappers, diagnostics.
- `godot\`, `crates\waken-godot\` — legacy Godot viewer/editor path (reference;
  the Electron shell is the product editor).

## Run the editor

```powershell
# 1. Rust core (MSVC target for Reaktoro/Cantera DLLs)
cargo build --manifest-path crates\niu-core\Cargo.toml --target x86_64-pc-windows-msvc

# 2. Frontend (build once; rebuild after frontend changes)
Set-Location FRONTEND\untitled-dec-13-2026-7-12-42-pm
npm install; npm run build

# 3. Shell
Set-Location ..\..\niu-shell
npm install; npm run build:main; npm start
```

Multiplayer (in-core TCP, host world is authoritative, trusted LAN only):
set `NIU_NET_HOST=<port>` on the host instance and
`NIU_NET_CLIENT=<host-ip>:<port>` on the others, then launch normally.
Playable exports inherit the same variables (see exported README.txt).
The clean handoff copy with the repaired layout/build lives at
`C:\hermes\niu-clean-repo` (frontend at `frontend\` there).

Legacy note: the Vite dev loop (`npm run dev` + `NIU_DEV_URL`) was removed
with the one-app consolidation (2026-12-15) — the shell always loads the
built frontend. Other overrides: `NIU_CORE_PATH`, `NIU_PLUGINS_DIR`.

## Determinism

Same input tape (commands + manual ticks, sim paused) replays
**bit-identically across processes** — tick paths iterate only ordered maps.
Live auto-tick sessions are wall-clock driven by design. In-session
save→load is always bit-exact. Details: `docs\NIU_PROTOCOL.md`.

## Performance (canonical — PLAN §8)

Measured on the owner host (AMD Ryzen 7 7435HS, 8 cores / 16 threads,
7.8 GB RAM): see `docs\PHASE0_MEASUREMENTS.md` for the 2026-12-13 numbers.
Weak-device figures are **estimates** (1-core pinned proxies) until measured
on a named low-end target machine; never quote them as measurements.

## Tests

```powershell
cargo test --manifest-path crates\niu-core\Cargo.toml --target x86_64-pc-windows-msvc     # protocol + plugins + multiplayer host/client (5 tests)
cargo test --manifest-path crates\waken-core\Cargo.toml --target x86_64-pc-windows-msvc   # core suite (116 tests)
```

## Licence

First-party code and data: MIT (see `LICENSE`). Third-party components keep
their own licences — see `NOTICES.md` and `docs\LICENSES.md`.

## Known tracked items

Chrono DEM deeper sync refactor (remaining syncs are crash-proven
load-bearing after bisection — managed-memory/CUB-scratch lifetimes;
fixed-capacity composite + host-cached mode flags shipped, settle fixture
51.65 s → 33.22 s, all chrono tests pass), full Chrono FSI module (SPH library
built and wired as crate `crates\waken-fsi`; core-parcel tick feed wired via
`sync_positions()` + `update_fsi_boundaries()`, GPU tests pass, bidirectional
fluid pressure coupling pending), musculoskeletal dynamics beyond PD muscle
links (bones/muscles/vessels/clots as severity fields, 6 tests verified passing),
first-time-human §10.8 usability test (scripted proxy passes via
`tools/workshop.html`; owner-assisted test pending). All other Phase 0–9 items
verified complete per `COMPLETION_PLAN_2026-12-16.md` (2026-12-22).
