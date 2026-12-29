import {
  AgentProposal,
  AssetRegistryItem,
  CausalEvent,
  ChunkTelemetry,
  EmergentDiscovery,
  EntityNode,
  PaletteItem,
  PluginManifest,
  TerrainState,
  VirtualFile,
  WorldSnapshot,
} from '../types/niu';

// DEMO/PREVIEW DATA ONLY. The constants and builders in this file feed the browser
// preview (MockBridge). Authoritative materials, terrain, entities and registries come
// from the Rust core/packs over the bridge at implementation time (FRONTEND_FIXES.md):
// nothing engine-critical may be defined here.
export const CHUNK_SIZE_M = 10;

export interface MaterialSpec {
  id: string;
  name: string;
  color: string;
  roughness: number;
  metalness: number;
  baseToughnessMpa: number;
  densityKgM3: number;
  saltSensitivity: number;
  uvSensitivity: number;
  bioReceptivity: number;
  category: 'materials' | 'organisms';
  description: string;
}

export const DEFAULT_MATERIAL_SPECS: MaterialSpec[] = [
  {
    id: 'WoodPlanks',
    name: 'WoodPlanks',
    color: '#9C734B',
    roughness: 0.78,
    metalness: 0.04,
    baseToughnessMpa: 44.0,
    densityKgM3: 640,
    saltSensitivity: 0.7,
    uvSensitivity: 0.85,
    bioReceptivity: 0.9,
    category: 'materials',
    description: 'Kiln-dried coastal timber planking subject to wet-dry checking and moss colonization.',
  },
  {
    id: 'PineWood',
    name: 'PineWood',
    color: '#7E5A3A',
    roughness: 0.82,
    metalness: 0.02,
    baseToughnessMpa: 41.0,
    densityKgM3: 540,
    saltSensitivity: 0.65,
    uvSensitivity: 0.8,
    bioReceptivity: 0.85,
    category: 'materials',
    description: 'Resinous coastal pine heartwood with moderate marine decay resistance.',
  },
  {
    id: 'Sand',
    name: 'Sand',
    color: '#CBB88D',
    roughness: 0.94,
    metalness: 0.0,
    baseToughnessMpa: 4.5,
    densityKgM3: 1620,
    saltSensitivity: 0.1,
    uvSensitivity: 0.05,
    bioReceptivity: 0.15,
    category: 'materials',
    description: 'Silica-carbonate shoreline sand grain bed modeled for DEM shear & moisture absorption.',
  },
  {
    id: 'Stone',
    name: 'Stone',
    color: '#6E747E',
    roughness: 0.88,
    metalness: 0.05,
    baseToughnessMpa: 92.0,
    densityKgM3: 2650,
    saltSensitivity: 0.18,
    uvSensitivity: 0.08,
    bioReceptivity: 0.52,
    category: 'materials',
    description: 'Basalt & coastal granite masonry resistant to UV and slow saline pitting.',
  },
  {
    id: 'Clay',
    name: 'Clay',
    color: '#A96B4F',
    roughness: 0.86,
    metalness: 0.02,
    baseToughnessMpa: 18.0,
    densityKgM3: 1850,
    saltSensitivity: 0.45,
    uvSensitivity: 0.3,
    bioReceptivity: 0.6,
    category: 'materials',
    description: 'Cohesive coastal clay soil bed with high water retention.',
  },
  {
    id: 'Topsoil',
    name: 'Topsoil',
    color: '#516B43',
    roughness: 0.95,
    metalness: 0.0,
    baseToughnessMpa: 9.0,
    densityKgM3: 1320,
    saltSensitivity: 0.35,
    uvSensitivity: 0.15,
    bioReceptivity: 0.98,
    category: 'materials',
    description: 'Organic coastal loam supporting flora germination and DEB microbial activity.',
  },
  {
    id: 'Grass',
    name: 'Grass',
    color: '#3B6E30',
    roughness: 0.94,
    metalness: 0.0,
    baseToughnessMpa: 6.0,
    densityKgM3: 1180,
    saltSensitivity: 0.4,
    uvSensitivity: 0.2,
    bioReceptivity: 1.0,
    category: 'materials',
    description: 'Root-bound meadow turf with lush forest-ground PBR texture.',
  },
  {
    id: 'Dirt',
    name: 'Dirt',
    color: '#6E5840',
    roughness: 0.95,
    metalness: 0.0,
    baseToughnessMpa: 8.0,
    densityKgM3: 1450,
    saltSensitivity: 0.25,
    uvSensitivity: 0.15,
    bioReceptivity: 0.85,
    category: 'materials',
    description: 'Compact rural earth & soil.',
  },
  {
    id: 'Mud',
    name: 'Mud',
    color: '#423528',
    roughness: 0.36,
    metalness: 0.04,
    baseToughnessMpa: 3.0,
    densityKgM3: 1750,
    saltSensitivity: 0.3,
    uvSensitivity: 0.1,
    bioReceptivity: 0.9,
    category: 'materials',
    description: 'Wet glossy riverbank silt & mudflat with low slope stability.',
  },
  {
    id: 'Path',
    name: 'Cobble / Path',
    color: '#7D7265',
    roughness: 0.82,
    metalness: 0.04,
    baseToughnessMpa: 55.0,
    densityKgM3: 2350,
    saltSensitivity: 0.18,
    uvSensitivity: 0.05,
    bioReceptivity: 0.3,
    category: 'materials',
    description: 'Village cobblestone road & plaza paving.',
  },
  {
    id: 'Gravel',
    name: 'Gravel',
    color: '#7F7E7A',
    roughness: 0.9,
    metalness: 0.02,
    baseToughnessMpa: 38.0,
    densityKgM3: 1850,
    saltSensitivity: 0.1,
    uvSensitivity: 0.02,
    bioReceptivity: 0.15,
    category: 'materials',
    description: 'Coarse river shoal gravel & crushed stone aggregate.',
  },
  {
    id: 'Farmland',
    name: 'Farmland',
    color: '#5B4530',
    roughness: 0.96,
    metalness: 0.0,
    baseToughnessMpa: 5.5,
    densityKgM3: 1280,
    saltSensitivity: 0.45,
    uvSensitivity: 0.25,
    bioReceptivity: 1.0,
    category: 'materials',
    description: 'Tilled agricultural loam planted with wheat & crop rows.',
  },
  {
    id: 'CoastalMoss',
    name: 'CoastalMoss',
    color: '#4E7D44',
    roughness: 0.96,
    metalness: 0.0,
    baseToughnessMpa: 6.5,
    densityKgM3: 480,
    saltSensitivity: 0.4,
    uvSensitivity: 0.5,
    bioReceptivity: 1.0,
    category: 'organisms',
    description: 'Halotolerant bryophyte mat colonizing shaded, humid timber and stone.',
  },
  {
    id: 'CopperBronze',
    name: 'CopperBronze',
    color: '#E59F7D',
    roughness: 0.24,
    metalness: 1.0,
    baseToughnessMpa: 210.0,
    densityKgM3: 8960,
    saltSensitivity: 0.55,
    uvSensitivity: 0.05,
    bioReceptivity: 0.08,
    category: 'materials',
    description: 'Physically calibrated copper-bronze alloy (physicallybased.info, 8960 kg/m³) developing verdigris patina under saline mist.',
  },
  {
    id: 'GalvanizedSteel',
    name: 'GalvanizedSteel',
    color: '#C2C4C6',
    roughness: 0.28,
    metalness: 1.0,
    baseToughnessMpa: 365.0,
    densityKgM3: 7874,
    saltSensitivity: 0.32,
    uvSensitivity: 0.02,
    bioReceptivity: 0.04,
    category: 'materials',
    description: 'Physically calibrated iron/steel structural alloy (physicallybased.info, 7874 kg/m³) with electrochemical pitting model.',
  },
  {
    id: 'Snow',
    name: 'Snow',
    color: '#E6ECF3',
    roughness: 0.48,
    metalness: 0.0,
    baseToughnessMpa: 0.8,
    densityKgM3: 450,
    saltSensitivity: 0.9,
    uvSensitivity: 0.02,
    bioReceptivity: 0.05,
    category: 'materials',
    description: 'Wind-sculpted snow (physicallybased.info IOR 1.31) with blue skylight shadow scattering and low-sun SSS.',
  },
  {
    id: 'Brick',
    name: 'Brick',
    color: '#9B4D3A',
    roughness: 0.86,
    metalness: 0.0,
    baseToughnessMpa: 22.0,
    densityKgM3: 1920,
    saltSensitivity: 0.28,
    uvSensitivity: 0.04,
    bioReceptivity: 0.45,
    category: 'materials',
    description: 'Kiln-fired clay masonry brick (physicallybased.info, 1920 kg/m³).',
  },
  {
    id: 'Concrete',
    name: 'Concrete',
    color: '#B5B5B2',
    roughness: 0.88,
    metalness: 0.0,
    baseToughnessMpa: 32.0,
    densityKgM3: 2400,
    saltSensitivity: 0.2,
    uvSensitivity: 0.03,
    bioReceptivity: 0.38,
    category: 'materials',
    description: 'Structural Portland concrete (physicallybased.info, 2400 kg/m³).',
  },
  {
    id: 'Marble',
    name: 'Marble',
    color: '#E6E4E0',
    roughness: 0.16,
    metalness: 0.0,
    baseToughnessMpa: 55.0,
    densityKgM3: 2710,
    saltSensitivity: 0.22,
    uvSensitivity: 0.02,
    bioReceptivity: 0.14,
    category: 'materials',
    description: 'Polished crystalline limestone marble (physicallybased.info, IOR 1.49, 2710 kg/m³).',
  },
  {
    id: 'Glass',
    name: 'Glass',
    color: '#F2F7FA',
    roughness: 0.04,
    metalness: 0.0,
    baseToughnessMpa: 50.0,
    densityKgM3: 2500,
    saltSensitivity: 0.05,
    uvSensitivity: 0.0,
    bioReceptivity: 0.02,
    category: 'materials',
    description: 'Soda-lime architectural glass (physicallybased.info, IOR 1.52, transmissive).',
  },
  {
    id: 'Gold',
    name: 'Gold',
    color: '#FFE08A',
    roughness: 0.14,
    metalness: 1.0,
    baseToughnessMpa: 120.0,
    densityKgM3: 19300,
    saltSensitivity: 0.0,
    uvSensitivity: 0.0,
    bioReceptivity: 0.0,
    category: 'materials',
    description: 'Pure elemental gold (physicallybased.info, 19300 kg/m³).',
  },
];

