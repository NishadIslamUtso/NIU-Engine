import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'frontend', 'public', 'assets', '3d');
const texDir = path.join(rootDir, 'frontend', 'public', 'assets', 'textures');

const QUAT_BASE_URL = 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/';

// 13 Photorealistic 1K CC0 PBR Texture Sets from Poly Haven
// [localName, polyHavenId]
const PBR_TEXTURES = [
  ['grass', 'forrest_ground_01'],
  ['dirt', 'aerial_ground_rock'],
  ['mud', 'brown_mud_02'],
  ['rock', 'coast_land_rocks_01'],
  ['sand', 'coast_sand_01'],
  ['clay', 'clay_floor_001'],
  ['cobble', 'cobblestone_floor_01'],
  ['gravel', 'bicolour_gravel'],
  ['farmland', 'brown_mud_dry'],
  ['wood', 'wood_planks'],
  ['plaster', 'clay_plaster'],
  ['rooftiles', 'clay_roof_tiles'],
  ['stonewall', 'medieval_blocks_05'],
];

// Photorealistic 1K CC0 3D-Scanned Models from Poly Haven (packed directly into self-contained .glb)
// [localFile, polyHavenModelId, category, targetHeightM, label]
const POLYHAVEN_MODELS = [
  ['tree_pine.glb', 'pine_tree_01', 'flora', 12.5, 'Pine Tree (Photogrammetry)'],
  ['tree_willow.glb', 'jacaranda_tree', 'flora', 10.5, 'Canopy Tree (Photogrammetry)'],
  ['tree_birch.glb', 'fir_tree_01', 'flora', 11.5, 'Fir Tree (Photogrammetry)'],
  ['bush_berries.glb', 'fir_sapling_medium', 'flora', 1.7, 'Young Fir / Shrub'],
  ['fern.glb', 'fern_02', 'flora', 0.85, 'Forest Fern'],
  ['grass_tuft.glb', 'grass_medium_01', 'flora', 0.55, 'Grass Tuft'],
  ['flowers.glb', 'flower_gazania', 'flora', 0.45, 'Wildflowers'],
  ['rock.glb', 'boulder_01', 'prop', 2.1, 'Scanned Boulder'],
  ['rock_moss.glb', 'rock_moss_set_01', 'prop', 1.6, 'Mossy Rock'],
  ['wood_log.glb', 'dead_tree_trunk', 'prop', 1.1, 'Dead Tree Trunk'],
  ['barrel.glb', 'Barrel_01', 'prop', 1.0, 'Wooden Barrel (PBR)'],
  ['wardrobe.glb', 'GothicCabinet_01', 'prop', 2.05, 'Wooden Wardrobe (PBR)'],
  ['table.glb', 'WoodenTable_01', 'prop', 0.85, 'Wooden Table (PBR)'],
  ['bed.glb', 'GothicBed_01', 'prop', 1.35, 'Timber Bed (PBR)'],
  ['chair.glb', 'WoodenChair_01', 'prop', 0.95, 'Wooden Chair (PBR)'],
  ['lantern.glb', 'Lantern_01', 'prop', 0.65, 'Village Lantern (PBR)'],
  ['stove.glb', 'barrel_stove', 'prop', 1.25, 'Hearth Stove (PBR)'],
  ['pot.glb', 'ceramic_pot', 'prop', 0.55, 'Ceramic Pot (PBR)'],
];

