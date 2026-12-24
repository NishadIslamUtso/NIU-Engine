# NPC Builder — Complete NPC Creation Guide

**Purpose:** Step-by-step guide for building NPCs in the NIU Engine / Waken Core.
Every field, system, and editor command needed to create a fully functional NPC.

---

## 0. Quick Start — Create an NPC in 3 Steps

```
1. Spawn:    agent <gx> <gz> <hunger> <health>
2. Job:      job <agent_id> <farmer|lumberjack|builder|herbalist|trader|fisher|cook|herder>
3. Behave:   tick [n]           (runs n ticks of the simulation)
```

Example:
```
agent 10 20 50.0 80.0
job 1 farmer
tick 100
```

---

## 1. Agent Core Fields (waken-core/src/lib.rs)

These are the base physical/biological fields on every agent:

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `hunger` | f64 | 5.0 | 0 = full, 100 = starving. Eat action reduces. |
| `health` | f64 | 80.0 | 0 = dead, 100 = healthy. |
| `food` | f64 | 0.0 | Carried food units. |
| `goods` | f64 | 0.0 | Carried material units. |
| `home_cell` | u64 | spawn cell | Raw entity id of home terrain cell. |
| `goal` | u8 | GOAL_IDLE | Current goal (GOAL_IDLE, SEEK_FOOD, WORK, REST, DIG, BUILD, TRADE). |
| `knows` | u64 | 0 | Knowledge bitmask (KNOW_*). |
| `flux` / `flux_max` | f64 | 10.0 / 10.0 | Effect Flux pool for Ring-Craft magic. |
| `injury` | f64 | 0.0 | Summary injury 0..1. |
| `job` | u8 | JOB_NONE | Village job (JOB_NONE=0, FARMER=1, LUMBERJACK=2, BUILDER=3, HERBALIST=4, TRADER=5, FISHER=6, COOK=7, HERDER=8). |
| `coins` | f64 | 0.0 | Coins earned from market trades. |
| `age` | f64 | ADULT_AGE | Age in ticks. Babies born at 0, adults at ADULT_AGE. |
| `mother` / `father` | u64 | u64::MAX | Parent entity ids. |
| `burn` / `cut` / `bruise` / `fracture` / `ill` | f64 | 0.0 | Detailed injury severities 0..1. |
| `blood` / `clot` | f64 | 1.0 / 0.0 | Blood volume, clot formation. |
| `muscle` / `vessel` / `nerve` | f64 | 0.0 | Tissue damage severities. |
| `attention` | f64 | 1.0 | Attention multiplier. |
| `thirst` | f64 | 0.0 | Thirst 0..100. Drink action reduces. |
| `sleep_pressure` | f64 | 0.0 | Sleep pressure 0..100. Rest action reduces. |
| `social_need` | f64 | 0.0 | Social isolation 0..100. Socialize action reduces. |
| `fear` | f64 | 0.0 | Fear level 0..100. >70 forces flee to shelter. |
| `curiosity` | f64 | 0.0 | Curiosity level 0..100. Explore action uses. |
| `willpower_budget` | f64 | 50.0 | 0..100. Depletes on difficult/resisted actions, recovers during rest. |
| `attention_limit` | f64 | 100.0 | 0..100. Max attention capacity per tick. |
|| `invented` | [u64; 16] | [0; 16] | Inventions/recipes known (hash forced odd). ||
|| `genetic_hash` | u64 | 0 | Genetic hash inherited from parents. ||
|| `partner_id` | u64 | 0 | Reproduction partner (father). ||
|| `pregnant` | bool | false | Pregnancy state. ||
|| `pregnancy_day` | u64 | 0 | Ticks since conception. ||
|| `emotions` | Vec<Emotion> | [] | Appraisal-based emotions with targets. ||
|| `explicit_rules` | Vec<String> | [] | Regulation rules (no_hit, no_trade, curfew, etc.). ||
|| `regulation_violations` | u64 | 0 | Count of regulation violations. ||
|| `immunity` | f64 | 0.0 | Disease resistance 0..1. ||
|| `susceptibility` | BTreeMap<String, Susceptibility> | {} | Per-disorder infect/severity multipliers. ||
|| `display_rules` | Vec<DisplayRule> | {} | What info is shown about other entities. ||
|| `action_queue` | Vec<u8> | [] | Queued action types. ||
|| `action_progress` | f64 | 0.0 | Progress within current queued action. ||

---

## 2. Person Extension (Rich Cognitive NPC)