export function getCoastalHeight(x: number, z: number): number {
  const dist = Math.hypot(x * 0.9, z * 0.95);
  const island = Math.max(-1.6, 2.75 - dist * 0.24);
  const ridge = Math.sin(x * 0.26) * Math.cos(z * 0.24) * 0.55;
  const coveCut = x > 1.5 && z > 1.5 ? -Math.min(1.5, ((x - 1.5) * (z - 1.5)) * 0.05) : 0;
  const plateauFlatten = Math.hypot(x + 2.2, z + 1.5) < 4.5 ? 0.38 : 0;
  return Number(Math.max(-2.2, island + ridge + coveCut + plateauFlatten).toFixed(3));
}

export function buildTerrainGrid(
  width: number,
  depth: number,
  originX: number,
  originZ: number,
  hasTerrain = true,
  hasWater = true
): TerrainState {
  const heights: number[] = [];
  const materials: string[] = [];
  const moisture: number[] = [];
  const heat: number[] = [];
  const pollution: number[] = [];

  for (let gz = 0; gz < depth; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const wx = originX + gx + 0.5;
      const wz = originZ + gz + 0.5;
      const h = hasTerrain ? getCoastalHeight(wx, wz) : 0;
      heights.push(h);
      if (!hasTerrain) {
        materials.push('Stone');
        moisture.push(0.15);
        heat.push(0.28);
        pollution.push(0.02);
      } else if (h < 0.35) {
        materials.push('Sand');
        moisture.push(Number(Math.min(1, Math.max(0.45, 0.92 - h * 0.5)).toFixed(2)));
        heat.push(0.32);
        pollution.push(0.05);
      } else if (h < 1.1) {
        materials.push('Sand');
        moisture.push(0.44);
        heat.push(0.45);
        pollution.push(0.03);
      } else if (h < 2.2) {
        materials.push('Topsoil');
        moisture.push(0.36);
        heat.push(0.42);
        pollution.push(0.02);
      } else {
        materials.push('Stone');
        moisture.push(0.22);
        heat.push(0.38);
        pollution.push(0.01);
      }
    }
  }

  return {
    width,
    depth,
    originX,
    originZ,
    hasTerrain,
    hasWater,
    waterLevel: 0,
    heights,
    materials,
    moisture,
    heat,
    pollution,
  };
}

