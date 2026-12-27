/** CC0 Sample Props — Kenney.nl & OpenGameArt.org free packs
 *  These are recommended CC0 (public domain) 3D model packs for starter content.
 *  Actual model files (.glb) should be downloaded and placed in:
 *    public/assets/cc0_samples/
 *  License: CC0 1.0 Universal (public domain) — no attribution required.
 *  Sources: kenney.nl, opengameart.org
 */

export interface CC0SamplePack {
  id: string;
  name: string;
  description: string;
  sourceUrl: string;
  license: 'CC0-1.0';
  category: 'props' | 'furniture' | 'nature' | 'vehicles' | 'structures';
  models: CC0SampleModel[];
  totalSizeMB: number;
}

export interface CC0SampleModel {
  id: string;
  name: string;
  filename: string; // Expected .glb filename
  description: string;
  tris: number;
  bounds: string; // e.g., "1.2 × 0.8 × 0.6 m"
  partKind: 'prop' | 'structure' | 'plant' | 'vehicle';
  tags: string[];
}

/** Kenney CC0 Pack: "Kenney 3D Low Poly Props" */
export const CC0_KENNEY_PROPS: CC0SamplePack = {
  id: 'kenney_props',
  name: 'Kenney Low-Poly Props',
  description: '30+ low-poly props (crates, barrels, signs, tools, food items). Perfect for populating scenes.',
  sourceUrl: 'https://kenney.nl/assets/low-poly-props',
  license: 'CC0-1.0',
  category: 'props',
  totalSizeMB: 4.2,
  models: [
    { id: 'crate_01', name: 'Wooden Crate', filename: 'crate.glb', description: 'Standard wooden shipping crate', tris: 284, bounds: '1.0 × 1.0 × 1.0 m', partKind: 'prop', tags: ['storage', 'wood'] },
    { id: 'barrel_01', name: 'Oak Barrel', filename: 'barrel.glb', description: 'Traditional oak barrel with metal hoops', tris: 412, bounds: '0.6 × 0.9 × 0.6 m', partKind: 'prop', tags: ['storage', 'liquid', 'wood'] },
    { id: 'sign_01', name: 'Wooden Signpost', filename: 'signpost.glb', description: 'Directional signpost with arrow', tris: 156, bounds: '0.3 × 1.8 × 0.1 m', partKind: 'prop', tags: ['signage', 'wood'] },
    { id: 'lantern_01', name: 'Hanging Lantern', filename: 'lantern.glb', description: 'Metal hanging lantern with glass', tris: 320, bounds: '0.2 × 0.4 × 0.2 m', partKind: 'prop', tags: ['lighting', 'metal', 'glass'] },
    { id: 'anvil_01', name: 'Blacksmith Anvil', filename: 'anvil.glb', description: 'Classic blacksmith anvil', tris: 448, bounds: '0.5 × 0.3 × 0.4 m', partKind: 'prop', tags: ['crafting', 'metal'] },
    { id: 'sack_01', name: 'Grain Sack', filename: 'sack.glb', description: 'Burlap sack, can be stacked', tris: 188, bounds: '0.4 × 0.5 × 0.3 m', partKind: 'prop', tags: ['storage', 'fabric'] },
    { id: 'bottle_01', name: 'Glass Bottle', filename: 'bottle.glb', description: 'Green glass bottle with cork', tris: 220, bounds: '0.07 × 0.25 × 0.07 m', partKind: 'prop', tags: ['consumable', 'glass'] },
    { id: 'bread_01', name: 'Loaf of Bread', filename: 'bread.glb', description: 'Round artisan bread loaf', tris: 132, bounds: '0.15 × 0.08 × 0.15 m', partKind: 'prop', tags: ['food', 'organic'] },
    { id: 'apple_01', name: 'Apple', filename: 'apple.glb', description: 'Single red apple', tris: 96, bounds: '0.08 × 0.08 × 0.08 m', partKind: 'prop', tags: ['food', 'organic'] },
    { id: 'hammer_01', name: 'Claw Hammer', filename: 'hammer.glb', description: 'Steel claw hammer with wooden handle', tris: 180, bounds: '0.35 × 0.12 × 0.04 m', partKind: 'prop', tags: ['tool', 'metal', 'wood'] },
  ],
};