For full cognitive NPCs, add a `Person` component:

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `id` | u64 | entity id | Entity id. |
| `age` | f64 | 0.0 | Age. |
| `life_stage` | String | "adult" | "child", "adult", "elder". |
| `sex` | String | "male"/"female" | Biological sex. |
| `alive` | bool | true | Living status. |
|| `x` / `y` / `z` | f32 | spawn pos | World position (separate fields). ||
| `body` | Body | default | Anatomy state. |
| `personality` | Personality | default | Big Five + Dark Triad + HEXACO + Moral Foundations. |
| `needs` | BTreeMap | {} | Urge levels (thirst, sleep_pressure, social_need, fear, curiosity). |
| `drives` | BTreeMap | {} | Drive baselines. |
| `emotions` | Vec | [] | Active emotions. |
| `memories` | Vec | [] | Personal memories. |
| `relationships` | BTreeMap | {} | Per-entity relationships (affinity, love, trust, fear, grudge_heat, respect). |
| `mental_models` | BTreeMap | {} | Beliefs about other entities. |
| `goals` | Vec | [] | Active goals (text + progress + subgoals). |
| `percepts` | Vec | [] | Current perceptions. |
| `inventory` | BTreeMap | {} | Carried items. |
| `activity` | Option | None | Current activity. |
| `chronotype` | f32 | 0.5 | Sleep/wake preference (0=night owl, 1=early bird). |
| `last_act` | String | "" | Last action performed. |
| `cause_of_death` | String | "" | Cause if dead. |
| `wealth` | f32 | 0.0 | Personal wealth. |
| `reputation` | f32 | 0.0 | Social reputation (-1..1). |
| `willpower` | f32 | 50.0 | Willpower reserve — ability to resist urges and delay gratification. |
| `job` | String | "none" | Job title string. |
| `children` / `spouse` | Vec<u64> / Option<u64> | empty / None | Family. |
| `orientation` | String | "straight" | Sexual orientation. |
| `implicit_values` | BTreeMap | {} | Cultural values (honesty, generosity, obedience, etc.). |
| `discovered_affordances` | BTreeMap | {} | Discovered interactions per entity. |
| `explicit_rules` | Vec | [] | Explicitly known rules — hard constraints on allowed actions. |
| `state` | BTreeMap | {} | Arbitrary state. |
| `skills` | BTreeMap | {} | Skill mastery levels (0..100). |
| `charm` | f32 | 0.0 | Social charm — affects persuasion and trade outcomes. |
| **`hardships`** | BTreeMap | {} | **Hardship type → severity (illness, theft, wolf, crop_failure, etc.)**. |
| **`ambitions`** | BTreeMap | {} | **Ambition type → strength (wealth, power, knowledge, family, legacy, etc.)**. |

---

## 3. Personality System

Personality modulates all urge weights and decisions. Five-factor model + Dark Triad + HEXACO + Moral Foundations:

| Trait | Range | Effect on behavior |
|-------|-------|-------------------|
| Openness | 0..1 | Curiosity, exploration, creativity |
| Conscientiousness | 0..1 | Work ethic, planning, reliability |
| Extraversion | 0..1 | Social energy, group activities |
| Agreeableness | 0..1 | Cooperation, sharing, trust |
| Neuroticism | 0..1 | Fear, sadness, emotional instability |
| Machiavellianism | 0..1 | Manipulation, power struggles, strategic betrayal |
| Psychopathy | 0..1 | Lack of empathy, aggression, risk-taking |
| Narcissism | 0..1 | Self-importance, dominance seeking |
| Honesty-Humility | 0..1 | Fairness, modesty, anti-exploitation |

---

## 4. Willpower & Attention Systems

**Willpower budget** (`tick_willpower`):
- Recovers during rest/idle (goal = IDLE or WANDER): +0.5 per tick
- Drains from fear > 70: -1.0 per tick
- Drains from illness > 0.5: -0.5 per tick
- Below 20: increases social_need (seeking support)
- Range: 0..100, default 50

**Attention limit** (`tick_attention`):
- Decays toward baseline of 1.0
- `surprise_notice(entity_id, intensity)` spikes attention by intensity * 10.0
- Range: 0..5 (effective), default 1.0

---

## 5. Social Behavior Systems (`tick_social_behavior`)

Modulated by personality traits:

| Behavior | Traits Required | Effect |
|----------|----------------|--------|
| Power strive | Mach > 0.7, Narc > 0.6, willpower > 30 | Agent seeks greater influence |
| Contemplate betrayal | Psych > 0.7, Agree < 0.3, willpower > 20 | Agent considers betraying an ally |
| Manipulate | Mach > 0.6, social_need > 40 | Agent attempts social manipulation |
| Religious urge | Neuro > 0.7, Open < 0.3, social_need > 50 | Agent seeks spiritual meaning |
| Form alliance | social_need > 60, willpower > 40 | Agent seeks alliance for common interest |
| Fear → social need | fear > 80 | Fear increases social isolation |