// Quaternius CC0 village buildings, props, rigged humans & animated animals
// (Photogrammetry replacements above override matching filenames.)
const QUATERNIUS_ASSETS = [
  ['house_1.glb', 'medieval_village_pack/House_1.glb', 'building', 7.5, 'Timber House 1'],
  ['house_2.glb', 'medieval_village_pack/House_2.glb', 'building', 7.8, 'Timber House 2'],
  ['house_3.glb', 'medieval_village_pack/House_3.glb', 'building', 8.2, 'Timber House 3'],
  ['house_4.glb', 'medieval_village_pack/House_4.glb', 'building', 7.2, 'Timber House 4'],
  ['hut.glb', 'real_time_strategy_pack/Houses_FirstAge_1_Level1.glb', 'building', 5.0, 'Rural Hut'],
  ['cottage.glb', 'real_time_strategy_pack/Houses_FirstAge_2_Level2.glb', 'building', 6.4, 'Village Cottage'],
  ['hall.glb', 'real_time_strategy_pack/Barracks_FirstAge_Level2.glb', 'building', 9.5, 'Town Hall'],
  ['school.glb', 'medieval_village_pack/Bell_Tower.glb', 'building', 12.0, 'School / Bell Tower'],
  ['clinic.glb', 'real_time_strategy_pack/Houses_SecondAge_2_Level2.glb', 'building', 7.6, 'Clinic'],
  ['inn.glb', 'medieval_village_pack/Inn.glb', 'building', 9.2, 'Inn / Bakery'],
  ['smithy.glb', 'medieval_village_pack/Blacksmith.glb', 'building', 7.0, 'Smithy / Workshop'],
  ['mill.glb', 'medieval_village_pack/Mill.glb', 'building', 12.5, 'Windmill / Mill'],
  ['lumbermill.glb', 'medieval_village_pack/Sawmill.glb', 'building', 7.5, 'Lumbermill'],
  ['barn.glb', 'medieval_village_pack/Stable.glb', 'building', 6.8, 'Barn / Stable'],
  ['shrine.glb', 'medieval_village_pack/Gazebo.glb', 'building', 6.2, 'Shrine / Gazebo'],
  ['market.glb', 'real_time_strategy_pack/Market_FirstAge_Level1.glb', 'building', 6.8, 'Grand Market'],
  ['market_stall_1.glb', 'medieval_village_pack/MarketStand_1.glb', 'prop', 3.4, 'Market Stall 1'],
  ['market_stall_2.glb', 'medieval_village_pack/MarketStand_2.glb', 'prop', 3.4, 'Market Stall 2'],
  ['farm_plot.glb', 'real_time_strategy_pack/Farm_FirstAge_Level1_Wheat.glb', 'building', 4.5, 'Farm Plot'],
  ['dock.glb', 'real_time_strategy_pack/Dock_FirstAge.glb', 'building', 5.2, 'Fishing Dock'],
  ['watchtower.glb', 'real_time_strategy_pack/Archery_FirstAge_Level1.glb', 'building', 9.8, 'Watchtower'],
  ['well.glb', 'medieval_village_pack/Well.glb', 'prop', 3.2, 'Village Well'],
  ['fence.glb', 'medieval_village_pack/Fence.glb', 'prop', 1.4, 'Timber Fence'],
  ['cart.glb', 'medieval_village_pack/Cart.glb', 'prop', 1.9, 'Hand Cart'],
  ['crate.glb', 'medieval_village_pack/Crate.glb', 'prop', 0.9, 'Wooden Crate'],
  ['hay.glb', 'medieval_village_pack/Hay.glb', 'prop', 1.3, 'Hay Bale'],
  ['bench.glb', 'medieval_village_pack/Bench_1.glb', 'prop', 0.9, 'Timber Bench'],
  ['bonfire.glb', 'medieval_village_pack/Bonfire_Lit.glb', 'prop', 1.2, 'Hearth / Bonfire'],

  // Humans (rigged)
  ['human_farmer.glb', 'modular_men/Farmer.glb', 'human', 1.78, 'Farmer'],
  ['human_worker.glb', 'modular_men/Worker.glb', 'human', 1.80, 'Worker / Builder'],
  ['human_casual.glb', 'modular_men/Casual.glb', 'human', 1.76, 'Villager (Man)'],
  ['human_adventurer.glb', 'modular_men/Adventurer.glb', 'human', 1.80, 'Trader / Scout'],
  ['human_woman_medieval.glb', 'modular_women/Medieval.glb', 'human', 1.66, 'Villager (Woman)'],
  ['human_woman_worker.glb', 'modular_women/Worker.glb', 'human', 1.67, 'Artisan (Woman)'],
  ['human_woman_casual.glb', 'modular_women/Casual.glb', 'human', 1.65, 'Herbalist / Cook'],
  ['human_woman_formal.glb', 'modular_women/Formal.glb', 'human', 1.68, 'Elder / Scholar'],

  // Animals, Livestock, Wildlife, Pests, Fish (rigged + animated)
  ['cow.glb', 'animals_pack/Cow.glb', 'animal', 1.55, 'Cow'],
  ['bull.glb', 'animals_pack/Bull.glb', 'animal', 1.65, 'Bull'],
  ['horse.glb', 'animals_pack/Horse.glb', 'animal', 1.85, 'Horse'],
  ['donkey.glb', 'animals_pack/Donkey.glb', 'animal', 1.35, 'Donkey'],
  ['dog.glb', 'animals_pack/Husky.glb', 'animal', 0.85, 'Dog (Husky)'],
  ['dog_shiba.glb', 'animals_pack/ShibaInu.glb', 'animal', 0.65, 'Dog (Shiba)'],
  ['fox.glb', 'animals_pack/Fox.glb', 'animal', 0.60, 'Fox'],
  ['wolf.glb', 'animals_pack/Wolf.glb', 'animal', 0.95, 'Wolf / Predator'],
  ['deer.glb', 'animals_pack/Deer.glb', 'animal', 1.75, 'Deer / Grazer'],
  ['sheep.glb', 'animals_pack/Alpaca.glb', 'animal', 1.30, 'Sheep / Flock'],
  ['fish.glb', 'fish_pack/Fish1.glb', 'fish', 0.45, 'River Fish'],
  ['fish_2.glb', 'fish_pack/Fish2.glb', 'fish', 0.55, 'Bay Fish'],
  ['rat.glb', 'easy_enemies_pack/Rat.glb', 'animal', 0.35, 'Rat'],
  ['snake.glb', 'easy_enemies_pack/Snake.glb', 'animal', 0.55, 'Snake'],
  ['frog.glb', 'easy_enemies_pack/Frog.glb', 'animal', 0.30, 'Frog'],

  // Crops & flora kept from Quaternius
  ['tree_oak.glb', 'nature_pack/CommonTree_1.glb', 'flora', 10.5, 'Oak Tree'],
  ['tree_oak_2.glb', 'nature_pack/CommonTree_2.glb', 'flora', 9.5, 'Broadleaf Tree'],
  ['bush.glb', 'nature_pack/Bush_1.glb', 'flora', 1.6, 'Shrub'],
  ['tree_palm.glb', 'nature_pack/PalmTree_1.glb', 'flora', 9.5, 'Palm Tree'],
  ['wheat.glb', 'nature_pack/Wheat.glb', 'flora', 1.1, 'Wheat / Crops'],
  ['mushroom.glb', 'crops_pack/Mushroom_1.glb', 'flora', 0.45, 'Fungi / Mushroom'],
];

