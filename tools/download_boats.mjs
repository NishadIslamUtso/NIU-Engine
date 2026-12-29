import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'frontend', 'public', 'assets', '3d');
const manifestPath = path.join(outDir, 'manifest.json');
const BASE = 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/ships_pack/';

const ITEMS = [
  ['boat.glb', 'Boat.glb', 'prop', 1.65, 'Wooden Rowboat'],
  ['barge.glb', 'Viking_boat.glb', 'prop', 2.6, 'River Barge / Longboat'],
  ['sailboat.glb', 'BoatWSail.glb', 'prop', 4.5, 'Sailing Boat'],
];

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : { assets: [] };
  const byFile = new Map((manifest.assets || []).map((a) => [a.file, a]));

  for (const [local, remote, cat, h, label] of ITEMS) {
    const res = await fetch(BASE + remote, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${remote}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.subarray(0, 4).toString('ascii') !== 'glTF') {
      throw new Error(`Invalid GLB header for ${remote}`);
    }
    fs.writeFileSync(path.join(outDir, local), buf);
    byFile.set(local, {
      file: local,
      source: `quaternius:ships_pack/${remote}`,
      category: cat,
      targetHeightM: h,
      label,
      bytes: buf.length,
      provider: 'Quaternius (CC0 1.0)',
    });
    console.log(`OK ${local} (${(buf.length / 1024).toFixed(1)} KB)`);
  }

  manifest.assets = Array.from(byFile.values());
  manifest.count = manifest.assets.length;
  manifest.total_model_bytes = manifest.assets.reduce((s, a) => s + (a.bytes || 0), 0);
  manifest.total_bytes = manifest.total_model_bytes + (manifest.total_texture_bytes || 0);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