---

## 6. Editor Commands for NPCs

| Command | Syntax | Description |
|---------|--------|-------------|
| `agent` | `agent <gx> <gz> <hunger> <health>` | Spawn a new agent at cell coordinates |
| `job` | `job <agent_id> <none\|farmer\|lumberjack\|builder\|herbalist\|trader\|fisher\|cook\|herder>` | Assign a job to an agent |
| `plan` | `plan <agent_id>` | Show agent's current plan/goal |
| `background` | `background <organism_id>` | Set organism background story |
| `zoom` | `zoom <cohort_id> <biomass>` | Zoom to a cohort |
| `character` | `character <seed> <age>` | Generate a character from seed |

**NPC-related commands:**
| Command | Syntax | Description |
|---------|--------|-------------|
| `list_dialogues` | `list_dialogues` | List available dialogue trees |
| `dialogue_start` | `dialogue_start <agent_id> <tree>` | Start a dialogue with an agent |
| `dialogue_respond` | `dialogue_respond <node_id>` | Respond in current dialogue |
| `list_disorders` | `list_disorders` | List all defined disorders |
| `list_conditions` | `list_conditions` | List all treatment conditions |
| `apply_treatment` | `apply_treatment <agent_id> <condition_id>` | Apply treatment to an agent |
| `contract_disorder` | `contract_disorder <agent_id> <disorder_id>` | Contract a disorder |
| `tick_conditions` | `tick_conditions` | Process condition progression |
| `list_ranks` | `list_ranks` | List social ranks |
| `rank` | `rank <agent_id>` | Show agent's rank |

---

## 7. NPC Lifecycle

```
Spawn → Assign Job → Tick Simulation → Needs Accumulate → Action Selected → Event Logged
```

1. **Spawn**: `agent <gx> <gz> <hunger> <health>` creates an Agent with default stats
2. **Job assignment**: `job <id> <job_type>` gives the agent a purpose
3. **Tick loop**: Each tick runs `tick_agent_behavior()` which combines:
   - `tick_willpower()` — willpower recovery/drain
   - `tick_attention()` — attention decay/surprise
   - `tick_social_behavior()` — power struggles, betrayal, manipulation, alliances
4. **Urge planner**: Selects action based on highest weighted urge
5. **Action executes**: Eats, drinks, rests, works, socializes, etc.
6. **Event logged**: Every action writes a causal event

---

## 8. Creating an NPC with All Attributes

Example — creating a farmer NPC with family, hardships, and ambitions:

```
# Spawn the agent
agent 10 20 30.0 85.0

# Assign farming job
job 1 farmer

# Set family (mother/father references)
# (set via Person component in code or save/load)

# Run simulation to see behavior
tick 100

# Check agent state
stats
```

The `hardships` and `ambitions` fields on `Person` are `BTreeMap<String, f32>` — key = hardship/ambition type, value = severity/strength. Example entries:

```
hardships: {"illness": 0.3, "theft": 0.1, "crop_failure": 0.5}
ambitions: {"wealth": 0.7, "power": 0.3, "family": 0.8}
```

---

## 9. Visual Scripting Nodes for NPCs

| Node | Description |
|------|-------------|
| `urge.getThirst` | Get thirst urge level |
| `urge.getSleepPressure` | Get sleep pressure urge |
| `urge.getSocialNeed` | Get social need urge |
| `urge.getFear` | Get fear urge |
| `urge.getCuriosity` | Get curiosity urge |
| `condition.hasCondition` | Check if agent has a condition |
| `condition.applyTreatment` | Apply a treatment condition |
| `dialogue.startDialogue` | Start a dialogue tree |
| `dialogue.getCurrentNode` | Get current dialogue node |

---

## 10. File References

| File | Description |
|------|-------------|
| `crates/waken-core/src/lib.rs` | Core engine: Agent, Person, Rank, Disorder, Condition, dialogue methods, save/load, tick_* systems |
| `crates/waken-core/src/npc_integration.rs` | NPC decision framework, Person/Species migration helpers, taxonomy |
| `crates/niu-core/src/main.rs` | NIU server, multiplayer host, stdio IPC, editor command handling |
| `data/disorders.json` | 12 disorders, 27 treatments |
| `data/dialogue.json` | Dialogue trees |
| `data/skill_tree.json` | 10 skill nodes with prerequisites |
| `data/species.json` | 18 species with decline curves |

---

## 11. Performance

Agent cost model: ~1.408 ms base + 0.0132 ms/agent (linear, full run).
Tier projection for 4096 agents Standard: ~55 ms host / ~221 ms weak estimate — exceeds 16 ms budget.
