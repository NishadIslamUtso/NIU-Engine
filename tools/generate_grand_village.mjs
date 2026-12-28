import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outPath = path.join(rootDir, 'data', 'grand_village_150km2.json');

// Deterministic PRNG (Mulberry32)
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = makeRng(20261228);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const range = (min, max) => min + rng() * (max - min);

// Exact 1:1 SI Meter Scale — fitted realistically to a living village of 200 humans,
// 135+ buildings/props, farmland, forest belts, river & harbor bay:
// 100 x 100 terrain cells x 12.0 m/cell = 1,200.0 m x 1,200.0 m (1.44 km², 10,000 cells)
// 1 world unit = 1.000 real SI meter.
const GRID = 100;
const CELL_M = 12.0;
const WORLD_M = GRID * CELL_M; // 1,200 m

// World Time:
// 1 full 24-hour day = 30.0 real-world minutes (1,800.0 s, 48x real-time)
// 7,200 ticks/day => 250.0 ms real-world interval per tick (4.00 Hz)
// Starts Day 1 at 08:30 AM (initial_tick = 2550) for warm golden morning sun.
const DAY_LENGTH_IRL_SEC = 1800.0;
const TICKS_PER_DAY = 7200;
const INITIAL_TICK = 2550; // 08:30 AM

// Winding river center X (in cell coords) as a function of Z
function riverCenterX(gz) {
  return 68 + Math.sin(gz * 0.085) * 8 + Math.cos(gz * 0.042) * 3.5;
}

// Compute terrain height in real meters at cell (gx, gz) with clean bank separation
// (dry land >= 2.2 m, submerged river/harbor beds <= -1.6 m, zero Z-fighting)
function heightAt(gx, gz) {
  const rx = riverCenterX(gz);
  const distRiver = Math.abs(gx - rx);
  const northHills = Math.max(0, (30 - gz) / 30) * (18 + Math.sin(gx * 0.16) * 8 + Math.cos(gz * 0.19) * 5);
  const westRidge = Math.max(0, (22 - gx) / 22) * (11 + Math.cos(gz * 0.13) * 5);
  const rolling = Math.sin(gx * 0.09) * Math.cos(gz * 0.09) * 2.4 + Math.sin((gx + gz) * 0.19) * 0.9;
  let h = 5.4 + northHills + westRidge + rolling;

  // Flatten central village square around (44, 50) -> (534 m, 606 m)
  const dt = Math.hypot(gx - 44, gz - 50);
  if (dt < 14) {
    const f = dt / 14;
    h = h * f + 5.2 * (1 - f);
  }

  // Southern coastal harbor cove: crisp shoreline drop across gz = 82..86
  const inBay = gz >= 86;
  if (gz >= 82 && gz < 86) {
    const t = (gz - 82) / 4;
    h = h * (1 - t) + 2.3 * t;
  } else if (inBay) {
    const depthFactor = Math.min(1, (gz - 85) / 8);
    h = -1.8 - depthFactor * 2.9;
  }

  // Winding ~36m-wide river carved cleanly below water level
  const inRiver = !inBay && distRiver <= 2.4 && gz < 86;
  if (!inBay && distRiver < 4.2 && gz < 86) {
    if (distRiver <= 1.8) {
      h = -2.3;
    } else if (distRiver <= 2.4) {
      const t = (distRiver - 1.8) / 0.6;
      h = -2.3 * (1 - t) + (-1.5) * t;
    } else {
      const t = (distRiver - 2.4) / 1.8;
      h = 2.2 + (Math.max(2.5, h) - 2.2) * t;
    }
  }

  if (!inBay && !inRiver) {
    h = Math.max(2.2, h);
  }

  return Number(h.toFixed(2));
}

const heights = [];
const water = [];
const stone = [];
const mud = [];
const sand = [];
const gravel = [];
const clay = [];
const dirt = [];
const farmland = [];
const paths = [];

