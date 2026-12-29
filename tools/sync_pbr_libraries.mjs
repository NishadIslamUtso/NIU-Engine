import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const texDir = path.join(rootDir, 'frontend', 'public', 'assets', 'textures');
const pbDir = path.join(rootDir, 'frontend', 'public', 'assets', 'pbr');
const dataPbPath = path.join(rootDir, 'data', 'physically_based_db.json');
const publicPbPath = path.join(pbDir, 'physically_based_db.json');
const manifestPath = path.join(texDir, 'manifest.json');

fs.mkdirSync(texDir, { recursive: true });
fs.mkdirSync(pbDir, { recursive: true });

const HEADERS = { 'User-Agent': 'NIU-Engine/1.0 (https://github.com/NishadIslamUtso/NIU-Engine)' };

async function fetchBuf(url, retries = 4) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 900 * attempt));
    }
  }
}

async function fetchJson(url) {
  const buf = await fetchBuf(url);
  return JSON.parse(buf.toString('utf8'));
}

function isValidJpeg(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const stat = fs.statSync(filePath);
  if (stat.size <= 4096) return false;
  const fd = fs.openSync(filePath, 'r');
  const hdr = Buffer.alloc(3);
  fs.readSync(fd, hdr, 0, 3, 0);
  fs.closeSync(fd);
  return hdr[0] === 0xff && hdr[1] === 0xd8 && hdr[2] === 0xff;
}

// ---------------------------------------------------------------------------
// PART A — physicallybased.info (CC0 1.0)
// ---------------------------------------------------------------------------
async function syncPhysicallyBased() {
  console.log('[1/2] Fetching physicallybased.info v2 datasets (CC0 1.0)...');
  const [materials, lightsources, cameras] = await Promise.all([
    fetchJson('https://api.physicallybased.info/v2/materials'),
    fetchJson('https://api.physicallybased.info/v2/lightsources'),
    fetchJson('https://api.physicallybased.info/v2/cameras'),
  ]);
  const db = {
    source: 'https://physicallybased.info',
    api: 'https://api.physicallybased.info/v2/',
    license: 'CC0-1.0',
    fetchedAt: new Date().toISOString(),
    materials: Array.isArray(materials?.data) ? materials.data : [],
    lightsources: Array.isArray(lightsources?.data) ? lightsources.data : [],
    cameras: Array.isArray(cameras?.data) ? cameras.data : [],
  };
  const json = JSON.stringify(db, null, 2);
  fs.writeFileSync(dataPbPath, json, 'utf8');
  fs.writeFileSync(publicPbPath, json, 'utf8');
  console.log(
    `  Saved ${db.materials.length} materials, ${db.lightsources.length} lightsources, ${db.cameras.length} cameras (${(Buffer.byteLength(json) / 1024).toFixed(1)} KB)`
  );
  return db;
}

