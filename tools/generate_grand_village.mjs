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

// Exact 1:1 SI Meter Scale:
// 125 x 125 terrain cells x 120.0 m/cell = 15,000 m x 15,000 m = 225.00 km² (15,625 terrain cells)
// 1 world unit = 1.000 real meter.
const GRID = 125;
const CELL_M = 120.0;
const WORLD_M = GRID * CELL_M; // 15,000 m

// World Time:
// 1 full 24-hour day = 30.0 real-world minutes (1,800.0 s, 48x real-time)
// 7,200 ticks/day => 250.0 ms real-world interval per tick (4.00 Hz simulation cadence)
// Starts Day 1 at 08:00 AM (initial_tick = 2400) for crisp morning sunlight across the town square.
const DAY_LENGTH_IRL_SEC = 1800.0;
const TICKS_PER_DAY = 7200;
const INITIAL_TICK = 2400; // 08:00 AM

// Winding river center X (in cell coords) as a function of Z
function riverCenterX(gz) {
  return 74 + Math.sin(gz * 0.068) * 12 + Math.cos(gz * 0.032) * 6;
}

// Compute terrain height in real meters at cell (gx, gz) with sharp bank separation
// so dry land stays >= 2.4 m and submerged river/bay beds stay <= -1.8 m (zero Z-fighting at 15 km).
function heightAt(gx, gz) {
  const rx = riverCenterX(gz);
  const distRiver = Math.abs(gx - rx);
  const northHills = Math.max(0, (40 - gz) / 40) * (22 + Math.sin(gx * 0.13) * 10 + Math.cos(gz * 0.17) * 6);
  const westRidge = Math.max(0, (28 - gx) / 28) * (14 + Math.cos(gz * 0.11) * 7);
  const rolling = Math.sin(gx * 0.072) * Math.cos(gz * 0.072) * 3.0 + Math.sin((gx + gz) * 0.15) * 1.2;
  let h = 6.2 + northHills + westRidge + rolling;

  // Flatten central town square around (55, 60) -> (6660 m, 7260 m)
  const dt = Math.hypot(gx - 55, gz - 60);
  if (dt < 14) {
    const f = dt / 14;
    h = h * f + 6.0 * (1 - f);
  }

  // Southern coastal bay: crisp shoreline drop across gz = 102..106
  const inBay = gz >= 106;
  if (gz >= 102 && gz < 106) {
    const t = (gz - 102) / 4;
    h = h * (1 - t) + 2.4 * t;
  } else if (inBay) {
    const depthFactor = Math.min(1, (gz - 105) / 6);
    h = -1.8 - depthFactor * 3.2;
  }

  // Winding river channel carved deep below water surface
  const inRiver = !inBay && distRiver <= 3.0 && gz < 106;
  if (!inBay && distRiver < 4.8 && gz < 106) {
    if (distRiver <= 2.6) {
      h = -2.4;
    } else if (distRiver <= 3.0) {
      const t = (distRiver - 2.6) / 0.4;
      h = -2.4 * (1 - t) + (-1.6) * t;
    } else {
      const t = (distRiver - 3.0) / 1.8;
      h = 2.4 + (Math.max(2.6, h) - 2.4) * t;
    }
  }

  // Enforce clean vertical bank separation (dry >= 2.4 m, water <= -1.6 m)
  if (!inBay && !inRiver) {
    h = Math.max(2.4, h);
  }

  return Number(h.toFixed(2));
}

const heights = [];
const water = [];
const stone = [];
const paths = [];

for (let gz = 0; gz < GRID; gz++) {
  const row = [];
  for (let gx = 0; gx < GRID; gx++) {
    const h = heightAt(gx, gz);
    row.push(h);
    if (h < -0.4) {
      water.push({ gx, gz, amount: Number((-0.15 - h).toFixed(2)) });
    } else if (h > 19.0) {
      stone.push([gx, gz]);
    }
  }
  heights.push(row);
}

