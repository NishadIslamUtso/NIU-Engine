// @ts-nocheck
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { sampleTerrainHeight } from '../../data/initialWorld';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { AssemblyPart } from '../../types/niu';
import { buildAssemblyPartsIntoGroup, disposeObject3D } from '../../utils/meshFactory';
import { loadPhysicallyBasedDb, PbNormalizedMaterial } from '../../utils/physicallyBasedDb';
import { MATERIAL_MAKER_PRESETS } from '../../utils/materialMakerEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';

const TEMPLATES: Record<string, { name: string; parts: AssemblyPart[] }> = {
  lantern: {
    name: 'Harbor Lantern Post',
    parts: [
      { id: 'v1', name: 'Base Plinth', shape: 'box', material: 'Stone', position: [0, 0.25, 0], rotation: [0, 0, 0], scale: [1.1, 0.5, 1.1] },
      { id: 'v2', name: 'Timber Shaft', shape: 'cylinder', material: 'WoodPlanks', position: [0, 1.1, 0], rotation: [0, 0, 0], scale: [0.28, 1.5, 0.28] },
      { id: 'v3', name: 'Bronze Housing', shape: 'box', material: 'CopperBronze', position: [0, 2.05, 0], rotation: [0, 0, 0], scale: [0.55, 0.6, 0.55] },
      { id: 'v4', name: 'Roof Cone', shape: 'cone', material: 'CopperBronze', position: [0, 2.55, 0], rotation: [0, 0, 0], scale: [0.72, 0.5, 0.72] },
    ],
  },
  dock_bollard: {
    name: 'Mooring Bollard',
    parts: [
      { id: 'b1', name: 'Anchor Plate', shape: 'box', material: 'Stone', position: [0, 0.15, 0], rotation: [0, 0, 0], scale: [1.2, 0.3, 1.2] },
      { id: 'b2', name: 'Iron Post', shape: 'cylinder', material: 'GalvanizedSteel', position: [0, 0.7, 0], rotation: [0, 0, 0], scale: [0.5, 1.0, 0.5] },
      { id: 'b3', name: 'Crossbar', shape: 'cylinder', material: 'GalvanizedSteel', position: [0, 0.9, 0], rotation: [0, 0, 90], scale: [0.22, 1.1, 0.22] },
    ],
  },
  mud_brick: {
    name: 'Mud Brick',
    parts: [
      { id: 'mb1', name: 'Sun-Dried Brick', shape: 'box', material: 'Clay', position: [0, 0.12, 0], rotation: [0, 0, 0], scale: [0.45, 0.24, 0.24] },
    ],
  },
  mud_wall: {
    name: 'Mud-Brick Wall',
    parts: [
      { id: 'mw1', name: 'Course 1 Left', shape: 'box', material: 'Mud', position: [-0.45, 0.26, 0], rotation: [0, 0, 0], scale: [1.2, 0.7, 0.5] },
      { id: 'mw2', name: 'Course 1 Right', shape: 'box', material: 'Clay', position: [0.45, 0.26, 0], rotation: [0, 0, 0], scale: [1.2, 0.7, 0.5] },
      { id: 'mw3', name: 'Course 2 Center', shape: 'box', material: 'Clay', position: [0, 0.78, 0], rotation: [0, 0, 0], scale: [2.4, 0.7, 0.48] },
      { id: 'mw4', name: 'Cap Beam', shape: 'box', material: 'WoodPlanks', position: [0, 1.12, 0], rotation: [0, 0, 0], scale: [2.5, 0.22, 0.56] },
    ],
  },
  mud_house: {
    name: 'Mud-Brick House',
    parts: [
      { id: 'mh1', name: 'Stone Foundation', shape: 'box', material: 'Stone', position: [0, 0.15, 0], rotation: [0, 0, 0], scale: [3.2, 0.4, 2.6] },
      { id: 'mh2', name: 'Back Mud Wall', shape: 'box', material: 'Clay', position: [0, 0.98, -0.82], rotation: [0, 0, 0], scale: [3.0, 1.8, 0.35] },
      { id: 'mh3', name: 'Left Mud Wall', shape: 'box', material: 'Clay', position: [-1.0, 0.98, 0], rotation: [0, 0, 0], scale: [0.35, 1.8, 2.2] },
      { id: 'mh4', name: 'Right Mud Wall', shape: 'box', material: 'Mud', position: [1.0, 0.98, 0], rotation: [0, 0, 0], scale: [0.35, 1.8, 2.2] },
      { id: 'mh5', name: 'Timber Door', shape: 'box', material: 'WoodPlanks', position: [0, 0.78, 0.85], rotation: [0, 0, 0], scale: [0.76, 1.35, 0.16] },
      { id: 'mh6', name: 'Thatch Roof', shape: 'cone', material: 'Sand', position: [0, 2.18, 0], rotation: [0, 45, 0], scale: [3.8, 1.3, 3.2] },
    ],
  },
  dugout_bunker: {
    name: 'Dugout Bunker',
    parts: [
      { id: 'db1', name: 'Floor Slab', shape: 'box', material: 'Dirt', position: [0, 0.08, 0], rotation: [0, 0, 0], scale: [3.0, 0.2, 2.6] },
      { id: 'db2', name: 'Left Earth Wall', shape: 'box', material: 'Mud', position: [-0.98, 0.6, 0], rotation: [0, 0, 0], scale: [0.4, 1.2, 2.5] },
      { id: 'db3', name: 'Right Earth Wall', shape: 'box', material: 'Mud', position: [0.98, 0.6, 0], rotation: [0, 0, 0], scale: [0.4, 1.2, 2.5] },
      { id: 'db4', name: 'Back Earth Wall', shape: 'box', material: 'Clay', position: [0, 0.6, -0.82], rotation: [0, 0, 0], scale: [2.8, 1.2, 0.4] },
      { id: 'db5', name: 'Timber Roof Logs', shape: 'box', material: 'PineWood', position: [0, 1.14, 0], rotation: [0, 0, 0], scale: [3.2, 0.24, 2.8] },
      { id: 'db6', name: 'Turf Camouflage', shape: 'box', material: 'Grass', position: [0, 1.29, 0], rotation: [0, 0, 0], scale: [3.3, 0.16, 2.9] },
    ],
  },
  wardrobe: {
    name: 'Timber Wardrobe',
    parts: [
      { id: 'wd1', name: 'Base Plinth', shape: 'box', material: 'PineWood', position: [0, 0.08, 0], rotation: [0, 0, 0], scale: [1.3, 0.2, 0.68] },
      { id: 'wd2', name: 'Cabinet Body', shape: 'box', material: 'WoodPlanks', position: [0, 0.83, 0], rotation: [0, 0, 0], scale: [1.24, 1.8, 0.62] },
      { id: 'wd3', name: 'Left Door', shape: 'box', material: 'PineWood', position: [-0.23, 0.83, 0.25], rotation: [0, 0, 0], scale: [0.58, 1.65, 0.08] },
      { id: 'wd4', name: 'Right Door', shape: 'box', material: 'PineWood', position: [0.23, 0.83, 0.25], rotation: [0, 0, 0], scale: [0.58, 1.65, 0.08] },
      { id: 'wd5', name: 'Bronze Handles', shape: 'sphere', material: 'CopperBronze', position: [0, 0.83, 0.3], rotation: [0, 0, 0], scale: [0.14, 0.14, 0.1] },
      { id: 'wd6', name: 'Crown Cornice', shape: 'box', material: 'PineWood', position: [0, 1.56, 0], rotation: [0, 0, 0], scale: [1.36, 0.16, 0.72] },
    ],
  },
  table: {
    name: 'Wooden Table',
    parts: [
      { id: 'tb1', name: 'Table Top', shape: 'box', material: 'WoodPlanks', position: [0, 0.78, 0], rotation: [0, 0, 0], scale: [1.8, 0.1, 1.0] },
      { id: 'tb2', name: 'Leg FL', shape: 'box', material: 'PineWood', position: [-0.75, 0.38, 0.38], rotation: [0, 0, 0], scale: [0.12, 0.74, 0.12] },
      { id: 'tb3', name: 'Leg FR', shape: 'box', material: 'PineWood', position: [0.75, 0.38, 0.38], rotation: [0, 0, 0], scale: [0.12, 0.74, 0.12] },
      { id: 'tb4', name: 'Leg BL', shape: 'box', material: 'PineWood', position: [-0.75, 0.38, -0.38], rotation: [0, 0, 0], scale: [0.12, 0.74, 0.12] },
      { id: 'tb5', name: 'Leg BR', shape: 'box', material: 'PineWood', position: [0.75, 0.38, -0.38], rotation: [0, 0, 0], scale: [0.12, 0.74, 0.12] },
    ],
  },
  chair: {
    name: 'Wooden Chair',
    parts: [
      { id: 'ch1', name: 'Seat', shape: 'box', material: 'WoodPlanks', position: [0, 0.45, 0], rotation: [0, 0, 0], scale: [0.55, 0.08, 0.52] },
      { id: 'ch2', name: 'Backrest', shape: 'box', material: 'PineWood', position: [0, 0.78, -0.22], rotation: [0, 0, 0], scale: [0.55, 0.62, 0.08] },
      { id: 'ch3', name: 'Leg FL', shape: 'box', material: 'PineWood', position: [-0.22, 0.22, 0.2], rotation: [0, 0, 0], scale: [0.08, 0.44, 0.08] },
      { id: 'ch4', name: 'Leg FR', shape: 'box', material: 'PineWood', position: [0.22, 0.22, 0.2], rotation: [0, 0, 0], scale: [0.08, 0.44, 0.08] },
      { id: 'ch5', name: 'Leg BL', shape: 'box', material: 'PineWood', position: [-0.22, 0.22, -0.2], rotation: [0, 0, 0], scale: [0.08, 0.44, 0.08] },
      { id: 'ch6', name: 'Leg BR', shape: 'box', material: 'PineWood', position: [0.22, 0.22, -0.2], rotation: [0, 0, 0], scale: [0.08, 0.44, 0.08] },
    ],
  },
  bed: {
    name: 'Wooden Bed',
    parts: [
      { id: 'bd1', name: 'Timber Frame', shape: 'box', material: 'PineWood', position: [0, 0.26, 0], rotation: [0, 0, 0], scale: [1.1, 0.3, 2.0] },
      { id: 'bd2', name: 'Straw Mattress', shape: 'box', material: 'Sand', position: [0, 0.48, 0], rotation: [0, 0, 0], scale: [1.0, 0.22, 1.85] },
      { id: 'bd3', name: 'Headboard', shape: 'box', material: 'WoodPlanks', position: [0, 0.68, -0.94], rotation: [0, 0, 0], scale: [1.14, 0.85, 0.1] },
      { id: 'bd4', name: 'Pillow', shape: 'box', material: 'Clay', position: [0, 0.62, -0.7], rotation: [0, 0, 0], scale: [0.65, 0.14, 0.35] },
    ],
  },
  village_well: {
    name: 'Village Well',
    parts: [
      { id: 'vw1', name: 'Stone Ring', shape: 'cylinder', material: 'Stone', position: [0, 0.45, 0], rotation: [0, 0, 0], scale: [1.6, 0.9, 1.6] },
      { id: 'vw2', name: 'Post Left', shape: 'box', material: 'WoodPlanks', position: [-0.72, 1.35, 0], rotation: [0, 0, 0], scale: [0.16, 1.5, 0.16] },
      { id: 'vw3', name: 'Post Right', shape: 'box', material: 'WoodPlanks', position: [0.72, 1.35, 0], rotation: [0, 0, 0], scale: [0.16, 1.5, 0.16] },
      { id: 'vw4', name: 'Pitched Roof', shape: 'cone', material: 'Clay', position: [0, 2.35, 0], rotation: [0, 45, 0], scale: [1.9, 0.9, 1.4] },
    ],
  },
  wooden_cart: {
    name: 'Wooden Cart',
    parts: [
      { id: 'wc1', name: 'Cargo Bed', shape: 'box', material: 'WoodPlanks', position: [0, 0.65, 0], rotation: [0, 0, 0], scale: [1.4, 0.25, 2.2] },
      { id: 'wc2', name: 'Side Rail L', shape: 'box', material: 'PineWood', position: [-0.65, 0.95, 0], rotation: [0, 0, 0], scale: [0.1, 0.42, 2.2] },
      { id: 'wc3', name: 'Side Rail R', shape: 'box', material: 'PineWood', position: [0.65, 0.95, 0], rotation: [0, 0, 0], scale: [0.1, 0.42, 2.2] },
      { id: 'wc4', name: 'Wheel L', shape: 'cylinder', material: 'PineWood', position: [-0.82, 0.45, 0], rotation: [0, 0, 90], scale: [0.78, 0.14, 0.78] },
      { id: 'wc5', name: 'Wheel R', shape: 'cylinder', material: 'PineWood', position: [0.82, 0.45, 0], rotation: [0, 0, 90], scale: [0.78, 0.14, 0.78] },
    ],
  },
  stick_club: {
    name: 'Improvised Stick / Club',
    parts: [
      { id: 'sc1', name: 'Handle Shaft', shape: 'cylinder', material: 'PineWood', position: [0, 0.48, 0], rotation: [0, 0, 0], scale: [0.1, 0.95, 0.1] },
      { id: 'sc2', name: 'Heavy Tip', shape: 'sphere', material: 'WoodPlanks', position: [0, 0.96, 0], rotation: [0, 0, 0], scale: [0.22, 0.28, 0.22] },
    ],
  },
  campfire_hearth: {
    name: 'Campfire Hearth',
    parts: [
      { id: 'cf1', name: 'Stone Ring Base', shape: 'cylinder', material: 'Stone', position: [0, 0.12, 0], rotation: [0, 0, 0], scale: [1.5, 0.24, 1.5] },
      { id: 'cf2', name: 'Ash Bed', shape: 'cylinder', material: 'Dirt', position: [0, 0.22, 0], rotation: [0, 0, 0], scale: [1.05, 0.12, 1.05] },
      { id: 'cf3', name: 'Log A', shape: 'cylinder', material: 'PineWood', position: [0, 0.34, 0], rotation: [0, 35, 78], scale: [0.16, 1.0, 0.16] },
      { id: 'cf4', name: 'Log B', shape: 'cylinder', material: 'PineWood', position: [0, 0.34, 0], rotation: [0, -45, 78], scale: [0.16, 1.0, 0.16] },
    ],
  },
  brick_forge: {
    name: 'Brick Chimney Forge',
    parts: [
      { id: 'bf1', name: 'Stone Hearth Base', shape: 'box', material: 'Stone', pbrTextureId: 'cobble', position: [0, 0.35, 0], rotation: [0, 0, 0], scale: [2.4, 0.9, 1.9] },
      { id: 'bf2', name: 'Brick Chimney Flue', shape: 'box', material: 'Brick', pbrTextureId: 'bricks', ptexPresetId: 'Bricks_Masonry', pbMaterialName: 'Brick', position: [0, 1.7, -0.35], rotation: [0, 0, 0], scale: [1.3, 2.5, 1.0] },
      { id: 'bf3', name: 'Iron Anvil', shape: 'box', material: 'GalvanizedSteel', pbrTextureId: 'metal', pbMaterialName: 'Iron', position: [0.75, 0.6, 0.65], rotation: [0, 0, 0], scale: [0.75, 0.55, 0.45] },
      { id: 'bf4', name: 'Copper Hood Trim', shape: 'cone', material: 'CopperBronze', pbrTextureId: 'copper_metal', pbMaterialName: 'Copper', position: [0, 2.85, -0.35], rotation: [0, 45, 0], scale: [1.45, 0.55, 1.2] },
    ],
  },
  marble_altar: {
    name: 'Marble Shrine Altar',
    parts: [
      { id: 'ma1', name: 'Marble Dais', shape: 'box', material: 'Marble', pbrTextureId: 'marble', pbMaterialName: 'Marble', position: [0, 0.16, 0], rotation: [0, 0, 0], scale: [3.0, 0.4, 2.2] },
      { id: 'ma2', name: 'Left Column', shape: 'cylinder', material: 'Marble', pbrTextureId: 'marble', pbMaterialName: 'Marble', position: [-0.95, 1.15, -0.55], rotation: [0, 0, 0], scale: [0.45, 2.2, 0.45] },
      { id: 'ma3', name: 'Right Column', shape: 'cylinder', material: 'Marble', pbrTextureId: 'marble', pbMaterialName: 'Marble', position: [0.95, 1.15, -0.55], rotation: [0, 0, 0], scale: [0.45, 2.2, 0.45] },
      { id: 'ma4', name: 'Golden Sun Relic', shape: 'sphere', material: 'Gold', pbMaterialName: 'Gold', position: [0, 1.05, 0], rotation: [0, 0, 0], scale: [0.55, 0.55, 0.55] },
      { id: 'ma5', name: 'Lintel Arch', shape: 'box', material: 'Concrete', pbrTextureId: 'concrete', pbMaterialName: 'Concrete', position: [0, 2.1, -0.55], rotation: [0, 0, 0], scale: [2.7, 0.35, 0.58] },
    ],
  },
  glass_greenhouse: {
    name: 'Glass Greenhouse',
    parts: [
      { id: 'gg1', name: 'Brick Foundation', shape: 'box', material: 'Brick', pbrTextureId: 'bricks', position: [0, 0.2, 0], rotation: [0, 0, 0], scale: [3.0, 0.5, 2.2] },
      { id: 'gg2', name: 'Glass Enclosure', shape: 'box', material: 'Glass', pbMaterialName: 'Glass (Soda-lime)', position: [0, 1.05, 0], rotation: [0, 0, 0], scale: [2.8, 1.85, 2.0] },
      { id: 'gg3', name: 'Copper Roof Ridge', shape: 'cone', material: 'CopperBronze', pbrTextureId: 'copper_metal', pbMaterialName: 'Copper', position: [0, 2.15, 0], rotation: [0, 45, 0], scale: [3.2, 0.9, 2.4] },
      { id: 'gg4', name: 'Timber Soil Bed', shape: 'box', material: 'Dirt', pbrTextureId: 'dirt', position: [0, 0.55, 0], rotation: [0, 0, 0], scale: [2.2, 0.28, 1.4] },
    ],
  },
  copper_clocktower: {
    name: 'Iron & Copper Clocktower',
    parts: [
      { id: 'ct1', name: 'Stone Base', shape: 'box', material: 'Stone', pbrTextureId: 'stonewall', position: [0, 0.55, 0], rotation: [0, 0, 0], scale: [1.9, 1.4, 1.9] },
      { id: 'ct2', name: 'Brick Shaft', shape: 'box', material: 'Brick', pbrTextureId: 'bricks', ptexPresetId: 'Bricks_Masonry', position: [0, 1.9, 0], rotation: [0, 0, 0], scale: [1.5, 2.3, 1.5] },
      { id: 'ct3', name: 'Iron Bell Frame', shape: 'cylinder', material: 'GalvanizedSteel', pbrTextureId: 'metal', pbMaterialName: 'Iron', position: [0, 3.05, 0], rotation: [0, 0, 0], scale: [1.25, 0.75, 1.25] },
      { id: 'ct4', name: 'Copper Spire', shape: 'cone', material: 'CopperBronze', pbrTextureId: 'copper_metal', pbMaterialName: 'Copper', position: [0, 3.85, 0], rotation: [0, 45, 0], scale: [1.5, 1.45, 1.5] },
      { id: 'ct5', name: 'Gold Clock Face', shape: 'sphere', material: 'Gold', pbMaterialName: 'Gold', position: [0, 2.3, 0.62], rotation: [0, 0, 0], scale: [0.65, 0.65, 0.14] },
    ],
  },
};

