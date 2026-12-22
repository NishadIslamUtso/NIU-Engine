# Third-party notices

Waken Engine vendors or links the following upstream components. Full
texts live in the vendor trees (`vendor/<name>/LICENSE*`); versions and
commits are pinned in `vendor/README.md`.

| Component | Use in this engine | Licence (see vendor tree) |
|---|---|---|
| Flecs (sander / flecs) | ECS core behind `waken-core` (Option A hub), amalgamated C shim | MIT |
| Project Chrono | Rigid-body parcels (`waken-chrono`) and GPU granular DEM (`waken-dem` via Chrono::DEM) | BSD-style redistribution licence, `vendor/chrono/LICENSE` |
| Cantera | Gas-phase equilibrium / flame temperatures (`waken-chem`) | BSD, `vendor/cantera` |
| Reaktoro | Aqueous/mineral equilibrium, sampled per-cell chemistry (`waken-chem`) | GNU LGPL v2.1, `vendor/reaktoro/LICENSE` |
| Eigen | Linear algebra inside Chrono/Reaktoro builds (`tools/eigen-3.4.0`) | MPL-2.0 |
| Boost headers | Build dependency for Cantera (`tools/boost_1_85_0`) | Boost Software License 1.0 |
| CUDA toolkit 12.8 | Extracted (not installed) under `tools/cuda-root` for Chrono::DEM nvcc builds | NVIDIA CUDA toolkit licence (see `tools/cuda-root`) |
| Kenney CC0 audio packs (kenney.nl / opengameart.org) | 5 CC0 audio packs for engine audio system (Master/Music/SFX/Ambience mixer) | CC0 1.0 Universal, `vendor-external/kenney-audio/LICENSE` |
| three-gpu-pathtracer | WebGPU path-tracing renderer in `SceneViewport3D` (`GPUPathTracer` component) | MIT, `vendor-external/three-gpu-pathtracer/LICENSE` |
| three-mesh-bvh | BVH acceleration for ray-tracing in WebGPU viewport | MIT, `vendor-external/three-mesh-bvh/LICENSE` |

Local patches on top of upstream (recorded in `PLAN.md` §14; this project
has no git/GitHub remote, so vendor trees are patched in place locally):

- Chrono DEM: Cached CUB scratch-size probe and removal of the sync
  after `getNumberOfSpheresTouchingEachSD` in `ChDemSMC.cu`
  (same-stream ordering; host-read syncs kept — measured correct).
- Cantera: two local SConscript quoting patches for paths with spaces.
- Everything else is behind the thin C/C++ shims in `adapters/` and
  `crates/waken-chem/reaktoro_shim.cpp`,
  `crates/waken-chrono/src/chrono_shim.cpp` (crate-local copies may
  exist per crate; keep them in sync when editing).

| Sculta / Forma (wrong-nebula/forma) | External asset-generation tool only (`vendor-external/forma/`): generates the watertight GLB props in `tools/assets/`. Not linked into any engine binary and no code copied; generated GLB outputs are ours. GPL-3.0 applies to the tool itself if redistributed. | GNU GPL v3, `vendor-external/forma/LICENSE` |

| NeDO (zhojyu/nedo) | External tool / reference only (`vendor-external/nedo/`): neural cloth & soft-body solver for possible offline cloth baking. Not linked into engine binaries; not used by the deterministic core (a neural solver cannot meet its reproducibility/conservation rules). The Ni-zav Blender add-on port of it is GPL-3.0-or-later and likewise tool-only. | Apache-2.0 (`vendor-external/nedo/LICENSE`) |

No other code outside `engine/` was modified by the engine work.
Weak devices: the DEM/GPU path is opt-in (`settings.json`), so
rigid-only builds need none of the CUDA/Chrono::DEM binaries.

Adopted open-source assets (2026-12-18): the completion plan adopted
Kenney CC0 audio packs (5 packs from kenney.nl / opengameart.org) and
open-source libraries (three-gpu-pathtracer + three-mesh-bvh for the
ray-tracing track). Rule: every adopted pack or library is listed in
this file (or `docs/LICENSES.md` for code dependencies) with its source
URL and licence before it is bundled. Nothing is bundled without a
recorded licence. See `COMPLETION_PLAN_2026-12-16.md` steps 5 and 8.
