import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'frontend', 'public', 'assets', '3d');
const distOutDir = path.join(rootDir, 'frontend', 'dist', 'assets', '3d');

const BASE_URL = 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/';

// Cohesive single-artist CC0 asset set (Quaternius).
// [localFile, remotePath, category, targetHeightM, label]
const ASSETS = [
  // Buildings & Village Props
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
  ['barrel.glb', 'medieval_village_pack/Barrel.glb', 'prop', 1.0, 'Wooden Barrel'],
  ['crate.glb', 'medieval_village_pack/Crate.glb', 'prop', 0.9, 'Wooden Crate'],
  ['hay.glb', 'medieval_village_pack/Hay.glb', 'prop', 1.3, 'Hay Bale'],
  ['bench.glb', 'medieval_village_pack/Bench_1.glb', 'prop', 0.9, 'Timber Bench'],
  ['bonfire.glb', 'medieval_village_pack/Bonfire_Lit.glb', 'prop', 1.2, 'Hearth / Bonfire'],
  ['rock.glb', 'medieval_village_pack/Rock_1.glb', 'prop', 2.2, 'Field Rock'],

  // Humans (rigged)
  ['human_farmer.glb', 'modular_men/Farmer.glb', 'human', 1.78, 'Farmer'],
  ['human_worker.glb', 'modular_men/Worker.glb', 'human', 1.80, 'Worker / Builder'],
  ['human_casual.glb', 'modular_men/Casual.glb', 'human', 1.76, 'Villager (Man)'],
  ['human_adventurer.glb', 'modular_men/Adventurer.glb', 'human', 1.80, 'Trader / Scout'],
  ['human_woman_medieval.glb', 'modular_women/Medieval.glb', 'human', 1.66, 'Villager (Woman)'],
  ['human_woman_worker.glb', 'modular_women/Worker.glb', 'human', 1.67, 'Artisan (Woman)'],
  ['human_woman_casual.glb', 'modular_women/Casual.glb', 'human', 1.65, 'Herbalist / Cook'],
  ['human_woman_formal.glb', 'modular_women/Formal.glb', 'human', 1.68, 'Elder / Scholar'],

  // Animals, Livestock, Wildlife, Pests, Fish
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

  // Trees, Flora, Crops & Fungi
  ['tree_oak.glb', 'nature_pack/CommonTree_1.glb', 'flora', 10.0, 'Oak Tree'],
  ['tree_oak_2.glb', 'nature_pack/CommonTree_2.glb', 'flora', 9.0, 'Broadleaf Tree'],
  ['tree_pine.glb', 'nature_pack/PineTree_1.glb', 'flora', 13.0, 'Pine Tree'],
  ['tree_palm.glb', 'nature_pack/PalmTree_1.glb', 'flora', 9.5, 'Palm Tree'],
  ['tree_willow.glb', 'nature_pack/Willow_1.glb', 'flora', 11.0, 'Willow Tree'],
  ['tree_birch.glb', 'nature_pack/BirchTree_1.glb', 'flora', 10.5, 'Birch Tree'],
  ['bush.glb', 'nature_pack/Bush_1.glb', 'flora', 1.6, 'Shrub'],
  ['bush_berries.glb', 'nature_pack/BushBerries_1.glb', 'flora', 1.7, 'Berry Bush'],
  ['wheat.glb', 'nature_pack/Wheat.glb', 'flora', 1.1, 'Wheat / Crops'],
  ['flowers.glb', 'nature_pack/Flowers.glb', 'flora', 0.65, 'Wildflowers'],
  ['mushroom.glb', 'crops_pack/Mushroom_1.glb', 'flora', 0.45, 'Fungi / Mushroom'],
  ['wood_log.glb', 'nature_pack/WoodLog.glb', 'prop', 0.85, 'Timber Log'],
];

async function downloadOne([localFile, remotePath, category, targetHeightM, label]) {
  const url = BASE_URL + remotePath;
  const dest = path.join(outDir, localFile);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'NIU-Engine/1.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1024) throw new Error(`File too small (${buf.length} B): ${localFile}`);
      const magic = buf.subarray(0, 4).toString('ascii');
      if (magic !== 'glTF') throw new Error(`Invalid glTF magic "${magic}" for ${localFile}`);
      fs.writeFileSync(dest, buf);
      return { file: localFile, source: remotePath, category, targetHeightM, label, bytes: buf.length };
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

async function main() {
  // Wipe old mixed assets
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.rmSync(distOutDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const entries = [];
  const batchSize = 8;
  for (let i = 0; i < ASSETS.length; i += batchSize) {
    const batch = ASSETS.slice(i, i + batchSize);
    const results = await Promise.all(batch.map(downloadOne));
    entries.push(...results);
    console.log(`Downloaded ${entries.length}/${ASSETS.length}`);
  }

  const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
  const manifest = {
    schema_version: 1,
    pack: 'Quaternius CC0 Cohesive Village Pack',
    license: 'CC0 1.0 Universal (Public Domain)',
    source_repo: 'https://github.com/trebeljahr/quaternius-showcase',
    downloaded_at: new Date().toISOString(),
    count: entries.length,
    total_bytes: totalBytes,
    assets: entries,
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(
    path.join(outDir, 'LICENSE_CC0.txt'),
    [
      'CC0 1.0 Universal — Quaternius 3D Assets',
      '',
      'All .glb models in this directory are authored by Quaternius (https://quaternius.com)',
      'and released under the CC0 1.0 Universal (Public Domain) license.',
      'Retrieved via https://github.com/trebeljahr/quaternius-showcase.',
      'No attribution is legally required; credit is retained here for provenance.',
      '',
    ].join('\n')
  );
  console.log(`DONE: ${entries.length} GLB files (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`);
}

main().catch((err) => {
  console.error('DOWNLOAD_FAILED:', err);
  process.exit(1);
});