for (let gz = 0; gz < GRID; gz++) {
  const row = [];
  for (let gx = 0; gx < GRID; gx++) {
    const h = heightAt(gx, gz);
    row.push(h);
    const rx = riverCenterX(gz);
    const distRiver = Math.abs(gx - rx);
    if (h < -0.4) {
      water.push({ gx, gz, amount: Number((-0.2 - h).toFixed(2)) });
    }
    if (h > 13.5) {
      stone.push([gx, gz]);
    } else if (gz >= 80 && gz <= 85) {
      // Sandy harbor beach & tidal mudflat pockets
      if ((gx + gz) % 4 === 0) mud.push([gx, gz]);
      else sand.push([gx, gz]);
    } else if (distRiver >= 2.2 && distRiver < 4.0 && gz < 82) {
      // Muddy banks + gravel shoals + sandy bars along river
      if ((gx + gz) % 5 === 0) gravel.push([gx, gz]);
      else if ((gx * 3 + gz) % 3 === 0) sand.push([gx, gz]);
      else mud.push([gx, gz]);
    }
  }
  heights.push(row);
}

// Potter's clay pit near east meadow by river
for (let gz = 54; gz <= 58; gz++) {
  for (let gx = 56; gx <= 59; gx++) {
    clay.push([gx, gz]);
  }
}

// Agricultural crop fields (tilled farmland soil west & east of town)
const farmZones = [
  { x0: 23, x1: 31, z0: 40, z1: 48 },
  { x0: 23, x1: 31, z0: 52, z1: 61 },
  { x0: 52, x1: 59, z0: 40, z1: 47 },
  { x0: 36, x1: 48, z0: 64, z1: 71 },
];
for (const z of farmZones) {
  for (let gz = z.z0; gz <= z.z1; gz++) {
    for (let gx = z.x0; gx <= z.x1; gx++) {
      farmland.push([gx, gz]);
    }
  }
}

// Cobblestone town plaza & main roads + dirt country lanes
for (let gz = 47; gz <= 53; gz++) {
  for (let gx = 41; gx <= 47; gx++) {
    paths.push([gx, gz]);
  }
}
for (let gz = 22; gz <= 81; gz++) paths.push([44, gz]);
for (let gx = 20; gx <= 76; gx++) paths.push([gx, 50]);
for (let gx = 32; gx <= 66; gx++) paths.push([gx, 62]);
// Country dirt lanes branching off to farms/mills
for (let gx = 22; gx <= 43; gx++) dirt.push([gx, 44]);
for (let gx = 45; gx <= 60; gx++) dirt.push([gx, 44]);
for (let gz = 54; gz <= 74; gz++) dirt.push([33, gz]);
for (let gz = 34; gz <= 49; gz++) dirt.push([54, gz]);

// Town center in exact real SI meters
const TOWN_X = 44 * CELL_M + CELL_M * 0.5; // 534 m
const TOWN_Z = 50 * CELL_M + CELL_M * 0.5; // 606 m

const structures = [];
const addStruct = (kind, x, z, name, model_path) => {
  const s = { kind, x: Number(x.toFixed(2)), z: Number(z.toFixed(2)), name, single_mesh: true };
  if (model_path) s.model_path = model_path;
  structures.push(s);
};

