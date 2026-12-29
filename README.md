# NIU Engine

A general-purpose game engine: deterministic coupled simulation (terrain/water,
rigid parcels — Project Chrono, granular DEM, SPH fluids, gas/aqueous chemistry,
DEB-lite biology, agents, generative magic) on one Flecs-backed Rust core,
driven by an Electron editor. The engine contains **no game-specific content**;
games ship as data packs (the Waken world sim is a parked sample client — see
`docs\WAKEN_3D_ASSET_INVENTORY.md`).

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

**Plan and status:** `PLAN.md` (current status, §8 performance canonical statement, acceptance rules).
**Wire contract:** `docs\NIU_PROTOCOL.md`.

## Architecture

- `engine-bin\` — engine binary (`niu-core`). Owns the world on a simulation thread;
  speaks **stdio JSON-lines** (protocol v1) to the shell. No HTTP, no ports.
- `core\` — simulation core (`waken-core`): world state, tick systems, editor
  command language (`help` via `EDITOR_HELP`), save v4 with in-place migration.
- `solvers\chrono|dem|fsi|chem\` — solver bridges
  **(Chrono rigid/DEM, SPH fluids, chemistry). `waken-chem` is enabled by default (`default = ["chem"]` in `core/Cargo.toml` and `engine-bin/Cargo.toml`): links native Cantera/Reaktoro C++ FFI when installed locally, and otherwise compiles a built-in pure-Rust thermodynamic solver (ideal-gas `TP`/`HP` combustion equilibrium + two-phase `H2O-CO2-Acid` aqueous charge-balance pH equilibrium).**
- `shell\` — Electron shell (**Electron 32**): supervises niu-core over stdio (FIFO-matched
  calls, native save/open dialogs, 2-minute autosave to userData, WebGPU flag enabled, default `--scenario=data/grand_village_150km2.json` boot paused at Day 1 · 08:00 AM, tick 2400), exposes
  `window.niu` (`call`, `saveScene`, `loadScenePath`, `loadScenario`, `recoverAutosave`, window controls, asset/plugin IPC) via preload.
- `frontend\` — the React editor (renderer only; all simulation in Rust). Design system: `docs\DESIGN.md` (Stitch UI v2 + v4/v5 polish). Includes live **WebGL / WebGPU** renderer toggle (`three/webgpu` `WebGPURenderer` on an isolated float-attribute scene mirror) and ships **65 cohesive Quaternius CC0 `.glb` 3D assets** (`frontend/public/assets/3d/manifest.json`, `LICENSE_CC0.txt`) downloaded via `tools/download_cc0_assets.mjs`.
- `data\grand_village_150km2.json` — default **15,000 m × 15,000 m (`225.00 km²`, `1:1` SI meters)** Grand Village scenario (`125×125` cells × `120 m`, `15,625` terrain cells, `238` structures & physical props, `200` diverse humans of all ages/disabilities/disorders/jobs/traits/rules, `553` living organisms across all `28` species, `2` markets, `2` grain piles, **30-minute IRL day/night cycle** = `1,800 s` = `7,200 ticks/day` @ `250 ms/tick`). Regenerate via `node tools/generate_grand_village.mjs`.
- `plugins\` — plugins (`<name>\plugin.json`): data-macro, WASM (sandboxed),
  and native (full-trust) command packs. Ships `example-terrace-pack`
  (macros), `example-wasm`, and `example-native`. See `plugins\README.md`.
- `certs\` — public code-signing certificate (`CN=Nishad Islam Utso`,
  self-signed; private key stays in the owner store). Release binaries
  are signed via `tools\sign_release.ps1`.
- `data\` — scenarios, materials, species, recipes, patterns, asset registry.
- `tools\` — workshop/bridge runners, build/test wrappers, diagnostics (`build_godot_ext.ps1`, `verify_godot.mjs`).
- `niu-godot\` — fresh **Rust GDExtension** (`godot = "0.5.6"`, `api-4-4`, `--features chem,chrono,dem,sph`) running `waken-core` + native C++/CUDA solvers (**Cantera 3.2.0**, **Reaktoro 2.13.0**, **Project Chrono NSC**, **Explicit-`cudaMalloc` CUDA `sm_86` Hertz-Mindlin GPU DEM** on Windows WDDM RTX 3050 / Chrono::DEM on TCC / Chrono NSC fallback, **Chrono::FSI::SPH CUDA `sm_86`**) on a dedicated background Rust simulation thread (`niu-sim-worker`) with immutable double-buffered `Arc<WorldSnapshot>` snapshots, plus a local **AI Agent HTTP/JSON RPC bridge** at `http://127.0.0.1:19420`.
- `godot-editor\` — clean-slate **Godot 4.4.1 Vulkan Forward+** frontend (`project.godot`, `scenes/Main.tscn`, 3 Vulkan shaders incl. weight-guarded slope-rock strata & PBR roughness splatting, 8 GDScript modules w/ cached dielectric triplanar PBR mapping, textured MultiMesh LODs, rig-agnostic Z-up/Y-up `CharacterAnimator`, `addons/niu_editor_plugin/`). Shares zero-copy NTFS junctions `godot-editor/assets/{3d,textures,pbr}` → `frontend/public/assets/{3d,textures,pbr}` (incl. Poly Haven CC0 photogrammetry `barrel`, `crate`, `bench`, `rat`, `bush`, `rock`, `fern`, `lantern`, `stove`, `pot`, furniture & 13 1K PBR texture sets; drop any custom rigged `.glb` into `godot-editor/assets/3d/` for instant auto-scaling and auto-rigging). Replaces the deleted legacy `godot-viewer\`. Electron (`shell\` + `frontend\`) remains preserved as a secondary/legacy path.

## Run NIU Engine Studio (Electron/React — Single Unified App, v31)

One standalone app (`NIU-Engine.bat`, one Desktop shortcut: **`NIU Engine.lnk`**) launching your full **Electron 32 + React/Stitch v2 Studio** (`shell\dist\win-unpacked\NIU Engine.exe`) backed by the upgraded native MSVC **`niu-core.exe`** (`--features chem,chrono,sph`). All **19 resizable workspaces** are back in the single primary app (`3D`, `Shaders` + Material Maker `.ptex`, `Animate` w/ skeleton switcher + BVH/IK + **45-clip CC0 UAL Library**, `Visual Scripting`, `Script`, `AssetLib` w/ 30 ambientCG sets + 122 `physicallybased.info` materials, `Physics`, `SoftTissue`, `Particles`, `VoxelWorkshop`, `Items`, `Audio`, `Medical`, `Emotion`, `Bodily`, `Agent`, `Plugins`, `Debug`, `Settings` — only the single active workspace mounts at a time), now powered by every genuine engine upgrade from v23–v31:

- **Category & Per-Entity Skeleton Selector (v31):** **`Skeletons ▾`** toolbar popover beside `Display ▾` with live `<= 42 m` active counts (`H · A`), category toggles (`Humans`, `Livestock`, `Wildlife & Pets`, `Small Creatures` [off by default], `Selected Entity Only`), and presets (`All On`, `Humans Only`, `Selected Only`, `All Off (Max FPS)`). Right Inspector adds a per-entity **`Live Skeleton: Auto | Force ON | Force OFF`** override for humans and animals.
- **Native C++ / CUDA `sm_86` solvers in `niu-core.exe` & `PhysicsWorkspace`:** `Cantera 3.2.0` + `Reaktoro 2.13.0` (`chem_probe`, bundled `data/gri30.yaml`), `Project Chrono NSC` (`531` parcels), **explicit-`cudaMalloc` `waken_dem_gpu_cuda_sm86` DEM** (`dem_probe` + centered `dem_on`, zero WDDM crash), and **safe-pocket `Chrono::FSI::SPH CUDA`** (`0.72×0.72×0.42 m`, `sph_dt <= 0.004 s`, zero TDR crash).
- **45 real retargeted CC0 UAL animations in Three.js (`ualRetargeter.ts`):** Exact similarity-conjugation retargeting handling `GLTFLoader`-sanitized bone names and `_Loop` suffixes onto all `human_*.glb` villagers, with T-pose reset on first bind, zero XZ root drift, and live `AnimationMixer` playback.
- **Thriving animal ecology & fixed 12× roam teleport:** Shared `core/src/lib.rs` fix (`animal_roam_uses_cell_center_on_scaled_grid` + large-world biome forage supplement → **`210` thriving animals**, `168` animated mixers).
- **Smooth constant-velocity motion, grounding, landmarks & culling:** Fixed tick cadence double-wait (`55 ms` breather floor), 1-tick constant-velocity snapshot buffering starting from current visual position, preserved `lastYaw`, deferred `pmrem`/`envRT` disposal, unconditional building grounding, water-cleared bridges/docks, real landmark pavilions/watchtowers/market stalls in Overview, wooden boat GLBs (`boat`/`barge`/`sailboat`), `cat → fox.glb`, microscopic organism culling, and distance-gated animation/terrain sampling.

Verified live inside packaged `NIU Engine.exe` (`node tools/human-walkthrough-v31.cjs` with real CDP mouse/keyboard/wheel events on RTX 3050 Laptop, 4 GB VRAM, Windows 11 — `cua-driver.exe` is not installed locally): **`ok: true`, `errors: []`, `consoleErrors: []`, `pageErrors: []`**, **`overviewFps: 33 FPS`**, real orbit/zoom/`Play` (`ticks 2550 → 2557`), Plaza `Skeletons ▾` (**`All Off`: `0 H · 0 A` at `32 FPS`**, **`Humans Only`: `13 H · 0 A` at `29 FPS`**, **`All On`: `13 H · 0 A` at `27 FPS`**), Animal Pasture (`cow`, `40 A`: **`All On` `27 FPS` vs `Humans Only`/`All Off` `28 FPS`**), `Terrain → Raise` drag, `Elena Silva` Inspector `Live Skeleton` (`Force OFF` / `Force ON`), live `Physics` solver buttons, and `Animate` / `Shaders` / `Assets` / `Settings` tab walkthrough.

Prior v30 check (`node tools/verify-v30.cjs`): **`consoleErrors: []`, `pageErrors: []`**, **`overviewFps: 32–53 FPS`**, **`liveAnim.fps: 33–35 FPS` (`40 FPS` HUD paused/settled)**, **`ualClipsCount: 45`**, **`humanMixersCount: 11`**, **`animalMixersCount: 168`**, **`animalCount: 210`**, **`maxHandSwingArcM: 1.169 m`**, **`maxFootSwingArcM: 0.649 m`**, `hasUalDropdown: true`, `chemProbe` (`2224.6 K`, `53` gas species, pH `6.997 → 3.902 → 2.699`), `demProbe` (`waken_dem_gpu_cuda_sm86`), `demOn`/`demStep`/`demOff`, `sphOn`/`sphStep`/`sphOff`, `chronoOn`/`chronoStep`/`chronoOff` all **`success: true`**.

*Honest limits:* Electron/Chromium runs at `27–33 FPS` in dense plaza/pasture views (`32–53 FPS` overview) vs Godot Vulkan's `46–68 FPS` (see optional `godot-editor/` kept in-repo as a secondary path); base character/building silhouettes remain stylized CC0 Quaternius models with simple cone grass scatter; minor pre-existing Inspector `"Identity"` heading clipping next to `Filter properties...`.

Desktop shortcut (`C:\Users\Nishad Islam Utso\Desktop`):
- **NIU Engine.lnk** — launches **`NIU-Engine.bat`** → `shell\dist\win-unpacked\NIU Engine.exe`.

```powershell
# 1. Build native MSVC niu-core.exe (chem,chrono,sph) & stage DLLs
powershell -NoProfile -ExecutionPolicy Bypass -File tools\build_release_core.ps1

