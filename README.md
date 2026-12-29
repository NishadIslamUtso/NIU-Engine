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

## Run NIU Engine (Original Godot 4.4.1 Editor — Single App, v29)

One standalone app (`NIU-Engine.bat`, one Desktop shortcut: **`NIU Engine.lnk`**) launching the **original Godot 4.4.1 Editor** directly on `scenes/Main.tscn` with `@tool` live 3D village preview, native Godot Scene Tree / Inspector / Project & Editor Settings, direct 3D viewport brush editing (`_forward_3d_gui_input`), and the **complete 11-tab native `NIU Studio` bottom panel** (`NiuBottomDock.gd`) covering all 19 previous Electron frontend workspaces (incl. `Scoop Terrain -> Item` / `Place Terrain Item`, UAL clip category filter & `Focus` camera, 200-human NPC picker & `Display Rule` input, `Treat`/`Infect`, `Craft Selected Recipe`, dynamic `plugins/` scanner + preset scripts, and opt-in Editor AI Bridge `:19420`).

Press **`F5`** inside Godot to launch standalone Play mode (with the compact runtime `WorldHud`).

Verified on RTX 3050 Laptop (4 GB VRAM, Windows 11): **`68 FPS` Overview** (`354` calls, real landmark pavilions/watchtowers/market stalls visible), **`57 FPS` Plaza Idle**, **`46 FPS` dense Plaza Live Running** (`1,390` calls, `518.5 MB` RAM, `555.7 MB` VRAM), **`30 FPS` Meadow Live / `39 FPS` River Harbor** (with `150` thriving animated animals + landmarks), **`164` native Rust unit tests passing** (`waken-core` incl. `animal_roam_uses_cell_center_on_scaled_grid`), **`6/6` modified GDScripts & Editor headless smoke test `EXIT=0`**, **`350` active rigged animators** (`200` humans running all **45 real retargeted CC0 Quaternius Universal Animation Library clips** w/ `0.658 m` hand / `1.38 m` foot swing arcs + **`150` thriving animals** surviving 50+ ticks without extinction!), **seamless 1-tick constant-velocity linear snapshot buffering**, **zero floating buildings**, **water-cleared bridges/docks**, and **crash-free live solvers** (`Cantera + Reaktoro`, `Chrono NSC`, centered `CUDA sm_86 GPU DEM`, safe `0.72 m` `Chrono::FSI::SPH CUDA` pocket at `30.17 ms`).

*Honest asset/runtime boundaries:* photorealistic AAA-scanned rigged humans / bespoke medieval towns are not available as free zero-auth CC0 GLB packs; base characters/buildings use cohesive CC0 Quaternius models paired with Poly Haven CC0 photogrammetry props, real extracted cottage/oak LODs, wooden boat GLBs, anti-tiling PBR terrain, and depth-aware reflective water. Caching all 45 retargeted UAL clips per archetype uses `~518 MB` static RAM (up from `~237 MB` in v28, comfortable on 8 GB RAM). Drop any custom rigged `.glb` (Mixamo/MetaHuman/Blender) into `godot-editor/assets/3d/` to swap them in directly.

Desktop shortcut (`C:\Users\Nishad Islam Utso\Desktop`):
- **NIU Engine.lnk** — launches the **original Godot 4.4.1 Editor** (`NIU-Engine.bat` → `-e --path godot-editor scenes/Main.tscn --maximized`).

```powershell
# 1. Build niu_godot.dll and stage lean runtime DLLs into godot-editor\bin\
powershell -NoProfile -ExecutionPolicy Bypass -File tools\build_godot_ext.ps1

# 2. Launch NIU Engine (original Godot 4.4.1 Editor + 11-tab NIU Studio)
.\NIU-Engine.bat

# 3. Run exhaustive automated Vulkan + AI RPC + solver stress test
node tools\verify_godot.mjs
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