function cubic1d(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
  const b = p0 - 2.5 * p1 + 2.0 * p2 - 0.5 * p3;
  const c = -0.5 * p0 + 0.5 * p2;
  return ((a * t + b) * t + c) * t + p1;
}

export function sampleTerrainHeight(terrain: TerrainState, wx: number, wz: number): number {
  if (!terrain.hasTerrain || terrain.heights.length === 0) {
    return 0;
  }
  const csM = Math.max(1, terrain.cellSizeM || 1);
  const maxW = terrain.width - 1;
  const maxD = terrain.depth - 1;
  const lx = Math.max(0, Math.min(maxW - 0.001, wx / csM - terrain.originX - 0.5));
  const lz = Math.max(0, Math.min(maxD - 0.001, wz / csM - terrain.originZ - 0.5));
  const x1 = Math.floor(lx);
  const z1 = Math.floor(lz);
  const fx = lx - x1;
  const fz = lz - z1;
  const at = (ix: number, iz: number) => {
    const cx = Math.max(0, Math.min(maxW, ix));
    const cz = Math.max(0, Math.min(maxD, iz));
    return terrain.heights[cz * terrain.width + cx] ?? 0;
  };
  const r0 = cubic1d(at(x1 - 1, z1 - 1), at(x1, z1 - 1), at(x1 + 1, z1 - 1), at(x1 + 2, z1 - 1), fx);
  const r1 = cubic1d(at(x1 - 1, z1),     at(x1, z1),     at(x1 + 1, z1),     at(x1 + 2, z1),     fx);
  const r2 = cubic1d(at(x1 - 1, z1 + 1), at(x1, z1 + 1), at(x1 + 1, z1 + 1), at(x1 + 2, z1 + 1), fx);
  const r3 = cubic1d(at(x1 - 1, z1 + 2), at(x1, z1 + 2), at(x1 + 1, z1 + 2), at(x1 + 2, z1 + 2), fx);
  return Number(cubic1d(r0, r1, r2, r3, fz).toFixed(3));
}

