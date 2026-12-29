import * as THREE from 'three';
import { MaterialSpec } from '../data/initialWorld';
import { AssemblyPart, EntityNode } from '../types/niu';
import { ArchPbrName, ensureUv1ForAo, getArchPbr, getBundledGlbClone, getCachedMeshGroup } from './assetGeometryCache';
import { MATERIAL_MAKER_PRESETS, synthesizeMaterialMakerMaps } from './materialMakerEngine';

const HUMAN_MODELS = [
  'human_farmer.glb',
  'human_worker.glb',
  'human_casual.glb',
  'human_adventurer.glb',
  'human_woman_medieval.glb',
  'human_woman_worker.glb',
  'human_woman_casual.glb',
  'human_woman_formal.glb',
];

const HOUSE_MODELS = ['house_1.glb', 'house_2.glb', 'house_3.glb', 'house_4.glb'];
const TREE_MODELS = ['tree_oak.glb', 'tree_oak_2.glb', 'tree_pine.glb', 'tree_birch.glb', 'tree_willow.glb', 'tree_palm.glb'];

function stableHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const HEAVY_MICRO_GLBS = new Set([
  'wood_log.glb',
  'rock.glb',
  'rock_moss.glb',
  'grass_tuft.glb',
  'flowers.glb',
]);

function resolveBundledGlbSpec(entity: EntityNode): { file: string; heightM: number } | null {
  // 1. Authoritative model_path from Rust core scenario/spawn
  const sp = (entity.sourcePath || '').trim().replace(/\\/g, '/');
  if (sp.endsWith('.glb') && (sp.includes('assets/3d/') || !sp.includes('/'))) {
    const file = sp.split('/').pop() || sp;
    if (HEAVY_MICRO_GLBS.has(file)) return null;
    return { file, heightM: HEIGHT_BY_FILE[file] ?? 2.0 };
  }

  // 2. Fallback heuristic mapping by name/kind
  const lower = `${entity.name || ''} ${entity.assetId || ''}`.toLowerCase();
  const h = stableHash(entity.id || entity.name || '0');

  if (entity.partKind === 'agent' || lower.includes('villager')) {
    const job = (entity.job || '').toLowerCase();
    let file: string;
    if (job === 'farmer' || job === 'herder') file = h % 3 === 0 ? 'human_woman_worker.glb' : 'human_farmer.glb';
    else if (job === 'builder' || job === 'lumberjack') file = h % 4 === 0 ? 'human_woman_worker.glb' : 'human_worker.glb';
    else if (job === 'trader') file = h % 2 === 0 ? 'human_woman_formal.glb' : 'human_casual.glb';
    else if (job === 'herbalist' || job === 'cook') file = h % 2 === 0 ? 'human_woman_medieval.glb' : 'human_woman_casual.glb';
    else if (job === 'fisher') file = 'human_adventurer.glb';
    else file = HUMAN_MODELS[h % HUMAN_MODELS.length];
    return { file, heightM: HEIGHT_BY_FILE[file] ?? 1.75 };
  }
  // Tiny/microscopic species keep fast procedural silhouettes; mines use custom geometry
  if (/\b(bacteria|plankton|virus|ant|butterfly|beetle|algae|lichen|moss|cave|mine|quarry)\b/.test(lower)) return null;
  if (/\b(sailboat)\b/.test(lower)) return { file: 'sailboat.glb', heightM: 4.5 };
  if (/\b(barge)\b/.test(lower)) return { file: 'barge.glb', heightM: 2.6 };
  if (/\b(boat|vessel)\b/.test(lower)) return { file: 'boat.glb', heightM: 1.65 };

  if (lower.includes('school')) return { file: 'school.glb', heightM: 8.6 };
  if (lower.includes('clinic')) return { file: 'clinic.glb', heightM: 6.6 };
  if (lower.includes('hall')) return { file: 'hall.glb', heightM: 9.2 };
  if (lower.includes('inn') || lower.includes('bakery')) return { file: 'inn.glb', heightM: 7.8 };
  if (lower.includes('smith')) return { file: 'smithy.glb', heightM: 6.0 };
  if (lower.includes('windmill') || lower.includes('mill')) {
    if (lower.includes('lumber') || lower.includes('saw')) return { file: 'lumbermill.glb', heightM: 6.8 };
    return { file: 'mill.glb', heightM: 11.5 };
  }
  if (lower.includes('barn') || lower.includes('stable')) return { file: 'barn.glb', heightM: 6.6 };
  if (lower.includes('shrine') || lower.includes('temple')) return { file: 'shrine.glb', heightM: 5.8 };
  if (lower.includes('stall')) return { file: h % 2 === 0 ? 'market_stall_1.glb' : 'market_stall_2.glb', heightM: 2.75 };
  if (lower.includes('market')) return { file: 'market.glb', heightM: 4.2 };
  if (lower.includes('farm') || lower.includes('crop')) return { file: 'farm_plot.glb', heightM: 2.4 };
  if (lower.includes('dock')) return { file: 'dock.glb', heightM: 3.6 };
  if (lower.includes('watchtower') || lower.includes('tower')) return { file: 'watchtower.glb', heightM: 10.5 };
  if (lower.includes('well')) return { file: 'well.glb', heightM: 2.5 };
  if (lower.includes('hut')) return { file: 'hut.glb', heightM: 4.4 };
  if (lower.includes('cottage')) return { file: 'cottage.glb', heightM: 5.8 };
  if (lower.includes('house') || entity.partKind === 'structure') {
    return { file: HOUSE_MODELS[h % HOUSE_MODELS.length], heightM: 6.8 };
  }
  if (lower.includes('cow')) return { file: h % 4 === 0 ? 'bull.glb' : 'cow.glb', heightM: 1.48 };
  if (lower.includes('horse') || lower.includes('donkey')) return { file: lower.includes('donkey') ? 'donkey.glb' : 'horse.glb', heightM: 1.68 };
  if (lower.includes('sheep')) return { file: 'sheep.glb', heightM: 0.92 };
  if (lower.includes('dog')) return { file: h % 2 === 0 ? 'dog.glb' : 'dog_shiba.glb', heightM: 0.62 };
  if (lower.includes('fox') || lower.includes('cat')) return { file: 'fox.glb', heightM: 0.48 };
  if (lower.includes('wolf') || lower.includes('predator')) return { file: 'wolf.glb', heightM: 0.82 };
  if (lower.includes('deer') || lower.includes('grazer')) return { file: 'deer.glb', heightM: 1.45 };
  if (lower.includes('fish')) return { file: h % 2 === 0 ? 'fish.glb' : 'fish_2.glb', heightM: 0.24 };
  if (lower.includes('rat')) return { file: 'rat.glb', heightM: 0.16 };
  if (lower.includes('snake')) return { file: 'snake.glb', heightM: 0.22 };
  if (lower.includes('frog')) return { file: 'frog.glb', heightM: 0.14 };
  if (lower.includes('pine')) return { file: 'tree_pine.glb', heightM: 12.0 };
  if (lower.includes('palm')) return { file: 'tree_palm.glb', heightM: 8.8 };
  if (lower.includes('willow')) return { file: 'tree_willow.glb', heightM: 9.5 };
  if (lower.includes('birch')) return { file: 'tree_birch.glb', heightM: 10.0 };
  if (lower.includes('oak') || lower.includes('tree')) return { file: TREE_MODELS[h % TREE_MODELS.length], heightM: 10.0 };
  if (lower.includes('fungi') || lower.includes('mushroom')) return { file: 'mushroom.glb', heightM: 0.24 };
  if (lower.includes('fern')) return { file: 'fern.glb', heightM: 0.68 };
  if (lower.includes('flower')) return null;
  if (lower.includes('wheat')) return { file: 'wheat.glb', heightM: 1.05 };
  if (lower.includes('grass')) return null;
  if (lower.includes('bush') || lower.includes('shrub')) return { file: h % 2 === 0 ? 'bush.glb' : 'bush_berries.glb', heightM: 1.35 };
  if (lower.includes('moss') && lower.includes('rock')) return null;
  if (lower.includes('barrel')) return { file: 'barrel.glb', heightM: 0.88 };
  if (lower.includes('crate')) return { file: 'crate.glb', heightM: 0.75 };
  if (lower.includes('cart')) return { file: 'cart.glb', heightM: 1.75 };
  if (lower.includes('fence')) return { file: 'fence.glb', heightM: 1.15 };
  if (lower.includes('hay')) return { file: 'hay.glb', heightM: 1.15 };
  if (lower.includes('bench')) return { file: 'bench.glb', heightM: 0.85 };
  if (lower.includes('bonfire') || lower.includes('fire')) return { file: 'bonfire.glb', heightM: 0.95 };
  if (lower.includes('lantern')) return { file: 'lantern.glb', heightM: 0.45 };
  if (lower.includes('pot')) return { file: 'pot.glb', heightM: 0.42 };
  if (lower.includes('chair')) return { file: 'chair.glb', heightM: 0.90 };
  if (lower.includes('table')) return { file: 'table.glb', heightM: 0.78 };
  if (lower.includes('bed')) return { file: 'bed.glb', heightM: 1.15 };
  if (lower.includes('wardrobe')) return { file: 'wardrobe.glb', heightM: 2.00 };
  if (lower.includes('stove')) return { file: 'stove.glb', heightM: 1.10 };
  if (lower.includes('log')) return null;
  if (lower.includes('rock') || lower.includes('boulder') || entity.partKind === 'rock') return null;
  return null;
}