/** Kenney CC0 Pack: "Kenney 3D Low Poly Furniture" */
export const CC0_KENNEY_FURNITURE: CC0SamplePack = {
  id: 'kenney_furniture',
  name: 'Kenney Low-Poly Furniture',
  description: 'Interior furniture set (chairs, tables, beds, cabinets, shelves).',
  sourceUrl: 'https://kenney.nl/assets/low-poly-furniture',
  license: 'CC0-1.0',
  category: 'furniture',
  totalSizeMB: 3.8,
  models: [
    { id: 'chair_01', name: 'Wooden Chair', filename: 'chair.glb', description: 'Simple four-legged wooden chair', tris: 340, bounds: '0.45 × 0.9 × 0.5 m', partKind: 'prop', tags: ['seating', 'wood', 'indoor'] },
    { id: 'table_01', name: 'Dining Table', filename: 'table.glb', description: 'Rectangular dining table for 4', tris: 420, bounds: '1.2 × 0.75 × 0.8 m', partKind: 'prop', tags: ['surface', 'wood', 'indoor'] },
    { id: 'bed_01', name: 'Single Bed', filename: 'bed.glb', description: 'Single bed with simple frame', tris: 380, bounds: '1.0 × 0.5 × 2.0 m', partKind: 'prop', tags: ['sleep', 'wood', 'indoor'] },
    { id: 'bookshelf_01', name: 'Bookshelf', filename: 'bookshelf.glb', description: 'Tall bookshelf with 5 shelves', tris: 520, bounds: '0.8 × 2.0 × 0.3 m', partKind: 'prop', tags: ['storage', 'wood', 'indoor'] },
    { id: 'stool_01', name: 'Bar Stool', filename: 'stool.glb', description: 'Tall wooden bar stool', tris: 280, bounds: '0.35 × 1.0 × 0.35 m', partKind: 'prop', tags: ['seating', 'wood', 'indoor'] },
  ],
};

/** Kenney CC0 Pack: "Kenney 3D Low Poly Nature" */
export const CC0_KENNEY_NATURE: CC0SamplePack = {
  id: 'kenney_nature',
  name: 'Kenney Low-Poly Nature',
  description: 'Trees, rocks, grass, flowers, mushrooms for outdoor scenes.',
  sourceUrl: 'https://kenney.nl/assets/low-poly-nature',
  license: 'CC0-1.0',
  category: 'nature',
  totalSizeMB: 5.1,
  models: [
    { id: 'tree_pine_01', name: 'Pine Tree (Small)', filename: 'pine_small.glb', description: 'Small low-poly pine tree', tris: 480, bounds: '1.5 × 3.0 × 1.5 m', partKind: 'plant', tags: ['tree', 'pine', 'evergreen', 'outdoor'] },
    { id: 'tree_oak_01', name: 'Oak Tree (Medium)', filename: 'oak_medium.glb', description: 'Medium oak tree with broad canopy', tris: 720, bounds: '3.0 × 4.5 × 3.0 m', partKind: 'plant', tags: ['tree', 'oak', 'deciduous', 'outdoor'] },
    { id: 'rock_01', name: 'Field Stone', filename: 'rock_small.glb', description: 'Small weathered field stone', tris: 120, bounds: '0.4 × 0.3 × 0.4 m', partKind: 'prop', tags: ['rock', 'stone', 'outdoor'] },
    { id: 'rock_02', name: 'Large Boulder', filename: 'boulder.glb', description: 'Large mossy boulder', tris: 280, bounds: '1.2 × 0.8 × 1.0 m', partKind: 'prop', tags: ['rock', 'stone', 'outdoor'] },
    { id: 'grass_01', name: 'Grass Tuft', filename: 'grass_tuft.glb', description: 'Small grass clump', tris: 48, bounds: '0.15 × 0.1 × 0.15 m', partKind: 'plant', tags: ['grass', 'groundcover', 'outdoor'] },
    { id: 'flower_01', name: 'Wildflower', filename: 'flower.glb', description: 'Colorful wildflower', tris: 64, bounds: '0.08 × 0.2 × 0.08 m', partKind: 'plant', tags: ['flower', 'colorful', 'outdoor'] },
    { id: 'mushroom_01', name: 'Mushroom', filename: 'mushroom.glb', description: 'Red-capped mushroom', tris: 80, bounds: '0.1 × 0.12 × 0.1 m', partKind: 'plant', tags: ['mushroom', 'fungi', 'outdoor'] },
    { id: 'bush_01', name: 'Berry Bush', filename: 'bush.glb', description: 'Low berry bush', tris: 220, bounds: '0.8 × 0.5 × 0.8 m', partKind: 'plant', tags: ['bush', 'berries', 'outdoor'] },
  ],
};

