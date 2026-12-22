# Ring-Craft Engine — laws, formulas, and completion state

This is the engine-level specification. It contains no good/bad judgements and no
forbidden-effect list. Magic is not a separate substance with its own private
physics: it is controlled coupling between ordinary state reservoirs — energy,
heat, motion, charge, chemicals, tissue, biomass, bonds, light, signals, and
agent mind-state — through materials, bodies, devices, and drawn marks.

Ring-Craft is one way of making those connections: a **pattern** (drawing,
arrangement, body method, device layout, or ritual procedure) physically
changes how reservoirs connect, store, block, convert, or release.

## Authority layers

- **Creator (outside the world):** exempt from in-world laws. Creator actions
  are editor transactions that land as lawful, saved world state and are logged
  as creator edits.
- **In-world actors:** people, creatures, god-NPCs, items, places, and
  inscriptions all follow the same laws.
- **Incarnation:** when the player enters a vessel, the vessel's body, senses,
  knowledge, skills, stock, injuries, and written abilities are the player's
  limits. Creator tools are disabled as in-world actions while incarnate.

## The five simple laws

Everything else in this document is an application of these.

1. **Conservation.** Energy, mass, momentum, electric charge, and chemical
   stock are accounted. Nothing appears from nothing; losses become heat,
   residue, waste, damage, toxins, fatigue, or stored leftovers.
2. **Locality.** A thing affects only what it is connected to: contact, field,
   conductor, fluid/air path, signal path, inscription network, body, or
   trigger chain. No path means no effect.
3. **Flow follows differences.** Heat, charge, fluid, chemicals, signals, and
   mechanical strain move because of a potential difference, at a rate set by
   material, geometry, and state: `flow = coupling × potential_difference`.
   Coupling replaces old “resonance points” as measurable material behaviour.
4. **Patterns are physical objects/settings.** A mark or device connects,
   blocks, stores, converts, opens, or closes flows. Its quality is physical
   state: completeness, contact, substrate integrity, overload, decay, dirt,
   cracking, burning, corrosion, or erasure.
5. **Agents receive signals only.** Magic can change senses, body state,
   pain, sleep, fatigue, hunger, attention, drive pressure, and incoming
   signals. The agent's own mind/state then decides the action. Memory and
   skill change only through perception, practice, teaching, and trials.

## State quantities

- **Source/reservoir:** `amount`, `capacity`, `regen`, `wounds`, optional
  stored attribute type/value. Regen is drawn from a named sink: ambient
  place energy, food/body energy, sunlight/geothermal/environment, a
  reservoir transfer, or a creature body production process. Regen is counted
  in the ledger.
- **Material coupling profile:** per-channel coupling coefficients for
  kinetic, thermal, electric, vital, growth, binding, light, mind, and local
  rate effects; plus density, heat capacity, composition, thermal
  conductivity, electrical conductivity, dielectric strength, burn rate,
  toxicity, flammability, hardness, toughness, and decay rate.
- **Pattern/design record:** channel, intended sign, mode, area/size,
  minimum quality, cost factor, duration, trigger and trigger value, allowed
  materials/substrates, power cap, maintenance and decay rules.
- **Inscription/mark:** a saved physical entity with pattern id, channel,
  sign, mode, state (Prepared/Armed/Executing/Spent/Broken), integrity,
  substrate entity, medium material, trigger, created tick, cooldown, area,
  and execution quality.
- **Electricity:** charge per cell/body/object, potential from charge and
  capacitance, current through conducting paths, Joule heating
  `P = I²R`, dielectric breakdown when field exceeds material/air strength,
  shock/injury/ignition from current paths.

## Resolution procedure used by the code

This is the numerical procedure for one act. It is an implementation of the
five laws, not a spell list.

```text
validate source, medium, pattern, target, caps, stock, conditions
D      = min(source.amount, medium.capacity[channel], pattern.power_cap)
r      = signed coupling of the medium for the channel
q      = clamp(pattern_fidelity × actor_skill × execution_quality, 0, 1)
raw    = D × |r| × q
power  = min(raw, source.amount / cost_factor)        (cost_factor > 0)
spent  = power × cost_factor
effect = spent × base_efficiency × q
residue = spent − effect                              (deposited at target cell/substrate)
```

- If validation fails, nothing is spent.
- Attempting an act still costs preparation time/materials where the design
  says so; planning/preview alone is free.
- If `q < min_quality`, the useful effect is reduced, the remainder becomes
  residue/waste/damage at the design's backlash locus, and the direction of
  the delivered effect may reverse where the coupling sign makes it reverse.
  Backlash is therefore emergent loss/overload behaviour, not a separate
  moral or punitive law.
- `magnitude = effect × channel_scale × bridge_coefficient`, then capped by
  design cap, target remaining capacity, and physical caps from the actual
  state (mass, heat capacity, tissue missing, water/nutrients, strength,
  insulation breakdown, distance/path, fatigue).
- Application goes through the resolver: validate all proposed effects first,
  then apply in order and emit one causal event.

Ledger invariant, checked by tests:

```text
sum(source amounts) + sum(residue) + effect_total + waste_total
    = injected_total        (initial reservoirs + counted regen draws)
```

Residue diffuses to neighbouring cells without changing its total; dissipated
residue moves to `waste_total`.

Starting calibration constants `[CAL]`, tuned by fixtures, not treated as
eternal constants: base efficiency 0.8, store efficiency 0.9, transfer
efficiency 0.7, residue diffusion 0.05/tick, wound per transferred capacity
0.1, joule_per_flux 1e6.

