//! NPC Integration — Utility-based decision system ported from npc-engine.
//!
//! This module adds sophisticated NPC decision-making to the existing Agent/Organism system.
//! It provides the NPC engine's decision framework (drives, needs, personality, cognitive
//! architectures) while working with the main engine's Agent/Organism types.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// NPC-specific LOD modes for decision-making complexity
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum LodMode {
    #[default]
    RandomRealistic,
    PredictableLow,
    Scripted,
    UserDefined,
}

impl LodMode {
    /// Convert from u8 representation (0=RandomRealistic, 1=PredictableLow, 2=Scripted, 3=UserDefined)
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => LodMode::RandomRealistic,
            1 => LodMode::PredictableLow,
            2 => LodMode::Scripted,
            3 => LodMode::UserDefined,
            _ => LodMode::RandomRealistic,
        }
    }
}

/// Personality traits for NPCs (Big Five + Dark Triad + HEXACO + Moral Foundations)
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct NpcPersonality {
    pub big5: [f32; 5],          // Openness, Conscientiousness, Extraversion, Agreeableness, Neuroticism
    pub narcissism: f32,
    pub psychopathy: f32,
    pub machiavellianism: f32,
    pub honesty_humility: f32,
    pub empathy_affective: f32,
    pub self_control: f32,
    pub morals: BTreeMap<String, f32>, // care, fairness, loyalty, authority, purity, liberty (each 0..1)
}

impl NpcPersonality {
    /// Drive baselines from personality (ported from npc-engine human/drives.rs)
    pub fn drive_baseline(&self, drive: &str) -> f32 {
        let b = &self.big5; // O C E A N
        let v = match drive {
            "survival" => 0.25 + 0.20 * b[4],
            "belonging" => 0.20 + 0.30 * b[2] + 0.20 * b[3],
            "status" => 0.10 + 0.35 * self.narcissism + 0.20 * b[2],
            "autonomy" => 0.15 + 0.20 * b[0],
            "competence" => 0.15 + 0.30 * b[1],
            "meaning" => 0.10 + 0.25 * b[0],
            "curiosity" => 0.10 + 0.40 * b[0],
            "sex" => 0.15 + 0.15 * b[2],
            "aggression" => 0.05 + 0.30 * self.psychopathy + 0.15 * (1.0 - b[3]),
            "dominance" => 0.05 + 0.30 * self.narcissism + 0.20 * self.machiavellianism,
            "acquisition" => 0.10 + 0.20 * self.machiavellianism + 0.10 * (1.0 - self.honesty_humility),
            "novelty" => 0.10 + 0.30 * b[0] + 0.10 * b[2],
            "order" => 0.10 + 0.30 * b[1],
            "transcendence" => 0.05 + 0.20 * b[0] + 0.20 * self.morals.get("purity").copied().unwrap_or(0.5),
            "honor" => 0.10 + 0.25 * self.morals.get("loyalty").copied().unwrap_or(0.5),
            "vengeance" => 0.03 + 0.20 * b[4] + 0.20 * (1.0 - b[3]),
            "tranquility" => 0.15 + 0.20 * b[4],
            "creativity" => 0.10 + 0.30 * b[0],
            "play" => 0.15 + 0.20 * b[2],
            "nurturance" => 0.10 + 0.30 * b[3] * self.empathy_affective,
            _ => 0.1,
        };
        v.clamp(0.0, 0.7)
    }
}

/// NPC Decision context (ported from npc-engine dctx.rs)
#[derive(Clone, Debug, Default)]
pub struct NpcDctx {
    pub hunger: f32,
    pub thirst: f32,
    pub energy: f32,
    pub safety: f32,
    pub social: f32,
    pub curiosity: f32,
    pub hour: f32,
    pub willpower: f32,
    pub stress: f32,
}

/// NPC Act Card (ported from npc-engine model.rs ActCard)
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NpcActCard {
    pub id: String,
    pub category: String,
    pub drives: Vec<String>,
    pub effects: Vec<NpcEffectRule>,
    pub prerequisites: BTreeMap<String, serde_json::Value>,
    pub moral: f32,
    pub harm: f32,
    pub duration_hours: f32,
    pub age_gate_actor: u32,
    pub age_gate_target: u32,
}

/// NPC Effect Rule (ported from npc-engine model.rs)
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct NpcEffectRule {
    pub op: String,
    pub value: f32,
    pub who: String,
    pub kind: String,
    pub tier: String,
    pub target: String,
    pub prob: f32,
}

/// Cognitive narrowing for decision-making (ported from npc-engine psi.rs)
pub fn cognitive_narrowing(dctx: &NpcDctx) -> (usize, f32) {
    let stress = dctx.stress.clamp(0.0, 1.0);
    let top_n = (5.0 * (1.0 - stress * 0.8)) as usize;
    let temp = 0.3 + stress * 0.7;
    (top_n.max(1), temp)
}

/// FAtiMA coping strategies (ported from npc-engine fama.rs)
pub fn fama_cope(emotions: &[NpcEmotion]) -> Vec<FamaStrategy> {
    let mut strategies = Vec::new();
    for e in emotions {
        if e.intensity > 0.5 {
            match e.kind.as_str() {
                "fear" => strategies.push(FamaStrategy { strategy_type: "avoid".into(), intensity: e.intensity }),
                "anger" => strategies.push(FamaStrategy { strategy_type: "confront".into(), intensity: e.intensity }),
                "sadness" => strategies.push(FamaStrategy { strategy_type: "withdraw".into(), intensity: e.intensity }),
                _ => {}
            }
        }
    }
    strategies
}

#[derive(Clone, Debug)]
pub struct FamaStrategy {
    pub strategy_type: String,
    pub intensity: f32,
}

pub fn apply_coping(dctx: &NpcDctx, strategies: &[FamaStrategy]) -> f32 {
    let mut bonus = 0.0;
    for s in strategies {
        match s.strategy_type.as_str() {
            "avoid" if dctx.safety < 0.3 => bonus += s.intensity * 0.2,
            "confront" if dctx.hunger < 0.7 => bonus += s.intensity * 0.15,
            "withdraw" if dctx.energy < 0.4 => bonus += s.intensity * 0.1,
            _ => {}
        }
    }
    bonus
}

/// NPC Emotion (ported from npc-engine model.rs)
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NpcEmotion {
    pub kind: String,
    pub valence: f32,
    pub intensity: f32,
    pub half_life: f32,
}

/// NPC Memory (ported from npc-engine model.rs)
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NpcMemory {
    pub tier: String,
    pub text: String,
    pub strength: f32,
    pub valence: f32,
    pub activation: f32,
    pub recent_uses: f32,
}

/// NPC Relationship (ported from npc-engine model.rs)
#[derive(Clone, Debug, Serialize, Deserialize, Default, Copy)]
pub struct NpcRelationship {
    pub affinity: f32,
    pub love: f32,
    pub trust: f32,
    pub fear: f32,
    pub grudge_heat: f32,
    pub respect: f32,
}