export const VoxelWorkshopWorkspace: React.FC = () => {
  const { world, materialSpecs, spawnEntity, setActiveWorkspace, notify, runBridgeCommands, bridgeStatus } = useNiuEngine();
  const [templateKey, setTemplateKey] = useState<string>('lantern');
  const [entityName, setEntityName] = useState('harbor_lantern_01');
  const [parts, setParts] = useState<AssemblyPart[]>(TEMPLATES.lantern.parts);
  const [selectedPartIdx, setSelectedPartIdx] = useState(0);
  const [spawnX, setSpawnX] = useState(() => {
    const t = world.terrain;
    const csM = Math.max(1, t.cellSizeM || 1);
    return Number(((t.originX + t.width * 0.45) * csM).toFixed(1));
  });
  const [spawnZ, setSpawnZ] = useState(() => {
    const t = world.terrain;
    const csM = Math.max(1, t.cellSizeM || 1);
    return Number(((t.originZ + t.depth * 0.5) * csM).toFixed(1));
  });
  const [leftWidth, setLeftWidth] = useState(248);
  const [rightWidth, setRightWidth] = useState(296);
  const [inspectorHeight, setInspectorHeight] = useState(290);
  const [pbList, setPbList] = useState<PbNormalizedMaterial[]>([]);
  const [texIds, setTexIds] = useState<Array<{ id: string; label: string }>>([]);

  useEffect(() => {
    loadPhysicallyBasedDb().then((db) => setPbList(db.materials)).catch(() => {});
    fetch('./assets/textures/manifest.json')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.textures)) {
          setTexIds(d.textures.map((t: { id: string; label: string }) => ({ id: t.id, label: t.label })));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    (window as unknown as { __niuSetVoxelTemplate?: (k: string) => void }).__niuSetVoxelTemplate = (k) => {
      const t = TEMPLATES[k];
      if (!t) return;
      setTemplateKey(k);
      setEntityName(t.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
      setParts(JSON.parse(JSON.stringify(t.parts)) as AssemblyPart[]);
      setSelectedPartIdx(0);
    };
    return () => { delete (window as unknown as { __niuSetVoxelTemplate?: unknown }).__niuSetVoxelTemplate; };
  }, []);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<THREE.Group | null>(null);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const w = el.clientWidth || 540;
    const h = el.clientHeight || 380;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0E1520');
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();
    const cam = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
    cam.position.set(3.4, 2.8, 3.8);
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.target.set(0, 1.0, 0);

    scene.add(new THREE.GridHelper(6, 12, 0x3a7ab9, 0x262a31));
    scene.add(new THREE.HemisphereLight('#c4daf4', '#312b23', 0.8));
    const sun = new THREE.DirectionalLight('#fff2da', 1.8);
    sun.position.set(4, 7, 5);
    scene.add(sun);

    const grp = new THREE.Group();
    scene.add(grp);
    groupRef.current = grp;

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      cam.aspect = r.width / Math.max(1, r.height);
      cam.updateProjectionMatrix();
      renderer.setSize(r.width, r.height);
    });
    ro.observe(el);

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      grp.rotation.y += 0.004;
      controls.update();
      renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      disposeObject3D(grp);
      envRT.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    const grp = groupRef.current;
    if (!grp) return;
    while (grp.children.length > 0) {
      const c = grp.children[0];
      grp.remove(c);
      disposeObject3D(c);
    }
    const pbMap = new Map(
      pbList.map((m) => [m.name, { hex: m.hex, roughness: m.roughness, metalness: m.metalness, ior: m.ior, transmission: m.transmission }])
    );
    buildAssemblyPartsIntoGroup(grp, parts, materialSpecs, pbMap);
  }, [parts, materialSpecs, pbList]);

  const activePart = parts[selectedPartIdx] ?? parts[0];

  const updateActivePart = (patch: Partial<AssemblyPart>) => {
    setParts((prev) => prev.map((p, idx) => (idx === selectedPartIdx ? { ...p, ...patch } : p)));
  };

  // Stamp an assembly (given parts + name) into the Rust core: one core
  // parcel per part (box/sphere kinds; cylinder/cone parts become box
  // parcels — core parcels are box/sphere only), then transform each
  // part and reparent all under the first part. Mock preview falls back
  // to a local spawn. Used by both Spawn and prefab instantiation.
  const stampParts = async (partsToStamp: AssemblyPart[], stampName: string) => {
    const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');
    if (bridgeStatus.mode !== 'Embedded Core') {
      spawnEntity('primitive', stampName, [spawnX, spawnZ], {
        assemblyParts: partsToStamp,
        material: partsToStamp[0]?.material || 'Stone',
        components: ['RigidBody', 'ProceduralAssembly'],
      });
      notify('Mock preview: assembly spawned locally only (open in Electron to stamp into the Rust core)', 'warn');
      setActiveWorkspace('3d');
      return;
    }
    const kindOf = (s: AssemblyPart['shape']) => (s === 'sphere' ? 'sphere' : s === 'box' ? 'box' : 'prop');
    const spawned: Array<{ coreId: string; part: AssemblyPart }> = [];
    const failures: string[] = [];
    let approx = 0;
    for (const part of partsToStamp) {
      const k = kindOf(part.shape);
      if (k === 'prop') approx++;
      const name = `${clean(stampName)}_${clean(part.name)}`;
      const wx = spawnX + part.position[0];
      const wz = spawnZ + part.position[2];
      const groundY = sampleTerrainHeight(world.terrain, wx, wz);
      // Ground stamped parts onto the terrain surface (overlap=1 allows stacked sub-parts).
      const res = await runBridgeCommands([
        `apply_editor_command spawn_entity kind=${k} name=${name} x=${wx.toFixed(2)} y=${(groundY + part.position[1]).toFixed(2)} z=${wz.toFixed(2)} size=${part.scale.join(',')} overlap=1`,
      ]);
      const out = res[0]?.output ?? '';
      const m = out.match(/(\d+)\s*$/);
      if (!res[0]?.ok || !m) {
        failures.push(`${part.name}: ${out}`);
        continue;
      }
      spawned.push({ coreId: m[1], part });
    }
    if (spawned.length === 0) {
      notify(`Rust core refused every part. First: ${failures[0] ?? 'unknown'}`, 'error');
      return;
    }
    const follow: string[] = [];
    for (const s of spawned) {
      follow.push(`apply_editor_command transform id=${s.coreId} rot=${s.part.rotation.join(',')}`);
    }
    const root = spawned[0].coreId;
    for (const s of spawned.slice(1)) {
      follow.push(`apply_editor_command reparent_entity id=${s.coreId} parent=${root}`);
    }
    const res2 = await runBridgeCommands(follow);
    const failed = [...failures, ...res2.filter((r) => !r.ok).map((r) => r.output)];
    if (failed.length > 0) {
      notify(`Stamped ${spawned.length}/${partsToStamp.length} parts (${failed.length} step(s) refused). First: ${failed[0]}`, 'warn');
    } else {
      notify(
        `Stamped ${stampName}: ${spawned.length} parts into Rust core${approx > 0 ? ` (${approx} cylinder/cone part(s) placed as boxes)` : ''}`,
        'success'
      );
    }
    setActiveWorkspace('3d');
  };

  const spawnAssembly = () => stampParts(parts, entityName);

  // ---- Prefabs: named part assemblies saved locally, stampable any
  // number of times (each stamp creates fresh core parcels under a
  // new root; edits to the stamped copy never affect the prefab). ----
  const [prefabs, setPrefabs] = useState<Array<{ name: string; parts: AssemblyPart[] }>>(() => {
    try {
      const raw = localStorage.getItem('niu-prefabs-v1');
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (p): p is { name: string; parts: AssemblyPart[] } =>
          !!p && typeof (p as { name?: unknown }).name === 'string' && Array.isArray((p as { parts?: unknown }).parts)
      );
    } catch {
      return [];
    }
  });
  const [prefabName, setPrefabName] = useState('MyPrefab');
  const persistPrefabs = (list: Array<{ name: string; parts: AssemblyPart[] }>) => {
    setPrefabs(list);
    try {
      localStorage.setItem('niu-prefabs-v1', JSON.stringify(list));
    } catch { /* storage unavailable */ }
  };
  const savePrefab = () => {
    const name = prefabName.trim() || entityName;
    const copy = JSON.parse(JSON.stringify(parts)) as AssemblyPart[];
    persistPrefabs([...prefabs.filter((p) => p.name !== name), { name, parts: copy }]);
    notify(`Prefab "${name}" saved (${copy.length} parts)`, 'success');
  };
  const loadPrefab = (name: string) => {
    const pf = prefabs.find((p) => p.name === name);
    if (!pf) return;
    setParts(JSON.parse(JSON.stringify(pf.parts)) as AssemblyPart[]);
    setEntityName(name);
    setSelectedPartIdx(0);
  };
  const spawnPrefab = (name: string) => {
    const pf = prefabs.find((p) => p.name === name);
    if (!pf) return;
    void stampParts(JSON.parse(JSON.stringify(pf.parts)) as AssemblyPart[], name);
  };
  const deletePrefab = (name: string) => {
    persistPrefabs(prefabs.filter((p) => p.name !== name));
    notify(`Prefab "${name}" deleted`, 'info');
  };

  const addQuickPart = (shape: AssemblyPart['shape'], name: string, material: string) => {
    setParts((p) => [
      ...p,
      {
        id: `vp_${Date.now()}`,
        name: `${name}_${p.length + 1}`,
        shape,
        material,
        position: [0, 0.5 + p.length * 0.2, 0],
        rotation: [0, 0, 0],
        scale: [0.55, 0.55, 0.55],
      },
    ]);
    setSelectedPartIdx(parts.length);
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
      {/* Left Dock: Assembly Parts + Procedural Templates */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
        <section className="flex flex-col border-b border-outline-variant min-h-0" style={{ flex: 1.1 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">
              Assembly Parts ({parts.length})
            </span>
            <span className="font-mono text-mono-sm text-primary">Grid 0.25m</span>
          </div>
          <div className="p-gutter-xs grid grid-cols-2 gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
            <button
              type="button"
              onClick={() => addQuickPart('box', 'Beam', 'WoodPlanks')}
              className="px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + Beam
            </button>
            <button
              type="button"
              onClick={() => addQuickPart('cylinder', 'Pillar', 'Stone')}
              className="px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-primary"
            >
              + Cylinder
            </button>
            <button
              type="button"
              onClick={() => addQuickPart('cone', 'Gable', 'CopperBronze')}
              className="px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-tertiary"
            >
              + Cone
            </button>
            <button
              type="button"
              onClick={() => addQuickPart('sphere', 'Cap', 'GalvanizedSteel')}
              className="px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-success"
            >
              + Sphere
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-1 font-mono text-mono-sm">
            {parts.map((p, idx) => (
              <div
                key={p.id}
                onClick={() => setSelectedPartIdx(idx)}
                className={`group flex cursor-pointer items-center justify-between px-gutter-sm py-gutter-xs rounded-xs text-left ${
                  selectedPartIdx === idx
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                <span className="truncate">{p.name}</span>
                <div className="flex items-center gap-gutter-xs shrink-0">
                  {parts.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setParts((prev) => prev.filter((_, i) => i !== idx));
                        setSelectedPartIdx((cur) => Math.max(0, cur >= idx ? cur - 1 : cur));
                      }}
                      title={`Remove ${p.name}`}
                      className="hidden group-hover:inline-flex text-on-surface-variant hover:text-error"
                    >
                      <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                        close
                      </span>
                    </button>
                  )}
                  <span className="text-mono-xs opacity-80">{p.shape}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-col min-h-0" style={{ flex: 0.7 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Procedural Templates</span>
            <span className="font-mono text-mono-sm text-success">1-Click</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm">
            {Object.keys(TEMPLATES).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setTemplateKey(k);
                  setParts(TEMPLATES[k].parts);
                  setEntityName(`${k}_01`);
                  setSelectedPartIdx(0);
                }}
                className={`text-left px-gutter-sm py-gutter-xs rounded-xs ${
                  templateKey === k
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                {TEMPLATES[k].name}
              </button>
            ))}
          </div>
        </section>

        <section className="flex flex-col border-b border-outline-variant">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Prefabs</span>
            <span className="font-mono text-mono-sm text-on-surface-variant">saved assemblies</span>
          </div>
          <div className="p-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm">
            <div className="flex items-center gap-gutter-2xs">
              <input
                value={prefabName}
                onChange={(e) => setPrefabName(e.target.value)}
                className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                placeholder="Prefab name"
              />
              <button
                type="button"
                onClick={savePrefab}
                className="shrink-0 px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container hover:brightness-110"
              >
                Save
              </button>
            </div>
            {prefabs.length === 0 ? (
              <div className="px-gutter-sm py-gutter-2xs text-on-surface-variant">No prefabs yet — build an assembly and Save.</div>
            ) : (
              prefabs.map((pf) => (
                <div key={pf.name} className="flex items-center gap-gutter-2xs px-gutter-sm py-gutter-2xs hover:bg-surface-container-high rounded-xs">
                  <span className="min-w-0 flex-1 truncate text-on-surface" title={pf.name}>
                    {pf.name} <span className="text-on-surface-variant">({pf.parts.length} parts)</span>
                  </span>
                  <button type="button" onClick={() => loadPrefab(pf.name)} className="shrink-0 px-gutter-xs py-0.5 rounded-xs border border-outline-variant text-on-surface-variant hover:bg-surface-container-highest">Load</button>
                  <button type="button" onClick={() => spawnPrefab(pf.name)} className="shrink-0 px-gutter-xs py-0.5 rounded-xs bg-secondary-container text-on-secondary-container">Spawn</button>
                  <button type="button" onClick={() => deletePrefab(pf.name)} className="shrink-0 px-gutter-xs py-0.5 rounded-xs border border-outline-variant text-on-surface-variant hover:bg-surface-container-highest">×</button>
                </div>
              ))
            )}
          </div>
        </section>
      </aside>

      {/* Resize rail between left sidebar and center */}
      <PanelResizeRail
        orientation="vertical"
        size={leftWidth}
        minSize={180}
        maxSize={400}
        onResize={setLeftWidth}
        className="border-l border-r border-outline-variant"
      />

      {/* Center: Toolbar + 3D Turntable */}
      <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden flex-1">
        <div className="h-8 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0 font-mono text-mono-sm">
          <div className="flex items-center gap-gutter-xs overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => void spawnAssembly()}
              className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              Spawn into 3D Scene
            </button>
            <label className="flex items-center gap-1 text-on-surface-variant">
              <span>X</span>
              <input
                type="number"
                step={0.25}
                value={spawnX}
                onChange={(e) => setSpawnX(Number(e.target.value))}
                className="w-14 bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-on-surface tabular-nums"
              />
            </label>
            <label className="flex items-center gap-1 text-on-surface-variant">
              <span>Z</span>
              <input
                type="number"
                step={0.25}
                value={spawnZ}
                onChange={(e) => setSpawnZ(Number(e.target.value))}
                className="w-14 bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-on-surface tabular-nums"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                if (!activePart) return;
                setParts((p) => [
                  ...p,
                  {
                    ...activePart,
                    id: `mir_${Date.now()}`,
                    name: `${activePart.name}_MirrorX`,
                    position: [
                      -activePart.position[0] || 0.6,
                      activePart.position[1],
                      activePart.position[2],
                    ],
                  },
                ]);
                notify('Mirrored active part across X axis', 'info');
              }}
              className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:border-primary"
            >
              Mirror X
            </button>
          </div>
          <span className="whitespace-nowrap shrink-0 text-primary">
            {parts.length} Sub-Parts · Zero-Repeat Prefab
          </span>
        </div>

        <div className="relative flex-1 min-h-0 overflow-hidden">
          <div ref={mountRef} className="w-full h-full" />
          <div className="absolute top-gutter-sm left-gutter-sm pointer-events-none px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant font-mono text-mono-sm text-on-surface">
            Workshop: {entityName} · Drag: Orbit 3D · Procedural Zero-Repeat
          </div>
        </div>
      </main>

      {/* Resize rail between center and right sidebar */}
      <PanelResizeRail
        orientation="vertical"
        size={rightWidth}
        minSize={200}
        maxSize={540}
        onResize={setRightWidth}
        invert
        className="border-l border-r border-outline-variant"
      />

      {/* Right Dock: Procedural Inspector & JSON Recipe */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: rightWidth, flexShrink: 0 }}>
        <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between gap-2 shrink-0">
          <input
            value={entityName}
            onChange={(e) => setEntityName(e.target.value)}
            className="min-w-0 flex-1 bg-transparent font-headline text-headline-sm text-on-surface border-b border-transparent focus:border-primary focus:outline-none"
          />
          <span className="font-mono text-mono-sm text-primary shrink-0">PREFAB</span>
        </div>

        {activePart && (
          <div className="flex flex-col min-h-0 overflow-y-auto shrink-0" style={{ height: inspectorHeight }}>
            <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
              Edit Sub-Part
            </div>
            <div className="p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
              <input
                value={activePart.name}
                onChange={(e) => updateActivePart({ name: e.target.value })}
                className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 text-on-surface"
              />
              <div className="grid grid-cols-2 gap-gutter-xs">
                <select
                  value={activePart.shape}
                  onChange={(e) =>
                    updateActivePart({ shape: e.target.value as AssemblyPart['shape'] })
                  }
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-1.5 py-1 text-on-surface"
                >
                  <option value="box">Box</option>
                  <option value="cylinder">Cylinder</option>
                  <option value="sphere">Sphere</option>
                  <option value="cone">Cone</option>
                </select>
                <select
                  value={activePart.material}
                  onChange={(e) => updateActivePart({ material: e.target.value })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-1.5 py-1 text-on-surface"
                >
                  {materialSpecs.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <select
                aria-label="ambientCG PBR Texture"
                value={activePart.pbrTextureId ?? ''}
                onChange={(e) => updateActivePart({ pbrTextureId: e.target.value || undefined, ptexPresetId: undefined })}
                className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-1.5 py-1 text-on-surface"
              >
                <option value="">ambientCG Texture (Auto)</option>
                {texIds.map((t) => (
                  <option key={t.id} value={t.id}>{t.label} ({t.id})</option>
                ))}
              </select>
              <select
                aria-label="physicallybased.info Material"
                value={activePart.pbMaterialName ?? ''}
                onChange={(e) => updateActivePart({ pbMaterialName: e.target.value || undefined })}
                className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-1.5 py-1 text-on-surface"
              >
                <option value="">physicallybased.info (None)</option>
                {pbList.map((m) => (
                  <option key={m.name} value={m.name}>{m.name} (R {m.roughness.toFixed(2)} · M {m.metalness.toFixed(2)})</option>
                ))}
              </select>
              <select
                aria-label="Material Maker Preset"
                value={activePart.ptexPresetId ?? ''}
                onChange={(e) => updateActivePart({ ptexPresetId: e.target.value || undefined })}
                className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-1.5 py-1 text-on-surface"
              >
                <option value="">Material Maker .ptex (None)</option>
                {MATERIAL_MAKER_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} (.ptex)</option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-1">
                {(['Pos X', 'Pos Y', 'Pos Z'] as const).map((lbl, idx) => (
                  <label key={lbl} className="flex flex-col gap-0.5 text-on-surface-variant">
                    <span className="font-mono text-mono-xs">{lbl}</span>
                    <input
                      type="number"
                      step={0.1}
                      value={activePart.position[idx]}
                      onChange={(e) => {
                        const pos = [...activePart.position] as [number, number, number];
                        pos[idx] = Number(e.target.value);
                        updateActivePart({ position: pos });
                      }}
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-on-surface tabular-nums"
                    />
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(['Rot X', 'Rot Y', 'Rot Z'] as const).map((lbl, idx) => (
                  <label key={lbl} className="flex flex-col gap-0.5 text-on-surface-variant">
                    <span className="font-mono text-mono-xs">{lbl}</span>
                    <input
                      type="number"
                      step={5}
                      value={activePart.rotation[idx]}
                      onChange={(e) => {
                        const rot = [...activePart.rotation] as [number, number, number];
                        rot[idx] = Number(e.target.value);
                        updateActivePart({ rotation: rot });
                      }}
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-on-surface tabular-nums"
                    />
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(['Scale X', 'Scale Y', 'Scale Z'] as const).map((lbl, idx) => (
                  <label key={lbl} className="flex flex-col gap-0.5 text-on-surface-variant">
                    <span className="font-mono text-mono-xs">{lbl}</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0.05}
                      value={activePart.scale[idx]}
                      onChange={(e) => {
                        const scale = [...activePart.scale] as [number, number, number];
                        scale[idx] = Math.max(0.05, Number(e.target.value));
                        updateActivePart({ scale });
                      }}
                      className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-on-surface tabular-nums"
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        <PanelResizeRail orientation="horizontal" value={inspectorHeight} min={100} max={500} onChange={setInspectorHeight} />

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface shrink-0">
          AI-Agent Recipe (JSON)
        </div>
        <pre className="flex-1 min-h-0 p-gutter-sm text-mono-xs font-mono text-primary overflow-auto bg-surface-container-lowest m-gutter-sm border border-outline-variant rounded-xs">
          {JSON.stringify({ name: entityName, parts }, null, 2)}
        </pre>
      </aside>
      </div>
    </div>
  );
};