async function fetchBuf(url, retries = 5) {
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

async function fetchJson(url, retries = 3) {
  const buf = await fetchBuf(url, retries);
  return JSON.parse(buf.toString('utf8'));
}

function padTo4(buf, fillByte = 0) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, fillByte)]);
}

function packGlb(gltfObj, binBuf) {
  const jsonBuf = padTo4(Buffer.from(JSON.stringify(gltfObj), 'utf8'), 0x20);
  const paddedBin = padTo4(binBuf, 0x00);
  const totalLen = 12 + 8 + jsonBuf.length + 8 + paddedBin.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0); // 'glTF'
  out.writeUInt32LE(2, 4);          // version 2
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonBuf.copy(out, 20);
  const binOff = 20 + jsonBuf.length;
  out.writeUInt32LE(paddedBin.length, binOff);
  out.writeUInt32LE(0x004e4942, binOff + 4); // 'BIN\0'
  paddedBin.copy(out, binOff + 8);
  return out;
}

async function downloadPolyHavenTexture([localName, phId]) {
  const diffDest = path.join(texDir, `${localName}_diff.jpg`);
  const norDest = path.join(texDir, `${localName}_nor.jpg`);
  const roughDest = path.join(texDir, `${localName}_rough.jpg`);
  if (fs.existsSync(diffDest) && fs.existsSync(norDest) && fs.existsSync(roughDest)) {
    const files = [`${localName}_diff.jpg`, `${localName}_nor.jpg`, `${localName}_rough.jpg`];
    const bytes = files.reduce((s, f) => s + fs.statSync(path.join(texDir, f)).size, 0);
    return { name: localName, source: `polyhaven:${phId}`, files, bytes };
  }
  const meta = await fetchJson(`https://api.polyhaven.com/files/${phId}`);
  const diffUrl = meta.Diffuse?.['1k']?.jpg?.url;
  const norUrl = meta.nor_gl?.['1k']?.jpg?.url;
  const roughUrl = meta.Rough?.['1k']?.jpg?.url ?? meta.arm?.['1k']?.jpg?.url;
  if (!diffUrl || !norUrl) {
    throw new Error(`Missing 1k Diffuse/nor_gl for Poly Haven texture ${phId}`);
  }
  const downloads = [
    [path.join(texDir, `${localName}_diff.jpg`), diffUrl],
    [path.join(texDir, `${localName}_nor.jpg`), norUrl],
  ];
  if (roughUrl) downloads.push([path.join(texDir, `${localName}_rough.jpg`), roughUrl]);

  let bytes = 0;
  for (const [dest, url] of downloads) {
    if (fs.existsSync(dest) && fs.statSync(dest).size > 2048) {
      bytes += fs.statSync(dest).size;
      continue;
    }
    const buf = await fetchBuf(url);
    fs.writeFileSync(dest, buf);
    bytes += buf.length;
  }
  return { name: localName, source: `polyhaven:${phId}`, files: downloads.map(([d]) => path.basename(d)), bytes };
}

