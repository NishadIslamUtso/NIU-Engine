import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'frontend', 'public', 'assets', '3d');
const manifestPath = path.join(outDir, 'manifest.json');

// Upgrades stylized Quaternius props/flora/barrel to genuine Poly Haven CC0 1K photogrammetry GLBs.
// Packs each glTF + .bin + 1K textures into a self-contained binary .glb so Godot imports cleanly.
// Note: raw Poly Haven full tree scans (tree_small_02 = 95 MB, island_tree_01 = 63 MB) exceed laptop
// 4 GB VRAM budgets when instanced across a village, so oak trees stay lightweight Quaternius CC0.
const UPGRADES = [
  ['barrel.glb', 'Barrel_01', 'prop', 1.0, 'Wooden Barrel (Photogrammetry)'],
  ['crate.glb', 'wooden_crate_01', 'prop', 0.85, 'Wooden Crate (Photogrammetry)'],
  ['bench.glb', 'painted_wooden_bench', 'prop', 0.9, 'Wooden Bench (Photogrammetry)'],
  ['rat.glb', 'street_rat', 'animal', 0.35, 'Rat (Photogrammetry)'],
  ['bush.glb', 'shrub_01', 'flora', 1.6, 'Shrub (Photogrammetry)'],
];

async function fetchBuf(url, retries = 4) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'NIU-Engine/1.0' },
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 900 * attempt));
    }
  }
}

async function fetchJson(url) {
  return JSON.parse((await fetchBuf(url)).toString('utf8'));
}

function padTo4(buf, fillByte = 0) {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem, fillByte)]);
}

function packGlb(gltfObj, binBuf) {
  const jsonBuf = padTo4(Buffer.from(JSON.stringify(gltfObj), 'utf8'), 0x20);
  const paddedBin = padTo4(binBuf, 0x00);
  const totalLen = 12 + 8 + jsonBuf.length + 8 + paddedBin.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(out, 20);
  const binOff = 20 + jsonBuf.length;
  out.writeUInt32LE(paddedBin.length, binOff);
  out.writeUInt32LE(0x004e4942, binOff + 4);
  paddedBin.copy(out, binOff + 8);
  return out;
}

async function upgradeOne([localFile, phId, category, targetHeightM, label]) {
  const dest = path.join(outDir, localFile);
  const baseGltfDir = `https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/${phId}`;
  const baseJpgDir = `https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/${phId}`;
  const gltf = await fetchJson(`${baseGltfDir}/${phId}_1k.gltf`);
  const binUri = gltf.buffers?.[0]?.uri;
  if (!binUri) throw new Error(`No buffers[0].uri in ${phId}`);
  const binBuf = await fetchBuf(`${baseGltfDir}/${binUri}`);
  const chunks = [padTo4(binBuf, 0)];
  let offset = chunks[0].length;
  gltf.bufferViews = gltf.bufferViews || [];
  delete gltf.buffers[0].uri;

  let embeddedImages = 0;
  if (Array.isArray(gltf.images)) {
    for (const img of gltf.images) {
      if (!img.uri) continue;
      let rawImg = null;
      const baseName = path.basename(img.uri);
      for (const candidate of [
        `${baseGltfDir}/${img.uri}`,
        `${baseJpgDir}/${baseName}`,
        `${baseGltfDir}/textures/${baseName}`,
      ]) {
        try {
          rawImg = await fetchBuf(candidate, 2);
          break;
        } catch { /* try next */ }
      }
      if (!rawImg) {
        console.warn(`  [warn] missing texture ${img.uri} in ${phId}`);
        continue;
      }
      const isPng = img.uri.toLowerCase().endsWith('.png');
      const bvIdx = gltf.bufferViews.length;
      gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: rawImg.length });
      const padded = padTo4(rawImg, 0);
      chunks.push(padded);
      offset += padded.length;
      img.bufferView = bvIdx;
      img.mimeType = isPng ? 'image/png' : 'image/jpeg';
      delete img.uri;
      embeddedImages++;
    }
  }

  const totalBin = Buffer.concat(chunks);
  gltf.buffers[0].byteLength = totalBin.length;
  const glbBuf = packGlb(gltf, totalBin);
  if (glbBuf.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error(`Invalid packed GLB header for ${localFile}`);
  }
  fs.writeFileSync(dest, glbBuf);
  console.log(`  OK ${localFile} <- polyhaven:${phId} (${(glbBuf.length / 1024 / 1024).toFixed(2)} MB, ${embeddedImages} embedded textures)`);
  return {
    file: localFile,
    source: `polyhaven:${phId}`,
    category,
    targetHeightM,
    label,
    bytes: glbBuf.length,
    provider: 'Poly Haven (CC0 1.0)',
  };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const results = [];
  for (const item of UPGRADES) {
    try {
      results.push(await upgradeOne(item));
    } catch (err) {
      console.error(`  FAIL ${item[0]} <- polyhaven:${item[1]}: ${err.message}`);
    }
  }

  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const byFile = new Map(manifest.assets.map((a) => [a.file, a]));
    for (const r of results) byFile.set(r.file, r);
    manifest.assets = Array.from(byFile.values());
    manifest.count = manifest.assets.length;
    manifest.total_model_bytes = manifest.assets.reduce((s, a) => s + (a.bytes || 0), 0);
    manifest.total_bytes = manifest.total_model_bytes + (manifest.total_texture_bytes || 0);
    manifest.downloaded_at = new Date().toISOString();
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  }
  console.log(`UPGRADE DONE: ${results.length}/${UPGRADES.length} upgraded`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