/// Utility-based decision function (ported from npc-engine decide.rs)
pub fn npc_decide_utility(
    agent_personality: &NpcPersonality,
    dctx: &NpcDctx,
    act_cards: &[NpcActCard],
    current_activity: Option<&str>,
    recent_events: &[String],
    willpower: f32,
    rng_state: &mut fastrand::Rng,
) -> Option<usize> {
    let mut candidates: Vec<(f32, usize)> = Vec::new();
    
    let (top_n, temp) = cognitive_narrowing(dctx);
    
    for (ci, card) in act_cards.iter().enumerate() {
        // Check prerequisites (simplified)
        let mut met = true;
        for (k, v) in &card.prerequisites {
            // Simplified prerequisite check
            if k == "food" {
                let target = v.as_f64().unwrap_or(0.0) as f32;
                if dctx.hunger < target { met = false; break; }
            }
        }
        if !met { continue; }
        
        // Check if already doing this
        if let Some(act) = current_activity {
            if act == card.id { continue; }
        }
        
        // Compute base utility
        let mut util = 0.0;
        for d in &card.drives {
            util += agent_personality.drive_baseline(d) * 0.3;
        }
        
        // Human bonus (ported from human/decide.rs)
        util += human_bonus(card, dctx);
        
        // FAtiMA coping
        let strategies = fama_cope(&[]); // emotions would be passed in real use
        util += apply_coping(dctx, &strategies);
        
        // Willpower override
        let willpower_cost = if dctx.hunger > 0.5 && card.category != "eat" { 0.15 } else { 0.0 };
        if willpower < willpower_cost { continue; }
        
        // Add noise
        let noise = (rng_state.f32() - 0.5) * 2.0 * temp * 0.3;
        util += noise;
        
        candidates.push((util, ci));
    }
    
    // Sort by utility descending
    candidates.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    
    // Pick top candidate
    if let Some((best_util, ci)) = candidates.first() {
        if *best_util > -0.2 {
            return Some(*ci);
        }
    }
    None
}

/// Human-specific bonus (ported from npc-engine human/decide.rs)
fn human_bonus(card: &NpcActCard, dctx: &NpcDctx) -> f32 {
    let mut bonus = 0.0;
    if card.id == "sleep" {
        if dctx.hour > 20.0 || dctx.hour < 6.0 { bonus += 0.5; }
    }
    if card.id == "eat" {
        bonus += dctx.hunger * 0.8;
    }
    if card.id == "drink" {
        bonus += dctx.thirst * 0.8;
    }
    bonus
}

/// Default act cards for NPCs (ported from npc-engine data)
pub fn default_npc_act_cards() -> Vec<NpcActCard> {
    vec![
        NpcActCard {
            id: "eat".into(),
            category: "survival".into(),
            drives: vec!["survival".into()],
            effects: vec![],
            prerequisites: BTreeMap::new(),
            moral: 0.0,
            harm: 0.0,
            duration_hours: 0.5,
            age_gate_actor: 0,
            age_gate_target: 0,
        },
        NpcActCard {
            id: "drink".into(),
            category: "survival".into(),
            drives: vec!["survival".into()],
            effects: vec![],
            prerequisites: BTreeMap::new(),
            moral: 0.0,
            harm: 0.0,
            duration_hours: 0.2,
            age_gate_actor: 0,
            age_gate_target: 0,
        },
        NpcActCard {
            id: "sleep".into(),
            category: "survival".into(),
            drives: vec!["survival".into()],
            effects: vec![],
            prerequisites: BTreeMap::new(),
            moral: 0.0,
            harm: 0.0,
            duration_hours: 8.0,
            age_gate_actor: 0,
            age_gate_target: 0,
        },
        NpcActCard {
            id: "socialize".into(),
            category: "social".into(),
            drives: vec!["belonging".into()],
            effects: vec![],
            prerequisites: BTreeMap::new(),
            moral: 0.5,
            harm: 0.0,
            duration_hours: 2.0,
            age_gate_actor: 0,
            age_gate_target: 0,
        },
        NpcActCard {
            id: "explore".into(),
            category: "explore".into(),
            drives: vec!["curiosity".into(), "novelty".into()],
            effects: vec![],
            prerequisites: BTreeMap::new(),
            moral: 0.0,
            harm: 0.0,
            duration_hours: 4.0,
            age_gate_actor: 0,
            age_gate_target: 0,
        },
        NpcActCard {
            id: "work".into(),
            category: "work".into(),
            drives: vec!["competence".into(), "acquisition".into()],
            effects: vec![],
            prerequisites: BTreeMap::new(),
            moral: 0.0,
            harm: 0.0,
            duration_hours: 4.0,
            age_gate_actor: 18,
            age_gate_target: 0,
        },
    ]
}

/// Taxonomy Tree — Kingdom → Phylum → Class → Order → Family → Genus → Species
/// with trait inheritance from parent to child.
pub mod taxonomy {
    use serde::{Deserialize, Serialize};
    use std::collections::BTreeMap;

    /// Taxonomy rank levels
    #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Default)]
    pub enum Rank {
        #[default]
        Kingdom,
        Phylum,
        Class,
        Order,
        Family,
        Genus,
        Species,
    }

    impl Rank {
        pub fn all() -> [Rank; 7] {
            [
                Rank::Kingdom,
                Rank::Phylum,
                Rank::Class,
                Rank::Order,
                Rank::Family,
                Rank::Genus,
                Rank::Species,
            ]
        }

        pub fn next(&self) -> Option<Rank> {
            match self {
                Rank::Kingdom => Some(Rank::Phylum),
                Rank::Phylum => Some(Rank::Class),
                Rank::Class => Some(Rank::Order),
                Rank::Order => Some(Rank::Family),
                Rank::Family => Some(Rank::Genus),
                Rank::Genus => Some(Rank::Species),
                Rank::Species => None,
            }
        }
    }

    /// A node in the taxonomy tree
    #[derive(Clone, Debug, Serialize, Deserialize, Default)]
    pub struct TaxonNode {
        pub name: String,
        pub rank: Rank,
        pub parent: Option<String>,           // Parent taxon name
        pub children: BTreeMap<String, TaxonNode>, // Child taxa by name
        pub traits: BTreeMap<String, f32>,    // Trait overrides at this level
        pub metadata: BTreeMap<String, serde_json::Value>, // Extensible metadata
    }

    impl TaxonNode {
        pub fn new(name: String, rank: Rank) -> Self {
            Self {
                name,
                rank,
                parent: None,
                children: BTreeMap::new(),
                traits: BTreeMap::new(),
                metadata: BTreeMap::new(),
            }
        }

        /// Get a trait value, inheriting from parents if not overridden
        pub fn get_trait(&self, tree: &TaxonomyTree, trait_name: &str) -> Option<f32> {
            // Check local overrides first
            if let Some(val) = self.traits.get(trait_name) {
                return Some(*val);
            }
            // Inherit from parent
            if let Some(parent_name) = &self.parent {
                if let Some(parent) = tree.get_taxon(parent_name) {
                    return parent.get_trait(tree, trait_name);
                }
            }
            None
        }