const HEIGHT_BY_FILE: Record<string, number> = {
  // Architecture (true SI meters relative to 1.72m adult human)
  'house_1.glb': 6.6, 'house_2.glb': 7.0, 'house_3.glb': 7.2, 'house_4.glb': 6.4,
  'hut.glb': 4.4, 'cottage.glb': 5.8, 'hall.glb': 9.2, 'school.glb': 8.6, 'clinic.glb': 6.6,
  'inn.glb': 7.8, 'smithy.glb': 6.0, 'mill.glb': 11.5, 'lumbermill.glb': 6.8, 'barn.glb': 6.6,
  'shrine.glb': 5.8, 'market.glb': 4.2, 'market_stall_1.glb': 2.75, 'market_stall_2.glb': 2.75,
  'farm_plot.glb': 2.4, 'dock.glb': 3.6, 'watchtower.glb': 10.5, 'well.glb': 2.5,
  // Furniture & street props (all Poly Haven 1K props explicitly calibrated!)
  'lantern.glb': 0.45, 'pot.glb': 0.42, 'chair.glb': 0.90, 'table.glb': 0.78,
  'bed.glb': 1.15, 'wardrobe.glb': 2.00, 'stove.glb': 1.10,
  'fence.glb': 1.15, 'cart.glb': 1.75, 'barrel.glb': 0.88, 'crate.glb': 0.75, 'hay.glb': 1.15,
  'bench.glb': 0.85, 'bonfire.glb': 0.95, 'rock.glb': 2.2, 'wood_log.glb': 0.85,
  // Humans (avg 1.72m)
  'human_farmer.glb': 1.76, 'human_worker.glb': 1.78, 'human_casual.glb': 1.74,
  'human_adventurer.glb': 1.78, 'human_woman_medieval.glb': 1.65, 'human_woman_worker.glb': 1.66,
  'human_woman_casual.glb': 1.64, 'human_woman_formal.glb': 1.67,
  // Animals (realistic SI shoulder/head height)
  'cow.glb': 1.48, 'bull.glb': 1.58, 'horse.glb': 1.68, 'donkey.glb': 1.25,
  'dog.glb': 0.62, 'dog_shiba.glb': 0.50, 'fox.glb': 0.48, 'wolf.glb': 0.82,
  'deer.glb': 1.45, 'sheep.glb': 0.92, 'fish.glb': 0.24, 'fish_2.glb': 0.28,
  'rat.glb': 0.16, 'snake.glb': 0.22, 'frog.glb': 0.14,
  // Flora & trees
  'tree_oak.glb': 10.0, 'tree_oak_2.glb': 9.0, 'tree_pine.glb': 12.0, 'tree_palm.glb': 8.8,
  'tree_willow.glb': 9.5, 'tree_birch.glb': 10.0, 'bush.glb': 1.35, 'bush_berries.glb': 1.45,
  'fern.glb': 0.68, 'grass_tuft.glb': 0.42, 'rock_moss.glb': 1.6,
  'wheat.glb': 1.05, 'flowers.glb': 0.32, 'mushroom.glb': 0.24,
};

const FALLBACK_MATERIAL_COLORS: Record<string, string> = {
  dirt: '#6E5840',
  mud: '#423528',
  soil: '#5E4D3B',
  topsoil: '#4E6E3E',
  grass: '#3B6E30',
  farmland: '#5B4530',
  gravel: '#7F7E7A',
  sand: '#C2AE80',
  stone: '#666D77',
  rock: '#666D77',
  clay: '#9E6346',
  path: '#7D7265',
  cobble: '#7D7265',
  wood: '#9C734B',
  woodplanks: '#9C734B',
  pinewood: '#7E5A3A',
  coastalmoss: '#4E7D44',
  copperbronze: '#B57B4C',
  galvanizedsteel: '#8D99A6',
  water: '#205579',
};

export function getMaterialColorHex(
  materialName: string,
  specs: MaterialSpec[]
): string {
  const lower = (materialName || '').trim().toLowerCase();
  const found = specs.find(
    (m) => m.id.toLowerCase() === lower || m.name.toLowerCase() === lower
  );
  if (found?.color) return found.color;
  return FALLBACK_MATERIAL_COLORS[lower] ?? '#6E747E';
}

export function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.userData?.sharedAsset) return;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material.dispose();
      }
    }
  });
}

function makeMat(
  color: string | number,
  roughness = 0.78,
  metalness = 0.05,
  emissive?: number,
  emissiveIntensity = 0
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive: emissive ?? 0x000000,
    emissiveIntensity,
  });
}

const MEDIEVAL_OUTFIT_PALETTES = [
  '#4f6246', '#6b5344', '#3f5266', '#7a5c3c',
  '#5d4d5b', '#7b6f52', '#4c5e61', '#6e4742',
  '#5a6642', '#7d7463', '#49526b', '#634f38',
];
const weatheredMatCache = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Lightweight Sifu-inspired painterly rim lighting + subtle cool-teal shadow lift.
 * Uses a distinct customProgramCacheKey so Three.js compiles and caches it once.
 */
function applySifuPainterlyRim(mat: THREE.MeshStandardMaterial): void {
  if ((mat as unknown as { userData?: { niuSifuRim?: boolean } }).userData?.niuSifuRim) return;
  mat.userData = { ...(mat.userData || {}), niuSifuRim: true };
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 vSifuWN;\nvarying vec3 vSifuWP;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n' +
          'vSifuWN = normalize(mat3(modelMatrix) * objectNormal);\n' +
          'vSifuWP = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader =
      'varying vec3 vSifuWN;\nvarying vec3 vSifuWP;\n' +
      shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        [
          '{',
          '  vec3 sN = normalize(vSifuWN);',
          '  vec3 sV = normalize(cameraPosition - vSifuWP);',
          '  float sFr = pow(clamp(1.0 - max(dot(sN, sV), 0.0), 0.0, 1.0), 3.0);',
          '  float sTop = smoothstep(-0.2, 0.75, sN.y);',
          '  gl_FragColor.rgb += mix(vec3(0.06, 0.14, 0.19), vec3(1.0, 0.86, 0.65), sTop) * sFr * 0.22;',
          '}',
          '#include <dithering_fragment>',
        ].join('\n')
      );
  };
  mat.customProgramCacheKey = () => 'niu-sifu-rim-v1';
}

function applyEntityMaterialAndWeathering(
  root: THREE.Object3D,
  entity: EntityNode,
  materialSpecs: MaterialSpec[]
): void {
  if (entity.partKind === 'agent' || entity.partKind === 'plant') return;
  const spec = materialSpecs.find(
    (m) => m.id === entity.material || m.name.toLowerCase() === (entity.material || '').toLowerCase()
  );
  const condBucket = Math.round((entity.condition ?? 100) / 10) * 10;
  const hydBucket = Math.round((entity.hydration ?? 0.3) * 5) / 5;
  const mossBucket = Math.round(((entity.colonization?.percent ?? 0) as number) / 10) * 10;
  const saltBucket = Math.round((entity.saltMolKg ?? 0) * 2) / 2;
  const uvHigh = (entity.sunUv ?? 0.5) > 0.75;
  const isCustomMat = Boolean(
    spec &&
      entity.material &&
      !['WoodPlanks', 'PineWood'].includes(entity.material) &&
      (entity.partKind === 'primitive' || entity.partKind === 'prop' || entity.partKind === 'rock' || entity.partKind === 'structure')
  );
  const needsWeather = condBucket < 92 || hydBucket > 0.55 || mossBucket >= 10 || saltBucket > 0.4 || uvHigh;
  if (!isCustomMat && !needsWeather) return;

  const targetCol = spec ? new THREE.Color(spec.color) : null;
  const mossCol = new THREE.Color('#466636');
  const saltCol = new THREE.Color('#d6d4cc');

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let changed = false;
    const next = mats.map((rawMat) => {
      const sm = rawMat as THREE.MeshStandardMaterial;
      if (!sm || !('roughness' in sm) || !sm.color) return rawMat;
      const mn = (sm.name || '').toLowerCase();
      if (/glass|window|glow|flame|fire|water|leaf|leaves|grass|cloth|fabric/.test(mn)) return rawMat;
      const key = `${sm.uuid}|${entity.material}|${condBucket}|${hydBucket}|${mossBucket}|${saltBucket}|${uvHigh ? 1 : 0}`;
      const cached = weatheredMatCache.get(key);
      if (cached) {
        changed = true;
        return cached;
      }
      const cloned = sm.clone();
      if (isCustomMat && targetCol) {
        cloned.color.lerp(targetCol, entity.partKind === 'structure' ? 0.45 : 0.65);
        if (spec) {
          cloned.roughness = spec.roughness;
          cloned.metalness = spec.metalness;
        }
      }
      // Decay darkening & roughening
      if (condBucket < 92) {
        const d = Math.max(0, Math.min(1, (100 - condBucket) / 100));
        cloned.color.multiplyScalar(1 - d * 0.34);
        cloned.roughness = Math.min(0.98, cloned.roughness + d * 0.25);
      }
      // Dampening: darker wet albedo & lower roughness sheen
      if (hydBucket > 0.55) {
        const w = Math.max(0, Math.min(1, (hydBucket - 0.5) * 1.4));
        cloned.color.multiplyScalar(1 - w * 0.22);
        cloned.roughness = Math.max(0.28, cloned.roughness - w * 0.28);
      }
      // Biological moss colonization
      if (mossBucket >= 10) {
        cloned.color.lerp(mossCol, Math.min(0.55, mossBucket / 120));
        cloned.roughness = Math.min(0.98, cloned.roughness + 0.12);
      }
      // Chemical salt crust / UV bleaching discoloration
      if (saltBucket > 0.4 || uvHigh) {
        const s = Math.min(0.32, (saltBucket > 0.4 ? (saltBucket - 0.4) * 0.25 : 0) + (uvHigh ? 0.12 : 0));
        cloned.color.lerp(saltCol, s);
      }
      applySifuPainterlyRim(cloned);
      cloned.needsUpdate = true;
      weatheredMatCache.set(key, cloned);
      changed = true;
      return cloned;
    });
    if (changed) {
      mesh.material = Array.isArray(mesh.material) ? next : next[0];
    }
  });
}