## Modes as applications

- **Draw:** inscribe a mark. Prepared while incomplete; Armed when complete
  and waiting for its trigger; Executing when the trigger condition is met;
  Spent/Broken/Expired when used up, damaged, or decayed. Inscribing consumes
  medium area. Composite marks are multiple physical inscriptions whose
  couplings interact; each part pays its own cost.
- **Burn:** consume medium/body reserve at `power × burn_rate`; byproducts
  enter chemistry (ash, gas, toxin, heat).
- **Store/Tap:** move energy into a reservoir at store efficiency with the
  loss deposited as residue; tap back without further loss. Attribute storage
  (health, warmth, weight, speed, senses, wakefulness, drive tendency) exists
  only where a profile defines the attribute type, rates, decay, and return
  variable.
- **Transfer:** move energy or capacity between sources with loss; permanent
  capacity loss wounds the giver. Transfer moves quantities, never memories,
  identity, or skills.

## Channel bridges

Channels are names for which state variable is coupled; they are not separate
physics.

- **Kinetic:** effect-energy becomes joules. Impulse obeys work-energy:
  `0.5·m·(v_after² − v_before²) ≤ J`; from rest `Δp ≤ sqrt(2·m·J)`.
  Sustained lift must pay `Δp ≥ m·g·Δt` every tick.
- **Thermal:** `ΔT = J / (mass × heat_capacity)` after latent-heat costs.
  Cooling moves heat to a sink; it never deletes heat.
- **Electric:** separating charge requires `work ≥ ΔQ × ΔV`. Field is
  `E ≈ ΔV / distance`; breakdown above the medium dielectric strength makes a
  spark/lightning/conduction path. Current heats by `I²R`, injures tissue,
  ignites fuel, and drives electrode chemistry.
- **Vital:** repairs only missing living tissue, capped by energy, water,
  oxygen, nutrients, and healing stages. Withering converts biomass toward
  detritus. Dead tissue has no living process to accelerate.
- **Growth:** biomass gain capped by water, carbon/nutrients, light/energy,
  temperature, space, and species limits. Decay converts capped biomass
  toward detritus/ash/gas.
- **Binding:** changes joint/alignment/seal strength between existing bodies
  or parts, capped by material strength, contact, load, and integrity.
- **Light:** emits or blocks light/sight signals. Hiding from sight does not
  remove sound, heat, smell, tracks, or touch. Sound damping is Kinetic
  acoustic energy loss.
- **Mind:** changes only defined agent variables — drives, emotion tendency,
  attention, perception, pain signal, sleep state, belief confidence, access
  to existing memories/skills. No direct action choice, no invented facts.
- **Rate (time):** local process-rate multiplier for one named process;
  processed amount and resource cost scale together; global tick unchanged.
  Rate changes in nature also emerge from temperature/catalyst/voltage/energy
  state — the multiplier is the saved, explicit form for pattern effects.
- **Terrain shaping:** Kinetic+Binding work that moves soil/parcel mass with
  volume conserved; resulting slopes are judged by terrain physics.

## Knowledge, invention, folklore, decay, marks

- Pattern fidelity is per holder and changes by observation, teaching,
  copying, practice, success, and failure. Copying without understanding
  caps quality until practised. Unused knowledge decays.
- New designs are data: medium + geometry + channel + mode + trigger +
  environment + caps. The engine computes the result; packs do not whitelist
  effect names. Impossible inputs fail by accounting/caps, not by name.
- Folklore content is data per era/region/community: superstition, folklore,
  rumour, omen, ritual, taboo, ghost/ancestor/spirit story, seasonal custom,
  and folk explanation records with source, confidence, and spread path.
  Beliefs are stored separately from world truth; they change behaviour,
  rituals, avoidance, blame, payments, and spread, while nature still follows
  the five laws.
- Marks/inscriptions decay with exposure: heat, water, chemicals, sunlight,
  abrasion, biological growth, corrosion, cracking, and age reduce integrity.
- Residue, ash, rust, scorch, pollution, charge, and damage persist as state
  until a defined process transforms or removes them.

## Completion checklist

- [x] This specification (`docs/RING_CRAFT_ENGINE.md`)
- [x] Ledger + residue + counted regen + save v3 migration
- [x] Material coupling profiles + electrical properties
- [x] Charge/potential/current/breakdown tick + editor commands
- [x] Generic act resolution through the resolver; old shortcut casts routed through it
- [x] Persistent inscriptions with triggers, integrity, decay, save/load
- [x] Burn/Store/Tap/Transfer reservoirs
- [x] Vital/Growth/Binding/Light/Mind/Rate bridges with physical caps
- [x] Parcel-water displacement/pressure coupling in the core tick
- [x] Calendar weather/seasons driving chemistry/biology; time-scale applied beyond biology
- [x] Body-segment function derived from anatomy severities
- [x] Folklore/belief records, spreading at gatherings, save/load, starter era packs
- [x] Long-chain fixtures and full crate test suites green (core 100, Chrono 13, chem 7; spark→fire→detritus chain fixture)
- [ ] Full fluid-pressure FSI in Chrono, DEM sync refactor (crash-proven load-bearing syncs remain), musculoskeletal dynamics beyond PD muscle links, exhaustive per-era folklore research packs, weak-PC measurement, windowed native executable packaging (no windowing crates in offline cache; terminal play + browser workshop are the shells)
