/**
 * Material Maker (.ptex) compatible Procedural PBR Authoring & Map Synthesizer.
 * Supports importing/exporting native Material Maker JSON `.ptex` recipes and
 * deterministically generating seamless 256×256 Albedo, OpenGL Normal, Roughness,
 * Crevice AO, and Height PNG data URLs directly in the browser/Electron renderer.
 */

export type PtexGeneratorKind =
  | 'bricks'
  | 'wood_grain'
  | 'cobble'
  | 'scratches'
  | 'weave'
  | 'fbm'
  | 'voronoi'
  | 'snow_drifts';

export interface PtexNode {
  name: string;
  type: string;
  parameters?: Record<string, number | string | boolean>;
  node_position?: { x: number; y: number };
}

export interface PtexConnection {
  from: string;
  from_port: number;
  to: string;
  to_port: number;
}

export interface PtexGraph {
  id: string;
  name: string;
  type: 'graph';
  generator: PtexGeneratorKind;
  seed: number;
  scale: number;
  wear: number;
  roughness: number;
  metalness: number;
  baseColorA: string;
  baseColorB: string;
  pbMaterial?: string;
  nodes: PtexNode[];
  connections: PtexConnection[];
}

export interface SynthesizedPbrMaps {
  map: string;       // sRGB Albedo data URL
  normal: string;    // Linear tangent-space OpenGL normal map data URL
  roughness: string; // Linear roughness map data URL
  ao: string;        // Linear crevice AO map data URL
  height: string;    // Linear height preview data URL
}