// Main road network (north-south highway, east-west road to river/harbor)
for (let gz = 16; gz <= 96; gz++) paths.push([55, gz]);
for (let gx = 24; gx <= 86; gx++) paths.push([gx, 60]);
for (let gx = 38; gx <= 72; gx++) paths.push([gx, 78]);

// Town center in real SI meters
const TOWN_X = 55 * CELL_M + CELL_M * 0.5; // 6660 m
const TOWN_Z = 60 * CELL_M + CELL_M * 0.5; // 7260 m

const structures = [];
const addStruct = (kind, x, z, name, model_path) => {
  const s = { kind, x: Number(x.toFixed(2)), z: Number(z.toFixed(2)), name, single_mesh: true };
  if (model_path) s.model_path = model_path;
  structures.push(s);
};

// 1) Civic Core — Town Hall, Market Plaza, 8 Stalls, 4 Schools, 3 Clinics, 3 Inns, 2 Shrines, 6 Wells
addStruct('hall', TOWN_X, TOWN_Z - 28, 'Grand Town Hall', 'hall.glb');
addStruct('market', TOWN_X, TOWN_Z + 10, 'Central Market Plaza', 'market.glb');
addStruct('well', TOWN_X - 16, TOWN_Z - 8, 'Plaza Well', 'well.glb');
addStruct('well', TOWN_X + 16, TOWN_Z - 8, 'East Well', 'well.glb');
addStruct('shrine', TOWN_X + 44, TOWN_Z - 28, 'North Hill Shrine', 'shrine.glb');
addStruct('shrine', TOWN_X - 48, TOWN_Z + 38, 'Riverbank Shrine', 'shrine.glb');
addStruct('school', TOWN_X - 36, TOWN_Z - 30, 'Primary Academy', 'school.glb');
addStruct('school', TOWN_X + 54, TOWN_Z + 20, 'East Guild School', 'school.glb');
addStruct('school', TOWN_X - 125, TOWN_Z + 96, 'West Hamlet School', 'school.glb');
addStruct('school', TOWN_X + 150, TOWN_Z - 110, 'Highland School', 'school.glb');
addStruct('clinic', TOWN_X - 34, TOWN_Z + 12, 'Central Apothecary & Clinic', 'clinic.glb');
addStruct('clinic', TOWN_X + 95, TOWN_Z + 62, 'Harbor Ward Clinic', 'clinic.glb');
addStruct('clinic', TOWN_X - 96, TOWN_Z - 76, 'West Valley Clinic', 'clinic.glb');
addStruct('inn', TOWN_X + 34, TOWN_Z + 12, 'Crossroads Inn', 'inn.glb');
addStruct('inn', TOWN_X - 70, TOWN_Z + 48, 'Millbrook Bakery & Inn', 'inn.glb');
addStruct('inn', TOWN_X + 118, TOWN_Z + 120, 'Harbor Tavern', 'inn.glb');

// 8 Market Stalls framing the Central Plaza
for (let i = 0; i < 8; i++) {
  const ang = (i / 8) * Math.PI * 2;
  addStruct(
    'market_stall',
    TOWN_X + Math.cos(ang) * 19,
    TOWN_Z + 10 + Math.sin(ang) * 15,
    `Market Stall ${i + 1}`,
    i % 2 === 0 ? 'market_stall_1.glb' : 'market_stall_2.glb'
  );
}

// 48 Houses & Cottages arranged in walkable concentric streets around Town Square
const houseModels = ['house_1.glb', 'house_2.glb', 'house_3.glb', 'house_4.glb', 'cottage.glb'];
for (let i = 0; i < 48; i++) {
  const ring = 1 + Math.floor(i / 16);
  const idxInRing = i % 16;
  const radius = 56 + ring * 26 + range(-4, 5);
  const angle = (idxInRing / 16) * Math.PI * 2 + ring * 0.22 + range(-0.07, 0.07);
  const x = TOWN_X + Math.cos(angle) * radius;
  const z = TOWN_Z + Math.sin(angle) * radius;
  const kind = i % 5 === 4 ? 'cottage' : 'house';
  addStruct(kind, x, z, `${kind === 'cottage' ? 'Cottage' : 'House'} ${i + 1}`, houseModels[i % houseModels.length]);
}