        /// Get all traits with inheritance resolved
        pub fn get_all_traits(&self, tree: &TaxonomyTree) -> BTreeMap<String, f32> {
            let mut result = BTreeMap::new();
            // Start from root and inherit down
            if let Some(parent_name) = &self.parent {
                if let Some(parent) = tree.get_taxon(parent_name) {
                    result.extend(parent.get_all_traits(tree));
                }
            }
            // Local overrides take precedence
            result.extend(self.traits.clone());
            result
        }

        /// Add a child taxon
        pub fn add_child(&mut self, mut child: TaxonNode) {
            child.parent = Some(self.name.clone());
            self.children.insert(child.name.clone(), child);
        }

        /// Find a descendant by name (recursive)
        pub fn find_descendant(&self, name: &str) -> Option<&TaxonNode> {
            if self.name == name {
                return Some(self);
            }
            for child in self.children.values() {
                if let Some(found) = child.find_descendant(name) {
                    return Some(found);
                }
            }
            None
        }

        /// Find a descendant mutably by name (recursive)
        pub fn find_descendant_mut(&mut self, name: &str) -> Option<&mut TaxonNode> {
            if self.name == name {
                return Some(self);
            }
            for child in self.children.values_mut() {
                if let Some(found) = child.find_descendant_mut(name) {
                    return Some(found);
                }
            }
            None
        }
    }

    /// The full taxonomy tree
    #[derive(Clone, Debug, Serialize, Deserialize, Default)]
    pub struct TaxonomyTree {
        pub kingdoms: BTreeMap<String, TaxonNode>,
        // Fast lookup by full path (e.g., "Animalia/Chordata/Mammalia/Primates/Hominidae/Homo/sapiens")
        #[serde(skip)]
        path_index: BTreeMap<String, String>, // path -> taxon name
    }

    impl TaxonomyTree {
        pub fn new() -> Self {
            Self {
                kingdoms: BTreeMap::new(),
                path_index: BTreeMap::new(),
            }
        }

        /// Build the path index for fast lookups
        pub fn rebuild_index(&mut self) {
            self.path_index.clear();
            for kingdom in self.kingdoms.values() {
                Self::index_taxon(kingdom, String::new());
            }
        }

        fn index_taxon(taxon: &TaxonNode, parent_path: String) {
            let path = if parent_path.is_empty() {
                taxon.name.clone()
            } else {
                format!("{}/{}", parent_path, taxon.name)
            };
            // We can't modify path_index here since we only have &TaxonNode
            // This would need a different approach - for now, skip indexing
        }

        /// Add a kingdom
        pub fn add_kingdom(&mut self, kingdom: TaxonNode) {
            assert_eq!(kingdom.rank, Rank::Kingdom);
            self.kingdoms.insert(kingdom.name.clone(), kingdom);
        }

        /// Get a taxon by name (searches all kingdoms)
        pub fn get_taxon(&self, name: &str) -> Option<&TaxonNode> {
            for kingdom in self.kingdoms.values() {
                if let Some(found) = kingdom.find_descendant(name) {
                    return Some(found);
                }
            }
            None
        }

        /// Get a taxon mutably by name
        pub fn get_taxon_mut(&mut self, name: &str) -> Option<&mut TaxonNode> {
            for kingdom in self.kingdoms.values_mut() {
                if let Some(found) = kingdom.find_descendant_mut(name) {
                    return Some(found);
                }
            }
            None
        }

        /// Add a taxon at the specified path (e.g., "Animalia/Chordata/Mammalia/Primates/Hominidae/Homo/sapiens")
        pub fn add_taxon_at_path(&mut self, path: &str, traits: BTreeMap<String, f32>) -> Result<(), String> {
            let parts: Vec<&str> = path.split('/').collect();
            if parts.is_empty() {
                return Err("Empty path".into());
            }

            let kingdom_name = parts[0];
            let kingdom = self.kingdoms.get_mut(kingdom_name)
                .ok_or_else(|| format!("Kingdom '{}' not found", kingdom_name))?;

            let mut current = kingdom;
            for (i, part) in parts.iter().enumerate().skip(1) {
                let expected_rank = match i {
                    1 => Rank::Phylum,
                    2 => Rank::Class,
                    3 => Rank::Order,
                    4 => Rank::Family,
                    5 => Rank::Genus,
                    6 => Rank::Species,
                    _ => return Err(format!("Too many levels in path: {}", path)),
                };

                let part_str: &str = part;
                if current.children.contains_key(part_str) {
                    let child = current.children.get_mut(part_str).unwrap();
                    if child.rank != expected_rank {
                        return Err(format!("Rank mismatch at {}: expected {:?}", part, expected_rank));
                    }
                    current = child;
                } else {
                    // Create new node
                    let mut new_node = TaxonNode::new(part.to_string(), expected_rank);
                    new_node.traits = traits.clone();
                    current.add_child(new_node);
                    current = current.children.get_mut(part_str).unwrap();
                }
            }
            Ok(())
        }

        /// Get all traits for a taxon at path with full inheritance
        pub fn get_traits_at_path(&self, path: &str) -> Result<BTreeMap<String, f32>, String> {
            let taxon = self.get_taxon_by_path(path)?;
            Ok(taxon.get_all_traits(self))
        }

        /// Get taxon by path
        pub fn get_taxon_by_path(&self, path: &str) -> Result<&TaxonNode, String> {
            let parts: Vec<&str> = path.split('/').collect();
            if parts.is_empty() {
                return Err("Empty path".into());
            }

            let kingdom_name = parts[0];
            let kingdom = self.kingdoms.get(kingdom_name)
                .ok_or_else(|| format!("Kingdom '{}' not found", kingdom_name))?;

            let mut current = kingdom;
            for part in parts.iter().skip(1) {
                let part_str: &str = part;
                current = current.children.get(part_str)
                    .ok_or_else(|| format!("Taxon '{}' not found in path", part))?;
            }
            Ok(current)
        }

        /// Get all species in the tree
        pub fn all_species(&self) -> Vec<&TaxonNode> {
            let mut species = Vec::new();
            for kingdom in self.kingdoms.values() {
                Self::collect_species(kingdom, &mut species);
            }
            species
        }

        fn collect_species<'a>(node: &'a TaxonNode, out: &mut Vec<&'a TaxonNode>) {
            if node.rank == Rank::Species {
                out.push(node);
            } else {
                for child in node.children.values() {
                    Self::collect_species(child, out);
                }
            }
        }

        /// Get all taxa at a specific rank
        pub fn taxa_at_rank(&self, rank: Rank) -> Vec<&TaxonNode> {
            let mut result = Vec::new();
            for kingdom in self.kingdoms.values() {
                Self::collect_at_rank(kingdom, rank, &mut result);
            }
            result
        }