export const MATERIAL_MAKER_PRESETS: PtexGraph[] = [
  {
    id: 'Bricks_Masonry',
    name: 'Bricks_Masonry',
    type: 'graph',
    generator: 'bricks',
    seed: 101,
    scale: 6,
    wear: 0.35,
    roughness: 0.85,
    metalness: 0.0,
    baseColorA: '#9B4D3A',
    baseColorB: '#B8B0A4',
    pbMaterial: 'Brick',
    nodes: [
      { name: 'bricks', type: 'bricks', parameters: { rows: 6, columns: 4, mortar: 0.08 } },
      { name: 'fbm2', type: 'fbm2', parameters: { iterations: 4, persistence: 0.55 } },
      { name: 'normal_map', type: 'normal_map', parameters: { param1: 1.5 } },
      { name: 'Material', type: 'material' },
    ],
    connections: [
      { from: 'bricks', from_port: 0, to: 'normal_map', to_port: 0 },
      { from: 'normal_map', from_port: 0, to: 'Material', to_port: 4 },
    ],
  },
  {
    id: 'Wood_OakPlanks',
    name: 'Wood_OakPlanks',
    type: 'graph',
    generator: 'wood_grain',
    seed: 202,
    scale: 5,
    wear: 0.28,
    roughness: 0.72,
    metalness: 0.0,
    baseColorA: '#8A623E',
    baseColorB: '#4E3420',
    pbMaterial: 'Cardboard',
    nodes: [
      { name: 'wood', type: 'fbm2', parameters: { scale_x: 1, scale_y: 8, iterations: 5 } },
      { name: 'colorize', type: 'colorize' },
      { name: 'normal_map', type: 'normal_map' },
      { name: 'Material', type: 'material' },
    ],
    connections: [
      { from: 'wood', from_port: 0, to: 'colorize', to_port: 0 },
      { from: 'colorize', from_port: 0, to: 'Material', to_port: 0 },
    ],
  },
  {
    id: 'Cobble_Plaza',
    name: 'Cobble_Plaza',
    type: 'graph',
    generator: 'cobble',
    seed: 303,
    scale: 7,
    wear: 0.4,
    roughness: 0.68,
    metalness: 0.0,
    baseColorA: '#8A8479',
    baseColorB: '#4B453E',
    pbMaterial: 'Concrete',
    nodes: [
      { name: 'voronoi', type: 'voronoi', parameters: { scale_x: 7, scale_y: 7 } },
      { name: 'normal_map', type: 'normal_map', parameters: { param1: 1.8 } },
      { name: 'Material', type: 'material' },
    ],
    connections: [
      { from: 'voronoi', from_port: 0, to: 'normal_map', to_port: 0 },
      { from: 'normal_map', from_port: 0, to: 'Material', to_port: 4 },
    ],
  },
  {
    id: 'Metal_BrushedIron',
    name: 'Metal_BrushedIron',
    type: 'graph',
    generator: 'scratches',
    seed: 404,
    scale: 8,
    wear: 0.32,
    roughness: 0.34,
    metalness: 0.96,
    baseColorA: '#C1C4C8',
    baseColorB: '#6E7378',
    pbMaterial: 'Iron',
    nodes: [
      { name: 'scratches', type: 'scratches', parameters: { count: 40 } },
      { name: 'normal_map', type: 'normal_map' },
      { name: 'Material', type: 'material' },
    ],
    connections: [{ from: 'scratches', from_port: 0, to: 'Material', to_port: 2 }],
  },
  {
    id: 'Metal_AgedCopper',
    name: 'Metal_AgedCopper',
    type: 'graph',
    generator: 'voronoi',
    seed: 505,
    scale: 6,
    wear: 0.48,
    roughness: 0.38,
    metalness: 0.88,
    baseColorA: '#E59F7D',
    baseColorB: '#4D8A76',
    pbMaterial: 'Copper',
    nodes: [
      { name: 'patina', type: 'fbm2', parameters: { iterations: 5 } },
      { name: 'blend', type: 'blend' },
      { name: 'Material', type: 'material' },
    ],
    connections: [{ from: 'patina', from_port: 0, to: 'blend', to_port: 2 }],
  },
  {
    id: 'Fabric_WovenLinen',
    name: 'Fabric_WovenLinen',
    type: 'graph',
    generator: 'weave',
    seed: 606,
    scale: 12,
    wear: 0.18,
    roughness: 0.92,
    metalness: 0.0,
    baseColorA: '#D9CBB5',
    baseColorB: '#8E7D67',
    pbMaterial: 'Office Paper',
    nodes: [
      { name: 'weave', type: 'weave', parameters: { columns: 12, rows: 12 } },
      { name: 'normal_map', type: 'normal_map' },
      { name: 'Material', type: 'material' },
    ],
    connections: [{ from: 'weave', from_port: 0, to: 'normal_map', to_port: 0 }],
  },
  {
    id: 'Stone_MossyCliff',
    name: 'Stone_MossyCliff',
    type: 'graph',
    generator: 'fbm',
    seed: 707,
    scale: 6,
    wear: 0.55,
    roughness: 0.84,
    metalness: 0.0,
    baseColorA: '#6E7275',
    baseColorB: '#435C36',
    pbMaterial: 'Concrete',
    nodes: [
      { name: 'fbm2', type: 'fbm2', parameters: { iterations: 5 } },
      { name: 'colorize', type: 'colorize' },
      { name: 'normal_map', type: 'normal_map' },
      { name: 'Material', type: 'material' },
    ],
    connections: [{ from: 'fbm2', from_port: 0, to: 'colorize', to_port: 0 }],
  },
  {
    id: 'Snow_WindDrifts',
    name: 'Snow_WindDrifts',
    type: 'graph',
    generator: 'snow_drifts',
    seed: 808,
    scale: 4,
    wear: 0.2,
    roughness: 0.48,
    metalness: 0.0,
    baseColorA: '#E3EAF4',
    baseColorB: '#9DB6D6',
    pbMaterial: 'Snow',
    nodes: [
      { name: 'fbm2', type: 'fbm2', parameters: { iterations: 4 } },
      { name: 'normal_map', type: 'normal_map' },
      { name: 'Material', type: 'material' },
    ],
    connections: [{ from: 'fbm2', from_port: 0, to: 'normal_map', to_port: 0 }],
  },
];

function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '#888888').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '8');
  return [
    parseInt(full.slice(0, 2), 16) || 128,
    parseInt(full.slice(2, 4), 16) || 128,
    parseInt(full.slice(4, 6), 16) || 128,
  ];
}