// 1) Civic Core — Town Hall, Market Plaza, 8 Stalls, 4 Schools, 3 Clinics, 3 Inns, 2 Shrines, 6 Wells
addStruct('hall', TOWN_X, TOWN_Z - 26, 'Grand Town Hall', 'hall.glb');
addStruct('market', TOWN_X, TOWN_Z + 10, 'Central Market Plaza', 'market.glb');
addStruct('well', TOWN_X - 15, TOWN_Z - 6, 'Plaza Well', 'well.glb');
addStruct('well', TOWN_X + 15, TOWN_Z - 6, 'East Well', 'well.glb');
addStruct('shrine', TOWN_X + 42, TOWN_Z - 26, 'North Hill Shrine', 'shrine.glb');
addStruct('shrine', TOWN_X - 44, TOWN_Z + 32, 'Riverbank Shrine', 'shrine.glb');
addStruct('school', TOWN_X - 34, TOWN_Z - 28, 'Primary Academy', 'school.glb');
addStruct('school', TOWN_X + 52, TOWN_Z + 18, 'East Guild School', 'school.glb');
addStruct('school', TOWN_X - 96, TOWN_Z + 72, 'West Hamlet School', 'school.glb');
addStruct('school', TOWN_X + 102, TOWN_Z - 82, 'Highland School', 'school.glb');
addStruct('clinic', TOWN_X - 32, TOWN_Z + 12, 'Central Apothecary & Clinic', 'clinic.glb');
addStruct('clinic', TOWN_X + 86, TOWN_Z + 52, 'Harbor Ward Clinic', 'clinic.glb');
addStruct('clinic', TOWN_X - 88, TOWN_Z - 62, 'West Valley Clinic', 'clinic.glb');
addStruct('inn', TOWN_X + 32, TOWN_Z + 12, 'Crossroads Inn', 'inn.glb');
addStruct('inn', TOWN_X - 66, TOWN_Z + 44, 'Millbrook Bakery & Inn', 'inn.glb');
addStruct('inn', TOWN_X + 98, TOWN_Z + 96, 'Harbor Tavern', 'inn.glb');

// 8 Market Stalls framing the Central Plaza
for (let i = 0; i < 8; i++) {
  const ang = (i / 8) * Math.PI * 2;
  addStruct(
    'market_stall',
    TOWN_X + Math.cos(ang) * 18,
    TOWN_Z + 10 + Math.sin(ang) * 14,
    `Market Stall ${i + 1}`,
    i % 2 === 0 ? 'market_stall_1.glb' : 'market_stall_2.glb'
  );
}

// 52 Houses & Cottages in walkable concentric village lanes
const houseModels = ['house_1.glb', 'house_2.glb', 'house_3.glb', 'house_4.glb', 'cottage.glb'];
for (let i = 0; i < 52; i++) {
  const ring = 1 + Math.floor(i / 17);
  const idxInRing = i % 17;
  const radius = 50 + ring * 24 + range(-3.5, 4.0);
  const angle = (idxInRing / 17) * Math.PI * 2 + ring * 0.21 + range(-0.06, 0.06);
  const x = TOWN_X + Math.cos(angle) * radius;
  const z = TOWN_Z + Math.sin(angle) * radius;
  const kind = i % 5 === 4 ? 'cottage' : 'house';
  addStruct(kind, x, z, `${kind === 'cottage' ? 'Cottage' : 'House'} ${i + 1}`, houseModels[i % houseModels.length]);
}

// 20 Rural & Regional Huts
for (let i = 0; i < 20; i++) {
  const cluster = i % 4;
  const cx = cluster === 0 ? TOWN_X - 155 : cluster === 1 ? TOWN_X + 145 : cluster === 2 ? TOWN_X - 110 : TOWN_X + 95;
  const cz = cluster === 0 ? TOWN_Z + 95 : cluster === 1 ? TOWN_Z - 115 : cluster === 2 ? TOWN_Z - 165 : TOWN_Z + 185;
  addStruct('hut', cx + range(-32, 32), cz + range(-28, 28), `Rural Hut ${i + 1}`, 'hut.glb');
}

