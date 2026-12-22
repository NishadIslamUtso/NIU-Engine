# NPC Systems Reference

Complete reference for all NPC-related systems in the NIU Engine / Waken Core.

## Overview

The NPC system provides human-like agents with needs, drives, personality, circadian rhythms, social behavior, medical conditions, dialogue, and skill progression. Systems are layered: base Agent struct → NPC extensions (Person, Personality, Rank, Skills) → Visual Scripting nodes → Editor commands.

## Core Data Structures

### Agent (waken-core/src/lib.rs)

Base simulation agent with physical and biological state:

| Field | Type | Description |
|-------|------|-------------|
| `hunger` | f64 | 0 = full, 100 = starving |
| `health` | f64 | 0 = dead, 100 = healthy |
| `food` | f64 | Carried food units |
| `goods` | f64 | Carried material units |
| `home_cell` | u64 | Raw entity id of home terrain cell |
| `goal` | u8 | Current goal (GOAL_IDLE, SEEK_FOOD, WORK, REST, DIG, BUILD, TRADE) |
| `knows` | u64 | Knowledge bitmask (KNOW_*) |
| `flux` / `flux_max` | f64 | Effect Flux pool for magic |
| `injury` | f64 | Summary injury 0..1 |
| `job` | u8 | Village job (JOB_NONE=0, FARMER=1, LUMBERJACK=2, BUILDER=3, HERBALIST=4, TRADER=5, FISHER=6, COOK=7, HERDER=8) |
| `coins` | f64 | Coins earned from market trades |
| `age` | f64 | Age in ticks |
| `mother` / `father` | u64 | Parent entity ids |
| `burn` / `cut` / `bruise` / `fracture` / `ill` | f64 | Detailed injury severities 0..1 |
| `blood` / `clot` | f64 | Blood volume, clot formation |
| `muscle` / `vessel` / `nerve` | f64 | Tissue damage severities |
| `attention` | f64 | Attention multiplier |
| `thirst` | f64 | Thirst 0..100 |

### Person (NPC Extension)

Rich person component for full cognitive NPCs:

| Field | Type | Description |
|-------|------|-------------|
| `id` | u64 | Entity id |
| `age` | f64 | Age |
| `life_stage` | String | "child", "adult", "elder" |
| `sex` | String | "male", "female" |
| `alive` | bool | Living status |
| `position` | [f32; 3] | World position |
| `body` | Body | Anatomy state |
| `personality` | Personality | Big Five + Dark Triad + HEXACO + Moral Foundations |
| `needs` | BTreeMap<String, f32> | Urge levels (thirst, sleep_pressure, social_need, fear, curiosity) |
| `drives` | BTreeMap<String, f32> | Drive baselines |
| `emotions` | Vec<Emotion> | Active emotions |
| `memories` | Vec<Memory> | Personal memories |
| `relationships` | BTreeMap<u64, PersonRelations> | Per-entity relationships |
| `mental_models` | BTreeMap<u64, MentalModel> | Beliefs about other entities |
| `goals` | Vec<Goal> | Active goals |
| `percepts` | Vec<Percept> | Current perceptions |
| `inventory` | BTreeMap<String, f32> | Carried items |
| `activity` | Option<Activity> | Current activity |
| `chronotype` | f32 | Sleep/wake preference |
| `last_act` | String | Last action performed |
| `cause_of_death` | String | Cause if dead |
| `wealth` | f32 | Personal wealth |
| `reputation` | f32 | Social reputation (-1..1) |
| `willpower` | f32 | Willpower reserve |
| `job` | String | Job title |
| `children` / `spouse` | Vec<u64> / Option<u64> | Family |
| `orientation` | String | Sexual orientation |
| `implicit_values` | BTreeMap<String, f32> | Cultural values |
| `discovered_affordances` | BTreeMap<String, Vec<(String, f32)>> | Discovered interactions |
| `explicit_rules` | Vec<String> | Explicitly known rules |
| `state` | BTreeMap<String, f32> | Arbitrary state |
| `skills` | BTreeMap<String, f32> | Skill mastery levels (0..100) |
| `charm` | f32 | Social charm |

### LifeStage

| Field | Type | Description |
|-------|------|-------------|
| `name` | String | Stage name ("child", "adult", "elder") |
| `from_day` | f64 | Day when stage begins |