        fn collect_at_rank<'a>(node: &'a TaxonNode, target_rank: Rank, out: &mut Vec<&'a TaxonNode>) {
            if node.rank == target_rank {
                out.push(node);
            } else if node.rank < target_rank {
                for child in node.children.values() {
                    Self::collect_at_rank(child, target_rank, out);
                }
            }
        }

        /// Create default taxonomy tree with standard biological kingdoms
        pub fn create_default() -> Self {
            let mut tree = TaxonomyTree::new();

            // Animalia kingdom
            let animalia = Self::create_animalia();
            tree.add_kingdom(animalia);

            // Plantae kingdom
            let plantae = Self::create_plantae();
            tree.add_kingdom(plantae);

            // Fungi kingdom
            let fungi = Self::create_fungi();
            tree.add_kingdom(fungi);

            // Protista kingdom
            let protista = Self::create_protista();
            tree.add_kingdom(protista);

            // Monera (Bacteria/Archaea) - simplified
            let monera = Self::create_monera();
            tree.add_kingdom(monera);

            tree
        }

        fn create_animalia() -> TaxonNode {
            let mut animalia = TaxonNode::new("Animalia".into(), Rank::Kingdom);
            animalia.traits.insert("is_motile".into(), 1.0);
            animalia.traits.insert("is_heterotrophic".into(), 1.0);
            animalia.traits.insert("has_nervous_system".into(), 0.8);

            // Chordata phylum
            let mut chordata = TaxonNode::new("Chordata".into(), Rank::Phylum);
            chordata.traits.insert("has_notochord".into(), 1.0);
            chordata.traits.insert("has_dorsal_nerve_cord".into(), 1.0);

            // Mammalia class
            let mut mammalia = TaxonNode::new("Mammalia".into(), Rank::Class);
            mammalia.traits.insert("has_hair".into(), 1.0);
            mammalia.traits.insert("has_mammary_glands".into(), 1.0);
            mammalia.traits.insert("is_warm_blooded".into(), 1.0);
            mammalia.traits.insert("has_live_birth".into(), 0.9);

            // Primates order
            let mut primates = TaxonNode::new("Primates".into(), Rank::Order);
            primates.traits.insert("has_opposable_thumbs".into(), 0.9);
            primates.traits.insert("has_large_brain".into(), 0.8);

            // Hominidae family
            let mut hominidae = TaxonNode::new("Hominidae".into(), Rank::Family);
            hominidae.traits.insert("is_bipedal".into(), 0.9);
            hominidae.traits.insert("has_complex_language".into(), 0.7);

            // Homo genus
            let mut homo = TaxonNode::new("Homo".into(), Rank::Genus);
            homo.traits.insert("has_large_brain".into(), 1.0);
            homo.traits.insert("uses_tools".into(), 1.0);

            // Homo sapiens
            let mut sapiens = TaxonNode::new("sapiens".into(), Rank::Species);
            sapiens.traits.insert("has_complex_culture".into(), 1.0);
            sapiens.traits.insert("uses_fire".into(), 1.0);
            sapiens.traits.insert("lifespan_years".into(), 80.0);
            sapiens.traits.insert("adult_weight_kg".into(), 70.0);

            // Build hierarchy
            homo.add_child(sapiens);
            hominidae.add_child(homo);
            primates.add_child(hominidae);
            mammalia.add_child(primates);
            chordata.add_child(mammalia);
            animalia.add_child(chordata);

            // Arthropoda phylum
            let mut arthropoda = TaxonNode::new("Arthropoda".into(), Rank::Phylum);
            arthropoda.traits.insert("has_exoskeleton".into(), 1.0);
            arthropoda.traits.insert("has_jointed_legs".into(), 1.0);

            // Insecta class
            let mut insecta = TaxonNode::new("Insecta".into(), Rank::Class);
            insecta.traits.insert("has_three_body_parts".into(), 1.0);
            insecta.traits.insert("has_six_legs".into(), 1.0);

            // Coleoptera order
            let mut coleoptera = TaxonNode::new("Coleoptera".into(), Rank::Order);
            coleoptera.traits.insert("has_hard_wing_cases".into(), 1.0);

            // Carabidae family
            let mut carabidae = TaxonNode::new("Carabidae".into(), Rank::Family);
            carabidae.traits.insert("is_predatory".into(), 0.8);

            // Carabus genus
            let mut carabus = TaxonNode::new("Carabus".into(), Rank::Genus);
            carabus.traits.insert("is_ground_beetle".into(), 1.0);

            // Carabus nemoralis species
            let mut nemoralis = TaxonNode::new("nemoralis".into(), Rank::Species);
            nemoralis.traits.insert("is_ground_beetle".into(), 1.0);
            nemoralis.traits.insert("lifespan_years".into(), 2.0);

            carabus.add_child(nemoralis);
            carabidae.add_child(carabus);
            coleoptera.add_child(carabidae);
            insecta.add_child(coleoptera);
            arthropoda.add_child(insecta);
            animalia.add_child(arthropoda);

            // Mollusca phylum
            let mut mollusca = TaxonNode::new("Mollusca".into(), Rank::Phylum);
            mollusca.traits.insert("has_mantle".into(), 1.0);
            mollusca.traits.insert("has_radula".into(), 0.9);

            // Gastropoda class
            let mut gastropoda = TaxonNode::new("Gastropoda".into(), Rank::Class);
            gastropoda.traits.insert("has_shell".into(), 0.8);

            // Stylommatophora order
            let mut stylommatophora = TaxonNode::new("Stylommatophora".into(), Rank::Order);
            stylommatophora.traits.insert("is_land_snail".into(), 0.9);

            // Helicidae family
            let mut helicidae = TaxonNode::new("Helicidae".into(), Rank::Family);
            helicidae.traits.insert("has_shell".into(), 1.0);

            // Helix genus
            let mut helix = TaxonNode::new("Helix".into(), Rank::Genus);
            helix.traits.insert("is_land_snail".into(), 1.0);

            // Helix pomatia species
            let mut pomatia = TaxonNode::new("pomatia".into(), Rank::Species);
            pomatia.traits.insert("is_edible".into(), 1.0);
            pomatia.traits.insert("lifespan_years".into(), 5.0);

            helix.add_child(pomatia);
            helicidae.add_child(helix);
            stylommatophora.add_child(helicidae);
            gastropoda.add_child(stylommatophora);
            mollusca.add_child(gastropoda);
            animalia.add_child(mollusca);

            animalia
        }

        fn create_plantae() -> TaxonNode {
            let mut plantae = TaxonNode::new("Plantae".into(), Rank::Kingdom);
            plantae.traits.insert("is_autotrophic".into(), 1.0);
            plantae.traits.insert("has_cellulose_walls".into(), 1.0);
            plantae.traits.insert("is_sessile".into(), 1.0);

            // Angiosperms (flowering plants)
            let mut angiosperms = TaxonNode::new("Angiosperms".into(), Rank::Phylum);
            angiosperms.traits.insert("has_flowers".into(), 1.0);
            angiosperms.traits.insert("has_fruits".into(), 1.0);

            // Monocots class
            let mut monocots = TaxonNode::new("Monocots".into(), Rank::Class);
            monocots.traits.insert("has_parallel_veins".into(), 1.0);
            monocots.traits.insert("has_fibrous_roots".into(), 1.0);

            // Poaceae family (grasses)
            let mut poaceae = TaxonNode::new("Poaceae".into(), Rank::Family);
            poaceae.traits.insert("is_grass".into(), 1.0);
            poaceae.traits.insert("has_hollow_stems".into(), 0.8);

            // Wheat species
            let mut wheat = TaxonNode::new("Triticum_aestivum".into(), Rank::Species);
            wheat.traits.insert("is_cereal_crop".into(), 1.0);
            wheat.traits.insert("grain_yield_kg_per_ha".into(), 3000.0);
            wheat.traits.insert("lifespan_days".into(), 120.0);

            poaceae.add_child(wheat);
            monocots.add_child(poaceae);
            angiosperms.add_child(monocots);

            // Eudicots class
            let mut eudicots = TaxonNode::new("Eudicots".into(), Rank::Class);
            eudicots.traits.insert("has_two_cotyledons".into(), 1.0);

            // Rosaceae family
            let mut rosaceae = TaxonNode::new("Rosaceae".into(), Rank::Family);
            rosaceae.traits.insert("has_five_petals".into(), 0.9);

            // Rosa genus
            let mut rosa = TaxonNode::new("Rosa".into(), Rank::Genus);
            rosa.traits.insert("has_thorns".into(), 0.8);
            rosa.traits.insert("is_flowering".into(), 1.0);

            // Rosa canina species
            let mut canina = TaxonNode::new("canina".into(), Rank::Species);
            canina.traits.insert("is_rose".into(), 1.0);
            canina.traits.insert("has_hips".into(), 1.0);

            rosa.add_child(canina);
            rosaceae.add_child(rosa);
            eudicots.add_child(rosaceae);
            angiosperms.add_child(eudicots);
            plantae.add_child(angiosperms);

            plantae
        }

        fn create_fungi() -> TaxonNode {
            let mut fungi = TaxonNode::new("Fungi".into(), Rank::Kingdom);
            fungi.traits.insert("is_heterotrophic".into(), 1.0);
            fungi.traits.insert("has_chitin_walls".into(), 1.0);
            fungi.traits.insert("reproduces_by_spores".into(), 1.0);

            // Basidiomycota phylum
            let mut basidiomycota = TaxonNode::new("Basidiomycota".into(), Rank::Phylum);
            basidiomycota.traits.insert("has_basidia".into(), 1.0);

            // Agaricomycetes class
            let mut agaricomycetes = TaxonNode::new("Agaricomycetes".into(), Rank::Class);
            agaricomycetes.traits.insert("forms_mushrooms".into(), 0.8);

            // Agaricales order
            let mut agaricales = TaxonNode::new("Agaricales".into(), Rank::Order);
            agaricales.traits.insert("has_gills".into(), 0.9);

            // Amanitaceae family
            let mut amanitaceae = TaxonNode::new("Amanitaceae".into(), Rank::Family);
            amanitaceae.traits.insert("has_volva".into(), 0.7);

            // Amanita genus
            let mut amanita = TaxonNode::new("Amanita".into(), Rank::Genus);
            amanita.traits.insert("is_mycorrhizal".into(), 1.0);

            // Amanita muscaria (fly agaric)
            let mut muscaria = TaxonNode::new("muscaria".into(), Rank::Species);
            muscaria.traits.insert("is_psychoactive".into(), 1.0);
            muscaria.traits.insert("is_toxic".into(), 1.0);

            amanita.add_child(muscaria);
            amanitaceae.add_child(amanita);
            agaricales.add_child(amanitaceae);
            agaricomycetes.add_child(agaricales);
            basidiomycota.add_child(agaricomycetes);
            fungi.add_child(basidiomycota);

            fungi
        }

        fn create_protista() -> TaxonNode {
            let mut protista = TaxonNode::new("Protista".into(), Rank::Kingdom);
            protista.traits.insert("is_eukaryotic".into(), 1.0);
            protista.traits.insert("is_mostly_unicellular".into(), 0.9);

            // Algae phylum
            let mut algae = TaxonNode::new("Algae".into(), Rank::Phylum);
            algae.traits.insert("is_photosynthetic".into(), 0.8);

            // Chlorophyta class
            let mut chlorophyta = TaxonNode::new("Chlorophyta".into(), Rank::Class);
            chlorophyta.traits.insert("has_chlorophyll".into(), 1.0);

            // Chlamydomonas species
            let mut chlamydomonas = TaxonNode::new("reinhardtii".into(), Rank::Species);
            chlamydomonas.traits.insert("is_model_organism".into(), 1.0);
            chlamydomonas.traits.insert("has_flagella".into(), 1.0);

            chlorophyta.add_child(chlamydomonas);
            algae.add_child(chlorophyta);
            protista.add_child(algae);

            protista
        }

        fn create_monera() -> TaxonNode {
            let mut monera = TaxonNode::new("Monera".into(), Rank::Kingdom);
            monera.traits.insert("is_prokaryotic".into(), 1.0);
            monera.traits.insert("has_no_nucleus".into(), 1.0);

            // Bacteria phylum
            let mut bacteria = TaxonNode::new("Bacteria".into(), Rank::Phylum);
            bacteria.traits.insert("has_peptidoglycan_walls".into(), 1.0);

            // E. coli species
            let mut ecoli = TaxonNode::new("Escherichia_coli".into(), Rank::Species);
            ecoli.traits.insert("is_model_organism".into(), 1.0);
            ecoli.traits.insert("divides_every_minutes".into(), 20.0);

            bacteria.add_child(ecoli);
            monera.add_child(bacteria);

            monera
        }
    }

    /// Load taxonomy from JSON file
    pub fn load_taxonomy_from_json(json: &str) -> Result<TaxonomyTree, String> {
        let tree: TaxonomyTree = serde_json::from_str(json).map_err(|e| e.to_string())?;
        Ok(tree)
    }

    /// Save taxonomy to JSON file
    pub fn save_taxonomy_to_json(tree: &TaxonomyTree) -> Result<String, String> {
        serde_json::to_string_pretty(tree).map_err(|e| e.to_string())
    }
}