// Seamless periodic integer hash -> [0, 1)
function tileHash(x: number, y: number, period: number, seed: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  let h = (Math.imul(px, 374761393) + Math.imul(py, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileNoise(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = tileHash(ix, iy, freq, seed);
  const n10 = tileHash(ix + 1, iy, freq, seed);
  const n01 = tileHash(ix, iy + 1, freq, seed);
  const n11 = tileHash(ix + 1, iy + 1, freq, seed);
  const nx0 = n00 * (1 - sx) + n10 * sx;
  const nx1 = n01 * (1 - sx) + n11 * sx;
  return nx0 * (1 - sy) + nx1 * sy;
}

function tileFbm(u: number, v: number, baseFreq: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = Math.max(2, Math.round(baseFreq));
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, f, seed + i * 37) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / Math.max(1e-5, norm);
}

function tileVoronoi(u: number, v: number, cells: number, seed: number): { edge: number; cellId: number } {
  const c = Math.max(2, Math.round(cells));
  const x = u * c;
  const y = v * c;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let d1 = 9;
  let d2 = 9;
  let bestId = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const jx = tileHash(cx, cy, c, seed) * 0.72 + 0.14;
      const jy = tileHash(cx, cy, c, seed + 91) * 0.72 + 0.14;
      const dist = Math.hypot(cx + jx - x, cy + jy - y);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        bestId = tileHash(cx, cy, c, seed + 173);
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  return { edge: Math.min(1, Math.max(0, (d2 - d1) * 2.2)), cellId: bestId };
}

function makeCanvasUrl(size: number, fill: (x: number, y: number, i: number, out: Uint8ClampedArray) => void): string {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      fill(x, y, (y * size + x) * 4, d);
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}

/** Synthesize seamless tileable Albedo, Normal, Roughness, AO & Height data URLs. */
export function synthesizeMaterialMakerMaps(graph: PtexGraph, size = 256): SynthesizedPbrMaps {
  const h = new Float32Array(size * size);
  const mask = new Float32Array(size * size); // secondary blend (mortar, patina, moss, weave)
  const sc = Math.max(2, Math.round(graph.scale || 6));
  const seed = Math.round(graph.seed || 101);
  const wear = Math.max(0, Math.min(1, graph.wear ?? 0.3));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const fbm = tileFbm(u, v, sc, seed, 4);
      let hv = fbm;
      let mv = 0;

      switch (graph.generator) {
        case 'bricks': {
          const rows = sc;
          const cols = Math.max(2, Math.round(sc * 0.65));
          const ry = v * rows;
          const rowI = Math.floor(ry);
          const off = rowI % 2 === 0 ? 0 : 0.5;
          const cx = (u * cols + off) % cols;
          const fy = ry - rowI;
          const fx = cx - Math.floor(cx);
          const mortar = 0.08;
          const inBrick = Math.min(fx, 1 - fx) > mortar * 0.7 && Math.min(fy, 1 - fy) > mortar;
          const edge = Math.min(
            Math.min(fx, 1 - fx) / (mortar * 1.6),
            Math.min(fy, 1 - fy) / (mortar * 1.8)
          );
          const bId = tileHash(Math.floor(cx), rowI, Math.max(rows, cols), seed);
          hv = inBrick ? 0.55 + Math.min(0.28, edge * 0.25) + (fbm - 0.5) * 0.24 * (0.4 + wear) + bId * 0.12 : 0.16 + fbm * 0.1;
          mv = inBrick ? wear * (1 - fbm) * 0.32 : 0.96;
          break;
        }
        case 'cobble': {
          const vor = tileVoronoi(u, v, sc, seed);
          const beveled = Math.pow(vor.edge, 0.55);
          hv = 0.14 + beveled * (0.68 + (fbm - 0.5) * 0.22) + vor.cellId * 0.14;
          mv = beveled < 0.26 ? 0.95 : wear * (1 - fbm) * 0.4;
          break;
        }
        case 'wood_grain': {
          const planks = Math.max(2, sc);
          const py = v * planks;
          const plankI = Math.floor(py);
          const fy = py - plankI;
          const seam = Math.min(fy, 1 - fy) < 0.03 ? 0 : 1;
          const pSeed = tileHash(plankI, 0, planks, seed) * 17;
          const ring = Math.sin((v * 24 + fbm * 3.8 + pSeed) * Math.PI * 2) * 0.5 + 0.5;
          const grain = ring * 0.65 + tileFbm(u, v, sc * 3, seed + 13, 3) * 0.35;
          hv = seam ? 0.42 + grain * 0.42 : 0.1;
          mv = seam ? Math.max(0, Math.min(1, grain * 0.85 + wear * 0.2)) : 0.95;
          break;
        }
        case 'scratches': {
          const streak = tileFbm(u * 0.25, v * 4.0, sc, seed, 4);
          const fine = tileNoise(u, v, sc * 6, seed + 19);
          const scratch = Math.sin((u * 3 + v * 19 + fbm * 1.4) * Math.PI * 2) > 0.94 ? 1 : 0;
          hv = 0.52 + (streak - 0.5) * 0.32 + (fine - 0.5) * 0.12 - scratch * 0.25 * wear;
          mv = Math.max(0, Math.min(1, scratch * 0.8 + (1 - streak) * wear * 0.7));
          break;
        }
        case 'weave': {
          const freq = sc;
          const wx = Math.sin(u * freq * Math.PI * 2);
          const wy = Math.sin(v * freq * Math.PI * 2);
          const over = (Math.floor(u * freq * 2) + Math.floor(v * freq * 2)) % 2 === 0;
          const thread = over ? 0.5 + 0.5 * wx : 0.5 + 0.5 * wy;
          hv = 0.25 + thread * 0.62 + (fbm - 0.5) * 0.14;
          mv = over ? 0.18 + wear * fbm * 0.25 : 0.72 + wear * fbm * 0.2;
          break;
        }
        case 'voronoi': {
          const vor = tileVoronoi(u, v, sc, seed);
          hv = 0.25 + vor.edge * 0.55 + (fbm - 0.5) * 0.28;
          mv = Math.max(0, Math.min(1, (fbm * 1.25 - 0.35 + wear * 0.45)));
          break;
        }
        case 'snow_drifts': {
          const drift = Math.sin((u * 2 + Math.sin(v * Math.PI * 2) * 0.35) * Math.PI * 2) * 0.5 + 0.5;
          const sparkle = tileNoise(u, v, sc * 8, seed + 59);
          hv = drift * 0.55 + fbm * 0.4 + (sparkle > 0.94 ? 0.08 : 0);
          mv = Math.max(0, Math.min(1, 1 - hv * 1.1 + 0.12));
          break;
        }
        case 'fbm':
        default: {
          hv = fbm;
          mv = Math.max(0, Math.min(1, (fbm - 0.45) * 2.2 * (0.5 + wear)));
          break;
        }
      }
      h[idx] = Math.max(0, Math.min(1, hv));
      mask[idx] = Math.max(0, Math.min(1, mv));
    }
  }

  const colA = parseHexRgb(graph.baseColorA);
  const colB = parseHexRgb(graph.baseColorB);
  const baseRough = Math.max(0.05, Math.min(1, graph.roughness ?? 0.65));

  const sampleH = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];

  const map = makeCanvasUrl(size, (x, y, i, d) => {
    const idx = y * size + x;
    const m = mask[idx];
    const shade = 0.8 + h[idx] * 0.34;
    d[i + 0] = Math.min(255, Math.max(0, Math.round((colA[0] * (1 - m) + colB[0] * m) * shade)));
    d[i + 1] = Math.min(255, Math.max(0, Math.round((colA[1] * (1 - m) + colB[1] * m) * shade)));
    d[i + 2] = Math.min(255, Math.max(0, Math.round((colA[2] * (1 - m) + colB[2] * m) * shade)));
    d[i + 3] = 255;
  });

  const normal = makeCanvasUrl(size, (x, y, i, d) => {
    const dx = (sampleH(x + 1, y) - sampleH(x - 1, y)) * 2.8;
    const dy = (sampleH(x, y + 1) - sampleH(x, y - 1)) * 2.8;
    const nx = -dx;
    const ny = dy;
    const nz = 1.0;
    const inv = 1 / Math.hypot(nx, ny, nz);
    d[i + 0] = Math.round((nx * inv * 0.5 + 0.5) * 255);
    d[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
    d[i + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
    d[i + 3] = 255;
  });

  const roughness = makeCanvasUrl(size, (x, y, i, d) => {
    const idx = y * size + x;
    const rv = Math.max(0.05, Math.min(1, baseRough + mask[idx] * 0.24 * wear - (h[idx] - 0.5) * 0.16));
    const b = Math.round(rv * 255);
    d[i + 0] = b; d[i + 1] = b; d[i + 2] = b; d[i + 3] = 255;
  });

  const ao = makeCanvasUrl(size, (x, y, i, d) => {
    const center = sampleH(x, y);
    const avg =
      (sampleH(x - 2, y) + sampleH(x + 2, y) + sampleH(x, y - 2) + sampleH(x, y + 2) +
       sampleH(x - 1, y - 1) + sampleH(x + 1, y + 1)) / 6;
    const occ = Math.max(0.28, Math.min(1, 1.0 - Math.max(0, avg - center) * 2.8));
    const b = Math.round(occ * 255);
    d[i + 0] = b; d[i + 1] = b; d[i + 2] = b; d[i + 3] = 255;
  });

  const height = makeCanvasUrl(size, (x, y, i, d) => {
    const b = Math.round(h[y * size + x] * 255);
    d[i + 0] = b; d[i + 1] = b; d[i + 2] = b; d[i + 3] = 255;
  });

  return { map, normal, roughness, ao, height };
}

/** Export a clean Material Maker-compatible `.ptex` JSON recipe. */
export function exportPtexJson(graph: PtexGraph): string {
  return JSON.stringify(
    {
      name: graph.name,
      type: 'graph',
      seed: graph.seed,
      scale: graph.scale,
      wear: graph.wear,
      roughness: graph.roughness,
      metalness: graph.metalness,
      baseColorA: graph.baseColorA,
      baseColorB: graph.baseColorB,
      pbMaterial: graph.pbMaterial,
      generator: graph.generator,
      nodes: graph.nodes,
      connections: graph.connections,
    },
    null,
    2
  );
}

/** Import either a native Material Maker `.ptex` JSON file or an NIU `.ptex` recipe. */
export function importPtexJson(rawText: string, fileName = 'Imported.ptex'): PtexGraph {
  const obj = JSON.parse(rawText);
  const nodes: PtexNode[] = Array.isArray(obj?.nodes) ? obj.nodes : [];
  const connections: PtexConnection[] = Array.isArray(obj?.connections) ? obj.connections : [];
  const types = nodes.map((n) => `${n.type || ''} ${n.name || ''}`.toLowerCase()).join(' ');
  let generator: PtexGeneratorKind = obj?.generator ?? 'fbm';
  if (!obj?.generator) {
    if (/brick/.test(types)) generator = 'bricks';
    else if (/wood|plank/.test(types)) generator = 'wood_grain';
    else if (/weave|fabric|cloth/.test(types)) generator = 'weave';
    else if (/scratch|brush/.test(types)) generator = 'scratches';
    else if (/voronoi|cell/.test(types)) generator = 'voronoi';
    else if (/snow/.test(types)) generator = 'snow_drifts';
    else if (/cobble/.test(types)) generator = 'cobble';
  }
  return {
    id: (obj?.name || fileName).replace(/\.ptex$/i, '').replace(/\s+/g, '_'),
    name: (obj?.name || fileName).replace(/\.ptex$/i, ''),
    type: 'graph',
    generator,
    seed: typeof obj?.seed === 'number' ? obj.seed : 101,
    scale: typeof obj?.scale === 'number' ? obj.scale : 6,
    wear: typeof obj?.wear === 'number' ? obj.wear : 0.35,
    roughness: typeof obj?.roughness === 'number' ? obj.roughness : 0.72,
    metalness: typeof obj?.metalness === 'number' ? obj.metalness : 0.0,
    baseColorA: typeof obj?.baseColorA === 'string' ? obj.baseColorA : '#8A8479',
    baseColorB: typeof obj?.baseColorB === 'string' ? obj.baseColorB : '#4B453E',
    pbMaterial: typeof obj?.pbMaterial === 'string' ? obj.pbMaterial : undefined,
    nodes,
    connections,
  };
}
