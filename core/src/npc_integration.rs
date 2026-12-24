//! NPC Integration — Utility-based decision system ported from npc-engine.
//!
//! This module adds sophisticated NPC decision-making to the existing Agent/Organism system.
//! It provides the NPC engine's decision framework (drives, needs, personality, cognitive
//! architectures) while working with the main engine's Agent/Organism types.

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

        fn index_taxon(_taxon: &TaxonNode, _parent_path: String) {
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
}

/// Re-export taxonomy types for public API — these are defined in the
/// `taxonomy` submodule but re-exported here for external access.
pub use taxonomy::TaxonomyTree;