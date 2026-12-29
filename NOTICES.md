# Third-party notices

Waken Engine vendors or links the following upstream components. Full
texts live in the vendor trees (`vendor/<name>/LICENSE*`); versions and
commits are pinned in `vendor/README.md`.

| Component | Use in this engine | Licence (see vendor tree) |
|---|---|---|
| Flecs (sander / flecs) | ECS core behind `waken-core` (Option A hub), amalgamated C shim | MIT |
| Project Chrono | Rigid-body parcels (`waken-chrono`) and GPU granular DEM (`waken-dem` via Chrono::DEM) | BSD-style redistribution licence, `vendor/chrono/LICENSE` |
| Cantera | Gas-phase equilibrium / flame temperatures (`waken-chem`, conda-forge `3.2.0`) | BSD, `vendor/cantera` |
| Reaktoro | Aqueous/mineral equilibrium, sampled per-cell chemistry (`waken-chem`, conda-forge `2.13.0`, ThermoFun `0.6.1`, Optima `0.6.0`) | GNU LGPL v2.1, `vendor/reaktoro/LICENSE` |
| Eigen | Linear algebra inside Chrono/Reaktoro builds (`tools/eigen-3.4.0`, `3.4.0`) | MPL-2.0 |
| Boost headers | Build dependency for Cantera (`tools/boost_1_85_0`) | Boost Software License 1.0 |
| CUDA toolkit 12.9.86 | Local conda-forge toolchain under `tools/cuda-root` for Chrono::DEM & Chrono::FSI::SPH `sm_86` builds | NVIDIA CUDA toolkit licence (see `tools/cuda-root`) |
| Kenney CC0 audio packs (kenney.nl / opengameart.org) | 5 CC0 audio packs for engine audio system (Master/Music/SFX/Ambience mixer) | CC0 1.0 Universal, `vendor-external/kenney-audio/LICENSE` |
| physicallybased.info (`AntonPalmqvist/physically-based-api` v2) | 122 measured materials, 25 lightsources, and 125 cameras (`data/physically_based_db.json`, `frontend/public/assets/pbr/physically_based_db.json`) | CC0 1.0 Universal |
| ambientCG (ambientcg.com) | 27 distinct 1K-JPG PBR texture sets (with displacement maps, `duplicates: 0`) bundled in `frontend/public/assets/textures/` (`manifest.json`, `123.48 MB` total) alongside 3 kept Poly Haven CC0 sets (`clay`, `farmland`, `stonewall`) = 30 default texture sets | CC0 1.0 Universal |
| Material Maker `.ptex` format compatibility (RodZill4/material-maker) | Built-in `.ptex` JSON graph import/export & procedural PBR synthesizer (`frontend/src/utils/materialMakerEngine.ts`; original TypeScript implementation, no Godot/upstream code copied) | MIT (format reference) |
| Godot Engine `4.4.1-stable` | Clean-slate Vulkan Forward+ renderer, audio, controls & editor host (`tools/godot/`, downloaded portable binary, not committed) | MIT |
| `godot-rust` (`gdext` `0.5.6`) | Rust GDExtension bindings hosting `NiuSimulation` inside Godot 4.4.1 (`niu-godot/`) | MPL-2.0 |
|| three-mesh-bvh | BVH acceleration for ray-tracing in WebGPU viewport | MIT, `vendor-external/three-mesh-bvh/LICENSE` ||

Local patches on top of upstream (recorded in `PLAN.md` §14; this project
has no git/GitHub remote, so vendor trees are patched in place locally):

- Chrono DEM: Cached CUB scratch-size probe and removal of the sync
  after `getNumberOfSpheresTouchingEachSD` in `ChDemSMC.cu`
  (same-stream ordering; host-read syncs kept — measured correct).
- Cantera: two local SConscript quoting patches for paths with spaces.
- Everything else is behind the thin C/C++ shims in `adapters/` and
  `solvers/chem/reaktoro_shim.cpp`,
  `solvers/chrono/src/chrono_shim.cpp` (crate-local copies may
  exist per crate; keep them in sync when editing).

| Sculta / Forma (wrong-nebula/forma) | External asset-generation tool only (`vendor-external/forma/`): generates the watertight GLB props in `tools/assets/`. Not linked into any engine binary and no code copied; generated GLB outputs are ours. GPL-3.0 applies to the tool itself if redistributed. | GNU GPL v3, `vendor-external/forma/LICENSE` |

| NeDO (zhojyu/nedo) | External tool / reference only (`vendor-external/nedo/`): neural cloth & soft-body solver for possible offline cloth baking. Not linked into engine binaries; not used by the deterministic core (a neural solver cannot meet its reproducibility/conservation rules). The Ni-zav Blender add-on port of it is GPL-3.0-or-later and likewise tool-only. | Apache-2.0 (`vendor-external/nedo/LICENSE`) |

No other code outside `engine/` was modified by the engine work.
Weak devices: the DEM/GPU path is opt-in (`settings.json`), so
rigid-only builds need none of the CUDA/Chrono::DEM binaries.

Adopted open-source assets (2026-12-18): the completion plan adopted
Kenney CC0 audio packs (5 packs from kenney.nl / opengameart.org) and
open-source libraries (`three-mesh-bvh`; `three-gpu-pathtracer` was removed on 2026-12-27 due to incompatibility with `three` 0.187). Rule: every adopted pack or library is listed in
this file (or `docs/LICENSES.md` for code dependencies) with its source
URL and licence before it is bundled. Nothing is bundled without a
recorded licence.