// Barns, Smithies, Windmills, Lumbermills, Granaries, Mines, Watchtowers, Wells, Docks, Bridges, Farm Plots
for (let i = 0; i < 6; i++) {
  addStruct('barn', TOWN_X + range(-145, 145), TOWN_Z + (i < 3 ? 112 : -112) + range(-18, 18), `Barn & Stable ${i + 1}`, 'barn.glb');
}
for (let i = 0; i < 4; i++) {
  addStruct('smithy', TOWN_X + (i % 2 === 0 ? -44 : 44) + range(-10, 10), TOWN_Z + (i < 2 ? -54 : 54), `Smithy & Workshop ${i + 1}`, 'smithy.glb');
}
for (let i = 0; i < 3; i++) {
  addStruct('mill', TOWN_X - 108 + i * 96, TOWN_Z + 96, `Windmill ${i + 1}`, 'mill.glb');
}
for (let i = 0; i < 3; i++) {
  addStruct('lumbermill', TOWN_X - 175 + i * 28, TOWN_Z - 145 + i * 22, `Lumbermill ${i + 1}`, 'lumbermill.glb');
}
for (let i = 0; i < 3; i++) {
  addStruct('granary', TOWN_X + 68 + i * 22, TOWN_Z - 64, `Granary ${i + 1}`, 'barn.glb');
}
addStruct('mine', TOWN_X - 190, TOWN_Z - 260, 'Northern Iron Mine', 'rock_moss.glb');
addStruct('mine', TOWN_X + 145, TOWN_Z - 270, 'Highland Quarry', 'rock.glb');
for (let i = 0; i < 4; i++) {
  const dx = i % 2 === 0 ? -115 : 115;
  const dz = i < 2 ? -115 : 115;
  addStruct('watchtower', TOWN_X + dx, TOWN_Z + dz, `Watchtower ${i + 1}`, 'watchtower.glb');
}
for (let i = 0; i < 4; i++) {
  addStruct('well', TOWN_X + (i - 1.5) * 95, TOWN_Z + (i % 2 === 0 ? 88 : -88), `District Well ${i + 3}`, 'well.glb');
}
// Fishing Docks along the southern harbor cove
for (let i = 0; i < 4; i++) {
  const gx = 34 + i * 8;
  addStruct('dock', gx * CELL_M + CELL_M * 0.5, 81 * CELL_M + CELL_M * 0.5, `Harbor Dock ${i + 1}`, 'dock.glb');
}
// Bridges across the winding river
for (let i = 0; i < 2; i++) {
  const gz = i === 0 ? 50 : 62;
  const rx = riverCenterX(gz);
  addStruct('bridge', rx * CELL_M + CELL_M * 0.5, gz * CELL_M + CELL_M * 0.5, `River Bridge ${i + 1}`, 'dock.glb');
}
// 12 Farm Plots right inside farmland zones
for (let i = 0; i < 12; i++) {
  const side = i < 6 ? -1 : 1;
  const row = i % 6;
  addStruct('farm_plot', TOWN_X + side * (118 + (row % 2) * 28), TOWN_Z + (row - 2.5) * 32, `Farmland Plot ${i + 1}`, 'farm_plot.glb');
}

