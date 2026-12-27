# NIU Engine — Architecture

Single authoritative architecture document. Merges: PLAN.md architecture/decision sections, `docs/RING_CRAFT_ENGINE.md` (Ring-Craft laws), `docs/NPC_SYSTEMS.md` (agent systems), `docs/NIU_PROTOCOL.md` (wire contract). This is the engine-level spec; game content lives in `data/packs/<name>/` and engine crates contain zero Waken-specific code.

---

## 0. Executive decision

Build **NIU Engine** as a desktop app with:

- **Electron** as the single-window desktop shell and editor interface.
- **Rust** for the engine, simulation, project data, asset processing, and game runtime.
- Existing specialist solvers (**Chrono, Cantera, Reaktoro**, Flecs ECS) behind narrow, versioned Rust interfaces.
- A modular extension system and versioned project/content formats.
- **Waken as a full sample game/content pack** used to test the engine. The engine itself must not contain Waken-specific names, recipes, or assumptions.

NIU is **not a Godot fork**. The existing Godot work (`godot/`, `godot-viewer`) is retained as a reference implementation and optional viewer/import path only — it is not the product editor.

### Language boundary

"Everything Rust" cannot be literal while choosing Electron: the desktop UI is HTML/CSS/JavaScript/TypeScript. Therefore: Electron UI stays thin; engine behavior and data rules live in Rust; C/C++ only for external solver libraries and thin FFI adapters.

### Standing rules

- Simulation state is authoritative; rendering/models are presentation only.
- No hardcoded world content: materials, compositions, reactions, species, layouts, behaviours, and model assignments live in versioned data files.
- One world, one authority: editor edits, NPC actions, and solver outputs go through validated commands/events and a controlled commit path.
- Optimization rule: correctness, conservation, and determinism are not traded away for speed. Profile first, then layout/batching/caching/LOD. Every optimization needs a regression/benchmark fixture.
- AI-operable by design: structured text data, schemas, stable IDs, headless CLI, automated tests/benchmarks, structured logs. Binary project state must never be required to change simulation behaviour.
- Writable boundary remains only `C:\hermes\Workspace\Waken World\engine`; everything outside is read-only reference.

---

## 1. Application layers

Electron shell → Rust application service → Rust core → simulation modules → solver adapters → replaceable renderer → export/build service.

