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

// DEFAULT_MATERIAL_SPECS removed — authoritative materials come from Rust core via `scene` response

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

// computeEntityExposure removed — authoritative aging fields come from Rust core via `scene` response (toughness, strength, integrity, moss, fungi, etc.)

// buildInitialEntities removed — authoritative entities come from Rust core via `scene` response