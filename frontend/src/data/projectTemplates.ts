// @ts-nocheck
import {
  EntityNode,
  TerrainState,
  WorldSnapshot,
  EngineSettings,
  DisplayFlags,
  ShaderGraphState,
  RigState,
  VirtualFile,
} from '../types/niu';
import { makeBlankWorldSnapshot } from './initialWorld';

/** New Project Template definition */
export interface NewProjectTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  /** Generates the initial world snapshot for this template */
  buildSnapshot: () => WorldSnapshot;
  /** Optional: additional editor state to apply */
  editorState?: {
    settings?: Partial<EngineSettings>;
    displayFlags?: Partial<DisplayFlags>;
    shaderGraph?: Partial<ShaderGraphState>;
    rigState?: Partial<RigState>;
    scripts?: VirtualFile[];
  };
}

/** Template: Empty - blank 30x30 world */
export function buildEmptyTemplate(): WorldSnapshot {
  return makeBlankWorldSnapshot();
}

/** Template: Village World - coastal village scenario */
export function buildVillageTemplate(): WorldSnapshot {
  const snapshot = makeBlankWorldSnapshot();
  
  // Village terrain: gentle hills, water at edges
  const t = snapshot.terrain;
  const width = t.width;
  const depth = t.depth;
  const heights = [...t.heights];
  const materials = [...t.materials];
  const moisture = [...t.moisture];
  const waterLevel = 0.5;
  
  for (let gz = 0; gz < depth; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const idx = gz * width + gx;
      const cx = gx - width / 2;
      const cz = gz - depth / 2;
      const dist = Math.sqrt(cx * cx + cz * cz);
      const angle = Math.atan2(cz, cx);
      
      // Rolling hills with noise
      let h = 0.3 * Math.sin(dist * 0.3) * Math.cos(angle * 2) + 
              0.15 * Math.sin(dist * 0.7 + 1.2) * Math.cos(angle * 3);
      
      // Flatten center for village
      if (dist < 4) {
        h = Math.max(0, h * (1 - dist / 4));
      }
      
      // Water at edges
      if (dist > 12) {
        h = -0.2 + 0.1 * Math.sin(dist * 0.5);
      }
      
      heights[idx] = h;
      moisture[idx] = dist > 12 ? 0.9 : 0.3 + 0.2 * Math.sin(dist);
      
      // Material by height/moisture
      if (dist > 12) materials[idx] = 'Sand';
      else if (h > 0.5) materials[idx] = 'Stone';
      else if (h > 0.1) materials[idx] = 'Clay';
      else materials[idx] = 'Sand';
    }
  }
  
  return {
    ...snapshot,
    terrain: {
      ...t,
      heights,
      materials,
      moisture,
      waterLevel,
      hasTerrain: true,
      hasWater: true,
    },
    entities: [
      // Cabin
      {
        id: 'ent_cabin_01',
        name: 'Fisher Cabin',
        partKind: 'structure',
        position: [2, 0.15, -1] as [number, number, number],
        rotation: [0, 0.5, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        massKg: 8500,
        materialId: 'WoodPlanks',
        visible: true,
        components: ['RigidBody3D'],
        metadata: { description: 'Stone foundation + timber plank cabin' },
      },
      // Barrel
      {
        id: 'ent_barrel_01',
        name: 'Oak Barrel',
        partKind: 'prop',
        position: [3.5, 0.15, -0.5] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        massKg: 45,
        materialId: 'WoodPlanks',
        visible: true,
        components: ['RigidBody3D'],
        metadata: { description: 'Cooped oak barrel with three galvanized steel hoops' },
      },
      // Pine tree
      {
        id: 'ent_pine_01',
        name: 'Coastal Pine',
        partKind: 'plant',
        position: [-4, 0, 5] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        massKg: 120,
        materialId: 'PineWood',
        visible: true,
        components: ['FoliageEntity3D'],
        metadata: { debSpecies: 'tree_pine', growthStage: 0.7 },
      },
      // Agent
      {
        id: 'ent_agent_01',
        name: 'Villager',
        partKind: 'agent',
        position: [1, 0.15, 0] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        massKg: 75,
        materialId: 'WoodPlanks',
        visible: true,
        components: ['ArticulatedPDActor'],
        metadata: { debSpecies: 'human', energy: 100, age: 25 },
      },
    ],
  };
}

/** Template: Top-Down Playable - locked camera, WASD control */
export function buildTopDownTemplate(): WorldSnapshot {
  const snapshot = makeBlankWorldSnapshot();
  
  // Flat terrain for top-down play
  const t = snapshot.terrain;
  const width = t.width;
  const depth = t.depth;
  const heights = [...t.heights];
  const materials = [...t.materials];
  
  for (let gz = 0; gz < depth; gz++) {
    for (let gx = 0; gx < width; gx++) {
      const idx = gz * width + gx;
      heights[idx] = 0;
      materials[idx] = 'Sand';
    }
  }
  
  return {
    ...snapshot,
    terrain: {
      ...t,
      heights,
      materials,
      hasTerrain: true,
      hasWater: false,
    },
    entities: [
      // Player agent at center
      {
        id: 'ent_player_01',
        name: 'Player',
        partKind: 'agent',
        position: [0, 0.15, 0] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        massKg: 75,
        materialId: 'WoodPlanks',
        visible: true,
        components: ['ArticulatedPDActor', 'PlayerControlled'],
        metadata: { isPlayer: true, debSpecies: 'human', energy: 100 },
      },
      // Some props to interact with
      {
        id: 'ent_crate_01',
        name: 'Wooden Crate',
        partKind: 'prop',
        position: [3, 0.15, 2] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        massKg: 30,
        materialId: 'WoodPlanks',
        visible: true,
        components: ['RigidBody3D'],
      },
      {
        id: 'ent_crate_02',
        name: 'Wooden Crate',
        partKind: 'prop',
        position: [-2, 0.15, -3] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        massKg: 30,
        materialId: 'WoodPlanks',
        visible: true,
        components: ['RigidBody3D'],
      },
    ],
  };
}

/** All available templates */
export const NEW_PROJECT_TEMPLATES: NewProjectTemplate[] = [
  {
    id: 'empty',
    name: 'Empty World',
    description: 'Blank 30×30 grid. Start from nothing.',
    icon: 'crop_free',
    buildSnapshot: buildEmptyTemplate,
    editorState: {
      displayFlags: { grid: true, wireframe: false, postBloom: true },
    },
  },
  {
    id: 'village',
    name: 'Village World',
    description: 'Coastal village with terrain, water, structures, and an agent.',
    icon: 'home',
    buildSnapshot: buildVillageTemplate,
    editorState: {
      displayFlags: { grid: true, wireframe: false, postBloom: true, water: true },
    },
  },
  {
    id: 'topdown',
    name: 'Top-Down Playable',
    description: 'Locked top-down camera, WASD agent control, minimal UI.',
    icon: 'keyboard',
    buildSnapshot: buildTopDownTemplate,
    editorState: {
      settings: { deviceTier: 'standard' },
      displayFlags: { grid: true, wireframe: false, postBloom: false },
    },
  },
];

/** Get template by ID */
export function getTemplateById(id: string): NewProjectTemplate | undefined {
  return NEW_PROJECT_TEMPLATES.find(t => t.id === id);
}