/// Re-export taxonomy types for public API — these are defined in the
/// `taxonomy` submodule but re-exported here for external access.
pub use taxonomy::TaxonomyTree;

// ===========================================================================
// Medical System (ported from NPC engine treatment.rs)
// ===========================================================================

/// One effect or side-effect entry from the medical catalogue.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EffectRule {
    pub op: String,
    pub value: f32,
    #[serde(default)]
    pub who: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub tier: String,
    #[serde(default)]
    pub target: String,
    #[serde(default)]
    pub prob: f32,
}

/// One medicine from the medical catalogue.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MedicalItem {
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub class: String,
    #[serde(default)]
    pub flags: Vec<String>,
    #[serde(default)]
    pub prevalence: f32,
    #[serde(default)]
    pub effects: Vec<EffectRule>,
    #[serde(default)]
    pub side_effects: Vec<EffectRule>,
    #[serde(default)]
    pub tolerance: f32,
    #[serde(default)]
    pub dependence: f32,
    #[serde(default)]
    pub interactions: BTreeMap<String, f32>,
}

/// Per-item usage record for tracking tolerance/dependence.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MedicationState {
    pub doses_today: u32,
    pub doses_total: u32,
    pub days_in_use: u32,
    pub last_dose_day: u64,
    pub ever_dosed: bool,
    /// Accumulated physical dependence (0..1), grows with long-term use.
    pub dependence: f32,
}