// 2) Street, Market & Farmyard Props (every prop GLB represented)
addStruct('bonfire', TOWN_X, TOWN_Z - 7, 'Town Square Bonfire', 'bonfire.glb');
addStruct('bonfire', TOWN_X - 66, TOWN_Z + 38, 'Inn Hearth', 'bonfire.glb');
addStruct('bonfire', TOWN_X + 102, TOWN_Z + 90, 'Harbor Fire', 'bonfire.glb');
for (let i = 0; i < 8; i++) {
  const ang = (i / 8) * Math.PI * 2 + 0.3;
  addStruct('bench', TOWN_X + Math.cos(ang) * 11, TOWN_Z - 7 + Math.sin(ang) * 9, `Plaza Bench ${i + 1}`, 'bench.glb');
}
for (let i = 0; i < 12; i++) {
  const ang = (i / 12) * Math.PI * 2;
  addStruct('barrel', TOWN_X + Math.cos(ang) * 23, TOWN_Z + 10 + Math.sin(ang) * 18, `Barrel ${i + 1}`, 'barrel.glb');
}
for (let i = 0; i < 12; i++) {
  const ang = (i / 12) * Math.PI * 2 + 0.14;
  addStruct('crate', TOWN_X + Math.cos(ang) * 24.5, TOWN_Z + 10 + Math.sin(ang) * 19.5, `Crate ${i + 1}`, 'crate.glb');
}
for (let i = 0; i < 8; i++) {
  addStruct('cart', TOWN_X + (i - 3.5) * 15, TOWN_Z + (i % 2 === 0 ? -15 : 24), `Cargo Cart ${i + 1}`, 'cart.glb');
}
for (let i = 0; i < 14; i++) {
  const fx = TOWN_X + (i < 7 ? -106 : 106) + range(-10, 10);
  const fz = TOWN_Z + ((i % 7) - 3) * 14;
  addStruct('fence', fx, fz, `Pasture Fence ${i + 1}`, 'fence.glb');
}
for (let i = 0; i < 10; i++) {
  addStruct('hay', TOWN_X + range(-125, 125), TOWN_Z + (i < 5 ? 98 : -98) + range(-10, 10), `Hay Bale ${i + 1}`, 'hay.glb');
}
for (let i = 0; i < 8; i++) {
  addStruct('wood_log', TOWN_X - 165 + (i % 4) * 12, TOWN_Z - 135 + Math.floor(i / 4) * 10, `Timber Stack ${i + 1}`, 'wood_log.glb');
}
for (let i = 0; i < 12; i++) {
  const ang = rng() * Math.PI * 2;
  const dist = range(42, 220);
  addStruct('rock', TOWN_X + Math.cos(ang) * dist, TOWN_Z + Math.sin(ang) * dist, `Field Boulder ${i + 1}`, i % 2 === 0 ? 'rock.glb' : 'rock_moss.glb');
}

// Markets (economy nodes)
const markets = [
  { x: TOWN_X, z: TOWN_Z + 10, food_price: 2.0, goods_price: 3.0, food_stock: 180, goods_stock: 120 },
  { x: 48 * CELL_M + 6, z: 80 * CELL_M + 6, food_price: 2.4, goods_price: 2.7, food_stock: 90, goods_stock: 80 },
];

// 3) 200 Diverse Human Agents (all ages, disabilities, diseases, occupations, traits, laws)
const firstNames = [
  'Amina', 'Tariq', 'Lina', 'Rafi', 'Nadia', 'Kamil', 'Mina', 'Soren', 'Hana', 'Darius',
  'Farah', 'Juno', 'Omar', 'Mei', 'Yusuf', 'Clara', 'Bilal', 'Noor', 'Kieran', 'Sadia',
  'Arjun', 'Elena', 'Zayn', 'Tessa', 'Reza', 'Mira', 'Tomas', 'Asha', 'Elias', 'Leila',
];
const lastNames = [
  'Rahman', 'Hossain', 'Khan', 'Das', 'Chowdhury', 'Varga', 'Okafor', 'Sato', 'Keller', 'Alvarez',
  'Mendes', 'Novak', 'Patel', 'Singh', 'Haddad', 'Farooq', 'Bauer', 'Kim', 'Silva', 'Moreau',
];
const jobs = ['farmer', 'lumberjack', 'builder', 'herbalist', 'trader', 'fisher', 'cook', 'herder', 'none'];
const disabilityPool = ['mobility_impaired', 'visually_impaired', 'hearing_impaired', 'chronic_pain', 'missing_limb'];
const disorderPool = [
  'common_cold', 'influenza', 'pneumonia', 'anemia', 'depression',
  'anxiety_disorder', 'infected_wound', 'burn_injury', 'parasitic_worms', 'food_poisoning',
];
const lawSets = [
  ['no_hit', 'no_steal'],
  ['no_hit', 'curfew:20:5'],
  ['no_hit', 'no_magic'],
  ['no_hit'],
];