// ---------------------------------------------------------------------------
// PART B — ambientCG CC0 1K-JPG Texture Library (20 essential sets + 3 kept)
// ---------------------------------------------------------------------------
const AMBIENTCG_SPECS = [
  // Terrain & Nature (8)
  { id: 'grass', label: 'Meadow Grass', category: 'terrain', queries: ['Grass'] },
  { id: 'dirt', label: 'Soil & Dirt', category: 'terrain', queries: ['Ground soil', 'Ground'] },
  { id: 'mud', label: 'Wet Mud', category: 'terrain', queries: ['Mud', 'Ground mud'] },
  { id: 'rock', label: 'Natural Rock', category: 'terrain', queries: ['Rock', 'Stone'] },
  { id: 'sand', label: 'Coastal Sand', category: 'terrain', queries: ['Sand'] },
  { id: 'snow', label: 'Wind-Sculpted Snow', category: 'terrain', queries: ['Snow'] },
  { id: 'gravel', label: 'River Gravel', category: 'terrain', queries: ['Gravel'] },
  { id: 'moss', label: 'Forest Moss', category: 'nature', queries: ['Moss', 'Mossy'] },
  // Architecture & Village (6)
  { id: 'cobble', label: 'Cobblestone Paving', category: 'architecture', queries: ['Cobblestone', 'Paving', 'Stone floor'] },
  { id: 'bricks', label: 'Clay Bricks', category: 'architecture', queries: ['Bricks'] },
  { id: 'concrete', label: 'Poured Concrete', category: 'architecture', queries: ['Concrete'] },
  { id: 'plaster', label: 'Wall Plaster', category: 'architecture', queries: ['Plaster', 'Stucco'] },
  { id: 'wood', label: 'Timber Planks', category: 'architecture', queries: ['Wood planks', 'Wood'] },
  { id: 'rooftiles', label: 'Clay Roof Tiles', category: 'architecture', queries: ['Roofing', 'Tiles'] },
  // Essential General Assets (6)
  { id: 'bark', label: 'Tree Bark', category: 'nature', queries: ['Bark'] },
  { id: 'fabric', label: 'Woven Fabric', category: 'fabric', queries: ['Fabric'] },
  { id: 'leather', label: 'Tanned Leather', category: 'fabric', queries: ['Leather'] },
  { id: 'metal', label: 'Brushed Metal', category: 'metal', queries: ['Metal'] },
  { id: 'rust', label: 'Rusted Iron', category: 'metal', queries: ['Rust', 'Corrugated'] },
  { id: 'marble', label: 'Polished Marble', category: 'architecture', queries: ['Marble'] },
];

const KEPT_POLYHAVEN = [
  { id: 'clay', label: 'Potter Clay', category: 'terrain', source: 'polyhaven', assetId: 'clay_floor_001' },
  { id: 'farmland', label: 'Tilled Farmland', category: 'terrain', source: 'polyhaven', assetId: 'brown_mud_dry' },
  { id: 'stonewall', label: 'Medieval Stone Wall', category: 'architecture', source: 'polyhaven', assetId: 'medieval_blocks_05' },
];

function extractMapsFromDir(dir, id) {
  const files = fs.readdirSync(dir);
  const pick = (re) => files.find((f) => re.test(f));
  const mapFiles = {
    diff: pick(/_Color\.(jpg|jpeg)$/i),
    nor: pick(/_NormalGL\.(jpg|jpeg)$/i) || pick(/_NormalDX\.(jpg|jpeg)$/i),
    rough: pick(/_Roughness\.(jpg|jpeg)$/i),
    ao: pick(/_AmbientOcclusion\.(jpg|jpeg)$/i),
    metal: pick(/_Metalness\.(jpg|jpeg)$/i),
  };
  const saved = {};
  let bytes = 0;
  for (const [key, srcName] of Object.entries(mapFiles)) {
    if (!srcName) continue;
    const src = path.join(dir, srcName);
    const dstName = `${id}_${key}.jpg`;
    const dst = path.join(texDir, dstName);
    fs.copyFileSync(src, dst);
    if (isValidJpeg(dst)) {
      saved[key] = dstName;
      bytes += fs.statSync(dst).size;
    } else {
      fs.rmSync(dst, { force: true });
    }
  }
  return { saved, bytes };
}