export function computeChunkTelemetry(
  world: WorldSnapshot,
  cx: number,
  cz: number
): ChunkTelemetry {
  const t = world.terrain;
  const minX = cx * CHUNK_SIZE_M;
  const maxX = (cx + 1) * CHUNK_SIZE_M;
  const minZ = cz * CHUNK_SIZE_M;
  const maxZ = (cz + 1) * CHUNK_SIZE_M;

  let cellCount = 0;
  let sumH = 0;
  let sumM = 0;
  let sumHeat = 0;
  let sumPol = 0;
  const matFreq = new Map<string, number>();

  for (let gz = 0; gz < t.depth; gz++) {
    for (let gx = 0; gx < t.width; gx++) {
      const wx = t.originX + gx + 0.5;
      const wz = t.originZ + gz + 0.5;
      if (wx >= minX && wx < maxX && wz >= minZ && wz < maxZ) {
        const idx = gz * t.width + gx;
        cellCount++;
        sumH += t.heights[idx] ?? 0;
        sumM += t.moisture[idx] ?? 0;
        sumHeat += t.heat[idx] ?? 0;
        sumPol += t.pollution[idx] ?? 0;
        const m = t.materials[idx] ?? 'Sand';
        matFreq.set(m, (matFreq.get(m) ?? 0) + 1);
      }
    }
  }

  let dominantMaterial = 'Sand';
  let bestCount = -1;
  matFreq.forEach((cnt, mat) => {
    if (cnt > bestCount) {
      bestCount = cnt;
      dominantMaterial = mat;
    }
  });

  let entityCount = 0;
  let entityMassKg = 0;
  for (const e of world.entities) {
    if (
      e.partKind === 'root' ||
      e.partKind === 'env' ||
      e.partKind === 'terrain' ||
      e.partKind === 'water'
    ) {
      continue;
    }
    const [ex, , ez] = e.position;
    if (ex >= minX && ex < maxX && ez >= minZ && ez < maxZ) {
      entityCount++;
      entityMassKg += e.massKg || 0;
    }
  }

  return {
    cx,
    cz,
    cellCount,
    avgHeightM: cellCount > 0 ? Number((sumH / cellCount).toFixed(2)) : 0,
    avgMoisture: cellCount > 0 ? Number((sumM / cellCount).toFixed(2)) : 0,
    avgHeat: cellCount > 0 ? Number((sumHeat / cellCount).toFixed(2)) : 0,
    avgPollution: cellCount > 0 ? Number((sumPol / cellCount).toFixed(3)) : 0,
    dominantMaterial,
    entityCount,
    entityMassKg: Number(entityMassKg.toFixed(1)),
    conservationDeltaKg: 0,
  };
}

export function computeConservationTotals(world: WorldSnapshot): {
  entityMassKg: number;
  terrainVolumeM3: number;
  waterVolumeM3: number;
} {
  let entityMassKg = 0;
  for (const e of world.entities) {
    if (e.partKind !== 'terrain' && e.partKind !== 'water') {
      entityMassKg += e.massKg || 0;
    }
  }
  const t = world.terrain;
  let terrainVolumeM3 = 0;
  let waterVolumeM3 = 0;
  for (let i = 0; i < t.heights.length; i++) {
    terrainVolumeM3 += t.heights[i] + 3.0;
    const waterDepth = Math.max(0, t.waterLevel - t.heights[i]);
    waterVolumeM3 += waterDepth + (t.moisture[i] ?? 0) * 0.12;
  }
  return {
    entityMassKg: Number(entityMassKg.toFixed(2)),
    terrainVolumeM3: Number(terrainVolumeM3.toFixed(2)),
    waterVolumeM3: Number(waterVolumeM3.toFixed(2)),
  };
}