async function downloadPolyHavenModelAsGlb([localFile, phId, category, targetHeightM, label]) {
  const dest = path.join(outDir, localFile);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 50_000) {
    const b = fs.readFileSync(dest);
    if (b.subarray(0, 4).toString('ascii') === 'glTF') {
      return { file: localFile, source: `polyhaven:${phId}`, category, targetHeightM, label, bytes: b.length, provider: 'Poly Haven (CC0 1.0)' };
    }
  }
  // Fetch directly from dl.polyhaven.org CDN (fast, bypasses throttled api.polyhaven.com)
  const baseGltfDir = `https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/${phId}`;
  const baseJpgDir = `https://dl.polyhaven.org/file/ph-assets/Models/jpg/1k/${phId}`;
  const gltf = await fetchJson(`${baseGltfDir}/${phId}_1k.gltf`);

  // Locate main .bin buffer
  const binUri = gltf.buffers?.[0]?.uri;
  if (!binUri) throw new Error(`No buffers[0].uri in ${phId}`);
  const binBuf = await fetchBuf(`${baseGltfDir}/${binUri}`);
  const chunks = [padTo4(binBuf, 0)];
  let offset = chunks[0].length;

  gltf.bufferViews = gltf.bufferViews || [];
  gltf.buffers[0].byteLength = offset;
  delete gltf.buffers[0].uri;

  // Embed every referenced image directly into the GLB binary chunk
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
        } catch { /* try next candidate */ }
      }
      if (!rawImg) {
        console.warn(`  [warn] missing texture ${img.uri} in ${phId}`);
        continue;
      }
      const isPng = img.uri.toLowerCase().endsWith('.png');
      const bvIdx = gltf.bufferViews.length;
      gltf.bufferViews.push({
        buffer: 0,
        byteOffset: offset,
        byteLength: rawImg.length,
      });
      const padded = padTo4(rawImg, 0);
      chunks.push(padded);
      offset += padded.length;
      img.bufferView = bvIdx;
      img.mimeType = isPng ? 'image/png' : 'image/jpeg';
      delete img.uri;
    }
  }

  const totalBin = Buffer.concat(chunks);
  gltf.buffers[0].byteLength = totalBin.length;
  const glbBuf = packGlb(gltf, totalBin);
  if (glbBuf.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error(`Invalid packed GLB header for ${localFile}`);
  }
  fs.writeFileSync(dest, glbBuf);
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