async function downloadAmbientCgSet(spec, tmpRoot) {
  for (const q of spec.queries) {
    const apiUrl = `https://ambientcg.com/api/v2/full_json?q=${encodeURIComponent(q)}&type=Material&sort=Popular&limit=4&include=downloadData`;
    const data = await fetchJson(apiUrl);
    const candidates = (data?.foundAssets || []).filter(
      (a) => a.assetId && !/Christmas|Ornament|Fabric087/i.test(a.assetId)
    );
    // Avoid picking Ground111 for rock/gravel when a dedicated Rock/Gravel asset exists
    const preferred =
      candidates.find((a) => new RegExp(spec.id, 'i').test(a.assetId)) ||
      candidates[0];
    if (!preferred) continue;
    const dl = preferred.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads?.find(
      (x) => x.attribute === '1K-JPG'
    );
    if (!dl?.downloadLink) continue;

    const zipPath = path.join(tmpRoot, `${spec.id}.zip`);
    const exDir = path.join(tmpRoot, spec.id);
    fs.mkdirSync(exDir, { recursive: true });
    const zipBuf = await fetchBuf(dl.downloadLink);
    fs.writeFileSync(zipPath, zipBuf);
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${exDir.replace(/'/g, "''")}' -Force`,
      ],
      { stdio: 'ignore' }
    );
    const { saved, bytes } = extractMapsFromDir(exDir, spec.id);
    if (saved.diff && saved.nor) {
      return {
        id: spec.id,
        label: spec.label,
        category: spec.category,
        source: 'ambientCG',
        assetId: preferred.assetId,
        license: 'CC0-1.0',
        maps: saved,
        bytes,
      };
    }
  }
  return null;
}

function existingSetEntry(id, label, category, source, assetId) {
  const maps = {};
  let bytes = 0;
  for (const key of ['diff', 'nor', 'rough', 'ao', 'metal']) {
    const f = `${id}_${key}.jpg`;
    const p = path.join(texDir, f);
    if (isValidJpeg(p)) {
      maps[key] = f;
      bytes += fs.statSync(p).size;
    }
  }
  if (!maps.diff || !maps.nor) return null;
  return { id, label, category, source, assetId, license: 'CC0-1.0', maps, bytes };
}

async function syncAmbientCg() {
  console.log('[2/2] Downloading 20 essential ambientCG CC0 1K-JPG texture sets...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'niu-acg-'));
  const entries = [];
  let okCount = 0;
  let fallbackCount = 0;
  try {
    for (const spec of AMBIENTCG_SPECS) {
      try {
        process.stdout.write(`  - ${spec.id} (${spec.category})... `);
        const res = await downloadAmbientCgSet(spec, tmpRoot);
        if (res) {
          entries.push(res);
          okCount++;
          console.log(`OK ${res.assetId} [${Object.keys(res.maps).join(',')}] (${(res.bytes / 1024).toFixed(0)} KB)`);
        } else {
          const fb = existingSetEntry(spec.id, spec.label, spec.category, 'polyhaven', spec.id);
          if (fb) {
            entries.push(fb);
            fallbackCount++;
            console.log(`FALLBACK kept existing (${(fb.bytes / 1024).toFixed(0)} KB)`);
          } else {
            console.log('SKIP (no match)');
          }
        }
      } catch (err) {
        const fb = existingSetEntry(spec.id, spec.label, spec.category, 'polyhaven', spec.id);
        if (fb) {
          entries.push(fb);
          fallbackCount++;
          console.log(`WARN ${err.message} -> kept existing`);
        } else {
          console.log(`FAIL ${err.message}`);
        }
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  for (const kp of KEPT_POLYHAVEN) {
    const e = existingSetEntry(kp.id, kp.label, kp.category, kp.source, kp.assetId);
    if (e) entries.push(e);
  }

  const totalBytes = entries.reduce((s, e) => s + e.bytes, 0);
  const manifest = {
    source: 'ambientCG (CC0 1.0) + Poly Haven (CC0 1.0)',
    license: 'CC0-1.0',
    updatedAt: new Date().toISOString(),
    count: entries.length,
    totalBytes,
    textures: entries,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(
    `  Done: ${okCount}/${AMBIENTCG_SPECS.length} ambientCG downloaded, ${fallbackCount} kept, ${entries.length} total sets in manifest.json (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`
  );
  return { okCount, fallbackCount, total: entries.length };
}

(async () => {
  await syncPhysicallyBased();
  const stats = await syncAmbientCg();
  if (stats.total < 20) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