export function makeBlankWorldSnapshot(): WorldSnapshot {
  const terrain = buildTerrainGrid(30, 30, -15, -15, false, false);
  return {
    entities: [
      {
        id: 'root_main',
        name: 'Main',
        assetId: 'scene_root',
        nodeType: 'Node3D',
        sourcePath: 'res://scenes/blank_world.niu',
        parentId: null,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        visible: true,
        material: 'Stone',
        condition: 100,
        years: 0,
        sunUv: 0.5,
        hydration: 0.25,
        saltMolKg: 0.0,
        provenance: 'Measured',
        placement: 'Fixed',
        components: ['SceneEnvironment'],
        groups: ['root'],
        colonization: null,
        partKind: 'root',
        massKg: 0,
      },
      {
        id: 'ent_world',
        name: 'World',
        assetId: 'world_group',
        nodeType: 'Node3D',
        sourcePath: 'res://scenes/blank_world.niu',
        parentId: 'root_main',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        visible: true,
        material: 'Stone',
        condition: 100,
        years: 0,
        sunUv: 0.5,
        hydration: 0.25,
        saltMolKg: 0.0,
        provenance: 'Derived',
        placement: 'Fixed',
        components: [],
        groups: ['world'],
        colonization: null,
        partKind: 'env',
        massKg: 0,
      },
    ],
    terrain,
    selectedId: 'root_main',
    activeChunk: [0, 0],
  };
}

