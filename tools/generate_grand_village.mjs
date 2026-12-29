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
const pollution = [];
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
    row.push(heightAt(gx, gz));
  }
  heights.push(row);
}

// Deterministic hydraulic erosion pass (4,500 droplets) carving natural gullies
// on elevated north/west/east hills while protecting the town square, river & bay.
{
  const isProtected = (gx, gz) => {
    const dt = Math.hypot(gx - 44, gz - 50);
    const rx = riverCenterX(gz);
    return dt < 14 || gz >= 82 || Math.abs(gx - rx) <= 2.4;
  };
  let erodedCells = 0;
  const touched = new Set();
  for (let d = 0; d < 4500; d++) {
    let gx = Math.floor(rng() * GRID);
    let gz = Math.floor(rng() * GRID);
    if (!(gz < 34 || gx < 24 || gx > 78)) {
      gz = Math.floor(rng() * 32);
    }
    if (isProtected(gx, gz) || heights[gz][gx] <= 3.5) continue;
    let sediment = 0;
    let waterV = 1.0;
    for (let s = 0; s < 24; s++) {
      const curH = heights[gz][gx];
      let bestGx = gx;
      let bestGz = gz;
      let bestH = curH;
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]) {
        const nx = gx + dx;
        const nz = gz + dz;
        if (nx < 0 || nx >= GRID || nz < 0 || nz >= GRID) continue;
        if (heights[nz][nx] < bestH) {
          bestH = heights[nz][nx];
          bestGx = nx;
          bestGz = nz;
        }
      }
      if (bestGx === gx && bestGz === gz) {
        if (sediment > 0.002 && !isProtected(gx, gz) && heights[gz][gx] >= 2.2) {
          heights[gz][gx] += sediment;
          touched.add(`${gx},${gz}`);
        }
        break;
      }
      const dh = Math.min(4.0, curH - bestH);
      const cap = Math.max(0.015, dh * waterV * 0.42);
      if (!isProtected(gx, gz) && heights[gz][gx] > 2.2) {
        if (sediment < cap) {
          const take = Math.min((cap - sediment) * 0.24, dh * 0.35, heights[gz][gx] - 2.2);
          if (take > 0.001) {
            heights[gz][gx] -= take;
            sediment += take;
            touched.add(`${gx},${gz}`);
          }
        } else {
          const dep = (sediment - cap) * 0.35;
          if (dep > 0.001) {
            heights[gz][gx] += dep;
            sediment -= dep;
            touched.add(`${gx},${gz}`);
          }
        }
      }
      waterV *= 0.94;
      gx = bestGx;
      gz = bestGz;
    }
  }
  erodedCells = touched.size;
  for (let gz = 0; gz < GRID; gz++) {
    for (let gx = 0; gx < GRID; gx++) {
      heights[gz][gx] = Number(heights[gz][gx].toFixed(2));
    }
  }
  console.log(`  hydraulic erosion: 4500 droplets carved ${erodedCells} hillside cells`);
}