/** Kenney CC0 Pack: "Kenney 3D Low Poly Vehicles" */
export const CC0_KENNEY_VEHICLES: CC0SamplePack = {
  id: 'kenney_vehicles',
  name: 'Kenney Low-Poly Vehicles',
  description: 'Cars, trucks, carts, boats — simple vehicles for transport.',
  sourceUrl: 'https://kenney.nl/assets/low-poly-vehicles',
  license: 'CC0-1.0',
  category: 'vehicles',
  totalSizeMB: 4.5,
  models: [
    { id: 'cart_01', name: 'Wooden Cart', filename: 'cart.glb', description: 'Two-wheeled wooden hand cart', tris: 420, bounds: '0.8 × 0.6 × 1.2 m', partKind: 'vehicle', tags: ['transport', 'wood', 'wheels'] },
    { id: 'boat_01', name: 'Rowboat', filename: 'rowboat.glb', description: 'Small wooden rowboat', tris: 380, bounds: '1.2 × 0.5 × 3.0 m', partKind: 'vehicle', tags: ['water', 'transport', 'wood'] },
    { id: 'wagon_01', name: 'Covered Wagon', filename: 'wagon.glb', description: 'Canvas-covered pioneer wagon', tris: 680, bounds: '1.5 × 1.3 × 3.0 m', partKind: 'vehicle', tags: ['transport', 'wood', 'canvas', 'wheels'] },
  ],
};

/** Kenney CC0 Pack: "Kenney 3D Low Poly Buildings" */
export const CC0_KENNEY_BUILDINGS: CC0SamplePack = {
  id: 'kenney_buildings',
  name: 'Kenney Low-Poly Buildings',
  description: 'Modular building pieces (walls, floors, roofs, doors, windows).',
  sourceUrl: 'https://kenney.nl/assets/low-poly-buildings',
  license: 'CC0-1.0',
  category: 'structures',
  totalSizeMB: 6.2,
  models: [
    { id: 'wall_01', name: 'Stone Wall Section', filename: 'wall_stone.glb', description: 'Straight stone wall section', tris: 240, bounds: '2.0 × 2.5 × 0.4 m', partKind: 'structure', tags: ['wall', 'stone', 'modular'] },
    { id: 'floor_01', name: 'Wooden Floor Tile', filename: 'floor_wood.glb', description: '1×1m wooden floor tile', tris: 96, bounds: '1.0 × 0.1 × 1.0 m', partKind: 'structure', tags: ['floor', 'wood', 'modular'] },
    { id: 'roof_01', name: 'Pitched Roof', filename: 'roof.glb', description: 'Pitched roof section', tris: 180, bounds: '2.0 × 1.0 × 2.5 m', partKind: 'structure', tags: ['roof', 'wood', 'modular'] },
    { id: 'door_01', name: 'Wooden Door', filename: 'door.glb', description: 'Hinged wooden door', tris: 160, bounds: '1.0 × 2.0 × 0.1 m', partKind: 'structure', tags: ['door', 'wood', 'modular'] },
    { id: 'window_01', name: 'Window Frame', filename: 'window.glb', description: 'Wooden window frame with glass', tris: 140, bounds: '1.0 × 1.0 × 0.1 m', partKind: 'structure', tags: ['window', 'glass', 'wood', 'modular'] },
  ],
};

/** All available CC0 sample packs */
export const CC0_SAMPLE_PACKS: CC0SamplePack[] = [
  CC0_KENNEY_PROPS,
  CC0_KENNEY_FURNITURE,
  CC0_KENNEY_NATURE,
  CC0_KENNEY_VEHICLES,
  CC0_KENNEY_BUILDINGS,
];

/** Total estimated download size */
export const CC0_TOTAL_SIZE_MB = CC0_SAMPLE_PACKS.reduce((sum, p) => sum + p.totalSizeMB, 0);

/** Get all models from all packs */
export function getAllCC0Models(): CC0SampleModel[] {
  return CC0_SAMPLE_PACKS.flatMap(pack => pack.models);
}

/** Get pack by ID */
export function getCC0PackById(id: string): CC0SamplePack | undefined {
  return CC0_SAMPLE_PACKS.find(p => p.id === id);
}

/** Expected public folder structure:
 * public/assets/cc0_samples/
 *   props/
 *     crate.glb, barrel.glb, signpost.glb, lantern.glb, anvil.glb, sack.glb, bottle.glb, bread.glb, apple.glb, hammer.glb
 *   furniture/
 *     chair.glb, table.glb, bed.glb, bookshelf.glb, stool.glb
 *   nature/
 *     pine_small.glb, oak_medium.glb, rock_small.glb, boulder.glb, grass_tuft.glb, flower.glb, mushroom.glb, bush.glb
 *   vehicles/
 *     cart.glb, rowboat.glb, wagon.glb
 *   structures/
 *     wall_stone.glb, floor_wood.glb, roof.glb, door.glb, window.glb
 */