const outfitMatCache = new Map<string, THREE.MeshStandardMaterial>();

function getTintedOutfitMaterial(src: THREE.MeshStandardMaterial, hex: string): THREE.MeshStandardMaterial {
  const key = `${src.uuid}|${hex}`;
  const cached = outfitMatCache.get(key);
  if (cached) return cached;
  const cloned = src.clone();
  if (cloned.color) {
    cloned.color.lerp(new THREE.Color(hex), 0.58);
  } else {
    cloned.color = new THREE.Color(hex);
  }
  cloned.roughness = 0.88;
  cloned.metalness = 0.04;
  applySifuPainterlyRim(cloned);
  cloned.needsUpdate = true;
  outfitMatCache.set(key, cloned);
  return cloned;
}

export function buildEntityMeshGroup(
  entity: EntityNode,
  materialSpecs: MaterialSpec[],
  wireframe = false,
  // Active Animate rig bones (creature presets included): organism
  // body plans scale from these bone lengths when names match.
  rigBones?: Array<{ name: string; lengthM: number }>
): THREE.Group {
  const group = new THREE.Group();
  group.name = entity.id;
  group.userData = { entityId: entity.id };

  const spec =
    materialSpecs.find((m) => m.id === entity.material) ?? materialSpecs[0];
  const baseColor = new THREE.Color(spec.color);
  // Subtle weathering darkening based on years & condition
  const ageShade = Math.max(0.65, Math.min(1, entity.condition / 100));
  baseColor.multiplyScalar(0.82 + 0.18 * ageShade);

  const hasMoss = Boolean(entity.colonization && entity.colonization.percent > 3);
  const cachedImported = getCachedMeshGroup(entity.sourcePath);
  const glbSpec = !cachedImported ? resolveBundledGlbSpec(entity) : null;
  const bundledClone = glbSpec ? getBundledGlbClone(glbSpec.file, glbSpec.heightM) : null;

  if (cachedImported) {
    group.add(cachedImported);
  } else if (bundledClone) {
    // Age-accurate human SI scaling (infants ~0.73m, children ~0.96-1.75m, elders slightly stooped)
    // plus subtle adult height variation & cached medieval cloth/tunic tint palettes.
    if (entity.partKind === 'agent') {
      const h = stableHash(entity.id || entity.name || '0');
      const adultVar = 0.94 + ((h % 14) / 100);
      if (typeof entity.age === 'number' && entity.age >= 0) {
        if (entity.age < 250) {
          bundledClone.scale.multiplyScalar(0.42);
        } else if (entity.age < 1000) {
          const s = 0.55 + 0.45 * ((entity.age - 250) / 750);
          bundledClone.scale.multiplyScalar(s * adultVar);
        } else if (entity.age > 8500) {
          bundledClone.scale.set(adultVar, 0.94 * adultVar, adultVar);
        } else {
          bundledClone.scale.multiplyScalar(adultVar);
        }
      } else {
        bundledClone.scale.multiplyScalar(adultVar);
      }

      const paletteHex = MEDIEVAL_OUTFIT_PALETTES[h % MEDIEVAL_OUTFIT_PALETTES.length];
      bundledClone.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.material) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        let changed = false;
        const next = mats.map((rawMat) => {
          const sm = rawMat as THREE.MeshStandardMaterial;
          if (!sm || !('roughness' in sm) || !sm.color) return rawMat;
          const mn = (sm.name || '').toLowerCase();
          if (/skin|face|head|hand|arm|ear|lip|neck|eye|mouth|tooth|hair|beard|leather|boot|shoe|belt/.test(mn)) {
            return rawMat;
          }
          changed = true;
          return getTintedOutfitMaterial(sm, paletteHex);
        });
        if (changed) {
          m.material = Array.isArray(m.material) ? next : next[0];
        }
      });
    } else if (entity.partKind === 'plant') {
      const h = stableHash(entity.id || entity.name || '0');
      const rawMul = (entity.sizeMul ?? 1.0) * (0.88 + ((h % 25) / 100));
      bundledClone.scale.multiplyScalar(Math.max(0.72, Math.min(1.28, rawMul)));
    }
    group.add(bundledClone);
    group.userData = { ...group.userData, isGlb: true, glbFile: glbSpec!.file };
  } else if (/\b(boat|vessel|barge)\b/i.test(`${entity.name} ${entity.assetId}`)) {
    const woodPbr = getArchPbr('wood', 1.5);
    const fabricPbr = getArchPbr('fabric', 1.8);
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xc29e7e, map: woodPbr.map, normalMap: woodPbr.normalMap,
      roughnessMap: woodPbr.roughnessMap, roughness: 1.0, metalness: 0.04,
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0xd9b894, map: woodPbr.map, normalMap: woodPbr.normalMap,
      roughnessMap: woodPbr.roughnessMap, roughness: 1.0, metalness: 0.03,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x8f6b4e, map: woodPbr.map, normalMap: woodPbr.normalMap,
      roughnessMap: woodPbr.roughnessMap, roughness: 1.0, metalness: 0.05,
    });
    const mastMat = new THREE.MeshStandardMaterial({
      color: 0xb6916e, map: woodPbr.map, normalMap: woodPbr.normalMap,
      roughnessMap: woodPbr.roughnessMap, roughness: 1.0, metalness: 0.02,
    });
    const sailMat = new THREE.MeshStandardMaterial({
      color: 0xf4ecd9, map: fabricPbr.map, normalMap: fabricPbr.normalMap,
      roughnessMap: fabricPbr.roughnessMap, roughness: 1.0, metalness: 0.0,
      side: THREE.DoubleSide,
    });
    // Backlit subsurface scattering on billowing canvas sail
    sailMat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying vec3 vBoatWP;\n' +
        shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvBoatWP = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
      shader.fragmentShader =
        'varying vec3 vBoatWP;\n' +
        shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          '{ vec3 bV = normalize(cameraPosition - vBoatWP); float bSss = pow(clamp(dot(bV, -normalize(vec3(0.45, 0.55, 0.5))), 0.0, 1.0), 2.8); gl_FragColor.rgb += vec3(1.0, 0.85, 0.58) * bSss * 0.35; }\n#include <dithering_fragment>'
        );
    };
    sailMat.customProgramCacheKey = () => 'niu-sail-sss-v18';

    // Keel & curved hull body
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.72, 5.4), hullMat);
    hull.position.set(0, 0.36, 0);
    group.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(1.45, 2.1, 4), hullMat);
    bow.rotation.x = Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.scale.set(0.95, 0.65, 1.0);
    bow.position.set(0, 0.52, 3.65);
    group.add(bow);
    const stern = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.85, 0.9), trimMat);
    stern.position.set(0, 0.54, -2.95);
    group.add(stern);
    // Deck & cross benches
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.14, 4.9), deckMat);
    deck.position.set(0, 0.74, 0);
    group.add(deck);
    for (const bz of [-1.4, 0.0, 1.4]) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 0.42), trimMat);
      bench.position.set(0, 0.94, bz);
      group.add(bench);
    }
    // Side gunwales
    for (const gx of [-1.12, 1.12]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 5.5), trimMat);
      rail.position.set(gx, 0.88, 0);
      group.add(rail);
    }
    // Tall timber mast, yardarm & curved canvas sail
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 5.2, 8), mastMat);
    mast.position.set(0, 3.25, 0.3);
    group.add(mast);
    const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.3, 6), mastMat);
    yard.rotation.z = Math.PI / 2;
    yard.position.set(0, 4.85, 0.3);
    group.add(yard);
    const sailGeo = new THREE.PlaneGeometry(3.0, 3.1, 6, 8);
    const sp = sailGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < sp.count; i++) {
      const u = sp.getX(i) / 1.5;
      const v = sp.getY(i) / 1.55;
      sp.setZ(i, Math.cos(u * 1.15) * Math.cos(v * 1.15) * 0.42);
    }
    sailGeo.computeVertexNormals();
    const sail = new THREE.Mesh(sailGeo, sailMat);
    sail.position.set(0, 3.25, 0.46);
    group.add(sail);
    // Warm bow lantern mounted on a small upright bow post
    const bowPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.15, 6), mastMat);
    bowPost.position.set(0, 1.25, 3.85);
    group.add(bowPost);
    const bowLantern = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.16, 0),
      makeMat(0xffd27d, 0.3, 0.1, 0xffaa44, 0.9)
    );
    bowLantern.position.set(0, 1.88, 3.85);
    group.add(bowLantern);
    // Rigging stay lines from mast top to bow & stern
    const ropeMat = makeMat(0x4b3b2a, 0.95, 0.0);
    const frontStay = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 4.9, 4), ropeMat);
    frontStay.position.set(0, 3.4, 2.05);
    frontStay.rotation.x = 0.72;
    group.add(frontStay);
    const backStay = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 4.9, 4), ropeMat);
    backStay.position.set(0, 3.4, -1.35);
    backStay.rotation.x = -0.64;
    group.add(backStay);
    for (const ox of [-1.24, 1.24]) {
      const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.1, 5), mastMat);
      oar.rotation.x = Math.PI / 2;
      oar.position.set(ox, 1.04, -0.3);
      group.add(oar);
    }
    group.userData = { ...group.userData, isBuoyantBoat: true };
  } else if (/\b(mine|quarry)\b/i.test(`${entity.name} ${entity.assetId}`)) {
    const stonePbr = getArchPbr('stonewall', 1.5);
    const woodPbr = getArchPbr('wood', 1.5);
    const stoneM = new THREE.MeshStandardMaterial({
      color: 0xb8bdc4, map: stonePbr.map, normalMap: stonePbr.normalMap,
      roughnessMap: stonePbr.roughnessMap, roughness: 1.0, metalness: 0.04,
    });
    const beamM = new THREE.MeshStandardMaterial({
      color: 0xaa835f, map: woodPbr.map, normalMap: woodPbr.normalMap,
      roughnessMap: woodPbr.roughnessMap, roughness: 1.0, metalness: 0.04,
    });
    for (const [rx, ry, rz, s] of [[-2.6, 0.8, 0.4, 1.5], [2.4, 0.9, -0.3, 1.6], [0.2, 0.5, -1.8, 1.4], [-1.5, 0.4, 2.1, 0.9]]) {
      const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), stoneM);
      boulder.position.set(rx, ry, rz);
      boulder.scale.set(1.2, 0.82, 1.1);
      group.add(boulder);
    }
    for (const bx of [-1.3, 1.3]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.6, 0.28), beamM);
      p.position.set(bx, 1.3, 0.8);
      group.add(p);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.34, 0.36), beamM);
    lintel.position.set(0, 2.6, 0.8);
    group.add(lintel);
  } else if (entity.partKind === 'structure') {
    const stoneMat = makeMat(0x5d646d, 0.9, 0.04);
    const woodMat = makeMat(baseColor.getHex(), spec.roughness, spec.metalness);
    const roofMat = makeMat(0x463a35, 0.85, 0.05);
    const glassMat = makeMat(0x9ecaff, 0.2, 0.1, 0x9ecaff, 0.55);
    const chimneyMat = makeMat(0x6e4f46, 0.9, 0.02);

    // Stone foundation plinth
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.35, 2.6), stoneMat);
    base.position.set(0, 0.175, 0);
    group.add(base);

    // Main timber walls
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.9, 1.55, 2.2), woodMat);
    body.position.set(0, 1.125, 0);
    group.add(body);

    // Porch deck & posts
    const porch = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.14, 0.85), woodMat);
    porch.position.set(0, 0.32, 1.45);
    group.add(porch);

    for (const px of [-1.35, 1.35]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.45, 8), woodMat);
      post.position.set(px, 1.05, 1.75);
      group.add(post);
    }

    // Pitched Gable Roof (4-sided prism via cone/box bevel)
    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.45, 1.15, 4), roofMat);
    roof.position.set(0, 2.45, 0.1);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.05, 1, 0.92);
    group.add(roof);

    // Chimney
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.1, 0.38), chimneyMat);
    chimney.position.set(0.85, 2.55, -0.55);
    group.add(chimney);

    // Door & glowing windows
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.12, 0.08), makeMat(0x5c3c24, 0.8));
    door.position.set(0, 0.91, 1.11);
    group.add(door);

    for (const wx of [-0.88, 0.88]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 0.08), glassMat);
      win.position.set(wx, 1.2, 1.11);
      group.add(win);
    }
  } else if (entity.partKind === 'prop') {
    const kindKey = (entity.assetId || entity.nodeType || '').toLowerCase();
    const isParcel = kindKey === 'parcel';
    const isMarket = kindKey === 'market';
    const isWell = kindKey === 'well' || /\bwell\b/i.test(entity.name || '');

    if (isParcel) {
      const nm = (entity.name || '').toLowerCase();
      const isDarkTimber = /roof|post|beam|frame|door|gate|fence|timber|wood/.test(nm);
      const blockColor = isDarkTimber ? 0x6b4f38 : 0x8b7b66;
      const blockMat = makeMat(blockColor, 0.86, 0.04);
      const block = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), blockMat);
      block.position.y = 0.5;
      group.add(block);
    } else if (isMarket) {
      const woodMat = makeMat(0x6b4f38, 0.84, 0.04);
      const counterMat = makeMat(0x8b7b66, 0.86, 0.03);
      const clothA = makeMat(0x4e6e8e, 0.9, 0.0);
      const clothB = makeMat(0xc9b896, 0.9, 0.0);

      // Counter base
      const counter = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.42, 0.72), counterMat);
      counter.position.y = 0.21;
      group.add(counter);

      // Table top lip
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.07, 0.82), woodMat);
      top.position.y = 0.455;
      group.add(top);

      // Four corner posts
      for (const px of [-0.54, 0.54]) {
        for (const pz of [-0.34, 0.34]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.08, 0.07), woodMat);
          post.position.set(px, 0.54, pz);
          group.add(post);
        }
      }

      // Striped cloth canopy roof
      const stripeCount = 5;
      const stripeW = 1.32 / stripeCount;
      for (let i = 0; i < stripeCount; i++) {
        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(stripeW, 0.06, 0.96),
          i % 2 === 0 ? clothA : clothB
        );
        stripe.position.set(-0.66 + stripeW * (i + 0.5), 1.11, 0);
        stripe.rotation.x = 0.14;
        group.add(stripe);
      }
    } else if (isWell) {
      const stoneMat = makeMat(0x6c737b, 0.9, 0.04);
      const waterMat = makeMat(0x285a78, 0.18, 0.25);
      const woodMat = makeMat(0x6b4f38, 0.85, 0.04);
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.5, 16, 1, true), stoneMat);
      ring.position.y = 0.25;
      group.add(ring);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.07, 8, 16), stoneMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.5;
      group.add(rim);
      const surface = new THREE.Mesh(new THREE.CircleGeometry(0.4, 16), waterMat);
      surface.rotation.x = -Math.PI / 2;
      surface.position.y = 0.36;
      group.add(surface);
      for (const px of [-0.42, 0.42]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 0.06), woodMat);
        post.position.set(px, 0.72, 0);
        group.add(post);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.07, 0.08), woodMat);
      beam.position.set(0, 1.2, 0);
      group.add(beam);
    } else {
      const staveMat = makeMat(baseColor.getHex(), spec.roughness, spec.metalness);
      const hoopMat = makeMat(0x7c8691, 0.32, 0.85);

      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.31, 0.9, 16), staveMat);
      drum.position.y = 0.45;
      group.add(drum);

      const belly = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.42, 16), staveMat);
      belly.position.y = 0.45;
      group.add(belly);

      for (const hy of [0.16, 0.45, 0.74]) {
        const hoop = new THREE.Mesh(
          new THREE.TorusGeometry(hy === 0.45 ? 0.365 : 0.335, 0.018, 8, 20),
          hoopMat
        );
        hoop.rotation.x = Math.PI / 2;
        hoop.position.y = hy;
        group.add(hoop);
      }
    }
  } else if (entity.partKind === 'plant') {
    // Organism morphology from the core species snapshot (scene v5+):
    // growth-scaled producers with branch crowns, animal bodies, and
    // microbial blobs — sized by species height/crown × size override.
    const sp = entity.organismSpecies ?? 0;
    const sizeMul = entity.sizeMul ?? 1;
    const growth = Math.min(1, Math.max(0.15, 0.22 + (entity.massKg || 0.4) * 0.06)) * sizeMul;
    const H = Math.max(0.05, (entity.orgHeightM || 3.8) * growth);
    const C = Math.max(0.04, (entity.orgCrownM || 1.6) * growth);
    const branches = Math.max(1, entity.orgBranches || 2);
    // Per-instance deterministic variation: seeded by entity id so each
    // individual always looks the same way, but different individuals
    // differ. Environment, sickness, age and reproductive cycle further
    // shift colours/shape over time.
    let seedNum = (() => {
      let h = 2166136261;
      const s = String(entity.id);
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
      return Math.abs(h) || 7;
    })();
    const rnd = () => { seedNum = (Math.imul(seedNum, 1103515245) + 12345) & 0x7fffffff; return seedNum / 0x7fffffff; };
    const envWater = entity.orgEnvWater ?? 0.3;
    const envTempC = entity.orgEnvTempC ?? 20;
    const envPollution = entity.orgEnvPollution ?? 0;
    const sick = entity.orgSick ?? 0;
    const age = entity.organismAge ?? 0;
    const cyclePhase = (age % 40) / 40;
    const fertile = cyclePhase < 0.35 && (entity.orgUrgeKind === 2 || (entity.orgUrge ?? 0) > 0.4);
    const pregnant = fertile ? Math.sin((cyclePhase / 0.35) * Math.PI) * 0.35 : 0;
    const nm = (entity.name || '').toLowerCase();
    const isSnake = nm.includes('snake') || nm.includes('serpent');
    const isButterfly = nm.includes('butterfly') || nm.includes('moth');
    const isBird = nm.includes('bird');
    const isBeetle = nm.includes('beetle') || nm.includes('insect') || nm.includes('spider');
    const isFish = nm.includes('fish') || nm.includes('shark');
    const eggLayer = isBird || isSnake || isBeetle;
    const wantEggs = eggLayer && fertile;
    const tintHex = (hex: number, target: number, amt: number) =>
      new THREE.Color(hex).lerp(new THREE.Color(target), Math.max(0, Math.min(1, amt))).getHex();
    // Skeleton preset consumption: bone lengths from the active rig
    // (Animate creature presets or an imported rig) scale this
    // creature's body plan. Unmatched names fall back to defaults.
    const boneLen = (n: string) => rigBones?.find((b) => b.name === n)?.lengthM;
    const boneScale = (names: string[], dflt: number) => {
      const vals = names.map((n) => boneLen(n)).filter((v): v is number => v != null);
      if (!vals.length) return 1;
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      return Math.max(0.35, Math.min(3, avg / dflt));
    };
    const addEggs = (parent: THREE.Group, baseY: number, spread: number) => {
      const eggMat = makeMat(0xe8e0c8, 0.55, 0.0);
      for (let i = 0; i < 3; i++) {
        const egg = new THREE.Mesh(new THREE.SphereGeometry(C * 0.16, 8, 8), eggMat);
        egg.scale.set(0.8, 1.15, 0.8);
        egg.position.set((rnd() - 0.5) * spread, baseY + C * 0.1, (rnd() - 0.5) * spread);
        parent.add(egg);
      }
    };
    const trunkMat = makeMat(baseColor.getHex(), 0.9, 0.02);
    const isAnimal = sp === 1 || sp === 4 || sp === 12 || sp === 14;
    const isMicrobe = sp === 3 || sp === 10 || sp === 11;
    if (isMicrobe) {
      const tint = sp === 11 ? 0x9a6bc9 : sp === 10 ? 0x7fae4c : 0xd8d3c0;
      const mat = makeMat(tintHex(tint, 0x6fa84f, sick * 0.7), 0.6, 0.0);
      const n = sp === 11 ? 3 : 5;
      for (let i = 0; i < n; i++) {
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(C * (0.5 - i * 0.06), 1), mat);
        blob.position.set((i % 3 - 1) * C * 0.7, C * 0.5 + (i > 2 ? C * 0.5 : 0), (Math.floor(i / 3) - (n > 3 ? 0.5 : 0)) * C * 0.7);
        blob.scale.set(1, 0.85 + rnd() * 0.3, 1);
        group.add(blob);
        if (sp === 11) {
          // Virus capsid spikes.
          for (let k = 0; k < 5; k++) {
            const spike = new THREE.Mesh(new THREE.ConeGeometry(C * 0.05, C * 0.22, 5), mat);
            const a = rnd() * Math.PI * 2;
            spike.position.set(blob.position.x + Math.cos(a) * C * 0.3, blob.position.y + C * 0.25, blob.position.z + Math.sin(a) * C * 0.3);
            spike.rotation.set(rnd() - 0.5, 0, rnd() - 0.5);
            group.add(spike);
          }
        }
      }
      if (sick > 0.4) {
        // White fuzz: pale fungal bloom on infected microbes.
        const fuzzMat = makeMat(0xe6e2d4, 0.95, 0.0);
        for (let i = 0; i < 4; i++) {
          const fuzz = new THREE.Mesh(new THREE.SphereGeometry(C * 0.16, 7, 6), fuzzMat);
          fuzz.position.set((rnd() - 0.5) * C * 1.4, C * (0.8 + rnd() * 0.5), (rnd() - 0.5) * C * 1.4);
          group.add(fuzz);
        }
      }
    } else if (isSnake) {
      // Serpentine chain; banding shifts with the shedding cycle
      // (freshly shed = paler, pattern renews every ~25 ticks).
      const shedPhase = Math.floor(age / 25) % 2;
      const justShed = age % 25 < 4;
      const toneA = tintHex(justShed ? 0xb8a888 : 0x6e5a38, 0x7fa84f, sick * 0.6);
      const toneB = tintHex(justShed ? 0xd8c8a8 : 0x8a7147, 0x9db38a, sick * 0.4);
      const matA = makeMat(toneA, 0.7, 0.0);
      const matB = makeMat(toneB, 0.7, 0.0);
      const segs = 9;
      const sway = 0.35 + rnd() * 0.3;
      const snakeScale = boneScale(['Spine_01', 'Spine_02', 'Spine_03'], 0.28);
      for (let i = 0; i < segs; i++) {
        const t = i / (segs - 1);
        const r = C * (0.34 - t * 0.2) * (1 + pregnant * 0.4 * Math.sin(t * Math.PI));
        const segMesh = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.02, r), 10, 8), (i + shedPhase) % 2 === 0 ? matA : matB);
        segMesh.position.set(Math.sin(t * Math.PI * sway * 2) * C * 0.5, C * 0.32, C * 0.9 - t * C * 2.2 * snakeScale);
        group.add(segMesh);
      }
      const headMat = makeMat(toneB, 0.65, 0.0);
      const head = new THREE.Mesh(new THREE.SphereGeometry(C * 0.3, 10, 8), headMat);
      head.scale.set(0.85, 0.7, 1.2);
      head.position.set(Math.sin(sway * 2 * Math.PI) * C * 0.5, C * 0.38, C * 1.15);
      group.add(head);
      const tongue = new THREE.Mesh(new THREE.BoxGeometry(C * 0.06, C * 0.03, C * 0.3), makeMat(0xb8352e, 0.5, 0.0));
      tongue.position.set(head.position.x, C * 0.34, C * 1.5);
      group.add(tongue);
      if (wantEggs) addEggs(group, 0, C * 1.2);
    } else if (isButterfly) {
      // Wings: hue is seeded per individual and shifts with warmth
      // (hotter = more vivid) and age (older = faded).
      const hue = rnd();
      const vivid = Math.max(0.3, Math.min(1, 0.45 + (envTempC - 5) / 60));
      const fade = Math.max(0.55, 1 - age / 4000);
      const wingCol = new THREE.Color().setHSL(hue, 0.75 * vivid * fade, 0.55 * fade + 0.08).getHex();
      const wingMat = makeMat(wingCol, 0.6, 0.05);
      const bodyMat = makeMat(0x2e2620, 0.8, 0.0);
      const bodyH = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.12, C * 0.2, C * 1.5, 8), bodyMat);
      bodyH.rotation.x = Math.PI / 2.4;
      bodyH.position.y = H * 0.8;
      group.add(bodyH);
      const headB = new THREE.Mesh(new THREE.SphereGeometry(C * 0.22, 8, 8), bodyMat);
      headB.position.set(0, H * 0.95, C * 0.55);
      group.add(headB);
      for (const sgn of [-1, 1]) {
        const fore = new THREE.Mesh(new THREE.BoxGeometry(C * 1.1, C * 0.05, C * 0.8), wingMat);
        fore.position.set(sgn * C * 0.62, H * 0.95, C * 0.25);
        fore.rotation.z = sgn * (0.5 + rnd() * 0.25);
        fore.rotation.y = -sgn * 0.35;
        group.add(fore);
        const hind = new THREE.Mesh(new THREE.BoxGeometry(C * 0.85, C * 0.05, C * 0.65), wingMat);
        hind.position.set(sgn * C * 0.5, H * 0.82, -C * 0.35);
        hind.rotation.z = sgn * (0.75 + rnd() * 0.2);
        hind.rotation.y = sgn * 0.3;
        group.add(hind);
      }
    } else if (isBird) {
      const bodyMat = makeMat(tintHex(0x8a6f4d, 0x7fa84f, sick * 0.6), 0.85, 0.0);
      const breastMat = makeMat(tintHex(0xd8c8a8, 0xb9c49a, sick * 0.5), 0.9, 0.0);
      const body = new THREE.Mesh(new THREE.SphereGeometry(C, 12, 10), bodyMat);
      body.scale.set(0.85, 0.95, 1.3);
      body.position.y = H * 0.55;
      body.rotation.x = -0.35;
      group.add(body);
      const breast = new THREE.Mesh(new THREE.SphereGeometry(C * 0.7, 10, 8), breastMat);
      breast.scale.set(0.8, 1.1, 0.7);
      breast.position.set(0, H * 0.5, C * 0.55);
      group.add(breast);
      const head = new THREE.Mesh(new THREE.SphereGeometry(C * 0.42, 10, 8), bodyMat);
      head.position.set(0, H * 0.95, C * 0.75);
      group.add(head);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(C * 0.13, C * 0.4, 7), makeMat(0xd8a83a, 0.6, 0.0));
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, H * 0.93, C * 1.15);
      group.add(beak);
      for (const sgn of [-1, 1]) {
        const wingScale = boneScale(['Wing_L', 'Wing_R'], 0.55);
        const wing = new THREE.Mesh(new THREE.BoxGeometry(C * 1.15 * wingScale, C * 0.06, C * 0.8), bodyMat);
        wing.position.set(sgn * C * 0.85 * wingScale, H * 0.62, -C * 0.1);
        wing.rotation.z = sgn * (0.35 + rnd() * 0.2);
        group.add(wing);
        const legB = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.05, C * 0.04, H * 0.4, 6), makeMat(0x9b7f4a, 0.8, 0.0));
        legB.position.set(sgn * C * 0.25, H * 0.2, 0);
        group.add(legB);
      }
      const tail = new THREE.Mesh(new THREE.BoxGeometry(C * 0.7, C * 0.05, C * 0.8), bodyMat);
      tail.position.set(0, H * 0.68, -C * 1.15);
      tail.rotation.x = 0.5;
      group.add(tail);
      if (wantEggs) addEggs(group, 0, C * 1.4);
    } else if (isBeetle) {
      const shellMat = makeMat(tintHex(0x3a2e22, 0x7fa84f, sick * 0.5), 0.55, 0.05);
      const darkMat = makeMat(0x241a12, 0.7, 0.0);
      const abdomen = new THREE.Mesh(new THREE.SphereGeometry(C * 0.85, 12, 10), shellMat);
      abdomen.scale.set(1, 0.7, 1.35);
      abdomen.position.set(0, H * 0.5, -C * 0.55);
      group.add(abdomen);
      const seam = new THREE.Mesh(new THREE.BoxGeometry(C * 0.06, C * 0.1, C * 1.5), darkMat);
      seam.position.set(0, H * 0.78, -C * 0.55);
      group.add(seam);
      const thorax = new THREE.Mesh(new THREE.SphereGeometry(C * 0.55, 10, 8), shellMat);
      thorax.scale.set(1.1, 0.75, 0.9);
      thorax.position.set(0, H * 0.48, C * 0.45);
      group.add(thorax);
      const headI = new THREE.Mesh(new THREE.SphereGeometry(C * 0.38, 10, 8), darkMat);
      headI.position.set(0, H * 0.45, C * 1.05);
      group.add(headI);
      for (const sgn of [-1, 1]) {
        const legScaleI = boneScale(['Leg1_L', 'Leg1_R', 'Leg2_L', 'Leg2_R', 'Leg3_L', 'Leg3_R'], 0.35);
        for (let li = 0; li < 3; li++) {
          const legI = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.04, C * 0.03, C * 0.9 * legScaleI, 5), darkMat);
          legI.position.set(sgn * C * 0.85 * legScaleI, H * 0.25, C * (0.65 - li * 0.55));
          legI.rotation.z = sgn * 0.9;
          legI.rotation.y = (li - 1) * 0.45;
          group.add(legI);
        }
        const ant = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.02, C * 0.015, C * 0.6, 4), darkMat);
        ant.position.set(sgn * C * 0.2, H * 0.62, C * 1.3);
        ant.rotation.x = -0.9;
        ant.rotation.z = sgn * 0.4;
        group.add(ant);
      }
      if (wantEggs) addEggs(group, 0, C * 1.6);
    } else if (isFish) {
      const stranded = envWater < 0.2;
      const fishScale = boneScale(['Spine_00', 'Spine_01', 'Spine_02'], 0.333);
      const fishMat = makeMat(tintHex(0x5a7f9e, 0xb9c4b2, stranded ? 0.5 : sick * 0.4), 0.5, 0.15);
      const body = new THREE.Mesh(new THREE.SphereGeometry(C, 12, 10), fishMat);
      body.scale.set(0.55, 0.9, 1.7 * fishScale);
      body.position.y = H * 0.5;
      body.rotation.z = stranded ? 0.9 : 0;
      group.add(body);
      const tailF = new THREE.Mesh(new THREE.ConeGeometry(C * 0.5, C * 1.0, 6), fishMat);
      tailF.scale.set(0.25, 1, 1);
      tailF.rotation.x = -Math.PI / 2;
      tailF.position.set(0, H * 0.5, -C * 1.9 * fishScale);
      if (stranded) tailF.rotation.z = 0.9;
      group.add(tailF);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(C * 0.06, C * 0.5, C * 0.7), fishMat);
      fin.position.set(0, H * 0.95, -C * 0.2);
      group.add(fin);
    } else if (isAnimal) {
      const baseBody = sp === 4 ? 0x6e3b2e : sp === 12 ? 0x3a2e22 : sp === 14 ? 0xb09a72 : 0xa88f68;
      const bodyMat = makeMat(tintHex(baseBody, 0x7fa84f, sick * 0.65), 0.85, 0.02);
      const bellyMat = makeMat(tintHex(0xd8c6a4, 0xa9b88f, sick * 0.5), 0.9, 0.0);
      const body = new THREE.Mesh(new THREE.SphereGeometry(C, 12, 10), bodyMat);
      // Generic body-plan scaling from the active rig's spine/neck bones
      // (quadruped preset names; unmatched rigs keep the default plan).
      const spineScale = boneScale(['Spine', 'Neck'], 0.375);
      body.scale.set(1.25 * spineScale, 0.8, 0.85);
      body.position.y = H * 0.62;
      group.add(body);
      // Pregnant belly swelling during the fertile window of the cycle.
      if (pregnant > 0.02) {
        const belly = new THREE.Mesh(new THREE.SphereGeometry(C * 0.72, 10, 8), bellyMat);
        belly.scale.set(1, 0.85 + pregnant, 0.9);
        belly.position.set(0, H * 0.52, 0);
        group.add(belly);
      }
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.22, C * 0.3, C * 0.7, 8), bodyMat);
      neck.position.set(C * 0.95 * spineScale, H * 0.72, 0);
      neck.rotation.z = -0.7;
      group.add(neck);
      const head = new THREE.Mesh(new THREE.SphereGeometry(C * 0.45, 10, 8), bodyMat);
      head.scale.set(1.15, 0.9, 0.9);
      head.position.set(C * 1.3 * spineScale, H * 0.82, 0);
      group.add(head);
      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(C * 0.26, 8, 8), bellyMat);
      muzzle.position.set(C * 1.68 * spineScale, H * 0.76, 0);
      group.add(muzzle);
      // Seeded ears + horns: every individual differs a little.
      const earSize = 0.7 + rnd() * 0.7;
      for (const sgn of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(C * 0.1 * earSize, C * 0.3 * earSize, 6), bodyMat);
        ear.position.set(C * 1.22, H * 0.82 + C * 0.32 * earSize, sgn * C * 0.24);
        ear.rotation.x = sgn * (0.3 + rnd() * 0.3);
        group.add(ear);
      }
      if (sp === 1 && rnd() > 0.35) {
        const hornMat = makeMat(0xd8d0bc, 0.6, 0.0);
        for (const sgn of [-1, 1]) {
          const horn = new THREE.Mesh(new THREE.ConeGeometry(C * 0.07, C * (0.35 + rnd() * 0.3), 6), hornMat);
          horn.position.set(C * 1.15, H * 0.82 + C * 0.3, sgn * C * 0.22);
          horn.rotation.x = sgn * 0.5;
          group.add(horn);
        }
      }
      // Tail: two seeded segments.
      const tailA = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.07, C * 0.09, C * 0.7, 6), bodyMat);
      tailA.position.set(-C * 1.3 * spineScale, H * 0.66, 0);
      tailA.rotation.z = 0.9 + rnd() * 0.3;
      group.add(tailA);
      // Legs on hip pivots (named, symmetric) so rig swing can drive them.
      const quadLegScale = boneScale(['LegFL_upper', 'LegFR_upper', 'LegBL_upper', 'LegBR_upper'], 0.45);
      let legIdx = 0;
      for (const lx of [-0.6, 0.6]) {
        for (const lz of [-0.4, 0.4]) {
          const hipP = new THREE.Group();
          hipP.name = legIdx < 2 ? (lz < 0 ? 'leg_fl' : 'leg_fr') : (lz < 0 ? 'leg_bl' : 'leg_br');
          hipP.position.set(lx * C, H * 0.5, lz * C);
          hipP.scale.y = quadLegScale;
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.09, C * 0.11, H * 0.5, 6), bodyMat);
          leg.position.set(0, -H * 0.25, 0);
          hipP.add(leg);
          group.add(hipP);
          legIdx++;
        }
      }
      if (sick > 0.5) {
        // White fuzz patches on infected animals.
        const fuzzMat = makeMat(0xe6e2d4, 0.95, 0.0);
        for (let i = 0; i < 3; i++) {
          const fuzz = new THREE.Mesh(new THREE.SphereGeometry(C * 0.2, 7, 6), fuzzMat);
          fuzz.position.set((rnd() - 0.5) * C * 1.6, H * (0.75 + rnd() * 0.3), (rnd() - 0.5) * C * 1.2);
          group.add(fuzz);
        }
      }
    } else {
      // Producers: seeded branching (every tree differs), leaf colour
      // driven by water/pollution/sickness, seasonal flowers, and
      // fruiting dots in the late cycle window.
      const baseLeaf = sp === 6 ? 0x24402a : sp === 7 ? 0x5d8f3e : sp === 9 ? 0x7fae4c : 0x2f5a33;
      let leafHex = baseLeaf;
      leafHex = tintHex(leafHex, 0x9aa04e, Math.max(0, 0.45 - envWater) * 0.8); // drought yellowing
      leafHex = tintHex(leafHex, 0x9db38a, Math.min(0.6, envPollution * 0.3)); // pollution pallor
      leafHex = tintHex(leafHex, 0x7fa84f, sick * 0.7); // sickly green
      leafHex = tintHex(leafHex, 0x1e4d26, Math.max(0, (envTempC - 25) / 100)); // heat deepening
      const foliageMat = makeMat(leafHex, 0.92, 0.0);
      const trunkH = Math.max(0.08, H * 0.55);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.09, C * 0.16, trunkH, 8), trunkMat);
      trunk.position.y = trunkH / 2;
      trunk.rotation.z = (rnd() - 0.5) * 0.06;
      group.add(trunk);
      const crownCenters: Array<[number, number, number]> = [];
      const totalBranches = branches + Math.floor(rnd() * 3);
      for (let i = 0; i < totalBranches; i++) {
        const ang = (i / Math.max(1, totalBranches)) * Math.PI * 2 + rnd() * 0.9;
        const tilt = 0.45 + rnd() * 0.55;
        const blen = C * (0.8 + rnd() * 0.7);
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(C * 0.03, C * 0.07, blen, 6), trunkMat);
        const bx = Math.cos(ang) * C * 0.3;
        const bz = Math.sin(ang) * C * 0.3;
        branch.position.set(bx, trunkH + blen * 0.22, bz);
        branch.rotation.set(Math.sin(ang) * tilt, 0, -Math.cos(ang) * tilt);
        group.add(branch);
        const cx = bx + Math.cos(ang) * blen * Math.sin(tilt) * 0.8;
        const cz = bz + Math.sin(ang) * blen * Math.sin(tilt) * 0.8;
        const cy = trunkH + H * 0.14 + blen * Math.cos(tilt) * 0.55 + rnd() * H * 0.1;
        crownCenters.push([cx, cy, cz]);
        const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(C * (0.5 + rnd() * 0.35), 1), foliageMat);
        crown.position.set(cx, cy, cz);
        crown.scale.set(1, 0.7 + rnd() * 0.2, 1);
        crown.rotation.y = rnd() * Math.PI;
        group.add(crown);
      }
      // Central crown blob.
      const topCrown = new THREE.Mesh(new THREE.IcosahedronGeometry(C * 0.62, 1), foliageMat);
      topCrown.position.set(0, trunkH + H * 0.3, 0);
      topCrown.scale.y = 0.8;
      group.add(topCrown);
      crownCenters.push([0, trunkH + H * 0.3, 0]);
      // Seasonal flowers in the fertile window (seeded colours).
      if (fertile && age > 12 && crownCenters.length) {
        const flowerPalette = [0xe8a7c3, 0xf2e6a2, 0xa7c8e8, 0xf2f2f2, 0xd88ae0];
        const flowerMat = makeMat(flowerPalette[Math.floor(rnd() * flowerPalette.length)], 0.7, 0.0);
        const nf = 3 + Math.floor(rnd() * 4);
        for (let i = 0; i < nf; i++) {
          const cc = crownCenters[Math.floor(rnd() * crownCenters.length)];
          const fl = new THREE.Mesh(new THREE.SphereGeometry(C * 0.09, 7, 6), flowerMat);
          fl.position.set(cc[0] + (rnd() - 0.5) * C * 0.9, cc[1] + C * 0.3, cc[2] + (rnd() - 0.5) * C * 0.9);
          group.add(fl);
        }
      }
      // Fruiting in the late cycle window (matches core fruit_rate).
      if (cyclePhase > 0.55 && cyclePhase < 0.85 && age > 20 && crownCenters.length) {
        const fruitMat = makeMat(0xc24a3a, 0.55, 0.0);
        for (let i = 0; i < 4; i++) {
          const cc = crownCenters[Math.floor(rnd() * crownCenters.length)];
          const fr = new THREE.Mesh(new THREE.SphereGeometry(C * 0.11, 8, 7), fruitMat);
          fr.position.set(cc[0] + (rnd() - 0.5) * C * 1.1, cc[1] - C * 0.25, cc[2] + (rnd() - 0.5) * C * 1.1);
          group.add(fr);
        }
      }
      // Humid ground: moss skirt + white fuzz when infected.
      if (envWater > 0.5) {
        const moss = new THREE.Mesh(new THREE.SphereGeometry(C * 0.4, 8, 6), makeMat(0x4b7f42, 0.96, 0.0));
        moss.scale.set(1.5, 0.25, 1.5);
        moss.position.y = C * 0.08;
        group.add(moss);
      }
      if (sick > 0.5 && crownCenters.length) {
        const fuzzMat = makeMat(0xe6e2d4, 0.95, 0.0);
        for (let i = 0; i < 3; i++) {
          const cc = crownCenters[Math.floor(rnd() * crownCenters.length)];
          const fuzz = new THREE.Mesh(new THREE.SphereGeometry(C * 0.18, 7, 6), fuzzMat);
          fuzz.position.set(cc[0] + (rnd() - 0.5) * C, cc[1] + C * 0.2, cc[2] + (rnd() - 0.5) * C);
          group.add(fuzz);
        }
      }
    }
  } else if (entity.partKind === 'agent') {
    const tunicMat = makeMat(0x3a6a9b, 0.82, 0.04);
    const pantsMat = makeMat(0x3a3f4a, 0.88, 0.04);
    const skinMat = makeMat(0xd6a98a, 0.7, 0.02);
    const bootMat = makeMat(0x4b3527, 0.85, 0.05);
    const pouchMat = makeMat(0x9b6b3b, 0.84, 0.05);

    // Boots & legs on hip pivots so swing rotates at the joint,
    // symmetric on both sides.
    for (const lx of [-0.12, 0.12]) {
      const hip = new THREE.Group();
      hip.name = lx < 0 ? 'leg_l' : 'leg_r';
      hip.position.set(lx, 0.78, 0);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.62, 8), pantsMat);
      leg.position.set(0, -0.31, 0);
      hip.add(leg);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.22), bootMat);
      boot.position.set(0, -0.7, 0.03);
      hip.add(boot);
      group.add(hip);
    }

    // Torso & shoulders
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.24), tunicMat);
    torso.name = 'torso';
    torso.position.set(0, 1.05, 0);
    group.add(torso);

    // Arms on shoulder pivots (symmetric), rotating at the joint.
    for (const ax of [-0.28, 0.28]) {
      const shoulder = new THREE.Group();
      shoulder.name = ax < 0 ? 'arm_l' : 'arm_r';
      shoulder.position.set(ax, 1.3, 0);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.56, 8), tunicMat);
      arm.position.set(0, -0.28, 0);
      shoulder.add(arm);
      shoulder.rotation.z = ax < 0 ? 0.1 : -0.1;
      group.add(shoulder);
    }

    // Soft-tissue pouch satchel
    const pouch = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 10), pouchMat);
    pouch.scale.set(0.9, 1.1, 0.65);
    pouch.position.set(0.24, 0.78, 0.08);
    group.add(pouch);

    // Head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 12), skinMat);
    head.position.set(0, 1.54, 0);
    group.add(head);
  } else if (entity.partKind === 'primitive' && entity.assemblyParts?.length) {
    buildAssemblyPartsIntoGroup(group, entity.assemblyParts, materialSpecs);
  } else {
    // Rock / coastal outcrop / TRIG-CLAY placeholder
    const rockMat = makeMat(
      entity.isPlaceholder ? 0xd98e54 : baseColor.getHex(),
      entity.isPlaceholder ? 0.65 : spec.roughness,
      spec.metalness
    );
    const mainBoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), rockMat);
    mainBoulder.scale.set(1.25, 0.78, 1.1);
    mainBoulder.position.set(0, 0.38, 0);
    group.add(mainBoulder);

    const sideBoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(0.35, 0), rockMat);
    sideBoulder.position.set(0.48, 0.24, 0.22);
    sideBoulder.rotation.set(0.4, 0.8, 0.2);
    group.add(sideBoulder);
  }

  // Optional live material recoloring + visual decay, dampening, moss & chemical weathering
  applyEntityMaterialAndWeathering(group, entity, materialSpecs);

  // Optional biological moss overlay patch on colonized objects
  if (hasMoss) {
    const mossMat = makeMat(0x4b7f42, 0.96, 0.0);
    const patch = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), mossMat);
    patch.scale.set(1.6, 0.22, 1.2);
    patch.position.set(-0.2, entity.partKind === 'structure' ? 0.42 : 0.62, 0.3);
    group.add(patch);
  }

  const shouldCastShadow =
    entity.partKind === 'structure' ||
    entity.partKind === 'prop' ||
    (entity.partKind === 'plant' && (entity.orgHeightM ?? 0) >= 3.0);

  const applyWire = (mat: THREE.Material) => {
    if ('wireframe' in mat) {
      (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
    }
  };

  group.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = shouldCastShadow;
      mesh.receiveShadow = true;
      mesh.userData = { entityId: entity.id };
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach(applyWire);
      } else if (mesh.material) {
        applyWire(mesh.material);
      }
    }
  });

  return group;
}