for (let gz = 0; gz < GRID; gz++) {
  for (let gx = 0; gx < GRID; gx++) {
    const h = heights[gz][gx];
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
}

// Potter's clay pit near east meadow by river
for (let gz = 54; gz <= 58; gz++) {
  for (let gx = 56; gx <= 59; gx++) {
    clay.push([gx, gz]);
  }
}

// Downwind southeast Village Trash Dump & Compost Yard — dry land east of the river bend (rx ≈ 60.8)
for (let gz = 67; gz <= 70; gz++) {
  for (let gx = 70; gx <= 73; gx++) {
    if ((gx + gz) % 2 === 0) mud.push([gx, gz]);
    else dirt.push([gx, gz]);
    pollution.push({ gx, gz, amount: Number(range(0.45, 0.85).toFixed(2)) });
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
const addStruct = (kind, x, z, name, model_path, fixed = true, rot_y = 0) => {
  const s = { kind, x: Number(x.toFixed(2)), z: Number(z.toFixed(2)), name, single_mesh: true };
  if (model_path) s.model_path = model_path;
  if (!fixed) s.fixed = false;
  if (rot_y !== 0) s.rot_y = Number(rot_y.toFixed(1));
  structures.push(s);
};

// 1) Albion-Ordered Central Market Square — symmetric civic landmarks facing the plaza!
addStruct('hall', TOWN_X, TOWN_Z - 32, 'Grand Town Hall', 'hall.glb', true, 0);
addStruct('courthouse', TOWN_X + 28, TOWN_Z - 26, 'Village Courthouse & Council', 'hall.glb', true, -30);
addStruct('treasury', TOWN_X - 28, TOWN_Z - 26, 'Village Mint & Treasury', 'smithy.glb', true, 30);
addStruct('jail', TOWN_X + 48, TOWN_Z - 34, 'Watchhouse & Jail', 'watchtower.glb', true, -90);
addStruct('inn', TOWN_X + 34, TOWN_Z + 4, 'Crossroads Inn', 'inn.glb', true, -90);
addStruct('clinic', TOWN_X - 34, TOWN_Z + 4, 'Central Apothecary & Clinic', 'clinic.glb', true, 90);
addStruct('guild_hall', TOWN_X, TOWN_Z + 42, 'Guild & Team Arena', 'hall.glb', true, 180);
addStruct('well', TOWN_X - 16, TOWN_Z - 18, 'Plaza Well W', 'well.glb', true, 0);
addStruct('well', TOWN_X + 16, TOWN_Z - 18, 'Plaza Well E', 'well.glb', true, 0);
addStruct('shrine', TOWN_X + 64, TOWN_Z - 54, 'North Hill Shrine', 'shrine.glb', true, 180);
addStruct('shrine', TOWN_X - 64, TOWN_Z + 52, 'Riverbank Shrine', 'shrine.glb', true, 0);
addStruct('school', TOWN_X - 54, TOWN_Z - 46, 'Primary Academy', 'school.glb', true, 0);
addStruct('school', TOWN_X + 62, TOWN_Z + 28, 'East Guild School', 'school.glb', true, -90);
addStruct('school', TOWN_X - 102, TOWN_Z + 72, 'West Hamlet School', 'school.glb', true, 90);
addStruct('school', TOWN_X + 102, TOWN_Z - 82, 'Highland School', 'school.glb', true, 0);
addStruct('clinic', TOWN_X + 92, TOWN_Z + 58, 'Harbor Ward Clinic', 'clinic.glb', true, -90);
addStruct('clinic', TOWN_X - 94, TOWN_Z - 64, 'West Valley Clinic', 'clinic.glb', true, 90);
addStruct('inn', TOWN_X - 72, TOWN_Z + 44, 'Millbrook Bakery & Inn', 'inn.glb', true, 0);
addStruct('inn', TOWN_X + 98, TOWN_Z + 96, 'Harbor Tavern', 'inn.glb', true, 180);

// 8 Market Stalls in two ruler-straight inward-facing avenues framing the central market pavilion
for (let i = 0; i < 8; i++) {
  const side = i < 4 ? -1 : 1;
  const row = i % 4;
  addStruct(
    'market_stall',
    TOWN_X + side * 20,
    TOWN_Z - 12 + row * 9,
    `Market Stall ${i + 1}`,
    i % 2 === 0 ? 'market_stall_1.glb' : 'market_stall_2.glb',
    true,
    side < 0 ? 90 : -90
  );
}

// 52 Houses & Cottages laid out in 4 ORDERED Albion-style Residential Quarters facing straight avenues!
const houseModels = ['house_1.glb', 'house_2.glb', 'house_3.glb', 'house_4.glb', 'cottage.glb'];
{
  let hIdx = 0;
  const addLot = (x, z, rotY) => {
    if (hIdx >= 52) return;
    const kind = hIdx % 5 === 4 ? 'cottage' : 'house';
    addStruct(kind, x, z, `${kind === 'cottage' ? 'Cottage' : 'House'} ${hIdx + 1}`, houseModels[hIdx % houseModels.length], true, rotY);
    hIdx++;
  };
  // West & East rows along the main E-W avenue (z = TOWN_Z ± 22)
  for (const x of [-56, -72, -88, -104, 56, 72, 88, 104]) {
    addLot(TOWN_X + x, TOWN_Z - 22, 0);   // north side faces south (+Z) into road
    addLot(TOWN_X + x, TOWN_Z + 22, 180); // south side faces north (-Z) into road
  }
  // North & South avenues (x = TOWN_X ± 22)
  for (const z of [-60, -76, -92, -108, 60, 76, 92, 108]) {
    addLot(TOWN_X - 22, TOWN_Z + z, 90);  // west side faces east (+X)
    addLot(TOWN_X + 22, TOWN_Z + z, -90); // east side faces west (-X)
  }
  // Outer orderly cross-lanes (z = TOWN_Z ± 56)
  for (const x of [-44, -62, -80, 44, 62, 80]) {
    addLot(TOWN_X + x, TOWN_Z - 58, 0);
    addLot(TOWN_X + x, TOWN_Z + 58, 180);
  }
  // Corner cottage lots
  for (const [cx, cz, ry] of [
    [-46, -86, 0], [46, -86, 0], [-46, 86, 180], [46, 86, 180],
    [-122, -22, 0], [122, -22, 0], [-122, 22, 180], [122, 22, 180],
  ]) {
    addLot(TOWN_X + cx, TOWN_Z + cz, ry);
  }
}

// 20 Rural & Regional Huts aligned along outer country lanes
for (let i = 0; i < 20; i++) {
  const cluster = i % 4;
  const sub = Math.floor(i / 4);
  const cx = cluster === 0 ? TOWN_X - 150 : cluster === 1 ? TOWN_X + 148 : cluster === 2 ? TOWN_X - 108 : TOWN_X + 92;
  const cz = cluster === 0 ? TOWN_Z + 96 : cluster === 1 ? TOWN_Z - 112 : cluster === 2 ? TOWN_Z - 160 : TOWN_Z + 180;
  const ox = (sub - 2) * 18;
  const oz = (sub % 2 === 0 ? -12 : 12);
  addStruct('hut', cx + ox, cz + oz, `Rural Hut ${i + 1}`, 'hut.glb', true, oz < 0 ? 0 : 180);
}

// Ordered Craft Lane, Barns, Windmills, Lumbermills, Granaries, Mines, Watchtowers & Wells
for (let i = 0; i < 6; i++) {
  const bx = TOWN_X - 110 + (i % 3) * 110;
  const bz = TOWN_Z + (i < 3 ? 116 : -116);
  addStruct('barn', bx, bz, `Barn & Stable ${i + 1}`, 'barn.glb', true, i < 3 ? 180 : 0);
}
// East Craft Lane Smithies facing west into street
for (let i = 0; i < 4; i++) {
  addStruct('smithy', TOWN_X + 52 + (i % 2) * 20, TOWN_Z + (i < 2 ? -42 : 42), `Smithy & Workshop ${i + 1}`, 'smithy.glb', true, i < 2 ? 0 : 180);
}
// 3 Windmills aligned neatly along the western breeze ridge
for (let i = 0; i < 3; i++) {
  addStruct('mill', TOWN_X - 148, TOWN_Z - 54 + i * 54, `Windmill ${i + 1}`, 'mill.glb', true, 90);
}
for (let i = 0; i < 3; i++) {
  addStruct('lumbermill', TOWN_X - 178 + i * 24, TOWN_Z - 148, `Lumbermill ${i + 1}`, 'lumbermill.glb', true, 0);
}
for (let i = 0; i < 3; i++) {
  addStruct('granary', TOWN_X + 70 + i * 20, TOWN_Z - 76, `Granary ${i + 1}`, 'barn.glb', true, 0);
}
addStruct('mine', TOWN_X - 190, TOWN_Z - 260, 'Northern Iron Mine', 'rock_moss.glb', true, 0);
addStruct('mine', TOWN_X + 145, TOWN_Z - 270, 'Highland Quarry', 'rock.glb', true, 0);
for (let i = 0; i < 4; i++) {
  const dx = i % 2 === 0 ? -118 : 118;
  const dz = i < 2 ? -118 : 118;
  addStruct('watchtower', TOWN_X + dx, TOWN_Z + dz, `Watchtower ${i + 1}`, 'watchtower.glb', true, dx < 0 ? 90 : -90);
}
for (let i = 0; i < 4; i++) {
  addStruct('well', TOWN_X + (i % 2 === 0 ? -74 : 74), TOWN_Z + (i < 2 ? -40 : 40), `District Well ${i + 3}`, 'well.glb', true, 0);
}
// Fishing Docks perpendicular along the southern harbor quay
for (let i = 0; i < 4; i++) {
  const gx = 34 + i * 8;
  addStruct('dock', gx * CELL_M + CELL_M * 0.5, 81 * CELL_M + CELL_M * 0.5, `Harbor Dock ${i + 1}`, 'dock.glb', true, 0);
}
// 6 Buoyant Harbor & River Boats moored cleanly beside piers
for (let i = 0; i < 4; i++) {
  const gx = 34 + i * 8;
  const gz = 86.4 + (i % 2) * 1.1;
  addStruct('boat', gx * CELL_M + CELL_M * 0.5 + 3.0, gz * CELL_M + CELL_M * 0.5, `Harbor Boat ${i + 1}`, '', true, 0);
}
for (const [idx, gz] of [[1, 46], [2, 66]]) {
  addStruct('boat', riverCenterX(gz) * CELL_M + 6.0, gz * CELL_M + CELL_M * 0.5, `River Barge ${idx}`, '', true, 0);
}
// North Gatehouse & straight aligned palisade walls (rot_y: 0 E-W, rot_y: 90 N-S!)
addStruct('watchtower', TOWN_X - 9, TOWN_Z - 122, 'North Gate Tower W', 'watchtower.glb', true, 0);
addStruct('watchtower', TOWN_X + 9, TOWN_Z - 122, 'North Gate Tower E', 'watchtower.glb', true, 0);
addStruct('lantern', TOWN_X - 6.5, TOWN_Z - 115, 'North Gate Lantern W', 'lantern.glb');
addStruct('lantern', TOWN_X + 6.5, TOWN_Z - 115, 'North Gate Lantern E', 'lantern.glb');
for (let i = 0; i < 6; i++) {
  addStruct('fence', TOWN_X - 18 - i * 6.5, TOWN_Z - 122, `North Palisade W${i + 1}`, 'fence.glb', true, 0);
  addStruct('fence', TOWN_X + 18 + i * 6.5, TOWN_Z - 122, `North Palisade E${i + 1}`, 'fence.glb', true, 0);
}
for (let i = 0; i < 6; i++) {
  addStruct('fence', TOWN_X - 124, TOWN_Z - 18 - i * 6.5, `West Palisade N${i + 1}`, 'fence.glb', true, 90);
  addStruct('fence', TOWN_X - 124, TOWN_Z + 18 + i * 6.5, `West Palisade S${i + 1}`, 'fence.glb', true, 90);
}
addStruct('lantern', TOWN_X - 116, TOWN_Z - 6.5, 'West Approach Lantern N', 'lantern.glb');
addStruct('lantern', TOWN_X - 116, TOWN_Z + 6.5, 'West Approach Lantern S', 'lantern.glb');
addStruct('lantern', TOWN_X - 8, TOWN_Z + 148, 'South Approach Lantern W', 'lantern.glb');
addStruct('lantern', TOWN_X + 8, TOWN_Z + 148, 'South Approach Lantern E', 'lantern.glb');
for (let i = 0; i < 4; i++) {
  addStruct('fence', TOWN_X - 16 - i * 6.5, TOWN_Z + 148, `South Approach Palisade W${i + 1}`, 'fence.glb', true, 0);
  addStruct('fence', TOWN_X + 16 + i * 6.5, TOWN_Z + 148, `South Approach Palisade E${i + 1}`, 'fence.glb', true, 0);
}
// Potter's Kiln & Clay Workshop beside the clay pit (gx = 57, gz = 56)
{
  const px = 57 * CELL_M + CELL_M * 0.5;
  const pz = 56 * CELL_M + CELL_M * 0.5;
  addStruct('stove', px, pz, "Potter's Kiln", 'stove.glb', true, 0);
  addStruct('table', px + 4.0, pz + 1.5, 'Clay Shaping Table', 'table.glb', true, 90);
  addStruct('pot', px - 2.4, pz + 2.2, 'Kiln Pot 1', 'pot.glb');
  addStruct('pot', px - 1.2, pz + 2.8, 'Kiln Pot 2', 'pot.glb');
  addStruct('pot', px + 2.4, pz - 1.8, 'Kiln Pot 3', 'pot.glb');
  addStruct('pot', px + 3.4, pz - 1.2, 'Kiln Pot 4', 'pot.glb');
}
// Bridges aligned perpendicular across the winding river
for (let i = 0; i < 2; i++) {
  const gz = i === 0 ? 50 : 62;
  const rx = riverCenterX(gz);
  addStruct('bridge', rx * CELL_M + CELL_M * 0.5, gz * CELL_M + CELL_M * 0.5, `River Bridge ${i + 1}`, 'dock.glb', true, 90);
}
// 12 Farm Plots aligned neatly inside farmland zones
for (let i = 0; i < 12; i++) {
  const side = i < 6 ? -1 : 1;
  const row = i % 6;
  addStruct('farm_plot', TOWN_X + side * (162 + (row % 2) * 28), TOWN_Z - 76 + row * 30, `Farmland Plot ${i + 1}`, 'farm_plot.glb', true, 0);
}

// 2) Street, Market & Farmyard Props (symmetric & aligned!)
addStruct('bonfire', TOWN_X, TOWN_Z - 12, 'Town Square Bonfire', 'bonfire.glb');
addStruct('bonfire', TOWN_X - 72, TOWN_Z + 38, 'Inn Hearth', 'bonfire.glb');
addStruct('bonfire', TOWN_X + 102, TOWN_Z + 90, 'Harbor Fire', 'bonfire.glb');

// Ordered Livestock Ranch & Breeding Pens (west-south pasture around TOWN_X - 135, TOWN_Z + 115)
const RANCH_X = TOWN_X - 135;
const RANCH_Z = TOWN_Z + 115;
addStruct('barn', RANCH_X, RANCH_Z - 22, 'Central Livestock Barn', 'barn.glb', true, 0);
addStruct('barn', RANCH_X - 38, RANCH_Z - 12, 'Sheepfold Shed', 'barn.glb', true, 0);
addStruct('barn', RANCH_X + 36, RANCH_Z - 10, 'Horse Stable', 'barn.glb', true, 0);
addStruct('hut', RANCH_X + 26, RANCH_Z + 22, 'Chicken Coop', 'hut.glb', true, 180);
addStruct('well', RANCH_X, RANCH_Z + 4, 'Pasture Water Trough', 'well.glb');
addStruct('well', RANCH_X - 30, RANCH_Z + 14, 'Sheepfold Trough', 'well.glb');
addStruct('hay', RANCH_X - 14, RANCH_Z - 6, 'Cattle Hay Stack', 'hay.glb');
addStruct('hay', RANCH_X - 34, RANCH_Z + 4, 'Sheep Hay Stack', 'hay.glb');
addStruct('hay', RANCH_X + 28, RANCH_Z + 4, 'Horse Hay Stack', 'hay.glb');
// Continuous straight aligned perimeter & inner paddock fences (rot_y: 0 E-W, rot_y: 90 N-S!)
for (let i = 0; i < 16; i++) {
  addStruct('fence', RANCH_X - 51 + i * 6.8, RANCH_Z - 32, `Ranch North Fence ${i + 1}`, 'fence.glb', true, 0);
  addStruct('fence', RANCH_X - 51 + i * 6.8, RANCH_Z + 36, `Ranch South Fence ${i + 1}`, 'fence.glb', true, 0);
}
for (let i = 0; i < 10; i++) {
  addStruct('fence', RANCH_X - 54, RANCH_Z - 28 + i * 6.8, `Ranch West Fence ${i + 1}`, 'fence.glb', true, 90);
  addStruct('fence', RANCH_X + 54, RANCH_Z - 28 + i * 6.8, `Ranch East Fence ${i + 1}`, 'fence.glb', true, 90);
}
for (let i = 0; i < 8; i++) {
  addStruct('fence', RANCH_X - 18, RANCH_Z - 18 + i * 6.8, `Cattle Pen Divider ${i + 1}`, 'fence.glb', true, 90);
  addStruct('fence', RANCH_X + 16, RANCH_Z - 18 + i * 6.8, `Horse Pen Divider ${i + 1}`, 'fence.glb', true, 90);
}

// Village Trash Dump & Compost Yard — dry land east of the river bend (gx = 70..73, gz = 67..70)
const DUMP_X = 71.5 * CELL_M;
const DUMP_Z = 68.5 * CELL_M;
addStruct('waste_dump', DUMP_X, DUMP_Z, 'Village Trash Dump', 'crate.glb');
addStruct('compost_pit', DUMP_X + 14, DUMP_Z + 8, 'Compost Pit', 'barrel.glb');
for (let i = 0; i < 6; i++) {
  addStruct('crate', DUMP_X - 10 + i * 4, DUMP_Z - 8, `Refuse Crate ${i + 1}`, 'crate.glb');
  addStruct('barrel', DUMP_X - 10 + i * 4, DUMP_Z + 8, `Refuse Barrel ${i + 1}`, 'barrel.glb');
}

// Home Appliances & Workshop Fixtures adjacent to houses, inns, clinics & smithies (real Poly Haven 1K PBR models)
const houseCoords = structures.filter((s) => s.kind === 'house' || s.kind === 'cottage').slice(0, 12);
houseCoords.forEach((hc, idx) => {
  addStruct('stove', hc.x + 5.2, hc.z + 2.5, `Home Hearth ${idx + 1}`, 'stove.glb');
  addStruct('wardrobe', hc.x - 4.8, hc.z + 2.8, `Home Wardrobe ${idx + 1}`, 'wardrobe.glb');
  addStruct('table', hc.x + 3.0, hc.z - 5.2, `Dining Table ${idx + 1}`, 'table.glb');
  addStruct('chair', hc.x + 4.3, hc.z - 5.2, `Dining Chair ${idx + 1}`, 'chair.glb');
  addStruct('bed', hc.x - 4.0, hc.z - 4.5, `Timber Bed ${idx + 1}`, 'bed.glb');
  if (idx % 2 === 0) addStruct('pot', hc.x + 2.2, hc.z + 3.8, `Ceramic Pot ${idx + 1}`, 'pot.glb');
});
structures.filter((s) => s.kind === 'smithy').forEach((sm, idx) => {
  addStruct('anvil', sm.x + 5.0, sm.z + 3.0, `Blacksmith Anvil ${idx + 1}`, 'rock.glb');
  addStruct('stove', sm.x - 4.5, sm.z + 3.5, `Forge Stove ${idx + 1}`, 'stove.glb');
});
structures.filter((s) => s.kind === 'inn').forEach((inn, idx) => {
  addStruct('stove', inn.x + 5.0, inn.z + 4.0, `Inn Kitchen Stove ${idx + 1}`, 'stove.glb');
  addStruct('table', inn.x - 5.0, inn.z + 5.0, `Inn Feast Table ${idx + 1}`, 'table.glb');
  addStruct('chair', inn.x - 3.6, inn.z + 5.0, `Inn Chair ${idx + 1}A`, 'chair.glb', true, -90);
  addStruct('chair', inn.x - 6.4, inn.z + 5.0, `Inn Chair ${idx + 1}B`, 'chair.glb', true, 90);
  addStruct('lantern', inn.x + 2.8, inn.z + 6.0, `Inn Lantern ${idx + 1}`, 'lantern.glb');
});
structures.filter((s) => s.kind === 'clinic').forEach((cl, idx) => {
  addStruct('bed', cl.x + 4.5, cl.z + 3.0, `Clinic Recovery Bed ${idx + 1}`, 'bed.glb');
  addStruct('table', cl.x - 4.5, cl.z + 3.0, `Apothecary Table ${idx + 1}`, 'table.glb');
  addStruct('pot', cl.x - 3.2, cl.z + 3.4, `Herb Vessel ${idx + 1}`, 'pot.glb');
});

// Paired street & plaza lanterns flanking main avenues every 24m
for (let zOff = -96; zOff <= 120; zOff += 24) {
  if (Math.abs(zOff) < 18) continue;
  addStruct('lantern', TOWN_X - 8.5, TOWN_Z + zOff, `Avenue Lantern W ${zOff}`, 'lantern.glb');
  addStruct('lantern', TOWN_X + 8.5, TOWN_Z + zOff, `Avenue Lantern E ${zOff}`, 'lantern.glb');
}
for (let xOff = -96; xOff <= 96; xOff += 24) {
  if (Math.abs(xOff) < 24) continue;
  addStruct('lantern', TOWN_X + xOff, TOWN_Z - 8.5, `Crossroad Lantern N ${xOff}`, 'lantern.glb');
  addStruct('lantern', TOWN_X + xOff, TOWN_Z + 8.5, `Crossroad Lantern S ${xOff}`, 'lantern.glb');
}
structures.filter((s) => s.kind === 'bridge' || s.kind === 'dock').forEach((bd, idx) => {
  addStruct('lantern', bd.x + 5.0, bd.z + 2.5, `Waterfront Lantern ${idx + 1}`, 'lantern.glb');
});

// Courthouse & Guild Hall Courtyard Furnishings
const chStruct = structures.find((s) => s.kind === 'courthouse');
if (chStruct) {
  addStruct('table', chStruct.x - 4.2, chStruct.z + 7.5, 'Courthouse Council Table', 'table.glb', true, -30);
  addStruct('chair', chStruct.x - 5.6, chStruct.z + 7.2, 'Council Chair W', 'chair.glb', true, 60);
  addStruct('chair', chStruct.x - 2.8, chStruct.z + 7.8, 'Council Chair E', 'chair.glb', true, -120);
  addStruct('lantern', chStruct.x - 6.0, chStruct.z + 6.5, 'Courthouse Lantern W', 'lantern.glb');
  addStruct('lantern', chStruct.x + 3.0, chStruct.z + 8.5, 'Courthouse Lantern E', 'lantern.glb');
}
const ghStruct = structures.find((s) => s.kind === 'guild_hall');
if (ghStruct) {
  addStruct('table', ghStruct.x, ghStruct.z - 9.0, 'Guild Briefing Table', 'table.glb', true, 0);
  addStruct('chair', ghStruct.x - 1.6, ghStruct.z - 9.0, 'Guild Chair W', 'chair.glb', true, 90);
  addStruct('chair', ghStruct.x + 1.6, ghStruct.z - 9.0, 'Guild Chair E', 'chair.glb', true, -90);
  addStruct('lantern', ghStruct.x + 6.5, ghStruct.z - 7.0, 'Guild Hall Lantern', 'lantern.glb');
}

// Hillside Memorial Grove
const shrineStruct = structures.find((s) => s.kind === 'shrine');
if (shrineStruct) {
  for (let i = 0; i < 6; i++) {
    const mx = shrineStruct.x - 14 + (i % 3) * 6.5;
    const mz = shrineStruct.z - 12 - Math.floor(i / 3) * 7.5;
    addStruct('rock', mx, mz, `Memorial Marker ${i + 1}`, 'rock_moss.glb');
  }
  addStruct('lantern', shrineStruct.x - 10, shrineStruct.z - 8, 'Memorial Lantern E', 'lantern.glb');
  addStruct('lantern', shrineStruct.x - 18, shrineStruct.z - 8, 'Memorial Lantern W', 'lantern.glb');
}
// Symmetric inward-facing plaza benches
for (const [bx, bz, ry] of [
  [-11, -12, 0], [11, -12, 0],
  [-11, 2, 90], [11, 2, -90],
  [-11, 14, 90], [11, 14, -90],
  [-11, 26, 180], [11, 26, 180],
]) {
  addStruct('bench', TOWN_X + bx, TOWN_Z + bz, `Plaza Bench (${bx},${bz})`, 'bench.glb', true, ry);
}
for (let i = 0; i < 12; i++) {
  const side = i < 6 ? -1 : 1;
  const row = i % 6;
  const looseBarrel = i < 3;
  addStruct('barrel', TOWN_X + side * 26, TOWN_Z - 14 + row * 6.2, `Barrel ${i + 1}`, 'barrel.glb', !looseBarrel);
}
for (let i = 0; i < 12; i++) {
  const side = i < 6 ? -1 : 1;
  const row = i % 6;
  const looseCrate = i >= 9;
  addStruct('crate', TOWN_X + side * 29.5, TOWN_Z - 7 + row * 7.2, `Crate ${i + 1}`, 'crate.glb', !looseCrate);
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
// Spatial Collision Validator ("No Tree In The Road" — Ali's Reel 11)
const roadSet = new Set();
for (const [gx, gz] of paths) roadSet.add(`${gx},${gz}`);
for (const [gx, gz] of dirt) roadSet.add(`${gx},${gz}`);
const majorKinds = new Set([
  'hall', 'courthouse', 'jail', 'guild_hall', 'treasury', 'market', 'market_stall',
  'school', 'clinic', 'inn', 'house', 'cottage', 'hut', 'barn', 'smithy', 'mill',
  'lumbermill', 'granary', 'shrine', 'watchtower', 'dock', 'bridge', 'well',
]);
const footprintRadius = {
  hall: 10, courthouse: 9, guild_hall: 10, market: 10, school: 8, inn: 9, barn: 9,
  smithy: 8, lumbermill: 8, clinic: 8, mill: 7, granary: 8, dock: 9, bridge: 9,
  house: 7, cottage: 6, hut: 5.5, watchtower: 6.5, shrine: 7, jail: 6.5, treasury: 6.5,
  market_stall: 4.5, well: 3.5,
};
const buildingBounds = structures
  .filter((s) => majorKinds.has(s.kind))
  .map((s) => ({ x: s.x, z: s.z, r: footprintRadius[s.kind] ?? 6.5 }));
const isClearForNatural = (x, z, clearanceM = 4.0) => {
  const gx = Math.floor(x / CELL_M);
  const gz = Math.floor(z / CELL_M);
  if (gz >= 81 || Math.abs(gx - riverCenterX(gz)) < 4.2) return false;
  // Check road/plaza cells & distance to road centerlines >= 7.5 m
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!roadSet.has(`${gx + dx},${gz + dz}`)) continue;
      const rcx = (gx + dx + 0.5) * CELL_M;
      const rcz = (gz + dz + 0.5) * CELL_M;
      if (Math.hypot(x - rcx, z - rcz) < 7.5) return false;
    }
  }
  for (const b of buildingBounds) {
    if (Math.hypot(x - b.x, z - b.z) < b.r + clearanceM) return false;
  }
  return true;
};

let blockedFieldRocks = 0;
for (let i = 0; i < 12; i++) {
  let placed = false;
  for (let attempt = 0; attempt < 16; attempt++) {
    const ang = rng() * Math.PI * 2;
    const dist = range(42, 220);
    const rx = TOWN_X + Math.cos(ang) * dist;
    const rz = TOWN_Z + Math.sin(ang) * dist;
    if (isClearForNatural(rx, rz, 3.5)) {
      addStruct('rock', rx, rz, `Field Boulder ${i + 1}`, i % 2 === 0 ? 'rock.glb' : 'rock_moss.glb');
      placed = true;
      break;
    }
  }
  if (!placed) blockedFieldRocks++;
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
const jobs = [
  'farmer', 'herder', 'fisher', 'lumberjack', 'builder', 'herbalist',
  'trader', 'cook', 'smith', 'guard', 'teacher', 'collector', 'politician', 'none',
];
const factions = ['Agrarian Guild', 'Merchant League', 'Civic Reformers', 'Traditionalists'];
const teamByJob = {
  farmer: 'Harvest Crew',
  herder: 'Harvest Crew',
  fisher: 'Harbor Crew',
  lumberjack: 'Builders Guild',
  builder: 'Builders Guild',
  smith: 'Builders Guild',
  guard: 'Watch Patrol',
  collector: 'Watch Patrol',
  herbalist: 'Healers Circle',
  teacher: 'Healers Circle',
  trader: 'Market Syndicate',
  cook: 'Market Syndicate',
  politician: 'Market Syndicate',
  none: 'Harvest Crew',
};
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

const homesPool = structures.filter((s) => s.kind === 'house' || s.kind === 'cottage' || s.kind === 'hut');
const findWorkPos = (job, idx) => {
  const byKind = (k) => {
    const arr = structures.filter((s) => s.kind === k);
    return arr.length ? arr[idx % arr.length] : null;
  };
  let target = null;
  if (job === 'farmer') target = byKind('farm_plot');
  else if (job === 'herder') target = { x: RANCH_X + range(-32, 32), z: RANCH_Z + range(-22, 24) };
  else if (job === 'fisher') target = byKind('dock');
  else if (job === 'lumberjack') target = byKind('lumbermill');
  else if (job === 'builder') target = byKind('house') || byKind('granary');
  else if (job === 'herbalist') target = byKind('clinic');
  else if (job === 'trader') target = byKind('market_stall') || byKind('market');
  else if (job === 'cook') target = byKind('inn');
  else if (job === 'smith') target = byKind('smithy');
  else if (job === 'guard') target = idx % 2 === 0 ? byKind('watchtower') : byKind('jail');
  else if (job === 'teacher') target = byKind('school');
  else if (job === 'collector') target = { x: DUMP_X + range(-12, 12), z: DUMP_Z + range(-10, 10) };
  else if (job === 'politician') target = idx % 2 === 0 ? byKind('hall') : byKind('courthouse');
  if (target) return [target.x + range(-8, 8), target.z + range(-8, 8)];
  return [TOWN_X + range(-38, 38), TOWN_Z + range(-34, 34)];
};

const agents = [];
for (let i = 0; i < 200; i++) {
  const isInfant = i < 10;
  const isChild = i >= 10 && i < 32;
  const isElder = i >= 166;
  const ageTicks = isInfant ? range(80, 240) : isChild ? range(260, 940) : isElder ? range(8600, 13000) : range(1050, 8200);
  const job = isInfant || isChild ? 'none' : i >= 188 ? 'none' : jobs[i % (jobs.length - 1)];
  const knows = [];
  if (job === 'herbalist') knows.push('herbal');
  if (job === 'builder' || job === 'farmer' || job === 'lumberjack' || job === 'smith') knows.push('tool');
  if (job === 'cook' || job === 'trader' || job === 'smith') knows.push('charcoal');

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

  const homeStruct = homesPool[i % homesPool.length];
  const homeX = homeStruct.x + range(-6, 6);
  const homeZ = homeStruct.z + range(-6, 6);
  const [workX, workZ] = isInfant || isChild || job === 'none'
    ? [isChild ? structures.filter((s) => s.kind === 'school')[i % 4].x + range(-8, 8) : homeX,
       isChild ? structures.filter((s) => s.kind === 'school')[i % 4].z + range(-8, 8) : homeZ]
    : findWorkPos(job, i);

  // Morning (08:30 AM) placement: workers start at their actual workplace, children at school,
  // and plaza-area citizens/traders/cooks start with varied hunger/food/coins so buying, eating, trading & socializing happen immediately.
  const isPlazaCitizen = i >= 188 || (job === 'trader' && i < 160) || (job === 'cook' && i % 2 === 0);
  const ax = isInfant ? homeX : (i >= 188 ? TOWN_X + range(-20, 20) : workX);
  const az = isInfant ? homeZ : (i >= 188 ? TOWN_Z + range(-14, 16) : workZ);

  const coins = job === 'politician' || job === 'trader'
    ? range(35, 95)
    : job === 'smith' || job === 'herbalist' || job === 'builder'
      ? range(18, 52)
      : job === 'collector' || isInfant
        ? range(1, 10)
        : isPlazaCitizen
          ? range(14, 50)
          : range(6, 36);
  const goods = Number(range(job === 'trader' ? 4 : 0, job === 'trader' ? 14 : 8).toFixed(1));
  const wealth = coins + goods * 3.0;
  const rank = job === 'politician' ? 4 : job === 'guard' ? 2 : job === 'trader' || job === 'herbalist' || job === 'teacher' ? 2 : job === 'smith' || job === 'builder' ? 1 : 0;
  const social_class = isElder ? 'elder' : (wealth >= 60 || rank >= 3) ? 'noble' : wealth >= 25 ? 'merchant' : wealth >= 5 ? 'working' : 'destitute';
  const faction = job === 'farmer' || job === 'herder' || job === 'lumberjack'
    ? 'Agrarian Guild'
    : job === 'trader' || job === 'cook' || job === 'smith'
      ? 'Merchant League'
      : job === 'teacher' || job === 'herbalist' || job === 'politician' || job === 'collector'
        ? 'Civic Reformers'
        : factions[i % factions.length];
  const team = teamByJob[job] || 'Harvest Crew';
  const seededHunger = isPlazaCitizen ? (i % 3 === 0 ? range(50, 65) : range(20, 52)) : range(5, 45);
  const seededFood = isPlazaCitizen && i % 3 === 0 ? 0.0 : isPlazaCitizen ? range(1.0, 4.0) : range(1, 6);

  agents.push({
    name: `${firstNames[i % firstNames.length]} ${lastNames[(i * 7 + Math.floor(i / 30)) % lastNames.length]}`,
    x: Number(ax.toFixed(2)),
    z: Number(az.toFixed(2)),
    home_x: Number(homeX.toFixed(2)),
    home_z: Number(homeZ.toFixed(2)),
    work_x: Number(workX.toFixed(2)),
    work_z: Number(workZ.toFixed(2)),
    hunger: Number(seededHunger.toFixed(1)),
    health: Number((disorders.length ? range(55, 84) : isElder ? range(62, 88) : range(80, 100)).toFixed(1)),
    food: Number(seededFood.toFixed(1)),
    goods,
    coins: Number(coins.toFixed(1)),
    age: Number(ageTicks.toFixed(0)),
    job,
    faction,
    team,
    social_class,
    rank,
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

// Keep river channel, roads & building footprints clear of terrestrial natural objects
let blockedByRoadOrBuilding = 0;
const landPoint = (minD, maxD, clearanceM = 4.0) => {
  for (let attempt = 0; attempt < 16; attempt++) {
    const ang = rng() * Math.PI * 2;
    const dist = range(minD, maxD);
    const x = TOWN_X + Math.cos(ang) * dist;
    const z = TOWN_Z + Math.sin(ang) * dist;
    if (isClearForNatural(x, z, clearanceM)) {
      return [x, z];
    }
  }
  blockedByRoadOrBuilding++;
  return null;
};

// Lush forest rings framing town, farms & northern hills (260 trees & bushes!)
const treeSpecies = ['tree_oak', 'tree_pine', 'tree_oak', 'tree_pine', 'tree_palm', 'shrub'];
for (let i = 0; i < 60; i++) {
  const pt = landPoint(32, 85, 4.5);
  if (!pt) continue;
  pushOrg(treeSpecies[i % 5], pt[0], pt[1], range(4.5, 11.0), range(1.0, 2.2));
}
for (let i = 0; i < 140; i++) {
  const pt = landPoint(85, 290, 4.5);
  if (!pt) continue;
  pushOrg(treeSpecies[i % treeSpecies.length], pt[0], pt[1], range(3.5, 12.0), range(0.9, 2.4));
}
for (let i = 0; i < 65; i++) {
  const gx = range(10, 90);
  const gz = range(8, 30);
  const x = gx * CELL_M;
  const z = gz * CELL_M;
  if (!isClearForNatural(x, z, 4.0)) continue;
  pushOrg(i % 2 === 0 ? 'tree_pine' : 'tree_oak', x, z, range(6.0, 12.5), 1.6);
}

// Crops, grass, wildflowers & fungi (150+)
for (const fz of farmZones) {
  for (let i = 0; i < 14; i++) {
    const x = range(fz.x0 + 0.5, fz.x1 + 0.5) * CELL_M;
    const z = range(fz.z0 + 0.5, fz.z1 + 0.5) * CELL_M;
    if (!isClearForNatural(x, z, 1.5)) continue;
    pushOrg('grass', x, z, 2.6, 0.9);
  }
}
for (let i = 0; i < 55; i++) {
  const pt = landPoint(26, 170, 2.5);
  if (!pt) continue;
  pushOrg('plant', pt[0], pt[1], 1.3, 0.6);
}
for (let i = 0; i < 36; i++) {
  const pt = landPoint(35, 180, 2.5);
  if (!pt) continue;
  pushOrg('fungi', pt[0], pt[1], 1.1, 0.4);
}
for (let i = 0; i < 24; i++) {
  const pt = landPoint(30, 140, 3.0);
  if (!pt) continue;
  pushOrg('shrub', pt[0], pt[1], 2.2, 0.8);
}

// Village Orchard near east farmland (fruit-bearing trees & berry shrubs)
for (let r = 0; r < 4; r++) {
  for (let c = 0; c < 5; c++) {
    pushOrg(r % 2 === 0 ? 'tree_oak' : 'shrub', 51.5 * CELL_M + c * 14, 34 * CELL_M + r * 12, r % 2 === 0 ? 8.5 : 2.6, 1.5);
  }
}

// Livestock placed strictly inside their fenced Ranch & Breeding Pens
for (let i = 0; i < 28; i++) pushOrg('cow', RANCH_X + range(-15, 13), RANCH_Z + range(-12, 26), 14.0, 2.2);
for (let i = 0; i < 24; i++) pushOrg('sheep', RANCH_X + range(-49, -22), RANCH_Z + range(-6, 28), 6.5, 1.4);
for (let i = 0; i < 18; i++) pushOrg('horse', RANCH_X + range(20, 48), RANCH_Z + range(-2, 20), 13.5, 2.1);
for (let i = 0; i < 26; i++) pushOrg('chicken', RANCH_X + range(18, 46), RANCH_Z + range(18, 32), 1.5, 0.5);

// Domestic pets in residential streets & yards
for (let i = 0; i < 18; i++) {
  const hm = homesPool[i % homesPool.length];
  pushOrg('dog', hm.x + range(-12, 12), hm.z + range(-12, 12), 4.5, 1.0);
}
for (let i = 0; i < 14; i++) {
  const hm = homesPool[(i * 3) % homesPool.length];
  pushOrg('cat', hm.x + range(-10, 10), hm.z + range(-10, 10), 2.4, 0.7);
}

// Rats, decomposers, fungi & bacteria concentrated around Trash Dump, granaries & damp riverbanks
for (let i = 0; i < 16; i++) {
  if (i < 10) pushOrg('rat', DUMP_X + range(-20, 20), DUMP_Z + range(-16, 16), 0.6, 0.25);
  else {
    const gr = structures.filter((s) => s.kind === 'granary')[i % 3];
    pushOrg('rat', gr.x + range(-12, 12), gr.z + range(-10, 10), 0.6, 0.25);
  }
}

// Wildlife, reptiles, birds, insects, microbes & aquatic life
for (let i = 0; i < 18; i++) { const pt = landPoint(20, 160, 2.0); if (pt) pushOrg('bird', pt[0], pt[1], 1.2, 0.5); }
for (let i = 0; i < 16; i++) {
  const gx = range(10, 58);
  const gz = range(10, 32);
  pushOrg('grazer', gx * CELL_M, gz * CELL_M, 3.2, 0.85);
}
for (let i = 0; i < 8; i++) pushOrg('predator', range(120, 420), range(100, 300), 4.2, 1.1);
for (let i = 0; i < 12; i++) {
  const gz = 28 + Math.floor(rng() * 50);
  const rx = riverCenterX(gz) * CELL_M + CELL_M * 0.5;
  pushOrg('snake', rx + (i % 2 === 0 ? -38 : 38) + range(-12, 12), gz * CELL_M, 1.8, 0.6);
}
for (let i = 0; i < 14; i++) { const pt = landPoint(16, 100, 1.5); if (pt) pushOrg('butterfly', pt[0], pt[1], 0.3, 0.2); }
for (let i = 0; i < 12; i++) pushOrg('beetle', DUMP_X + range(-26, 26), DUMP_Z + range(-22, 22), 0.5, 0.25);
for (let i = 0; i < 14; i++) pushOrg('ant', DUMP_X + range(-24, 24), DUMP_Z + range(-20, 20), 0.4, 0.2);
for (let i = 0; i < 12; i++) pushOrg('insect', DUMP_X + range(-22, 22), DUMP_Z + range(-20, 20), 0.35, 0.15);
for (let i = 0; i < 14; i++) {
  if (i < 9) pushOrg('bacteria', DUMP_X + range(-20, 20), DUMP_Z + range(-16, 16), 0.3, 0.15);
  else {
    const gz = 34 + Math.floor(rng() * 44);
    pushOrg('bacteria', (riverCenterX(gz) + 2.8) * CELL_M, gz * CELL_M, 0.3, 0.15);
  }
}
for (let i = 0; i < 4; i++) pushOrg('virus', DUMP_X + range(-18, 18), DUMP_Z + range(-14, 14), 0.2, 0.1);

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
  pollution,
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
const minDryH = (() => {
  let m = Infinity;
  for (let gz = 0; gz < 82; gz++) {
    for (let gx = 0; gx < GRID; gx++) {
      if (Math.abs(gx - riverCenterX(gz)) > 2.5 && heights[gz][gx] < m) m = heights[gz][gx];
    }
  }
  return m;
})();
const maxWaterBedH = (() => {
  let m = -Infinity;
  for (const w of water) {
    if (heights[w.gz][w.gx] > m) m = heights[w.gz][w.gx];
  }
  return m;
})();
console.log(`  terrain elements: stone=${stone.length} mud=${mud.length} sand=${sand.length} gravel=${gravel.length} clay=${clay.length} dirt=${dirt.length} farmland=${farmland.length} cobble=${paths.length}`);
console.log(`  spatial QA: dryMin=${minDryH.toFixed(2)}m waterBedMax=${maxWaterBedH.toFixed(2)}m blockedByRoadOrBuilding=${blockedByRoadOrBuilding} blockedFieldRocks=${blockedFieldRocks}`);
// Post-check: verify zero tree/bush/rock organisms sit directly on roads or inside buildings
const naturalSpecies = new Set(['tree_oak', 'tree_pine', 'tree_palm', 'shrub', 'plant', 'fungi']);
let postOverlaps = 0;
for (const o of organisms) {
  if (!naturalSpecies.has(o.species)) continue;
  if (!isClearForNatural(o.x, o.z, 0.5)) postOverlaps++;
}
console.log(`  post-check overlaps (trees/shrubs/plants on roads/buildings): ${postOverlaps}`);