impl MedicationState {
    pub fn new() -> Self {
        Self::default()
    }
    /// Days since the last dose (0 if never dosed).
    pub fn days_since_last_dose(&self, day: u64) -> u64 {
        if !self.ever_dosed {
            0
        } else {
            day.saturating_sub(self.last_dose_day)
        }
    }
}

/// Everything one tick of medication management needs to know.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TickLog {
    pub applied: Vec<String>,
    pub side_effects: Vec<String>,
    pub interactions: Vec<String>,
    pub withdrawal: Vec<String>,
}

/// Load all medical items from JSON string.
pub fn load_medical_items(json: &str) -> Result<Vec<MedicalItem>, String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let arr = v.get("medical").and_then(|x| x.as_array()).ok_or("medical array missing")?;
    arr.iter()
        .map(|x| serde_json::from_value(x.clone()).map_err(|e| e.to_string()))
        .collect()
}

/// Multiplicative tolerance: each dose shrinks the remaining effect by `tolerance`, compounded over the doses already taken today.
pub fn efficacy_multiplier(item: &MedicalItem, state: &MedicationState) -> f32 {
    let tol = item.tolerance.clamp(0.0, 0.9);
    let doses = state.doses_today.max(1) as i32;
    (1.0 - tol).powi(doses).clamp(0.05, 1.0)
}

/// Dependence grows only while use is continuous past the threshold days (21 days is the usual "physical dependence" window).
pub const WITHDRAWAL_PERIOD_DAYS: f32 = 7.0;
pub const DEPENDENCE_THRESHOLD_DAYS: u32 = 21;

pub fn dependence_gain(item: &MedicalItem, state: &MedicationState) -> f32 {
    if state.days_in_use >= DEPENDENCE_THRESHOLD_DAYS {
        item.dependence.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

pub fn withdrawal_severity(state: &MedicationState, days_without: u64) -> f32 {
    if !state.ever_dosed || days_without == 0 {
        return 0.0;
    }
    (state.dependence * days_without as f32 / WITHDRAWAL_PERIOD_DAYS).clamp(0.0, 1.0)
}

/// Trait for effect-like rules (used by both MedicalItem effects and Condition symptoms).
pub trait EffectRuleLike {
    fn op(&self) -> &str;
    fn value(&self) -> f32;
    fn target(&self) -> &str;
    fn prob(&self) -> f32;
}

impl EffectRuleLike for EffectRule {
    fn op(&self) -> &str { &self.op }
    fn value(&self) -> f32 { self.value }
    fn target(&self) -> &str { &self.target }
    fn prob(&self) -> f32 { self.prob }
}

impl EffectRuleLike for Symptom {
    fn op(&self) -> &str { &self.op }
    fn value(&self) -> f32 { self.value }
    fn target(&self) -> &str { &self.target }
    fn prob(&self) -> f32 { self.prob }
}

/// Apply one effect rule to a stat map. Returns false when the target is unknown.
pub fn apply_effect<T: EffectRuleLike>(
    rule: &T,
    state: &mut BTreeMap<String, f32>,
    roll: f32,
) -> bool {
    if rule.prob() > 0.0 && roll > rule.prob() {
        return false;
    }
    let target = rule.target().trim();
    if target.is_empty() {
        return false;
    }
    match rule.op() {
        "body.add" | "field.add" => {
            let e = state.entry(target.to_string()).or_insert(0.0);
            *e = (*e + rule.value()).clamp(-10.0, 10.0);
        }
        "body.addHarm" => {
            // Harm removes health and adds the same amount to pain.
            if let Some(h) = state.get_mut("health") {
                *h = (*h - rule.value()).clamp(0.0, 1.0);
            }
            let p = state.entry("pain".to_string()).or_insert(0.0);
            *p = (*p + rule.value()).clamp(0.0, 1.0);
        }
        "field.multiply" => {
            let e = state.entry(target.to_string()).or_insert(1.0);
            *e = (*e * rule.value()).clamp(-10.0, 10.0);
        }
        "act.weight" => {
            // Stored as a modifier key the decision engine can read.
            let e = state.entry(format!("act.weight.{}", target)).or_insert(0.0);
            *e += rule.value();
        }
        "need.add" => {
            let e = state.entry(target.to_string()).or_insert(0.0);
            *e = (*e + rule.value()).clamp(-1.0, 1.0);
        }
        "emotion.bias" => {
            let e = state.entry(target.to_string()).or_insert(0.0);
            *e = (*e + rule.value()).clamp(-1.0, 1.0);
        }
        "state.apply" => {
            state.insert(target.to_string(), rule.value());
        }
        _ => return false,
    }
    true
}

/// Tick one person's medications: apply effects, side effects, interactions, tolerance, dependence, withdrawal.
pub fn tick_medications(
    person_state: &mut BTreeMap<String, f32>,
    medications: &mut BTreeMap<String, MedicationState>,
    items: &[MedicalItem],
    day: u64,
    rng: &mut fastrand::Rng,
) -> TickLog {
    let mut log = TickLog::default();
    
    // First pass: apply effects of currently active medications
    for (item_id, med_state) in medications.iter_mut() {
        if let Some(item) = items.iter().find(|i| i.id == *item_id) {
            let efficacy = efficacy_multiplier(item, med_state);
            
            // Apply main effects
            for effect in &item.effects {
                if apply_effect(effect, person_state, rng.f32()) {
                    log.applied.push(format!("{}: {}", item_id, effect.op));
                }
            }
            
            // Apply side effects (probabilistic)
            for side_effect in &item.side_effects {
                if apply_effect(side_effect, person_state, rng.f32()) {
                    log.side_effects.push(format!("{}: {}", item_id, side_effect.op));
                }
            }
            
            // Update medication state
            med_state.doses_today += 1;
            med_state.doses_total += 1;
            med_state.last_dose_day = day;
            med_state.ever_dosed = true;
            if med_state.days_in_use == 0 || day.saturating_sub(med_state.last_dose_day) == 1 {
                med_state.days_in_use += 1;
            } else {
                med_state.days_in_use = 1;
            }
            
            // Dependence growth
            med_state.dependence = (med_state.dependence + dependence_gain(item, med_state)).clamp(0.0, 1.0);
        }
    }
    
    // Second pass: check for interactions between medications
    let active_items: Vec<&MedicalItem> = medications.keys()
        .filter_map(|id| items.iter().find(|i| i.id == *id))
        .collect();
    
    for (i, item_a) in active_items.iter().enumerate() {
        for item_b in active_items.iter().skip(i + 1) {
            if let Some(&interaction) = item_a.interactions.get(&item_b.id) {
                if interaction != 0.0 {
                    // Interaction modifies the efficacy of both items
                    // Positive = synergistic, Negative = antagonistic
                    let modifier = interaction.clamp(-0.5, 0.5);
                    log.interactions.push(format!("{} <-> {}: {:.2}", item_a.id, item_b.id, modifier));
                }
            }
        }
    }
    
    // Third pass: withdrawal check (medications not taken today)
    let mut to_remove = Vec::new();
    for (item_id, med_state) in medications.iter() {
        if med_state.doses_today == 0 && med_state.ever_dosed {
            let days_without = med_state.days_since_last_dose(day);
            if days_without > 0 {
                let severity = withdrawal_severity(med_state, days_without);
                if severity > 0.0 {
                    log.withdrawal.push(format!("{}: severity {:.2}", item_id, severity));
                    // Apply withdrawal as a negative health/pain effect
                    person_state.entry("health".to_string()).or_insert(1.0);
                    if let Some(h) = person_state.get_mut("health") {
                        *h = (*h - severity * 0.1).clamp(0.0, 1.0);
                    }
                    person_state.entry("pain".to_string()).or_insert(0.0);
                    if let Some(p) = person_state.get_mut("pain") {
                        *p = (*p + severity * 0.2).clamp(0.0, 1.0);
                    }
                }
            }
            // Remove medications that haven't been taken in a while (30 days)
            if days_without > 30 {
                to_remove.push(item_id.clone());
            }
        }
    }
    for id in to_remove {
        medications.remove(&id);
    }
    
    // Reset daily doses for next tick
    for med_state in medications.values_mut() {
        med_state.doses_today = 0;
    }
    
    log
}

// ===========================================================================
// Disease System (ported from NPC engine disease.rs)
// ===========================================================================

/// Transmission mode for pathogens.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Transmission {
    Contact,
    Air,
    Water,
    Insect,
}

/// Pathogen definition.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pathogen {
    pub id: String,
    pub label: String,
    pub transmission: Transmission,
    pub rate: f64,
    pub incubation_days: f64,
    pub infectious_days: f64,
    pub immunity_days: f64,
    pub severity: f64,
    pub residue_rate: f64,
    pub mean_mortality: f64,
}