# 2. Build frontend, shell & unpackaged Windows Electron app
npm --prefix frontend run build; npm --prefix shell run build:main
cmd /c "cd /d shell && npx electron-builder --win --dir"

# 3. Launch NIU Engine Studio
.\NIU-Engine.bat

# 4. Run zero-dep CDP live Electron verification suite
node tools\verify-v30.cjs
```

**AI Agent RPC Bridge:** When running, `niu-godot` serves `http://127.0.0.1:19420` with `/health`, `/capabilities`, `/status`, `/physics_audit`, `/entities`, `/events`, `/command`, `/control`, and `/screenshot`.

## Retired Legacy Electron Editor (shell/ + frontend/)
The old Electron frontend is retired in favor of the unified Godot 4.4.1 **NIU Engine Studio** above (asset folders under `frontend/public/assets/` remain in place because `godot-editor/assets/` links to them via zero-copy NTFS junctions).

```powershell
# 1. Rust core (MSVC target for Reaktoro/Cantera DLLs)
cargo build --manifest-path engine-bin\Cargo.toml --target x86_64-pc-windows-msvc

# 2. Frontend (build once; rebuild after frontend changes)
Set-Location frontend
npm install; npm run build

# 3. Shell
Set-Location ..\shell
npm install; npm run build:main; npm start
```