### Personality

Defined in NPC engine. Big Five traits (openness, conscientiousness, extraversion, agreeableness, neuroticism) plus Dark Triad and HEXACO + Moral Foundations. Modifies urge weights and decision-making.

### Rank (Social Hierarchy)

| Field | Type | Description |
|-------|------|-------------|
| `rank` | u8 | Social rank (0 = commoner, higher = more authority) |
| `superior` | u64 | Direct superior entity id (0 = none/top) |

## Systems

### Urge System (§2.1-2.8)

Five core urges accumulate over time and drive agent behavior:

| Urge | Build Rate | Lethal Threshold | Effects |
|------|-----------|-----------------|---------|
| Thirst | 0.8/tick | 100 | Lethal at 100; reduced by wells/water cells |
| Sleep Pressure | builds day (ticks 6-17) | n/a | Auto-sleep at night >70; wake at dawn <30 |
| Social Need | 1.5/tick (isolated) | >80 damages health | Reduced by trusted allies nearby |
| Fear | builds near predators | >70 forces flee | Threat scales with proximity/biomass |
| Curiosity | 0.5/tick (idle) | n/a | Triggers random exploration >60 |

Circadian rhythm: Sleep pressure builds during day (ticks 6-17), recovers at night (ticks 18-5).

Thermoregulation: Comfort range 15-25°C (10-30°C with shelter). Health drains outside range. Cold increases sleep_pressure; heat increases thirst.

### Memory → Decisions (§8.5)

Memory-weighted decision methods on `World`, wired into `tick_agents`:

| Method | Returns | Effect on decisions |
|--------|---------|---------------------|
| `memory_trust_delta(aid, other)` | f32 [-0.6, 0.6] | Trust-weighted ally selection, promise keeping, food sharing — negative memories (injured, sickened, promise_broken) reduce trust; positive (drank, ate, food_shared) increase it |
| `memory_cell_score(aid, cell_id)` | f64 [-0.6, 0.6] | Food seeking — cells with positive eating memories get lower effective distance; cells with injury memories are avoided |
| `memory_fear_boost(aid, pos)` | f64 [0, 0.5] | Fear calculation — positions near remembered injury sites increase fear |

Wired into:
- **Ally selection**: `trust_toward(aid, oid) + memory_trust_delta(aid, oid)`
- **Food seeking**: cells with positive eating memories get lower effective distance
- **Fear**: `memory_fear_boost(aid, pos)` added to fear accumulation
- **Curiosity**: cells with memory score < -0.3 are skipped during exploration
- **Promise keeping**: trust weighted by memory delta before keeping promise
- **Food sharing**: trust weighted by memory delta before sharing

### Medical System (§3.1-3.6)

**Disorders** (12 defined in `data/disorders.json`): Each has transmission mode (airborne/contact/water/insect), incubation period, severity, conditions, treatments, and complications.

**Conditions** (27 treatment items): Applied to agents via Condition component with id, severity, duration, stat_modifiers.

**Treatment**: Consume parcel → timed modifiers + side effects. `apply_treatment()` reduces severity/duration.

**Progression**: `tick_conditions()` decays duration/severity; `check_complications()` handles worsening; airborne/contact spread between agents.

Editor commands:
- `list_disorders` — List all disorders
- `list_conditions` — List all condition types
- `list_treatments` — List all treatment items
- `apply_treatment id=<agent> item=<item_id>` — Apply treatment
- `contract_disorder id=<agent> disorder=<id> [severity=x]` — Force contract disorder
- `tick_conditions [id=<agent>]` — Manually tick conditions

### Dialogue System (§3.2)

Data-driven conversation trees in `data/dialogue.json`. Each dialogue has named nodes with conditions and player responses.

**Dialogue trees**:
- `greet_villager` — Greeting, passing through, wolf warning, village life, stories
- `market_haggle` — Price negotiation (2 copper → 1.5 copper)

Editor commands:
- `list_dialogues` — List all dialogues
- `dialogue_start id=<agent> dialogue=<id>` — Start dialogue
- `dialogue_respond id=<agent> response=<id>` — Choose response
- `dialogue_current id=<agent>` — Get current node

### Visual Scripting Nodes (§5.3)

Nine new nodes added to `visualScriptingStdlib.ts`:

