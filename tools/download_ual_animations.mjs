import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'frontend', 'public', 'assets', '3d');
const manifestPath = path.join(outDir, 'manifest.json');
const BASE = 'https://raw.githubusercontent.com/J-Ponzo/gltf-universal-animation-library/main/glTF/';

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

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const gltfRes = await fetch(BASE + 'AnimationLibrary_Godot_Standard.gltf', { signal: AbortSignal.timeout(45000) });
  if (!gltfRes.ok) throw new Error(`HTTP ${gltfRes.status} for UAL gltf`);
  const gltf = JSON.parse(await gltfRes.text());

  const binRes = await fetch(BASE + 'AnimationLibrary_Godot_Standard.bin', { signal: AbortSignal.timeout(45000) });
  if (!binRes.ok) throw new Error(`HTTP ${binRes.status} for UAL bin`);
  const binBuf = Buffer.from(await binRes.arrayBuffer());

  if (Array.isArray(gltf.buffers) && gltf.buffers.length > 0) {
    delete gltf.buffers[0].uri;
    gltf.buffers[0].byteLength = binBuf.length;
  }
  const glb = packGlb(gltf, binBuf);
  const dest = path.join(outDir, 'ual_godot_standard.glb');
  fs.writeFileSync(dest, glb);

  const animCount = Array.isArray(gltf.animations) ? gltf.animations.length : 0;
  console.log(`OK ual_godot_standard.glb (${(glb.length / 1024 / 1024).toFixed(2)} MB, ${animCount} real CC0 animations)`);

  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const byFile = new Map((manifest.assets || []).map((a) => [a.file, a]));
    byFile.set('ual_godot_standard.glb', {
      file: 'ual_godot_standard.glb',
      source: 'github:J-Ponzo/gltf-universal-animation-library (Quaternius CC0)',
      category: 'animation',
      targetHeightM: 1.75,
      label: `Universal Animation Library (${animCount} clips)`,
      bytes: glb.length,
      provider: 'Quaternius (CC0 1.0)',
    });
    manifest.assets = Array.from(byFile.values());
    manifest.count = manifest.assets.length;
    manifest.total_model_bytes = manifest.assets.reduce((s, a) => s + (a.bytes || 0), 0);
    manifest.total_bytes = manifest.total_model_bytes + (manifest.total_texture_bytes || 0);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  }
}

main().catch((err) => {
  console.error('UAL_DOWNLOAD_FAILED:', err.message);
  process.exit(1);
});