async function downloadQuaterniusModel([localFile, remotePath, category, targetHeightM, label]) {
  const dest = path.join(outDir, localFile);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
    const buf = fs.readFileSync(dest);
    if (buf.subarray(0, 4).toString('ascii') === 'glTF') {
      return {
        file: localFile,
        source: `quaternius:${remotePath}`,
        category,
        targetHeightM,
        label,
        bytes: buf.length,
        provider: 'Quaternius (CC0 1.0)',
      };
    }
  }
  const buf = await fetchBuf(QUAT_BASE_URL + remotePath);
  if (buf.length < 1024 || buf.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error(`Invalid GLB for ${localFile}`);
  }
  fs.writeFileSync(dest, buf);
  return {
    file: localFile,
    source: `quaternius:${remotePath}`,
    category,
    targetHeightM,
    label,
    bytes: buf.length,
    provider: 'Quaternius (CC0 1.0)',
  };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(texDir, { recursive: true });

  console.log('1/3 Downloading 13 Poly Haven 1K CC0 PBR texture sets...');
  const texEntries = [];
  for (let i = 0; i < PBR_TEXTURES.length; i += 4) {
    const res = await Promise.all(PBR_TEXTURES.slice(i, i + 4).map(downloadPolyHavenTexture));
    texEntries.push(...res);
    console.log(`  Textures: ${texEntries.length}/${PBR_TEXTURES.length}`);
  }

  console.log('2/3 Downloading & packing 14 Poly Haven 1K CC0 photogrammetry GLBs...');
  const phEntries = [];
  for (let i = 0; i < POLYHAVEN_MODELS.length; i += 2) {
    const batch = POLYHAVEN_MODELS.slice(i, i + 2);
    const res = await Promise.all(batch.map(downloadPolyHavenModelAsGlb));
    phEntries.push(...res);
    console.log(`  Poly Haven GLBs: ${phEntries.length}/${POLYHAVEN_MODELS.length}`);
  }

  console.log('3/3 Ensuring Quaternius CC0 rigged humans, animals & medieval buildings...');
  const qEntries = [];
  for (let i = 0; i < QUATERNIUS_ASSETS.length; i += 8) {
    const res = await Promise.all(QUATERNIUS_ASSETS.slice(i, i + 8).map(downloadQuaterniusModel));
    qEntries.push(...res);
    console.log(`  Quaternius GLBs: ${qEntries.length}/${QUATERNIUS_ASSETS.length}`);
  }

  const allModels = [...phEntries, ...qEntries];
  const modelBytes = allModels.reduce((sum, e) => sum + e.bytes, 0);
  const texBytes = texEntries.reduce((sum, e) => sum + e.bytes, 0);

  const manifest = {
    schema_version: 2,
    pack: 'NIU Hybrid CC0 Pack (Poly Haven Photogrammetry + PBR Textures + Quaternius Rigged Village)',
    license: 'CC0 1.0 Universal (Public Domain)',
    sources: [
      'https://polyhaven.com (CC0 1.0)',
      'https://github.com/trebeljahr/quaternius-showcase (CC0 1.0)',
    ],
    downloaded_at: new Date().toISOString(),
    count: allModels.length,
    texture_sets: texEntries.length,
    total_model_bytes: modelBytes,
    total_texture_bytes: texBytes,
    total_bytes: modelBytes + texBytes,
    textures: texEntries,
    assets: allModels,
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(
    path.join(outDir, 'LICENSE_CC0.txt'),
    [
      'CC0 1.0 Universal — Hybrid Photogrammetry & Rigged Village Pack',
      '',
      '1. Poly Haven (https://polyhaven.com) — CC0 1.0 Public Domain:',
      '   1K PBR terrain & building texture sets (Diffuse, OpenGL Normal, Roughness/ARM)',
      '   and 3D-scanned trees, boulders, saplings, ferns, grass tufts, flowers, logs & barrels.',
      '',
      '2. Quaternius (https://quaternius.com) — CC0 1.0 Public Domain:',
      '   Medieval village structures, props, rigged humans, and animated livestock/wildlife.',
      '   Retrieved via https://github.com/trebeljahr/quaternius-showcase.',
      '',
    ].join('\n')
  );
  console.log(
    `DONE: ${allModels.length} GLBs (${(modelBytes / 1024 / 1024).toFixed(2)} MB) + ${texEntries.length} PBR texture sets (${(texBytes / 1024 / 1024).toFixed(2)} MB)`
  );
}

main().catch((err) => {
  console.error('DOWNLOAD_FAILED:', err);
  process.exit(1);
});