**Urge nodes (data)**:
- `urge.getThirst` — entity → value (float)
- `urge.getSleepPressure` — entity → value (float)
- `urge.getSocialNeed` — entity → value (float)
- `urge.getFear` — entity → value (float)
- `urge.getCuriosity` — entity → value (float)

**Condition nodes**:
- `condition.hasCondition` — entity + condition_id → has (bool)
- `condition.applyTreatment` — exec + entity + treatment_id → exec + success (bool)

**Dialogue nodes**:
- `dialogue.startDialogue` — exec + entity + dialogue_id → exec + node_data (string)
- `dialogue.getCurrentNode` — entity → node_data (string)

### Save/Load (§4.9-4.10)

**Format**: JSON with `save_version` and `format_version` (both = 4).

**Hash verification**: `save_hash` computed via `DefaultHasher` on canonical JSON (excluding hash field). `from_json()` verifies hash on load and rejects mismatches.

**Migration**: v1→v4 handled by `migrate_save()` — pads agent/cell/parcel/organism arrays, sets version fields.

## Editor Commands

### Medical (Phase 3)
| Command | Description |
|---------|-------------|
| `list_disorders` | List all disorders |
| `list_conditions` | List all condition types |
| `list_treatments` | List all treatment items |
| `apply_treatment id=<agent> item=<item>` | Apply treatment to agent |
| `contract_disorder id=<agent> disorder=<id> [severity=x]` | Force contract disorder |
| `tick_conditions [id=<agent>]` | Manually tick conditions |

### Dialogue (Phase 4.2)
| Command | Description |
|---------|-------------|
| `list_dialogues` | List all dialogue trees |
| `dialogue_start id=<agent> dialogue=<id>` | Start dialogue with agent |
| `dialogue_respond id=<agent> response=<id>` | Choose dialogue response |
| `dialogue_current id=<agent>` | Get current dialogue node |

### Skill Tree (Phase 4.6)
| Command | Description |
|---------|-------------|
| `list_skills` | List all skill tree nodes |
| `skill_tree` | Show full skill tree with prerequisites |

### Rank / Leadership (Phase 4.5)
| Command | Description |
|---------|-------------|
| `list_ranks` | Show all entities with Rank component |
| `rank id=<agent> [rank=<n>] [superior=<id>]` | Set agent rank/superior |

### Debugger (Phase 5.2)
| Command | Description |
|---------|-------------|
| `break_on kind=<kind>` | Set breakpoint on event kind |
| `break_clear [kind=<kind>]` | Clear breakpoint(s) |
| `list_breaks` | List active breakpoints |
| `list_events [kind=<k>] [limit=<n>]` | List recent causal events |

## Performance

See `docs/PERF_BASELINE_2026-12-19.md` for detailed measurements.

**Agent cost model**: 1.408 ms base + 0.0132 ms/agent (linear, full run).

**Tier projections** (4096 agents Standard): ~55 ms host / ~221 ms weak estimate — exceeds 16 ms budget. Recommendation: split tick_all into phases, reduce agent cap to ~1000 for Standard tier, or accept 30-60 ms/tick.

## File References

| File | Description |
|------|-------------|
| `crates/waken-core/src/lib.rs` | Core engine: Agent, Person, Rank, Disorder, Condition, dialogue methods, save/load, editor commands |
| `crates/waken-core/src/npc_integration.rs` | NPC decision framework, Person/Species migration helpers |
| `crates/niu-core/src/main.rs` | NIU server, multiplayer host, stdio IPC |
| `crates/niu-core/src/udp_transport.rs` | UDP multiplayer transport, prediction, interest management |
| `data/disorders.json` | 12 disorders, 27 treatments |
| `data/dialogue.json` | Dialogue trees (greet_villager, market_haggle) |
| `data/skill_tree.json` | 10 skill nodes with prerequisites |
| `data/species.json` | 18 species with decline curves |
| `FRONTEND/.../utils/visualScriptingStdlib.ts` | Visual script node definitions (incl. 9 new NPC nodes) |
| `FRONTEND/.../components/workspaces/MedicalWorkspace.tsx` | Medical inspector UI |
| `FRONTEND/.../components/workspaces/DebuggerWorkspace.tsx` | Debugger with breakpoint/events UI |