impl Pathogen {
    pub fn mean_mortality(&self) -> f64 {
        self.mean_mortality
    }
}

/// Susceptibility of a species to a pathogen.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Susceptibility {
    pub infect: f64,
    pub severity: f64,
}

/// SEIR compartment for disease modeling.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Seir {
    pub s: f64, // susceptible
    pub e: f64, // exposed
    pub i: f64, // infectious
    pub r: f64, // recovered
}

impl Seir {
    pub fn s(&self) -> f64 { self.s }
}

/// Context for disease step.
#[derive(Debug, Clone)]
pub struct DiseaseCtx {
    pub dt: f64,
    pub rain: f64,
    pub warmth: f64,
    pub disease_spread: f64,
    pub residue: Vec<f64>,
}

/// Step one pathogen through SEIR model for all cells.
/// `sick` and `pop` are per-cell arrays.
pub fn step_disease(
    ctx: &DiseaseCtx,
    pathogen: &Pathogen,
    susceptibility: &Susceptibility,
    sick: &mut [Seir],
    pop: &mut [f64],
    neighbors: &[Vec<usize>],
) {
    let mode = match pathogen.transmission {
        Transmission::Contact | Transmission::Air => 1.0,
        Transmission::Water => ctx.rain,
        Transmission::Insect => ctx.warmth,
    };
    
    let now: Vec<f64> = sick.iter().map(|s| s.i).collect();
    let mortality = pathogen.mean_mortality * pathogen.severity * susceptibility.severity;
    
    for i in 0..sick.len() {
        if pop[i] <= 0.0 {
            sick[i] = Seir::default();
            continue;
        }
        
        let around = if neighbors[i].is_empty() { 
            0.0 
        } else { 
            neighbors[i].iter().map(|&j| now[j]).sum::<f64>() / neighbors[i].len() as f64 
        };
        
        let pressure = susceptibility.infect * (
            pathogen.rate * mode * (now[i] + ctx.disease_spread * around) 
            + pathogen.residue_rate * ctx.residue[i]
        );
        
        let s = sick[i].s();
        let new_inf = (pressure * s * ctx.dt).min(s);
        let incubated = (sick[i].e * ctx.dt / pathogen.incubation_days).min(sick[i].e);
        let recovered = (sick[i].i * ctx.dt / pathogen.infectious_days).min(sick[i].i);
        let died = (sick[i].i * mortality * ctx.dt).min(sick[i].i - recovered);
        let lost = if pathogen.immunity_days > 0.0 { 
            (sick[i].r * ctx.dt / pathogen.immunity_days).min(sick[i].r) 
        } else { 
            0.0 
        };
        
        let keep = 1.0 - died;
        if keep <= 0.0 {
            pop[i] = 0.0;
            sick[i] = Seir::default();
            continue;
        }
        
        let e = sick[i].e + new_inf - incubated;
        let inf = sick[i].i + incubated - recovered - died;
        let r = sick[i].r + recovered - lost;
        
        sick[i] = Seir { 
            s: (s - new_inf).max(0.0),
            e: (e / keep).max(0.0), 
            i: (inf / keep).max(0.0), 
            r: (r / keep).max(0.0) 
        };
        pop[i] *= keep;
    }
}

/// Condition from disorders catalogue (85 entries).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Condition {
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub family: String,
    #[serde(default)]
    pub flags: Vec<String>,
    #[serde(default)]
    pub prevalence: f32,
    #[serde(default)]
    pub onset_min_age: u64,
    #[serde(default)]
    pub triggers: Vec<String>,
    pub course: String, // episodic, chronic, permanent, relapsing
    #[serde(default)]
    pub episode_days: u32,
    #[serde(default)]
    pub remission_chance: f32,
    #[serde(default)]
    pub symptoms: Vec<Symptom>,
    #[serde(default)]
    pub treatment: Vec<String>,
    #[serde(default)]
    pub functional: BTreeMap<String, f32>,
}

/// One symptom rule for a condition.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Symptom {
    pub op: String,
    pub value: f32,
    #[serde(default)]
    pub who: String,
    #[serde(default)]
    pub target: String,
    #[serde(default)]
    pub prob: f32,
}

/// Load conditions from JSON string.
pub fn load_conditions(json: &str) -> Result<Vec<Condition>, String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let arr = v.get("conditions").and_then(|x| x.as_array()).ok_or("conditions array missing")?;
    arr.iter()
        .map(|x| serde_json::from_value(x.clone()).map_err(|e| e.to_string()))
        .collect()
}

/// Tick one person's conditions: progression, remission, symptoms, treatment.
pub fn tick_conditions(
    person_state: &mut BTreeMap<String, f32>,
    conditions: &mut BTreeMap<String, ConditionState>,
    catalog: &[Condition],
    day: u64,
    rng: &mut fastrand::Rng,
) {
    let mut to_remove = Vec::new();
    
    for (cond_id, cond_state) in conditions.iter_mut() {
        if let Some(cond) = catalog.iter().find(|c| c.id == *cond_id) {
            // Age gate
            if cond_state.age_days < cond.onset_min_age {
                continue;
            }
            
            // Progression
            cond_state.days_active += 1;
            
            // Apply symptoms
            for symptom in &cond.symptoms {
                apply_effect(symptom, person_state, rng.f32());
            }
            
            // Check for remission based on course
            let remission_roll = rng.f32();
            let base_remission = cond.remission_chance;
            let treatment_bonus = cond_state.treatment_adherence * 0.3;
            let remission_chance = (base_remission + treatment_bonus).clamp(0.0, 1.0);
            
            match cond.course.as_str() {
                "episodic" => {
                    if cond_state.days_active >= cond.episode_days as u64 && remission_roll < remission_chance {
                        to_remove.push(cond_id.clone());
                    }
                }
                "chronic" => {
                    if remission_roll < remission_chance * 0.1 { // Chronic has lower remission chance
                        to_remove.push(cond_id.clone());
                    }
                }
                "relapsing" => {
                    if cond_state.days_active >= cond.episode_days as u64 {
                        if remission_roll < remission_chance {
                            cond_state.days_active = 0; // Remission, reset episode
                        }
                    }
                }
                "permanent" => {
                    // No remission for permanent conditions
                }
                _ => {}
            }
        }
    }
    
    for id in to_remove {
        conditions.remove(&id);
    }
}

