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
    color: '#B57B4C',
    roughness: 0.38,
    metalness: 0.86,
    baseToughnessMpa: 210.0,
    densityKgM3: 8800,
    saltSensitivity: 0.55,
    uvSensitivity: 0.05,
    bioReceptivity: 0.08,
    category: 'materials',
    description: 'Marine-grade bronze alloy developing verdigris patina under saline mist.',
  },
  {
    id: 'GalvanizedSteel',
    name: 'GalvanizedSteel',
    color: '#8D99A6',
    roughness: 0.34,
    metalness: 0.88,
    baseToughnessMpa: 365.0,
    densityKgM3: 7850,
    saltSensitivity: 0.32,
    uvSensitivity: 0.02,
    bioReceptivity: 0.04,
    category: 'materials',
    description: 'Zinc-coated structural iron hoops and fasteners with electrochemical pitting model.',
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

export function sampleTerrainHeight(terrain: TerrainState, wx: number, wz: number): number {
  if (!terrain.hasTerrain || terrain.heights.length === 0) {
    return 0;
  }
  const lx = Math.max(0, Math.min(terrain.width - 1.001, wx - terrain.originX - 0.5));
  const lz = Math.max(0, Math.min(terrain.depth - 1.001, wz - terrain.originZ - 0.5));
  const x0 = Math.floor(lx);
  const z0 = Math.floor(lz);
  const x1 = Math.min(terrain.width - 1, x0 + 1);
  const z1 = Math.min(terrain.depth - 1, z0 + 1);
  const fx = lx - x0;
  const fz = lz - z0;

  const h00 = terrain.heights[z0 * terrain.width + x0] ?? 0;
  const h10 = terrain.heights[z0 * terrain.width + x1] ?? h00;
  const h01 = terrain.heights[z1 * terrain.width + x0] ?? h00;
  const h11 = terrain.heights[z1 * terrain.width + x1] ?? h00;

  const h0 = h00 * (1 - fx) + h10 * fx;
  const h1 = h01 * (1 - fx) + h11 * fx;
  return Number((h0 * (1 - fz) + h1 * fz).toFixed(3));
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
  const items: PaletteItem[] = materials.map((m) => ({
    id: `mat_${m.id}`,
    name: m.name,
    category: m.category,
    provenance: m.category === 'organisms' ? 'Estimated (DEB)' : 'Measured',
    color: m.color,
    partKind: 'rock',
    assetId: `mat_${m.id}`,
    massKg: Math.round(m.densityKgM3 * 0.15),
    description: m.description,
  }));

  const basePlaceables: PaletteItem[] = [
    {
      id: 'place_cabin',
      name: 'Coastal Cabin',
      category: 'placeables',
      provenance: 'Measured',
      color: '#9C734B',
      partKind: 'structure',
      assetId: 'structure_coastal_v2',
      massKg: 4250,
      description: 'Multi-part stone base & weathered timber coastal cabin with porch.',
    },
    {
      id: 'place_barrel',
      name: 'Oak Barrel',
      category: 'placeables',
      provenance: 'Measured',
      color: '#8C6239',
      partKind: 'prop',
      assetId: 'oak_prop_v1',
      massKg: 48,
      description: 'Cooped oak staves with galvanized steel hoops and fluid buoyancy.',
    },
    {
      id: 'place_pine',
      name: 'Coastal Pine',
      category: 'placeables',
      provenance: 'Estimated (DEB)',
      color: '#466D3C',
      partKind: 'plant',
      assetId: 'coastal_plant_stand',
      massKg: 680,
      description: 'Three-tier conifer canopy bound to wind sway & DEB transpiration.',
    },
    {
      id: 'place_rock',
      name: 'Basalt Boulder',
      category: 'placeables',
      provenance: 'Measured',
      color: '#6E747E',
      partKind: 'rock',
      assetId: 'basalt_boulder_v1',
      massKg: 820,
      description: 'Multi-faceted coastal basalt stone cluster.',
    },
    {
      id: 'place_villager',
      name: 'PD-Muscle Villager',
      category: 'placeables',
      provenance: 'Derived',
      color: '#5B84B1',
      partKind: 'agent',
      assetId: 'agent_pd_rig',
      massKg: 74,
      description: '15-bone articulated PD character with soft-tissue satchel.',
    },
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
            provenance: 'Derived',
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

  return [...items, ...basePlaceables];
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