import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { CHUNK_SIZE_M, sampleTerrainHeight } from '../data/initialWorld';
import { useNiuEngine } from '../state/useNiuEngine';
import { CameraPreset, DisplayFlags, EntityShaderMaterial, ObjectTool, TerrainBrush, ViewMode } from '../types/niu';
import {
  buildEntityMeshGroup,
  buildProxyMeshGroup,
  disposeObject3D,
  getMaterialColorHex,
} from '../utils/meshFactory';
import { parseAndCacheMeshAsset, onBundledGlbLoaded, HumanBoneBinding, ensureUv1ForAo, getArchPbr, extractMergedLodGeometry } from '../utils/assetGeometryCache';
import { ensureUalLoaded, retargetUalClipsForRoot, pickUalClipName, getUalClipNames, UAL_ONE_SHOT_CLIPS } from '../utils/ualRetargeter';
import { audioManager } from '../utils/audioManager';
import { loadPhysicallyBasedDb } from '../utils/physicallyBasedDb';
import { ClothPatchSim, getSharedClothParams, JiggleBodySim } from '../utils/clothPhysics';
import { buildHeldPropMesh } from '../utils/heldPropFactory';
import {
  evalGerstnerWave,
  buildGerstnerGlslVertex,
  generateLSystemTree,
  generateMarchingCubesCave,
  bakeVillageLightAndAoMap,
  createTrackDeformationBuffer,
  TrackDeformationBuffer,
  VoronoiFractureManager,
  buildInteriorMappedWindows,
  buildCrepuscularGodRays,
  buildHorizonClipmapSkirt,
} from '../utils/proceduralEngine';
import { OrientationCompass } from './OrientationCompass';

const OBJECT_TOOLS: Array<{ id: ObjectTool; label: string; keyHint: string }> = [
  { id: 'Select', label: 'Select', keyHint: 'Q' },
  { id: 'Move', label: 'Move', keyHint: 'W' },
  { id: 'Rotate', label: 'Rotate', keyHint: 'E' },
  { id: 'Scale', label: 'Scale', keyHint: 'R' },
  { id: 'Place', label: 'Place', keyHint: 'P' },
];

const TERRAIN_BRUSHES: Array<{ id: TerrainBrush; label: string }> = [
  { id: 'Raise', label: 'Raise' },
  { id: 'Dig', label: 'Dig' },
  { id: 'Flatten', label: 'Flatten' },
  { id: 'Smooth', label: 'Smooth' },
  { id: 'Terrace', label: 'Terrace' },
  { id: 'Pour', label: 'Pour' },
  { id: 'Drain', label: 'Drain' },
  { id: 'Paint', label: 'Paint' },
];

interface SceneViewport3DProps {
  isActive?: boolean;
  onToggleLeftDock?: () => void;
  onToggleRightDock?: () => void;
  /** Multi-viewport pane: fixed initial camera preset owned locally. */
  panePreset?: CameraPreset;
  /** Pane label chip (e.g. '2D TOP', 'FRONT'). */
  paneLabel?: string;
  /** Lock camera rotation (2D-style panes). */
  lockRotate?: boolean;
}

type GraphUniforms = {
  uMossBlend: { value: number };
  uMossOn: { value: number };
  uFresnel: { value: number };
  uFresnelOn: { value: number };
  uFresnelPow: { value: number };
  uMicroDetail: { value: number };
};

type SkelCategory = 'human' | 'livestock' | 'wildlife' | 'small' | 'none';

function classifySkelCategory(partKind: string | undefined, keyLow: string): SkelCategory {
  if (partKind === 'agent') return 'human';
  if (partKind !== 'plant') return 'none';
  if (/(bacteria|virus|plankton|tree|oak|pine|palm|birch|willow|grass|plant|shrub|fungi|mushroom|fern)/i.test(keyLow)) {
    return 'none';
  }
  if (/(cow|horse|sheep|goat|pig|bull|calf|lamb|foal)/i.test(keyLow)) return 'livestock';
  if (/(rat|mouse|frog|snake|chicken|bird|insect|ant|beetle|butterfly|worm|crab|lizard)/i.test(keyLow)) return 'small';
  if (/(dog|cat|fox|wolf|deer|stag|fish|salmon|trout|carp|grazer|predator|rabbit|boar|bear|elk)/i.test(keyLow)) {
    return 'wildlife';
  }
  return 'none';
}

function shouldAnimateSkeleton(
  id: string,
  cat: SkelCategory,
  flags: DisplayFlags,
  selectedId: string | null | undefined,
): boolean {
  if (cat === 'none') return false;
  const ov = flags.skelOverrides?.[id];
  if (ov === 'on') return true;
  if (ov === 'off') return false;
  if (flags.skelSelectedOnly) return id === selectedId;
  if (cat === 'human') return flags.skelHumans !== false;
  if (cat === 'livestock') return flags.skelLivestock !== false;
  if (cat === 'wildlife') return flags.skelWildlife !== false;
  if (cat === 'small') return Boolean(flags.skelSmallAnimals);
  return false;
}

/**
 * Shader-graph rendering in the WebGL viewport: injects GLSL compiled
 * from the graph's live node set into a MeshStandardMaterial
 * (moss colonisation by world-normal Y, fresnel grazing rim, subtle
 * meter-scale terrain micro-detail).
 */
function installGraphShader(mat: THREE.MeshStandardMaterial): GraphUniforms {
  const uniforms: GraphUniforms = {
    uMossBlend: { value: 0.22 },
    uMossOn: { value: 0 },
    uFresnel: { value: 0.45 },
    uFresnelOn: { value: 0 },
    uFresnelPow: { value: 2.5 },
    uMicroDetail: { value: 0 },
  };
  (mat as unknown as { userData: { niuGraph?: GraphUniforms } }).userData.niuGraph = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    {
      shader.vertexShader =
        'varying vec3 vNiuWN;\nvarying vec3 vNiuWP;\n' +
        shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\n' +
            'vNiuWN = normalize(mat3(modelMatrix) * objectNormal);\n' +
            'vNiuWP = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
    }
    {
      shader.fragmentShader =
      'varying vec3 vNiuWN;\nvarying vec3 vNiuWP;\n' +
      'uniform float uMossBlend;\nuniform float uMossOn;\n' +
      'uniform float uFresnel;\nuniform float uFresnelOn;\nuniform float uFresnelPow;\n' +
      'uniform float uMicroDetail;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          '{',
          '  vec3 wn = normalize(vNiuWN);',
          '  float upv = clamp(wn.y, 0.0, 1.0);',
          '  float mossMask = smoothstep(0.55, 0.95, upv) * uMossBlend * uMossOn;',
          '  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.32, 0.10), clamp(mossMask, 0.0, 1.0));',
          '  float micro = 1.0 + uMicroDetail * (0.055 * sin(vNiuWP.x * 0.65) * cos(vNiuWP.z * 0.65) + 0.03 * sin(vNiuWP.x * 2.1 + vNiuWP.z * 1.6));',
          '  diffuseColor.rgb *= micro;',
          '  vec3 viewDirW = normalize(cameraPosition - vNiuWP);',
          '  float fr = pow(clamp(1.0 - abs(dot(wn, viewDirW)), 0.0, 1.0), uFresnelPow);',
          '  diffuseColor.rgb += fr * uFresnel * vec3(0.35, 0.55, 0.75) * uFresnelOn;',
          '}',
        ].join('\n')
      );
    }
  };
  mat.customProgramCacheKey = () => 'niu-shader-graph-v2';
  return uniforms;
}

function graphUniformsOf(mat: THREE.Material): GraphUniforms | null {
  return ((mat as unknown as { userData?: { niuGraph?: GraphUniforms } }).userData?.niuGraph ?? null) as GraphUniforms | null;
}