Software-rendering fallback (broken GPU drivers): set `NIU_DISABLE_GPU=1` before `npm start` (or pass `--disable-gpu`).

Multiplayer (in-core TCP, host world is authoritative, trusted LAN only):
set `NIU_NET_HOST=<port>` on the host instance and
`NIU_NET_CLIENT=<host-ip>:<port>` on the others, then launch normally.
Playable exports inherit the same variables (see exported README.txt).
GitHub repository: https://github.com/NishadIslamUtso/NIU-Engine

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
npx --prefix frontend tsc --noEmit -p frontend\tsconfig.json                          # TypeScript check (0 errors)
npx --prefix frontend vitest run                                                      # Frontend tests (jsdom + RTL, 6/6 passing)
cargo test --manifest-path core\Cargo.toml --target x86_64-pc-windows-gnu -- calendar_advances_and_seasons
cargo test --manifest-path engine-bin\Cargo.toml --target x86_64-pc-windows-msvc     # protocol + plugins + multiplayer host/client (5 tests)
cargo test --manifest-path core\Cargo.toml --target x86_64-pc-windows-msvc           # core suite (116 tests)
```

## Licence

First-party code and data: MIT (see `LICENSE`). Third-party components keep
their own licences — see `NOTICES.md` and `docs\LICENSES.md`.

## Known tracked items

§10.8 first-time-human usability test (scripted proxy passes via
`tools/workshop.html`; owner-assisted test pending). All other Phase 0–9 items verified complete per `PLAN.md` §2 (2026-12-23).
**Plugin marketplace:** Local registry (`plugins/registry.json`), package source
(`plugins/packages/`), signature verification on install. Editor commands:
`plugin list`, `plugin update`, `plugin install <name>`, `plugin remove <name>`.
Auto-update check runs at startup.

3D asset inventory: `docs/WAKEN_3D_ASSET_INVENTORY.md` (design spec for the Waken world);
`data/packs/waken_village/` (shipped village scenario pack).