const agents = [];
for (let i = 0; i < 200; i++) {
  const isInfant = i < 10;
  const isChild = i >= 10 && i < 32;
  const isElder = i >= 166;
  const ageTicks = isInfant ? range(80, 240) : isChild ? range(260, 940) : isElder ? range(8600, 13000) : range(1050, 8200);
  const job = isInfant || isChild ? 'none' : i >= 188 ? 'none' : jobs[i % jobs.length];
  const knows = [];
  if (job === 'herbalist') knows.push('herbal');
  if (job === 'builder' || job === 'farmer' || job === 'lumberjack') knows.push('tool');
  if (job === 'cook' || job === 'trader') knows.push('charcoal');

  const disabilities = i % 10 === 0 ? [disabilityPool[i % disabilityPool.length]] : [];
  const disorders = i % 8 === 0 ? [{ id: disorderPool[i % disorderPool.length], severity: Number(range(0.35, 0.85).toFixed(2)) }] : [];
  const traits = {
    openness: Number(rng().toFixed(2)),
    conscientiousness: Number(rng().toFixed(2)),
    extraversion: Number(rng().toFixed(2)),
    agreeableness: Number(rng().toFixed(2)),
    neuroticism: Number(rng().toFixed(2)),
    gluttony: Number((rng() * 0.6).toFixed(2)),
    wrath: Number((rng() * 0.5).toFixed(2)),
    greed: Number((rng() * 0.5).toFixed(2)),
    sloth: Number((rng() * 0.5).toFixed(2)),
    pride: Number((rng() * 0.6).toFixed(2)),
  };

  // Put 120 villagers right inside the Town Plaza, market stalls & main streets!
  let ax, az;
  if (i < 120) {
    ax = TOWN_X + range(-58, 58);
    az = TOWN_Z + range(-52, 52);
  } else if (i < 155) {
    ax = TOWN_X + range(-155, -80);
    az = TOWN_Z + range(-72, 72);
  } else if (i < 180) {
    ax = TOWN_X + range(75, 145);
    az = TOWN_Z + range(-72, 72);
  } else {
    ax = (34 + rng() * 26) * CELL_M;
    az = (76 + rng() * 5.0) * CELL_M;
  }

  agents.push({
    name: `${firstNames[i % firstNames.length]} ${lastNames[(i * 7 + Math.floor(i / 30)) % lastNames.length]}`,
    x: Number(ax.toFixed(2)),
    z: Number(az.toFixed(2)),
    hunger: Number(range(5, 45).toFixed(1)),
    health: Number((disorders.length ? range(55, 84) : isElder ? range(62, 88) : range(80, 100)).toFixed(1)),
    food: Number(range(1, 6).toFixed(1)),
    goods: Number(range(0, 8).toFixed(1)),
    coins: Number(range(2, 40).toFixed(1)),
    age: Number(ageTicks.toFixed(0)),
    job,
    knows,
    disabilities,
    disorders,
    traits,
    rules: pick(lawSets),
  });
}

// 4) 750+ Living Organisms across ALL 28 species (dense forests, fields, herds & aquatic life!)
const organisms = [];
const pushOrg = (species, x, z, biomass, energy) => {
  organisms.push({
    species,
    x: Number(Math.max(CELL_M * 2, Math.min(WORLD_M - CELL_M * 2, x)).toFixed(2)),
    z: Number(Math.max(CELL_M * 2, Math.min(WORLD_M - CELL_M * 2, z)).toFixed(2)),
    biomass: Number(biomass.toFixed(2)),
    energy: Number(energy.toFixed(2)),
  });
};