- `engine-bin\` — engine binary (`niu-core`). Owns the world on a simulation thread; speaks **stdio JSON-lines** (protocol v1) to the shell. No HTTP, no ports.
- `core\` — simulation core (`waken-core`): world state, tick systems, editor command language (`help` via `EDITOR_HELP`), save v3/v4 with in-place migration.
- `solvers\chrono|dem|fsi|chem\` — solver bridges (Chrono rigid/DEM, SPH fluids, Cantera/Reaktoro chemistry; note `waken-chem` FFI is gated behind `#[cfg(feature = "chem")]`).
- `shell\` — Electron shell (Electron 32): supervises niu-core over stdio (FIFO-matched calls, native save/open dialogs, 2-minute autosave to userData), exposes `window.niu` via preload.
- `frontend\` — the React editor (renderer only; all simulation in Rust). Design tokens: `docs\DESIGN.md`.
- `plugins\` — plugins (`<name>\plugin.json`): data-macro, WASM (sandboxed), and native (full-trust) command packs.
- `godot-viewer\` — legacy Godot viewer/editor path (reference; the Electron shell is the product editor).
- `certs\` — public code-signing certificate; private key stays in the owner store.
- `data\` — scenarios, materials, species, recipes, patterns, asset registry.
- `tools\` — workshop/bridge runners, build/test wrappers, diagnostics.

---

## 2. Wire contract (`docs/NIU_PROTOCOL.md`)

The shell supervises `niu-core.exe` as a child process and talks to it over **stdio JSON-lines**: UTF-8, one JSON object per line, exactly one response per request, responses in strict request order (FIFO). No HTTP server, no port. Core logs go to stderr only; stdout carries protocol frames exclusively.

**Versions:** protocol = 1; scene_version = 4; save_version = 3.

**Requests:** `hello`, `ping`, `status`, `metrics`, `tick`, `play`, `pause`, `step`, `reset`, `command`, `scene`, `entities`, `events`, `save_scene`, `load_scene`.

**Editor commands:** space-separated text language; every edit is one undoable transaction in the core (`undo`/`redo`); simulation ticks are never transactions.

**Plugins:** data macros (template expansion), WASM (sandboxed via wasmi, fuel-capped), native (full-trust C ABI). Load order sorted by directory name; later packs win on command-name collisions.

Full contract: `docs/NIU_PROTOCOL.md` — if it's not there, it's not the API.

---

## 3. Core architecture (one world, one authority)

- Persistent IDs for entities, assets, materials, components, and events.
- SI units internally; units displayed in the Inspector.
- Fixed simulation time step, seeded random streams, ordered commands, versioned saves, reproducible replay within a declared platform/build scope.
- One Rust world model owns authoritative state. Renderer/editor show it; they do not silently change it.
- Solver calls are batched (no one FFI call per particle).
- Save state, logs, and schemas remain inspectable and migratable. Binary caches may speed loading but must not be the only place behavior is stored.
- Determinism scope declared per solver (parallel/GPU solvers may not be bit-identical across machines).
- Bit-exact replay contract: identical input tape with sim paused replays bit-identically across processes and save/load. Live auto-tick sessions are wall-clock driven.

---

## 4. Ring-Craft Engine (magic/physics coupling laws)

**Magic is not a separate substance.** It is controlled coupling between ordinary state reservoirs — energy, heat, motion, charge, chemicals, tissue, biomass, bonds, light, signals, agent mind-state — through materials, bodies, devices, and drawn marks.

### Authority layers

- **Creator** (outside the world): exempt from in-world laws. Creator actions are editor transactions that land as lawful, saved world state.
- **In-world actors:** people, creatures, god-NPCs, items, places, inscriptions — all follow the same laws.
- **Incarnation:** when entering a vessel, the vessel's body/senses/knowledge/skills/stock/injuries/abilities are the limits. Creator tools disabled while incarnate.

### The five simple laws

1. **Conservation.** Energy, mass, momentum, charge, chemical stock accounted. Nothing appears from nothing; losses become heat/residue/waste/damage/toxins/fatigue/leftovers.
2. **Locality.** A thing affects only what it is connected to: contact, field, conductor, fluid/air path, signal path, inscription network, body, trigger chain. No path means no effect.
3. **Flow follows differences.** `flow = coupling × potential_difference`. Coupling replaces old "resonance points" as measurable material behaviour.
4. **Patterns are physical objects/settings.** A mark or device connects, blocks, stores, converts, opens, closes flows. Quality is physical state: completeness, contact, substrate integrity, overload, decay, dirt, cracking, burning, corrosion, erasure.
5. **Agents receive signals only.** Magic changes senses, body state, pain, sleep, fatigue, hunger, attention, drive pressure, incoming signals. The agent's own mind decides the action.

### State quantities

- **Source/reservoir:** `amount`, `capacity`, `regen`, stored attribute type/value. Regen drawn from named sink: ambient place energy, food/body energy, sunlight/geothermal/environment, reservoir transfer, creature body production.
- **Material coupling profile:** per-channel coupling coefficients (kinetic, thermal, electric, vital, growth, binding, light, mind, local rate) plus density, heat capacity, composition, conductivity, dielectric strength, burn rate, toxicity, flammability, hardness, toughness, decay rate.
- **Pattern/design record:** channel, intended sign, mode, area/size, min quality, cost factor, duration, trigger, allowed materials, power cap, maintenance/decay rules.
- **Inscription/mark:** saved physical entity with pattern id, channel, sign, mode, state, integrity, substrate entity, medium material, trigger, created tick, cooldown, area, execution quality.
- **Electricity:** charge per cell/body/object, potential from charge/capacitance, current through conducting paths, Joule heating `P = I²R`, dielectric breakdown, shock/injury/ignition.

### Resolution procedure (one act)

```
validate source, medium, pattern, target, caps, stock, conditions
D      = min(source.amount, medium.capacity[channel], pattern.power_cap)
r      = signed coupling of the medium for the channel
q      = clamp(pattern_fidelity × actor_skill × execution_quality, 0, 1)
raw    = D × |r| × q
power  = min(raw, source.amount / cost_factor)
spent  = power × cost_factor
effect = spent × base_efficiency × q
residue = spent − effect   (deposited at target cell/substrate)
```

Validation failure → nothing spent. Application goes through resolver: validate all proposed effects first, then apply in order and emit one causal event.

**Ledger invariant:** `sum(source amounts) + sum(residue) + effect_total + waste_total = injected_total`.

### Channel bridges

| Channel | What it does | Physical cap |
|---|---|---|
| Kinetic | effect-energy → joules; impulse `Δp ≤ sqrt(2·m·J)` | work-energy, sustained lift `Δp ≥ m·g·Δt` |
| Thermal | `ΔT = J / (mass × heat_capacity)` after latent heat | cooling moves heat to sink, never deletes |
| Electric | `work ≥ ΔQ × ΔV`; `E ≈ ΔV / distance`; breakdown → spark | dielectric strength, `I²R` heating |
| Vital | repairs only missing living tissue | energy, water, oxygen, nutrients, healing stages |
| Growth | biomass gain capped by water/C/N, light, temp, space, species | decay → detritus/ash/gas |
| Binding | joint/alignment/seal strength between bodies/parts | material strength, contact, load, integrity |
| Light | emits/blocks light/sight signals | does not remove sound, heat, smell, tracks, touch |
| Mind | changes defined agent variables only | no direct action choice, no invented facts |
| Rate | local process-rate multiplier; amount and cost scale together | global tick unchanged |
| Terrain shaping | Kinetic+Binding moving soil/parcel mass | volume conserved; slopes judged by terrain physics |

### Knowledge, invention, folklore, decay

- Pattern fidelity per holder changes by observation, teaching, copying, practice, success, failure. Copying without understanding caps quality until practised. Unused knowledge decays.
- New designs are data: medium + geometry + channel + mode + trigger + environment + caps. Engine computes result; packs do not whitelist effect names.
- Folklore content is data per era/region/community: superstition, rumour, ritual, taboo, ghost/ancestor/spirit story, seasonal custom, with source/confidence/spread path. Beliefs stored separately from world truth.
- Marks/inscriptions decay with exposure: heat, water, chemicals, sunlight, abrasion, biological growth, corrosion, cracking, age reduce integrity.
- Residue, ash, rust, scorch, pollution, charge, damage persist as state until a defined process transforms/removes them.

---

## 5. NPC Systems (agent model)

**There is no hero, only NPC.** Every character in the simulation is an NPC governed by the same systems — no player-controlled protagonist with special rules. All agents (villagers, creatures, predators) use identical data structures and decision logic, differentiated only by species data, detail level, and behavior mode.

### Agent core (`core/src/lib.rs`)

Physical + biological state: `hunger`, `health`, `food`, `goods`, `home_cell`, `goal`, `knows`, `flux`/`flux_max`, `injury`, `job`, `coins`, `age`, `mother`/`father`, `burn`/`cut`/`bruise`/`fracture`/`ill`, `blood`/`clot`, `muscle`/`vessel`/`nerve`, `attention`, `thirst`, `sleep_pressure`, `social_need`, `fear`, `curiosity`.

### Person extension

`personality` (Big Five + Dark Triad + HEXACO + Moral Foundations), `needs`/`drives`/`emotions`, `relationships`, `mental_models`, `goals`, `percepts`, `inventory`, `activity`, `chronotype`, `reputation`, `willpower`, `skills` (0–100), `charm`, `implicit_values`, `explicit_rules`, plus save/load with hash verification.

### Emotions

Fear, Anger, Sadness, Joy, Disgust, Surprise, Trust, Anticipation — each with trigger and behavior effect. Emotion → Urge coupling (e.g., Fear boosts sleep_pressure and suppresses curiosity).

### Actions

Eat, Drink, Rest, Work, Seek Food, Seek Shelter, Socialize, Explore, Trade, Build, Craft, Teach, Heal — utility-based urge planner selects each tick. Every action writes a causal event; failed actions logged as refusals.

### Morals & Values

`implicit_values` (cultural values weighting social decisions), `explicit_rules` (hard constraints), `personality`, `reputation` (-1..1), `charm`, `willpower`.

### Systems Interaction Matrix

Urges → Actions; Emotions → Urge weights; Memories → Trust/cell scoring/fear; Medical → Health/action capacity/mood; Personality → Urge weights; Morals → Social actions/rule adherence; Relationships → Trust/ally selection/sharing; Skills → Action effectiveness; Age/Life Stage → Caps/behavior modes; Reputation → How others treat agent.

### Circadian rhythm / Thermoregulation / Memory → Decisions / Medical / Dialogue / Skill Tree / Rank

Full detail in `docs/NPC_SYSTEMS.md`.

### Visual Scripting Nodes

Nine NPC nodes: urge.getThirst/SleepPressure/SocialNeed/Fear/Curiosity; condition.hasCondition/applyTreatment; dialogue.startDialogue/getCurrentNode.

### Performance

Agent cost model: ~1.408 ms base + 0.0132 ms/agent (linear). Tier projection for 4096 agents Standard: ~55 ms host / ~221 ms weak estimate — exceeds 16 ms budget.

---

## 6. Solver domains

| Domain | Approach | Required proof |
|---|---|---|
| Rigid bodies, contacts, constraints | Chrono | Mass/inertia/contact/stability/joint/collision-query tests |
| Granular/debris | Chrono DEM where cost justified | Pile/settle/support-removal/conservation + measured step cost |
| Fluids/FSI | Chrono FSI where appropriate | Flow/pressure/drag/erosion/buoyancy/conservation tests |
| Heat/phase/energy | Rust orchestration + validated thermo data | Energy accounting, latent heat, phase-transition fixtures |
| Gas/combustion | Cantera | Mechanism/database + valid range stated |
| Aqueous/mineral | Reaktoro | Database, assumptions, units, cadence, valid range |
| Materials | Composition + empirical data-defined properties | Source/units/confidence per value |
| Biology | DEB/Madingley-inspired Rust systems + species data | Validated ranges per species/process |

---

## 7. Asset pipeline

First import target: glTF/GLB. Then image/audio + OBJ/MTL; FBX via tested importer/conversion path. Godot `.tscn`/`.tres` are **not** native NIU formats; converters may be built individually.

Stable identity / TRIG-CLAY: each content type has stable `asset_id`; each placement has its own entity ID. Asset records carry source + license/provenance, dimensions, units, pivot, axes, semantic parts, material slots, skeleton/animation mapping, LODs, collision proxies, physical/chemical/biological/aging components, placeholder status and replacement history.

Owner supplies → engine may generate: textures, rough model/parts, simple description, known basic properties. Missing physical data gets visible estimates, never presented as precise.

Poly budgets: Characters 1,500–15,000; Props 100–3,000; Buildings 1,000–25,000; Landmarks 5,000–50,000+; Creatures 300–25,000. NPC characters target 3,000–6,000 triangles at delivered LOD.

---

## 8. Platforms and device tiers

**Canonical statement:** budgets measured on owner host (16-core) with 1-core pinned proxies. Weak-device column equals host measurement (`WEAK_FACTOR = 1.0`), not a measurement on separate weak hardware — this PC IS the weak device.

Editor first: Windows/Linux/macOS desktop. Game export next: desktop targets, then mobile/web after dedicated work. Device profiles reduce render scale/shadows/particles/vegetation/populations and (measured) simulation detail. Visual reductions must not alter world state.

Record editor frame time, sim tick time, solver time, memory, import time, GPU memory separately. Headless sim mode stays GPU-independent.

---

## 9. Acceptance rules

A feature is not complete because a panel exists or a model animates. It must:

- Have versioned data + documented I/O contract (JSON schemas).
- Be editable in-app and via text/CLI where appropriate.
- Preserve stable IDs and save/load (migration tested).
- Use one authoritative world (Rust core).
- Have automated tests + reproducible demo on the real app.
- Report units, sources, approximations, uncertainty.
- Pass stated performance/conservation budgets.
- Degrade visibly with named fallbacks with missing assets/plugins.
- Stay within repo boundary and licenses.
- Carry a **planned/implemented/verified** label with evidence for "verified".

---

## 10. File map

| Path | Role |
|---|---|
| `README.md` | Entry point: what this is, quick start, links to everything |
| `PLAN.md` | Single source of truth: product direction, phases, decisions (dated §11) |
| `COMPLETION_PLAN_*.md` | Work log: proofs per step (append-only, dated) |
| `docs/NIU_PROTOCOL.md` | Wire contract (stdio JSON-lines v1) — the only external API |
| `docs/ARCHITECTURE.md` | This file |
| `docs/DEB_AUDIT.md` | Parameter audit with sources/verdicts |
| `docs/SECURITY.md` | Trust boundaries, plugin model, signing |
| `docs/PERF_BASELINE_*.md` | Dated measurement snapshots (append-only) |
| `docs/PHASE0_MEASUREMENTS.md` | Phase 0 gate data |
| `docs/EDITOR_AUDIT.md` | Editor feature coverage matrix |
| `docs/WAKEN_3D_ASSET_INVENTORY.md` | Design spec (what could be built) |
| `docs/WAKEN_3D_ASSET_REGISTER.csv` | Machine-readable asset list |
| `docs/waken_ui_spec.md` | Editor UI spec |
| `docs/LICENSES.md` | Auto-generated from cargo metadata |
| `data/packs/<name>/` | Shipped scenario packs (waken_village, era_*, cc0_samples) |
|| `core/` | Simulation core (no game content) ||
|| `engine-bin/` | Engine binary + stdio protocol ||
|| `solvers/` | Solver bridges (chrono, dem, fsi, chem) ||
|| `shell/` | Electron shell ||
|| `frontend/` | React editor (renderer only) ||
|| `plugins/` | Plugin packs with plugin.json ||
|| `tools/` | Build/test/diagnostic scripts (not shipped) ||
|| `certs/` | Public code-signing cert only ||