// 24 Rural & Regional Huts (farming hamlets + outskirts across the 15 km valley)
for (let i = 0; i < 24; i++) {
  const cluster = i % 4;
  const cx =
    cluster === 0 ? TOWN_X - 210
    : cluster === 1 ? TOWN_X + 205
    : cluster === 2 ? TOWN_X - 20
    : TOWN_X + 380;
  const cz =
    cluster === 0 ? TOWN_Z + 120
    : cluster === 1 ? TOWN_Z - 140
    : cluster === 2 ? TOWN_Z - 230
    : TOWN_Z + 260;
  addStruct('hut', cx + range(-42, 42), cz + range(-38, 38), `Rural Hut ${i + 1}`, 'hut.glb');
}

// Barns, Smithies, Windmills, Lumbermills, Granaries, Mines, Watchtowers, Wells, Docks, Bridges, Farms
for (let i = 0; i < 6; i++) {
  addStruct('barn', TOWN_X + range(-185, 185), TOWN_Z + (i < 3 ? 132 : -132) + range(-26, 26), `Barn & Stable ${i + 1}`, 'barn.glb');
}
for (let i = 0; i < 4; i++) {
  addStruct('smithy', TOWN_X + (i % 2 === 0 ? -48 : 48) + range(-16, 16), TOWN_Z + (i < 2 ? -64 : 64), `Smithy & Workshop ${i + 1}`, 'smithy.glb');
}
for (let i = 0; i < 3; i++) {
  addStruct('mill', TOWN_X - 125 + i * 115, TOWN_Z + 108, `Windmill ${i + 1}`, 'mill.glb');
}
for (let i = 0; i < 3; i++) {
  addStruct('lumbermill', TOWN_X - 235 + i * 34, TOWN_Z - 175 + i * 26, `Lumbermill ${i + 1}`, 'lumbermill.glb');
}
for (let i = 0; i < 3; i++) {
  addStruct('granary', TOWN_X + 74 + i * 26, TOWN_Z - 72, `Granary ${i + 1}`, 'barn.glb');
}
addStruct('mine', TOWN_X - 280, TOWN_Z - 320, 'Northern Iron Mine', 'rock.glb');
addStruct('mine', TOWN_X + 240, TOWN_Z - 340, 'Highland Quarry', 'rock.glb');
for (let i = 0; i < 4; i++) {
  const dx = i % 2 === 0 ? -135 : 135;
  const dz = i < 2 ? -135 : 135;
  addStruct('watchtower', TOWN_X + dx, TOWN_Z + dz, `Watchtower ${i + 1}`, 'watchtower.glb');
}
for (let i = 0; i < 4; i++) {
  addStruct('well', TOWN_X + (i - 1.5) * 140, TOWN_Z + (i % 2 === 0 ? 115 : -115), `District Well ${i + 3}`, 'well.glb');
}
// Fishing Docks along the southern bay
const dockGz = 95;
for (let i = 0; i < 4; i++) {
  const gx = 46 + i * 10;
  addStruct('dock', gx * CELL_M + CELL_M * 0.5, dockGz * CELL_M + CELL_M * 0.5, `Harbor Dock ${i + 1}`, 'dock.glb');
}
// Bridges near river crossings
for (let i = 0; i < 2; i++) {
  const gz = i === 0 ? 60 : 78;
  const rx = riverCenterX(gz);
  addStruct('bridge', rx * CELL_M + CELL_M * 0.5, gz * CELL_M + CELL_M * 0.5, `River Bridge ${i + 1}`, 'dock.glb');
}
// 12 Farm Plots around the town belt
for (let i = 0; i < 12; i++) {
  const side = i < 6 ? -1 : 1;
  const row = i % 6;
  addStruct('farm_plot', TOWN_X + side * (162 + (row % 2) * 32), TOWN_Z + (row - 2.5) * 38, `Farmland Plot ${i + 1}`, 'farm_plot.glb');
}