export function buildPaletteFromSchemas(
  materials: MaterialSpec[],
  recipesJson: string
): PaletteItem[] {
  const matItems: PaletteItem[] = materials.map((m) => ({
    id: `mat_${m.id}`,
    name: m.name,
    category: 'materials',
    provenance: 'Measured',
    color: m.color,
    partKind: 'rock',
    assetId: `mat_${m.id}`,
    massKg: Math.round(m.densityKgM3 * 0.15),
    description: m.description,
  }));

  // Ensure Rust core terrain paint tokens (dirt, path) are always present
  for (const extra of [
    { id: 'Dirt', color: '#6E5840', desc: 'Rust core dirt terrain surface.' },
    { id: 'Path', color: '#8E7D65', desc: 'Packed footpath terrain surface.' },
  ]) {
    if (!matItems.some((m) => m.name.toLowerCase() === extra.id.toLowerCase())) {
      matItems.unshift({
        id: `mat_${extra.id}`,
        name: extra.id,
        category: 'materials',
        provenance: 'Measured',
        color: extra.color,
        partKind: 'rock',
        assetId: `mat_${extra.id}`,
        massKg: 210,
        description: extra.desc,
      });
    }
  }

  // All 28 real Rust core species (spawned via `spawn_organism species=<id>`)
  const organismItems: PaletteItem[] = [
    { id: 'org_plant', name: 'Plant', category: 'organisms', provenance: 'Core Species', color: '#3C7A3D', partKind: 'plant', assetId: 'sp:plant', massKg: 12, description: 'General flora producer (species plant).' },
    { id: 'org_tree_oak', name: 'Oak Tree', category: 'organisms', provenance: 'Core Species', color: '#2F5A33', partKind: 'plant', assetId: 'sp:tree_oak', massKg: 750, description: 'Broadleaf oak tree (species tree_oak).' },
    { id: 'org_tree_pine', name: 'Pine Tree', category: 'organisms', provenance: 'Core Species', color: '#24402A', partKind: 'plant', assetId: 'sp:tree_pine', massKg: 680, description: 'Conifer pine tree (species tree_pine).' },
    { id: 'org_tree_palm', name: 'Palm Tree', category: 'organisms', provenance: 'Core Species', color: '#5D8F3E', partKind: 'plant', assetId: 'sp:tree_palm', massKg: 420, description: 'Coastal/river palm tree (species tree_palm).' },
    { id: 'org_shrub', name: 'Shrub / Bush', category: 'organisms', provenance: 'Core Species', color: '#4E7D44', partKind: 'plant', assetId: 'sp:shrub', massKg: 35, description: 'Woody shrub / berry bush (species shrub).' },
    { id: 'org_grass', name: 'Grass / Wheat', category: 'organisms', provenance: 'Core Species', color: '#7FAE4C', partKind: 'plant', assetId: 'sp:grass', massKg: 2, description: 'Ground grass / grain (species grass).' },
    { id: 'org_algae', name: 'Algae', category: 'organisms', provenance: 'Core Species', color: '#3A7D65', partKind: 'plant', assetId: 'sp:algae', massKg: 0.5, description: 'Aquatic algae producer (species algae).' },
    { id: 'org_plankton', name: 'Plankton', category: 'organisms', provenance: 'Core Species', color: '#4A9E9A', partKind: 'plant', assetId: 'sp:plankton', massKg: 0.05, description: 'Microscopic aquatic plankton (species plankton).' },
    { id: 'org_bacteria', name: 'Bacteria', category: 'organisms', provenance: 'Core Species', color: '#6E8B7A', partKind: 'plant', assetId: 'sp:bacteria', massKg: 0.01, description: 'Microbial decomposer (species bacteria).' },
    { id: 'org_fungi', name: 'Fungi / Mushroom', category: 'organisms', provenance: 'Core Species', color: '#A38C6D', partKind: 'plant', assetId: 'sp:fungi', massKg: 5, description: 'Decomposer fungi / mushroom (species fungi).' },
    { id: 'org_lichen', name: 'Lichen', category: 'organisms', provenance: 'Core Species', color: '#7A8C6A', partKind: 'plant', assetId: 'sp:lichen', massKg: 1, description: 'Stone-colonizing lichen (species lichen).' },
    { id: 'org_moss', name: 'Moss', category: 'organisms', provenance: 'Core Species', color: '#4A7542', partKind: 'plant', assetId: 'sp:moss', massKg: 1, description: 'Damp-surface moss (species moss).' },
    { id: 'org_cow', name: 'Cow', category: 'organisms', provenance: 'Core Species', color: '#C4B39D', partKind: 'plant', assetId: 'sp:cow', massKg: 580, description: 'Dairy/farm cattle (species cow).' },
    { id: 'org_horse', name: 'Horse', category: 'organisms', provenance: 'Core Species', color: '#7A563B', partKind: 'plant', assetId: 'sp:horse', massKg: 490, description: 'Draft/riding horse (species horse).' },
    { id: 'org_sheep', name: 'Sheep', category: 'organisms', provenance: 'Core Species', color: '#D4D0C8', partKind: 'plant', assetId: 'sp:sheep', massKg: 75, description: 'Wool sheep (species sheep).' },
    { id: 'org_dog', name: 'Dog', category: 'organisms', provenance: 'Core Species', color: '#9E7852', partKind: 'plant', assetId: 'sp:dog', massKg: 26, description: 'Village dog (species dog).' },
    { id: 'org_cat', name: 'Cat', category: 'organisms', provenance: 'Core Species', color: '#8A847D', partKind: 'plant', assetId: 'sp:cat', massKg: 4.5, description: 'Village cat (species cat).' },
    { id: 'org_chicken', name: 'Chicken', category: 'organisms', provenance: 'Core Species', color: '#C9B8A3', partKind: 'plant', assetId: 'sp:chicken', massKg: 2.5, description: 'Farmyard chicken (species chicken).' },
    { id: 'org_rat', name: 'Rat', category: 'organisms', provenance: 'Core Species', color: '#5A5550', partKind: 'plant', assetId: 'sp:rat', massKg: 0.4, description: 'Pest/vector rodent (species rat).' },
    { id: 'org_fish', name: 'Fish', category: 'organisms', provenance: 'Core Species', color: '#5E8FA8', partKind: 'plant', assetId: 'sp:fish', massKg: 1.8, description: 'Freshwater river fish (species fish).' },
    { id: 'org_frog', name: 'Frog', category: 'organisms', provenance: 'Core Species', color: '#5A8B4E', partKind: 'plant', assetId: 'sp:frog', massKg: 0.25, description: 'Pond/river amphibian (species frog).' },
    { id: 'org_grazer', name: 'Deer / Grazer', category: 'organisms', provenance: 'Core Species', color: '#A88F68', partKind: 'plant', assetId: 'sp:grazer', massKg: 120, description: 'Wild herbivore quadruped (species grazer).' },
    { id: 'org_predator', name: 'Wolf / Predator', category: 'organisms', provenance: 'Core Species', color: '#6E3B2E', partKind: 'plant', assetId: 'sp:predator', massKg: 95, description: 'Wild carnivore quadruped (species predator).' },
    { id: 'org_bird', name: 'Bird', category: 'organisms', provenance: 'Core Species', color: '#8A6F4D', partKind: 'plant', assetId: 'sp:bird', massKg: 2, description: 'Avian wildlife (species bird).' },
    { id: 'org_snake', name: 'Snake', category: 'organisms', provenance: 'Core Species', color: '#6E5A38', partKind: 'plant', assetId: 'sp:snake', massKg: 3, description: 'Serpentine reptile (species snake).' },
    { id: 'org_ant', name: 'Ant', category: 'organisms', provenance: 'Core Species', color: '#47362A', partKind: 'plant', assetId: 'sp:ant', massKg: 0.02, description: 'Social colony insect (species ant).' },
    { id: 'org_butterfly', name: 'Butterfly', category: 'organisms', provenance: 'Core Species', color: '#8BB8E8', partKind: 'plant', assetId: 'sp:butterfly', massKg: 0.1, description: 'Pollinating insect (species butterfly).' },
    { id: 'org_beetle', name: 'Beetle', category: 'organisms', provenance: 'Core Species', color: '#3A2E22', partKind: 'plant', assetId: 'sp:beetle', massKg: 0.2, description: 'Ground beetle (species beetle).' },
  ];

  // Real Rust core buildings, props, primitives, and villagers
  const basePlaceables: PaletteItem[] = [
    { id: 'place_house', name: 'House', category: 'placeables', provenance: 'Core', color: '#9C734B', partKind: 'structure', assetId: 'kind:house', massKg: 4200, description: 'Timber & stone village house.' },
    { id: 'place_hut', name: 'Hut', category: 'placeables', provenance: 'Core', color: '#8A6A4A', partKind: 'structure', assetId: 'kind:hut', massKg: 1800, description: 'Small rural thatch hut.' },
    { id: 'place_cottage', name: 'Cottage', category: 'placeables', provenance: 'Core', color: '#A3815C', partKind: 'structure', assetId: 'kind:cottage', massKg: 3100, description: 'Cozy village cottage.' },
    { id: 'place_hall', name: 'Town Hall', category: 'placeables', provenance: 'Core', color: '#7D8792', partKind: 'structure', assetId: 'kind:hall', massKg: 8500, description: 'Civic town hall building.' },
    { id: 'place_school', name: 'School', category: 'placeables', provenance: 'Core', color: '#7E5A3A', partKind: 'structure', assetId: 'kind:school', massKg: 5400, description: 'Village school / bell tower.' },
    { id: 'place_clinic', name: 'Clinic', category: 'placeables', provenance: 'Core', color: '#9BB0BF', partKind: 'structure', assetId: 'kind:clinic', massKg: 4600, description: 'Village medical clinic.' },
    { id: 'place_inn', name: 'Inn / Bakery', category: 'placeables', provenance: 'Core', color: '#8C6239', partKind: 'structure', assetId: 'kind:inn', massKg: 5200, description: 'Village inn and bakery.' },
    { id: 'place_smithy', name: 'Smithy', category: 'placeables', provenance: 'Core', color: '#5A616A', partKind: 'structure', assetId: 'kind:smithy', massKg: 4800, description: 'Blacksmith workshop.' },
    { id: 'place_mill', name: 'Windmill', category: 'placeables', provenance: 'Core', color: '#A88F68', partKind: 'structure', assetId: 'kind:mill', massKg: 6200, description: 'Grain mill / windmill.' },
    { id: 'place_lumbermill', name: 'Lumbermill', category: 'placeables', provenance: 'Core', color: '#7C5A38', partKind: 'structure', assetId: 'kind:lumbermill', massKg: 4100, description: 'Sawmill / lumber workshop.' },
    { id: 'place_barn', name: 'Barn / Stable', category: 'placeables', provenance: 'Core', color: '#8A5240', partKind: 'structure', assetId: 'kind:barn', massKg: 4400, description: 'Livestock barn and stable.' },
    { id: 'place_shrine', name: 'Shrine', category: 'placeables', provenance: 'Core', color: '#9ECAFF', partKind: 'structure', assetId: 'kind:shrine', massKg: 1800, description: 'Stone village shrine.' },
    { id: 'place_market', name: 'Market Hall', category: 'placeables', provenance: 'Core', color: '#B57B4C', partKind: 'structure', assetId: 'kind:market', massKg: 1900, description: 'Local trade market.' },
    { id: 'place_stall', name: 'Market Stall', category: 'placeables', provenance: 'Core', color: '#C29864', partKind: 'prop', assetId: 'kind:market_stall', massKg: 350, description: 'Outdoor vendor stall.' },
    { id: 'place_farm', name: 'Farm Plot', category: 'placeables', provenance: 'Core', color: '#6E7F46', partKind: 'structure', assetId: 'kind:farm_plot', massKg: 1000, description: 'Cultivated crop field plot.' },
    { id: 'place_dock', name: 'River Dock', category: 'placeables', provenance: 'Core', color: '#6E5A42', partKind: 'structure', assetId: 'kind:dock', massKg: 2100, description: 'Wooden river fishing dock.' },
    { id: 'place_watchtower', name: 'Watchtower', category: 'placeables', provenance: 'Core', color: '#6E747E', partKind: 'structure', assetId: 'kind:watchtower', massKg: 5800, description: 'Stone village watchtower.' },
    { id: 'place_well', name: 'Well', category: 'placeables', provenance: 'Core', color: '#6E747E', partKind: 'structure', assetId: 'kind:well', massKg: 1200, description: 'Village water well.' },
    { id: 'place_barrel', name: 'Oak Barrel', category: 'placeables', provenance: 'Core', color: '#8C6239', partKind: 'prop', assetId: 'kind:barrel', massKg: 48, description: 'Wooden barrel prop.' },
    { id: 'place_crate', name: 'Wooden Crate', category: 'placeables', provenance: 'Core', color: '#A17A50', partKind: 'prop', assetId: 'kind:crate', massKg: 35, description: 'Flammable wooden crate.' },
    { id: 'place_cart', name: 'Wooden Cart', category: 'placeables', provenance: 'Core', color: '#8A6743', partKind: 'prop', assetId: 'kind:cart', massKg: 180, description: 'Village cargo cart.' },
    { id: 'place_box', name: 'Box Block', category: 'placeables', provenance: 'Core', color: '#8D99A6', partKind: 'primitive', assetId: 'kind:box', massKg: 20, description: '1m primitive physics box.' },
    { id: 'place_sphere', name: 'Sphere', category: 'placeables', provenance: 'Core', color: '#7FB2E5', partKind: 'primitive', assetId: 'kind:sphere', massKg: 20, description: '1m primitive physics sphere.' },
    { id: 'place_rock', name: 'Boulder', category: 'placeables', provenance: 'Core', color: '#6E747E', partKind: 'rock', assetId: 'kind:rock', massKg: 820, description: 'Static stone boulder.' },
    { id: 'place_villager', name: 'Villager', category: 'placeables', provenance: 'Core', color: '#5B84B1', partKind: 'agent', assetId: 'kind:agent', massKg: 74, description: 'Autonomous NPC agent with needs, emotions & jobs.' },
  ];

  try {
    const parsed = JSON.parse(recipesJson) as { recipes?: Array<{ id: string; name: string; massKg?: number; color?: string }> };
    if (Array.isArray(parsed.recipes)) {
      for (const r of parsed.recipes) {
        if (!basePlaceables.some((p) => p.assetId === r.id)) {
          basePlaceables.push({
            id: `recipe_${r.id}`,
            name: r.name,
            category: 'placeables',
            provenance: 'Recipe',
            color: r.color || '#9ECAFF',
            partKind: 'primitive',
            assetId: r.id,
            massKg: r.massKg ?? 65,
            description: 'Procedural recipe from res://data/recipes.json',
          });
        }
      }
    }
  } catch {
    // Keep base placeables if recipes JSON is temporarily invalid
  }

  return [...matItems, ...organismItems, ...basePlaceables];
}