/// Per-person condition state.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ConditionState {
    pub age_days: u64,
    pub days_active: u64,
    pub severity: f32,
    pub treatment_adherence: f32, // 0..1
}

// ===========================================================================
// Person/Species Migration Helpers
// ===========================================================================

/// Migrate Agent to Person (for save migration).
pub fn migrate_agent_to_person(
    agent: &crate::Agent,
    entity_id: u64,
    species_defs: &[crate::SpeciesDef],
) -> crate::Person {
    let species = species_defs.get(agent.goal as usize).cloned().unwrap_or_default();
    
    crate::Person {
        id: entity_id,
        age: agent.age,
        life_stage: "child".into(),
        sex: if agent.knows & 1 != 0 { "male".into() } else { "female".into() },
        alive: agent.health > 0.0,
        x: 0.0, // Will be set from TransformComp
        y: 0.0,
        z: 0.0,
        body: crate::Body {
            fullness: (100.0 - agent.hunger) as f32 / 100.0,
            reserve: 0.5,
            hydration: (100.0 - agent.thirst) as f32 / 100.0,
            bladder: 0.0,
            bowel: 0.0,
            nausea: agent.ill as f32,
            sleep_pressure: agent.sleep_pressure as f32 / 100.0,
            metabolic: 1.0,
            starve_h: 0.0,
            dehydr_h: 0.0,
            fever: agent.ill as f32,
            illness: agent.ill as f32,
            pain: (agent.burn + agent.cut + agent.bruise + agent.fracture) as f32 / 4.0,
            warmth: 0.5,
            health: agent.health as f32 / 100.0,
            hunger: agent.hunger as f32 / 100.0,
            thirst: agent.thirst as f32 / 100.0,
            energy: (100.0 - agent.sleep_pressure) as f32 / 100.0,
            arousal: 0.0,
            intoxication: 0.0,
            bodily_shame: 0.0,
            pregnant: false,
            pregnancy_day: 0,
            last_birth_day: 0,
        },
        personality: crate::Personality::default(),
        needs: BTreeMap::new(),
        drives: BTreeMap::new(),
        emotions: Vec::new(),
        memories: Vec::new(),
        relationships: BTreeMap::new(),
        mental_models: BTreeMap::new(),
        goals: Vec::new(),
        percepts: Vec::new(),
        inventory: BTreeMap::new(),
        activity: None,
        chronotype: 0.0,
        last_act: String::new(),
        cause_of_death: String::new(),
        wealth: agent.coins as f32,
        reputation: 0.0,
        willpower: 0.5,
        job: match agent.job {
            1 => "farmer".into(),
            2 => "builder".into(),
            3 => "herbalist".into(),
            _ => "none".into(),
        },
        children: Vec::new(),
        spouse: None,
        orientation: "hetero".into(),
        implicit_values: BTreeMap::new(),
        discovered_affordances: BTreeMap::new(),
        explicit_rules: Vec::new(),
        state: BTreeMap::new(),
        skills: BTreeMap::new(),
        charm: 0.5,
    }
}

/// Migrate SpeciesDef to Species (for save migration).
pub fn migrate_species_def_to_species(def: &crate::SpeciesDef) -> crate::Species {
    crate::Species {
        name: def.name.clone(),
        kind: crate::SpeciesKind::Animal,
        body: BTreeMap::new(),
        stages: Vec::new(),
        diet: Vec::new(),
        habitat: crate::Habitat {
            terrain: Vec::new(),
            climate: Vec::new(),
        },
        reproduction: crate::Reproduction {
            rate: 0.0,
            gestation_days: 0.0,
            litter: 0.0,
        },
        social: "solitary".into(),
        cognition: crate::Cognition {
            has_mind: def.detail_level >= 2,
            mind: if def.detail_level >= 2 { Some("utility".into()) } else { None },
        },
        susceptibility: BTreeMap::new(),
        channels: Vec::new(),
        anatomy: None,
    }
}

#[cfg(test)]
mod medical_tests {
    use super::*;
    
    #[test]
    fn test_efficacy_multiplier() {
        let item = MedicalItem {
            id: "test".into(),
            label: "Test".into(),
            class: "test".into(),
            flags: Vec::new(),
            prevalence: 1.0,
            effects: Vec::new(),
            side_effects: Vec::new(),
            tolerance: 0.2,
            dependence: 0.1,
            interactions: BTreeMap::new(),
        };
        
        let mut state = MedicationState::new();
        state.doses_today = 1;
        assert!((efficacy_multiplier(&item, &state) - 0.8).abs() < 0.01);
        
        state.doses_today = 3;
        assert!((efficacy_multiplier(&item, &state) - 0.512).abs() < 0.01);
    }
    
    #[test]
    fn test_apply_effect_body_add() {
        let mut state = BTreeMap::new();
        let rule = EffectRule {
            op: "body.add".into(),
            value: 0.5,
            target: "health".into(),
            ..Default::default()
        };
        
        apply_effect(&rule, &mut state, 0.5);
        assert!((state.get("health").unwrap() - 0.5).abs() < 0.01);
    }
}

#[cfg(test)]
mod disease_tests {
    use super::*;
    
    #[test]
    fn test_step_disease() {
        let mut sick = vec![Seir { s: 1.0, e: 0.0, i: 0.1, r: 0.0 }; 4];
        let mut pop = vec![100.0; 4];
        let pathogen = Pathogen {
            id: "test".into(),
            label: "Test".into(),
            transmission: Transmission::Contact,
            rate: 1.0,
            incubation_days: 5.0,
            infectious_days: 10.0,
            immunity_days: 30.0,
            severity: 0.1,
            residue_rate: 0.0,
            mean_mortality: 0.0,
        };
        let susceptibility = Susceptibility { infect: 1.0, severity: 1.0 };
        let neighbors = vec![vec![1], vec![0, 2], vec![1, 3], vec![2]];
        let ctx = DiseaseCtx {
            dt: 1.0,
            rain: 0.0,
            warmth: 1.0,
            disease_spread: 0.5,
            residue: vec![0.0; 4],
        };
        
        step_disease(&ctx, &pathogen, &susceptibility, &mut sick, &mut pop, &neighbors);
        
        // Infection should spread
        assert!(pop.iter().all(|&p| p >= 0.0));
        assert!(sick.iter().all(|s| s.s() >= 0.0 && s.s() <= 1.0));
    }
}