// 2) Physical Street, Market & Farmyard Props (uses EVERY prop GLB in the 65-asset pack)
addStruct('bonfire', TOWN_X, TOWN_Z - 8, 'Town Square Bonfire', 'bonfire.glb');
addStruct('bonfire', TOWN_X - 74, TOWN_Z + 42, 'Inn Hearth', 'bonfire.glb');
addStruct('bonfire', TOWN_X + 124, TOWN_Z + 114, 'Harbor Fire', 'bonfire.glb');
for (let i = 0; i < 8; i++) {
  const ang = (i / 8) * Math.PI * 2 + 0.3;
  addStruct('bench', TOWN_X + Math.cos(ang) * 11, TOWN_Z - 8 + Math.sin(ang) * 10, `Plaza Bench ${i + 1}`, 'bench.glb');
}
for (let i = 0; i < 12; i++) {
  const ang = (i / 12) * Math.PI * 2;
  addStruct('barrel', TOWN_X + Math.cos(ang) * 24, TOWN_Z + 10 + Math.sin(ang) * 19, `Barrel ${i + 1}`, 'barrel.glb');
}
for (let i = 0; i < 12; i++) {
  const ang = (i / 12) * Math.PI * 2 + 0.14;
  addStruct('crate', TOWN_X + Math.cos(ang) * 25.5, TOWN_Z + 10 + Math.sin(ang) * 20.5, `Crate ${i + 1}`, 'crate.glb');
}
for (let i = 0; i < 10; i++) {
  addStruct('cart', TOWN_X + (i - 4.5) * 18, TOWN_Z + (i % 2 === 0 ? -16 : 28), `Cargo Cart ${i + 1}`, 'cart.glb');
}
for (let i = 0; i < 16; i++) {
  const fx = TOWN_X + (i < 8 ? -145 : 145) + range(-15, 15);
  const fz = TOWN_Z + ((i % 8) - 3.5) * 16;
  addStruct('fence', fx, fz, `Pasture Fence ${i + 1}`, 'fence.glb');
}
for (let i = 0; i < 12; i++) {
  addStruct('hay', TOWN_X + range(-160, 160), TOWN_Z + (i < 6 ? 126 : -126) + range(-12, 12), `Hay Bale ${i + 1}`, 'hay.glb');
}
for (let i = 0; i < 10; i++) {
  addStruct('wood_log', TOWN_X - 220 + (i % 5) * 14, TOWN_Z - 165 + Math.floor(i / 5) * 12, `Timber Stack ${i + 1}`, 'wood_log.glb');
}
for (let i = 0; i < 12; i++) {
  const ang = rng() * Math.PI * 2;
  const dist = range(45, 290);
  addStruct('rock', TOWN_X + Math.cos(ang) * dist, TOWN_Z + Math.sin(ang) * dist, `Field Boulder ${i + 1}`, 'rock.glb');
}

// Central Markets (simulation economy nodes)
const markets = [
  { x: TOWN_X, z: TOWN_Z + 10, food_price: 2.0, goods_price: 3.0, food_stock: 180, goods_stock: 120 },
  { x: 60 * CELL_M + 60, z: 94 * CELL_M + 60, food_price: 2.4, goods_price: 2.7, food_stock: 90, goods_stock: 80 },
];