// Keep river channel clear of terrestrial trees
const landPoint = (minD, maxD, attempt = 0) => {
  const ang = rng() * Math.PI * 2;
  const dist = range(minD, maxD);
  const x = TOWN_X + Math.cos(ang) * dist;
  const z = TOWN_Z + Math.sin(ang) * dist;
  const gx = x / CELL_M;
  const gz = z / CELL_M;
  if (attempt < 6 && (gz > 80 || Math.abs(gx - riverCenterX(gz)) < 4.5)) {
    return landPoint(minD, maxD, attempt + 1);
  }
  return [x, z];
};

// Lush forest rings framing town, farms & northern hills (260 trees & bushes!)
const treeSpecies = ['tree_oak', 'tree_pine', 'tree_oak', 'tree_pine', 'tree_palm', 'shrub'];
for (let i = 0; i < 60; i++) {
  const [x, z] = landPoint(32, 85);
  pushOrg(treeSpecies[i % 5], x, z, range(4.5, 11.0), range(1.0, 2.2));
}
for (let i = 0; i < 140; i++) {
  const [x, z] = landPoint(85, 290);
  pushOrg(treeSpecies[i % treeSpecies.length], x, z, range(3.5, 12.0), range(0.9, 2.4));
}
for (let i = 0; i < 65; i++) {
  const gx = range(10, 90);
  const gz = range(8, 30);
  if (Math.abs(gx - riverCenterX(gz)) < 5) continue;
  pushOrg(i % 2 === 0 ? 'tree_pine' : 'tree_oak', gx * CELL_M, gz * CELL_M, range(6.0, 12.5), 1.6);
}

// Crops, grass, wildflowers & fungi (150+)
for (const fz of farmZones) {
  for (let i = 0; i < 14; i++) {
    pushOrg('grass', range(fz.x0 + 0.5, fz.x1 + 0.5) * CELL_M, range(fz.z0 + 0.5, fz.z1 + 0.5) * CELL_M, 2.6, 0.9);
  }
}
for (let i = 0; i < 55; i++) {
  const [x, z] = landPoint(26, 170);
  pushOrg('plant', x, z, 1.3, 0.6);
}
for (let i = 0; i < 36; i++) {
  const [x, z] = landPoint(35, 180);
  pushOrg('fungi', x, z, 1.1, 0.4);
}
for (let i = 0; i < 24; i++) {
  const [x, z] = landPoint(30, 140);
  pushOrg('shrub', x, z, 2.2, 0.8);
}

// Abundant livestock & village animals right inside Town Square & pastures!
for (let i = 0; i < 28; i++) { const [x, z] = landPoint(20, 125); pushOrg('cow', x, z, 14.0, 2.2); }
for (let i = 0; i < 24; i++) { const [x, z] = landPoint(28, 135); pushOrg('sheep', x, z, 6.5, 1.4); }
for (let i = 0; i < 18; i++) { const [x, z] = landPoint(18, 82); pushOrg('horse', x, z, 13.5, 2.1); }
for (let i = 0; i < 26; i++) { const [x, z] = landPoint(12, 72); pushOrg('chicken', x, z, 1.5, 0.5); }
for (let i = 0; i < 18; i++) { const [x, z] = landPoint(10, 52); pushOrg('dog', x, z, 4.5, 1.0); }
for (let i = 0; i < 14; i++) { const [x, z] = landPoint(12, 58); pushOrg('cat', x, z, 2.4, 0.7); }
for (let i = 0; i < 14; i++) { const [x, z] = landPoint(18, 95); pushOrg('rat', x, z, 0.6, 0.25); }