// INITIAL_VIRTUAL_FILES removed — authoritative data comes from Rust core via `scene` response

// INITIAL_ASSETS removed — authoritative assets come from Rust core via `scene` response

// INITIAL_PLUGINS removed — authoritative plugins come from Rust core via `scene` response

// INITIAL_CAUSAL_EVENTS removed — authoritative events come from Rust core via `scene` response

// INITIAL_DISCOVERIES removed — authoritative discoveries come from Rust core via `scene` response

// INITIAL_AGENT_PROPOSALS removed — authoritative proposals come from Rust core via `scene` response

export function computeEntityExposure(
  entity: EntityNode,
  materialSpecs: MaterialSpec[] = DEFAULT_MATERIAL_SPECS
): {
  toughnessMpa: number;
  conditionPct: number;
  causes: Array<{ label: string; effect: string; severity: 'info' | 'warn' | 'good' }>;
} {
  const spec =
    materialSpecs.find((m) => m.id === entity.material) ?? DEFAULT_MATERIAL_SPECS[0];
  const years = Math.max(0, entity.years);
  const saltFactor = entity.saltMolKg * 2.2 * spec.saltSensitivity;
  const uvFactor = entity.sunUv * 1.4 * spec.uvSensitivity;
  const hydrationStress = Math.abs(entity.hydration - 0.35) * 0.9;
  const bioPercent = entity.colonization ? entity.colonization.percent : 0;
  const bioPenalty = (bioPercent / 100) * 0.16 * spec.bioReceptivity;

  const decayRatio = Math.min(
    0.72,
    (years / 22) * (0.18 + saltFactor * 0.16 + uvFactor * 0.14 + hydrationStress * 0.1) +
      bioPenalty
  );
  const toughnessMpa = Number(
    Math.max(1.2, spec.baseToughnessMpa * (1 - decayRatio)).toFixed(1)
  );
  const conditionPct = Math.round(Math.max(15, Math.min(100, (1 - decayRatio * 1.15) * 100)));

  const causes: Array<{ label: string; effect: string; severity: 'info' | 'warn' | 'good' }> = [
    {
      label: `Saline spray (${entity.saltMolKg.toFixed(2)} mol/kg)`,
      effect:
        spec.saltSensitivity > 0.35
          ? `-${(saltFactor * years * 0.65).toFixed(1)}% surface fiber`
          : 'Minimal mineral pitting',
      severity: spec.saltSensitivity > 0.45 && entity.saltMolKg > 0.35 ? 'warn' : 'info',
    },
    {
      label: `Sun/UV (${entity.sunUv.toFixed(2)}) + Wet-Dry (${entity.hydration.toFixed(2)})`,
      effect:
        uvFactor > 0.5
          ? `Micro-checking ${(uvFactor * 4.2).toFixed(1)}%/yr`
          : 'Photodegradation nominal',
      severity: uvFactor > 0.65 ? 'warn' : 'info',
    },
    {
      label: entity.colonization
        ? `Biological colonization (${entity.colonization.organism})`
        : 'Biological colonization',
      effect: entity.colonization
        ? `${entity.colonization.percent.toFixed(0)}% surface · +${(
            entity.colonization.percent * 0.08
          ).toFixed(1)}% moisture hold`
        : 'Clean surface (0%)',
      severity: entity.colonization ? 'good' : 'info',
    },
  ];

  return { toughnessMpa, conditionPct, causes };
}

// buildInitialEntities removed — authoritative entities come from Rust core via `scene` response