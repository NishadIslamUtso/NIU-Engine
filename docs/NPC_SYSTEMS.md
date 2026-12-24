# NPC Systems Reference

Complete reference for all NPC-related systems in the NIU Engine / Waken Core.

## Overview

The NPC system provides human-like agents with needs, drives, personality, circadian rhythms, social behavior, medical conditions, dialogue, and skill progression. Systems are layered: base Agent struct → NPC extensions (Person, Personality, Rank, Skills) → Visual Scripting nodes → Editor commands.

**There is no hero, only NPC.** Every character in the simulation is an NPC governed by the same systems — there is no player-controlled protagonist with special rules. All agents (villagers, creatures, predators) use identical data structures and decision logic, differentiated only by species data, detail level, and behavior mode.

---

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
| `sleep_pressure` | f64 | Sleep pressure 0..100 |
| `social_need` | f64 | Social isolation 0..100 |
| `fear` | f64 | Fear level 0..100 |
| `curiosity` | f64 | Curiosity level 0..100 |
| `willpower_budget` | f64 | 50.0 | 0..100. Willpower budget — depletes on difficult/resisted actions, recovers during rest. |
| `invented` | [u64; 16] | [0; 16] | Inventions/recipes known (hash forced odd). |
| `attention_limit` | f64 | 100.0 | 0..100. Max attention capacity per tick. |
| `genetic_hash` | u64 | 0 | Genetic hash inherited from parents. |
| `partner_id` | u64 | 0 | Reproduction partner (father). |
| `pregnant` | bool | false | Pregnancy state. |
| `pregnancy_day` | u64 | 0 | Ticks since conception. |
| `emotions` | Vec<Emotion> | [] | Appraisal-based emotions with targets. |
| `explicit_rules` | Vec<String> | [] | Regulation rules (no_hit, no_trade, curfew, etc.). |
| `regulation_violations` | u64 | 0 | Count of regulation violations. |
| `immunity` | f64 | 0.0 | Disease resistance 0..1. |
| `susceptibility` | BTreeMap<String, Susceptibility> | {} | Per-disorder infect/severity multipliers. |
| `display_rules` | Vec<DisplayRule> | {} | What info is shown about other entities. |
| `action_queue` | Vec<u8> | [] | Queued action types. |
| `action_progress` | f64 | 0.0 | Progress within current queued action. |

### Person (NPC Extension)

Rich person component for full cognitive NPCs:

| Field | Type | Description |
|-------|------|-------------|
| `id` | u64 | Entity id |
| `age` | f64 | Age |
| `life_stage` | String | "child", "adult", "elder" |
| `sex` | String | "male", "female" |
| `alive` | bool | Living status |
| `position` | x: f32 / y: f32 / z: f32 | World position (separate fields). |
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
| `hardships` | BTreeMap<String, f32> | {} | Hardship type → severity (illness, theft, wolf, crop_failure, etc.) |
| `ambitions` | BTreeMap<String, f32> | {} | Ambition type → strength (wealth, power, knowledge, family, legacy, etc.) |
| `skills` | BTreeMap<String, f32> | Skill mastery levels (0..100) |
| `charm` | f32 | Social charm |

---

## Emotions System

Emotions are active affective states that sit between urges and actions:

| Emotion | Trigger | Effect on behavior |
|---------|---------|-------------------|
| Fear | Predator proximity, remembered injury sites | >70 forces flee to shelter; reduces curiosity |
| Anger | Betrayal, broken promises, attack | Reduces trust, may trigger aggressive goals |
| Sadness | Loss, death of ally, unmet social need | Reduces energy, increases rest-seeking |
| Joy | Eating, drinking, social bonding, promise kept | Increases willpower, reduces stress |
| Disgust | Polluted ground, rotten food, sickness | Avoids affected cells/items |
| Surprise | Unexpected event, novelty | Temporarily increases curiosity |
| Trust | Positive interactions, kept promises | Enables ally selection, food sharing |
| Anticipation | Expected reward, planned action | Speeds goal-directed behavior |

**Emotion → Urge coupling:**
- Fear boosts `sleep_pressure` (need for safe shelter) and suppresses `curiosity`
- Sadness boosts `social_need` (seeking comfort from allies)
- Disgust increases avoidance of polluted cells and rotten food
- Joy increases `willpower` reserve for difficult actions
- Trust reduces `fear` when near trusted allies