export const SceneViewport3D: React.FC<SceneViewport3DProps> = ({
  isActive = true,
  onToggleLeftDock,
  onToggleRightDock,
  panePreset,
  paneLabel,
  lockRotate,
}) => {
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const flyVelRef = useRef(new THREE.Vector3());
  const rmbLastRef = useRef<{ x: number; y: number } | null>(null);
  const clothSimListRef = useRef<Array<{ sim: ClothPatchSim; geo: THREE.BufferGeometry; pos: [number, number, number]; pinMode: 'leftEdge' | 'topEdge' | 'topCorners' }>>([]);
  const jiggleSimsRef = useRef<Map<string, JiggleBodySim>>(new Map());
  const liveSmokeSourcesRef = useRef<Array<[number, number, number]>>([]);
  const {
    sceneTabs,
    activeTabId,
    switchSceneTab,
    createBlankSceneTab,
    closeSceneTab,
    toolMode,
    setToolMode,
    activeTool,
    setActiveTool,
    viewMode,
    setViewMode,
    cameraPreset,
    setCameraPreset,
    setDisplayFlags,
    cameraFocusSeq,
    brushRadius,
    setBrushRadius,
    brushStrength,
    setBrushStrength,
    paintMaterial,
    setPaintMaterial,
    armedPaletteId,
    setArmedPaletteId,
    paletteItems,
    materialSpecs,
    world,
    selectedEntity,
    selectedIds,
    selectEntity,
    updateEntity,
    spawnEntity,
    beginTerrainStroke,
    paintOrSculptTerrainAt,
    endTerrainStroke,
    expandTerrain,
    resizeTerrainMeters,
    setActiveChunk,
    settings,
    updateSettings,
    displayFlags,
    toggleDisplayFlag,
    setActiveWorkspace,
    simState,
    simTick,
    worldTime,
    fpsEstimate,
    setShowWorkshopModal,
    shaderGraph,
    particleSync,
    rigState,
    ualPreview,
    assets,
    runBridgeCommands,
  } = useNiuEngine();

  const [autoSun, setAutoSun] = useState(true);
  const [webgpuSupported, setWebgpuSupported] = useState(false);
  const [pbLights, setPbLights] = useState<Array<{ name?: string; color?: Array<{ colorSpace: string; color: [number, number, number] }>; intensity?: number; [k: string]: unknown }>>([]);
  const [pbCameras, setPbCameras] = useState<Array<{ name?: string; focalLength?: number; sensorSize?: number[]; [k: string]: unknown }>>([]);
  const [selectedPbLight, setSelectedPbLight] = useState('');
  const [selectedPbCamera, setSelectedPbCamera] = useState('');
  useEffect(() => {
    loadPhysicallyBasedDb()
      .then((db) => {
        setPbLights((db.lightsources ?? []).filter((l) => l?.name));
        setPbCameras((db.cameras ?? []).filter((c) => c?.name));
      })
      .catch(() => {});
  }, []);
  const userElevatedIdsRef = useRef<Set<string>>(new Set());
  const mixersRef = useRef<
    Map<
      string,
      {
        mixer: THREE.AnimationMixer;
        walkAction: THREE.AnimationAction | null;
        idleAction: THREE.AnimationAction | null;
        mode: 'walk' | 'idle';
      }
    >
  >(new Map());
  const ualReadyRef = useRef<boolean>(false);
  const activeSkelCountsRef = useRef<{ humans: number; animals: number }>({ humans: 0, animals: 0 });
  const humanMixersRef = useRef<
    Map<
      string,
      {
        mixer: THREE.AnimationMixer;
        actions: Map<string, THREE.AnimationAction>;
        availNames: Set<string>;
        activeClip: string;
        clipCount: number;
      }
    >
  >(new Map());
  useEffect(() => {
    void ensureUalLoaded().then((src) => {
      if (src) ualReadyRef.current = true;
    });
  }, []);
  const keysDownRef = useRef<Set<string>>(new Set());
  const camAnimRef = useRef<{
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTgt: THREE.Vector3;
    endTgt: THREE.Vector3;
    startMs: number;
    durMs: number;
  } | null>(null);
  const terrainTexLoaderRef = useRef<THREE.TextureLoader | null>(null);
  const terrainPbrRef = useRef<Record<string, { map: THREE.Texture; nor: THREE.Texture; rough?: THREE.Texture; disp?: THREE.Texture }> | null>(null);
  const [rendererBackend, setRendererBackend] = useState<'webgl' | 'webgpu'>('webgl');
  const [rendererNote, setRendererNote] = useState<string | null>(null);
  const rendererBackendRef = useRef<'webgl' | 'webgpu'>('webgl');
  const wgpuRendererRef = useRef<{
    render: (s: THREE.Scene, c: THREE.Camera) => void;
    setSize: (w: number, h: number) => void;
    dispose: () => void;
    domElement: HTMLCanvasElement;
  } | null>(null);
  const wgpuSceneRef = useRef<{
    scene: THREE.Scene;
    pairs: Array<{ src: THREE.Mesh; dst: THREE.Mesh }>;
    dirLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    ambientLight: THREE.AmbientLight;
    dispose: () => void;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    const nav = navigator as unknown as { gpu?: { requestAdapter?: () => Promise<unknown> } };
    if (nav.gpu && typeof nav.gpu.requestAdapter === 'function') {
      nav.gpu.requestAdapter().then((adapter) => {
        if (alive) setWebgpuSupported(Boolean(adapter));
      }).catch(() => {
        if (alive) setWebgpuSupported(false);
      });
    }
    return () => { alive = false; };
  }, []);

  const buildIsolatedWebGpuScene = (ctx: NonNullable<typeof threeRef.current>) => {
    const isoScene = new THREE.Scene();
    isoScene.background = ctx.scene.background instanceof THREE.Color ? ctx.scene.background.clone() : new THREE.Color('#6b95be');
    const hemiLight = new THREE.HemisphereLight(ctx.hemiLight.color.clone(), ctx.hemiLight.groundColor.clone(), ctx.hemiLight.intensity);
    const ambientLight = new THREE.AmbientLight(ctx.ambientLight.color.clone(), ctx.ambientLight.intensity);
    const dirLight = new THREE.DirectionalLight(ctx.dirLight.color.clone(), ctx.dirLight.intensity * 1.45);
    dirLight.position.copy(ctx.dirLight.position);
    dirLight.target.position.copy(ctx.dirLight.target.position);
    isoScene.add(hemiLight, ambientLight, dirLight, dirLight.target);

    const gizmoHelper = ctx.transform.getHelper();
    const isGizmoDescendant = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur === gizmoHelper || cur === ctx.brushRing || cur === ctx.activeChunkBox) return true;
        cur = cur.parent;
      }
      return false;
    };

    const pairs: Array<{ src: THREE.Mesh; dst: THREE.Mesh }> = [];
    const geosToDispose: THREE.BufferGeometry[] = [];
    const matsToDispose: THREE.Material[] = [];

    ctx.scene.updateMatrixWorld(true);
    ctx.scene.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh) return;
      if (isGizmoDescendant(m)) return;
      const srcGeo = m.geometry;
      if (!srcGeo || !srcGeo.attributes.position) return;

      // Deep-clone only float attributes (position, normal, color, uv) and index;
      // NEVER copy integer skinIndex/skinWeight attributes or share BufferAttributes with WebGL!
      const g = new THREE.BufferGeometry();
      for (const attrName of ['position', 'normal', 'color', 'uv'] as const) {
        const attr = srcGeo.attributes[attrName] as THREE.BufferAttribute | undefined;
        if (attr && attr.array) {
          g.setAttribute(attrName, new THREE.BufferAttribute(new Float32Array(attr.array as ArrayLike<number>), attr.itemSize));
        }
      }
      const srcIdx = srcGeo.getIndex();
      if (srcIdx && srcIdx.array) {
        const idxCopy = srcIdx.array instanceof Uint32Array
          ? new Uint32Array(srcIdx.array)
          : new Uint16Array(srcIdx.array as Uint16Array);
        g.setIndex(new THREE.BufferAttribute(idxCopy, 1));
      }
      if (!g.attributes.normal) g.computeVertexNormals();
      geosToDispose.push(g);

      const srcMatRaw = Array.isArray(m.material) ? m.material[0] : m.material;
      const sm = srcMatRaw as THREE.MeshStandardMaterial | undefined;
      const cleanMat = new THREE.MeshStandardMaterial({
        color: sm && sm.color ? sm.color.clone() : new THREE.Color('#999999'),
        vertexColors: Boolean(g.attributes.color && sm?.vertexColors),
        roughness: typeof sm?.roughness === 'number' ? sm.roughness : 0.85,
        metalness: typeof sm?.metalness === 'number' ? sm.metalness : 0.05,
        transparent: Boolean(sm?.transparent),
        opacity: typeof sm?.opacity === 'number' ? sm.opacity : 1.0,
        side: sm?.side ?? THREE.FrontSide,
      });
      matsToDispose.push(cleanMat);

      const dst = new THREE.Mesh(g, cleanMat);
      dst.matrixAutoUpdate = false;
      dst.matrix.copy(m.matrixWorld);
      dst.matrixWorld.copy(m.matrixWorld);
      dst.visible = m.visible;
      isoScene.add(dst);
      pairs.push({ src: m, dst });
    });

    return {
      scene: isoScene,
      pairs,
      dirLight,
      hemiLight,
      ambientLight,
      dispose: () => {
        geosToDispose.forEach((g) => g.dispose());
        matsToDispose.forEach((mt) => mt.dispose());
      },
    };
  };

  const disableWebGpuOverlay = () => {
    if (wgpuSceneRef.current) {
      try { wgpuSceneRef.current.dispose(); } catch { /* ignore */ }
      wgpuSceneRef.current = null;
    }
    const wgpu = wgpuRendererRef.current;
    if (wgpu) {
      try {
        if (wgpu.domElement.parentNode) wgpu.domElement.parentNode.removeChild(wgpu.domElement);
        wgpu.dispose();
      } catch { /* ignore disposal errors */ }
      wgpuRendererRef.current = null;
    }
    if (threeRef.current) {
      threeRef.current.scene.environment = threeRef.current.envTexture;
    }
    rendererBackendRef.current = 'webgl';
    setRendererBackend('webgl');
  };

  const toggleRendererBackend = async () => {
    if (rendererBackendRef.current === 'webgpu') {
      disableWebGpuOverlay();
      setRendererNote(null);
      return;
    }
    const container = mountRef.current;
    const ctx = threeRef.current;
    if (!container || !ctx) return;
    try {
      const mod = await import('three/webgpu');
      const WebGPURendererCtor = (mod as unknown as {
        WebGPURenderer: new (opts: { antialias?: boolean }) => {
          init: () => Promise<void>;
          setPixelRatio: (r: number) => void;
          setSize: (w: number, h: number) => void;
          render: (s: THREE.Scene, c: THREE.Camera) => void;
          dispose: () => void;
          outputColorSpace: THREE.ColorSpace;
          toneMapping: THREE.ToneMapping;
          toneMappingExposure: number;
          domElement: HTMLCanvasElement;
        };
      }).WebGPURenderer;
      const wgpu = new WebGPURendererCtor({ antialias: true });
      await wgpu.init();
      wgpu.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      wgpu.setSize(container.clientWidth || 800, container.clientHeight || 500);
      wgpu.outputColorSpace = THREE.SRGBColorSpace;
      wgpu.toneMapping = THREE.ACESFilmicToneMapping;
      wgpu.toneMappingExposure = 0.88;
      wgpu.domElement.style.position = 'absolute';
      wgpu.domElement.style.inset = '0';
      wgpu.domElement.style.width = '100%';
      wgpu.domElement.style.height = '100%';
      wgpu.domElement.style.pointerEvents = 'none';
      wgpu.domElement.style.zIndex = '1';
      container.appendChild(wgpu.domElement);
      wgpuSceneRef.current = buildIsolatedWebGpuScene(ctx);
      wgpuRendererRef.current = wgpu;
      rendererBackendRef.current = 'webgpu';
      setRendererBackend('webgpu');
      setRendererNote('WebGPU active');
    } catch (err) {
      disableWebGpuOverlay();
      setRendererNote(`WebGPU fallback: ${err instanceof Error ? err.message : 'unavailable'}`);
    }
  };
  const formatClock = (hod: number) => {
    const h = Math.floor(((hod % 24) + 24) % 24);
    const m = Math.floor((((hod % 24) + 24) % 24 - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };
  const findTownCenter = () => {
    const t = world.terrain;
    const csM = Math.max(1, t.cellSizeM || 1);
    const anchor = world.entities.find((e) => /Grand Town Hall|Central Market Plaza/i.test(e.name));
    if (anchor) return { x: anchor.position[0], z: anchor.position[2] };
    const structs = world.entities.filter((e) => e.partKind === 'structure');
    if (structs.length > 0) {
      const xs = structs.map((e) => e.position[0]).sort((a, b) => a - b);
      const zs = structs.map((e) => e.position[2]).sort((a, b) => a - b);
      const mid = Math.floor(xs.length / 2);
      return { x: xs[mid], z: zs[mid] };
    }
    return { x: (t.originX + t.width / 2) * csM, z: (t.originZ + t.depth / 2) * csM };
  };

  const mountRef = useRef<HTMLDivElement | null>(null);
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [showDisplayPopover, setShowDisplayPopover] = useState(false);
  const [showSkeletonPopover, setShowSkeletonPopover] = useState(false);
  const [skelHudCounts, setSkelHudCounts] = useState<{ humans: number; animals: number }>({ humans: 0, animals: 0 });
  const [showFxPopover, setShowFxPopover] = useState(false);
  const [showExpandMenu, setShowExpandMenu] = useState(false);
  const [showSunPopover, setShowSunPopover] = useState(false);
  const [showCameraPopover, setShowCameraPopover] = useState(false);
  const closeAllPopovers = () => {
    setShowViewMenu(false);
    setShowDisplayPopover(false);
    setShowSkeletonPopover(false);
    setShowFxPopover(false);
    setShowExpandMenu(false);
    setShowSunPopover(false);
    setShowCameraPopover(false);
  };
  useEffect(() => {
    if (!showSkeletonPopover) return;
    setSkelHudCounts({ ...activeSkelCountsRef.current });
    const id = window.setInterval(() => setSkelHudCounts({ ...activeSkelCountsRef.current }), 400);
    return () => window.clearInterval(id);
  }, [showSkeletonPopover]);
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAllPopovers();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);
  const [customTerrainW, setCustomTerrainW] = useState(world.terrain.width);
  const [customTerrainD, setCustomTerrainD] = useState(world.terrain.depth);
  const [camQuat, setCamQuat] = useState<[number, number, number, number]>([0, 0, 0, 1]);
  const [hoverInfo, setHoverInfo] = useState<{ x: number; y: number; z: number; chunk: [number, number] } | null>(null);
  const [assetVersion, setAssetVersion] = useState(0);

  // Refs synced to animation/interaction loop so WebGL never rebuilds on React re-renders
  const stateRef = useRef({
    world,
    toolMode,
    activeTool,
    viewMode,
    cameraPreset,
    brushRadius,
    brushStrength,
    paintMaterial,
    armedPaletteId,
    paletteItems,
    materialSpecs,
    settings,
    displayFlags,
    simState,
    shaderGraph,
    particleSync,
    rigState,
    ualPreview,
    worldTime,
  });
  stateRef.current = {
    world,
    toolMode,
    activeTool,
    viewMode,
    cameraPreset,
    brushRadius,
    brushStrength,
    paintMaterial,
    armedPaletteId,
    paletteItems,
    materialSpecs,
    settings,
    displayFlags,
    simState,
    shaderGraph,
    particleSync,
    rigState,
    ualPreview,
    worldTime,
  };

  const actionsRef = useRef({
    selectEntity,
    updateEntity,
    spawnEntity,
    beginTerrainStroke,
    paintOrSculptTerrainAt,
    endTerrainStroke,
    setActiveChunk,
    setArmedPaletteId,
  });
  actionsRef.current = {
    selectEntity,
    updateEntity,
    spawnEntity,
    beginTerrainStroke,
    paintOrSculptTerrainAt,
    endTerrainStroke,
    setActiveChunk,
    setArmedPaletteId,
  };

  // Snapshot interpolation (Step 2b): store previous and current entity states
  // for smooth 60Hz rendering between 250ms simulation polls.
  const prevEntityStateRef = useRef<Map<string, { pos: [number, number, number]; rot: [number, number, number]; scale: [number, number, number] }>>(new Map());
  const currEntityStateRef = useRef<Map<string, { pos: [number, number, number]; rot: [number, number, number]; scale: [number, number, number] }>>(new Map());
  const lastTickTimeRef = useRef<number>(0);
  const tickIntervalRef = useRef<number>(350); // matches 350ms running poll cadence

  // Multi-viewport pane state: second panes own their camera preset
  // locally; the main pane uses the hook-global preset.
  const [localPreset, setLocalPreset] = useState<CameraPreset>(panePreset ?? 'Perspective');
  const effectivePreset = panePreset ? localPreset : cameraPreset;
  const setEffectivePreset = panePreset ? setLocalPreset : setCameraPreset;

  // Per-entity compiled shader materials (graph -> GLSL -> ShaderMaterial),
  // cached by fragment source so rebuilds reuse them.
  const postBloomRef = useRef(false);
  useEffect(() => {
    postBloomRef.current = !!displayFlags.postBloom;
  }, [displayFlags.postBloom]);

  // Metric scale bar: pixels-per-metre at the camera target depth,
  // refreshed on an interval (camera moves constantly while orbiting).
  const [scaleBar, setScaleBar] = useState<{ label: string; px: number }>({ label: '1 m', px: 80 });

  // WebGL post-processing bloom pass ref (always attached, toggled live)
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const [glbVersion, setGlbVersion] = useState(0);
  useEffect(() => onBundledGlbLoaded(() => setGlbVersion((v) => v + 1)), []);
  useEffect(() => {
    const tick = () => {
      const ctx = threeRef.current;
      if (!ctx) return;
      const h = ctx.renderer.domElement.clientHeight || 600;
      // Ortho panes (Top/Front/Side/2D): visible height is the frustum
      // height (divided by zoom), not the perspective formula.
      const isOrtho = ctx.activeCam !== ctx.perspCam;
      const visibleH = isOrtho
        ? (ctx.orthoCam.top - ctx.orthoCam.bottom) / Math.max(0.01, ctx.orthoCam.zoom)
        : 2 * ctx.perspCam.position.distanceTo(ctx.controls.target) * Math.tan(THREE.MathUtils.degToRad(ctx.perspCam.fov / 2));
      if (!(visibleH > 0)) return;
      const pxPerM = h / visibleH;
      const choices = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 250, 500, 1000, 2000, 5000];
      let best = 1;
      for (const c of choices) {
        if (Math.abs(c * pxPerM - 90) < Math.abs(best * pxPerM - 90)) best = c;
      }
      setScaleBar({
        label: best < 1 ? `${best * 100} cm` : best >= 1000 ? `${best / 1000} km` : `${best} m`,
        px: Math.round(best * pxPerM),
      });
    };
    tick();
    const iv = setInterval(tick, 600);
    return () => clearInterval(iv);
  }, []);

  // Image-texture assignments (entity -> asset name): resolve data URLs
  // through the shell IPC, cache THREE texture materials per asset.
  const [texUrls, setTexUrls] = useState<Record<string, string>>({});
  const textureMatCacheRef = useRef(new Map<string, THREE.MeshStandardMaterial>());
  const textureOnlyCacheRef = useRef(new Map<string, THREE.Texture>());
  useEffect(() => {
    const api = (window as unknown as { niu?: { assetDataUrl?: (n: string) => Promise<string | null> } }).niu;
    if (!api?.assetDataUrl) return;
    const names = [...new Set([
      ...Object.values(shaderGraph.entityTextures ?? {}),
      ...Object.values(shaderGraph.entityTexturesPbr ?? {}).flatMap((r) => Object.values(r)),
    ])].filter((n) => n && !(n in texUrls));
    if (!names.length) return;
    let alive = true;
    void (async () => {
      const next: Record<string, string> = {};
      for (const n of names) {
        const u = await api.assetDataUrl!(n).catch(() => null);
        if (u) next[n] = u;
      }
      if (alive && Object.keys(next).length) setTexUrls((prev) => ({ ...prev, ...next }));
    })();
    return () => {
      alive = false;
    };
  }, [shaderGraph.entityTextures, shaderGraph.entityTexturesPbr, texUrls]);
  const loadTextureByAsset = (asset?: string, isColor = true): THREE.Texture | null => {
    if (!asset) return null;
    // Resolve bundled ./assets/..., synthesized data:image/..., or Electron disk assets
    const isDirect =
      asset.startsWith('data:') ||
      asset.startsWith('./') ||
      asset.startsWith('http://') ||
      asset.startsWith('https://');
    const url = isDirect ? asset : texUrls[asset];
    if (!url) return null;
    const cacheKey = `${isColor ? 'srgb' : 'lin'}:${url}`;
    let t = textureOnlyCacheRef.current.get(cacheKey);
    if (!t) {
      t = new THREE.TextureLoader().load(url, (tt) => { tt.needsUpdate = true; });
      t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      textureOnlyCacheRef.current.set(cacheKey, t);
    }
    return t;
  };
  // Full PBR channel set + physicallybased.info override per entity
  const materialForEntityTextures = (entId: string): THREE.MeshPhysicalMaterial | null => {
    const rec = shaderGraph.entityTexturesPbr?.[entId];
    const legacy = shaderGraph.entityTextures?.[entId];
    const phys = shaderGraph.entityPhysicalOverrides?.[entId];
    const chans: Record<string, string | undefined> = {
      map: rec?.map ?? legacy,
      normal: rec?.normal,
      roughness: rec?.roughness,
      metalness: rec?.metalness,
      ao: rec?.ao,
    };
    const hasTex = Object.values(chans).some(Boolean);
    if (!hasTex && !phys) return null;
    const sig =
      Object.entries(chans).map(([k, v]) => `${k}:${v ? v.slice(0, 64) + v.length : ''}`).join('|') +
      (phys ? `|pb:${phys.name}:${phys.color}:${phys.roughness}:${phys.metalness}:${phys.ior ?? 1.5}:${phys.transmission ?? 0}` : '');
    const cacheKey = `pbr:${entId}:${sig}`;
    const cached = textureMatCacheRef.current.get(cacheKey) as THREE.MeshPhysicalMaterial | undefined;
    if (cached) return cached;
    const mapTex = loadTextureByAsset(chans.map, true);
    const normalTex = loadTextureByAsset(chans.normal, false);
    const roughTex = loadTextureByAsset(chans.roughness, false);
    const metalTex = loadTextureByAsset(chans.metalness, false);
    const aoTex = loadTextureByAsset(chans.ao, false);
    if (!mapTex && !normalTex && !roughTex && !metalTex && !aoTex && !phys) return null;
    const mat = new THREE.MeshPhysicalMaterial({
      color: phys?.color ? new THREE.Color(phys.color) : new THREE.Color('#ffffff'),
      map: mapTex ?? undefined,
      normalMap: normalTex ?? undefined,
      roughnessMap: roughTex ?? undefined,
      metalnessMap: metalTex ?? undefined,
      aoMap: aoTex ?? undefined,
      roughness: phys ? (roughTex ? 1.0 : phys.roughness) : roughTex ? 1.0 : 0.85,
      metalness: phys ? phys.metalness : metalTex ? 1.0 : 0.05,
      ior: phys?.ior ?? 1.5,
      transmission: phys?.transmission ?? 0,
      aoMapIntensity: aoTex ? 0.78 : 0.0,
    });
    textureMatCacheRef.current.set(cacheKey, mat);
    return mat;
  };

  const entityShaderCacheRef = useRef(new Map<string, THREE.ShaderMaterial>());
  const materialForAssignment = (a: EntityShaderMaterial): THREE.ShaderMaterial => {
    const key = a.fragment;
    const cached = entityShaderCacheRef.current.get(key);
    if (cached) return cached;
    const mat = new THREE.ShaderMaterial({
      vertexShader: [
        'varying vec3 vNiuWN;',
        'varying vec3 vNiuWP;',
        'varying vec2 vNiuUv;',
        'void main() {',
        '  vNiuUv = uv;',
        '  vec4 wp = modelMatrix * vec4(position, 1.0);',
        '  vNiuWP = wp.xyz;',
        '  vNiuWN = normalize(mat3(modelMatrix) * normal);',
        '  gl_Position = projectionMatrix * viewMatrix * wp;',
        '}',
      ].join('\n'),
      fragmentShader: a.fragment,
      uniforms: {
        uColorA: { value: new THREE.Color(a.colorA) },
        uColorB: { value: new THREE.Color(a.colorB) },
        uFresnel: { value: a.uniforms.uFresnel ?? 0.45 },
        uMossBlend: { value: a.uniforms.uMossBlend ?? 0.22 },
        uMoisture: { value: a.uniforms.uMoisture ?? 0.55 },
        uUvScale: { value: a.uniforms.uUvScale ?? 2.0 },
        uTime: { value: 0 },
      },
    });
    entityShaderCacheRef.current.set(key, mat);
    return mat;
  };

  // Three.js object handles stored in refs for reactive updates
  const threeRef = useRef<{
    scene: THREE.Scene;
    renderer: THREE.WebGLRenderer;
    perspCam: THREE.PerspectiveCamera;
    orthoCam: THREE.OrthographicCamera;
    activeCam: THREE.Camera;
    controls: OrbitControls;
    transform: TransformControls;
    dirLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    ambientLight: THREE.AmbientLight;
    terrainMesh: THREE.Mesh;
    waterMesh: THREE.Mesh;
    terrainScatterGroup: THREE.Group;
    sunDiscMesh: THREE.Mesh;
    skyDome: THREE.Mesh;
    skyUniforms: { uSunDir: { value: THREE.Vector3 }; uTime: { value: number }; uNightFactor: { value: number }; uHorizonColor: { value: THREE.Color } };
    clothGroup: THREE.Group;
    smokeIM: THREE.InstancedMesh;
    smokeSeeds: Float32Array;
    chunkGridGroup: THREE.Group;
    activeChunkBox: THREE.LineSegments;
    brushRing: THREE.Mesh;
    grainsInstanced: THREE.InstancedMesh;
    lodBuildingsIM: THREE.InstancedMesh;
    lodBuildingRoofsIM: THREE.InstancedMesh;
    lodTreesIM: THREE.InstancedMesh;
    lodTreeTrunksIM: THREE.InstancedMesh;
    lodAgentsIM: THREE.InstancedMesh;
    lodLanternsIM: THREE.InstancedMesh;
    leavesInstanced: THREE.InstancedMesh;
    leafSeeds: Float32Array;
    waterUniforms: { uWaterTime: { value: number }; uSunDir: { value: THREE.Vector3 } };
    windUniforms: { uWindTime: { value: number }; uWindStrength: { value: number } };
    vfxUniforms: {
      uPomStrength: { value: number };
      uSnowAmount: { value: number };
      uNightFactor: { value: number };
      uContactAo: { value: number };
      uWaterLevel: { value: number };
      uTerrainBounds: { value: THREE.Vector4 };
      uTerrainHRange: { value: THREE.Vector2 };
      uTerrainHeightTex: { value: THREE.Texture | null };
      uWorldOrigin: { value: THREE.Vector2 };
      uWorldSize: { value: THREE.Vector2 };
      uTrackCenter: { value: THREE.Vector2 };
      uTrackSpan: { value: number };
      uBakedLightMap: { value: THREE.Texture | null };
      uTrackMap: { value: THREE.Texture | null };
    };
    terrainHeightTex: THREE.DataTexture | null;
    usingGlbBuildingLod: boolean;
    fractureMgr: VoronoiFractureManager;
    trackBuf: TrackDeformationBuffer;
    extraProceduralGroup: THREE.Group;
    godRaysGroup: THREE.Group;
    horizonClipmap: THREE.Group | null;
    interiorWindows: THREE.InstancedMesh | null;
    bakedLightTex: THREE.CanvasTexture | null;
    animTimeSec: number;
    sceneParticles: THREE.Points;
    selectionHelper: THREE.BoxHelper;
    entityMap: Map<string, THREE.Group>;
    composer: EffectComposer;
    envTexture: THREE.Texture | null;
    isDraggingGizmo: boolean;
    isSculpting: boolean;
    lastOccludedCount: number;
  } | null>(null);
  // Last terrain height the camera was framed on; terrain that sinks
  // or rises far from it re-frames vertically (x/z user pan preserved).
  const framedTerrainYRef = useRef<number | null>(null);
  const framedTerrainSigRef = useRef<string | null>(null);
  const terrainBuildSigRef = useRef<string>('');
  const chunkGridSigRef = useRef<string>('');
  // Refs for path tracer useEffect to access main useEffect variables
  const viewportWidthRef = useRef<number>(0);
  const viewportHeightRef = useRef<number>(0);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);

  // Initialize Three.js WebGL/WebGPU context once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 500;

    // Create WebGL renderer
    let renderer: THREE.WebGLRenderer | null = null;
    let gl: WebGLRenderingContext | null = null;
    let isSoftwareGl = false;
    let webglInitError: string | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      gl = renderer.getContext();
      try {
        const dbg = gl!.getExtension('WEBGL_debug_renderer_info');
        if (dbg) {
          const rendererStr = String(gl!.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
          isSoftwareGl = /SwiftShader|llvmpipe|Software|Mesa/i.test(rendererStr);
        }
      } catch {
        isSoftwareGl = false;
      }
      if (renderer) {
        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.0));
        renderer.setSize(width, height);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.08;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = true;
        renderer.domElement.style.display = 'block';
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        container.appendChild(renderer.domElement);
        renderer.domElement.style.display = 'block';
        renderer.domElement.style.maxWidth = '100%';
      }
    } catch (e) {
      webglInitError = e instanceof Error ? e.message : 'WebGL renderer creation failed';
      console.error('[SceneViewport3D] WebGL init failed:', webglInitError);
    }

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      console.warn('[SceneViewport3D] WebGL context lost — awaiting restore');
    };
    const handleContextRestored = () => {
      console.info('[SceneViewport3D] WebGL context restored — re-uploading resources');
      terrainBuildSigRef.current = '';
      chunkGridSigRef.current = '';
      const ctxNow = threeRef.current;
      if (ctxNow) {
        (ctxNow.terrainMesh.material as THREE.Material).needsUpdate = true;
        (ctxNow.waterMesh.material as THREE.Material).needsUpdate = true;
        ctxNow.entityMap.forEach((grp) => {
          grp.traverse((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            if (Array.isArray(m.material)) m.material.forEach((mat) => { mat.needsUpdate = true; });
            else if (m.material) m.material.needsUpdate = true;
          });
        });
      }
    };
    if (!renderer) {
      // WebGL failed — show error UI instead of crashing
      container.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;width:100%;background:#0F141A;color:#DFE2EC;font-family:sans-serif;">
          <div style="font-size:48px;margin-bottom:8px;">&#xe000;</div>
          <div style="font-size:18px;font-weight:600;margin-bottom:4px;">WebGL not available</div>
          <div style="font-size:14px;color:#A8ABB4;">The 3D viewport could not initialize. The rest of the editor still works.</div>
        </div>
      `;
      return;
    }
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#131922');
    scene.fog = new THREE.FogExp2('#131922', 0.012);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;

    const perspCam = new THREE.PerspectiveCamera(46, width / height, 0.1, 450);
    perspCam.position.set(13, 10.5, 14.5);

    // Store refs for path tracer useEffect
    viewportWidthRef.current = width;
    viewportHeightRef.current = height;
    sceneRef.current = scene;
    perspCamRef.current = perspCam;

    const frustumSize = 22;
    const aspect = width / height;
    const orthoCam = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      0.1,
      400
    );
    orthoCam.position.set(0, 26, 0.01);

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.rotateSpeed = settings.mouseSensitivity ?? 0.45;
    controls.zoomSpeed = settings.zoomSensitivity ?? 0.65;
    controls.panSpeed = settings.panSensitivity ?? 0.65;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: null as unknown as THREE.MOUSE,
    };
    if ('zoomToCursor' in controls) {
      (controls as unknown as { zoomToCursor: boolean }).zoomToCursor = true;
    }
    // Free 3-axis panning (X, Y vertical elevation, and Z) like Blender/Godot
    controls.screenSpacePanning = true;
    controls.target.set(0, 1.0, 0);
    if (lockRotate) controls.enableRotate = false;
    controls.maxPolarAngle = Math.PI * 0.96;

    const transform = new TransformControls(perspCam, renderer.domElement);
    transform.setSize(0.85);
    scene.add(transform.getHelper());

    const hemiLight = new THREE.HemisphereLight('#5B82A8', '#2A231E', 0.65);
    scene.add(hemiLight);

    const ambientLight = new THREE.AmbientLight('#7F9FB8', 0.22);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight('#FFE0AD', 2.25);
    dirLight.position.set(18, 24, 14);
    dirLight.castShadow = true;
    // Shadow map size from settings (tier-driven)
    const shadowSize = isSoftwareGl ? Math.min(1024, settings.shadowMapSize) : settings.shadowMapSize;
    dirLight.shadow.mapSize.set(shadowSize, shadowSize);
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 90;
    const d = 24;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0003;
    dirLight.shadow.normalBias = 0.04;
    scene.add(dirLight);

    // Terrain mesh — multi-texture 1K Poly Haven PBR splat across Grass, Dirt, Mud, Rock, Sand & Cobble
    const tLoader = new THREE.TextureLoader();
    terrainTexLoaderRef.current = tLoader;
    const loadRepTex = (url: string, isColor: boolean) => {
      const tx = tLoader.load(url);
      tx.wrapS = THREE.RepeatWrapping;
      tx.wrapT = THREE.RepeatWrapping;
      if (isColor) tx.colorSpace = THREE.SRGBColorSpace;
      tx.anisotropy = 4;
      return tx;
    };
    const pbrSets = {
      grass: { map: loadRepTex('./assets/textures/grass_diff.jpg', true), nor: loadRepTex('./assets/textures/grass_nor.jpg', false), rough: loadRepTex('./assets/textures/grass_rough.jpg', false) },
      dirt: { map: loadRepTex('./assets/textures/dirt_diff.jpg', true), nor: loadRepTex('./assets/textures/dirt_nor.jpg', false) },
      mud: { map: loadRepTex('./assets/textures/mud_diff.jpg', true), nor: loadRepTex('./assets/textures/mud_nor.jpg', false) },
      rock: { map: loadRepTex('./assets/textures/rock_diff.jpg', true), nor: loadRepTex('./assets/textures/rock_nor.jpg', false) },
      sand: { map: loadRepTex('./assets/textures/sand_diff.jpg', true), nor: loadRepTex('./assets/textures/sand_nor.jpg', false) },
      cobble: { map: loadRepTex('./assets/textures/cobble_diff.jpg', true), nor: loadRepTex('./assets/textures/cobble_nor.jpg', false), disp: loadRepTex('./assets/textures/cobble_disp.jpg', false) },
      snow: { map: loadRepTex('./assets/textures/snow_diff.jpg', true), nor: loadRepTex('./assets/textures/snow_nor.jpg', false), rough: loadRepTex('./assets/textures/snow_rough.jpg', false) },
    };
    terrainPbrRef.current = pbrSets;

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: pbrSets.grass.map,
      normalMap: pbrSets.grass.nor,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.22,
      side: THREE.DoubleSide,
    });
    const terrainGraph = installGraphShader(terrainMat);
    terrainGraph.uMicroDetail.value = 1;
    // Shared uniforms for Gerstner waves, wind, POM, Snow/SSS, Baked Lightmap/AO & Track Deformation
    const waterUniforms = {
      uWaterTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
    };
    const windUniforms = {
      uWindTime: { value: 0 },
      uWindStrength: { value: 0.42 },
    };
    const trackBuf = createTrackDeformationBuffer(534, 606, 220);
    const vfxUniforms = {
      uPomStrength: { value: 0.045 },
      uSnowAmount: { value: displayFlags.snowMode ? 1.0 : 0.0 },
      uNightFactor: { value: 0.0 },
      uContactAo: { value: displayFlags.contactAo !== false ? 1.0 : 0.0 },
      uWaterLevel: { value: -0.35 },
      uTerrainBounds: { value: new THREE.Vector4(0, 0, 1200, 1200) },
      uTerrainHRange: { value: new THREE.Vector2(-5, 30) },
      uTerrainHeightTex: { value: null as THREE.Texture | null },
      uWorldOrigin: { value: new THREE.Vector2(0, 0) },
      uWorldSize: { value: new THREE.Vector2(1200, 1200) },
      uTrackCenter: { value: new THREE.Vector2(534, 606) },
      uTrackSpan: { value: 220.0 },
      uBakedLightMap: { value: null as THREE.Texture | null },
      uTrackMap: { value: trackBuf.texture as THREE.Texture | null },
    };
    // 1x1 white fallback texture so samplers are always bound
    const dummyWhiteData = new Uint8Array([0, 0, 0, 255]);
    const dummyLightTex = new THREE.DataTexture(dummyWhiteData, 1, 1);
    dummyLightTex.needsUpdate = true;
    vfxUniforms.uBakedLightMap.value = dummyLightTex;
    vfxUniforms.uTerrainHeightTex.value = dummyLightTex;

    // Inject 6-element PBR splat + 4-step POM + per-material roughness + baked AO/light + snow SSS + tracks + underwater caustics + wet shoreline + Contact AO
    const baseTerrainCompile = terrainMat.onBeforeCompile;
    terrainMat.onBeforeCompile = (shader, r) => {
      baseTerrainCompile.call(terrainMat, shader, r);
      shader.uniforms.uTexGrass = { value: pbrSets.grass.map };
      shader.uniforms.uTexDirt = { value: pbrSets.dirt.map };
      shader.uniforms.uTexMud = { value: pbrSets.mud.map };
      shader.uniforms.uTexRock = { value: pbrSets.rock.map };
      shader.uniforms.uTexSand = { value: pbrSets.sand.map };
      shader.uniforms.uTexCobble = { value: pbrSets.cobble.map };
      shader.uniforms.uTexCobbleDisp = { value: pbrSets.cobble.disp };
      shader.uniforms.uTexSnow = { value: pbrSets.snow.map };
      shader.uniforms.uSplatOn = { value: 1 };
      shader.uniforms.uSunDir = waterUniforms.uSunDir;
      shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
      shader.uniforms.uPomStrength = vfxUniforms.uPomStrength;
      shader.uniforms.uSnowAmount = vfxUniforms.uSnowAmount;
      shader.uniforms.uNightFactor = vfxUniforms.uNightFactor;
      shader.uniforms.uContactAo = vfxUniforms.uContactAo;
      shader.uniforms.uWaterLevel = vfxUniforms.uWaterLevel;
      shader.uniforms.uWorldOrigin = vfxUniforms.uWorldOrigin;
      shader.uniforms.uWorldSize = vfxUniforms.uWorldSize;
      shader.uniforms.uTrackCenter = vfxUniforms.uTrackCenter;
      shader.uniforms.uTrackSpan = vfxUniforms.uTrackSpan;
      shader.uniforms.uBakedLightMap = vfxUniforms.uBakedLightMap;
      shader.uniforms.uTrackMap = vfxUniforms.uTrackMap;
      shader.vertexShader =
        'attribute vec4 aSplatA;\nattribute vec2 aSplatB;\nvarying vec4 vSplatA;\nvarying vec2 vSplatB;\n' +
        shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvSplatA = aSplatA;\nvSplatB = aSplatB;'
        );
      shader.fragmentShader =
        'uniform sampler2D uTexGrass;\nuniform sampler2D uTexDirt;\nuniform sampler2D uTexMud;\n' +
        'uniform sampler2D uTexRock;\nuniform sampler2D uTexSand;\nuniform sampler2D uTexCobble;\nuniform sampler2D uTexSnow;\n' +
        'uniform sampler2D uTexCobbleDisp;\n' +
        'uniform sampler2D uBakedLightMap;\nuniform sampler2D uTrackMap;\n' +
        'uniform vec3 uSunDir;\nuniform vec2 uWorldOrigin;\nuniform vec2 uWorldSize;\n' +
        'uniform vec2 uTrackCenter;\nuniform float uTrackSpan;\nuniform float uWaterTime;\nuniform float uWaterLevel;\nuniform float uContactAo;\n' +
        'uniform float uPomStrength;\nuniform float uSnowAmount;\nuniform float uNightFactor;\n' +
        'uniform float uSplatOn;\nvarying vec4 vSplatA;\nvarying vec2 vSplatB;\n' +
        shader.fragmentShader
          .replace(
            '#include <map_fragment>',
            [
              '#ifdef USE_MAP',
              '  float niuTrackD = 0.0;',
              '  vec2 trUv = (vNiuWP.xz - (uTrackCenter - vec2(uTrackSpan * 0.5))) / max(1.0, uTrackSpan);',
              '  if (trUv.x > 0.0 && trUv.x < 1.0 && trUv.y > 0.0 && trUv.y < 1.0) {',
              '    niuTrackD = clamp(texture2D(uTrackMap, trUv).r, 0.0, 1.0);',
              '  }',
              '  if (uSplatOn > 0.5) {',
              '    vec3 vViewDirT = normalize(cameraPosition - vNiuWP);',
              '    // 4-step Parallax Occlusion Mapping (POM) driven by real ambientCG _disp.jpg heightmaps',
              '    vec2 uvFine = vNiuWP.xz * 0.22;',
              '    float pomMask = clamp(vSplatA.z + vSplatA.w + vSplatB.y, 0.0, 1.0);',
              '    vec2 pStep = vViewDirT.xz * (uPomStrength * pomMask * 0.16);',
              '    vec2 pUv = uvFine;',
              '    float hBest = 0.5;',
              '    for (int pi = 0; pi < 4; pi++) {',
              '      float hC = texture2D(uTexCobbleDisp, pUv).r;',
              '      float hM = dot(texture2D(uTexMud, pUv).rgb, vec3(0.333));',
              '      float hR = dot(texture2D(uTexRock, pUv * 0.85).rgb, vec3(0.333));',
              '      float hS = mix(mix(hM, hR, clamp(vSplatA.w, 0.0, 1.0)), hC, clamp(vSplatB.y, 0.0, 1.0));',
              '      pUv -= pStep * (1.0 - hS);',
              '      hBest = hS;',
              '    }',
              '    uvFine = pUv;',
              '    // Rotated macro anti-tiling UV + auto slope-rock strata + wet sheen (Godot parity v32)',
              '    vec2 uvMacro = mat2(0.866, -0.5, 0.5, 0.866) * (vNiuWP.xz * 0.042) + vec2(0.37, 0.71);',
              '    vec3 cG = mix(texture2D(uTexGrass, uvFine).rgb, texture2D(uTexGrass, uvMacro).rgb, 0.32);',
              '    vec3 cD = mix(texture2D(uTexDirt, uvFine).rgb, texture2D(uTexDirt, uvMacro).rgb, 0.30);',
              '    vec3 cM = mix(texture2D(uTexMud, uvFine).rgb, texture2D(uTexMud, uvMacro).rgb, 0.28);',
              '    vec3 cR = mix(texture2D(uTexRock, uvFine * 0.85).rgb, texture2D(uTexRock, uvMacro).rgb, 0.35);',
              '    vec3 cS = mix(texture2D(uTexSand, uvFine * 1.1).rgb, texture2D(uTexSand, uvMacro).rgb, 0.30);',
              '    vec3 cC = texture2D(uTexCobble, uvFine).rgb;',
              '    float wSum = max(0.0001, vSplatA.x + vSplatA.y + vSplatA.z + vSplatA.w + vSplatB.x + vSplatB.y);',
              '    vec3 splat = (cG * vSplatA.x + cD * vSplatA.y + cM * vSplatA.z + cR * vSplatA.w + cS * vSplatB.x + cC * vSplatB.y) / wSum;',
              '    float slopeF = 1.0 - clamp(normalize(vNiuWN).y, 0.0, 1.0);',
              '    float autoRock = smoothstep(0.14, 0.32, slopeF);',
              '    splat = mix(splat, cR, autoRock * 0.82);',
              '    // Self-shadow micro-occlusion inside POM crevices & carved mud tracks',
              '    float pomAo = mix(1.0, 0.78 + 0.22 * hBest, uContactAo);',
              '    float dampDark = mix(1.0, 0.68, clamp(vSplatA.z * 0.9, 0.0, 1.0));',
              '    diffuseColor.rgb *= mix(vec3(1.0), splat * 1.22 * pomAo * dampDark, 0.90);',
              '    diffuseColor.rgb *= (1.0 - niuTrackD * 0.34);',
              '    // Baked contact AO under village buildings + slope crevice darkening',
              '    vec2 lmUv = (vNiuWP.xz - uWorldOrigin) / max(vec2(1.0), uWorldSize);',
              '    vec4 lm = (lmUv.x > 0.0 && lmUv.x < 1.0 && lmUv.y > 0.0 && lmUv.y < 1.0) ? texture2D(uBakedLightMap, lmUv) : vec4(0.0, 0.0, 0.0, 1.0);',
              '    float creviceAo = 1.0 - smoothstep(0.08, 0.45, slopeF) * 0.22;',
              '    diffuseColor.rgb *= mix(1.0, mix(0.56, 1.0, lm.a) * creviceAo, uContactAo);',
              '    // Wet shoreline splash band (0..0.65m above water) & underwater caustics',
              '    float shoreH = vNiuWP.y - uWaterLevel;',
              '    if (shoreH >= 0.0 && shoreH < 0.65) {',
              '      float wetShore = 1.0 - smoothstep(0.0, 0.65, shoreH);',
              '      diffuseColor.rgb *= mix(1.0, 0.72, wetShore);',
              '    } else if (shoreH < 0.0) {',
              '      float dSub = -shoreH;',
              '      vec2 cp = vNiuWP.xz * 0.55;',
              '      float c1 = sin(cp.x * 2.1 + uWaterTime * 1.6 + cos(cp.y * 1.8 - uWaterTime * 1.2));',
              '      float c2 = cos(cp.y * 2.5 - uWaterTime * 1.4 + sin(cp.x * 1.6 + uWaterTime * 1.0));',
              '      float caus = pow(clamp(abs(c1 * c2), 0.0, 1.0), 3.0) * exp(-dSub * 0.36);',
              '      diffuseColor.rgb += vec3(0.28, 0.56, 0.62) * caus * (1.0 - uNightFactor * 0.85) * 0.62;',
              '    }',
              '    // Winter Snow Mode: sculpted drift tint, sky-blue shadows, warm SSS ridges & carved tracks',
              '    if (uSnowAmount > 0.01) {',
              '      float upN = clamp(normalize(vNiuWN).y, 0.0, 1.0);',
              '      float drift = 0.5 + 0.5 * sin(vNiuWP.x * 0.055 + cos(vNiuWP.z * 0.048) * 1.6);',
              '      float snowMask = clamp((smoothstep(0.42, 0.85, upN) * 0.90 + drift * 0.14) * uSnowAmount * (1.0 - niuTrackD * 0.72), 0.0, 1.0);',
              '      float ndl = max(dot(normalize(vNiuWN), normalize(uSunDir)), 0.0);',
              '      vec3 snowTex = texture2D(uTexSnow, vNiuWP.xz * 0.16).rgb;',
              '      vec3 snowShadow = vec3(0.28, 0.44, 0.68) * (0.78 + snowTex * 0.36);',
              '      vec3 snowLit = vec3(0.84, 0.87, 0.92) * (0.74 + snowTex * 0.34);',
              '      vec3 snowCol = mix(snowShadow, snowLit, smoothstep(0.12, 0.72, ndl));',
              '      float sssRim = pow(clamp(dot(vViewDirT, -normalize(uSunDir)), 0.0, 1.0), 3.0) * smoothstep(0.2, 0.7, drift);',
              '      snowCol += vec3(0.95, 0.64, 0.40) * sssRim * 0.24;',
              '      diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowMask);',
              '      // Subtle ice-blue track wall edge',
              '      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.34, 0.52), smoothstep(0.25, 0.75, niuTrackD) * uSnowAmount * 0.48);',
              '    }',
              '  } else {',
              '    vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
              '    diffuseColor *= sampledDiffuseColor;',
              '  }',
              '#endif',
            ].join('\n')
          )
          .replace(
            '#include <roughnessmap_fragment>',
            [
              '#include <roughnessmap_fragment>',
              'if (uSplatOn > 0.5) {',
              '  float wSumR = max(0.0001, vSplatA.x + vSplatA.y + vSplatA.z + vSplatA.w + vSplatB.x + vSplatB.y);',
              '  float rMat = (0.94 * vSplatA.x + 0.86 * vSplatA.y + 0.34 * vSplatA.z + 0.76 * vSplatA.w + 0.84 * vSplatB.x + 0.62 * vSplatB.y) / wSumR;',
              '  float wetShoreR = 1.0 - smoothstep(0.0, 0.65, max(0.0, vNiuWP.y - uWaterLevel));',
              '  roughnessFactor = mix(mix(rMat, 0.24, wetShoreR * 0.75), 0.46, uSnowAmount * 0.82);',
              '}',
            ].join('\n')
          )
          .replace(
            '#include <dithering_fragment>',
            [
              '{',
              '  vec2 lmUvE = (vNiuWP.xz - uWorldOrigin) / max(vec2(1.0), uWorldSize);',
              '  if (lmUvE.x > 0.0 && lmUvE.x < 1.0 && lmUvE.y > 0.0 && lmUvE.y < 1.0) {',
              '    vec3 bakedGlow = texture2D(uBakedLightMap, lmUvE).rgb;',
              '    gl_FragColor.rgb += bakedGlow * (0.10 + 1.05 * uNightFactor);',
              '  }',
              '}',
              '#include <dithering_fragment>',
            ].join('\n')
          );
    };
    terrainMat.customProgramCacheKey = () => 'niu-terrain-splat-v34';
    const terrainMesh = new THREE.Mesh(new THREE.BufferGeometry(), terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = false;
    // Terrain bounds move (digging/erosion): never cull it out.
    terrainMesh.frustumCulled = false;
    terrainMesh.name = 'niu_terrain_mesh';
    scene.add(terrainMesh);

    // GPU-instanced grass tufts, wheat crop rows, rocks & riverbank reeds
    const terrainScatterGroup = new THREE.Group();
    terrainScatterGroup.name = 'niu_terrain_scatter';
    scene.add(terrainScatterGroup);

    // Visible glowing solar sphere moving along the real 30-min day/night arc
    const sunDiscMesh = new THREE.Mesh(
      new THREE.SphereGeometry(22, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#FFF2C6', fog: false })
    );
    sunDiscMesh.name = 'niu_sun_disc';
    scene.add(sunDiscMesh);

    // Procedural Atmospheric Sky Dome (Rayleigh gradient, Mie solar halo, drifting sunlit clouds, night stars)
    const skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
      uTime: { value: 0 },
      uNightFactor: { value: 0 },
      uHorizonColor: { value: new THREE.Color('#C2D9EB') },
    };
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: skyUniforms,
      vertexShader: [
        'varying vec3 vSkyDir;',
        'void main() {',
        '  vSkyDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}',
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uSunDir;',
        'uniform float uTime;',
        'uniform float uNightFactor;',
        'uniform vec3 uHorizonColor;',
        'varying vec3 vSkyDir;',
        'float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
        'float sNoise(vec2 p) {',
        '  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x), f.y);',
        '}',
        'void main() {',
        '  vec3 d = normalize(vSkyDir);',
        '  float h = clamp(d.y, 0.0, 1.0);',
        '  vec3 zenithDay = vec3(0.18, 0.41, 0.72);',
        '  vec3 zenithNight = vec3(0.03, 0.06, 0.14);',
        '  vec3 zenith = mix(zenithDay, zenithNight, uNightFactor);',
        '  vec3 horizon = mix(uHorizonColor, vec3(0.08, 0.13, 0.22), uNightFactor);',
        '  vec3 col = mix(horizon, zenith, pow(h, 0.56));',
        '  vec3 sd = normalize(uSunDir);',
        '  float sunCos = max(dot(d, sd), 0.0);',
        '  col += mix(vec3(1.0, 0.88, 0.65), vec3(0.55, 0.68, 0.90), uNightFactor) * (pow(sunCos, 12.0) * 0.22 + pow(sunCos, 180.0) * 0.95);',
        '  if (d.y > 0.04) {',
        '    vec2 cuv = d.xz / (d.y + 0.18) * 1.35 + vec2(uTime * 0.011, uTime * 0.005);',
        '    float cl = sNoise(cuv + sin(cuv.yx * 0.85) * 0.25);',
        '    float mask = smoothstep(0.50, 0.80, cl) * smoothstep(0.04, 0.28, d.y);',
        '    vec3 cloudCol = mix(vec3(0.95, 0.94, 0.90), vec3(0.18, 0.24, 0.34), uNightFactor);',
        '    col = mix(col, cloudCol, mask * 0.56);',
        '  }',
        '  if (uNightFactor > 0.2 && d.y > 0.08) {',
        '    float st = step(0.9965, sHash(floor(d.xz / max(0.08, d.y) * 260.0)));',
        '    col += vec3(0.85, 0.90, 1.0) * st * (uNightFactor - 0.2) * 0.9;',
        '  }',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), skyMat);
    skyDome.scale.setScalar(1800);
    skyDome.frustumCulled = false;
    skyDome.name = 'niu_sky_dome';
    scene.add(skyDome);

    // GPU-Instanced Village Hearth Smoke & Forge Embers (anchored over hot structures tempK > 380)
    const SMOKE_COUNT = 220;
    const smokeGeo = new THREE.DodecahedronGeometry(0.65, 1);
    const smokeMat = new THREE.MeshStandardMaterial({
      color: '#D5D8DC',
      roughness: 0.98,
      metalness: 0.0,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const smokeIM = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_COUNT);
    smokeIM.frustumCulled = false;
    smokeIM.count = 0;
    smokeIM.name = 'niu_village_smoke';
    const smokeSeeds = new Float32Array(SMOKE_COUNT * 4);
    for (let i = 0; i < SMOKE_COUNT; i++) {
      smokeSeeds[i * 4 + 0] = Math.random(); // phase 0..1
      smokeSeeds[i * 4 + 1] = (Math.random() - 0.5) * 0.9; // x jitter
      smokeSeeds[i * 4 + 2] = (Math.random() - 0.5) * 0.9; // z jitter
      smokeSeeds[i * 4 + 3] = 0.7 + Math.random() * 0.9; // size mul
    }
    scene.add(smokeIM);

    // Gerstner-wave realistic water shader (real rolling vertex waves + Fresnel + glints + foam)
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#19647A',
      roughness: 0.11,
      metalness: 0.28,
      transparent: true,
      opacity: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const waterGraph = installGraphShader(waterMat);
    waterGraph.uMossOn.value = 0;
    const baseWaterCompile = waterMat.onBeforeCompile;
    const gerstnerVertGlsl = buildGerstnerGlslVertex();
    waterMat.onBeforeCompile = (shader, r) => {
      baseWaterCompile.call(waterMat, shader, r);
      shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
      shader.uniforms.uSunDir = waterUniforms.uSunDir;
      shader.uniforms.uTerrainHeightTex = vfxUniforms.uTerrainHeightTex;
      shader.uniforms.uTerrainBounds = vfxUniforms.uTerrainBounds;
      shader.uniforms.uTerrainHRange = vfxUniforms.uTerrainHRange;
      shader.uniforms.uWaterLevel = vfxUniforms.uWaterLevel;
      shader.vertexShader =
        'uniform float uWaterTime;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>\n${gerstnerVertGlsl}`
        );
      shader.fragmentShader =
        'uniform float uWaterTime;\nuniform vec3 uSunDir;\nuniform sampler2D uTerrainHeightTex;\nuniform vec4 uTerrainBounds;\nuniform vec2 uTerrainHRange;\nuniform float uWaterLevel;\n' +
        shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          [
            '{',
            '  vec2 wp = vNiuWP.xz;',
            '  float w1 = sin(wp.x * 0.48 + uWaterTime * 1.45 + cos(wp.y * 0.34 - uWaterTime * 0.9));',
            '  float w2 = cos(wp.y * 0.62 - uWaterTime * 1.15 + sin(wp.x * 0.29 + uWaterTime * 0.7));',
            '  float w3 = sin((wp.x + wp.y) * 1.15 + uWaterTime * 2.2) * 0.45;',
            '  vec3 wN = normalize(vec3((w1 + w3) * 0.11, 1.0, (w2 - w3) * 0.11));',
            '  vec3 wV = normalize(cameraPosition - vNiuWP);',
            '  // Real terrain-depth absorption & animated shore foam (zero extra depth pass!)',
            '  vec2 hUv = clamp((wp - uTerrainBounds.xy) / max(vec2(1.0), uTerrainBounds.zw), 0.0, 1.0);',
            '  float bedNorm = texture2D(uTerrainHeightTex, hUv).r;',
            '  float bedH = mix(uTerrainHRange.x, uTerrainHRange.y, bedNorm);',
            '  float waterDepth = max(0.0, uWaterLevel - bedH);',
            '  float depthT = smoothstep(0.0, 3.8, waterDepth);',
            '  // physicallybased.info Water IOR 1.333 => F0 = 0.02 Schlick Fresnel',
            '  float fres = 0.02 + 0.98 * pow(clamp(1.0 - max(dot(wN, wV), 0.0), 0.0, 1.0), 5.0);',
            '  vec3 deepCol = vec3(0.04, 0.23, 0.33);',
            '  vec3 shallowCol = vec3(0.18, 0.62, 0.60);',
            '  vec3 skyCol = vec3(0.56, 0.74, 0.87);',
            '  vec3 wCol = mix(shallowCol, deepCol, depthT);',
            '  wCol = mix(wCol, skyCol, clamp(fres * 0.78, 0.0, 0.82));',
            '  vec3 wH = normalize(uSunDir + wV);',
            '  float spec = pow(max(dot(wN, wH), 0.0), 96.0) * 1.45;',
            '  float shoreMask = 1.0 - smoothstep(0.0, 0.85, waterDepth);',
            '  float shoreRipple = smoothstep(0.35, 0.92, sin(waterDepth * 14.0 - uWaterTime * 3.1 + w1 * 2.2) * 0.5 + 0.5);',
            '  float shoreFoam = shoreMask * (0.42 + 0.58 * shoreRipple) * 0.72;',
            '  float crestFoam = smoothstep(0.18, 0.44, vNiuWP.y - uWaterLevel) * 0.28;',
            '  float foam = clamp(smoothstep(1.18, 1.55, w1 + w2 * 0.6) * 0.16 + crestFoam + shoreFoam, 0.0, 0.92);',
            '  float alphaMix = mix(0.45, 0.86, clamp(depthT * 0.85 + fres * 0.35, 0.0, 1.0));',
            '  gl_FragColor.rgb = mix(gl_FragColor.rgb, wCol, alphaMix) + vec3(1.0, 0.93, 0.78) * spec + vec3(0.86, 0.94, 0.97) * foam;',
            '  gl_FragColor.a = max(gl_FragColor.a, clamp(0.35 + depthT * 0.58 + shoreFoam * 0.5, 0.0, 0.96));',
            '}',
            '#include <dithering_fragment>',
          ].join('\n')
        );
    };
    waterMat.customProgramCacheKey = () => 'niu-water-shader-v34';
    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 96, 96), waterMat);
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.receiveShadow = true;
    waterMesh.name = 'niu_water_mesh';
    scene.add(waterMesh);

    // Fixed 10m Chunk Grid group & Active Chunk highlight
    const chunkGridGroup = new THREE.Group();
    scene.add(chunkGridGroup);

    const chunkBoxGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(CHUNK_SIZE_M, 0.4, CHUNK_SIZE_M));
    const activeChunkBox = new THREE.LineSegments(
      chunkBoxGeo,
      new THREE.LineBasicMaterial({ color: '#9ECAFF', transparent: true, opacity: 0.92 })
    );
    scene.add(activeChunkBox);

    // Brush cursor ring
    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const brushRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: '#9ECAFF', side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    brushRing.visible = false;
    scene.add(brushRing);

    // Granular DEM preview InstancedMesh (for Grains / Physics view mode)
    const grainGeo = new THREE.IcosahedronGeometry(0.08, 0);
    const grainMat = new THREE.MeshStandardMaterial({
      color: '#DEC592',
      roughness: 0.85,
      metalness: 0.05,
    });
    const grainsInstanced = new THREE.InstancedMesh(grainGeo, grainMat, settings.maxGrains);
    grainsInstanced.visible = false;
    scene.add(grainsInstanced);

    // 3-Tier GPU-Instanced LOD Layers (textured w/ ambientCG PBR maps + real per-building dimensions!)
    const lodPlasterPbr = getArchPbr('plaster', 1.6);
    const lodRoofPbr = getArchPbr('rooftiles', 2.2);
    const lodFoliagePbr = getArchPbr('moss', 1.6);
    const lodBarkPbr = getArchPbr('bark', 1.4);
    const lodFabricPbr = getArchPbr('fabric', 1.5);

    const lodBuildingGeo: THREE.BufferGeometry = new THREE.BoxGeometry(6.6, 4.6, 5.4);
    lodBuildingGeo.translate(0, 2.3, 0);
    ensureUv1ForAo(lodBuildingGeo);
    const lodBuildingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: lodPlasterPbr.map,
      normalMap: lodPlasterPbr.normalMap,
      roughnessMap: lodPlasterPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
    });
    const lodBuildingsIM = new THREE.InstancedMesh(lodBuildingGeo, lodBuildingMat, 400);
    lodBuildingsIM.castShadow = false;
    lodBuildingsIM.receiveShadow = true;
    lodBuildingsIM.frustumCulled = false;
    lodBuildingsIM.count = 0;
    scene.add(lodBuildingsIM);

    // Hot-swap distant building box proxy for authentic GLB-extracted gabled house mesh (1 draw call!)
    let unmountedForLod = false;
    void extractMergedLodGeometry('assets/3d/house_1.glb', 6.8).then((mergedGeo) => {
      if (unmountedForLod || !mergedGeo || !threeRef.current) return;
      const oldGeo = lodBuildingsIM.geometry;
      const oldMat = lodBuildingsIM.material as THREE.Material;
      lodBuildingsIM.geometry = mergedGeo;
      lodBuildingsIM.material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.04,
      });
      lodBuildingRoofsIM.visible = false;
      lodBuildingRoofsIM.count = 0;
      threeRef.current.usingGlbBuildingLod = true;
      lastLodEntityCount = -1; // force static LOD matrix refresh next frame
      oldGeo.dispose();
      oldMat.dispose();
    });

    const lodRoofGeo = new THREE.ConeGeometry(5.2, 2.8, 4);
    lodRoofGeo.rotateY(Math.PI / 4);
    lodRoofGeo.scale(1.06, 1.0, 0.9);
    lodRoofGeo.translate(0, 6.0, 0);
    ensureUv1ForAo(lodRoofGeo);
    const lodRoofMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: lodRoofPbr.map,
      normalMap: lodRoofPbr.normalMap,
      roughnessMap: lodRoofPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
    });
    const lodBuildingRoofsIM = new THREE.InstancedMesh(lodRoofGeo, lodRoofMat, 400);
    lodBuildingRoofsIM.castShadow = false;
    lodBuildingRoofsIM.receiveShadow = true;
    lodBuildingRoofsIM.frustumCulled = false;
    lodBuildingRoofsIM.count = 0;
    scene.add(lodBuildingRoofsIM);

    // Albion-style merged 3-lobe smooth rounded canopy with warm sunlit crown gradient!
    const buildAlbionCanopyGeo = () => {
      const lobeA = new THREE.IcosahedronGeometry(2.55, 1); lobeA.translate(0, 6.7, 0);
      const lobeB = new THREE.IcosahedronGeometry(1.95, 1); lobeB.translate(-1.65, 5.4, 0.85);
      const lobeC = new THREE.IcosahedronGeometry(1.85, 1); lobeC.translate(1.55, 5.5, -0.75);
      const lobes = [lobeA, lobeB, lobeC];
      let totV = 0;
      for (const l of lobes) totV += (l.index ? l.index.count : l.attributes.position.count);
      const pos = new Float32Array(totV * 3);
      const nrm = new Float32Array(totV * 3);
      const uv = new Float32Array(totV * 2);
      const col = new Float32Array(totV * 3);
      const cBot = new THREE.Color('#2E5D40');
      const cMid = new THREE.Color('#5FA33B');
      const cTop = new THREE.Color('#A4DA5A');
      const cTmp = new THREE.Color();
      let off = 0;
      for (const l of lobes) {
        const g = l.index ? l.toNonIndexed() : l;
        g.computeVertexNormals();
        const pa = g.attributes.position as THREE.BufferAttribute;
        const na = g.attributes.normal as THREE.BufferAttribute;
        for (let i = 0; i < pa.count; i++) {
          const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
          pos[(off + i) * 3] = x; pos[(off + i) * 3 + 1] = y; pos[(off + i) * 3 + 2] = z;
          nrm[(off + i) * 3] = na.getX(i); nrm[(off + i) * 3 + 1] = na.getY(i); nrm[(off + i) * 3 + 2] = na.getZ(i);
          uv[(off + i) * 2] = x * 0.22 + z * 0.14;
          uv[(off + i) * 2 + 1] = y * 0.22;
          const hFrac = Math.max(0, Math.min(1, (y - 3.6) / 5.4));
          if (hFrac < 0.5) cTmp.copy(cBot).lerp(cMid, hFrac * 2);
          else cTmp.copy(cMid).lerp(cTop, (hFrac - 0.5) * 2);
          col[(off + i) * 3] = cTmp.r; col[(off + i) * 3 + 1] = cTmp.g; col[(off + i) * 3 + 2] = cTmp.b;
        }
        off += pa.count;
        if (g !== l) g.dispose();
        l.dispose();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return geo;
    };
    const lodTreeGeo = buildAlbionCanopyGeo();
    ensureUv1ForAo(lodTreeGeo);
    const lodTreeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: lodFoliagePbr.map,
      normalMap: lodFoliagePbr.normalMap,
      roughnessMap: lodFoliagePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
    });
    const lodTreesIM = new THREE.InstancedMesh(lodTreeGeo, lodTreeMat, 500);
    lodTreesIM.castShadow = false;
    lodTreesIM.receiveShadow = true;
    lodTreesIM.frustumCulled = false;
    lodTreesIM.count = 0;
    scene.add(lodTreesIM);

    const lodTrunkGeo = new THREE.CylinderGeometry(0.28, 0.48, 4.4, 6);
    lodTrunkGeo.translate(0, 2.2, 0);
    ensureUv1ForAo(lodTrunkGeo);
    const lodTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x9b7e62,
      map: lodBarkPbr.map,
      normalMap: lodBarkPbr.normalMap,
      roughnessMap: lodBarkPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
    });
    const lodTreeTrunksIM = new THREE.InstancedMesh(lodTrunkGeo, lodTrunkMat, 500);
    lodTreeTrunksIM.castShadow = false;
    lodTreeTrunksIM.receiveShadow = true;
    lodTreeTrunksIM.frustumCulled = false;
    lodTreeTrunksIM.count = 0;
    scene.add(lodTreeTrunksIM);

    const lodAgentGeo = new THREE.CapsuleGeometry(0.28, 1.15, 4, 6);
    lodAgentGeo.translate(0, 0.85, 0);
    ensureUv1ForAo(lodAgentGeo);
    const lodAgentMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: lodFabricPbr.map,
      normalMap: lodFabricPbr.normalMap,
      roughnessMap: lodFabricPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
    });
    const lodAgentsIM = new THREE.InstancedMesh(lodAgentGeo, lodAgentMat, 400);
    lodAgentsIM.castShadow = false;
    lodAgentsIM.receiveShadow = true;
    lodAgentsIM.frustumCulled = false;
    lodAgentsIM.count = 0;
    scene.add(lodAgentsIM);

    // 1-draw-call glowing lantern proxy layer for distant street/plaza/dock lanterns (replaces 34k-tri GLBs!)
    const lodLanternGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.48, 6);
    lodLanternGeo.translate(0, 0.34, 0);
    const lodLanternMat = new THREE.MeshBasicMaterial({ color: '#FFD47F' });
    const lodLanternsIM = new THREE.InstancedMesh(lodLanternGeo, lodLanternMat, 120);
    lodLanternsIM.frustumCulled = false;
    lodLanternsIM.count = 0;
    scene.add(lodLanternsIM);

    // GPU-instanced drifting falling leaves (Sifu golden olive & amber canopy drift)
    const LEAF_COUNT = 340;
    const leafGeo = new THREE.PlaneGeometry(0.32, 0.18);
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const leavesInstanced = new THREE.InstancedMesh(leafGeo, leafMat, LEAF_COUNT);
    leavesInstanced.frustumCulled = false;
    leavesInstanced.castShadow = false;
    leavesInstanced.receiveShadow = false;
    leavesInstanced.name = 'niu_drifting_leaves';
    const leafSeeds = new Float32Array(LEAF_COUNT * 4);
    const leafPalette = ['#C88A3B', '#A89B3E', '#D8A24A', '#6D8C3F', '#B66335'];
    const leafCol = new THREE.Color();
    const leafDummy = new THREE.Object3D();
    for (let i = 0; i < LEAF_COUNT; i++) {
      const lx = 534 + (Math.random() - 0.5) * 320;
      const ly = 4 + Math.random() * 24;
      const lz = 606 + (Math.random() - 0.5) * 320;
      leafSeeds[i * 4 + 0] = lx;
      leafSeeds[i * 4 + 1] = ly;
      leafSeeds[i * 4 + 2] = lz;
      leafSeeds[i * 4 + 3] = Math.random() * Math.PI * 2;
      leafDummy.position.set(lx, ly, lz);
      leafDummy.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      leafDummy.scale.setScalar(0.8 + Math.random() * 0.9);
      leafDummy.updateMatrix();
      leavesInstanced.setMatrixAt(i, leafDummy.matrix);
      leafCol.set(leafPalette[i % leafPalette.length]);
      leavesInstanced.setColorAt(i, leafCol);
    }
    leavesInstanced.instanceMatrix.needsUpdate = true;
    if (leavesInstanced.instanceColor) leavesInstanced.instanceColor.needsUpdate = true;
    scene.add(leavesInstanced);

    // Real 3D PBD Verlet Cloth Banners, Guild Flags & Draped Market Stall Canopies
    const clothGroup = new THREE.Group();
    clothGroup.name = 'niu_cloth_banners';
    const clothSims: Array<{ sim: ClothPatchSim; geo: THREE.BufferGeometry; pos: [number, number, number]; pinMode: 'leftEdge' | 'topEdge' | 'topCorners' }> = [];
    const bannerSpots: Array<[number, number, string, 'leftEdge' | 'topEdge']> = [
      [534, 580, '#B54434', 'leftEdge'],
      [560, 578, '#2C5F7D', 'leftEdge'],
      [506, 638, '#C89236', 'topEdge'],
      [534, 616, '#3D6E46', 'topEdge'],
      [548, 608, '#943B32', 'leftEdge'],
      [520, 608, '#34587A', 'leftEdge'],
      [482, 560, '#6E4C9A', 'leftEdge'], // Primary Academy banner
      [576, 650, '#2E7D6F', 'leftEdge'], // Village College & Guild Academy banner
    ];
    const canopySpots: Array<[number, number, string]> = [
      [514, 594, '#B84A39'],
      [514, 603, '#D2A24C'],
      [554, 594, '#2F6584'],
      [554, 603, '#4E7D4A'],
    ];
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.08, 6.2, 6);
    poleGeo.translate(0, 3.1, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: '#4E3926', roughness: 0.9 });
    const makePbdClothMat = (hex: string) =>
      new THREE.MeshStandardMaterial({
        color: hex,
        map: lodFabricPbr.map,
        normalMap: lodFabricPbr.normalMap,
        roughness: 0.88,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
    const spInit = getSharedClothParams();
    bannerSpots.forEach(([bx, bz, hex, pinMode], idx) => {
      const bp = new THREE.Group();
      const pole = new THREE.Mesh(poleGeo, poleMat);
      const sim = new ClothPatchSim(
        {
          cols: 7,
          rows: 6,
          widthM: pinMode === 'leftEdge' ? 1.85 : 1.15,
          heightM: pinMode === 'leftEdge' ? 1.15 : 2.35,
          stiffness: spInit.stiffness,
          bendStiffness: 0.28,
          damping: spInit.damping,
          gravity: spInit.gravity,
          windScale: spInit.windScale,
          pinMode,
          iterations: 4,
        },
        idx * 3.1 + 1.0
      );
      const geo = sim.buildGeometry();
      const flag = new THREE.Mesh(geo, makePbdClothMat(hex));
      flag.name = `niu_pbd_banner_${idx}`;
      flag.position.set(pinMode === 'leftEdge' ? 0.08 : 0.0, 5.95, 0);
      bp.add(pole, flag);
      bp.position.set(bx, 5.2, bz);
      clothGroup.add(bp);
      clothSims.push({ sim, geo, pos: [bx, 5.2, bz], pinMode });
    });
    const postGeo = new THREE.CylinderGeometry(0.055, 0.068, 3.1, 6);
    postGeo.translate(0, -1.55, 0);
    canopySpots.forEach(([cx, cz, hex], idx) => {
      const cp = new THREE.Group();
      cp.userData.isCanopy = true;
      for (const [px, pz] of [[-1.6, -1.1], [1.6, -1.1], [-1.6, 1.1], [1.6, 1.1]] as Array<[number, number]>) {
        const post = new THREE.Mesh(postGeo, poleMat);
        post.position.set(px, 0, pz);
        cp.add(post);
      }
      const sim = new ClothPatchSim(
        {
          cols: 7,
          rows: 5,
          widthM: 3.2,
          heightM: 2.2,
          stiffness: Math.max(0.75, spInit.stiffness),
          bendStiffness: 0.35,
          damping: Math.max(0.03, spInit.damping),
          gravity: -7.5,
          windScale: spInit.windScale * 0.65,
          pinMode: 'topCorners',
          iterations: 4,
        },
        40 + idx * 2.3
      );
      const geo = sim.buildGeometry();
      const awning = new THREE.Mesh(geo, makePbdClothMat(hex));
      awning.name = `niu_pbd_canopy_${idx}`;
      cp.add(awning);
      cp.position.set(cx, 8.25, cz);
      clothGroup.add(cp);
      clothSims.push({ sim, geo, pos: [cx, 8.25, cz], pinMode: 'topCorners' });
    });
    clothSimListRef.current = clothSims;
    scene.add(clothGroup);

    // Extra procedural & hero landmark group (L-System trees, Marching-Cubes caves, Voronoi shards)
    const extraProceduralGroup = new THREE.Group();
    extraProceduralGroup.name = 'niu_procedural_landmarks';
    const heroTreeSpots: Array<[number, number, number, number]> = [
      [500, 566, 12.2, 101], // North-West Civic Plaza approach
      [584, 562, 11.4, 202], // East of Courthouse / Shrine
      [620, 412, 12.6, 303], // Village Orchard hero tree
    ];
    for (const [tx, tz, th, tseed] of heroTreeSpots) {
      const ht = generateLSystemTree(tseed, 3, th, waterUniforms.uSunDir);
      ht.position.set(tx, 5.2, tz);
      extraProceduralGroup.add(ht);
    }
    // Hide cave from distant LOD replacement? No, keep it in extraProceduralGroup cleanly anchored
    // Volumetric 3D Marching-Cubes cave slightly east of the Northern Iron Mine entrance
    const heroCave = generateMarchingCubesCave(26, 15, 28, 707);
    heroCave.position.set(344, 15.8, 342);
    extraProceduralGroup.add(heroCave);
    scene.add(extraProceduralGroup);

    // Volumetric Crepuscular God-Rays shafts
    const godRaysGroup = buildCrepuscularGodRays(534, 606);
    godRaysGroup.visible = displayFlags.godRays !== false;
    scene.add(godRaysGroup);

    // Voronoi Fracture + 10-frame hit-stop + shockwave manager
    const fractureMgr = new VoronoiFractureManager();

    // Coastal Particle Emitter synced with Particles workspace
    const pCount = settings.maxParticles;
    const pPositions = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      pPositions[i * 3] = (Math.random() - 0.5) * 26;
      pPositions[i * 3 + 1] = 0.25 + Math.random() * 2.2;
      pPositions[i * 3 + 2] = (Math.random() - 0.5) * 26;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    const particleMat = new THREE.PointsMaterial({
      color: '#9ECAFF',
      size: 0.14,
      transparent: true,
      opacity: 0.72,
    });
    const sceneParticles = new THREE.Points(particleGeo, particleMat);
    sceneParticles.visible = false;
    scene.add(sceneParticles);

    // Selection bounding box helper
    const dummyObj = new THREE.Object3D();
    const selectionHelper = new THREE.BoxHelper(dummyObj, '#9ECAFF');
    selectionHelper.visible = false;
    scene.add(selectionHelper);

    const entityMap = new Map<string, THREE.Group>();

    // Always attach Bloom pass so toggling postBloom works live without rebuilding composer
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, perspCam));
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.45, 0.55, 0.85);
    bloomPass.enabled = Boolean(displayFlags.postBloom);
    bloomPassRef.current = bloomPass;
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    threeRef.current = {
      scene,
      renderer,
      perspCam,
      orthoCam,
      activeCam: perspCam,
      controls,
      transform,
      dirLight,
      hemiLight,
      ambientLight,
      terrainMesh,
      waterMesh,
      terrainScatterGroup,
      sunDiscMesh,
      skyDome,
      skyUniforms,
      clothGroup,
      smokeIM,
      smokeSeeds,
      chunkGridGroup,
      activeChunkBox,
      brushRing,
      grainsInstanced,
      lodBuildingsIM,
      lodBuildingRoofsIM,
      lodTreesIM,
      lodTreeTrunksIM,
      lodAgentsIM,
      lodLanternsIM,
      leavesInstanced,
      leafSeeds,
      waterUniforms,
      windUniforms,
      vfxUniforms,
      terrainHeightTex: null,
      usingGlbBuildingLod: false,
      fractureMgr,
      trackBuf,
      extraProceduralGroup,
      godRaysGroup,
      horizonClipmap: null,
      interiorWindows: null,
      bakedLightTex: null,
      animTimeSec: 0,
      sceneParticles,
      selectionHelper,
      entityMap,
      composer,
      envTexture: envRT.texture,
      isDraggingGizmo: false,
      isSculpting: false,
      lastOccludedCount: 0,
    };

    // TransformControls drag handler
    const onDraggingChanged = (event: { value: unknown }) => {
      const dragging = Boolean(event.value);
      controls.enabled = !dragging;
      if (threeRef.current) {
        threeRef.current.isDraggingGizmo = dragging;
      }
      if (!dragging && transform.object) {
        const eid = transform.object.userData.entityId as string | undefined;
        if (eid) {
          const pos: [number, number, number] = [
            Number(transform.object.position.x.toFixed(2)),
            Number(transform.object.position.y.toFixed(2)),
            Number(transform.object.position.z.toFixed(2)),
          ];
          const gY = stateRef.current.world.terrain.hasTerrain
            ? sampleTerrainHeight(stateRef.current.world.terrain, pos[0], pos[2])
            : 0;
          if (Math.abs(pos[1] - gY) > 0.08) {
            userElevatedIdsRef.current.add(eid);
          } else {
            userElevatedIdsRef.current.delete(eid);
          }
          const rot: [number, number, number] = [
            Number(THREE.MathUtils.radToDeg(transform.object.rotation.x).toFixed(1)),
            Number(THREE.MathUtils.radToDeg(transform.object.rotation.y).toFixed(1)),
            Number(THREE.MathUtils.radToDeg(transform.object.rotation.z).toFixed(1)),
          ];
          const scl: [number, number, number] = [
            Number(transform.object.scale.x.toFixed(2)),
            Number(transform.object.scale.y.toFixed(2)),
            Number(transform.object.scale.z.toFixed(2)),
          ];
          actionsRef.current.updateEntity(
            eid,
            { position: pos, rotation: rot, scale: scl },
            `Transform ${eid}`,
            `apply_editor_command transform id=${eid} pos=${pos.join(',')} rot=${rot.join(',')} scale=${scl.join(',')}`
          );
        }
      }
    };
    transform.addEventListener('dragging-changed', onDraggingChanged);

    // Pointer raycasting for Select / Place / Terrain Sculpt / Pick Chunk
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const updateNdc = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const getTerrainHit = (): THREE.Vector3 | null => {
      if (!threeRef.current) return null;
      raycaster.setFromCamera(pointerNdc, threeRef.current.activeCam);
      const hits = raycaster.intersectObject(terrainMesh, false);
      if (hits.length > 0) return hits[0].point;
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const pt = new THREE.Vector3();
      return raycaster.ray.intersectPlane(plane, pt);
    };

    const onPointerDown = (ev: PointerEvent) => {
      audioManager.startVillageAmbience();
      if (ev.button !== 0 || !threeRef.current) return;
      if (threeRef.current.isDraggingGizmo) return;
      // Do not intercept if clicking directly on TransformControls gizmo axis
      if ((transform as unknown as { axis: string | null }).axis) return;

      updateNdc(ev);
      const st = stateRef.current;

      if (st.toolMode === 'terrain') {
        const hit = getTerrainHit();
        if (hit) {
          controls.enabled = false;
          threeRef.current.isSculpting = true;
          actionsRef.current.beginTerrainStroke(`Terrain ${st.activeTool}`);
          actionsRef.current.paintOrSculptTerrainAt(
            st.activeTool as TerrainBrush,
            hit.x,
            hit.z,
            st.brushRadius,
            st.brushStrength,
            st.paintMaterial
          );
        }
        return;
      }

      if (st.toolMode === 'chunks') {
        const hit = getTerrainHit();
        if (hit) {
          const cx = Math.floor(hit.x / CHUNK_SIZE_M);
          const cz = Math.floor(hit.z / CHUNK_SIZE_M);
          actionsRef.current.setActiveChunk(cx, cz);
        }
        return;
      }

      // Armed Palette Placement or Place tool
      if (st.armedPaletteId || st.activeTool === 'Place') {
        const hit = getTerrainHit();
        if (hit) {
          const item = st.paletteItems.find((p) => p.id === st.armedPaletteId);
          const kind = item?.partKind ?? 'prop';
          const mat =
            item?.category === 'materials'
              ? item.name
              : undefined;
          actionsRef.current.spawnEntity(
            kind,
            item ? item.name.toLowerCase().replace(/\s+/g, '_') : undefined,
            [Number(hit.x.toFixed(2)), Number(hit.z.toFixed(2))],
            {
              assetId: item?.assetId,
              material: mat,
              massKg: item?.massKg,
            }
          );
          if (!ev.shiftKey) {
            actionsRef.current.setArmedPaletteId(null);
          }
        }
        return;
      }

      // Entity raycast pick
      raycaster.setFromCamera(pointerNdc, threeRef.current.activeCam);
      const pickables = Array.from(threeRef.current.entityMap.values()).filter((g) => g.visible);
      const hits = raycaster.intersectObjects(pickables, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj && !obj.userData.entityId) {
          obj = obj.parent;
        }
        if (obj?.userData.entityId) {
          actionsRef.current.selectEntity(
            String(obj.userData.entityId),
            ev.shiftKey || ev.ctrlKey || ev.metaKey
          );
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!threeRef.current) return;
      const st = stateRef.current;
      // Eliminate drag lag during gizmo drag; update hover coords in ALL modes (throttled cheaply)
      if (threeRef.current.isDraggingGizmo) {
        brushRing.visible = false;
        return;
      }
      if (st.toolMode !== 'terrain') {
        brushRing.visible = false;
        updateNdc(ev);
        const hNow = getTerrainHit();
        if (hNow) {
          setHoverInfo({
            x: Number(hNow.x.toFixed(1)),
            y: Number(hNow.y.toFixed(2)),
            z: Number(hNow.z.toFixed(1)),
            chunk: [Math.floor(hNow.x / CHUNK_SIZE_M), Math.floor(hNow.z / CHUNK_SIZE_M)],
          });
        }
        return;
      }
      updateNdc(ev);
      const hit = getTerrainHit();

      if (hit) {
        const cx = Math.floor(hit.x / CHUNK_SIZE_M);
        const cz = Math.floor(hit.z / CHUNK_SIZE_M);
        setHoverInfo({
          x: Number(hit.x.toFixed(1)),
          y: Number(hit.y.toFixed(2)),
          z: Number(hit.z.toFixed(1)),
          chunk: [cx, cz],
        });

        if (st.toolMode === 'terrain') {
          const csMNow = Math.max(1, st.world.terrain.cellSizeM || 1);
          brushRing.visible = true;
          brushRing.position.set(hit.x, hit.y + 0.08, hit.z);
          brushRing.scale.setScalar(Math.max(st.brushRadius, csMNow * 0.72));
        } else {
          brushRing.visible = false;
        }

        if (threeRef.current.isSculpting && st.toolMode === 'terrain') {
          actionsRef.current.paintOrSculptTerrainAt(
            st.activeTool as TerrainBrush,
            hit.x,
            hit.z,
            st.brushRadius,
            st.brushStrength * 0.45,
            st.paintMaterial
          );
        }
      } else {
        brushRing.visible = false;
      }
    };

    const onPointerUp = () => {
      if (!threeRef.current) return;
      if (threeRef.current.isSculpting) {
        threeRef.current.isSculpting = false;
        controls.enabled = true;
        const st = stateRef.current;
        actionsRef.current.endTerrainStroke(
          `apply_editor_command sculpt_terrain brush=${st.activeTool} radius=${st.brushRadius}`
        );
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      audioManager.startVillageAmbience();
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      keysDownRef.current.add(ev.key.toLowerCase());
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      keysDownRef.current.delete(ev.key.toLowerCase());
    };
    const onRmbDown = (ev: PointerEvent) => {
      if (ev.button === 2) {
        (window as unknown as { __niuRmbFlyActive?: boolean }).__niuRmbFlyActive = true;
        rmbLastRef.current = { x: ev.clientX, y: ev.clientY };
        controls.enableRotate = false;
      }
    };
    const onRmbMove = (ev: PointerEvent) => {
      if (!rmbLastRef.current || !threeRef.current) return;
      const dx = ev.clientX - rmbLastRef.current.x;
      const dy = ev.clientY - rmbLastRef.current.y;
      rmbLastRef.current = { x: ev.clientX, y: ev.clientY };
      if (dx === 0 && dy === 0) return;
      const ctxNow = threeRef.current;
      const cam = ctxNow.activeCam;
      const sens = stateRef.current.settings.mouseSensitivity ?? 0.45;
      const invY = stateRef.current.settings.invertMouseY ? -1 : 1;
      const euler = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(cam.quaternion);
      euler.y -= dx * 0.004 * sens;
      euler.x = Math.max(-1.42, Math.min(1.42, euler.x - dy * 0.004 * sens * invY));
      cam.quaternion.setFromEuler(euler);
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      const tgtDist = Math.max(4, cam.position.distanceTo(ctxNow.controls.target));
      ctxNow.controls.target.copy(cam.position).addScaledVector(fwd, tgtDist);
    };
    const onRmbUp = (ev: PointerEvent) => {
      if (ev.button === 2) {
        (window as unknown as { __niuRmbFlyActive?: boolean }).__niuRmbFlyActive = false;
        rmbLastRef.current = null;
        controls.enableRotate = !lockRotate;
      }
    };
    const onContextMenu = (ev: MouseEvent) => ev.preventDefault();
    const onWindowBlur = () => {
      (window as unknown as { __niuRmbFlyActive?: boolean }).__niuRmbFlyActive = false;
      rmbLastRef.current = null;
      controls.enableRotate = !lockRotate;
      keysDownRef.current.clear();
    };
    renderer.domElement.addEventListener('pointerdown', onRmbDown);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onRmbMove);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointerup', onRmbUp);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // ResizeObserver (ignores <16px hidden container so tab switching never corrupts aspect/camera!)
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !threeRef.current) return;
      if (entry.contentRect.width < 16 || entry.contentRect.height < 16) return;
      const w = entry.contentRect.width;
      const h = entry.contentRect.height;
      perspCam.aspect = w / h;
      perspCam.updateProjectionMatrix();

      const a = w / h;
      orthoCam.left = (-frustumSize * a) / 2;
      orthoCam.right = (frustumSize * a) / 2;
      orthoCam.top = frustumSize / 2;
      orthoCam.bottom = -frustumSize / 2;
      orthoCam.updateProjectionMatrix();

      renderer.setSize(w, h);
      composer.setSize(w, h);
      wgpuRendererRef.current?.setSize(w, h);
    });
    ro.observe(container);

    // Render loop
    let rafId = 0;
    let lastQuatTick = 0;
    let lastShadowTick = 0;
    const lastShadowTarget = new THREE.Vector3(1e9, 0, 1e9);
    const lastLodCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
    const lastLodCamQuat = new THREE.Quaternion();
    let lastLodEntityCount = -1;
    let lastStaticLodMs = -1000;
    let staticLodCounts = { buildings: 0, trees: 0, lanterns: 0 };
    const trackPrev = new Map<string, number>();
    // Baseline bone lengths captured on first swing frame; editable
    // lengths in Animate scale limbs relative to these.
    const boneBaseline = new Map<string, number>();
    const tmpQuat = new THREE.Quaternion();
    const tmpDeltaQ = new THREE.Quaternion();
    const tmpDeltaQ2 = new THREE.Quaternion();
    const cullFrustum = new THREE.Frustum();
    const cullProjMat = new THREE.Matrix4();
    const cullSphere = new THREE.Sphere();
    const lodMatrix = new THREE.Matrix4();
    const lodPos = new THREE.Vector3();
    const lodQuat = new THREE.Quaternion();
    const lodScale = new THREE.Vector3();
    const lodColor = new THREE.Color();
    const lodBuildingTints = [0xc6b396, 0xb8a384, 0xd0be9f, 0xae9a7c];
    const lodRoofTints = [0x9e5b3f, 0x7a6558, 0xb06844, 0x6f5c52];
    const lodTreeTints = [0x9cd856, 0x8ad04d, 0x7ec446, 0xa8de64];
    const lodAgentTints = [
      0x4f6246, 0x6b5344, 0x3f5266, 0x7a5c3c,
      0x5d4d5b, 0x7b6f52, 0x4c5e61, 0x6e4742,
      0x5a6642, 0x7d7463, 0x49526b, 0x634f38,
    ];
    let lodCounts = { buildings: 0, trees: 0, agents: 0 };

    (window as unknown as { __niuRenderStats?: () => unknown }).__niuRenderStats = () => ({
      calls: renderer!.info.render.calls,
      triangles: renderer!.info.render.triangles,
      totalGroups: entityMap.size,
      visibleGroups: Array.from(entityMap.values()).filter((g) => g.visible).length,
      lodCounts: { ...lodCounts },
      glbBuildingLodActive: Boolean(threeRef.current?.usingGlbBuildingLod),
      waterDepthTexActive: Boolean(threeRef.current?.terrainHeightTex),
      occludedCount: threeRef.current?.lastOccludedCount ?? 0,
      scatterCounts: Object.fromEntries(
        (threeRef.current?.terrainScatterGroup.children ?? []).map((ch) => [ch.name || 'scatter', (ch as THREE.InstancedMesh).count || 0])
      ),
    });
    (window as unknown as { __niuTriggerFracture?: () => unknown }).__niuTriggerFracture = () => {
      const ctxNow = threeRef.current;
      if (!ctxNow) return { ok: false };
      let target: THREE.Object3D | null = null;
      const selId = stateRef.current.world.selectedId;
      if (selId && ctxNow.entityMap.has(selId)) {
        const cand = ctxNow.entityMap.get(selId)!;
        if (cand.userData.partKind === 'prop' || cand.userData.partKind === 'rock') target = cand;
      }
      if (!target) {
        // Prefer nearest visible market stall / crate / barrel / prop right in front of the camera target!
        const t = ctxNow.controls.target;
        let bestD = Infinity;
        ctxNow.entityMap.forEach((grp) => {
          if (!grp.visible || grp.userData.partKind === 'agent' || grp.userData.partKind === 'plant') return;
          const d = Math.hypot(grp.position.x - t.x, grp.position.z - t.z);
          if (d < bestD && d > 1.0 && d < 32) { bestD = d; target = grp; }
        });
      }
      if (!target) return { ok: false, reason: 'no target' };
      const gY = stateRef.current.world.terrain.hasTerrain
        ? sampleTerrainHeight(stateRef.current.world.terrain, target.position.x, target.position.z)
        : target.position.y;
      const shards = ctxNow.fractureMgr.fractureObject(target, ctxNow.scene, gY, false);
      return { ok: true, shards, hitStopFrames: ctxNow.fractureMgr.hitStopFrames, pos: [target.position.x, gY, target.position.z] };
    };
    (window as unknown as { __niuSetDisplayFlag?: (k: string, v: boolean) => void }).__niuSetDisplayFlag = (k, v) => {
      setDisplayFlags((prev) => ({ ...prev, [k]: v }));
    };
    (window as unknown as { __niuOpenWorkspace?: (ws: string) => void }).__niuOpenWorkspace = (ws) => {
      setActiveWorkspace(ws as never);
    };
    (window as unknown as { __niuRunCoreCmd?: (cmd: string) => Promise<string> }).__niuRunCoreCmd = async (cmd) => {
      const api = (window as unknown as { niu?: { executeCli?: (c: string) => Promise<unknown> } }).niu;
      if (api?.executeCli) {
        const res = await api.executeCli(cmd);
        return typeof res === 'string' ? res : JSON.stringify(res);
      }
      await runBridgeCommands([cmd]);
      return 'dispatched';
    };
    (window as unknown as { __niuFocusAgent?: (preferTool?: boolean) => unknown }).__niuFocusAgent = (preferTool = false) => {
      const ctxNow = threeRef.current;
      if (!ctxNow) return null;
      const tc = findTownCenter();
      let best: { id: string; grp: THREE.Group; d: number } | null = null;
      ctxNow.entityMap.forEach((grp, id) => {
        if (!grp.userData?.humanBones) return;
        const hk = String(grp.userData.mountedPropKey || '');
        if (preferTool && !/^(hammer|axe|spear|hoe|book|lantern|rod|pot|bread)$/.test(hk)) return;
        const d = Math.hypot(grp.position.x - tc.x, grp.position.z - tc.z);
        if (!best || d < best.d) best = { id, grp, d };
      });
      if (!best && preferTool) {
        ctxNow.entityMap.forEach((grp, id) => {
          if (!grp.userData?.humanBones) return;
          const d = Math.hypot(grp.position.x - tc.x, grp.position.z - tc.z);
          if (!best || d < best.d) best = { id, grp, d };
        });
      }
      if (!best) return null;
      const b = best as { id: string; grp: THREE.Group; d: number };
      const p = b.grp.position;
      b.grp.updateMatrixWorld(true);
      const handBone = b.grp.userData.humanBones?.['Hand.R']?.bone as THREE.Object3D | undefined;
      const mount = b.grp.userData.heldPropMount as THREE.Group | undefined;
      const hws = handBone ? handBone.getWorldScale(new THREE.Vector3()) : null;
      const mwp = mount ? mount.getWorldPosition(new THREE.Vector3()) : null;
      const propBox = mount ? new THREE.Box3().setFromObject(mount).getSize(new THREE.Vector3()) : null;
      // Frame villager from their front-right side so Hand.R and the held tool are clearly visible
      const yaw = b.grp.rotation.y || 0;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      ctxNow.activeCam = ctxNow.perspCam;
      ctxNow.controls.object = ctxNow.perspCam;
      ctxNow.controls.target.set(p.x, p.y + 0.98, p.z);
      ctxNow.perspCam.position.set(p.x + fx * 2.5 - rx * 1.1, p.y + 1.45, p.z + fz * 2.5 - rz * 1.1);
      ctxNow.controls.update();
      return {
        id: b.id,
        pos: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))],
        heldItem: b.grp.userData.mountedPropKey || '',
        activity: b.grp.userData.entActivity || '',
        handWorldScale: hws ? [Number(hws.x.toFixed(4)), Number(hws.y.toFixed(4)), Number(hws.z.toFixed(4))] : null,
        mountWorldPos: mwp ? [Number(mwp.x.toFixed(2)), Number(mwp.y.toFixed(2)), Number(mwp.z.toFixed(2))] : null,
        propSizeM: propBox ? [Number(propBox.x.toFixed(2)), Number(propBox.y.toFixed(2)), Number(propBox.z.toFixed(2))] : null,
        walkBlend: b.grp.userData.walkBlend ?? 0,
      };
    };

    (window as unknown as { __niuFocusRiver?: () => unknown }).__niuFocusRiver = () => {
      const ctxNow = threeRef.current;
      if (!ctxNow) return null;
      const t = stateRef.current.world.terrain;
      if (!t.hasTerrain) return null;
      const csM = Math.max(1, t.cellSizeM || 1);
      const wl = t.waterLevel;
      const tc = findTownCenter();
      let best: { x: number; z: number; d: number } | null = null;
      for (let gz = 2; gz < t.depth - 2; gz++) {
        for (let gx = 2; gx < t.width - 2; gx++) {
          const h = t.heights[gz * t.width + gx] ?? 0;
          if (h >= wl - 0.8 && h <= wl + 0.1) {
            const x = (t.originX + gx + 0.5) * csM;
            const z = (t.originZ + gz + 0.5) * csM;
            const d = Math.hypot(x - tc.x, z - tc.z);
            if (!best || d < best.d) best = { x, z, d };
          }
        }
      }
      if (!best) return null;
      ctxNow.activeCam = ctxNow.perspCam;
      ctxNow.controls.object = ctxNow.perspCam;
      ctxNow.controls.target.set(best.x, wl, best.z);
      ctxNow.perspCam.position.set(best.x + 18, wl + 11, best.z + 22);
      ctxNow.controls.update();
      return { x: best.x, z: best.z, waterLevel: wl };
    };

    (window as unknown as { __niuMoveCamera?: (px: number, py: number, pz: number, tx: number, ty: number, tz: number) => void }).__niuMoveCamera = (px, py, pz, tx, ty, tz) => {
      const ctxNow = threeRef.current;
      if (!ctxNow) return;
      ctxNow.activeCam = ctxNow.perspCam;
      ctxNow.controls.object = ctxNow.perspCam;
      ctxNow.perspCam.position.set(px, py, pz);
      ctxNow.controls.target.set(tx, ty, tz);
      ctxNow.controls.update();
    };

    (window as unknown as { __niuInspectAnimAndScale?: () => unknown }).__niuInspectAnimAndScale = () => {
      const ctxNow = threeRef.current;
      if (!ctxNow) return null;
      const stNow = stateRef.current;
      const activityCounts: Record<string, number> = {};
      const agents: Array<{
        id: string;
        name: string;
        job: string;
        activity: string;
        activeClip: string;
        speedMps: number;
        walkBlend: number;
        hipsWorld: [number, number, number];
        handLRel: [number, number, number] | null;
        handRRel: [number, number, number] | null;
        footLRel: [number, number, number] | null;
        footRRel: [number, number, number] | null;
      }> = [];
      const tmpW = new THREE.Vector3();
      const hipsW = new THREE.Vector3();
      const sampleHeights: Record<string, number> = {};
      const box = new THREE.Box3();
      const sz = new THREE.Vector3();
      const pickHeight = (label: string, grp: THREE.Group) => {
        if (sampleHeights[label] !== undefined) return;
        grp.updateMatrixWorld(true);
        box.setFromObject(grp);
        box.getSize(sz);
        if (sz.y > 0.05) sampleHeights[label] = Number(sz.y.toFixed(2));
      };

      for (const ent of stNow.world.entities) {
        if (ent.partKind === 'agent') {
          const act = ent.activity || 'idle';
          activityCounts[act] = (activityCounts[act] ?? 0) + 1;
        }
        const grp = ctxNow.entityMap.get(ent.id);
        if (!grp) continue;
        const low = `${ent.name} ${ent.sourcePath ?? ''}`.toLowerCase();
        if (ent.partKind === 'agent') pickHeight('agent', grp);
        else if (low.includes('market.glb')) pickHeight('market', grp);
        else if (low.includes('market_stall')) pickHeight('market_stall', grp);
        else if (low.includes('house_1.glb')) pickHeight('house', grp);
        else if (low.includes('barrel.glb')) pickHeight('barrel', grp);
        else if (low.includes('crate.glb')) pickHeight('crate', grp);
        else if (low.includes('lantern.glb')) pickHeight('lantern', grp);
        else if (low.includes('cow')) pickHeight('cow', grp);
        else if (low.includes('tree_oak')) pickHeight('tree_oak', grp);

        if (ent.partKind === 'agent' && grp.visible && grp.userData?.humanBones && agents.length < 20) {
          const hb = grp.userData.humanBones as Record<string, HumanBoneBinding>;
          if (hb['Hips']) {
            grp.updateMatrixWorld(true);
            hb['Hips'].bone.getWorldPosition(hipsW);
            const rel = (key: string): [number, number, number] | null => {
              if (!hb[key]) return null;
              hb[key].bone.getWorldPosition(tmpW);
              return [
                Number((tmpW.x - hipsW.x).toFixed(3)),
                Number((tmpW.y - hipsW.y).toFixed(3)),
                Number((tmpW.z - hipsW.z).toFixed(3)),
              ];
            };
            agents.push({
              id: ent.id,
              name: ent.name,
              job: ent.job ?? '',
              activity: String(grp.userData.entActivity || ent.activity || 'idle'),
              activeClip: humanMixersRef.current.get(ent.id)?.activeClip ?? 'procedural',
              speedMps: Number((grp.userData.smoothSpeedMps ?? 0).toFixed(3)),
              walkBlend: Number((grp.userData.walkBlend ?? 0).toFixed(3)),
              hipsWorld: [Number(hipsW.x.toFixed(3)), Number(hipsW.y.toFixed(3)), Number(hipsW.z.toFixed(3))],
              handLRel: rel('Hand.L'),
              handRRel: rel('Hand.R'),
              footLRel: rel('Foot.L'),
              footRRel: rel('Foot.R'),
            });
          }
        }
      }
      let animalCount = 0;
      for (const ent of stNow.world.entities) {
        const low = `${ent.name}`.toLowerCase();
        if (ent.partKind === 'plant' && /(cow|sheep|horse|chicken|dog|cat|rat|grazer|predator|fish|fox|wolf|deer|snake|frog)/i.test(low)) {
          animalCount++;
        }
      }
      return {
        ualClipsCount: getUalClipNames().length,
        humanMixersCount: humanMixersRef.current.size,
        animalMixersCount: mixersRef.current.size,
        activeHumanSkels: activeSkelCountsRef.current.humans,
        activeAnimalSkels: activeSkelCountsRef.current.animals,
        animalCount,
        sampleHeights,
        activityCounts,
        agents,
      };
    };

    let prevAnimMs = 0;
    const leafDummyFrame = new THREE.Object3D();
    const animate = (timeMs: number) => {
      rafId = requestAnimationFrame(animate);
      // Skip ALL GPU/CPU work while hidden on another workspace tab (zero reset, zero lag!)
      if (!isActiveRef.current || document.hidden) {
        prevAnimMs = 0;
        return;
      }
      const frameDtSec = prevAnimMs > 0 ? Math.min(0.05, Math.max(0.0, (timeMs - prevAnimMs) * 0.001)) : 0.016;
      prevAnimMs = timeMs;
      const ctx = threeRef.current;
      if (!ctx) return;

      // Smooth Blender/Godot compass snap animation
      const anim = camAnimRef.current;
      if (anim) {
        const u = Math.min(1, (timeMs - anim.startMs) / Math.max(1, anim.durMs));
        const ease = 1 - Math.pow(1 - u, 3);
        ctx.activeCam.position.lerpVectors(anim.startPos, anim.endPos, ease);
        ctx.controls.target.lerpVectors(anim.startTgt, anim.endTgt, ease);
        if (u >= 1) camAnimRef.current = null;
      }

      // Exponentially damped, altitude-adaptive fly camera (RMB+WASD/QE or arrow keys)
      const kd = keysDownRef.current;
      const rmbFly = Boolean((window as unknown as { __niuRmbFlyActive?: boolean }).__niuRmbFlyActive);
      const anyArrow = kd.has('arrowup') || kd.has('arrowdown') || kd.has('arrowleft') || kd.has('arrowright');
      const targetVel = new THREE.Vector3();
      if ((rmbFly || anyArrow) && !ctx.isDraggingGizmo && !ctx.isSculpting) {
        const tNow = stateRef.current.world.terrain;
        const groundY = tNow.hasTerrain ? sampleTerrainHeight(tNow, ctx.activeCam.position.x, ctx.activeCam.position.z) : 0;
        const alt = Math.max(2, ctx.activeCam.position.y - groundY);
        const altSpeed = Math.max(6.0, Math.min(95, alt * 0.48));
        const flyMul = stateRef.current.settings.flySpeed ?? 0.8;
        const mod = kd.has('shift') ? 2.6 : kd.has('control') ? 0.35 : 1.0;
        const maxSpd = altSpeed * flyMul * mod;
        const fwd = new THREE.Vector3();
        ctx.activeCam.getWorldDirection(fwd);
        fwd.y = 0;
        if (fwd.lengthSq() > 1e-5) fwd.normalize();
        const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
        if ((rmbFly && kd.has('w')) || kd.has('arrowup')) targetVel.add(fwd);
        if ((rmbFly && kd.has('s')) || kd.has('arrowdown')) targetVel.sub(fwd);
        if ((rmbFly && kd.has('d')) || kd.has('arrowright')) targetVel.add(right);
        if ((rmbFly && kd.has('a')) || kd.has('arrowleft')) targetVel.sub(right);
        if (rmbFly && (kd.has('e') || kd.has(' '))) targetVel.y += 0.85;
        if (rmbFly && (kd.has('q') || kd.has('c'))) targetVel.y -= 0.85;
        if (targetVel.lengthSq() > 0) targetVel.normalize().multiplyScalar(maxSpd);
      }
      const dampAmt = 1 - Math.exp(-14 * Math.max(0.004, frameDtSec));
      flyVelRef.current.lerp(targetVel, dampAmt);
      if (flyVelRef.current.lengthSq() > 0.0004) {
        ctx.activeCam.position.addScaledVector(flyVelRef.current, frameDtSec);
        ctx.controls.target.addScaledVector(flyVelRef.current, frameDtSec);
      }
      // Terrain floor clearance (Godot parity: never clip underground)
      {
        const tNow = stateRef.current.world.terrain;
        if (tNow.hasTerrain && ctx.activeCam === ctx.perspCam) {
          const minCamY = sampleTerrainHeight(tNow, ctx.activeCam.position.x, ctx.activeCam.position.z) + 0.85;
          if (ctx.activeCam.position.y < minCamY) {
            ctx.activeCam.position.y = minCamY;
          }
        }
      }

      ctx.controls.update();

      // Gentle animated Gerstner wave water, wind waves, drifting leaves, Voronoi hit-stop & soundscape
      const tSec = timeMs * 0.001;
      const stLoop = stateRef.current;
      const isSimRunning = stLoop.simState === 'running';
      const hitStopped = ctx.fractureMgr.update(frameDtSec, ctx.scene);
      if (isSimRunning && !hitStopped) {
        ctx.animTimeSec += Math.min(0.05, Math.max(0.0, frameDtSec));
        ctx.waterUniforms.uWaterTime.value = ctx.animTimeSec;
        ctx.windUniforms.uWindTime.value = ctx.animTimeSec;
        ctx.trackBuf.refill(frameDtSec);
      }
      ctx.waterUniforms.uSunDir.value
        .copy(ctx.dirLight.position)
        .sub(ctx.dirLight.target.position)
        .normalize();
      ctx.skyDome.position.copy(ctx.activeCam.position);
      ctx.skyDome.visible = stLoop.viewMode !== 'wireframe';
      ctx.skyUniforms.uSunDir.value.copy(ctx.waterUniforms.uSunDir.value);
      ctx.skyUniforms.uTime.value = ctx.animTimeSec;
      ctx.skyUniforms.uNightFactor.value = ctx.vfxUniforms.uNightFactor.value;
      if (ctx.scene.fog instanceof THREE.FogExp2) {
        ctx.skyUniforms.uHorizonColor.value.copy(ctx.scene.fog.color);
      }

      // Live 3D PBD Verlet Cloth step for nearby banners, guild flags & draped market canopies
      if (isSimRunning || timeMs < 2000) {
        const sp = getSharedClothParams();
        const windVec: [number, number, number] = [3.8, 0.35, 2.4];
        const clothDt = Math.max(0.01, Math.min(0.022, frameDtSec));
        for (const item of clothSimListRef.current) {
          const dx = item.pos[0] - ctx.activeCam.position.x;
          const dz = item.pos[2] - ctx.activeCam.position.z;
          if (dx * dx + dz * dz > 130 * 130) continue;
          item.sim.config.stiffness = sp.stiffness;
          item.sim.config.damping = sp.damping;
          item.sim.config.windScale = item.pinMode === 'topCorners' ? sp.windScale * 0.65 : sp.windScale;
          item.sim.step(clothDt, windVec, ctx.animTimeSec);
          item.sim.writeToGeometry(item.geo);
        }
      }

      // Live GPU-Instanced Hearth Smoke & Forge Plumes (from real Rust core tempK > 380!)
      {
        const sources = liveSmokeSourcesRef.current;
        if (sources.length > 0 && stLoop.viewMode !== 'wireframe') {
          const puffsPer = Math.min(18, Math.floor(220 / Math.max(1, sources.length)));
          let si = 0;
          const tSm = ctx.animTimeSec;
          for (let sIdx = 0; sIdx < sources.length && si < 220; sIdx++) {
            const [sx, sy, sz] = sources[sIdx];
            const dxC = sx - ctx.activeCam.position.x;
            const dzC = sz - ctx.activeCam.position.z;
            if (dxC * dxC + dzC * dzC > 180 * 180) continue;
            for (let p = 0; p < puffsPer && si < 220; p++) {
              const ph = (smokeSeeds[si * 4 + 0] + tSm * 0.22 + p / puffsPer) % 1.0;
              const jx = smokeSeeds[si * 4 + 1];
              const jz = smokeSeeds[si * 4 + 2];
              const szM = smokeSeeds[si * 4 + 3] * (0.45 + ph * 1.9);
              leafDummyFrame.position.set(
                sx + jx + ph * 3.8 + Math.sin(tSm * 0.8 + si) * 0.4,
                sy + 2.2 + ph * 9.5,
                sz + jz + ph * 1.9
              );
              leafDummyFrame.rotation.set(ph * 1.5, ph * 2.1, 0);
              leafDummyFrame.scale.setScalar(szM * (1.0 - ph * 0.35));
              leafDummyFrame.updateMatrix();
              ctx.smokeIM.setMatrixAt(si, leafDummyFrame.matrix);
              si++;
            }
          }
          ctx.smokeIM.count = si;
          ctx.smokeIM.instanceMatrix.needsUpdate = true;
        } else {
          ctx.smokeIM.count = 0;
        }
      }
      ctx.waterMesh.position.y = stLoop.world.terrain.waterLevel;
      ctx.vfxUniforms.uWaterLevel.value = stLoop.world.terrain.waterLevel;
      ctx.vfxUniforms.uContactAo.value = stLoop.displayFlags.contactAo !== false ? 1.0 : 0.0;
      ctx.godRaysGroup.visible = stLoop.displayFlags.godRays !== false && stLoop.viewMode !== 'wireframe';
      ctx.vfxUniforms.uSnowAmount.value = stLoop.displayFlags.snowMode ? 1.0 : 0.0;
      if (ctx.interiorWindows) {
        ctx.interiorWindows.visible = stLoop.displayFlags.interiorWindows !== false && stLoop.viewMode !== 'wireframe';
      }

      // Update drifting falling leaves only when simulation is running
      if (isSimRunning) {
        const lCount = ctx.leavesInstanced.count;
        const tLeaf = ctx.animTimeSec;
        const ld = leafDummyFrame;
        const cx = ctx.controls.target.x;
        const cz = ctx.controls.target.z;
        for (let i = 0; i < lCount; i++) {
          const sx = ctx.leafSeeds[i * 4 + 0];
          const sy = ctx.leafSeeds[i * 4 + 1];
          const sz = ctx.leafSeeds[i * 4 + 2];
          const ph = ctx.leafSeeds[i * 4 + 3];
          const wx = cx + ((((sx - cx) + tLeaf * 2.8) % 240 + 360) % 240 - 120) + Math.sin(tLeaf * 1.4 + ph) * 1.8;
          const wz = cz + ((((sz - cz) + tLeaf * 1.1) % 240 + 360) % 240 - 120) + Math.cos(tLeaf * 1.1 + ph) * 1.4;
          const wy = ((sy - tLeaf * (0.95 + (ph % 0.55))) % 22 + 22) % 22 + 3.8;
          ld.position.set(wx, wy, wz);
          ld.rotation.set(tLeaf * 1.5 + ph, tLeaf * 1.1 + ph * 0.7, Math.sin(tLeaf * 2.0 + ph) * 1.2);
          ld.scale.setScalar(0.85 + (ph % 0.6));
          ld.updateMatrix();
          ctx.leavesInstanced.setMatrixAt(i, ld.matrix);
        }
        ctx.leavesInstanced.instanceMatrix.needsUpdate = true;
      }

      // Procedural village soundscape (real water-level proximity, wind, day birds / night crickets)
      const wlNow = stLoop.world.terrain.waterLevel ?? -0.35;
      const camGroundY = stLoop.world.terrain.hasTerrain
        ? sampleTerrainHeight(stLoop.world.terrain, ctx.activeCam.position.x, ctx.activeCam.position.z)
        : 10;
      const camWaterDist = camGroundY < wlNow + 2.5 ? 0.88 : Math.max(0.08, 1.0 - Math.max(0, ctx.activeCam.position.y - wlNow) / 60);
      audioManager.updateVillageAmbience({
        windStrength: ctx.windUniforms.uWindStrength.value,
        nearWater: camWaterDist,
        hourOfDay: stLoop.worldTime?.hourOfDay ?? 8.5,
        running: isSimRunning,
      });

      // Sync live coastal particle emitter from Particles workspace
      ctx.sceneParticles.visible = stLoop.particleSync.enabled;
      if (stLoop.particleSync.enabled) {
        const attr = ctx.sceneParticles.geometry.attributes.position as THREE.BufferAttribute;
        const activeCount = Math.min(attr.count, Math.max(24, Math.round(stLoop.particleSync.spawnRate / 4)));
        ctx.sceneParticles.geometry.setDrawRange(0, activeCount);
        const speed = Math.max(0.008, 0.032 - stLoop.particleSync.viscosity * 0.018);
        for (let i = 0; i < activeCount; i++) {
          let x = attr.getX(i) + speed * (0.7 + (i % 3) * 0.2);
          let y = attr.getY(i) + Math.sin(tSec * 2.1 + i) * 0.008;
          let z = attr.getZ(i) + Math.cos(tSec * 1.4 + i) * 0.008;
          if (x > stLoop.world.terrain.originX + stLoop.world.terrain.width) {
            x = stLoop.world.terrain.originX;
          }
          if (y < 0.1) y = 2.0;
          attr.setXYZ(i, x, y, z);
        }
        attr.needsUpdate = true;
      }

      // Rig preview (Animate workspace authoring): only scan entities when
      // rig playback is active or bone lengths were edited, saving per-frame work.
      if (stLoop.rigState.playing || boneBaseline.size === 0) {
        for (const ent of stLoop.world.entities) {
          if (ent.partKind !== 'agent') continue;
          const grp = ctx.entityMap.get(ent.id);
          if (!grp) continue;
          const legL = grp.getObjectByName('leg_l');
          const legR = grp.getObjectByName('leg_r');
          const armL = grp.getObjectByName('arm_l');
          const armR = grp.getObjectByName('arm_r');
          const torso = grp.getObjectByName('torso');
          // Per-bone editable lengths (Animate rig): mirrored pairs are
          // averaged so left/right stay exactly equal.
          {
            const bonesNow = stLoop.rigState.bones;
            if (boneBaseline.size === 0) {
              for (const b of bonesNow) boneBaseline.set(b.name, b.lengthM);
            }
            const pairScale = (a: string, b: string) => {
              const cur = bonesNow.find((x) => x.name === a)?.lengthM;
              const curB = bonesNow.find((x) => x.name === b)?.lengthM;
              const base = boneBaseline.get(a) ?? 0;
              const baseB = boneBaseline.get(b) ?? 0;
              if (!base || !baseB || cur == null || curB == null) return 1;
              return ((cur + curB) / 2) / ((base + baseB) / 2);
            };
            const legScale = pairScale('Thigh_L', 'Thigh_R');
            const armScale = pairScale('UpperArm_L', 'UpperArm_R');
            if (legL) legL.scale.y = legScale;
            if (legR) legR.scale.y = legScale;
            if (armL) armL.scale.y = armScale;
            if (armR) armR.scale.y = armScale;
          }
          if (stLoop.rigState.playing) {
            // Only pose procedural non-GLB agents here; GLB humans use bind-pose quaternion animation below
            if (!grp.userData?.isGlb) {
              const phase = timeMs * 0.0045;
              grp.rotation.z = Math.sin(phase) * 0.04;
              if (legL) legL.rotation.x = Math.sin(phase) * 0.55;
              if (legR) legR.rotation.x = Math.sin(phase + Math.PI) * 0.55;
              if (armL) armL.rotation.x = Math.sin(phase + Math.PI) * 0.45;
              if (armR) armR.rotation.x = Math.sin(phase) * 0.45;
              if (torso) torso.position.y = 1.05 + Math.abs(Math.sin(phase)) * 0.03;
            }
          } else if (!grp.userData?.isGlb) {
            grp.rotation.z = 0;
            if (legL) legL.rotation.x = 0;
            if (legR) legR.rotation.x = 0;
            if (armL) armL.rotation.x = 0;
            if (armR) armR.rotation.x = 0;
            if (torso) torso.position.y = 1.05;
          }
        }
      }

      // Sequencer tracks (Animate Bake): interpolated keyframe offsets
      // applied to agent groups (rotation.y swing / position.y bob).
      // Delta-applied per frame so core-synced transforms stay authoritative.
      {
        const tracks = stLoop.rigState.tracks ?? [];
        if (stLoop.simState === 'running' && tracks.length > 0) {
          const tNow = stLoop.rigState.time;
          const interp = (keys: Array<{ t: number; v: number }>, t: number): number => {
            if (keys.length === 0) return 0;
            if (t <= keys[0].t) return keys[0].v;
            const last = keys[keys.length - 1];
            if (t >= last.t) return last.v;
            for (let i = 1; i < keys.length; i++) {
              if (t <= keys[i].t) {
                const a = keys[i - 1];
                const b = keys[i];
                const span = Math.max(1e-6, b.t - a.t);
                return a.v + ((b.v - a.v) * (t - a.t)) / span;
              }
            }
            return last.v;
          };
          for (const tr of tracks) {
            let v = interp(tr.keys, tNow);
            // Crossfade: blend from the previous clip's tracks over xfadeMs.
            const xfadeFrom = stLoop.rigState.xfadeFromTracks;
            const xfadeSec = (stLoop.rigState.xfadeMs ?? 250) / 1000;
            if (xfadeFrom && xfadeSec > 0 && tNow < xfadeSec) {
              const fromTr = xfadeFrom.find((f) => f.id === tr.id && f.channel === tr.channel);
              if (fromTr) {
                const vFrom = interp(fromTr.keys, tNow);
                v = vFrom + (v - vFrom) * (tNow / xfadeSec);
              }
            }
            const targets =
              tr.target === 'agents'
                ? stLoop.world.entities.filter((e) => e.partKind === 'agent')
                : stLoop.world.entities.filter((e) => e.id === tr.target);
            for (const ent of targets) {
              const grp = ctx.entityMap.get(ent.id);
              if (!grp) continue;
              const key = `${tr.id}:${ent.id}`;
              const prev = trackPrev.get(key) ?? 0;
              const delta = v - prev;
              trackPrev.set(key, v);
              if (tr.channel === 'swing') grp.rotation.y += delta;
              else if (tr.channel === 'bob') grp.position.y += delta;
              else if (tr.channel === 'pos_x') grp.position.x += delta;
              else if (tr.channel === 'pos_y') grp.position.y += delta;
              else if (tr.channel === 'pos_z') grp.position.z += delta;
              else if (tr.channel === 'rot_x') grp.rotation.x += delta;
              else if (tr.channel === 'rot_y') grp.rotation.y += delta;
              else if (tr.channel === 'rot_z') grp.rotation.z += delta;
              else if (tr.channel === 'scale') {
                const factor = prev > 0 && v > 0 ? v / prev : 1;
                if (factor !== 1) grp.scale.multiplyScalar(factor);
              }
            }
          }
        }
      }

      // Update selection box helper live
      if (ctx.transform.object && ctx.selectionHelper.visible) {
        ctx.selectionHelper.update();
      }

      // Sync compass quaternion at ~20Hz so React state doesn't thrash
      if (timeMs - lastQuatTick > 50) {
        lastQuatTick = timeMs;
        tmpQuat.copy(ctx.activeCam.quaternion);
        setCamQuat([tmpQuat.x, tmpQuat.y, tmpQuat.z, tmpQuat.w]);
      }

      // Animate uTime on compiled entity shader materials.
      entityShaderCacheRef.current.forEach((m) => {
        m.uniforms.uTime.value = timeMs / 1000;
      });

      // Snapshot interpolation (Step 2b): smooth monotonic lerp between
      // previous and current simulation snapshots using performance.now().
      const now = performance.now();
      const lastTick = lastTickTimeRef.current;
      const tickInterval = Math.max(120, tickIntervalRef.current);
      const alpha = lastTick > 0 ? Math.min(1, Math.max(0, (now - lastTick) / tickInterval)) : 1;

      const dtSec = 1 / 60;
      const hasTerrain = stLoop.world.terrain.hasTerrain;
      const camPos = ctx.activeCam.position;
      ctx.activeCam.updateMatrixWorld();
      cullProjMat.multiplyMatrices(ctx.activeCam.projectionMatrix, ctx.activeCam.matrixWorldInverse);
      cullFrustum.setFromProjectionMatrix(cullProjMat);
      const maxAnimDistSq = 65 * 65;
      let lodB = 0;
      let lodT = 0;
      let lodA = 0;
      let lodL = 0;
      let occludedCount = 0;
      let activeHumanSkels = 0;
      let activeAnimalSkels = 0;
      // Angular building-shadow occlusion culling list (up to 12 nearest close large buildings)
      const occluders: Array<{ dx: number; dy: number; dz: number; dist: number; halfAng: number }> = [];
      if (stLoop.displayFlags.occlusionCulling !== false) {
        ctx.entityMap.forEach((grp) => {
          if (occluders.length >= 12 || grp.userData.partKind !== 'structure' || !grp.visible) return;
          const bdx = grp.position.x - camPos.x;
          const bdz = grp.position.z - camPos.z;
          const bdist = Math.hypot(bdx, bdz);
          if (bdist < 8 || bdist > 68) return;
          const bdy = grp.position.y + 3.5 - camPos.y;
          occluders.push({ dx: bdx / bdist, dy: bdy / bdist, dz: bdz / bdist, dist: bdist, halfAng: Math.atan2(3.8, bdist) * 0.85 });
        });
      }
      const isOccludedByBuilding = (gx: number, gy: number, gz: number, dist: number): boolean => {
        if (occluders.length === 0) return false;
        const inv = 1 / Math.max(0.001, dist);
        const vx = (gx - camPos.x) * inv;
        const vy = (gy + 1.1 - camPos.y) * inv;
        const vz = (gz - camPos.z) * inv;
        for (let i = 0; i < occluders.length; i++) {
          const o = occluders[i];
          if (dist <= o.dist + 5.5) continue;
          const dot = vx * o.dx + vy * o.dy + vz * o.dz;
          if (dot > Math.cos(o.halfAng)) return true;
        }
        return false;
      };
      const hashId = (s: string) => {
        let h = 2166136261;
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return h >>> 0;
      };
      // Dirty-driven Static LOD: only rescan static buildings/trees/lanterns when camera moved/rotated or entity set changed
      const camMovedSq = camPos.distanceToSquared(lastLodCamPos);
      const camRotDot = Math.abs(ctx.activeCam.quaternion.dot(lastLodCamQuat));
      const doStaticLod =
        camMovedSq > 0.25 ||
        camRotDot < 0.9996 ||
        ctx.entityMap.size !== lastLodEntityCount ||
        timeMs - lastStaticLodMs > 750 ||
        ctx.isDraggingGizmo;
      if (doStaticLod) {
        lastLodCamPos.copy(camPos);
        lastLodCamQuat.copy(ctx.activeCam.quaternion);
        lastLodEntityCount = ctx.entityMap.size;
        lastStaticLodMs = timeMs;
      } else {
        lodB = staticLodCounts.buildings;
        lodT = staticLodCounts.trees;
        lodL = staticLodCounts.lanterns;
      }
      ctx.entityMap.forEach((grp, id) => {
        const pk = grp.userData.partKind as string | undefined;
        const isStaticEntity = !ctx.isDraggingGizmo && pk !== 'agent' && !grp.userData.hasSkin && !grp.userData.isAnimal && !grp.userData.isBuoyantBoat;
        if (isStaticEntity && !doStaticLod) {
          return;
        }
        // Never overwrite an entity while the user is actively dragging its gizmo!
        const isGizmoTarget = ctx.isDraggingGizmo && id === stLoop.world.selectedId;
        const prev = prevEntityStateRef.current.get(id);
        const curr = currEntityStateRef.current.get(id);
        let speedXZ = 0;
        const ddxPre = grp.position.x - camPos.x;
        const ddyPre = grp.position.y - camPos.y;
        const ddzPre = grp.position.z - camPos.z;
        const distPreSq = ddxPre * ddxPre + ddyPre * ddyPre + ddzPre * ddzPre;
        if (!isGizmoTarget && prev && curr) {
          // Constant-velocity 1-tick linear snapshot buffering; only sample height for near moving entities
          const ix = prev.pos[0] + (curr.pos[0] - prev.pos[0]) * alpha;
          const iz = prev.pos[2] + (curr.pos[2] - prev.pos[2]) * alpha;
          const dx = curr.pos[0] - prev.pos[0];
          const dz = curr.pos[2] - prev.pos[2];
          speedXZ = Math.hypot(dx, dz);
          const isGroundedMover =
            (pk === 'agent' || grp.userData?.hasSkin) &&
            hasTerrain &&
            !userElevatedIdsRef.current.has(id);
          const iy = isGroundedMover && distPreSq < 90 * 90 && speedXZ > 0.005
            ? sampleTerrainHeight(stLoop.world.terrain, ix, iz)
            : prev.pos[1] + (curr.pos[1] - prev.pos[1]) * alpha;
          grp.position.set(ix, iy, iz);

          // Face walk direction when moving; preserve lastYaw when stopped so NPCs never snap to 0 deg
          if (grp.userData?.hasSkin || grp.userData?.humanBones) {
            let curYaw = Number(grp.userData.lastYaw ?? grp.rotation.y);
            if (isSimRunning && speedXZ > 0.04) {
              const targetYaw = Math.atan2(dx, dz);
              let diff = targetYaw - curYaw;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              curYaw = curYaw + diff * 0.16;
              grp.userData.lastYaw = curYaw;
            }
            grp.rotation.y = curYaw;
          } else if (!grp.userData?.humanBones) {
            const rx = prev.rot[0] + (curr.rot[0] - prev.rot[0]) * alpha;
            const ry = prev.rot[1] + (curr.rot[1] - prev.rot[1]) * alpha;
            const rz = prev.rot[2] + (curr.rot[2] - prev.rot[2]) * alpha;
            grp.rotation.set(
              THREE.MathUtils.degToRad(rx),
              THREE.MathUtils.degToRad(ry),
              THREE.MathUtils.degToRad(rz)
            );
          }

          // Respect real 1:1 SI scale (1,1,1 default for GLBs, or user scale_overrides!)
          const sx = prev.scale[0] + (curr.scale[0] - prev.scale[0]) * alpha;
          const sy = prev.scale[1] + (curr.scale[1] - prev.scale[1]) * alpha;
          const sz = prev.scale[2] + (curr.scale[2] - prev.scale[2]) * alpha;
          grp.scale.set(Math.max(0.05, sx), Math.max(0.05, sy), Math.max(0.05, sz));
        }

        // Real multi-point Gerstner wave buoyancy for wooden boats & river barges
        if (grp.userData.isBuoyantBoat) {
          const bx = grp.position.x;
          const bz = grp.position.z;
          const wL = stLoop.world.terrain.waterLevel;
          const tW = ctx.animTimeSec;
          const wBow = evalGerstnerWave(bx, bz + 2.4, tW);
          const wStern = evalGerstnerWave(bx, bz - 2.4, tW);
          const wPort = evalGerstnerWave(bx - 1.1, bz, tW);
          const wStbd = evalGerstnerWave(bx + 1.1, bz, tW);
          const avgY = (wBow.y + wStern.y + wPort.y + wStbd.y) * 0.25;
          grp.position.y = wL + avgY - 0.14;
          grp.rotation.x = Math.atan2(wStern.y - wBow.y, 4.8) * 0.9;
          grp.rotation.z = Math.atan2(wPort.y - wStbd.y, 2.2) * 0.7;
        }

        // Stamp moving villagers into dynamic track deformation buffer (mud/snow footprints)
        if (isSimRunning && !hitStopped && pk === 'agent' && speedXZ > 0.08) {
          ctx.trackBuf.stamp(grp.position.x, grp.position.z, 1.35, 0.22);
        }

        // Respect user visibility flag first
        if (grp.userData.entVisible === false) {
          grp.visible = false;
          return;
        }

        const ddx = grp.position.x - camPos.x;
        const ddy = grp.position.y - camPos.y;
        const ddz = grp.position.z - camPos.z;
        const distSq = ddx * ddx + ddy * ddy + ddz * ddz;

        // 3-Tier GPU-Instanced LOD: Tier 0 = full GLB, Tier 1 = batched InstancedMesh, Tier 2 = culled
        if (id === stLoop.world.selectedId) {
          grp.visible = true;
        } else {
          const oh = Number(grp.userData.orgHeightM ?? 0);
          const dist = Math.sqrt(distSq);
          if (grp.userData.isMicroOrg) {
            grp.visible = false;
            return;
          } else if (grp.userData.isTinyOrg) {
            if (dist < 20) {
              grp.visible = cullFrustum.intersectsSphere(cullSphere.set(grp.position, 2.5));
            } else {
              grp.visible = false;
            }
            if (!grp.visible) return;
          } else if (grp.userData.isSmallProp) {
            // Tight close-detail cutoff for high-poly Poly Haven micro-props (lantern 34k, chair 20k, bed 19k, wardrobe 12k tris!)
            const propLimit = grp.userData.isLantern ? 20 : 24;
            if (dist < propLimit) {
              const inView = cullFrustum.intersectsSphere(cullSphere.set(grp.position, 2.5));
              if (!inView) { grp.visible = false; return; }
              if (isOccludedByBuilding(grp.position.x, grp.position.y, grp.position.z, dist)) {
                grp.visible = false;
                occludedCount++;
                return;
              }
              grp.visible = true;
            } else if (grp.userData.isLantern && dist <= 190 && lodL < 120 && cullFrustum.intersectsSphere(cullSphere.set(grp.position, 2.5))) {
              grp.visible = false;
              lodPos.copy(grp.position);
              lodQuat.identity();
              lodScale.set(1, 1, 1);
              lodMatrix.compose(lodPos, lodQuat, lodScale);
              ctx.lodLanternsIM.setMatrixAt(lodL, lodMatrix);
              lodL++;
              return;
            } else {
              grp.visible = false;
              return;
            }
          } else if (pk === 'structure') {
            if (grp.userData.skipBuildingLod || grp.userData.isLandmark) {
              if (dist < 290) {
                const inView = cullFrustum.intersectsSphere(cullSphere.set(grp.position, 22));
                grp.visible = inView;
                if (!inView) return;
              } else {
                grp.visible = false;
                return;
              }
            } else if (grp.userData.isMarketStall) {
              if (dist < 190) {
                const inView = cullFrustum.intersectsSphere(cullSphere.set(grp.position, 12));
                grp.visible = inView;
                if (!inView) return;
              } else {
                grp.visible = false;
                return;
              }
            } else if (dist < 62) {
              const inView = cullFrustum.intersectsSphere(cullSphere.set(grp.position, 18));
              grp.visible = inView;
              if (!inView) return;
            } else if (dist <= 900 && lodB < 400 && cullFrustum.intersectsSphere(cullSphere.set(grp.position, 18))) {
              grp.visible = false;
              lodPos.copy(grp.position);
              lodQuat.copy(grp.quaternion);
              const dims = grp.userData.lodDims as [number, number, number] | undefined;
              if (dims) {
                lodScale.set(
                  grp.scale.x * Math.max(0.45, Math.min(2.4, dims[0] / 6.6)),
                  grp.scale.y * Math.max(0.45, Math.min(2.4, dims[1] / 6.8)),
                  grp.scale.z * Math.max(0.45, Math.min(2.4, dims[2] / 5.4))
                );
              } else {
                lodScale.copy(grp.scale);
              }
              lodMatrix.compose(lodPos, lodQuat, lodScale);
              const bh = hashId(id);
              ctx.lodBuildingsIM.setMatrixAt(lodB, lodMatrix);
              lodColor.setHex(ctx.usingGlbBuildingLod ? 0xffffff : lodBuildingTints[bh % lodBuildingTints.length]);
              ctx.lodBuildingsIM.setColorAt(lodB, lodColor);
              if (!ctx.usingGlbBuildingLod) {
                ctx.lodBuildingRoofsIM.setMatrixAt(lodB, lodMatrix);
                lodColor.setHex(lodRoofTints[bh % lodRoofTints.length]);
                ctx.lodBuildingRoofsIM.setColorAt(lodB, lodColor);
              }
              lodB++;
              return;
            } else {
              grp.visible = false;
              return;
            }
          } else if (pk === 'plant' && oh >= 3.0 && !grp.userData.isTinyOrg && !grp.userData.isAnimal) {
            if (dist < 68) {
              const inView = cullFrustum.intersectsSphere(cullSphere.set(grp.position, 14));
              grp.visible = inView;
              if (!inView) return;
            } else if (dist <= 780 && lodT < 500 && cullFrustum.intersectsSphere(cullSphere.set(grp.position, 14))) {
              grp.visible = false;
              lodPos.copy(grp.position);
              lodQuat.copy(grp.quaternion);
              const ts = Math.max(0.55, Math.min(1.6, oh / 9.5));
              lodScale.set(grp.scale.x * ts, grp.scale.y * ts, grp.scale.z * ts);
              lodMatrix.compose(lodPos, lodQuat, lodScale);
              ctx.lodTreesIM.setMatrixAt(lodT, lodMatrix);
              lodColor.setHex(lodTreeTints[hashId(id) % lodTreeTints.length]);
              ctx.lodTreesIM.setColorAt(lodT, lodColor);
              ctx.lodTreeTrunksIM.setMatrixAt(lodT, lodMatrix);
              lodT++;
              return;
            } else {
              grp.visible = false;
              return;
            }
          } else if (pk === 'agent') {
            if (dist < 34) {
              const inView = cullFrustum.intersectsSphere(cullSphere.set(grp.position, 4));
              if (!inView) { grp.visible = false; return; }
              if (isOccludedByBuilding(grp.position.x, grp.position.y, grp.position.z, dist)) {
                grp.visible = false;
                occludedCount++;
                return;
              }
              grp.visible = true;
            } else if (dist <= 300 && lodA < 400 && cullFrustum.intersectsSphere(cullSphere.set(grp.position, 4))) {
              grp.visible = false;
              lodPos.copy(grp.position);
              lodQuat.copy(grp.quaternion);
              lodScale.copy(grp.scale);
              lodMatrix.compose(lodPos, lodQuat, lodScale);
              ctx.lodAgentsIM.setMatrixAt(lodA, lodMatrix);
              lodColor.setHex(lodAgentTints[hashId(id) % lodAgentTints.length]);
              ctx.lodAgentsIM.setColorAt(lodA, lodColor);
              lodA++;
              return;
            } else {
              grp.visible = false;
              return;
            }
          } else if (grp.userData.isAnimal) {
            if (dist < 72 && cullFrustum.intersectsSphere(cullSphere.set(grp.position, 4))) {
              grp.visible = true;
            } else {
              grp.visible = false;
              return;
            }
          } else {
            const propLimit = grp.userData.isBuoyantBoat ? 260 : 24;
            const inView =
              dist < propLimit && cullFrustum.intersectsSphere(cullSphere.set(grp.position, grp.userData.isBuoyantBoat ? 6 : 3));
            if (!inView) { grp.visible = false; return; }
            if (!grp.userData.isBuoyantBoat && isOccludedByBuilding(grp.position.x, grp.position.y, grp.position.z, dist)) {
              grp.visible = false;
              occludedCount++;
              return;
            }
            grp.visible = true;
          }
        }

        // Skip distant skeletal / mixer updates beyond 42 m from camera for smooth FPS
        if (distSq > 42 * 42) return;

        // Category + per-entity Skeleton Selector gating
        const skelCat = (grp.userData?.skelCategory as SkelCategory | undefined) ?? (pk === 'agent' ? 'human' : 'none');
        const skelOn = shouldAnimateSkeleton(id, skelCat, stLoop.displayFlags, stLoop.world.selectedId);

        // Drive embedded GLB AnimationMixers (animals: Cow, Horse, Dog, Deer, Sheep, Snake, Fish, Rat, Frog)
        // Freeze cleanly when simulation is paused so animals never keep falling/moving while paused.
        const mxEntry = mixersRef.current.get(id);
        if (mxEntry) {
          if (skelOn) {
            activeAnimalSkels++;
            if (stLoop.simState === 'running') {
              const wantMode: 'walk' | 'idle' = speedXZ > 0.04 ? 'walk' : 'idle';
              if (wantMode !== mxEntry.mode) {
                mxEntry.mode = wantMode;
                const fromAct = wantMode === 'walk' ? mxEntry.idleAction : mxEntry.walkAction;
                const toAct = wantMode === 'walk' ? mxEntry.walkAction : mxEntry.idleAction;
                if (toAct) {
                  toAct.reset().fadeIn(0.25).play();
                  if (fromAct && fromAct !== toAct) fromAct.fadeOut(0.25);
                }
              }
              mxEntry.mixer.update(dtSec);
            } else if (!mxEntry.idleAction?.isRunning()) {
              mxEntry.mixer.update(0);
            }
          }
        }

        // Drive retargeted 45-clip CC0 UAL AnimationMixer on rigged Human NPCs (falls back to procedural pose if UAL still loading)
        const hb = grp.userData?.humanBones as Record<string, HumanBoneBinding> | null | undefined;
        if (hb && !skelOn) return;
        if (hb && pk === 'agent') {
          activeHumanSkels++;
          const isRunning = stLoop.simState === 'running';
          const seedOff = Number(grp.userData?.animPhase ?? 0);
          const tickSec = Math.max(0.08, tickIntervalRef.current / 1000);
          const instSpeedMps = isRunning ? speedXZ / tickSec : 0;
          const prevSpd = Number(grp.userData.smoothSpeedMps ?? 0);
          const smoothSpeed = isRunning ? prevSpd + (instSpeedMps - prevSpd) * 0.22 : 0;
          grp.userData.smoothSpeedMps = smoothSpeed;
          const targetW = !isRunning ? 0.0 : smoothSpeed > 0.08 ? Math.min(1.0, smoothSpeed / 1.15) : 0.0;
          const prevW = Number(grp.userData.walkBlend ?? 0);
          grp.userData.walkBlend = isRunning ? prevW + (targetW - prevW) * 0.16 : 0.0;

          if (ualReadyRef.current && !humanMixersRef.current.has(id) && grp.children[0]) {
            // Reset to exact T-pose rest quaternions before computing rest matrices on first UAL bind
            for (const e of Object.values(hb)) {
              e.bone.quaternion.copy(e.rest);
            }
            grp.children[0].updateMatrixWorld(true);
            const cKey = String(grp.userData.glbFile || grp.userData.visualKey || 'human');
            const ualClips = retargetUalClipsForRoot(grp.children[0], cKey);
            if (ualClips.length >= 20) {
              const mixer = new THREE.AnimationMixer(grp.children[0]);
              const actions = new Map<string, THREE.AnimationAction>();
              const availNames = new Set<string>();
              for (const clip of ualClips) {
                const act = mixer.clipAction(clip);
                if (UAL_ONE_SHOT_CLIPS.has(clip.name)) {
                  act.setLoop(THREE.LoopOnce, 1);
                  act.clampWhenFinished = true;
                } else {
                  act.setLoop(THREE.LoopRepeat, Infinity);
                }
                actions.set(clip.name, act);
                availNames.add(clip.name);
              }
              const idleAct = actions.get('Idle') ?? actions.values().next().value;
              if (idleAct) {
                idleAct.time = seedOff % Math.max(0.1, idleAct.getClip().duration);
                idleAct.play();
                mixer.update(0);
              }
              humanMixersRef.current.set(id, {
                mixer,
                actions,
                availNames,
                activeClip: idleAct ? idleAct.getClip().name : 'Idle',
                clipCount: ualClips.length,
              });
            }
          }

          const hm = humanMixersRef.current.get(id);
          if (hm) {
            const pv = stLoop.ualPreview;
            const pvMatches = pv?.clip && (pv.targetMode === 'all' || id === stLoop.world.selectedId) && hm.availNames.has(pv.clip);
            if (pvMatches && pv.clip) {
              if (pv.clip !== hm.activeClip) {
                const prevAct = hm.actions.get(hm.activeClip);
                const nextAct = hm.actions.get(pv.clip);
                if (nextAct) {
                  nextAct.reset().setEffectiveWeight(1).fadeIn(0.18).play();
                  if (prevAct && prevAct !== nextAct) prevAct.fadeOut(0.18);
                  hm.activeClip = pv.clip;
                }
              }
              const curAct = hm.actions.get(hm.activeClip);
              if (curAct) {
                if (pv.scrub !== null) {
                  curAct.time = Math.max(0, Math.min(curAct.getClip().duration, pv.scrub * curAct.getClip().duration));
                  curAct.timeScale = 0;
                  hm.mixer.update(0);
                } else {
                  curAct.timeScale = pv.paused ? 0 : Math.max(0.2, Math.min(2.5, pv.speed));
                  hm.mixer.update(Math.min(0.05, Math.max(0, frameDtSec)));
                }
              }
              return;
            }
            if (isRunning) {
              const wantClip = pickUalClipName(smoothSpeed, String(grp.userData?.entActivity ?? ''), hm.availNames);
              if (wantClip !== hm.activeClip) {
                const prevAct = hm.actions.get(hm.activeClip);
                const nextAct = hm.actions.get(wantClip);
                if (nextAct) {
                  nextAct.reset().setEffectiveWeight(1).fadeIn(0.22).play();
                  if (prevAct && prevAct !== nextAct) prevAct.fadeOut(0.22);
                  hm.activeClip = wantClip;
                }
              }
              const curAct = hm.actions.get(hm.activeClip);
              if (curAct) {
                if (hm.activeClip === 'Walk' || hm.activeClip === 'Push') {
                  curAct.timeScale = Math.max(0.75, Math.min(1.65, 0.75 + smoothSpeed * 0.3));
                } else if (hm.activeClip === 'Jog_Fwd' || hm.activeClip === 'Sprint') {
                  curAct.timeScale = Math.max(0.85, Math.min(1.75, 0.85 + smoothSpeed * 0.14));
                } else {
                  curAct.timeScale = 1.0;
                }
              }
              hm.mixer.update(Math.min(0.05, Math.max(0, frameDtSec)));
            }
            return;
          }
        }
        if (hb) {
          const isRunning = stLoop.simState === 'running';
          const seedOff = Number(grp.userData?.animPhase ?? 0);
          const tickSec = Math.max(0.08, tickIntervalRef.current / 1000);
          const instSpeedMps = isRunning ? speedXZ / tickSec : 0;
          const prevSpd = Number(grp.userData.smoothSpeedMps ?? 0);
          const smoothSpeed = isRunning ? prevSpd + (instSpeedMps - prevSpd) * 0.22 : 0;
          grp.userData.smoothSpeedMps = smoothSpeed;
          const isWalking = isRunning && smoothSpeed > 0.08;
          const targetW = !isRunning ? 0.0 : smoothSpeed > 0.08 ? Math.min(1.0, smoothSpeed / 1.15) : 0.0;
          const prevW = Number(grp.userData.walkBlend ?? 0);
          const walkW = isRunning ? prevW + (targetW - prevW) * 0.16 : 0.0;
          grp.userData.walkBlend = walkW;
          const prevPhase = Number(grp.userData.walkPhase ?? seedOff);
          const walkPhase = walkW > 0.04 ? prevPhase + frameDtSec * (4.2 + Math.min(3.5, smoothSpeed * 2.2)) : prevPhase;
          grp.userData.walkPhase = walkPhase;
          const s = isRunning ? Math.sin(walkPhase) : 0;
          const c = isRunning ? Math.cos(walkPhase) : 0;
          const sLag = isRunning ? Math.sin(walkPhase - 0.55) : 0;
          const cLag = isRunning ? Math.cos(walkPhase - 0.55) : 0;
          const breathe = isRunning ? Math.sin(tSec * 1.6 + seedOff) : 0;
          const actPhase = tSec * 3.1 + seedOff;
          const actLow = String(grp.userData?.entActivity ?? '').toLowerCase();
          const jobLow = String(grp.userData?.entJob ?? '').toLowerCase();
          let actKind: 'eat' | 'cook' | 'work' | 'social' | 'tensed' | 'sleep' | 'idle' = 'idle';
          if (/eat|drink/.test(actLow)) actKind = 'eat';
          else if (/cook/.test(actLow)) actKind = 'cook';
          else if (/cut_wood|farm|build|work|smith|herd|fish|heal/.test(actLow)) actKind = 'work';
          else if (/buy|sell|social|teach|learn|govern/.test(actLow)) actKind = 'social';
          else if (/tensed|patrol/.test(actLow)) actKind = 'tensed';
          else if (/sleep/.test(actLow)) actKind = 'sleep';
          else if (/guard/.test(jobLow)) actKind = 'tensed';
          else if (/farmer|lumberjack|builder|smith|cook|herder|fisher|collector/.test(jobLow)) actKind = 'work';
          else if (/trader|teacher|herbalist|politician/.test(jobLow)) actKind = 'social';

          const idleAmt = isRunning ? Math.max(0, 1 - walkW) : 0;
          const workSwing = actKind === 'work' ? Math.sin(actPhase) * idleAmt : 0;
          const eatCycle = actKind === 'eat' ? (0.5 + 0.5 * Math.sin(actPhase * 0.9)) * idleAmt : 0;
          const cookStirL = actKind === 'cook' ? Math.sin(actPhase) * idleAmt : 0;
          const cookStirR = actKind === 'cook' ? Math.cos(actPhase) * idleAmt : 0;
          const socialGest = actKind === 'social' ? Math.sin(actPhase * 0.85) * idleAmt : 0;
          const tensedLift = actKind === 'tensed' ? idleAmt : 0;
          const sleepDrop = actKind === 'sleep' ? idleAmt : 0;

          const poseAxis = (key: string, axis: 'localRight' | 'localFwd' | 'localUp', ang: number) => {
            const e = hb[key];
            if (!e) return;
            tmpDeltaQ.setFromAxisAngle(e[axis], ang);
            e.bone.quaternion.copy(e.rest).multiply(tmpDeltaQ);
          };

          // Pelvis & spine counter-twist (grounded, natural contralateral motion)
          if (hb['Hips']) {
            const e = hb['Hips'];
            tmpDeltaQ.setFromAxisAngle(e.localUp, -s * 0.075 * walkW);
            tmpDeltaQ2.setFromAxisAngle(e.localFwd, s * 0.025 * walkW);
            e.bone.quaternion.copy(e.rest).multiply(tmpDeltaQ).multiply(tmpDeltaQ2);
          }
          poseAxis('Abdomen', 'localUp', s * 0.04 * walkW);
          poseAxis('Torso', 'localUp', s * 0.08 * walkW + socialGest * 0.08 + workSwing * 0.08);
          poseAxis('Chest', 'localRight', breathe * 0.022 + 0.04 * walkW + Math.abs(workSwing) * 0.14 + eatCycle * 0.06);

          // Shoulders: subtle natural elevation
          poseAxis('Shoulder.L', 'localFwd', (-0.025 * s - 0.012 * breathe) * (0.3 + 0.7 * walkW));
          poseAxis('Shoulder.R', 'localFwd', (0.025 * s + 0.012 * breathe) * (0.3 + 0.7 * walkW));

          // Legs: natural opposite-phase stride (right-hand rule: +angle swings -Y leg backward -Z, -angle forward +Z)
          poseAxis('UpperLeg.L', 'localRight', s * 0.48 * walkW);
          poseAxis('UpperLeg.R', 'localRight', -s * 0.48 * walkW);
          poseAxis('LowerLeg.L', 'localRight', Math.max(0, -c) * 0.56 * walkW + 0.04 * walkW);
          poseAxis('LowerLeg.R', 'localRight', Math.max(0, c) * 0.56 * walkW + 0.04 * walkW);
          poseAxis('Foot.L', 'localRight', (-s * 0.16 + Math.max(0, sLag) * 0.12) * walkW);
          poseAxis('Foot.R', 'localRight', (s * 0.16 + Math.max(0, -sLag) * 0.12) * walkW);

          // Arms: rest * R_pitch(localRight) * R_drop(localFwd) so hands swing cleanly FORWARD/BACKWARD in world space!
          // Contralateral: when s > 0 (left leg back), left arm swings FORWARD (negative pitchL) & right arm BACK (positive pitchR).
          if (hb['UpperArm.L']) {
            const e = hb['UpperArm.L'];
            const pitchL =
              -s * 0.62 * walkW -
              Math.abs(workSwing) * 0.48 -
              eatCycle * 0.18 -
              cookStirL * 0.18 -
              (actKind === 'cook' ? 0.55 * idleAmt : 0) -
              Math.max(0, socialGest) * 0.34 -
              tensedLift * 0.24;
            tmpDeltaQ.setFromAxisAngle(e.localRight, pitchL);
            tmpDeltaQ2.setFromAxisAngle(e.localFwd, -1.34 - breathe * 0.02);
            e.bone.quaternion.copy(e.rest).multiply(tmpDeltaQ).multiply(tmpDeltaQ2);
          }
          if (hb['UpperArm.R']) {
            const e = hb['UpperArm.R'];
            const pitchR =
              s * 0.62 * walkW -
              (0.28 + 0.65 * Math.max(0, workSwing)) * (actKind === 'work' ? idleAmt : 0) -
              eatCycle * 0.95 -
              cookStirR * 0.18 -
              (actKind === 'cook' ? 0.55 * idleAmt : 0) -
              Math.max(0, -socialGest) * 0.36 -
              tensedLift * 0.24;
            tmpDeltaQ.setFromAxisAngle(e.localRight, pitchR);
            tmpDeltaQ2.setFromAxisAngle(e.localFwd, 1.34 + breathe * 0.02);
            e.bone.quaternion.copy(e.rest).multiply(tmpDeltaQ).multiply(tmpDeltaQ2);
          }

          // Elbows hinge around localUp AFTER T-pose drop (negative bends L forward, positive bends R forward!)
          const elbowBendL =
            (isWalking ? (0.12 + Math.max(0, s) * 0.55) * walkW : 0) +
            Math.abs(workSwing) * 0.55 +
            (actKind === 'cook' ? (0.85 + cookStirL * 0.18) * idleAmt : 0) +
            Math.max(0, socialGest) * 0.56 +
            tensedLift * 0.52;
          const elbowBendR =
            (isWalking ? (0.12 + Math.max(0, -s) * 0.55) * walkW : 0) +
            (actKind === 'work' ? (0.35 + Math.max(0, workSwing) * 0.72) * idleAmt : 0) +
            eatCycle * 1.15 +
            (actKind === 'cook' ? (0.85 + cookStirR * 0.18) * idleAmt : 0) +
            Math.max(0, -socialGest) * 0.60 +
            tensedLift * 0.52;
          poseAxis('LowerArm.L', 'localUp', -(0.20 + elbowBendL));
          poseAxis('LowerArm.R', 'localUp', +(0.20 + elbowBendR));

          // Hands: phase-lagged wrist follow-through around localUp + subtle roll around localFwd
          if (hb['Hand.L']) {
            const e = hb['Hand.L'];
            tmpDeltaQ.setFromAxisAngle(e.localUp, -(sLag * 0.22 * walkW + socialGest * 0.24));
            tmpDeltaQ2.setFromAxisAngle(e.localFwd, -0.04 + cLag * 0.08 * walkW);
            e.bone.quaternion.copy(e.rest).multiply(tmpDeltaQ).multiply(tmpDeltaQ2);
          }
          if (hb['Hand.R']) {
            const e = hb['Hand.R'];
            tmpDeltaQ.setFromAxisAngle(e.localUp, +(sLag * 0.22 * walkW + workSwing * 0.30 + eatCycle * 0.22 - socialGest * 0.24));
            tmpDeltaQ2.setFromAxisAngle(e.localFwd, 0.04 - cLag * 0.08 * walkW);
            e.bone.quaternion.copy(e.rest).multiply(tmpDeltaQ).multiply(tmpDeltaQ2);
          }

          // Attach lantern JiggleBodySim pendulum swing + one-time cm-rig hand-bone recalibration
          const mount = grp.userData.heldPropMount as THREE.Group | undefined;
          if (mount && !mount.userData.calibratedWs && grp.parent && mount.parent) {
            grp.updateMatrixWorld(true);
            const wsV = new THREE.Vector3();
            mount.parent.getWorldScale(wsV);
            const ws = Math.max(0.001, (wsV.x + wsV.y + wsV.z) / 3);
            const invS = 1.0 / ws;
            mount.position.set(0.02 * invS, 0.08 * invS, 0.04 * invS);
            mount.rotation.set(0.28, 0.0, -0.14);
            mount.scale.setScalar(invS * 1.15);
            mount.userData.calibratedWs = true;
          }
          const lanternPivot = mount?.getObjectByName('lantern_jiggle_pivot');
          if (lanternPivot) {
            let js = jiggleSimsRef.current.get(id);
            if (!js) {
              js = new JiggleBodySim();
              jiggleSimsRef.current.set(id, js);
            }
            js.step(frameDtSec, smoothSpeed, tSec, seedOff);
            lanternPivot.rotation.x = js.angleX;
            lanternPivot.rotation.z = js.angleZ;
          }
          // Neck counter-stabilization & natural head look-around / eat-nod / sleep-droop
          poseAxis('Neck', 'localUp', -s * 0.045 * walkW);
          if (hb['Head']) {
            const e = hb['Head'];
            tmpDeltaQ.setFromAxisAngle(
              e.localUp,
              Math.sin(tSec * (actKind === 'tensed' ? 1.5 : 0.65) + seedOff * 1.7) * (actKind === 'tensed' ? 0.32 : 0.16)
            );
            tmpDeltaQ2.setFromAxisAngle(e.localRight, sleepDrop * 0.28 + eatCycle * 0.14);
            e.bone.quaternion.copy(e.rest).multiply(tmpDeltaQ).multiply(tmpDeltaQ2);
          }
        }
      });

      if (doStaticLod) {
        staticLodCounts = { buildings: lodB, trees: lodT, lanterns: lodL };
        ctx.lodBuildingsIM.count = lodB;
        ctx.lodBuildingsIM.instanceMatrix.needsUpdate = true;
        if (ctx.lodBuildingsIM.instanceColor) ctx.lodBuildingsIM.instanceColor.needsUpdate = true;
        if (!ctx.usingGlbBuildingLod) {
          ctx.lodBuildingRoofsIM.count = lodB;
          ctx.lodBuildingRoofsIM.instanceMatrix.needsUpdate = true;
          if (ctx.lodBuildingRoofsIM.instanceColor) ctx.lodBuildingRoofsIM.instanceColor.needsUpdate = true;
        }
        ctx.lodTreesIM.count = lodT;
        ctx.lodTreesIM.instanceMatrix.needsUpdate = true;
        if (ctx.lodTreesIM.instanceColor) ctx.lodTreesIM.instanceColor.needsUpdate = true;
        ctx.lodTreeTrunksIM.count = lodT;
        ctx.lodTreeTrunksIM.instanceMatrix.needsUpdate = true;
        ctx.lodLanternsIM.count = lodL;
        ctx.lodLanternsIM.instanceMatrix.needsUpdate = true;
      }
      ctx.lodAgentsIM.count = lodA;
      ctx.lodAgentsIM.instanceMatrix.needsUpdate = true;
      if (ctx.lodAgentsIM.instanceColor) ctx.lodAgentsIM.instanceColor.needsUpdate = true;
      lodCounts = { buildings: lodB, trees: lodT, agents: lodA };
      ctx.lastOccludedCount = occludedCount;
      activeSkelCountsRef.current = { humans: activeHumanSkels, animals: activeAnimalSkels };

      // Camera-following CSM-style crisp near shadow frustum + smart refresh throttling (eliminates 3x/s shadow stall!)
      const shadowShiftSq = ctx.controls.target.distanceToSquared(lastShadowTarget);
      if (
        (ctx.isDraggingGizmo && timeMs - lastShadowTick > 250) ||
        shadowShiftSq > 144 ||
        (stLoop.simState === 'running' && timeMs - lastShadowTick > 1200)
      ) {
        lastShadowTick = timeMs;
        lastShadowTarget.copy(ctx.controls.target);
        const camDist = ctx.activeCam.position.distanceTo(ctx.controls.target);
        const halfFrust = Math.max(48, Math.min(160, camDist * 0.95));
        const sx = Math.round(ctx.controls.target.x / 4) * 4;
        const sz = Math.round(ctx.controls.target.z / 4) * 4;
        const sunOffset = ctx.waterUniforms.uSunDir.value;
        ctx.dirLight.target.position.set(sx, 0, sz);
        ctx.dirLight.position.set(sx + sunOffset.x * 220, Math.max(60, sunOffset.y * 220), sz + sunOffset.z * 220);
        const sc = ctx.dirLight.shadow.camera;
        if (Math.abs(sc.right - halfFrust) > 6) {
          sc.left = -halfFrust; sc.right = halfFrust; sc.top = halfFrust; sc.bottom = -halfFrust;
          sc.near = 10; sc.far = 650;
          sc.updateProjectionMatrix();
        }
        ctx.dirLight.target.updateMatrixWorld();
        ctx.renderer.shadowMap.needsUpdate = true;
      }

      if (bloomPassRef.current) {
        bloomPassRef.current.enabled = Boolean(postBloomRef.current);
      }
      if (rendererBackendRef.current === 'webgpu' && wgpuRendererRef.current && wgpuSceneRef.current) {
        try {
          const wScene = wgpuSceneRef.current;
          ctx.scene.updateMatrixWorld(true);
          if (ctx.scene.background instanceof THREE.Color) {
            wScene.scene.background = ctx.scene.background;
          }
          wScene.dirLight.position.copy(ctx.dirLight.position);
          wScene.dirLight.target.position.copy(ctx.dirLight.target.position);
          wScene.dirLight.target.updateMatrixWorld();
          wScene.dirLight.color.copy(ctx.dirLight.color);
          // Compensate for absence of WebGL PMREM IBL in isolated WebGPU scene
          wScene.dirLight.intensity = ctx.dirLight.intensity * 1.45;
          wScene.hemiLight.intensity = ctx.hemiLight.intensity * 2.1;
          wScene.ambientLight.intensity = ctx.ambientLight.intensity * 3.0;
          for (const pair of wScene.pairs) {
            let v = true;
            let p: THREE.Object3D | null = pair.src;
            while (p) {
              if (!p.visible) { v = false; break; }
              p = p.parent;
            }
            pair.dst.visible = v;
            if (v) {
              pair.dst.matrix.copy(pair.src.matrixWorld);
              pair.dst.matrixWorld.copy(pair.src.matrixWorld);
            }
          }
          wgpuRendererRef.current.render(wScene.scene, ctx.activeCam);
        } catch (err) {
          disableWebGpuOverlay();
          setRendererNote(`WebGPU fallback: ${err instanceof Error ? err.message : 'render error'}`);
          ctx.renderer.render(ctx.scene, ctx.activeCam);
        }
      } else if (postBloomRef.current && ctx.activeCam === ctx.perspCam) {
        ctx.composer.render();
      } else {
        ctx.renderer.render(ctx.scene, ctx.activeCam);
      }
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (renderer) {
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        renderer.domElement.removeEventListener('pointerdown', onRmbDown);
        renderer.domElement.removeEventListener('contextmenu', onContextMenu);
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      }
      window.removeEventListener('pointermove', onRmbMove);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointerup', onRmbUp);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      transform.removeEventListener('dragging-changed', onDraggingChanged);
      mixersRef.current.clear();
      humanMixersRef.current.clear();
      pmrem.dispose();
      envRT.dispose();

      entityMap.forEach((g) => disposeObject3D(g));
      entityMap.clear();
      terrainMesh.geometry.dispose();
      (terrainMesh.material as THREE.Material).dispose();
      waterMesh.geometry.dispose();
      (waterMesh.material as THREE.Material).dispose();
      grainGeo.dispose();
      grainMat.dispose();
      lodBuildingGeo.dispose();
      lodBuildingMat.dispose();
      lodRoofGeo.dispose();
      lodRoofMat.dispose();
      lodTreeGeo.dispose();
      lodTreeMat.dispose();
      lodAgentGeo.dispose();
      lodAgentMat.dispose();
      lodLanternGeo.dispose();
      lodLanternMat.dispose();
      skyDome.geometry.dispose();
      (skyDome.material as THREE.Material).dispose();
      smokeIM.geometry.dispose();
      (smokeIM.material as THREE.Material).dispose();
      clothSimListRef.current.forEach((c) => c.geo.dispose());
      clothSimListRef.current = [];
      fractureMgr.dispose(scene);
      trackBuf.dispose();
      unmountedForLod = true;
      if (threeRef.current?.terrainHeightTex) threeRef.current.terrainHeightTex.dispose();
      dummyLightTex.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      envRT.dispose();
      controls.dispose();
      transform.dispose();
      disableWebGpuOverlay();
      delete (window as unknown as { __niuRenderStats?: unknown; __niuFocusAgent?: unknown }).__niuRenderStats;
      delete (window as unknown as { __niuFocusAgent?: unknown }).__niuFocusAgent;
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      threeRef.current = null;
    };
  }, []);

  // Re-sync renderer size cleanly when returning to the kept-mounted 3D tab (NEVER touches camera pos/target!)
  useEffect(() => {
    if (!isActive || !threeRef.current || !mountRef.current) return;
    const rect = mountRef.current.getBoundingClientRect();
    if (rect.width < 16 || rect.height < 16) return;
    const ctx = threeRef.current;
    ctx.perspCam.aspect = rect.width / rect.height;
    ctx.perspCam.updateProjectionMatrix();
    ctx.renderer.setSize(rect.width, rect.height);
    ctx.composer.setSize(rect.width, rect.height);
    wgpuRendererRef.current?.setSize(rect.width, rect.height);
  }, [isActive]);

  // High-rate (6.7 Hz) live entity sync bypassing full React workbench re-renders for silky-smooth simulation
  useEffect(() => {
    const applyWeatheringInPlace = (grp: THREE.Group, ent: { partKind?: string; condition?: number; hydration?: number; rustFrac?: number; colonization?: { organism: string; percent: number } | null }) => {
      if (ent.partKind !== 'structure' && ent.partKind !== 'prop' && ent.partKind !== 'rock') return;
      const mossAmt = Math.min(1, Math.max(0, (ent.colonization?.percent ?? 0) / 100));
      const wetAmt = Math.min(1, Math.max(0, ent.hydration ?? 0));
      const rustAmt = Math.min(1, Math.max(0, ent.rustFrac ?? 0));
      const decayAmt = Math.min(1, Math.max(0, (100 - (ent.condition ?? 100)) / 100));
      if (mossAmt < 0.02 && wetAmt < 0.05 && rustAmt < 0.03 && decayAmt < 0.05 && !grp.userData.weatherApplied) return;
      const prevSig = `${Math.round(mossAmt * 20)}:${Math.round(wetAmt * 10)}:${Math.round(rustAmt * 20)}:${Math.round(decayAmt * 20)}`;
      if (grp.userData.weatherSig === prevSig) return;
      grp.userData.weatherSig = prevSig;
      grp.userData.weatherApplied = true;
      let mats = grp.userData.weatheredMats as Array<{ mat: THREE.MeshStandardMaterial; baseColor: THREE.Color; baseRough: number }> | undefined;
      if (!mats) {
        mats = [];
        const seen = new Set<THREE.Material>();
        grp.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || !m.material) return;
          if (Array.isArray(m.material)) return;
          const orig = m.material as THREE.MeshStandardMaterial;
          if (!orig.isMeshStandardMaterial || seen.has(orig)) return;
          const cloned = orig.clone();
          cloned.userData = { ...orig.userData, sharedAsset: false };
          m.material = cloned;
          seen.add(cloned);
          mats!.push({ mat: cloned, baseColor: cloned.color.clone(), baseRough: cloned.roughness });
        });
        grp.userData.weatheredMats = mats;
      }
      const mossCol = new THREE.Color('#3B5E2E');
      const rustCol = new THREE.Color('#8A4224');
      const decayCol = new THREE.Color('#47423C');
      for (const entry of mats) {
        entry.mat.color.copy(entry.baseColor);
        if (mossAmt > 0.02) entry.mat.color.lerp(mossCol, mossAmt * 0.58);
        if (rustAmt > 0.03) entry.mat.color.lerp(rustCol, rustAmt * 0.62);
        if (decayAmt > 0.05) entry.mat.color.lerp(decayCol, decayAmt * 0.42);
        if (wetAmt > 0.05) entry.mat.color.multiplyScalar(1 - wetAmt * 0.24);
        entry.mat.roughness = Math.max(0.18, Math.min(1.0, entry.baseRough + mossAmt * 0.14 + rustAmt * 0.18 - wetAmt * 0.26));
      }
    };
    const syncHeldProp = (grp: THREE.Group, ent: { id: string; partKind?: string; heldItem?: string; activity?: string; job?: string }) => {
      if (ent.partKind !== 'agent') return;
      const key = (ent.heldItem || '').trim().toLowerCase();
      if (grp.userData.mountedPropKey === key) return;
      let handBone: THREE.Object3D | undefined = grp.userData.humanBones?.['Hand.R']?.bone;
      if (!handBone) {
        grp.traverse((o) => {
          if (!handBone && /hand[._]?r|righthand/i.test(o.name)) handBone = o;
        });
      }
      if (!handBone) return;
      const oldMount = grp.userData.heldPropMount as THREE.Group | undefined;
      if (oldMount && oldMount.parent) oldMount.parent.remove(oldMount);
      grp.userData.mountedPropKey = key;
      if (!key) {
        grp.userData.heldPropMount = undefined;
        return;
      }
      const mesh = buildHeldPropMesh(key);
      if (!mesh) {
        grp.userData.heldPropMount = undefined;
        return;
      }
      const mount = new THREE.Group();
      mount.name = 'heldPropMount';
      grp.updateMatrixWorld(true);
      const wScaleV = new THREE.Vector3();
      handBone.getWorldScale(wScaleV);
      const ws = Math.max(0.001, (wScaleV.x + wScaleV.y + wScaleV.z) / 3);
      const invS = 1.0 / ws;
      // Place at real palm center in meters (Quaternius rigs can have ws ~90 or ~0.01!)
      mount.position.set(0.02 * invS, 0.08 * invS, 0.04 * invS);
      mount.rotation.set(0.28, 0.0, -0.14);
      mount.scale.setScalar(invS * 1.15);
      mount.userData.calibratedWs = Boolean(grp.parent);
      mount.add(mesh);
      handBone.add(mount);
      grp.userData.heldPropMount = mount;
    };
    const onLive = (ev: Event) => {
      const ctx = threeRef.current;
      if (!ctx || !isActiveRef.current) return;
      const detail = (ev as CustomEvent<{ entities: Array<any>; tick: number }>).detail;
      if (!detail || !Array.isArray(detail.entities)) return;
      const nowSnap = performance.now();
      if (lastTickTimeRef.current > 0) {
        const dtSnap = nowSnap - lastTickTimeRef.current;
        if (dtSnap >= 60 && dtSnap <= 2000) {
          tickIntervalRef.current = tickIntervalRef.current * 0.65 + dtSnap * 0.35;
        }
      }
      lastTickTimeRef.current = nowSnap;
      const smokeSrc: Array<[number, number, number]> = [];
      for (const ent of detail.entities) {
        if ((ent.tempK ?? 298.15) > 380 && (ent.partKind === 'structure' || ent.partKind === 'prop')) {
          smokeSrc.push([ent.position[0], ent.position[1], ent.position[2]]);
        }
        const grp = ctx.entityMap.get(ent.id);
        if (!grp) continue;
        const curVis = grp.position;
        prevEntityStateRef.current.set(ent.id, {
          pos: [curVis.x, curVis.y, curVis.z],
          rot: [
            THREE.MathUtils.radToDeg(grp.rotation.x),
            THREE.MathUtils.radToDeg(grp.rotation.y),
            THREE.MathUtils.radToDeg(grp.rotation.z),
          ],
          scale: [grp.scale.x, grp.scale.y, grp.scale.z],
        });
        const scl: [number, number, number] = [ent.scale[0] || 1, ent.scale[1] || 1, ent.scale[2] || 1];
        currEntityStateRef.current.set(ent.id, {
          pos: [ent.position[0], ent.position[1], ent.position[2]],
          rot: ent.rotation,
          scale: scl,
        });
        grp.userData.entActivity = ent.activity ?? '';
        grp.userData.entHeldItem = ent.heldItem ?? '';
        grp.userData.entThought = ent.thought ?? '';
        const wSig = `${Math.round((ent.moss ?? 0) * 50)}|${Math.round((ent.rust ?? 0) * 50)}|${Math.round((ent.condition ?? 100) * 2)}|${Math.round((ent.wetness ?? 0) * 20)}`;
        if (grp.userData.lastWeatherSig !== wSig) {
          grp.userData.lastWeatherSig = wSig;
          applyWeatheringInPlace(grp, ent);
        }
        syncHeldProp(grp, ent);
      }
      liveSmokeSourcesRef.current = smokeSrc;
    };
    window.addEventListener('niu-live-entities', onLive);
    return () => window.removeEventListener('niu-live-entities', onLive);
  }, []);

  // Expose live debug/inspection helpers for smoke tests & cloth verification
  useEffect(() => {
    (window as unknown as { __niuClothSample?: () => unknown }).__niuClothSample = () => {
      return clothSimListRef.current.map((c, idx) => ({
        idx,
        pinMode: c.pinMode,
        tipX: Number(c.sim.pos[(c.sim.count - 1) * 3 + 0].toFixed(4)),
        tipY: Number(c.sim.pos[(c.sim.count - 1) * 3 + 1].toFixed(4)),
        tipZ: Number(c.sim.pos[(c.sim.count - 1) * 3 + 2].toFixed(4)),
      }));
    };
    (window as unknown as { __niuCameraState?: () => unknown }).__niuCameraState = () => {
      const ctx = threeRef.current;
      if (!ctx) return null;
      return {
        pos: [Number(ctx.activeCam.position.x.toFixed(4)), Number(ctx.activeCam.position.y.toFixed(4)), Number(ctx.activeCam.position.z.toFixed(4))],
        target: [Number(ctx.controls.target.x.toFixed(4)), Number(ctx.controls.target.y.toFixed(4)), Number(ctx.controls.target.z.toFixed(4))],
      };
    };
    (window as unknown as { __niuHeldPropStats?: () => unknown }).__niuHeldPropStats = () => {
      const ctx = threeRef.current;
      if (!ctx) return { mounted: 0, byItem: {} };
      const byItem: Record<string, number> = {};
      let mounted = 0;
      ctx.entityMap.forEach((grp) => {
        if (grp.userData.partKind !== 'agent') return;
        const k = grp.userData.mountedPropKey as string | undefined;
        if (k) {
          mounted++;
          byItem[k] = (byItem[k] ?? 0) + 1;
        }
      });
      return { mounted, byItem, smokeSources: liveSmokeSourcesRef.current.length };
    };
  }, []);

  // Re-attach sync helper on entity creation without rebuilding meshes on weathering changes
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;
    const smokeSrc: Array<[number, number, number]> = [];
    for (const ent of world.entities) {
      if ((ent.tempK ?? 298.15) > 380 && (ent.partKind === 'structure' || ent.partKind === 'prop')) {
        smokeSrc.push([ent.position[0], ent.position[1], ent.position[2]]);
      }
      const grp = ctx.entityMap.get(ent.id);
      if (!grp) continue;
      // Held prop attach on initial build / GLB reload
      if (ent.partKind === 'agent' && ent.heldItem && grp.userData.mountedPropKey !== ent.heldItem.toLowerCase()) {
        let handBone: THREE.Object3D | undefined = grp.userData.humanBones?.['Hand.R']?.bone;
        if (!handBone) {
          grp.traverse((o) => {
            if (!handBone && /hand[._]?r|righthand/i.test(o.name)) handBone = o;
          });
        }
        if (handBone) {
          const oldMount = grp.userData.heldPropMount as THREE.Group | undefined;
          if (oldMount && oldMount.parent) oldMount.parent.remove(oldMount);
          const mesh = buildHeldPropMesh(ent.heldItem);
          if (mesh) {
            const mount = new THREE.Group();
            mount.name = 'heldPropMount';
            mount.position.set(0.03, -0.05, 0.06);
            mount.add(mesh);
            const ws = handBone.getWorldScale(new THREE.Vector3()).x || 1;
            mount.scale.setScalar(1.18 / Math.max(0.01, ws));
            handBone.add(mount);
            grp.userData.heldPropMount = mount;
            grp.userData.mountedPropKey = ent.heldItem.toLowerCase();
          }
        }
      }
    }
    liveSmokeSourcesRef.current = smokeSrc;
  }, [world.entities, glbVersion]);

  // Sync Terrain Geometry & Shading Mode
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;
    const t = world.terrain;

    ctx.terrainMesh.visible = t.hasTerrain;
    ctx.waterMesh.visible = t.hasWater && displayFlags.water;
    // Scale terrain geometry and camera frustum by cellSizeM (supports 15,000 m × 15,000 m = 225 km² worlds)
    const csM = Math.max(1, t.cellSizeM || 1);
    const worldW = Math.max(1, t.width * csM);
    const worldD = Math.max(1, t.depth * csM);
    const centerX = t.originX * csM + worldW / 2;
    const centerZ = t.originZ * csM + worldD / 2;
    const camFar = Math.max(600, Math.max(worldW, worldD) * 3.0);
    const camNear = csM > 1 ? 2.0 : 0.1;
    if (ctx.perspCam.far < camFar || ctx.perspCam.near !== camNear) {
      ctx.perspCam.near = camNear;
      ctx.perspCam.far = camFar;
      ctx.perspCam.updateProjectionMatrix();
    }
    if (ctx.orthoCam.far < camFar) {
      ctx.orthoCam.far = camFar;
      ctx.orthoCam.updateProjectionMatrix();
    }

    // Keep the terrain in frame; on large multi-km worlds, frame Town Center instead of 17 km out!
    if (t.hasTerrain && t.heights.length > 0) {
      const avgH = t.heights.reduce((a, b) => a + b, 0) / t.heights.length;
      const sig = `${t.originX},${t.originZ},${t.width},${t.depth},${csM}`;
      if (framedTerrainSigRef.current !== sig) {
        framedTerrainSigRef.current = sig;
        framedTerrainYRef.current = avgH;
        if (csM > 1) {
          const tc = findTownCenter();
          const fx = tc.x;
          const fz = tc.z;
          const fy = sampleTerrainHeight(t, fx, fz);
          ctx.controls.target.set(fx, fy + 3.0, fz);
          ctx.activeCam.position.set(fx + 78, fy + 48, fz + 94);
          ctx.dirLight.position.set(fx + 140, fy + 220, fz + 110);
          ctx.dirLight.target.position.set(fx, fy, fz);
          ctx.scene.add(ctx.dirLight.target);
          ctx.dirLight.shadow.camera.near = 10;
          ctx.dirLight.shadow.camera.far = 700;
          const sd = 180;
          ctx.dirLight.shadow.camera.left = -sd;
          ctx.dirLight.shadow.camera.right = sd;
          ctx.dirLight.shadow.camera.top = sd;
          ctx.dirLight.shadow.camera.bottom = -sd;
          ctx.dirLight.shadow.camera.updateProjectionMatrix();
        } else {
          const dist = Math.max(12, Math.max(worldW, worldD) * 1.15);
          ctx.controls.target.set(centerX, avgH + 0.5, centerZ);
          ctx.activeCam.position.set(centerX + dist * 0.72, avgH + dist * 0.62, centerZ + dist * 0.78);
        }
        ctx.controls.update();
      } else {
        const framed = framedTerrainYRef.current;
        if (framed === null || Math.abs(avgH - framed) > 0.75) {
          framedTerrainYRef.current = avgH;
          if (csM <= 1) ctx.controls.target.y = avgH;
        }
      }
    }

    // Position & resize water plane to span full terrain + margin (only when dimensions changed)
    const wSpan = worldW + 24 * csM;
    const dSpan = worldD + 24 * csM;
    ctx.waterMesh.position.set(centerX, t.waterLevel, centerZ);

    // Fast deterministic fingerprint: skip rebuilding 40k terrain vertices + 5k scatter instances
    // when a simulation snapshot arrives with unchanged terrain geometry & materials!
    let tHash = 2166136261 >>> 0;
    const hLen = t.heights.length;
    const stride = hLen > 2500 ? Math.max(1, Math.floor(hLen / 900)) : 1;
    for (let i = 0; i < hLen; i += stride) {
      const hv = Math.round((t.heights[i] ?? 0) * 100);
      tHash = Math.imul(tHash ^ hv, 16777619) >>> 0;
      const ms = t.materials[i] || '';
      if (ms.length > 0) tHash = Math.imul(tHash ^ ms.charCodeAt(0) ^ (ms.length << 8), 16777619) >>> 0;
      if (viewMode === 'moisture') tHash = Math.imul(tHash ^ Math.round((t.moisture[i] ?? 0) * 100), 16777619) >>> 0;
      else if (viewMode === 'heat') tHash = Math.imul(tHash ^ Math.round((t.heat[i] ?? 0) * 100), 16777619) >>> 0;
      else if (viewMode === 'pollution') tHash = Math.imul(tHash ^ Math.round((t.pollution[i] ?? 0) * 100), 16777619) >>> 0;
    }
    const isWireMode = viewMode === 'wireframe';
    const nextTerrainSig = `${t.hasTerrain}|${t.width}|${t.depth}|${t.originX}|${t.originZ}|${csM}|${t.waterLevel.toFixed(2)}|${viewMode === 'moisture' || viewMode === 'heat' || viewMode === 'pollution' ? viewMode : 'base'}|${isWireMode ? 'w' : 's'}|${hLen}|${tHash}`;
    const shouldRebuildTerrain = terrainBuildSigRef.current !== nextTerrainSig;
    if (shouldRebuildTerrain) {
      terrainBuildSigRef.current = nextTerrainSig;
      ctx.waterMesh.geometry.dispose();
      ctx.waterMesh.geometry = new THREE.PlaneGeometry(wSpan, dSpan, 96, 96);
      ctx.vfxUniforms.uWorldOrigin.value.set(t.originX * csM, t.originZ * csM);
      ctx.vfxUniforms.uWorldSize.value.set(worldW, worldD);
      // Rebuild horizon clipmap skirt, baked light/AO map & interior-mapped windows
      if (ctx.horizonClipmap) {
        ctx.scene.remove(ctx.horizonClipmap);
        disposeObject3D(ctx.horizonClipmap);
      }
      ctx.horizonClipmap = buildHorizonClipmapSkirt(centerX, centerZ, t.waterLevel);
      ctx.scene.add(ctx.horizonClipmap);
      // Ground hero L-System trees, Marching-Cubes cave, PBD banner poles & market canopies onto exact terrain height
      if (t.hasTerrain) {
        ctx.extraProceduralGroup.children.forEach((child) => {
          const gY = sampleTerrainHeight(t, child.position.x, child.position.z);
          if (child.name === 'niu_mc_cave') {
            child.position.y = gY + 0.5;
          } else if (child.name.startsWith('niu_lsystem_tree_')) {
            child.position.y = gY - 0.15;
          }
        });
        ctx.clothGroup.children.forEach((child) => {
          const gY = sampleTerrainHeight(t, child.position.x, child.position.z);
          child.position.y = child.userData?.isCanopy ? gY + 3.05 : gY;
        });
      }
      if (world.entities.length > 0) {
        if (ctx.bakedLightTex) ctx.bakedLightTex.dispose();
        ctx.bakedLightTex = bakeVillageLightAndAoMap(t.originX * csM, t.originZ * csM, worldW, worldD, world.entities);
        ctx.vfxUniforms.uBakedLightMap.value = ctx.bakedLightTex;
        if (ctx.interiorWindows) {
          ctx.scene.remove(ctx.interiorWindows);
          ctx.interiorWindows.geometry.dispose();
          (ctx.interiorWindows.material as THREE.Material).dispose();
        }
        ctx.interiorWindows = buildInteriorMappedWindows(
          world.entities,
          t,
          sampleTerrainHeight,
          ctx.vfxUniforms.uNightFactor
        );
        ctx.interiorWindows.visible = displayFlags.interiorWindows !== false && viewMode !== 'wireframe';
        ctx.scene.add(ctx.interiorWindows);
      }
      ctx.renderer.shadowMap.needsUpdate = true;
    }

    if (shouldRebuildTerrain && t.hasTerrain && t.width > 1 && t.depth > 1) {
      // Subdivide up to 2x for smooth banks, micro-relief & crisp PBR material transitions
      const subMul = t.width <= 110 && t.depth <= 110 ? 2 : 1;
      const segW = (t.width - 1) * subMul;
      const segD = (t.depth - 1) * subMul;
      const geo = new THREE.PlaneGeometry(worldW, worldD, segW, segD);
      geo.rotateX(-Math.PI / 2);

      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(posAttr.count * 3);
      const splatA = new Float32Array(posAttr.count * 4); // grass, dirt, mud, rock
      const splatB = new Float32Array(posAttr.count * 2); // sand, cobble
      const tmpCol = new THREE.Color();

      const vertsX = segW + 1;
      const vertsZ = segD + 1;
      for (let vz = 0; vz < vertsZ; vz++) {
        const fgz = (vz / segD) * (t.depth - 1);
        const gz0 = Math.floor(fgz);
        const gz1 = Math.min(t.depth - 1, gz0 + 1);
        const tz = fgz - gz0;
        for (let vx = 0; vx < vertsX; vx++) {
          const fgx = (vx / segW) * (t.width - 1);
          const gx0 = Math.floor(fgx);
          const gx1 = Math.min(t.width - 1, gx0 + 1);
          const tx = fgx - gx0;
          const vIdx = vz * vertsX + vx;

          const h00 = t.heights[gz0 * t.width + gx0] ?? 0;
          const h10 = t.heights[gz0 * t.width + gx1] ?? 0;
          const h01 = t.heights[gz1 * t.width + gx0] ?? 0;
          const h11 = t.heights[gz1 * t.width + gx1] ?? 0;
          let h = (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;

          const gx = Math.round(fgx);
          const gz = Math.round(fgz);
          const idx = gz * t.width + gx;
          const matName = t.materials[idx] || 'Grass';
          const matLower = matName.toLowerCase();

          // Subtle physical micro-relief (craggy stone, plowed farm furrows, worn roads)
          if (h > t.waterLevel + 0.5) {
            if (matLower.includes('stone') || matLower.includes('rock')) {
              h += Math.sin(fgx * 1.9 + fgz * 1.3) * 0.28 + Math.cos(fgx * 3.1 - fgz * 2.4) * 0.14;
            } else if (matLower.includes('farmland')) {
              h += Math.sin(fgx * 6.2) * 0.08;
            } else if (matLower.includes('path') || matLower.includes('cobble')) {
              h -= 0.04;
            }
          }
          posAttr.setY(vIdx, h);

          // Per-vertex PBR splat weights (grass, dirt, mud, rock, sand, cobble)
          let wG = 0, wD = 0, wM = 0, wR = 0, wS = 0, wC = 0;
          if (h < t.waterLevel) {
            wM = 0.65; wS = 0.35;
          } else if (matLower.includes('mud')) {
            wM = 1.0;
          } else if (matLower.includes('path') || matLower.includes('cobble')) {
            wC = 1.0;
          } else if (matLower.includes('gravel')) {
            wR = 0.55; wS = 0.45;
          } else if (matLower.includes('stone') || matLower.includes('rock') || h > 16.0) {
            wR = 1.0;
          } else if (matLower.includes('sand')) {
            wS = 1.0;
          } else if (matLower.includes('clay')) {
            wM = 0.5; wD = 0.5;
          } else if (matLower.includes('farmland')) {
            wD = 0.72; wM = 0.28;
          } else if (matLower.includes('dirt')) {
            wD = 0.85; wG = 0.15;
          } else {
            wG = 1.0;
          }
          splatA[vIdx * 4] = wG;
          splatA[vIdx * 4 + 1] = wD;
          splatA[vIdx * 4 + 2] = wM;
          splatA[vIdx * 4 + 3] = wR;
          splatB[vIdx * 2] = wS;
          splatB[vIdx * 2 + 1] = wC;

          if (viewMode === 'moisture') {
            const m = t.moisture[idx] ?? 0;
            tmpCol.setRGB(0.18 * (1 - m) + 0.08, 0.35 + m * 0.45, 0.32 + m * 0.65);
          } else if (viewMode === 'heat') {
            const heat = t.heat[idx] ?? 0;
            tmpCol.setRGB(0.25 + heat * 0.72, 0.25 + (1 - Math.abs(heat - 0.5)) * 0.4, 0.22 * (1 - heat));
          } else if (viewMode === 'pollution') {
            const pol = t.pollution[idx] ?? 0;
            tmpCol.setRGB(0.22 + pol * 0.75, 0.42 * (1 - pol * 0.7), 0.26 + pol * 0.55);
          } else {
            if (h < t.waterLevel) {
              tmpCol.set('#143B57'); // deep riverbed / harbor bay
            } else if (matLower.includes('mud')) {
              tmpCol.set('#5A4838'); // dark rich wet mud
            } else if (matLower.includes('path') || matLower.includes('cobble')) {
              tmpCol.set('#9E968B'); // sunlit village cobblestone
            } else if (matLower.includes('gravel')) {
              tmpCol.set('#93928D'); // river shoal gravel
            } else if (matLower.includes('stone') || matLower.includes('rock') || h > 16.0) {
              tmpCol.set(h > 24 ? '#8A909A' : '#737982'); // slate hills / ridges
            } else if (matLower.includes('sand')) {
              tmpCol.set('#BFA97E'); // riverbank sand
            } else if (matLower.includes('clay')) {
              tmpCol.set('#9C694C'); // potter's clay
            } else if (matLower.includes('farmland')) {
              tmpCol.set('#7A5F42'); // tilled agricultural loam
            } else if (matLower.includes('dirt')) {
              tmpCol.set('#866E54'); // earthy dirt lane
            } else {
              // Lush meadow grass tinted over Poly Haven forest-ground texture
              const jitter = Math.sin(gx * 0.37 + gz * 0.23) * 0.04;
              tmpCol.set('#6E9B56');
              tmpCol.offsetHSL(0, 0.04, jitter);
            }
          }
          colors[vIdx * 3] = tmpCol.r;
          colors[vIdx * 3 + 1] = tmpCol.g;
          colors[vIdx * 3 + 2] = tmpCol.b;
        }
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aSplatA', new THREE.BufferAttribute(splatA, 4));
      geo.setAttribute('aSplatB', new THREE.BufferAttribute(splatB, 2));
      geo.computeVertexNormals();

      ctx.terrainMesh.geometry.dispose();
      ctx.terrainMesh.geometry = geo;
      ctx.terrainMesh.position.set(centerX, 0, centerZ);

      // Bake real terrain height DataTexture for water depth absorption, shore foam & caustics (zero extra pass!)
      {
        const hw = t.width;
        const hd = t.depth;
        let minH = Infinity;
        let maxH = -Infinity;
        for (let i = 0; i < hw * hd; i++) {
          const hv = t.heights[i] ?? 0;
          if (hv < minH) minH = hv;
          if (hv > maxH) maxH = hv;
        }
        const spanH = Math.max(0.1, maxH - minH);
        const hBytes = new Uint8Array(hw * hd * 4);
        for (let gz = 0; gz < hd; gz++) {
          for (let gx = 0; gx < hw; gx++) {
            const idx = gz * hw + gx;
            const norm = Math.max(0, Math.min(255, Math.round((((t.heights[idx] ?? 0) - minH) / spanH) * 255)));
            hBytes[idx * 4 + 0] = norm;
            hBytes[idx * 4 + 1] = norm;
            hBytes[idx * 4 + 2] = norm;
            hBytes[idx * 4 + 3] = 255;
          }
        }
        if (ctx.terrainHeightTex) ctx.terrainHeightTex.dispose();
        const hTex = new THREE.DataTexture(hBytes, hw, hd, THREE.RGBAFormat, THREE.UnsignedByteType);
        hTex.minFilter = THREE.LinearFilter;
        hTex.magFilter = THREE.LinearFilter;
        hTex.wrapS = THREE.ClampToEdgeWrapping;
        hTex.wrapT = THREE.ClampToEdgeWrapping;
        hTex.needsUpdate = true;
        ctx.terrainHeightTex = hTex;
        ctx.vfxUniforms.uTerrainHeightTex.value = hTex;
        ctx.vfxUniforms.uTerrainBounds.value.set(t.originX * csM, t.originZ * csM, worldW, worldD);
        ctx.vfxUniforms.uTerrainHRange.value.set(minH, maxH);
        ctx.vfxUniforms.uWaterLevel.value = t.waterLevel;
      }

      // Rebuild GPU-instanced grass tufts, wheat crop rows, rocks & mud reeds
      const scGrp = ctx.terrainScatterGroup;
      while (scGrp.children.length > 0) {
        const ch = scGrp.children[0] as THREE.InstancedMesh;
        ch.geometry?.dispose();
        if (Array.isArray(ch.material)) ch.material.forEach((m) => m.dispose());
        else ch.material?.dispose();
        scGrp.remove(ch);
      }
      if (csM >= 1 && t.width >= 12 && viewMode !== 'wireframe') {
        const dummy = new THREE.Object3D();
        const col = new THREE.Color();
        const grassPts: Array<[number, number, number, number]> = [];
        const flowerPts: Array<[number, number, number, number]> = [];
        const wheatPts: Array<[number, number, number, number]> = [];
        const rockPts: Array<[number, number, number, number]> = [];
        const reedPts: Array<[number, number, number, number]> = [];
        let seed = 918273;
        const rnd = () => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        // Precompute building centers so grass never clips through house/hall floors!
        const bCenters: Array<[number, number, number]> = [];
        for (const ent of world.entities) {
          if (ent.partKind !== 'structure') continue;
          const nm = ent.name.toLowerCase();
          if (/fence|lantern|bench|barrel|crate|pot|chair|table|bed|wardrobe|stove|bonfire|boat|barge/.test(nm)) continue;
          bCenters.push([ent.position[0], ent.position[2], /hall|inn|clinic|school|barn|market|courthouse|guild|treasury/.test(nm) ? 8.5 : 6.0]);
        }
        const nearBuilding = (px: number, pz: number) => {
          for (let i = 0; i < bCenters.length; i++) {
            const dx = px - bCenters[i][0], dz = pz - bCenters[i][1], r = bCenters[i][2];
            if (dx * dx + dz * dz < r * r) return true;
          }
          return false;
        };
        const tcX = (t.originX + t.width * 0.445) * csM;
        const tcZ = (t.originZ + t.depth * 0.505) * csM;
        // Sort grass cells by distance from Town Center so ALL 18,000 tufts concentrate lushly in & around the village!
        const grassCells: Array<{ bx: number; bz: number; d: number }> = [];
        for (let gz = 1; gz < t.depth - 1; gz++) {
          for (let gx = 1; gx < t.width - 1; gx++) {
            const idx = gz * t.width + gx;
            const h = t.heights[idx] ?? 0;
            if (h < t.waterLevel + 0.1) continue;
            const ml = (t.materials[idx] || 'Grass').toLowerCase();
            const bx = (t.originX + gx + 0.5) * csM;
            const bz = (t.originZ + gz + 0.5) * csM;
            if (ml.includes('grass')) {
              const d = Math.hypot(bx - tcX, bz - tcZ);
              if (d < 460) grassCells.push({ bx, bz, d });
            } else if (ml.includes('farmland') && wheatPts.length < 3200) {
              // Crisp parallel agricultural wheat rows
              for (let r = 0; r < 4; r++) {
                for (let c = 0; c < 3; c++) {
                  if (wheatPts.length >= 3200) break;
                  const px = bx + ((r / 3) - 0.5) * csM * 0.8 + (rnd() - 0.5) * 0.35;
                  const pz = bz + ((c / 2) - 0.5) * csM * 0.72 + (rnd() - 0.5) * 0.6;
                  wheatPts.push([px, sampleTerrainHeight(t, px, pz), pz, 0.82 + rnd() * 0.38]);
                }
              }
            } else if ((ml.includes('stone') || ml.includes('rock') || ml.includes('gravel')) && rockPts.length < 450 && rnd() < 0.24) {
              const px = bx + (rnd() - 0.5) * csM * 0.85;
              const pz = bz + (rnd() - 0.5) * csM * 0.85;
              rockPts.push([px, sampleTerrainHeight(t, px, pz), pz, 0.55 + rnd() * 1.4]);
            } else if ((ml.includes('mud') || ml.includes('sand')) && h < t.waterLevel + 3.4 && reedPts.length < 700) {
              for (let k = 0; k < 2; k++) {
                if (reedPts.length >= 700) break;
                const px = bx + (rnd() - 0.5) * csM * 0.85;
                const pz = bz + (rnd() - 0.5) * csM * 0.85;
                reedPts.push([px, sampleTerrainHeight(t, px, pz), pz, 0.78 + rnd() * 0.85]);
              }
            }
          }
        }
        grassCells.sort((a, b) => a.d - b.d);
        for (const gc of grassCells) {
          if (grassPts.length >= 9000) break;
          const nTufts = gc.d < 220 ? 10 : 2;
          for (let k = 0; k < nTufts && grassPts.length < 9000; k++) {
            const px = gc.bx + (rnd() - 0.5) * csM * 0.96;
            const pz = gc.bz + (rnd() - 0.5) * csM * 0.96;
            if (nearBuilding(px, pz)) continue;
            grassPts.push([px, sampleTerrainHeight(t, px, pz), pz, 0.72 + rnd() * 0.68]);
          }
          if (gc.d < 240 && flowerPts.length < 1800 && rnd() < 0.42) {
            const cx = gc.bx + (rnd() - 0.5) * csM * 0.7;
            const cz = gc.bz + (rnd() - 0.5) * csM * 0.7;
            for (let f = 0; f < 3 && flowerPts.length < 1800; f++) {
              const fx = cx + (rnd() - 0.5) * 3.2;
              const fz = cz + (rnd() - 0.5) * 3.2;
              if (nearBuilding(fx, fz)) continue;
              flowerPts.push([fx, sampleTerrainHeight(t, fx, fz), fz, 0.75 + rnd() * 0.5]);
            }
          }
        }
        const addLayer = (
          name: string,
          pts: Array<[number, number, number, number]>,
          geoL: THREE.BufferGeometry,
          matL: THREE.Material,
          palette: string[]
        ) => {
          if (pts.length === 0) { geoL.dispose(); matL.dispose(); return; }
          const im = new THREE.InstancedMesh(geoL, matL, pts.length);
          im.name = name;
          im.receiveShadow = true;
          im.castShadow = false;
          im.frustumCulled = false;
          pts.forEach(([x, y, z, s], i) => {
            dummy.position.set(x, y, z);
            dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
            dummy.scale.set(s, s, s);
            dummy.updateMatrix();
            im.setMatrixAt(i, dummy.matrix);
            col.set(palette[i % palette.length]);
            im.setColorAt(i, col);
          });
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          scGrp.add(im);
        };
        const makeWindMat = (key: string, rough: number, albionGrass = false) => {
          const m = new THREE.MeshStandardMaterial({ roughness: rough, metalness: 0, side: THREE.DoubleSide });
          m.onBeforeCompile = (shader) => {
            shader.uniforms.uWindTime = ctx.windUniforms.uWindTime;
            shader.uniforms.uWindStrength = ctx.windUniforms.uWindStrength;
            shader.vertexShader =
              'uniform float uWindTime;\nuniform float uWindStrength;\nvarying float vGrassH;\n' +
              shader.vertexShader.replace(
                '#include <begin_vertex>',
                [
                  '#include <begin_vertex>',
                  'vGrassH = clamp(transformed.y / 0.62, 0.0, 1.0);',
                  '#ifdef USE_INSTANCING',
                  '  vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);',
                  '  float swayAmt = vGrassH * vGrassH * 0.62 * uWindStrength;',
                  '  float gust = sin(uWindTime * 2.1 + instPos.x * 0.09 + instPos.z * 0.07) + 0.45 * cos(uWindTime * 3.7 + instPos.x * 0.19);',
                  '  transformed.x += gust * swayAmt * 0.48;',
                  '  transformed.z += gust * swayAmt * 0.26;',
                  '#endif',
                ].join('\n')
              );
            if (albionGrass) {
              shader.fragmentShader =
                'varying float vGrassH;\n' +
                shader.fragmentShader.replace(
                  '#include <color_fragment>',
                  [
                    '#include <color_fragment>',
                    'diffuseColor.rgb *= mix(vec3(0.46, 0.56, 0.38), vec3(1.14, 1.24, 0.92), smoothstep(0.0, 1.0, vGrassH));',
                  ].join('\n')
                );
            }
          };
          m.customProgramCacheKey = () => key;
          return m;
        };
        // Helper to build lightweight 3-blade crossed tapered tuft (6 tris per instance!)
        const makeCrossedTuftGeo = (w: number, h: number, tipScale: number) => {
          const b1 = new THREE.PlaneGeometry(w, h, 1, 1);
          b1.translate(0, h * 0.48, 0);
          const pos1 = b1.attributes.position as THREE.BufferAttribute;
          for (let k = 0; k < pos1.count; k++) {
            if (pos1.getY(k) > h * 0.6) pos1.setX(k, pos1.getX(k) * tipScale);
          }
          const b2 = b1.clone(); b2.rotateY(Math.PI / 3);
          const b3 = b1.clone(); b3.rotateY((Math.PI * 2) / 3);
          const parts = [b1, b2, b3];
          const totalV = parts.reduce((acc, g) => acc + g.attributes.position.count, 0);
          const posArr = new Float32Array(totalV * 3);
          const normArr = new Float32Array(totalV * 3);
          const idxArr: number[] = [];
          let vOff = 0;
          for (const g of parts) {
            g.computeVertexNormals();
            posArr.set(g.attributes.position.array as Float32Array, vOff * 3);
            normArr.set(g.attributes.normal.array as Float32Array, vOff * 3);
            const ix = g.index;
            if (ix) for (let k = 0; k < ix.count; k++) idxArr.push(ix.getX(k) + vOff);
            vOff += g.attributes.position.count;
            g.dispose();
          }
          const geoOut = new THREE.BufferGeometry();
          geoOut.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
          geoOut.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
          geoOut.setIndex(idxArr);
          return geoOut;
        };
        // Natural slender 5-blade grass / wheat / reed clump (pointed tips + slight outward curve, zero fat cones!)
        const makeNaturalGrassClumpGeo = (bladeW = 0.075, hScale = 1.0, spread = 1.0, leanScale = 1.0) => {
          const blades: THREE.BufferGeometry[] = [];
          const configs: Array<[number, number, number, number, number]> = [
            // [ox, oz, yaw, height, lean]
            [0.0, 0.0, 0.1, 0.40 * hScale, 0.06 * leanScale],
            [0.08 * spread, 0.04 * spread, 1.35, 0.34 * hScale, 0.10 * leanScale],
            [-0.07 * spread, 0.06 * spread, 2.55, 0.36 * hScale, 0.09 * leanScale],
            [-0.06 * spread, -0.07 * spread, 3.85, 0.31 * hScale, 0.11 * leanScale],
            [0.07 * spread, -0.06 * spread, 5.10, 0.38 * hScale, 0.08 * leanScale],
          ];
          for (const [ox, oz, yaw, h, lean] of configs) {
            const g = new THREE.PlaneGeometry(bladeW, h, 1, 2);
            g.translate(0, h * 0.5, 0);
            const pa = g.attributes.position as THREE.BufferAttribute;
            for (let k = 0; k < pa.count; k++) {
              const py = pa.getY(k);
              const tH = Math.max(0, Math.min(1, py / h));
              const widthMul = tH > 0.85 ? 0.12 : tH > 0.4 ? 0.62 : 1.0;
              pa.setX(k, pa.getX(k) * widthMul);
              pa.setZ(k, pa.getZ(k) + tH * tH * lean);
            }
            g.rotateY(yaw);
            g.translate(ox, 0, oz);
            g.computeVertexNormals();
            blades.push(g);
          }
          const totalV = blades.reduce((acc, g) => acc + g.attributes.position.count, 0);
          const posArr = new Float32Array(totalV * 3);
          const normArr = new Float32Array(totalV * 3);
          const idxArr: number[] = [];
          let vOff = 0;
          for (const g of blades) {
            posArr.set(g.attributes.position.array as Float32Array, vOff * 3);
            normArr.set(g.attributes.normal.array as Float32Array, vOff * 3);
            const ix = g.index;
            if (ix) for (let k = 0; k < ix.count; k++) idxArr.push(ix.getX(k) + vOff);
            vOff += g.attributes.position.count;
            g.dispose();
          }
          const geoOut = new THREE.BufferGeometry();
          geoOut.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
          geoOut.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
          geoOut.setIndex(idxArr);
          return geoOut;
        };
        const tuftGeo = makeNaturalGrassClumpGeo(0.075, 1.0, 1.0, 1.0);
        addLayer('grass', grassPts, tuftGeo, makeWindMat('niu-albion-grass-v32', 0.88, true), ['#3B7626', '#4B892F', '#2E621E', '#5D9B38']);

        const flowerGeo = new THREE.DodecahedronGeometry(0.14, 0);
        flowerGeo.scale(1.15, 0.55, 1.15);
        flowerGeo.translate(0, 0.42, 0);
        addLayer('wildflowers', flowerPts, flowerGeo, makeWindMat('niu-albion-flowers-v32', 0.72), ['#F2D24B', '#B48CE6', '#FFF6DC', '#E86852']);

        const wheatGeo = makeNaturalGrassClumpGeo(0.068, 2.35, 1.55, 1.45);
        addLayer('wheat', wheatPts, wheatGeo, makeWindMat('niu-wind-wheat-v32', 0.86, true), ['#C7942A', '#D6A636', '#B58420', '#E0B442']);

        const pebbleGeo = new THREE.DodecahedronGeometry(0.55, 0);
        pebbleGeo.scale(1.2, 0.72, 1.0);
        pebbleGeo.translate(0, 0.24, 0);
        addLayer('rocks', rockPts, pebbleGeo, new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.04 }), ['#767C85', '#646A73', '#878B93']);

        const reedGeo = makeNaturalGrassClumpGeo(0.062, 3.6, 1.3, 1.8);
        addLayer('reeds', reedPts, reedGeo, makeWindMat('niu-wind-reed-v32', 0.86, true), ['#587C3B', '#6E9144', '#4F7138']);
      }
    }

    // Lightweight material-only sync (runs fast even when terrain geometry is unchanged)
    {
      const tMat = ctx.terrainMesh.material as THREE.MeshStandardMaterial;
      tMat.wireframe = viewMode === 'wireframe';
      tMat.roughness = shaderGraph.liveSyncToScene
        ? shaderGraph.roughness
        : viewMode === 'realistic' || displayFlags.realisticPbr
          ? 0.85
          : 0.92;
      tMat.metalness = shaderGraph.liveSyncToScene ? shaderGraph.metallic * 0.6 : 0.0;
      const tg = graphUniformsOf(tMat);
      if (tg) {
        const ids = shaderGraph.graphNodes ?? [];
        tg.uMossOn.value = shaderGraph.liveSyncToScene && ids.includes('moss') ? 1 : 0;
        tg.uMossBlend.value = shaderGraph.mossBlend;
        tg.uFresnelOn.value = 0;
        tg.uFresnel.value = shaderGraph.fresnel;
        tg.uMicroDetail.value = 1;
      }
      if (shaderGraph.liveSyncToScene) {
        const mb = Math.min(1, Math.max(0, shaderGraph.mossBlend));
        tMat.color.setRGB(1 - mb * 0.3, 1 - mb * 0.08, 1 - mb * 0.38);
      } else {
        tMat.color.setRGB(1, 1, 1);
      }
      tMat.needsUpdate = true;
    }

    // Apply live Shader Graph sync & wireframe state to water surface
    const wMat = ctx.waterMesh.material as THREE.MeshStandardMaterial;
    wMat.wireframe = viewMode === 'wireframe';
    if (shaderGraph.liveSyncToScene) {
      wMat.roughness = Math.max(0.05, shaderGraph.roughness * 0.45);
      wMat.metalness = Math.min(0.92, 0.22 + shaderGraph.fresnel * 0.55);
      wMat.opacity = Math.max(0.45, Math.min(0.95, 0.65 + shaderGraph.fresnel * 0.25));
      wMat.color.set(shaderGraph.activePreset === 'copper' ? '#2c6e73' : '#205579');
    } else {
      wMat.roughness = 0.14;
      wMat.metalness = 0.22;
      wMat.opacity = 0.86;
      wMat.color.set('#1B6291');
    }
    const wg = graphUniformsOf(wMat);
    if (wg) {
      const ids = shaderGraph.graphNodes ?? [];
      wg.uFresnelOn.value = shaderGraph.liveSyncToScene && ids.includes('fresnel') ? 1 : 0;
      wg.uFresnel.value = shaderGraph.fresnel;
      wg.uMossOn.value = 0;
    }
    wMat.needsUpdate = true;

    // Rebuild fixed 10m chunk grid overlay only when bounds change
    ctx.chunkGridGroup.visible = displayFlags.chunkGrid;
    ctx.activeChunkBox.visible = displayFlags.chunkGrid;
    const gridSig = `${t.originX},${t.originZ},${t.width},${t.depth},${displayFlags.chunkGrid}`;
    if (displayFlags.chunkGrid && chunkGridSigRef.current !== gridSig) {
      chunkGridSigRef.current = gridSig;
      while (ctx.chunkGridGroup.children.length > 0) {
        const c = ctx.chunkGridGroup.children[0] as THREE.Line;
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
        ctx.chunkGridGroup.remove(c);
      }
      const minCx = Math.floor(t.originX / CHUNK_SIZE_M);
      const maxCx = Math.ceil((t.originX + t.width) / CHUNK_SIZE_M);
      const minCz = Math.floor(t.originZ / CHUNK_SIZE_M);
      const maxCz = Math.ceil((t.originZ + t.depth) / CHUNK_SIZE_M);

      const gridPts: number[] = [];
      for (let cx = minCx; cx <= maxCx; cx++) {
        const x = cx * CHUNK_SIZE_M;
        gridPts.push(x, 0.08, minCz * CHUNK_SIZE_M, x, 0.08, maxCz * CHUNK_SIZE_M);
      }
      for (let cz = minCz; cz <= maxCz; cz++) {
        const z = cz * CHUNK_SIZE_M;
        gridPts.push(minCx * CHUNK_SIZE_M, 0.08, z, maxCx * CHUNK_SIZE_M, 0.08, z);
      }
      const gridGeo = new THREE.BufferGeometry();
      gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
      const gridLines = new THREE.LineSegments(
        gridGeo,
        new THREE.LineBasicMaterial({ color: '#4B5563', transparent: true, opacity: 0.42 })
      );
      ctx.chunkGridGroup.add(gridLines);
    }

    const [acx, acz] = world.activeChunk;
    ctx.activeChunkBox.position.set(
      acx * CHUNK_SIZE_M + CHUNK_SIZE_M / 2,
      0.25,
      acz * CHUNK_SIZE_M + CHUNK_SIZE_M / 2
    );

    // Update Granular / Grains view mode
    ctx.grainsInstanced.visible = viewMode === 'grains';
    if (viewMode === 'grains' && t.hasTerrain) {
      const dummy = new THREE.Object3D();
      let count = 0;
      for (let i = 0; i < t.heights.length && count < 450; i += 2) {
        const h = t.heights[i];
        if (h > -0.2 && h < 1.1) {
          const gx = i % t.width;
          const gz = Math.floor(i / t.width);
          const wx = t.originX + gx + 0.5 + ((i % 5) - 2) * 0.12;
          const wz = t.originZ + gz + 0.5 + ((i % 3) - 1) * 0.14;
          dummy.position.set(wx, h + 0.08, wz);
          dummy.scale.setScalar(0.85 + (i % 4) * 0.18);
          dummy.updateMatrix();
          ctx.grainsInstanced.setMatrixAt(count++, dummy.matrix);
        }
      }
      ctx.grainsInstanced.count = count;
      ctx.grainsInstanced.instanceMatrix.needsUpdate = true;
    }
  }, [world.terrain, world.activeChunk, viewMode, displayFlags.water, displayFlags.chunkGrid, displayFlags.realisticPbr, materialSpecs, shaderGraph]);

  // Sync Entities & Selection + TransformControls + Proxy LODs
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;

    const activeIds = new Set<string>();
    const isWire = viewMode === 'wireframe';
    const [acx, acz] = world.activeChunk;
    // Stamp snapshot arrival time for smooth monotonic 60 Hz interpolation
    const nowSnap = performance.now();
    if (lastTickTimeRef.current > 0) {
      const dtSnap = nowSnap - lastTickTimeRef.current;
      if (dtSnap >= 80 && dtSnap <= 2000) {
        tickIntervalRef.current = tickIntervalRef.current * 0.7 + dtSnap * 0.3;
      }
    }
    lastTickTimeRef.current = nowSnap;

    for (const ent of world.entities) {
      if (
        ent.partKind === 'root' ||
        ent.partKind === 'env' ||
        ent.partKind === 'terrain' ||
        ent.partKind === 'water'
      ) {
        continue;
      }
      activeIds.add(ent.id);

      const ecx = Math.floor(ent.position[0] / CHUNK_SIZE_M);
      const ecz = Math.floor(ent.position[2] / CHUNK_SIZE_M);
      const isOutOfActiveChunk = ecx !== acx || ecz !== acz;
      const isSelectedNode = selectedIds.includes(ent.id) || ent.id === world.selectedId;
      const isLargeWorld = (world.terrain.cellSizeM || 1) > 1;
      const useProxy = !isLargeWorld && displayFlags.proxies && isOutOfActiveChunk && !isSelectedNode;
      const txPbr = shaderGraph.entityTexturesPbr?.[ent.id];
      const pbOvr = shaderGraph.entityPhysicalOverrides?.[ent.id];
      const txSig = txPbr ? `${txPbr.map?.length ?? 0}:${txPbr.normal?.length ?? 0}` : '';
      const pbSig = pbOvr ? `${pbOvr.name}:${pbOvr.color}:${pbOvr.roughness}:${pbOvr.metalness}` : '';
      // Continuous weathering floats (condition/moss/wetness/rust) are mutated in-place, NEVER in visualKey (prevents GLB rebuild lag!)
      const visualKey = `${ent.partKind}|${ent.sourcePath}|${ent.material}|${isWire}|${useProxy}|${glbVersion}|${txSig}|${pbSig}`;
      const existing = ctx.entityMap.get(ent.id);

      // Compute grounded Y without overriding manual Y-axis elevation!
      let posY = ent.position[1];
      const existingIsGlb = Boolean(existing?.userData?.isGlb);
      if (world.terrain.hasTerrain && ent.placement !== 'Free' && !userElevatedIdsRef.current.has(ent.id)) {
        const gY = sampleTerrainHeight(world.terrain, ent.position[0], ent.position[2]);
        if ((existingIsGlb || ent.sourcePath?.endsWith('.glb')) && (ent.partKind === 'structure' || ent.partKind === 'prop' || ent.partKind === 'rock' || ent.partKind === 'plant' || ent.partKind === 'agent')) {
          posY = gY;
        } else if ((ent.partKind === 'plant' || ent.partKind === 'agent') && Math.abs(posY - gY) <= 1.5) {
          posY = gY;
        }
      }

      // Fast incremental path: NEVER destroy/rebuild unchanged meshes on every sim tick!
      if (existing && existing.userData?.visualKey === visualKey) {
        // Start next constant-velocity segment from CURRENT visual position (zero leap/brake seam!)
        const curVis = existing.position;
        prevEntityStateRef.current.set(ent.id, {
          pos: [curVis.x, curVis.y, curVis.z],
          rot: [
            THREE.MathUtils.radToDeg(existing.rotation.x),
            THREE.MathUtils.radToDeg(existing.rotation.y),
            THREE.MathUtils.radToDeg(existing.rotation.z),
          ],
          scale: [existing.scale.x, existing.scale.y, existing.scale.z],
        });
        const scl: [number, number, number] = [ent.scale[0] || 1, ent.scale[1] || 1, ent.scale[2] || 1];
        currEntityStateRef.current.set(ent.id, {
          pos: [ent.position[0], posY, ent.position[2]],
          rot: ent.rotation,
          scale: scl,
        });
        existing.userData.entVisible = ent.visible;
        existing.userData.partKind = ent.partKind;
        existing.userData.entActivity = ent.activity ?? '';
        existing.userData.orgHeightM = ent.orgHeightM ?? 0;
        existing.userData.skelCategory = classifySkelCategory(ent.partKind, `${ent.name} ${ent.sourcePath ?? ''}`.toLowerCase());
        if (!ent.visible) existing.visible = false;
        continue;
      }

      if (existing) {
        ctx.scene.remove(existing);
        disposeObject3D(existing);
        mixersRef.current.delete(ent.id);
        humanMixersRef.current.delete(ent.id);
      }

      const group = useProxy
        ? buildProxyMeshGroup(ent, materialSpecs, isWire)
        : buildEntityMeshGroup(ent, materialSpecs, isWire, rigState.bones);
      const entKeyLow = `${ent.name} ${ent.sourcePath ?? ''}`.toLowerCase();
      const isBridgeOrDock = /(bridge|dock|pier)/i.test(entKeyLow);
      const isBoatEnt = /(boat|barge|sailboat|vessel)/i.test(entKeyLow);
      if (world.terrain.hasTerrain && ent.placement !== 'Free' && !userElevatedIdsRef.current.has(ent.id)) {
        const gY = sampleTerrainHeight(world.terrain, ent.position[0], ent.position[2]);
        if (isBridgeOrDock) {
          posY = Math.max(gY - 0.06, world.terrain.waterLevel - 0.15);
        } else if (ent.partKind === 'structure' && !isBoatEnt) {
          posY = gY - 0.06;
        } else if (group.userData?.isGlb && (ent.partKind === 'prop' || ent.partKind === 'rock' || ent.partKind === 'plant' || ent.partKind === 'agent')) {
          posY = gY;
        } else if ((ent.partKind === 'plant' || ent.partKind === 'agent') && Math.abs(posY - gY) <= 1.5) {
          posY = gY;
        }
      }
      // Deterministic animation phase per entity so creatures/villagers move naturally
      let phHash = 0;
      for (let i = 0; i < ent.id.length; i++) phHash = (phHash * 31 + ent.id.charCodeAt(i)) | 0;
      const animPhase = (Math.abs(phHash) % 628) / 100;
      const isSmallProp = /(lantern|chair|bed|wardrobe|stove|pot|table|barrel|crate|bench|hay|fence|cart|bonfire|wood_log|rock|anvil|loom|waste_dump|compost_pit)/i.test(entKeyLow);
      const skipBuildingLod = /(farm_plot|farmland|dock|bridge|boat|barge|pier|field|kiln|trash)/i.test(entKeyLow);
      const isMarketStall = ent.partKind === 'structure' && /stall|market_stall/i.test(entKeyLow);
      const isLandmark = ent.partKind === 'structure' && !isMarketStall && /(market|town hall|townhall|courthouse|treasury|guild|mill|watchhouse|watchtower)/i.test(entKeyLow);
      const isMicroOrg = ent.partKind === 'plant' && /(bacteria|virus|plankton)/i.test(entKeyLow);
      const isTreeOrg = ent.partKind === 'plant' && /(tree|oak|pine|palm|birch|willow)/i.test(entKeyLow);
      const isTinyOrg = ent.partKind === 'plant' && !isTreeOrg && !isMicroOrg && /(grass|plant|shrub|fungi|mushroom|fern|insect|ant|beetle|butterfly|frog|rat|bird|chicken)/i.test(entKeyLow);
      const isAnimal = ent.partKind === 'plant' && !isTreeOrg && !isMicroOrg && !isTinyOrg;
      const skelCategory = classifySkelCategory(ent.partKind, entKeyLow);
      const isLantern = /lantern/i.test(entKeyLow);
      let lodDims: [number, number, number] | undefined;
      if (ent.partKind === 'structure' && !isSmallProp && !skipBuildingLod) {
        const b = new THREE.Box3().setFromObject(group);
        const s = new THREE.Vector3();
        b.getSize(s);
        if (s.x > 0.5 && s.y > 0.5 && s.z > 0.5) lodDims = [s.x, s.y, s.z];
      }
      group.userData = {
        ...group.userData,
        visualKey,
        animPhase,
        entVisible: ent.visible,
        partKind: ent.partKind,
        isSmallProp,
        skipBuildingLod,
        isLandmark,
        isMarketStall,
        isMicroOrg,
        isTinyOrg,
        isAnimal,
        skelCategory,
        isLantern,
        lodDims,
        lastYaw: THREE.MathUtils.degToRad(ent.rotation[1]),
        entJob: ent.job ?? '',
        entActivity: ent.activity ?? '',
        orgHeightM: ent.orgHeightM ?? 0,
      };
      // Disable shadow-casting on plants, tiny organisms & ALL small/high-poly micro-props
      if (ent.partKind === 'plant' || isSmallProp || isTinyOrg) {
        group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = false; });
      }

      // Attach AnimationMixer for rigged animals with embedded glTF clips (Walk/Idle/Eating/Gallop/Swim)
      const clonedChild = group.children[0] as THREE.Object3D | undefined;
      const anims = (clonedChild?.userData?.animations ?? []) as THREE.AnimationClip[];
      if (clonedChild?.userData?.humanBones) {
        group.userData.humanBones = clonedChild.userData.humanBones;
      }
      if (clonedChild?.userData?.hasSkin) {
        group.userData.hasSkin = true;
      }
      if (anims.length > 0) {
        const mixer = new THREE.AnimationMixer(clonedChild!);
        const pickClip = (re: RegExp) => anims.find((c) => re.test(c.name)) ?? null;
        const walkClip = pickClip(/walk|run|gallop|swim|move|slither/i);
        // Never pick Death / Fall / Hit / Attack clips as the idle pose (fixes animals "falling" when paused!)
        const idleClip =
          pickClip(/idle|eat|stand/i) ??
          anims.find((c) => !/death|die|fall|hit|attack/i.test(c.name)) ??
          anims[0];
        const walkAction = walkClip ? mixer.clipAction(walkClip) : null;
        const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
        if (idleAction) {
          idleAction.time = animPhase % Math.max(0.1, idleClip.duration);
          idleAction.play();
          mixer.update(0);
        }
        mixersRef.current.set(ent.id, { mixer, walkAction, idleAction, mode: 'idle' });
      }

      group.position.set(ent.position[0], posY, ent.position[2]);
      group.rotation.set(
        THREE.MathUtils.degToRad(ent.rotation[0]),
        THREE.MathUtils.degToRad(ent.rotation[1]),
        THREE.MathUtils.degToRad(ent.rotation[2])
      );
      const effectiveScale: [number, number, number] = [ent.scale[0] || 1, ent.scale[1] || 1, ent.scale[2] || 1];
      group.scale.set(effectiveScale[0], effectiveScale[1], effectiveScale[2]);
      prevEntityStateRef.current.set(ent.id, {
        pos: [ent.position[0], posY, ent.position[2]],
        rot: ent.rotation,
        scale: effectiveScale,
      });
      currEntityStateRef.current.set(ent.id, {
        pos: [ent.position[0], posY, ent.position[2]],
        rot: ent.rotation,
        scale: effectiveScale,
      });
      group.visible = ent.visible;
      // Compiled per-entity shader-graph material (real ShaderMaterial).
      const shaderAssign = shaderGraph.entityMaterials?.[ent.id];
      if (shaderAssign) {
        const overrideMat = materialForAssignment(shaderAssign);
        group.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = overrideMat;
        });
      } else {
        const texMat = materialForEntityTextures(ent.id);
        if (texMat) {
          group.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh) {
              ensureUv1ForAo(m.geometry);
              m.material = texMat;
            }
          });
        }
      }
      ctx.scene.add(group);
      ctx.entityMap.set(ent.id, group);
      ctx.renderer.shadowMap.needsUpdate = true;
    }

    // Remove deleted entities
    for (const [id, grp] of ctx.entityMap.entries()) {
      if (!activeIds.has(id)) {
        if (ctx.transform.object === grp) {
          ctx.transform.detach();
        }
        ctx.scene.remove(grp);
        disposeObject3D(grp);
        ctx.entityMap.delete(id);
        mixersRef.current.delete(id);
        humanMixersRef.current.delete(id);
        prevEntityStateRef.current.delete(id);
        currEntityStateRef.current.delete(id);
        ctx.renderer.shadowMap.needsUpdate = true;
      }
    }

    // Attach TransformControls & Selection BoxHelper
    const selGroup = ctx.entityMap.get(world.selectedId);
    if (selGroup && selGroup.visible) {
      ctx.selectionHelper.setFromObject(selGroup);
      ctx.selectionHelper.visible = true;
      if (
        toolMode === 'objects' &&
        (activeTool === 'Move' || activeTool === 'Rotate' || activeTool === 'Scale')
      ) {
        ctx.transform.attach(selGroup);
        ctx.transform.setMode(
          activeTool === 'Move' ? 'translate' : activeTool === 'Rotate' ? 'rotate' : 'scale'
        );
      } else {
        ctx.transform.detach();
      }
    } else {
      ctx.transform.detach();
      ctx.selectionHelper.visible = false;
    }
  }, [
    world.entities,
    world.selectedId,
    world.activeChunk,
    selectedIds,
    displayFlags.proxies,
    toolMode,
    activeTool,
    viewMode,
    materialSpecs,
    assets,
    shaderGraph.entityMaterials,
    shaderGraph.entityTexturesPbr,
    shaderGraph.entityPhysicalOverrides,
    assetVersion,
    glbVersion,
  ]);

  // Bundled Quaternius CC0 GLBs load lazily via getBundledGlbClone() in meshFactory.ts
  // (shared geometries/materials, relative ./assets/3d/ URLs, zero loop).

  // Instant wireframe toggle across EVERY scene & cached material (never gets stuck)
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;
    const isWire = viewMode === 'wireframe';
    const setWireOnMat = (mat: THREE.Material) => {
      if ('wireframe' in mat) {
        const m = mat as THREE.MeshStandardMaterial;
        if (m.wireframe !== isWire) {
          m.wireframe = isWire;
          m.needsUpdate = true;
        }
      }
    };
    const setWireOnObj = (root: THREE.Object3D) => {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material) return;
        if (Array.isArray(mesh.material)) mesh.material.forEach(setWireOnMat);
        else setWireOnMat(mesh.material);
      });
    };
    setWireOnObj(ctx.terrainMesh);
    setWireOnObj(ctx.waterMesh);
    setWireOnObj(ctx.terrainScatterGroup);
    setWireOnObj(ctx.lodBuildingsIM);
    setWireOnObj(ctx.lodBuildingRoofsIM);
    setWireOnObj(ctx.lodTreesIM);
    setWireOnObj(ctx.lodTreeTrunksIM);
    setWireOnObj(ctx.lodAgentsIM);
    ctx.entityMap.forEach((grp) => setWireOnObj(grp));
  }, [viewMode, world.entities.length]);

  // Sync Sun, Shadows, Fog, Realistic Sky, Snap, Mouse/Camera Sensitivity
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;

    ctx.controls.rotateSpeed = settings.mouseSensitivity ?? 0.45;
    ctx.controls.zoomSpeed = settings.zoomSensitivity ?? 0.65;
    ctx.controls.panSpeed = settings.panSensitivity ?? 0.65;

    const wantShadowSize = Math.max(256, Math.min(4096, settings.shadowMapSize || 1024));
    if (ctx.dirLight.shadow.mapSize.x !== wantShadowSize) {
      ctx.dirLight.shadow.mapSize.set(wantShadowSize, wantShadowSize);
      if (ctx.dirLight.shadow.map) {
        ctx.dirLight.shadow.map.dispose();
        ctx.dirLight.shadow.map = null;
      }
    }

    // Realistic 30-min IRL day/night solar cycle driven by core worldTime when autoSun is enabled
    const hod = worldTime.hourOfDay;
    const isDay = hod >= 6 && hod <= 18;
    const dayFrac = (hod - 6) / 12; // 0 = sunrise, 0.5 = noon, 1 = sunset
    const sunElDeg = autoSun
      ? (isDay ? Math.max(8, Math.sin(dayFrac * Math.PI) * 65) : 14)
      : settings.sunElevationDeg;
    const sunAzDeg = autoSun
      ? (isDay ? 90 + dayFrac * 180 : 270 + ((hod < 6 ? hod + 6 : hod - 18) / 12) * 180)
      : settings.sunAzimuthDeg;
    const az = THREE.MathUtils.degToRad(sunAzDeg);
    const el = THREE.MathUtils.degToRad(sunElDeg);
    const isLargeWorld = (world.terrain.cellSizeM || 1) > 1;
    const dist = isLargeWorld ? 280 : 34;
    const tgt = ctx.controls.target;
    ctx.dirLight.position.set(
      tgt.x + Math.cos(el) * Math.cos(az) * dist,
      tgt.y + Math.max(isLargeWorld ? 90 : 4, Math.sin(el) * dist),
      tgt.z + Math.cos(el) * Math.sin(az) * dist
    );
    ctx.dirLight.target.position.copy(tgt);
    ctx.dirLight.visible = displayFlags.sun;
    ctx.dirLight.castShadow = displayFlags.shadows && displayFlags.sun;
    ctx.renderer.shadowMap.enabled = displayFlags.shadows;

    // Position visible sun/moon disc along the real solar arc
    const skyDist = isLargeWorld ? 720 : 140;
    ctx.sunDiscMesh.position.set(
      tgt.x + Math.cos(el) * Math.cos(az) * skyDist,
      tgt.y + Math.max(20, Math.sin(el) * skyDist),
      tgt.z + Math.cos(el) * Math.sin(az) * skyDist
    );
    ctx.sunDiscMesh.visible = displayFlags.sun;
    (ctx.sunDiscMesh.material as THREE.MeshBasicMaterial).color.set(
      hod < 5.5 || hod > 18.8 ? '#CBD8F0' : hod < 7.2 || hod > 16.8 ? '#FFD3A1' : '#FFF2C6'
    );

    const realistic = viewMode === 'realistic' || displayFlags.realisticPbr;
    const isTwilight = autoSun && ((hod >= 5.2 && hod < 7.2) || (hod > 16.8 && hod <= 18.8));
    const isNight = autoSun && (hod < 5.2 || hod > 18.8);
    const skyColor = !realistic
      ? '#131922'
      : isNight
        ? '#142033'
        : isTwilight
          ? '#6E7A96'
          : '#6E9AC0';
    const fogColor = !realistic
      ? '#131922'
      : isNight
        ? '#142033'
        : isTwilight
          ? '#C8A57E'
          : '#C2D9EB';
    ctx.scene.background = new THREE.Color(skyColor);
    ctx.scene.fog = displayFlags.fog && viewMode !== 'wireframe' && viewMode !== 'moisture' && viewMode !== 'heat' && viewMode !== 'pollution'
      ? new THREE.FogExp2(fogColor, isLargeWorld ? (realistic ? 0.00076 : 0.00060) : (realistic ? 0.007 : 0.011))
      : null;
    ctx.dirLight.color.set(isNight ? '#8EAEDB' : isTwilight ? '#F0A868' : '#FFF2D6');
    ctx.hemiLight.color.set(isNight ? '#3B567D' : isTwilight ? '#7B728E' : '#AED8FF');
    ctx.hemiLight.groundColor.set(isNight ? '#191D24' : '#5C7C46');
    ctx.hemiLight.intensity = isNight ? 0.40 : realistic ? 1.15 : 0.85;
    ctx.dirLight.intensity = isNight ? 0.55 : isTwilight ? 1.95 : realistic ? 2.55 : 2.15;
    ctx.vfxUniforms.uNightFactor.value = isNight ? 1.0 : isTwilight ? 0.58 : 0.0;

    ctx.transform.setTranslationSnap(settings.snapEnabled ? settings.snapStepM : null);
    ctx.transform.setRotationSnap(
      settings.snapEnabled ? THREE.MathUtils.degToRad(settings.angleSnapDeg) : null
    );
    ctx.renderer.shadowMap.needsUpdate = true;
  }, [settings, displayFlags, viewMode, world.terrain.cellSizeM, worldTime.hourOfDay, autoSun]);

  // Camera Preset Switching (Perspective vs Real Orthographic Top / Front)
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;

    if (effectivePreset === 'Perspective') {
      ctx.activeCam = ctx.perspCam;
    } else if (effectivePreset === 'Top') {
      ctx.orthoCam.position.set(ctx.controls.target.x, 30, ctx.controls.target.z + 0.01);
      ctx.orthoCam.lookAt(ctx.controls.target);
      ctx.activeCam = ctx.orthoCam;
    } else if (effectivePreset === 'Front') {
      ctx.orthoCam.position.set(ctx.controls.target.x, ctx.controls.target.y + 3, ctx.controls.target.z + 24);
      ctx.orthoCam.lookAt(ctx.controls.target);
      ctx.activeCam = ctx.orthoCam;
    } else if (effectivePreset === 'Side') {
      ctx.orthoCam.position.set(ctx.controls.target.x + 24, ctx.controls.target.y + 3, ctx.controls.target.z);
      ctx.orthoCam.lookAt(ctx.controls.target);
      ctx.activeCam = ctx.orthoCam;
    }
    ctx.controls.object = ctx.activeCam;
    ctx.transform.camera = ctx.activeCam;
    ctx.controls.update();
  }, [effectivePreset]);

  // Smooth eased focus selected entity (F key)
  useEffect(() => {
    if (cameraFocusSeq === 0) return;
    const ctx = threeRef.current;
    if (!ctx || !selectedEntity) return;
    const [x, y, z] = selectedEntity.position;
    camAnimRef.current = {
      startPos: ctx.activeCam.position.clone(),
      endPos: new THREE.Vector3(x + 6.5, y + 5.2, z + 7.2),
      startTgt: ctx.controls.target.clone(),
      endTgt: new THREE.Vector3(x, y + 0.8, z),
      startMs: performance.now(),
      durMs: 320,
    };
  }, [cameraFocusSeq, selectedEntity]);

  const handleCompassSnap = (axis: 'x' | '-x' | 'y' | '-y' | 'z' | '-z') => {
    const ctx = threeRef.current;
    if (!ctx) return;
    const tgt = ctx.controls.target.clone();
    const curOff = ctx.activeCam.position.clone().sub(tgt);
    const d = Math.max(4, curOff.length());
    const dirMap: Record<'x' | '-x' | 'y' | '-y' | 'z' | '-z', THREE.Vector3> = {
      x: new THREE.Vector3(1, 0, 0),
      '-x': new THREE.Vector3(-1, 0, 0),
      y: new THREE.Vector3(0, 1, 0.002).normalize(),
      '-y': new THREE.Vector3(0, -1, 0.002).normalize(),
      z: new THREE.Vector3(0, 0, 1),
      '-z': new THREE.Vector3(0, 0, -1),
    };
    const flipMap: Record<'x' | '-x' | 'y' | '-y' | 'z' | '-z', 'x' | '-x' | 'y' | '-y' | 'z' | '-z'> = {
      x: '-x', '-x': 'x', y: '-y', '-y': 'y', z: '-z', '-z': 'z',
    };
    let targetDir = dirMap[axis];
    // Blender/Godot behavior: clicking an already-aligned axis flips to opposite side
    if (curOff.clone().normalize().dot(targetDir) > 0.992) {
      targetDir = dirMap[flipMap[axis]];
    }
    const endPos = tgt.clone().addScaledVector(targetDir, d);
    camAnimRef.current = {
      startPos: ctx.activeCam.position.clone(),
      endPos,
      startTgt: tgt.clone(),
      endTgt: tgt,
      startMs: performance.now(),
      durMs: 200,
    };
  };

  const handleCompassOrbit = (dx: number, dy: number) => {
    if (lockRotate) return;
    const ctx = threeRef.current;
    if (!ctx) return;
    camAnimRef.current = null;
    const offset = ctx.activeCam.position.clone().sub(ctx.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    const sens = settings.mouseSensitivity ?? 0.45;
    sph.theta -= dx * 0.006 * sens;
    sph.phi = Math.max(0.05, Math.min(Math.PI - 0.05, sph.phi - dy * 0.006 * sens));
    offset.setFromSpherical(sph);
    ctx.activeCam.position.copy(ctx.controls.target).add(offset);
    ctx.activeCam.lookAt(ctx.controls.target);
    ctx.controls.update();
  };

  const handleToggleProjection = () => {
    const ctx = threeRef.current;
    if (!ctx) return;
    if (ctx.activeCam === ctx.perspCam) {
      const d = Math.max(4, ctx.perspCam.position.distanceTo(ctx.controls.target));
      const h = d * 2 * Math.tan(THREE.MathUtils.degToRad(ctx.perspCam.fov / 2));
      const a = ctx.perspCam.aspect || 1.6;
      ctx.orthoCam.top = h / 2;
      ctx.orthoCam.bottom = -h / 2;
      ctx.orthoCam.left = (-h * a) / 2;
      ctx.orthoCam.right = (h * a) / 2;
      ctx.orthoCam.zoom = 1;
      ctx.orthoCam.position.copy(ctx.perspCam.position);
      ctx.orthoCam.quaternion.copy(ctx.perspCam.quaternion);
      ctx.orthoCam.updateProjectionMatrix();
      ctx.activeCam = ctx.orthoCam;
      setEffectivePreset('Top');
    } else {
      ctx.perspCam.position.copy(ctx.orthoCam.position);
      ctx.perspCam.lookAt(ctx.controls.target);
      ctx.activeCam = ctx.perspCam;
      setEffectivePreset('Perspective');
    }
    ctx.controls.object = ctx.activeCam;
    ctx.transform.camera = ctx.activeCam;
    ctx.controls.update();
  };

  const armedItem = useMemo(
    () => paletteItems.find((p) => p.id === armedPaletteId) ?? null,
    [paletteItems, armedPaletteId]
  );

  const viewModeLabel =
    viewMode === 'lit'
      ? 'Lit'
      : viewMode === 'realistic'
        ? 'Realistic PBR'
        : viewMode === 'wireframe'
          ? 'Wireframe'
          : viewMode.charAt(0).toUpperCase() + viewMode.slice(1);

  return (
    <main className="flex h-full min-h-0 min-w-0 select-none flex-col bg-surface-container-lowest">
      {/* Scene Tab Strip + Dock Collapse Controls (hidden in Split Pane 2 for clean multi-view) */}
      {panePreset ? (
        <div className="flex h-6 shrink-0 items-center justify-between border-b border-outline-variant bg-surface-container-low px-gutter-xs font-mono text-mono-xs">
          <span className="text-primary">{paneLabel ?? panePreset}</span>
          <span className="text-on-surface-variant">{lockRotate ? 'Rotation locked' : 'Drag to orbit'}</span>
        </div>
      ) : (
      <div className="flex h-7 shrink-0 items-center justify-between border-b border-outline-variant bg-surface-container-low px-gutter-xs">
        <div className="flex min-w-0 items-center gap-gutter-xs overflow-x-auto">
          {onToggleLeftDock && (
            <button
              type="button"
              onClick={onToggleLeftDock}
              title="Toggle Left Dock"
              aria-label="Toggle Left Dock"
              className="rounded-xs px-1 py-0.5 text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                dock_to_right
              </span>
            </button>
          )}
          {sceneTabs.map((tab) => {
            const active = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                onClick={() => switchSceneTab(tab.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-gutter-sm border-r border-t-2 border-outline-variant px-gutter-sm py-gutter-2xs ${
                  active
                    ? 'border-t-primary bg-surface-container text-on-surface'
                    : 'border-t-transparent bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <span className="font-label text-label-sm">
                  {tab.name}
                  {tab.dirty ? '*' : ''}
                </span>
                {sceneTabs.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeSceneTab(tab.id);
                    }}
                    className="text-on-surface-variant hover:text-error"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={createBlankSceneTab}
            title="New Blank World Tab"
            className="rounded-xs px-1.5 py-0.5 font-mono text-mono-sm text-primary hover:bg-surface-container-high"
          >
            +
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-gutter-xs">
          <span className="font-mono text-mono-sm text-on-surface-variant">
            Sim: {simState === 'running' ? 'Running' : simState === 'paused' ? 'Paused' : 'Stopped'} · Tick{' '}
            <span>{simTick}</span>
          </span>
          {onToggleRightDock && (
            <button
              type="button"
              onClick={onToggleRightDock}
              title="Toggle Right Dock"
              aria-label="Toggle Right Dock"
              className="rounded-xs px-1 py-0.5 text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                dock_to_left
              </span>
            </button>
          )}
        </div>
      </div>
      )}

      {/* Godot-Style Mode-Grouped Transform & Terrain Toolbar (wraps cleanly in Terrain mode so all 8 brushes stay clickable!) */}
      {!panePreset && (
      <div className="flex flex-wrap items-center justify-between gap-x-gutter-xs gap-y-1 border-b border-outline-variant bg-surface-container px-gutter-sm py-gutter-2xs">
        <div className="flex min-w-0 flex-wrap items-center gap-gutter-xs">
          {/* 3-Mode Switcher: Objects | Terrain | Chunks */}
          <div
            className="flex shrink-0 items-center gap-0.5 rounded-xs border border-outline-variant bg-surface-container-lowest p-0.5"
            role="group"
            aria-label="Editor Tool Mode"
          >
            {(['objects', 'terrain', 'chunks'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setToolMode(m);
                  if (m === 'objects') setActiveTool('Move');
                  if (m === 'terrain') setActiveTool('Raise');
                  if (m === 'chunks') setActiveTool('Chunk');
                }}
                className={`rounded-xs px-gutter-xs py-0.5 font-label text-label-sm capitalize whitespace-nowrap ${
                  toolMode === m
                    ? 'bg-primary-container text-on-primary-container'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <span className="h-4 w-px shrink-0 bg-outline-variant" />

          {/* Objects Mode Tools */}
          {toolMode === 'objects' && (
            <div className="flex shrink-0 items-center gap-gutter-2xs">
              {OBJECT_TOOLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTool(t.id)}
                  title={`${t.label} (${t.keyHint})`}
                  className={`whitespace-nowrap rounded-xs border px-gutter-xs py-gutter-2xs font-label text-label-sm ${
                    activeTool === t.id
                      ? 'border-primary/50 bg-secondary-container text-on-secondary-container'
                      : 'border-transparent text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {t.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowWorkshopModal(true)}
                className="ml-0.5 whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-gutter-2xs font-label text-label-sm text-primary hover:border-primary"
              >
                Workshop
              </button>
            </div>
          )}

          {/* Terrain Mode Tools */}
          {toolMode === 'terrain' && (
            <div className="flex flex-wrap items-center gap-gutter-2xs">
              {TERRAIN_BRUSHES.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setActiveTool(b.id)}
                  className={`whitespace-nowrap rounded-xs border px-gutter-xs py-gutter-2xs font-label text-label-sm ${
                    activeTool === b.id
                      ? 'border-primary/50 bg-secondary-container text-on-secondary-container'
                      : 'border-transparent text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {b.label}
                </button>
              ))}
              {activeTool === 'Paint' && (
                <select
                  value={paintMaterial}
                  onChange={(e) => setPaintMaterial(e.target.value)}
                  className="ml-0.5 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-sm text-on-surface"
                >
                  {materialSpecs.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                title="Scoop last hovered terrain cell into carryable item"
                onClick={() => {
                  const gx = hoverInfo ? Math.floor(hoverInfo.x / Math.max(1, world.terrain.cellSizeM || 1)) : world.activeChunk[0];
                  const gz = hoverInfo ? Math.floor(hoverInfo.z / Math.max(1, world.terrain.cellSizeM || 1)) : world.activeChunk[1];
                  const actorId = selectedEntity?.partKind === 'agent' ? selectedEntity.id : (world.entities.find((e) => e.partKind === 'agent')?.id ?? '1');
                  void runBridgeCommands([`scoop_terrain ${actorId} ${gx} ${gz} 1.0`]);
                }}
                className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-xs text-primary hover:border-primary"
              >
                Scoop→Item
              </button>
              <button
                type="button"
                title="Place carried terrain item onto last hovered cell"
                onClick={() => {
                  const gx = hoverInfo ? Math.floor(hoverInfo.x / Math.max(1, world.terrain.cellSizeM || 1)) : world.activeChunk[0];
                  const gz = hoverInfo ? Math.floor(hoverInfo.z / Math.max(1, world.terrain.cellSizeM || 1)) : world.activeChunk[1];
                  const actorId = selectedEntity?.partKind === 'agent' ? selectedEntity.id : (world.entities.find((e) => e.partKind === 'agent')?.id ?? '1');
                  void runBridgeCommands([`place_terrain ${actorId} ${gx} ${gz} 1.0`]);
                }}
                className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-xs text-on-surface-variant hover:border-primary hover:text-on-surface"
              >
                Place Item
              </button>
            </div>
          )}

          {/* Chunks Mode Tools */}
          {toolMode === 'chunks' && (
            <div className="flex shrink-0 items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setActiveTool('Chunk')}
                className="whitespace-nowrap rounded-xs border border-primary/50 bg-secondary-container px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-secondary-container"
              >
                Pick Chunk
              </button>
              <span className="whitespace-nowrap font-mono text-mono-sm text-on-surface-variant">
                Click any {CHUNK_SIZE_M}m chunk ({world.activeChunk[0]}, {world.activeChunk[1]})
              </span>
            </div>
          )}
        </div>

        {/* Right of Toolbar 1: Brush Presets + Terrain Size Popover + Snap */}
        <div className="relative flex shrink-0 items-center gap-gutter-xs">
          {toolMode === 'terrain' && (
            <div className="flex items-center gap-1 rounded-xs border border-primary/50 bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm">
              <span className="text-on-surface-variant">Brush:</span>
              {((world.terrain.cellSizeM || 1) > 1 ? ([12, 24, 48] as const) : ([2, 4, 8] as const)).map((rad) => (
                <button
                  key={rad}
                  type="button"
                  onClick={() => setBrushRadius(rad)}
                  className={`rounded-xs px-1 ${
                    Math.abs(brushRadius - rad) < ((world.terrain.cellSizeM || 1) > 1 ? 5 : 0.6)
                      ? 'bg-primary-container text-on-primary-container'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {rad}m
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  setBrushStrength(brushStrength >= 0.6 ? 0.28 : brushStrength >= 0.4 ? 0.8 : 0.45)
                }
                className="rounded-xs bg-surface-container px-1 text-primary"
              >
                {(brushStrength * 2).toFixed(1)}x
              </button>
            </div>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const csM = Math.max(1, world.terrain.cellSizeM || 1);
                setCustomTerrainW(Math.round(world.terrain.width * csM));
                setCustomTerrainD(Math.round(world.terrain.depth * csM));
                const next = !showExpandMenu;
                closeAllPopovers();
                setShowExpandMenu(next);
              }}
              className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface hover:border-primary"
            >
              Terrain:{' '}
              {(() => {
                const csM = Math.max(1, world.terrain.cellSizeM || 1);
                const wm = Math.round(world.terrain.width * csM);
                const dm = Math.round(world.terrain.depth * csM);
                const km2 = (wm * dm) / 1_000_000;
                return km2 >= 0.5 ? `${wm}×${dm} m (${km2.toFixed(2)} km²)` : `${wm}×${dm} m`;
              })()}
            </button>
            {showExpandMenu && (
              <div className="absolute right-0 top-full z-40 mt-2 flex w-72 flex-col gap-2 rounded-xs border border-primary/60 bg-surface-container-high p-gutter-sm font-mono text-mono-sm shadow-lg">
                <div className="flex items-center justify-between font-label text-label-sm text-primary">
                  <span>Terrain Size (1:1 SI Meters)</span>
                  <button
                    type="button"
                    onClick={() => setShowExpandMenu(false)}
                    className="text-on-surface-variant hover:text-on-surface"
                  >
                    ×
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="flex flex-1 flex-col gap-0.5 text-mono-xs text-on-surface-variant">
                    Width (m)
                    <input
                      type="number"
                      min={20}
                      max={20000}
                      step={10}
                      value={customTerrainW}
                      onChange={(e) => setCustomTerrainW(Number(e.target.value))}
                      aria-label="Terrain Width Meters"
                      className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-mono-sm text-on-surface"
                    />
                  </label>
                  <span className="mt-3 text-on-surface-variant">×</span>
                  <label className="flex flex-1 flex-col gap-0.5 text-mono-xs text-on-surface-variant">
                    Depth (m)
                    <input
                      type="number"
                      min={20}
                      max={20000}
                      step={10}
                      value={customTerrainD}
                      onChange={(e) => setCustomTerrainD(Number(e.target.value))}
                      aria-label="Terrain Depth Meters"
                      className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-mono-sm text-on-surface"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    framedTerrainSigRef.current = null;
                    void resizeTerrainMeters(customTerrainW, customTerrainD);
                    setShowExpandMenu(false);
                  }}
                  className="rounded-xs bg-primary-container px-gutter-xs py-1 font-label text-label-sm text-on-primary-container hover:opacity-90"
                >
                  Apply SI Size (m)
                </button>
                <div className="grid grid-cols-3 gap-1">
                  {([
                    ['240×240m', 240, 240],
                    ['1.2×1.2km', 1200, 1200],
                    ['3.6×3.6km', 3600, 3600],
                  ] as const).map(([lbl, w, d]) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => {
                        setCustomTerrainW(w);
                        setCustomTerrainD(d);
                        framedTerrainSigRef.current = null;
                        void resizeTerrainMeters(w, d);
                        setShowExpandMenu(false);
                      }}
                      className="rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 text-mono-xs text-on-surface hover:border-primary"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="border-t border-outline-variant pt-1.5">
                  <div className="mb-1 text-mono-xs text-on-surface-variant">Quick Expand (+60 m):</div>
                  <div className="grid grid-cols-2 gap-1">
                    {([
                      ['north', '+60m North (-Z)'],
                      ['south', '+60m South (+Z)'],
                      ['west', '+60m West (-X)'],
                      ['east', '+60m East (+X)'],
                    ] as const).map(([dir, lbl]) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => {
                          const cells = Math.max(1, Math.round(60 / Math.max(1, world.terrain.cellSizeM || 1)));
                          expandTerrain(dir, cells);
                        }}
                        className="rounded-xs bg-surface-container px-gutter-xs py-0.5 text-mono-xs text-on-surface hover:bg-secondary-container"
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !settings.snapEnabled;
              updateSettings({ snapEnabled: next });
              void runBridgeCommands([`apply_editor_command snap ${next ? 'on' : 'off'}`]);
            }}
            className={`whitespace-nowrap rounded-xs border px-gutter-xs py-gutter-2xs font-mono text-mono-sm ${
              settings.snapEnabled
                ? 'border-primary/60 bg-secondary-container text-on-secondary-container'
                : 'border-outline-variant bg-surface-container-lowest text-primary'
            }`}
          >
            Snap: {settings.snapEnabled ? `ON (${settings.snapStepM}m)` : 'OFF'}
          </button>
        </div>
      </div>
      )}

      {/* Simplified Viewport Display & Camera Bar (MUST stay overflow-visible so popovers are never clipped!) */}
      {!panePreset && (
      <div className="relative flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 border-b border-outline-variant bg-surface-container-low px-gutter-xs py-gutter-2xs">
        <div className="flex min-w-0 items-center gap-gutter-xs">
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !showViewMenu;
                closeAllPopovers();
                setShowViewMenu(next);
              }}
              title={viewModeLabel}
              className="max-w-[170px] truncate whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-highest px-gutter-xs py-gutter-2xs font-label text-label-sm text-primary hover:border-primary"
            >
              View: {viewModeLabel} ▾
            </button>
            {showViewMenu && (
              <div className="absolute left-0 top-full z-40 mt-1 flex w-44 flex-col rounded-xs border border-outline-variant bg-surface-container-high py-gutter-2xs font-label text-label-sm shadow-xl">
                {(
                  [
                    ['lit', 'Lit (Default)'],
                    ['realistic', 'Realistic PBR + Sky'],
                    ['wireframe', 'Wireframe'],
                    ['moisture', 'Moisture'],
                    ['heat', 'Heat'],
                    ['pollution', 'Pollution'],
                    ['grains', 'Grains / Physics'],
                  ] as Array<[ViewMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setViewMode(mode);
                      setShowViewMenu(false);
                    }}
                    className={`px-gutter-sm py-1 text-left hover:bg-secondary-container ${
                      mode === viewMode ? 'text-primary' : 'text-on-surface'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !showDisplayPopover;
                closeAllPopovers();
                setShowDisplayPopover(next);
              }}
              className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Display ▾
            </button>
            {showDisplayPopover && (
              <div className="absolute left-0 top-full z-40 mt-1 flex w-56 flex-col gap-1.5 rounded-xs border border-outline-variant bg-surface-container-high p-gutter-sm font-body text-body-sm shadow-xl">
                <div className="flex items-center justify-between border-b border-outline-variant pb-1 font-title text-title-sm text-on-surface">
                  <span>Display Options</span>
                  <button type="button" onClick={() => setShowDisplayPopover(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
                </div>
                {(
                  [
                    ['sun', 'Sun Light'],
                    ['shadows', 'Shadows'],
                    ['fog', 'Distance Fog'],
                    ['water', 'Water Surface'],
                    ['chunkGrid', 'Chunk Grid'],
                    ['proxies', 'Distance Proxies'],
                    ['postBloom', 'Bloom Glow'],
                    ['contactAo', 'Contact AO'],
                    ['godRays', 'God Rays (Crepuscular)'],
                    ['interiorWindows', 'Interior Windows'],
                    ['snowMode', 'Snow / Winter Mode'],
                    ['occlusionCulling', 'Occlusion Culling'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex cursor-pointer items-center justify-between text-on-surface">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={key === 'godRays' || key === 'interiorWindows' || key === 'occlusionCulling' || key === 'contactAo' ? displayFlags[key] !== false : Boolean(displayFlags[key])}
                      onChange={() => toggleDisplayFlag(key)}
                      className="accent-primary"
                    />
                  </label>
                ))}
                {!panePreset && (
                  <label className="flex cursor-pointer items-center justify-between border-t border-outline-variant pt-1.5 text-on-surface">
                    <span>Split Viewport</span>
                    <input
                      type="checkbox"
                      checked={Boolean(displayFlags.splitView)}
                      onChange={() => setDisplayFlags((f: any) => ({ ...f, splitView: !f.splitView }))}
                      className="accent-primary"
                    />
                  </label>
                )}
                <div className="flex flex-col gap-1 border-t border-outline-variant pt-1.5">
                  <span className="font-mono text-mono-xs text-on-surface-variant">Quality Preset</span>
                  <div className="grid grid-cols-3 gap-1">
                    {([
                      ['high', 'High'],
                      ['balanced', 'Balanced'],
                      ['performance', 'Perf'],
                    ] as const).map(([qp, lbl]) => (
                      <button
                        key={qp}
                        type="button"
                        onClick={() => {
                          updateSettings({ qualityPreset: qp });
                          if (qp === 'performance') {
                            setDisplayFlags((f: any) => ({ ...f, postBloom: false, godRays: false, shadows: false }));
                          } else if (qp === 'balanced') {
                            setDisplayFlags((f: any) => ({ ...f, postBloom: false, godRays: true, shadows: true }));
                          } else {
                            setDisplayFlags((f: any) => ({ ...f, postBloom: true, godRays: true, shadows: true }));
                          }
                        }}
                        className={`rounded-xs border px-1 py-0.5 font-mono text-mono-xs ${
                          (settings.qualityPreset ?? 'balanced') === qp
                            ? 'border-primary bg-primary/15 text-primary'
                            : 'border-outline-variant bg-surface-container text-on-surface-variant hover:border-primary'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleRendererBackend()}
                  disabled={!webgpuSupported && rendererBackend !== 'webgpu'}
                  className="mt-0.5 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1 text-left font-mono text-mono-xs text-on-surface-variant hover:border-primary disabled:opacity-50"
                >
                  Renderer: {rendererBackend === 'webgpu' ? 'WebGPU' : 'WebGL'}
                </button>
              </div>
            )}
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !showSkeletonPopover;
                closeAllPopovers();
                setShowSkeletonPopover(next);
              }}
              className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Skeletons ▾
            </button>
            {showSkeletonPopover && (
              <div className="absolute left-0 top-full z-40 mt-1 flex w-64 flex-col gap-1.5 rounded-xs border border-outline-variant bg-surface-container-high p-gutter-sm font-body text-body-sm shadow-xl">
                <div className="flex items-center justify-between border-b border-outline-variant pb-1 font-title text-title-sm text-on-surface">
                  <span>Skeleton Selector</span>
                  <button type="button" onClick={() => setShowSkeletonPopover(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
                </div>
                <div className="flex items-center justify-between rounded-xs bg-surface-container-lowest px-gutter-xs py-1 font-mono text-mono-xs text-on-surface-variant">
                  <span>Active (≤42m)</span>
                  <span className="text-on-surface">{skelHudCounts.humans} H · {skelHudCounts.animals} A</span>
                </div>
                {(
                  [
                    ['skelHumans', 'Humans', true],
                    ['skelLivestock', 'Livestock (Cow/Horse/Sheep)', true],
                    ['skelWildlife', 'Wildlife & Pets (Dog/Cat/Deer/Wolf/Fish)', true],
                    ['skelSmallAnimals', 'Small Creatures (Rat/Frog/Snake)', false],
                    ['skelSelectedOnly', 'Selected Entity Only', false],
                  ] as const
                ).map(([key, label, defOn]) => (
                  <label key={key} className="flex cursor-pointer items-center justify-between gap-2 text-on-surface">
                    <span className="leading-tight">{label}</span>
                    <input
                      type="checkbox"
                      checked={defOn ? displayFlags[key] !== false : Boolean(displayFlags[key])}
                      onChange={() =>
                        setDisplayFlags((f) => ({
                          ...f,
                          [key]: defOn ? f[key] === false : !f[key],
                        }))
                      }
                      className="accent-primary shrink-0"
                    />
                  </label>
                ))}
                <div className="grid grid-cols-2 gap-1 border-t border-outline-variant pt-1.5 font-label text-label-sm">
                  <button
                    type="button"
                    onClick={() =>
                      setDisplayFlags((f) => ({
                        ...f,
                        skelHumans: true,
                        skelLivestock: true,
                        skelWildlife: true,
                        skelSmallAnimals: true,
                        skelSelectedOnly: false,
                      }))
                    }
                    className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 text-on-surface hover:border-primary"
                  >
                    All On
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDisplayFlags((f) => ({
                        ...f,
                        skelHumans: true,
                        skelLivestock: false,
                        skelWildlife: false,
                        skelSmallAnimals: false,
                        skelSelectedOnly: false,
                      }))
                    }
                    className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 text-on-surface hover:border-primary"
                  >
                    Humans Only
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDisplayFlags((f) => ({
                        ...f,
                        skelSelectedOnly: true,
                      }))
                    }
                    className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 text-on-surface hover:border-primary"
                  >
                    Selected Only
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDisplayFlags((f) => ({
                        ...f,
                        skelHumans: false,
                        skelLivestock: false,
                        skelWildlife: false,
                        skelSmallAnimals: false,
                        skelSelectedOnly: false,
                      }))
                    }
                    className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 text-error hover:border-error"
                  >
                    All Off (Max FPS)
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !showFxPopover;
                closeAllPopovers();
                setShowFxPopover(next);
              }}
              className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              FX ▾
            </button>
            {showFxPopover && (
              <div className="absolute left-0 top-full z-40 mt-1 flex w-60 flex-col gap-1.5 rounded-xs border border-outline-variant bg-surface-container-high p-gutter-sm font-label text-label-sm shadow-xl">
                <div className="flex items-center justify-between border-b border-outline-variant pb-1 font-title text-title-sm text-on-surface">
                  <span>Procedural &amp; Physics FX</span>
                  <button type="button" onClick={() => setShowFxPopover(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    (window as unknown as { __niuTriggerFracture?: () => unknown }).__niuTriggerFracture?.();
                    setShowFxPopover(false);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-1 text-left text-on-surface hover:border-primary"
                >
                  Voronoi Fracture Selected
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ctx = threeRef.current;
                    if (ctx) {
                      const t = ctx.controls.target;
                      const gY = world.terrain.hasTerrain ? sampleTerrainHeight(world.terrain, t.x, t.z) : t.y;
                      const tree = generateLSystemTree(Math.floor(Math.random() * 99999), 3, 11.2, ctx.waterUniforms.uSunDir);
                      tree.position.set(t.x, gY, t.z);
                      ctx.extraProceduralGroup.add(tree);
                    }
                    setShowFxPopover(false);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-1 text-left text-on-surface hover:border-primary"
                >
                  Spawn L-System Tree
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ctx = threeRef.current;
                    if (ctx) {
                      const t = ctx.controls.target;
                      const gY = world.terrain.hasTerrain ? sampleTerrainHeight(world.terrain, t.x, t.z) : t.y;
                      const cave = generateMarchingCubesCave(22, 13, 24, Math.floor(Math.random() * 99999));
                      cave.position.set(t.x, gY + 1.0, t.z);
                      ctx.extraProceduralGroup.add(cave);
                    }
                    setShowFxPopover(false);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-1 text-left text-on-surface hover:border-primary"
                >
                  Carve Marching-Cubes Cave
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void runBridgeCommands(['apply_editor_command erode_hydraulic 400']);
                    setShowFxPopover(false);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-1 text-left text-on-surface hover:border-primary"
                >
                  Hydraulic Erosion (Core)
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-gutter-xs">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const next = !showCameraPopover;
                closeAllPopovers();
                setShowCameraPopover(next);
              }}
              title="Camera & Mouse Sensitivity Settings"
              className="shrink-0 whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Camera
            </button>
            {showCameraPopover && (
              <div className="absolute right-0 top-full z-40 mt-1 flex w-64 flex-col gap-2 rounded-xs border border-outline-variant bg-surface-container-high p-gutter-sm font-body text-body-sm shadow-xl">
                <div className="flex items-center justify-between border-b border-outline-variant pb-1 font-title text-title-sm text-on-surface">
                  <span>Mouse &amp; Camera Controls</span>
                  <button
                    type="button"
                    onClick={() => setShowCameraPopover(false)}
                    className="text-on-surface-variant hover:text-on-surface"
                  >
                    ×
                  </button>
                </div>
                <label className="flex flex-col gap-0.5 text-on-surface-variant">
                  <span className="flex justify-between">
                    <span>Orbit Sensitivity</span>
                    <span className="font-mono text-mono-xs text-primary tabular-nums">{(settings.mouseSensitivity ?? 0.45).toFixed(2)}×</span>
                  </span>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.05}
                    value={settings.mouseSensitivity ?? 0.45}
                    onChange={(e) => updateSettings({ mouseSensitivity: Number(e.target.value) })}
                    className="accent-primary"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-on-surface-variant">
                  <span className="flex justify-between">
                    <span>Zoom Speed</span>
                    <span className="font-mono text-mono-xs text-primary tabular-nums">{(settings.zoomSensitivity ?? 0.65).toFixed(2)}×</span>
                  </span>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.05}
                    value={settings.zoomSensitivity ?? 0.65}
                    onChange={(e) => updateSettings({ zoomSensitivity: Number(e.target.value) })}
                    className="accent-primary"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-on-surface-variant">
                  <span className="flex justify-between">
                    <span>Pan Speed</span>
                    <span className="font-mono text-mono-xs text-primary tabular-nums">{(settings.panSensitivity ?? 0.65).toFixed(2)}×</span>
                  </span>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.05}
                    value={settings.panSensitivity ?? 0.65}
                    onChange={(e) => updateSettings({ panSensitivity: Number(e.target.value) })}
                    className="accent-primary"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-on-surface-variant">
                  <span className="flex justify-between">
                    <span>WASD Fly Speed</span>
                    <span className="font-mono text-mono-xs text-primary tabular-nums">{(settings.flySpeed ?? 0.8).toFixed(2)}×</span>
                  </span>
                  <input
                    type="range"
                    min={0.2}
                    max={3.0}
                    step={0.1}
                    value={settings.flySpeed ?? 0.8}
                    onChange={(e) => updateSettings({ flySpeed: Number(e.target.value) })}
                    className="accent-primary"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between text-on-surface">
                  <span>Invert Mouse Y</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.invertMouseY)}
                    onChange={(e) => updateSettings({ invertMouseY: e.target.checked })}
                    className="accent-primary"
                  />
                </label>
                <div className="flex flex-col gap-1 border-t border-outline-variant pt-1.5">
                  <span className="font-mono text-mono-xs text-on-surface-variant">Camera Lens (physicallybased.info · {pbCameras.length})</span>
                  <select
                    aria-label="physicallybased.info Camera"
                    value={selectedPbCamera}
                    onChange={(e) => {
                      const name = e.target.value;
                      setSelectedPbCamera(name);
                      const camSpec = pbCameras.find((c) => c.name === name);
                      const ctx = threeRef.current;
                      if (camSpec && ctx) {
                        const fl = typeof camSpec.focalLength === 'number' ? camSpec.focalLength : 35;
                        const sh = Array.isArray(camSpec.sensorSize) && camSpec.sensorSize[1] ? camSpec.sensorSize[1] : 24;
                        const fov = Math.max(20, Math.min(85, Math.round((2 * Math.atan(sh / (2 * fl)) * 180) / Math.PI)));
                        ctx.perspCam.fov = fov;
                        ctx.perspCam.updateProjectionMatrix();
                      }
                    }}
                    className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 font-mono text-mono-xs text-on-surface"
                  >
                    <option value="">Default (45° FOV)</option>
                    {pbCameras.slice(0, 40).map((c) => (
                      <option key={c.name} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between border-t border-outline-variant pt-1.5">
                  <button
                    type="button"
                    onClick={() => updateSettings({ mouseSensitivity: 0.45, zoomSensitivity: 0.65, panSensitivity: 0.65, flySpeed: 0.8 })}
                    className="font-label text-label-sm text-on-surface-variant hover:text-on-surface"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCameraPopover(false);
                      setActiveWorkspace('settings');
                    }}
                    className="font-label text-label-sm text-primary hover:underline"
                  >
                    More Settings…
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const next = !showSunPopover;
                closeAllPopovers();
                setShowSunPopover(next);
              }}
              className="shrink-0 whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Day {worldTime.day} · {formatClock(worldTime.hourOfDay)} ({Math.round(worldTime.dayLengthIrlSec / 60)}m)
            </button>
            {showSunPopover && (
              <div className="absolute right-0 top-full z-40 mt-1 flex w-64 flex-col gap-gutter-xs rounded-xs border border-primary/60 bg-surface-container-high p-gutter-sm font-mono text-mono-sm shadow-xl">
                <div className="flex items-center justify-between font-label text-label-sm text-primary">
                  <span>Sun &amp; Day/Night Cycle</span>
                  <button
                    type="button"
                    onClick={() => setShowSunPopover(false)}
                    className="text-on-surface-variant hover:text-on-surface"
                  >
                    ×
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {([['Morning', 0.30], ['Noon', 0.50], ['Golden', 0.72], ['Night', 0.92]] as const).map(([lbl, frac]) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => {
                        setAutoSun(true);
                        void runBridgeCommands([`set_day_time_frac ${frac}`]);
                      }}
                      className="rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 text-mono-xs text-on-surface hover:border-primary"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => void runBridgeCommands(['climate rain'])}
                    className="rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 text-mono-xs text-primary hover:border-primary"
                  >
                    Climate: Rain
                  </button>
                  <button
                    type="button"
                    onClick={() => void runBridgeCommands(['climate dry'])}
                    className="rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 text-mono-xs text-on-surface hover:border-primary"
                  >
                    Climate: Dry
                  </button>
                </div>
                <label className="flex items-center gap-2 text-on-surface cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSun}
                    onChange={(e) => setAutoSun(e.target.checked)}
                    className="accent-primary"
                  />
                  Auto Sun ({Math.round(worldTime.dayLengthIrlSec / 60)} min IRL day)
                </label>
                <label className="flex flex-col gap-1 text-on-surface-variant">
                  Manual Azimuth ({settings.sunAzimuthDeg}°)
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={settings.sunAzimuthDeg}
                    onChange={(e) => {
                      setAutoSun(false);
                      updateSettings({ sunAzimuthDeg: Number(e.target.value) });
                    }}
                    className="accent-primary"
                  />
                </label>
                <label className="flex flex-col gap-1 text-on-surface-variant">
                  Manual Elevation ({settings.sunElevationDeg}°)
                  <input
                    type="range"
                    min={10}
                    max={85}
                    value={settings.sunElevationDeg}
                    onChange={(e) => {
                      setAutoSun(false);
                      updateSettings({ sunElevationDeg: Number(e.target.value) });
                    }}
                    className="accent-primary"
                  />
                </label>
                <div className="flex flex-col gap-1 border-t border-outline-variant pt-1.5">
                  <span className="font-mono text-mono-xs text-on-surface-variant">Light Source (physicallybased.info · {pbLights.length})</span>
                  <select
                    aria-label="physicallybased.info Light Source"
                    value={selectedPbLight}
                    onChange={(e) => {
                      const name = e.target.value;
                      setSelectedPbLight(name);
                      const ls = pbLights.find((l) => l.name === name);
                      const ctx = threeRef.current;
                      if (ls && ctx) {
                        const rgb = ls.color?.find((c) => c.colorSpace === 'srgb-linear')?.color;
                        if (rgb) {
                          setAutoSun(false);
                          ctx.dirLight.color.setRGB(
                            Math.min(1, Math.max(0.05, rgb[0])),
                            Math.min(1, Math.max(0.05, rgb[1])),
                            Math.min(1, Math.max(0.05, rgb[2]))
                          );
                        }
                      }
                    }}
                    className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 font-mono text-mono-xs text-on-surface"
                  >
                    <option value="">Auto Solar Arc</option>
                    {pbLights.map((l) => (
                      <option key={l.name} value={l.name}>{l.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Town Center / Full Map camera quick-focus buttons */}
          <div className="flex shrink-0 items-center gap-gutter-2xs">
            <button
              type="button"
              onClick={() => {
                const ctx = threeRef.current;
                if (!ctx) return;
                const t = world.terrain;
                const csM = Math.max(1, t.cellSizeM || 1);
                const tc = findTownCenter();
                const fx = tc.x;
                const fz = tc.z;
                const fy = sampleTerrainHeight(t, fx, fz);
                ctx.activeCam = ctx.perspCam;
                ctx.controls.object = ctx.perspCam;
                ctx.controls.target.set(fx, fy + 3, fz);
                ctx.perspCam.position.set(fx + 78, fy + 48, fz + 94);
                ctx.controls.update();
                setEffectivePreset('Perspective');
              }}
              className="shrink-0 whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Town Center
            </button>
            <button
              type="button"
              onClick={() => {
                const ctx = threeRef.current;
                if (!ctx) return;
                const t = world.terrain;
                const csM = Math.max(1, t.cellSizeM || 1);
                const worldW = t.width * csM;
                const worldD = t.depth * csM;
                const cx = t.originX * csM + worldW / 2;
                const cz = t.originZ * csM + worldD / 2;
                const span = Math.max(worldW, worldD);
                ctx.activeCam = ctx.perspCam;
                ctx.controls.object = ctx.perspCam;
                ctx.controls.target.set(cx, 0, cz);
                ctx.perspCam.position.set(cx, span * 0.95, cz + span * 0.65);
                ctx.controls.update();
                setEffectivePreset('Perspective');
              }}
              className="shrink-0 whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Full {(world.terrain.cellSizeM || 1) > 1 ? `${((world.terrain.width * (world.terrain.cellSizeM || 1)) / 1000).toFixed(0)} km` : 'Map'}
            </button>
          </div>

          <div className="flex shrink-0 items-center rounded-xs border border-outline-variant bg-surface-container-lowest">
            {(['Perspective', 'Top', 'Front', 'Side'] as CameraPreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setEffectivePreset(preset)}
                className={`shrink-0 whitespace-nowrap px-gutter-xs py-gutter-2xs font-label text-label-sm ${
                  effectivePreset === preset
                    ? 'bg-primary-container text-on-primary-container'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>
      )}

      {/* 3D RENDERED VIEWPORT */}
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-surface-container-lowest">
        <div ref={mountRef} className="h-full w-full min-w-0 overflow-hidden" onPointerDown={() => closeAllPopovers()} />

        {/* Armed Placement HUD */}
        {armedItem && (
          <div className="pointer-events-none absolute left-2 top-2 z-20 flex flex-col items-start gap-1">
            <div className="pointer-events-auto inline-flex items-center gap-gutter-xs rounded-xs border border-primary/60 bg-surface-dim/95 px-gutter-sm py-gutter-2xs font-mono text-mono-sm text-primary">
              <span>Armed: {armedItem.name} (Click terrain)</span>
              <button
                type="button"
                onClick={() => setArmedPaletteId(null)}
                className="rounded-xs border border-primary/50 px-1 text-mono-xs hover:bg-primary/20"
              >
                Esc
              </button>
            </div>
          </div>
        )}

        {/* Top-Right Compact Interactive Orientation Gizmo */}
        <div className="pointer-events-none absolute right-2 top-2 z-20">
          <OrientationCompass
            quaternion={camQuat}
            onSnapAxis={handleCompassSnap}
            onOrbitDelta={handleCompassOrbit}
            isOrtho={effectivePreset !== 'Perspective'}
            onToggleProjection={handleToggleProjection}
          />
        </div>

        {/* Metric Scale Bar (bottom-right, never overlaps bottom-left status HUD) */}
        <div className="pointer-events-none absolute bottom-2 right-3 z-20 flex flex-col items-end gap-0.5 rounded-xs border border-outline-variant bg-surface-dim/90 px-gutter-sm py-gutter-2xs font-mono text-mono-sm text-on-surface backdrop-blur-xs">
          <div className="relative h-1.5 border-b-2 border-primary" style={{ width: Math.max(36, Math.min(130, scaleBar.px)) }}>
            <span className="absolute bottom-0 left-0 h-1.5 border-l-2 border-primary" />
            <span className="absolute bottom-0 right-0 h-1.5 border-r-2 border-primary" />
          </div>
          <span className="tabular-nums text-mono-xs text-on-surface-variant">{scaleBar.label} · 1:1 SI</span>
        </div>

        {/* Bottom-Left HUD (truncated safely clear of bottom-right scale bar) */}
        <div className="pointer-events-none absolute bottom-2 left-2 z-20 flex max-w-[calc(100%-175px)] items-center gap-gutter-sm overflow-hidden truncate whitespace-nowrap rounded-xs border border-outline-variant bg-surface-dim/90 px-gutter-sm py-gutter-2xs font-mono text-mono-sm backdrop-blur-xs">
          <span className="tabular-nums text-on-surface">{fpsEstimate} FPS · {rendererBackend === 'webgpu' ? 'WebGPU' : 'WebGL'}</span>
          <span className="text-outline-variant">·</span>
          <span className="text-primary">Tool: {activeTool}</span>
          {selectedEntity && (
            <>
              <span className="text-outline-variant">·</span>
              <span className="text-on-surface-variant">
                {selectedEntity.name} ({selectedEntity.id})
                {selectedIds.length > 1 ? ` +${selectedIds.length - 1}` : ''}
              </span>
            </>
          )}
          {hoverInfo && (
            <>
              <span className="text-outline-variant">·</span>
              <span className="tabular-nums text-on-surface-variant">
                ({hoverInfo.x}, {hoverInfo.y}, {hoverInfo.z}) · Chunk ({hoverInfo.chunk[0]}, {hoverInfo.chunk[1]})
              </span>
            </>
          )}
        </div>
      </div>
    </main>
  );
};