const SPEC_TO_AMBIENTCG: Record<string, ArchPbrName> = {
  WoodPlanks: 'wood',
  PineWood: 'wood',
  Stone: 'stonewall',
  Brick: 'bricks',
  Clay: 'clay',
  Mud: 'mud',
  Dirt: 'dirt',
  Topsoil: 'dirt',
  Farmland: 'dirt',
  Grass: 'grass',
  CoastalMoss: 'moss',
  Sand: 'sand',
  Snow: 'snow',
  Gravel: 'gravel',
  Concrete: 'concrete',
  Marble: 'marble',
  Path: 'cobble',
  CopperBronze: 'copper_metal',
  GalvanizedSteel: 'metal',
  Gold: 'metal',
};

const ptexTexCache = new Map<string, { map: THREE.Texture; normal: THREE.Texture; roughness: THREE.Texture; ao: THREE.Texture }>();
function getPtexThreeTextures(presetId: string) {
  const cached = ptexTexCache.get(presetId);
  if (cached) return cached;
  const preset = MATERIAL_MAKER_PRESETS.find((p) => p.id === presetId);
  if (!preset) return null;
  const maps = synthesizeMaterialMakerMaps(preset, 256);
  const loader = new THREE.TextureLoader();
  const mk = (url: string, isColor: boolean) => {
    const t = loader.load(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const set = {
    map: mk(maps.map, true),
    normal: mk(maps.normal, false),
    roughness: mk(maps.roughness, false),
    ao: mk(maps.ao, false),
  };
  ptexTexCache.set(presetId, set);
  return set;
}

export function buildAssemblyPartsIntoGroup(
  group: THREE.Group,
  parts: AssemblyPart[],
  materialSpecs: MaterialSpec[],
  pbOverrideMap?: Map<string, { hex: string; roughness: number; metalness: number; ior: number; transmission: number }>
) {
  for (const part of parts) {
    const spec = materialSpecs.find((m) => m.id === part.material) ?? materialSpecs[0];
    const pb = part.pbMaterialName ? pbOverrideMap?.get(part.pbMaterialName) : undefined;
    const isGlass = spec.id === 'Glass' || (pb && pb.transmission > 0.3);

    let mat: THREE.Material;
    if (isGlass) {
      mat = new THREE.MeshPhysicalMaterial({
        color: pb?.hex ?? spec.color,
        roughness: pb?.roughness ?? 0.04,
        metalness: 0.0,
        ior: pb?.ior ?? 1.52,
        transmission: pb?.transmission || 0.88,
        thickness: 0.25,
        transparent: true,
        opacity: 0.92,
      });
    } else if (part.ptexPresetId) {
      const pt = getPtexThreeTextures(part.ptexPresetId);
      mat = new THREE.MeshPhysicalMaterial({
        color: pb?.hex ?? '#ffffff',
        map: pt?.map,
        normalMap: pt?.normal,
        roughnessMap: pt?.roughness,
        aoMap: pt?.ao,
        aoMapIntensity: 0.78,
        roughness: pt ? 1.0 : pb?.roughness ?? spec.roughness,
        metalness: pb?.metalness ?? spec.metalness,
        ior: pb?.ior ?? 1.5,
      });
    } else {
      const texName = (part.pbrTextureId as ArchPbrName | undefined) ?? SPEC_TO_AMBIENTCG[spec.id];
      const pbr = texName ? getArchPbr(texName, 1.4) : null;
      const tintColor = new THREE.Color(pb?.hex ?? spec.color);
      if (pbr && !pb) tintColor.lerp(new THREE.Color('#ffffff'), 0.65);
      mat = new THREE.MeshPhysicalMaterial({
        color: tintColor,
        map: pbr?.map,
        normalMap: pbr?.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: pbr?.roughnessMap,
        aoMap: pbr?.aoMap,
        aoMapIntensity: 0.75,
        metalnessMap: (pb?.metalness ?? spec.metalness) > 0.5 ? pbr?.metalnessMap : undefined,
        roughness: pbr?.roughnessMap ? 1.0 : pb?.roughness ?? spec.roughness,
        metalness: pb?.metalness ?? spec.metalness,
        ior: pb?.ior ?? 1.5,
      });
    }

    let geom: THREE.BufferGeometry;
    if (part.shape === 'cylinder') {
      geom = new THREE.CylinderGeometry(0.35, 0.35, 0.8, 16);
    } else if (part.shape === 'sphere') {
      geom = new THREE.SphereGeometry(0.4, 16, 14);
    } else if (part.shape === 'cone') {
      geom = new THREE.ConeGeometry(0.42, 0.85, 14);
    } else {
      geom = new THREE.BoxGeometry(0.75, 0.75, 0.75);
    }
    ensureUv1ForAo(geom);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(part.position[0], part.position[1], part.position[2]);
    mesh.rotation.set(
      THREE.MathUtils.degToRad(part.rotation[0]),
      THREE.MathUtils.degToRad(part.rotation[1]),
      THREE.MathUtils.degToRad(part.rotation[2])
    );
    mesh.scale.set(part.scale[0], part.scale[1], part.scale[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

export function buildProxyMeshGroup(
  entity: EntityNode,
  materialSpecs: MaterialSpec[],
  wireframe = false
): THREE.Group {
  const group = new THREE.Group();
  group.name = `${entity.id}_proxy`;
  group.userData = { entityId: entity.id, isProxy: true };

  const spec =
    materialSpecs.find((m) => m.id === entity.material) ?? materialSpecs[0];

  let dims: [number, number, number] = [1.0, 1.0, 1.0];
  if (entity.partKind === 'structure') dims = [3.2, 2.8, 2.6];
  else if (entity.partKind === 'plant') dims = [1.6, 3.8, 1.6];
  else if (entity.partKind === 'prop') dims = [0.72, 0.92, 0.72];
  else if (entity.partKind === 'agent') dims = [0.65, 1.72, 0.45];
  else if (entity.partKind === 'rock') dims = [1.3, 0.9, 1.1];

  const geo = new THREE.BoxGeometry(dims[0], dims[1], dims[2]);
  const mat = new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: 0.92,
    metalness: 0.04,
    transparent: true,
    opacity: 0.72,
    wireframe,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = dims[1] / 2;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData = { entityId: entity.id, isProxy: true };
  group.add(mesh);

  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ color: '#9ECAFF', transparent: true, opacity: 0.45 })
  );
  edges.position.y = dims[1] / 2;
  group.add(edges);

  return group;
}