---

## Actions System

Actions are what NPCs actually do each tick, selected by the utility-based urge planner:

| Action | Triggering Urge | Preconditions | Effects |
|--------|----------------|---------------|---------|
| Eat | Hunger > 50 | Food carried or food source nearby | Reduces hunger, increases health |
| Drink | Thirst > 50 | Water cell or well nearby | Reduces thirst |
| Rest | Sleep pressure > 70 | Shelter or safe cell | Recovers sleep pressure, health |
| Work | Goods surplus, job assigned | Near work site | Produces goods, earns coins |
| Seek Food | Hunger > 30, no food carried | Plants/game nearby | Moves to food source |
| Seek Shelter | Fear > 70 or night | Home cell or shelter nearby | Moves to safe cell |
| Socialize | Social need > 60 | Trusted ally nearby | Reduces social need |
| Explore | Curiosity > 60, idle | Unexplored adjacent cells | Moves to new cell |
| Trade | Goods surplus, market nearby | Market stall open | Exchanges goods for coins |
| Build | Goods surplus, home plot empty | Sturdy plants nearby | Builds shelter chunk |
| Craft | Skill known, goods available | Recipe unlocked | Produces crafted item |
| Teach | Skill known, learner nearby | Learner doesn't know skill | Transfers skill |
| Heal | Injury > 0, herbalist skill | Herbal items available | Reduces injury |

**Action → Effect coupling:**
- Every action writes a causal event to the event log
- Actions modify Agent fields directly (hunger, thirst, health, etc.)
- Actions may trigger secondary effects (e.g., eating polluted food → sickness)
- Failed actions (preconditions not met) are logged as refusals, never silently ignored

---

## Morals & Values System

Morals and values live in the Person component and modulate all decisions:

| Field | Type | Role |
|-------|------|------|
| `implicit_values` | BTreeMap<String, f32> | Cultural values (honesty, generosity, obedience, etc.) — weights social decisions |
| `explicit_rules` | Vec<String> | Explicitly known rules — hard constraints on allowed actions |
| `personality` | Personality | Big Five + Dark Triad + HEXACO + Moral Foundations — modulates urge weights |
| `reputation` | f32 | Social reputation (-1..1) — affects how others treat this agent |
| `charm` | f32 | Social charm — affects persuasion and trade outcomes |
| `willpower` | f32 | Willpower reserve — ability to resist urges and delay gratification |

**Morals → Action coupling:**
- `implicit_values` weight ally selection, food sharing, promise keeping
- `explicit_rules` can forbid actions (e.g., "do not steal", "do not harm kin")
- `personality` modulates which urges dominate (e.g., high agreeableness → more sharing)
- Low `reputation` makes allies less likely to help, traders less likely to trade

---

## Systems Interaction Matrix

| System | Affects | Affected By |
|--------|---------|-------------|
| Urges (thirst, sleep, social, fear, curiosity) | Actions | Thermoregulation, environment, memories |
| Emotions | Urge weights, action selection | Events, relationships, health |
| Memories | Trust, cell scoring, fear | Events, dialogue, observations |
| Medical (disorders/conditions) | Health, action capacity, mood | Environment, pathogens, treatments |
| Personality | Urge weights, decision priorities | Fixed at creation, slow drift |
| Morals/Values | Social actions, rule adherence | Culture, upbringing, experience |
| Relationships | Trust, ally selection, sharing | Interactions, gossip, events |
| Skills | Action effectiveness, crafting | Teaching, invention, practice, forgetting |
| Age/Life Stage | Caps, behavior modes, capabilities | Time, health, nutrition |
| Reputation | How others treat this agent | Actions, gossip, promise keeping |

**Cross-system examples:**
- Hunger high + food nearby + low fear → Eat action
- Fear high + predator nearby + shelter available → Flee to shelter
- Social need high + trusted ally nearby + time available → Socialize
- Curiosity high + unexplored cell + low fear → Explore
- Injury high + herbalist nearby + items available → Heal

---

## Circadian Rhythm

Sleep pressure builds during day (ticks 6-17), recovers at night (ticks 18-5). Agents auto-sleep at night when pressure > 70, wake at dawn when pressure < 30. Events logged for sleep/wake transitions.

## Thermoregulation

Comfort range 15-25°C (10-30°C with shelter). Health drains outside range. Cold increases sleep_pressure; heat increases thirst. Shelter = parcel with fuel > 0 at home cell.

