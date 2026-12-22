# waken-core — deterministic coupled simulation core

ECS-backed world (Flecs) coupling terrain/water, rigid parcels
(Chrono), GPU granular DEM, cell chemistry, biology and village
agents under one deterministic, bit-exact save/load contract.

- **Determinism:** fixed order, seeded RNG, f64-bits save format
  (`World::to_json`/`from_json`, `SAVE_VERSION` + `migrate_save` for
  older saves). Same seed + same commands = identical hashes.
- **Data-driven:** materials (element compositions → computed
  density/heat/flux/resonance), species (incl. optional DEB-audit
  derivations), recipes, scenarios are JSON (see
  `data/packs/waken_village/`). The core runs any scenario with that
  shape; village content lives in the pack, not the crate.
- **Coupling:** two-way water↔parcel (buoyancy, displacement,
  hydrostatic pressure gradient, flood drag), frost heave, fire,
  pollution, cell chemistry lite + exact sampled drives
  (Cantera/Reaktoro via `waken-chem`), DEB-lite biology with
  fungi↔plant mutualism and competition, agents with jobs/memory/
  promises/skills/open invention, magic aspects bridged to physical
  state with refuse-before-spend Flux accounting.
- **Editor API:** `apply_editor_command` — one text line = one validated
  command (terrain, placement, agents, casts, tick, save/load). Undo/redo
  transactions currently cover terrain and parcel place/move/delete/dig;
  full undo coverage is tracked in the engine-root
  `COMPLETION_PLAN_2026-12-16.md` step 2.
- **Licences:** see `NOTICES.md` at the engine root (Flecs, Chrono,
  Cantera, Reaktoro, three.js, Sculta external tool).

Build (Windows/MSVC): `tools/run_cargo.bat test --target
x86_64-pc-windows-msvc --manifest-path crates/waken-core/Cargo.toml`
or `tools/build_editor.bat` for the `editor` example.
