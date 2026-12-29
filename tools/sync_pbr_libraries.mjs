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
  if (fs.existsSync(dataPbPath) && fs.existsSync(publicPbPath)) {
    const existing = JSON.parse(fs.readFileSync(dataPbPath, 'utf8'));
    if (Array.isArray(existing?.materials) && existing.materials.length >= 120) {
      console.log(
        `[1/2] physicallybased.info already synced: ${existing.materials.length} materials, ${existing.lightsources?.length ?? 0} lightsources, ${existing.cameras?.length ?? 0} cameras`
      );
      return existing;
    }
  }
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
    `  Saved ${db.materials.length} materials, ${db.lightsources.length} lightsources, ${db.cameras.length} cameras`
  );
  return db;
}

// ---------------------------------------------------------------------------
// PART B — 27 DISTINCT ambientCG CC0 1K-JPG sets (+ 3 Poly Haven = 30 total)
// Enforces zero duplicate assetIds and extracts _disp.jpg for true POM relief!
// ---------------------------------------------------------------------------
const AMBIENTCG_SPECS = [
  // Terrain & Nature (10)
  { id: 'grass', label: 'Meadow Grass', category: 'terrain', ids: ['Grass005', 'Grass004'], queries: ['Grass'] },
  { id: 'dirt', label: 'Dry Earth & Soil', category: 'terrain', ids: ['Ground037', 'Ground048', 'Ground068'], queries: ['Ground dirt', 'Ground dry'] },
  { id: 'mud', label: 'Wet Dark Mud', category: 'terrain', ids: ['Ground109', 'Ground080'], queries: ['Mud', 'Wet ground'] },
  { id: 'rock', label: 'Natural Rock', category: 'terrain', ids: ['Rock064', 'Rock035'], queries: ['Rock'] },
  { id: 'sand', label: 'Coastal Sand', category: 'terrain', ids: ['Ground054', 'Ground079'], queries: ['Sand'] },
  { id: 'snow', label: 'Wind-Sculpted Snow', category: 'terrain', ids: ['Snow015', 'Snow014'], queries: ['Snow'] },
  { id: 'gravel', label: 'River Gravel', category: 'terrain', ids: ['Gravel043', 'Gravel040'], queries: ['Gravel'] },
  { id: 'moss', label: 'Lush Forest Moss', category: 'nature', ids: ['Moss002', 'Moss003', 'Moss001'], queries: ['Moss'] },
  { id: 'ice', label: 'Glacial Ice', category: 'nature', ids: ['Ice003', 'Ice004', 'Ice002'], queries: ['Ice'] },
  { id: 'foliage', label: 'Ground Foliage & Leaves', category: 'nature', ids: ['Ground068', 'LeafSet019', 'Ground059'], queries: ['Leaves', 'Foliage'] },
  // Architecture & Village (10)
  { id: 'cobble', label: 'Medieval Cobblestone', category: 'architecture', ids: ['PavingStones138', 'PavingStones070', 'PavingStones131'], queries: ['Paving stones', 'Cobblestone'] },
  { id: 'bricks', label: 'Clay Bricks', category: 'architecture', ids: ['Bricks113A', 'Bricks075A'], queries: ['Bricks'] },
  { id: 'concrete', label: 'Poured Concrete', category: 'architecture', ids: ['Concrete049', 'Concrete048'], queries: ['Concrete'] },
  { id: 'plaster', label: 'Wall Plaster', category: 'architecture', ids: ['Plaster001', 'Plaster002'], queries: ['Plaster', 'Stucco'] },
  { id: 'wood', label: 'Timber Planks', category: 'architecture', ids: ['WoodFloor064', 'Wood094', 'WoodPlanks005'], queries: ['Wood planks', 'Wood'] },
  { id: 'painted_wood', label: 'Painted Timber', category: 'architecture', ids: ['PaintedWood009C', 'PaintedWood007B'], queries: ['Painted wood'] },
  { id: 'rooftiles', label: 'Clay Roof Tiles', category: 'architecture', ids: ['RoofingTiles013A', 'RoofingTiles012A'], queries: ['Roofing tiles', 'Tiles'] },
  { id: 'marble', label: 'Polished Marble', category: 'architecture', ids: ['Marble012', 'Marble006'], queries: ['Marble'] },
  { id: 'asphalt', label: 'Paved Asphalt', category: 'architecture', ids: ['Asphalt031', 'Asphalt025C', 'Asphalt033'], queries: ['Asphalt'] },
  { id: 'tiles', label: 'Ceramic Floor Tiles', category: 'architecture', ids: ['Tiles133A', 'Tiles107', 'Tiles141'], queries: ['Ceramic tiles', 'Tiles'] },
  // Craft, Metals, Organic & Props (7)
  { id: 'bark', label: 'Tree Bark', category: 'nature', ids: ['Bark016', 'Bark014'], queries: ['Bark'] },
  { id: 'fabric', label: 'Woven Fabric', category: 'fabric', ids: ['Fabric086', 'Fabric061'], queries: ['Fabric'] },
  { id: 'leather', label: 'Tanned Leather', category: 'fabric', ids: ['Leather037', 'Leather034D'], queries: ['Leather'] },
  { id: 'thatch', label: 'Woven Thatch / Wicker', category: 'fabric', ids: ['ThatchedRoof001A', 'Wicker010A', 'Wicker004'], queries: ['Thatch', 'Wicker', 'Straw'] },
  { id: 'metal', label: 'Brushed Iron / Steel', category: 'metal', ids: ['Metal064', 'Metal032'], queries: ['Metal'] },
  { id: 'rust', label: 'Rusted Iron', category: 'metal', ids: ['Rust009', 'Rust004'], queries: ['Rust'] },
  { id: 'copper_metal', label: 'Aged Copper / Bronze', category: 'metal', ids: ['Metal048C', 'Metal038', 'Metal034'], queries: ['Copper', 'Bronze', 'Metal plate'] },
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
    disp: pick(/_Displacement\.(jpg|jpeg)$/i),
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

function existingSetEntry(id, label, category, source, assetId) {
  const maps = {};
  let bytes = 0;
  for (const key of ['diff', 'nor', 'rough', 'ao', 'metal', 'disp']) {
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

async function tryDownloadAssetId(assetId, spec, tmpRoot) {
  const apiUrl = `https://ambientcg.com/api/v2/full_json?id=${encodeURIComponent(assetId)}&include=downloadData`;
  const data = await fetchJson(apiUrl);
  const asset = data?.foundAssets?.[0];
  if (!asset) return null;
  const dl = asset.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads?.find(
    (x) => x.attribute === '1K-JPG'
  );
  if (!dl?.downloadLink) return null;

  const zipPath = path.join(tmpRoot, `${spec.id}.zip`);
  const exDir = path.join(tmpRoot, `${spec.id}_${assetId}`);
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
      assetId: asset.assetId,
      license: 'CC0-1.0',
      maps: saved,
      bytes,
    };
  }
  return null;
}

async function downloadAmbientCgSet(spec, tmpRoot, usedIds) {
  // 1) Try curated distinct asset IDs first
  for (const id of spec.ids || []) {
    if (usedIds.has(id)) continue;
    try {
      const res = await tryDownloadAssetId(id, spec, tmpRoot);
      if (res) return res;
    } catch { /* try next candidate */ }
  }
  // 2) Fallback search avoiding already-used IDs
  for (const q of spec.queries || []) {
    try {
      const apiUrl = `https://ambientcg.com/api/v2/full_json?q=${encodeURIComponent(q)}&type=Material&sort=Popular&limit=8&include=downloadData`;
      const data = await fetchJson(apiUrl);
      const candidates = (data?.foundAssets || []).filter(
        (a) => a.assetId && !usedIds.has(a.assetId) && !/Christmas|Ornament|Fabric087/i.test(a.assetId)
      );
      for (const cand of candidates.slice(0, 3)) {
        const res = await tryDownloadAssetId(cand.assetId, spec, tmpRoot);
        if (res) return res;
      }
    } catch { /* continue */ }
  }
  return null;
}

async function syncAmbientCg() {
  let prevManifest = [];
  if (fs.existsSync(manifestPath)) {
    try { prevManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).textures || []; } catch {}
  }
  const prevById = new Map(prevManifest.map((e) => [e.id, e]));
  const usedIds = new Set();
  const entries = [];
  let downloaded = 0;
  let kept = 0;

  console.log(`[2/2] Syncing ${AMBIENTCG_SPECS.length} DISTINCT ambientCG CC0 1K-JPG texture sets...`);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'niu-acg20-'));
  try {
    for (const spec of AMBIENTCG_SPECS) {
      const prev = prevById.get(spec.id);
      const isForceRefresh =
        spec.id === 'cobble' && prev?.assetId === 'PavingStones151';
      // Reuse existing ONLY if distinct, not flagged for upgrade, and already has _disp.jpg
      if (
        prev &&
        !isForceRefresh &&
        prev.source === 'ambientCG' &&
        prev.assetId &&
        !usedIds.has(prev.assetId) &&
        prev.maps?.disp &&
        isValidJpeg(path.join(texDir, prev.maps.disp))
      ) {
        usedIds.add(prev.assetId);
        entries.push(prev);
        kept++;
        console.log(`  - ${spec.id.padEnd(13)} REUSE ${prev.assetId} [${Object.keys(prev.maps).join(',')}]`);
        continue;
      }

      process.stdout.write(`  - ${spec.id.padEnd(13)} `);
      const res = await downloadAmbientCgSet(spec, tmpRoot, usedIds);
      if (res) {
        usedIds.add(res.assetId);
        entries.push(res);
        downloaded++;
        console.log(`OK ${res.assetId} [${Object.keys(res.maps).join(',')}] (${(res.bytes / 1024).toFixed(0)} KB)`);
      } else {
        const fb = existingSetEntry(spec.id, spec.label, spec.category, prev?.source ?? 'polyhaven', prev?.assetId ?? spec.id);
        if (fb) {
          entries.push(fb);
          kept++;
          console.log(`FALLBACK kept ${fb.assetId}`);
        } else {
          console.log('SKIP');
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

  const seenAssets = new Set();
  const dupes = [];
  for (const e of entries) {
    const k = `${e.source}:${e.assetId}`;
    if (seenAssets.has(k)) dupes.push(`${e.id}=${k}`);
    seenAssets.add(k);
  }

  const totalBytes = entries.reduce((s, e) => s + e.bytes, 0);
  const manifest = {
    source: 'ambientCG (CC0 1.0) + Poly Haven (CC0 1.0)',
    license: 'CC0-1.0',
    updatedAt: new Date().toISOString(),
    count: entries.length,
    duplicates: dupes,
    totalBytes,
    textures: entries,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(
    `  Done: ${downloaded} downloaded, ${kept} reused/kept, ${entries.length} total sets, duplicates=${dupes.length} (${dupes.join(', ') || 'none'}) (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`
  );
  return { count: entries.length, dupes };
}

(async () => {
  await syncPhysicallyBased();
  const stats = await syncAmbientCg();
  if (stats.count < 26 || stats.dupes.length > 0) {
    console.warn('WARNING: count or duplicates check flagged:', stats);
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