## Memory → Decisions

Memory-weighted decision methods on `World`, wired into `tick_agents`:

| Method | Returns | Effect on decisions |
|--------|---------|---------------------|
| `memory_trust_delta(aid, other)` | f32 [-0.6, 0.6] | Trust-weighted ally selection, promise keeping, food sharing |
| `memory_cell_score(aid, cell_id)` | f64 [-0.6, 0.6] | Food seeking — positive eating memories lower effective distance |
| `memory_fear_boost(aid, pos)` | f64 [0, 0.5] | Fear calculation — positions near remembered injury sites increase fear |

Wired into: ally selection, food seeking, fear, curiosity (skip cells with score < -0.3), promise keeping, food sharing.

## Medical System

**Disorders** (12 defined in `data/disorders.json`): Each has transmission mode (airborne/contact/water/insect), incubation period, severity, conditions, treatments, and complications.

**Conditions** (27 treatment items): Applied to agents via Condition component with id, severity, duration, stat_modifiers.

**Treatment**: Consume parcel → timed modifiers + side effects. `apply_treatment()` reduces severity/duration.

**Progression**: `tick_conditions()` decays duration/severity; `check_complications()` handles worsening; airborne/contact spread between agents.

Editor commands: `list_disorders`, `list_conditions`, `list_treatments`, `apply_treatment`, `contract_disorder`, `tick_conditions`.

## Dialogue System

Data-driven conversation trees in `data/dialogue.json`.

**Dialogue trees:** `greet_villager` (greeting, passing through, wolf warning, village life, stories), `market_haggle` (price negotiation).

Editor commands: `list_dialogues`, `dialogue_start`, `dialogue_respond`, `dialogue_current`.

## Skill Tree

10 skills with prerequisites, mastery levels, and teaching chains in `data/skill_tree.json`. Skills: tool making, herbal medicine, charcoal making, and 7 more. Skills unlock actions and improve action effectiveness.

## Rank / Social Hierarchy

`Rank` component: rank (0 = commoner, higher = more authority) + superior entity id. Commands: `list_ranks`, `rank`.

## Visual Scripting Nodes

Nine NPC nodes in `visualScriptingStdlib.ts`:

**Urge nodes:** `urge.getThirst`, `urge.getSleepPressure`, `urge.getSocialNeed`, `urge.getFear`, `urge.getCuriosity`

**Condition nodes:** `condition.hasCondition`, `condition.applyTreatment`

**Dialogue nodes:** `dialogue.startDialogue`, `dialogue.getCurrentNode`

## Save/Load

Format: JSON with `save_version` and `format_version`. Hash verification via `save_hash` on canonical JSON. Migration v1→v4 handled by `migrate_save()`.

## Performance

Agent cost model: ~1.408 ms base + 0.0132 ms/agent (linear, full run). Tier projection for 4096 agents Standard: ~55 ms host / ~221 ms weak estimate — exceeds 16 ms budget. Recommendation: split tick_all into phases, reduce agent cap, or accept higher tick times.

## File References

| File | Description |
|------|-------------|
| `crates/waken-core/src/lib.rs` | Core engine: Agent, Person, Rank, Disorder, Condition, dialogue methods, save/load |
| `crates/waken-core/src/npc_integration.rs` | NPC decision framework, Person/Species migration helpers |
| `crates/niu-core/src/main.rs` | NIU server, multiplayer host, stdio IPC |
| `data/disorders.json` | 12 disorders, 27 treatments |
| `data/dialogue.json` | Dialogue trees |
| `data/skill_tree.json` | 10 skill nodes with prerequisites |
| `data/species.json` | 18 species with decline curves |

---

## Poly / Triangle Budgets for NPC Models

Per `docs/WAKEN_3D_ASSET_INVENTORY.md` global conventions:

| Asset class | Triangle range |
|-------------|---------------|
| Characters (NPCs) | 1,500 – 15,000 |
| Props | 100 – 3,000 |
| Buildings | 1,000 – 25,000 |
| Landmarks | 5,000 – 50,000+ |
| Creatures | 300 – 25,000 |

For NPC characters specifically, target **3,000–6,000 triangles** at the delivered LOD for village-scale populations. Higher-detail hero NPCs (if any) may go up to 15,000. Distant/LOD NPCs should drop to ~1,500 or use billboards.