// 3) 200 Diverse Human Agents (all ages, disabilities, diseases, occupations, traits, rules)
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

  // Concentrate most villagers right around Town Square & streets so life fills the viewport!
  const district = i % 6;
  let ax, az;
  if (district <= 2) {
    ax = TOWN_X + range(-46, 46);
    az = TOWN_Z + range(-42, 42);
  } else if (district === 3) {
    ax = TOWN_X + range(-185, -105);
    az = TOWN_Z + range(-80, 80);
  } else if (district === 4) {
    ax = TOWN_X + range(105, 185);
    az = TOWN_Z + range(-80, 80);
  } else {
    ax = (46 + rng() * 28) * CELL_M;
    az = (93 + rng() * 2.5) * CELL_M;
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

// 4) 520+ Living Organisms across ALL 28 species
const organisms = [];
const pushOrg = (species, x, z, biomass, energy) => {
  organisms.push({
    species,
    x: Number(Math.max(CELL_M, Math.min(WORLD_M - CELL_M, x)).toFixed(2)),
    z: Number(Math.max(CELL_M, Math.min(WORLD_M - CELL_M, z)).toFixed(2)),
    biomass: Number(biomass.toFixed(2)),
    energy: Number(energy.toFixed(2)),
  });
};

// Town & surrounding forest belts (visible immediately from Town Center camera!)
const treeSpecies = ['tree_oak', 'tree_pine', 'tree_palm', 'shrub', 'grass', 'plant'];
for (let i = 0; i < 40; i++) {
  const ang = (i / 40) * Math.PI * 2 + range(-0.08, 0.08);
  const dist = range(34, 72);
  pushOrg(treeSpecies[i % 4], TOWN_X + Math.cos(ang) * dist, TOWN_Z + Math.sin(ang) * dist, range(4.0, 10.5), range(1.0, 2.0));
}
for (let i = 0; i < 120; i++) {
  const ang = rng() * Math.PI * 2;
  const dist = range(72, 290);
  const sp = treeSpecies[i % treeSpecies.length];
  pushOrg(sp, TOWN_X + Math.cos(ang) * dist, TOWN_Z + Math.sin(ang) * dist, range(3.5, 11.0), range(0.8, 2.2));
}
// Distant regional forest patches spanning the 15 km map
for (let i = 0; i < 55; i++) {
  pushOrg(i % 2 === 0 ? 'tree_pine' : 'tree_oak', range(1200, WORLD_M - 1200), range(1200, 6500), range(6.0, 12.0), 1.5);
}
// Crops, wildflowers & mushrooms right near plaza/farms
for (let i = 0; i < 24; i++) pushOrg('grass', TOWN_X + (i < 12 ? -160 : 160) + range(-22, 22), TOWN_Z + range(-60, 60), 2.4, 0.8);
for (let i = 0; i < 24; i++) pushOrg('plant', TOWN_X + range(-55, 55), TOWN_Z + range(-50, 50), 1.2, 0.5);
for (let i = 0; i < 24; i++) pushOrg('fungi', TOWN_X + range(-140, 140), TOWN_Z + range(-140, 140), 1.1, 0.4);

// Livestock & domestic animals (visible around square, barns, and pastures!)
for (let i = 0; i < 22; i++) pushOrg('cow', TOWN_X + range(-150, 150), TOWN_Z + range(-90, 130), 14.0, 2.2);
for (let i = 0; i < 18; i++) pushOrg('sheep', TOWN_X + range(-180, 180), TOWN_Z + range(40, 160), 6.5, 1.4);
for (let i = 0; i < 14; i++) pushOrg('horse', TOWN_X + range(-75, 75), TOWN_Z + range(-75, 75), 13.5, 2.1);
for (let i = 0; i < 20; i++) pushOrg('chicken', TOWN_X + range(-65, 65), TOWN_Z + range(-65, 65), 1.5, 0.5);
for (let i = 0; i < 14; i++) pushOrg('dog', TOWN_X + range(-45, 45), TOWN_Z + range(-45, 45), 4.5, 1.0);
for (let i = 0; i < 12; i++) pushOrg('cat', TOWN_X + range(-50, 50), TOWN_Z + range(-50, 50), 2.4, 0.7);
for (let i = 0; i < 14; i++) pushOrg('rat', TOWN_X + range(-90, 90), TOWN_Z + range(-90, 90), 0.6, 0.25);

// Wildlife, insects, decomposers & pathogens
for (let i = 0; i < 14; i++) pushOrg('bird', TOWN_X + range(-120, 120), TOWN_Z + range(-120, 120), 1.2, 0.5);
for (let i = 0; i < 12; i++) pushOrg('grazer', TOWN_X + range(-220, 220), TOWN_Z + range(-240, -140), 3.0, 0.8);
for (let i = 0; i < 6; i++) pushOrg('predator', range(2500, 6500), range(2000, 4800), 4.2, 1.1);
for (let i = 0; i < 10; i++) pushOrg('snake', TOWN_X + range(-180, 180), TOWN_Z + range(-160, 160), 1.8, 0.6);
for (let i = 0; i < 12; i++) pushOrg('butterfly', TOWN_X + range(-90, 90), TOWN_Z + range(-90, 90), 0.3, 0.2);
for (let i = 0; i < 10; i++) pushOrg('beetle', TOWN_X + range(-120, 120), TOWN_Z + range(-120, 120), 0.5, 0.25);
for (let i = 0; i < 10; i++) pushOrg('ant', TOWN_X + range(-90, 90), TOWN_Z + range(-90, 90), 0.4, 0.2);
for (let i = 0; i < 8; i++) pushOrg('insect', TOWN_X + range(-130, 130), TOWN_Z + range(-130, 130), 0.35, 0.15);
for (let i = 0; i < 10; i++) pushOrg('bacteria', TOWN_X + range(-120, 120), TOWN_Z + range(-120, 120), 0.3, 0.15);
for (let i = 0; i < 4; i++) pushOrg('virus', TOWN_X + range(-60, 60), TOWN_Z + range(-60, 60), 0.2, 0.1);

// Aquatic life in river & coastal bay
for (let i = 0; i < 18; i++) {
  const gz = 30 + Math.floor(rng() * 68);
  const rx = riverCenterX(gz) * CELL_M + CELL_M * 0.5;
  pushOrg('fish', rx + range(-60, 60), gz * CELL_M + 60, 1.4, 0.5);
}
for (let i = 0; i < 10; i++) {
  const gz = 32 + Math.floor(rng() * 64);
  const rx = riverCenterX(gz) * CELL_M + CELL_M * 0.5;
  pushOrg('frog', rx + range(-120, 120), gz * CELL_M + 60, 0.5, 0.25);
}
for (let i = 0; i < 18; i++) {
  const gz = 100 + Math.floor(rng() * 18);
  pushOrg('phytoplankton', range(3000, 12000), gz * CELL_M, 0.25, 0.12);
}
for (let i = 0; i < 10; i++) {
  const gz = 100 + Math.floor(rng() * 18);
  pushOrg('zooplankton', range(3000, 12000), gz * CELL_M, 0.2, 0.1);
}

const grain_piles = [
  { gx: 56, gz: 61, mass: 120.0, grain_radius: 0.08, fuel_density: 0.0 },
  { gx: 54, gz: 60, mass: 85.0, grain_radius: 0.08, fuel_density: 0.0 },
];

const scenario = {
  seed: 20261228,
  cell_size_m: CELL_M,
  day_length_irl_sec: DAY_LENGTH_IRL_SEC,
  ticks_per_day: TICKS_PER_DAY,
  initial_tick: INITIAL_TICK,
  material: 'dirt',
  heights,
  stone,
  water,
  paths,
  structures,
  markets,
  grain_piles,
  agents,
  organisms,
};

fs.writeFileSync(outPath, JSON.stringify(scenario));
const bytes = fs.statSync(outPath).size;
console.log(
  `Generated ${path.relative(rootDir, outPath)}: ${GRID}x${GRID} cells * ${CELL_M}m = ${WORLD_M}m x ${WORLD_M}m (${(WORLD_M * WORLD_M / 1e6).toFixed(2)} km²)`
);
console.log(
  `  clock: ${DAY_LENGTH_IRL_SEC}s IRL (${DAY_LENGTH_IRL_SEC / 60} min/day), ${TICKS_PER_DAY} ticks/day (${(DAY_LENGTH_IRL_SEC / TICKS_PER_DAY * 1000).toFixed(1)} ms/tick), start tick=${INITIAL_TICK} (08:00)`
);
console.log(
  `  structures+props=${structures.length}, agents=${agents.length}, organisms=${organisms.length}, waterCells=${water.length}, size=${(bytes / 1024).toFixed(1)} KB`
);