// Wildlife, reptiles, birds, insects, microbes & aquatic life
for (let i = 0; i < 18; i++) { const [x, z] = landPoint(20, 160); pushOrg('bird', x, z, 1.2, 0.5); }
for (let i = 0; i < 16; i++) { const [x, z] = landPoint(110, 280); pushOrg('grazer', x, z, 3.2, 0.85); }
for (let i = 0; i < 8; i++) pushOrg('predator', range(120, 420), range(120, 320), 4.2, 1.1);
for (let i = 0; i < 12; i++) { const [x, z] = landPoint(32, 180); pushOrg('snake', x, z, 1.8, 0.6); }
for (let i = 0; i < 14; i++) { const [x, z] = landPoint(16, 100); pushOrg('butterfly', x, z, 0.3, 0.2); }
for (let i = 0; i < 12; i++) { const [x, z] = landPoint(25, 140); pushOrg('beetle', x, z, 0.5, 0.25); }
for (let i = 0; i < 12; i++) { const [x, z] = landPoint(20, 110); pushOrg('ant', x, z, 0.4, 0.2); }
for (let i = 0; i < 10; i++) { const [x, z] = landPoint(25, 120); pushOrg('insect', x, z, 0.35, 0.15); }
for (let i = 0; i < 10; i++) { const [x, z] = landPoint(25, 140); pushOrg('bacteria', x, z, 0.3, 0.15); }
for (let i = 0; i < 4; i++) { const [x, z] = landPoint(20, 80); pushOrg('virus', x, z, 0.2, 0.1); }

// River & harbor aquatic ecosystem
for (let i = 0; i < 20; i++) {
  const gz = 24 + Math.floor(rng() * 58);
  const rx = riverCenterX(gz) * CELL_M + CELL_M * 0.5;
  pushOrg('fish', rx + range(-14, 14), gz * CELL_M + 6, 1.4, 0.5);
}
for (let i = 0; i < 12; i++) {
  const gz = 26 + Math.floor(rng() * 54);
  const rx = riverCenterX(gz) * CELL_M + CELL_M * 0.5;
  pushOrg('frog', rx + range(-22, 22), gz * CELL_M + 6, 0.5, 0.25);
}
for (let i = 0; i < 16; i++) {
  const gz = 88 + Math.floor(rng() * 10);
  pushOrg('phytoplankton', range(200, 1000), gz * CELL_M, 0.25, 0.12);
}
for (let i = 0; i < 10; i++) {
  const gz = 88 + Math.floor(rng() * 10);
  pushOrg('zooplankton', range(200, 1000), gz * CELL_M, 0.2, 0.1);
}

const grain_piles = [
  { gx: 45, gz: 51, mass: 120.0, grain_radius: 0.08, fuel_density: 0.0 },
  { gx: 43, gz: 50, mass: 85.0, grain_radius: 0.08, fuel_density: 0.0 },
];

const scenario = {
  seed: 20261228,
  cell_size_m: CELL_M,
  day_length_irl_sec: DAY_LENGTH_IRL_SEC,
  ticks_per_day: TICKS_PER_DAY,
  initial_tick: INITIAL_TICK,
  material: 'grass',
  heights,
  water,
  stone,
  mud,
  sand,
  gravel,
  clay,
  dirt,
  farmland,
  paths,
  structures,
  markets,
  agents,
  organisms,
  grain_piles,
};

fs.writeFileSync(outPath, JSON.stringify(scenario));
const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(`Generated ${path.relative(rootDir, outPath)}: ${GRID}x${GRID} cells * ${CELL_M}m = ${WORLD_M}m x ${WORLD_M}m (${((WORLD_M * WORLD_M) / 1_000_000).toFixed(2)} km²)`);
console.log(`  clock: ${DAY_LENGTH_IRL_SEC}s IRL (30 min/day), ${TICKS_PER_DAY} ticks/day (${((DAY_LENGTH_IRL_SEC / TICKS_PER_DAY) * 1000).toFixed(1)} ms/tick), start tick=${INITIAL_TICK} (08:30)`);
console.log(`  structures+props=${structures.length}, agents=${agents.length}, organisms=${organisms.length}, waterCells=${water.length}, size=${kb} KB`);
console.log(`  terrain elements: stone=${stone.length} mud=${mud.length} sand=${sand.length} gravel=${gravel.length} clay=${clay.length} dirt=${dirt.length} farmland=${farmland.length} cobble=${paths.length}`);
