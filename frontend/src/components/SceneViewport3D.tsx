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
import { CameraPreset, EntityShaderMaterial, ObjectTool, TerrainBrush, ViewMode } from '../types/niu';
import {
  buildEntityMeshGroup,
  buildProxyMeshGroup,
  disposeObject3D,
  getMaterialColorHex,
} from '../utils/meshFactory';
import { parseAndCacheMeshAsset, onBundledGlbLoaded } from '../utils/assetGeometryCache';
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
  onToggleLeftDock,
  onToggleRightDock,
  panePreset,
  paneLabel,
  lockRotate,
}) => {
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
    setActiveChunk,
    settings,
    updateSettings,
    displayFlags,
    toggleDisplayFlag,
    simState,
    simTick,
    worldTime,
    fpsEstimate,
    setShowWorkshopModal,
    shaderGraph,
    particleSync,
    rigState,
    assets,
    runBridgeCommands,
  } = useNiuEngine();

  const [autoSun, setAutoSun] = useState(true);
  const [webgpuSupported, setWebgpuSupported] = useState(false);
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
  const [showExpandMenu, setShowExpandMenu] = useState(false);
  const [showSunPopover, setShowSunPopover] = useState(false);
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
  const lastTickTimeRef = useRef<number>(Date.now());
  const tickIntervalRef = useRef<number>(16); // ~60Hz target, updated from bridge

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
  const loadTextureByAsset = (asset?: string): THREE.Texture | null => {
    if (!asset) return null;
    const url = texUrls[asset];
    if (!url) return null;
    let t = textureOnlyCacheRef.current.get(asset);
    if (!t) {
      t = new THREE.TextureLoader().load(url, (tt) => { tt.needsUpdate = true; });
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      textureOnlyCacheRef.current.set(asset, t);
    }
    return t;
  };
  // Full PBR channel set per entity (map/normal/roughness/metalness/ao),
  // falling back to the legacy single-map assignment.
  const materialForEntityTextures = (entId: string): THREE.MeshStandardMaterial | null => {
    const rec = shaderGraph.entityTexturesPbr?.[entId];
    const legacy = shaderGraph.entityTextures?.[entId];
    const chans: Record<string, string | undefined> = {
      map: rec?.map ?? legacy,
      normal: rec?.normal,
      roughness: rec?.roughness,
      metalness: rec?.metalness,
      ao: rec?.ao,
    };
    if (!Object.values(chans).some(Boolean)) return null;
    const sig = Object.entries(chans).map(([k, v]) => `${k}:${v ?? ''}`).join('|');
    const cacheKey = `pbr:${entId}:${sig}`;
    const cached = textureMatCacheRef.current.get(cacheKey);
    if (cached) return cached;
    const mapTex = loadTextureByAsset(chans.map);
    const normalTex = loadTextureByAsset(chans.normal);
    const roughTex = loadTextureByAsset(chans.roughness);
    const metalTex = loadTextureByAsset(chans.metalness);
    const aoTex = loadTextureByAsset(chans.ao);
    if (!mapTex && !normalTex && !roughTex && !metalTex && !aoTex) return null;
    const mat = new THREE.MeshStandardMaterial({
      map: mapTex ?? undefined,
      normalMap: normalTex ?? undefined,
      roughnessMap: roughTex ?? undefined,
      metalnessMap: metalTex ?? undefined,
      aoMap: aoTex ?? undefined,
      roughness: roughTex ? 1 : 0.85,
      metalness: metalTex ? 1 : 0.05,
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
    chunkGridGroup: THREE.Group;
    activeChunkBox: THREE.LineSegments;
    brushRing: THREE.Mesh;
    grainsInstanced: THREE.InstancedMesh;
    sceneParticles: THREE.Points;
    selectionHelper: THREE.BoxHelper;
    entityMap: Map<string, THREE.Group>;
    composer: EffectComposer;
    envTexture: THREE.Texture | null;
    isDraggingGizmo: boolean;
    isSculpting: boolean;
  } | null>(null);
  // Last terrain height the camera was framed on; terrain that sinks
  // or rises far from it re-frames vertically (x/z user pan preserved).
  const framedTerrainYRef = useRef<number | null>(null);
  const framedTerrainSigRef = useRef<string | null>(null);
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
        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.88;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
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

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#131922');
    scene.fog = new THREE.FogExp2('#131922', 0.012);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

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
    controls.dampingFactor = 0.07;
    controls.target.set(0, 1.0, 0);
    if (lockRotate) controls.enableRotate = false;
    controls.maxPolarAngle = Math.PI * 0.49;

    const transform = new TransformControls(perspCam, renderer.domElement);
    transform.setSize(0.85);
    scene.add(transform.getHelper());

    const hemiLight = new THREE.HemisphereLight('#bfd8f8', '#3c362e', 0.55);
    scene.add(hemiLight);

    const ambientLight = new THREE.AmbientLight('#8fb0d4', 0.25);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight('#fff1d9', 2.1);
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
    dirLight.shadow.bias = -0.0005;
    scene.add(dirLight);

    // Terrain mesh
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.14,
      side: THREE.DoubleSide,
    });
    const terrainGraph = installGraphShader(terrainMat);
    terrainGraph.uMicroDetail.value = 1;
    const terrainMesh = new THREE.Mesh(new THREE.BufferGeometry(), terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = false;
    // Terrain bounds move (digging/erosion): never cull it out.
    terrainMesh.frustumCulled = false;
    terrainMesh.name = 'niu_terrain_mesh';
    scene.add(terrainMesh);

    // Water mesh (polygonOffset eliminates depth-buffer Z-fighting at 15 km scale)
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#1B6291',
      roughness: 0.14,
      metalness: 0.22,
      transparent: true,
      opacity: 0.86,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const waterGraph = installGraphShader(waterMat);
    waterGraph.uMossOn.value = 0; // water gets fresnel only
    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), waterMat);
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
      chunkGridGroup,
      activeChunkBox,
      brushRing,
      grainsInstanced,
      sceneParticles,
      selectionHelper,
      entityMap,
      composer,
      envTexture: envRT.texture,
      isDraggingGizmo: false,
      isSculpting: false,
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
      updateNdc(ev);
      const st = stateRef.current;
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
          brushRing.visible = true;
          brushRing.position.set(hit.x, hit.y + 0.06, hit.z);
          brushRing.scale.setScalar(st.brushRadius);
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

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    // ResizeObserver
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !threeRef.current) return;
      const w = Math.max(100, entry.contentRect.width);
      const h = Math.max(100, entry.contentRect.height);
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
    const trackPrev = new Map<string, number>();
    // Baseline bone lengths captured on first swing frame; editable
    // lengths in Animate scale limbs relative to these.
    const boneBaseline = new Map<string, number>();
    const tmpQuat = new THREE.Quaternion();

    const animate = (timeMs: number) => {
      rafId = requestAnimationFrame(animate);
      const ctx = threeRef.current;
      if (!ctx) return;

      ctx.controls.update();

      // Gentle animated water shimmer
      const tSec = timeMs * 0.001;
      const stLoop = stateRef.current;
      ctx.waterMesh.position.y =
        stLoop.world.terrain.waterLevel + Math.sin(tSec * 1.3) * 0.025;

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

      // Rig preview (Animate workspace authoring): when the rig preview is
      // playing, drive agent limb pivots with an FK walk swing so authored
      // clips are visible on scene agents. Core sim transforms still own
      // entity positions; this only poses limbs presentation-side.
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
          // Use wall-clock animation phase so villagers/creatures animate live even outside AnimateWorkspace
          const phase = timeMs * 0.0045;
          if (grp.userData?.isGlb) {
            grp.position.y += Math.abs(Math.sin(phase)) * 0.04;
            grp.rotation.z = Math.sin(phase) * 0.025;
          } else {
            grp.rotation.z = Math.sin(phase) * 0.04;
            if (legL) legL.rotation.x = Math.sin(phase) * 0.55;
            if (legR) legR.rotation.x = Math.sin(phase + Math.PI) * 0.55;
            if (armL) armL.rotation.x = Math.sin(phase + Math.PI) * 0.45;
            if (armR) armR.rotation.x = Math.sin(phase) * 0.45;
            if (torso) torso.position.y = 1.05 + Math.abs(Math.sin(phase)) * 0.03;
          }
        } else {
          grp.rotation.z = 0;
          if (legL) legL.rotation.x = 0;
          if (legR) legR.rotation.x = 0;
          if (armL) armL.rotation.x = 0;
          if (armR) armR.rotation.x = 0;
          if (torso) torso.position.y = 1.05;
        }
      }

      // Sequencer tracks (Animate Bake): interpolated keyframe offsets
      // applied to agent groups (rotation.y swing / position.y bob).
      // Delta-applied per frame so core-synced transforms stay authoritative.
      {
        const tracks = stLoop.rigState.tracks ?? [];
        if (tracks.length > 0) {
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

      // Snapshot interpolation (Step 2b): interpolate entity transforms between
      // previous and current simulation snapshots for smooth 60Hz rendering.
      const now = timeMs;
      const lastTick = lastTickTimeRef.current;
      const tickInterval = tickIntervalRef.current;
      const alpha = tickInterval > 0 ? Math.min(1, Math.max(0, (now - lastTick) / tickInterval)) : 0;
      
      // Update interpolation factor when we receive a new simulation snapshot
      if (currEntityStateRef.current.size > 0 && now - lastTickTimeRef.current > tickInterval) {
        lastTickTimeRef.current = now;
      }

      ctx.entityMap.forEach((grp, id) => {
        // Never overwrite an entity while the user is actively dragging its gizmo!
        if (ctx.isDraggingGizmo && id === stLoop.world.selectedId) return;
        const prev = prevEntityStateRef.current.get(id);
        const curr = currEntityStateRef.current.get(id);
        if (prev && curr) {
          // Interpolate position
          const ix = prev.pos[0] + (curr.pos[0] - prev.pos[0]) * alpha;
          const iy = prev.pos[1] + (curr.pos[1] - prev.pos[1]) * alpha;
          const iz = prev.pos[2] + (curr.pos[2] - prev.pos[2]) * alpha;
          grp.position.set(ix, iy, iz);

          // Interpolate rotation (slerp for quaternions, lerp for euler)
          const rx = prev.rot[0] + (curr.rot[0] - prev.rot[0]) * alpha;
          const ry = prev.rot[1] + (curr.rot[1] - prev.rot[1]) * alpha;
          const rz = prev.rot[2] + (curr.rot[2] - prev.rot[2]) * alpha;
          grp.rotation.set(
            THREE.MathUtils.degToRad(rx),
            THREE.MathUtils.degToRad(ry),
            THREE.MathUtils.degToRad(rz)
          );

          // Interpolate scale (keep 1:1 SI meter scale for pre-normalized GLBs)
          if (grp.userData?.isGlb) {
            grp.scale.set(1, 1, 1);
          } else {
            const sx = prev.scale[0] + (curr.scale[0] - prev.scale[0]) * alpha;
            const sy = prev.scale[1] + (curr.scale[1] - prev.scale[1]) * alpha;
            const sz = prev.scale[2] + (curr.scale[2] - prev.scale[2]) * alpha;
            grp.scale.set(sx, sy, sz);
          }
        }
      });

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
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      transform.removeEventListener('dragging-changed', onDraggingChanged);

      entityMap.forEach((g) => disposeObject3D(g));
      entityMap.clear();
      terrainMesh.geometry.dispose();
      (terrainMesh.material as THREE.Material).dispose();
      waterMesh.geometry.dispose();
      (waterMesh.material as THREE.Material).dispose();
      grainGeo.dispose();
      grainMat.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      envRT.dispose();
      controls.dispose();
      transform.dispose();
      disableWebGpuOverlay();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      threeRef.current = null;
    };
  }, []);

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

    // Position & resize water plane to span full terrain + margin
    const wSpan = worldW + 24 * csM;
    const dSpan = worldD + 24 * csM;
    ctx.waterMesh.geometry.dispose();
    ctx.waterMesh.geometry = new THREE.PlaneGeometry(wSpan, dSpan);
    ctx.waterMesh.position.set(centerX, t.waterLevel, centerZ);

    if (t.hasTerrain && t.width > 1 && t.depth > 1) {
      const segW = t.width - 1;
      const segD = t.depth - 1;
      const geo = new THREE.PlaneGeometry(worldW, worldD, segW, segD);
      geo.rotateX(-Math.PI / 2);

      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(posAttr.count * 3);
      const tmpCol = new THREE.Color();

      for (let gz = 0; gz < t.depth; gz++) {
        for (let gx = 0; gx < t.width; gx++) {
          const idx = gz * t.width + gx;
          const h = t.heights[idx] ?? 0;
          posAttr.setY(idx, h);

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
            const matName = t.materials[idx] || 'Dirt';
            const matLower = matName.toLowerCase();
            if (h < t.waterLevel) {
              tmpCol.set('#163F5C'); // deep riverbed / harbor bay
            } else if (h < t.waterLevel + 0.9) {
              tmpCol.set('#8A7754'); // wet shoreline bank
            } else if (matLower.includes('path')) {
              tmpCol.set('#5E5040'); // warm packed earth / cobblestone village road
            } else if (matLower.includes('stone') || h > 19.5) {
              tmpCol.set(h > 28 ? '#6E7580' : '#565D68'); // slate hills / alpine ridges
            } else if (matLower.includes('sand')) {
              tmpCol.set('#A89164'); // dry riverbank sand
            } else if (matLower.includes('clay')) {
              tmpCol.set('#6E4F3A'); // terracotta loam
            } else if (matLower.includes('dirt')) {
              // Rich natural meadow grass in valley transitioning to upland heather
              const m = t.moisture[idx] ?? 0;
              const elevMix = Math.min(1, Math.max(0, (h - 14.5) / 5.0));
              const meadow = new THREE.Color(m > 0.25 ? '#2F5E28' : '#37692E');
              const upland = new THREE.Color('#4E5E35');
              tmpCol.copy(meadow).lerp(upland, elevMix);
              const jitter = Math.sin(gx * 0.37 + gz * 0.23) * 0.026;
              tmpCol.offsetHSL(0, 0, jitter);
            } else {
              tmpCol.set(getMaterialColorHex(matName, materialSpecs));
            }
          }
          colors[idx * 3] = tmpCol.r;
          colors[idx * 3 + 1] = tmpCol.g;
          colors[idx * 3 + 2] = tmpCol.b;
        }
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();

      ctx.terrainMesh.geometry.dispose();
      ctx.terrainMesh.geometry = geo;
      ctx.terrainMesh.position.set(centerX, 0, centerZ);
      const tMat = ctx.terrainMesh.material as THREE.MeshStandardMaterial;
      tMat.wireframe = viewMode === 'wireframe';
      tMat.roughness = shaderGraph.liveSyncToScene
        ? shaderGraph.roughness
        : viewMode === 'realistic' || displayFlags.realisticPbr
          ? 0.85
          : 0.92;
      tMat.metalness = shaderGraph.liveSyncToScene ? shaderGraph.metallic * 0.6 : 0.0;
      // Shader-graph GLSL (graph-compiled): moss + fresnel effects,
      // enabled by node presence in the graph.
      const tg = graphUniformsOf(tMat);
      if (tg) {
        const ids = shaderGraph.graphNodes ?? [];
        tg.uMossOn.value = shaderGraph.liveSyncToScene && ids.includes('moss') ? 1 : 0;
        tg.uMossBlend.value = shaderGraph.mossBlend;
        // Soil/grass never emits additive blue fresnel rim glow
        tg.uFresnelOn.value = 0;
        tg.uFresnel.value = shaderGraph.fresnel;
        tg.uMicroDetail.value = 1;
      }
      if (shaderGraph.liveSyncToScene) {
        // Moss/patina tint from graph mossBlend (multiplies vertex colors).
        const mb = Math.min(1, Math.max(0, shaderGraph.mossBlend));
        tMat.color.setRGB(1 - mb * 0.3, 1 - mb * 0.08, 1 - mb * 0.38);
      } else {
        tMat.color.setRGB(1, 1, 1);
      }
      tMat.needsUpdate = true;
    }

    // Apply live Shader Graph sync to water surface when enabled
    const wMat = ctx.waterMesh.material as THREE.MeshStandardMaterial;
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

    // Rebuild fixed 10m chunk grid overlay
    while (ctx.chunkGridGroup.children.length > 0) {
      const c = ctx.chunkGridGroup.children[0] as THREE.Line;
      c.geometry.dispose();
      (c.material as THREE.Material).dispose();
      ctx.chunkGridGroup.remove(c);
    }
    ctx.chunkGridGroup.visible = displayFlags.chunkGrid;
    ctx.activeChunkBox.visible = displayFlags.chunkGrid;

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

      // Snapshot interpolation: store current state before updating
      const curr = currEntityStateRef.current.get(ent.id);
      if (curr) {
        prevEntityStateRef.current.set(ent.id, { ...curr });
      }
      currEntityStateRef.current.set(ent.id, {
        pos: ent.position,
        rot: ent.rotation,
        scale: ent.scale,
      });

      const existing = ctx.entityMap.get(ent.id);
      if (existing) {
        ctx.scene.remove(existing);
        disposeObject3D(existing);
      }

      const ecx = Math.floor(ent.position[0] / CHUNK_SIZE_M);
      const ecz = Math.floor(ent.position[2] / CHUNK_SIZE_M);
      const isOutOfActiveChunk = ecx !== acx || ecz !== acz;
      const isSelectedNode = selectedIds.includes(ent.id) || ent.id === world.selectedId;
      const isLargeWorld = (world.terrain.cellSizeM || 1) > 1;
      const useProxy = !isLargeWorld && displayFlags.proxies && isOutOfActiveChunk && !isSelectedNode;

      const group = useProxy
        ? buildProxyMeshGroup(ent, materialSpecs, isWire)
        : buildEntityMeshGroup(ent, materialSpecs, isWire, rigState.bones);
      // Ground every GLB structure/prop/rock/plant/agent flush onto the terrain surface (1:1 SI meters)
      let posY = ent.position[1];
      if (world.terrain.hasTerrain && ent.placement !== 'Free') {
        const gY = sampleTerrainHeight(world.terrain, ent.position[0], ent.position[2]);
        if (group.userData?.isGlb && (ent.partKind === 'structure' || ent.partKind === 'prop' || ent.partKind === 'rock' || ent.partKind === 'plant' || ent.partKind === 'agent')) {
          posY = gY;
        } else if ((ent.partKind === 'plant' || ent.partKind === 'agent') && Math.abs(posY - gY) <= 1.5) {
          posY = gY;
        }
      }
      group.position.set(ent.position[0], posY, ent.position[2]);
      group.rotation.set(
        THREE.MathUtils.degToRad(ent.rotation[0]),
        THREE.MathUtils.degToRad(ent.rotation[1]),
        THREE.MathUtils.degToRad(ent.rotation[2])
      );
      // Pre-normalized CC0 GLB assets are already sized to exact 1:1 SI meters;
      // never multiply them by the Rust physics bounding-box parcel size!
      const effectiveScale: [number, number, number] = group.userData?.isGlb
        ? [1, 1, 1]
        : [ent.scale[0], ent.scale[1], ent.scale[2]];
      group.scale.set(effectiveScale[0], effectiveScale[1], effectiveScale[2]);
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
            if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = texMat;
          });
        }
      }
      ctx.scene.add(group);
      ctx.entityMap.set(ent.id, group);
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
    simTick,
    shaderGraph.entityMaterials,
    assetVersion,
    glbVersion,
  ]);

  // Bundled Quaternius CC0 GLBs load lazily via getBundledGlbClone() in meshFactory.ts
  // (shared geometries/materials, relative ./assets/3d/ URLs, zero loop).

  // Sync Sun, Shadows, Fog, Realistic Sky, Snap
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx) return;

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

    const realistic = viewMode === 'realistic' || displayFlags.realisticPbr;
    const isTwilight = autoSun && ((hod >= 5.2 && hod < 7.2) || (hod > 16.8 && hod <= 18.8));
    const isNight = autoSun && (hod < 5.2 || hod > 18.8);
    const skyColor = !realistic
      ? '#131922'
      : isNight
        ? '#162235'
        : isTwilight
          ? '#6f7e9c'
          : '#6b95be';
    const fogColor = !realistic
      ? '#131922'
      : isNight
        ? '#162235'
        : isTwilight
          ? '#c49d80'
          : '#8db3d6';
    ctx.scene.background = new THREE.Color(skyColor);
    ctx.scene.fog = displayFlags.fog
      ? new THREE.FogExp2(fogColor, isLargeWorld ? 0.000045 : (realistic ? 0.008 : 0.012))
      : null;
    ctx.dirLight.color.set(isNight ? '#9db8e0' : isTwilight ? '#e8b082' : '#fff1d9');
    ctx.hemiLight.intensity = isNight ? 0.35 : realistic ? 0.62 : 0.55;
    ctx.dirLight.intensity = isNight ? 0.55 : isTwilight ? 1.55 : realistic ? 1.85 : 1.75;

    ctx.transform.setTranslationSnap(settings.snapEnabled ? settings.snapStepM : null);
    ctx.transform.setRotationSnap(
      settings.snapEnabled ? THREE.MathUtils.degToRad(settings.angleSnapDeg) : null
    );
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

  // Focus selected entity (F key)
  useEffect(() => {
    if (cameraFocusSeq === 0) return;
    const ctx = threeRef.current;
    if (!ctx || !selectedEntity) return;
    const [x, y, z] = selectedEntity.position;
    ctx.controls.target.set(x, y + 0.8, z);
    ctx.perspCam.position.set(x + 6.5, y + 5.2, z + 7.2);
    ctx.controls.update();
  }, [cameraFocusSeq, selectedEntity]);

  const handleCompassSnap = (axis: 'x' | '-x' | 'y' | '-y' | 'z' | '-z') => {
    const ctx = threeRef.current;
    if (!ctx) return;
    const t = ctx.controls.target;
    const d = 16;
    if (axis === 'x') ctx.activeCam.position.set(t.x + d, t.y + 1, t.z);
    if (axis === '-x') ctx.activeCam.position.set(t.x - d, t.y + 1, t.z);
    if (axis === 'y') ctx.activeCam.position.set(t.x, t.y + d + 6, t.z + 0.05);
    if (axis === '-y') ctx.activeCam.position.set(t.x, t.y - d, t.z + 0.05);
    if (axis === 'z') ctx.activeCam.position.set(t.x, t.y + 1, t.z + d);
    if (axis === '-z') ctx.activeCam.position.set(t.x, t.y + 1, t.z - d);
    ctx.activeCam.lookAt(t);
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
      {/* Scene Tab Strip + Dock Collapse Controls */}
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

      {/* Godot-Style Mode-Grouped Transform & Terrain Toolbar */}
      <div className="flex items-center justify-between gap-gutter-xs border-b border-outline-variant bg-surface-container px-gutter-sm py-gutter-2xs">
        <div className="flex min-w-0 items-center gap-gutter-xs overflow-x-auto no-scrollbar">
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
            <div className="flex shrink-0 items-center gap-gutter-2xs">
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
              {([2, 4, 8] as const).map((rad) => (
                <button
                  key={rad}
                  type="button"
                  onClick={() => setBrushRadius(rad)}
                  className={`rounded-xs px-1 ${
                    Math.abs(brushRadius - rad) < 0.6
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
                setCustomTerrainW(world.terrain.width);
                setCustomTerrainD(world.terrain.depth);
                setShowExpandMenu((v) => !v);
              }}
              className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface hover:border-primary"
            >
              Terrain:{' '}
              {(world.terrain.cellSizeM || 1) > 1
                ? `${((world.terrain.width * (world.terrain.cellSizeM || 1)) / 1000).toFixed(1)}×${((world.terrain.depth * (world.terrain.cellSizeM || 1)) / 1000).toFixed(1)} km (${(((world.terrain.width * world.terrain.depth * (world.terrain.cellSizeM || 1) * (world.terrain.cellSizeM || 1)) / 1_000_000)).toFixed(0)} km²)`
                : `${world.terrain.width}×${world.terrain.depth}m`}
            </button>
            {showExpandMenu && (
              <div className="absolute right-0 top-full z-40 mt-9 flex w-64 flex-col gap-1.5 rounded-xs border border-primary/60 bg-surface-container-high p-gutter-sm font-mono text-mono-sm">
                <div className="flex items-center justify-between font-label text-label-sm text-primary">
                  <span>Expand Terrain Any Direction</span>
                  <button
                    type="button"
                    onClick={() => setShowExpandMenu(false)}
                    className="text-on-surface-variant hover:text-on-surface"
                  >
                    ×
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => expandTerrain('north', 10)}
                    className="rounded-xs bg-surface-container px-gutter-xs py-1 text-on-surface hover:bg-secondary-container"
                  >
                    +10m North (-Z)
                  </button>
                  <button
                    type="button"
                    onClick={() => expandTerrain('south', 10)}
                    className="rounded-xs bg-surface-container px-gutter-xs py-1 text-on-surface hover:bg-secondary-container"
                  >
                    +10m South (+Z)
                  </button>
                  <button
                    type="button"
                    onClick={() => expandTerrain('west', 10)}
                    className="rounded-xs bg-surface-container px-gutter-xs py-1 text-on-surface hover:bg-secondary-container"
                  >
                    +10m West (-X)
                  </button>
                  <button
                    type="button"
                    onClick={() => expandTerrain('east', 10)}
                    className="rounded-xs bg-surface-container px-gutter-xs py-1 text-on-surface hover:bg-secondary-container"
                  >
                    +10m East (+X)
                  </button>
                </div>
                <div className="flex items-center gap-1 pt-0.5">
                  <input
                    type="number"
                    min={10}
                    max={120}
                    value={customTerrainW}
                    onChange={(e) => setCustomTerrainW(Number(e.target.value))}
                    aria-label="Terrain Width"
                    className="w-14 rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-on-surface"
                  />
                  <span className="text-on-surface-variant">×</span>
                  <input
                    type="number"
                    min={10}
                    max={120}
                    value={customTerrainD}
                    onChange={(e) => setCustomTerrainD(Number(e.target.value))}
                    aria-label="Terrain Depth"
                    className="w-14 rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-on-surface"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      // Per-axis expand (audit): depth delta used to be ignored.
                      const dw = Math.round((customTerrainW - world.terrain.width) / 2);
                      const dd = Math.round((customTerrainD - world.terrain.depth) / 2);
                      if (dw >= 1) {
                        expandTerrain('east', dw);
                        expandTerrain('west', dw);
                      }
                      if (dd >= 1) {
                        expandTerrain('north', dd);
                        expandTerrain('south', dd);
                      }
                      setShowExpandMenu(false);
                    }}
                    className="flex-1 rounded-xs bg-primary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-primary-container"
                  >
                    Expand All
                  </button>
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
            Snap: {settings.snapStepM}m
          </button>
        </div>
      </div>

      {/* Viewport Display & Camera Bar */}
      <div className="relative flex flex-wrap items-center justify-between gap-x-gutter-sm gap-y-1 border-b border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-2xs">
        <div className="flex min-w-0 items-center gap-gutter-2xs">
          <span className="mr-gutter-2xs whitespace-nowrap font-label text-label-sm text-on-surface-variant">
            Display
          </span>
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setShowViewMenu((v) => !v)}
              title={viewModeLabel}
              className="max-w-[170px] truncate whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container-highest px-gutter-xs py-gutter-2xs font-label text-label-sm text-primary hover:border-primary"
            >
              View: {viewModeLabel}
            </button>
            {showViewMenu && (
              <div className="absolute left-0 top-full z-30 mt-1 flex w-44 flex-col rounded-xs border border-primary/60 bg-surface-container-high py-gutter-2xs font-label text-label-sm">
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
                      mode === 'realistic' ? 'text-primary' : 'text-on-surface'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-gutter-2xs">
            <button
              type="button"
              onClick={() => void toggleRendererBackend()}
              disabled={!webgpuSupported && rendererBackend !== 'webgpu'}
              title={
                rendererNote ??
                (webgpuSupported
                  ? 'Switch between Three.js WebGLRenderer and WebGPURenderer'
                  : 'No WebGPU adapter exposed on this device — running WebGLRenderer')
              }
              className={`shrink-0 whitespace-nowrap rounded-xs border px-gutter-xs py-gutter-2xs font-label text-label-sm ${
                rendererBackend === 'webgpu'
                  ? 'border-primary/60 bg-surface-container-highest text-primary'
                  : webgpuSupported
                    ? 'border-outline-variant bg-surface-container text-on-surface-variant hover:border-primary hover:text-primary'
                    : 'cursor-not-allowed border-outline-variant bg-surface-container text-on-surface-variant/60'
              }`}
            >
              Renderer: {rendererBackend === 'webgpu' ? 'WebGPU' : 'WebGL'}
            </button>

            <button
              type="button"
              onClick={() => {
                toggleDisplayFlag('realisticPbr');
                setViewMode(displayFlags.realisticPbr ? 'lit' : 'realistic');
              }}
              className={`shrink-0 whitespace-nowrap rounded-xs border px-gutter-xs py-gutter-2xs font-label text-label-sm ${
                displayFlags.realisticPbr || viewMode === 'realistic'
                  ? 'border-primary/60 bg-surface-container-highest text-primary'
                  : 'border-outline-variant bg-surface-container text-on-surface-variant hover:border-primary hover:text-primary'
              }`}
            >
              Realistic PBR
            </button>

            {(
              [
                ['sun', 'Sun'],
                ['shadows', 'Shadows'],
                ['fog', 'Fog'],
                ['chunkGrid', 'Chunk Grid'],
                ['water', 'Water'],
                ['proxies', 'Proxies'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => toggleDisplayFlag(key)}
                className={`shrink-0 whitespace-nowrap rounded-xs border px-gutter-xs py-gutter-2xs font-label text-label-sm ${
                  displayFlags[key]
                    ? 'border-outline-variant bg-surface-container-highest text-on-surface'
                    : 'border-outline-variant bg-surface-container text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-gutter-xs">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowSunPopover((v) => !v)}
              className="shrink-0 whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Day {worldTime.day} · {formatClock(worldTime.hourOfDay)} ({Math.round(worldTime.dayLengthIrlSec / 60)}m)
            </button>
            {showSunPopover && (
              <div className="absolute right-0 top-full z-30 mt-1 flex w-60 flex-col gap-gutter-xs rounded-xs border border-primary/60 bg-surface-container-high p-gutter-sm font-mono text-mono-sm">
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
          {!panePreset && (
            <div className="flex shrink-0 items-center gap-gutter-2xs">
              <button
                type="button"
                title="Multi-viewport: split the editor into two viewports"
                onClick={() => setDisplayFlags((f: any) => ({ ...f, splitView: !f.splitView }))}
                className={`shrink-0 whitespace-nowrap px-gutter-xs py-gutter-2xs rounded-xs border font-label text-label-sm ${
                  displayFlags.splitView
                    ? 'bg-secondary-container border-primary/50 text-on-secondary-container'
                    : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Split View
              </button>
              <button
                type="button"
                title="Post-processing bloom (Perspective panes; off = low-end safe)"
                onClick={() => setDisplayFlags((f: any) => ({ ...f, postBloom: !f.postBloom }))}
                className={`shrink-0 whitespace-nowrap px-gutter-xs py-gutter-2xs rounded-xs border font-label text-label-sm ${
                  displayFlags.postBloom
                    ? 'bg-secondary-container border-primary/50 text-on-secondary-container'
                    : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Bloom
              </button>
              {displayFlags.splitView && (
                <button
                  type="button"
                  title="Second pane camera (2D Top = orthographic top-down, rotation locked)"
                  onClick={() =>
                    setDisplayFlags((f: any) => {
                      const order = ['2dTop', 'top', 'front', 'side'] as const;
                      const cur = f.secondView ?? '2dTop';
                      const next = order[(order.indexOf(cur) + 1) % order.length];
                      return { ...f, secondView: next };
                    })
                  }
                  className="shrink-0 whitespace-nowrap px-gutter-xs py-gutter-2xs rounded-xs border border-outline-variant bg-surface-container-lowest font-label text-label-sm text-on-surface-variant hover:text-on-surface"
                >
                  Pane 2: {(displayFlags.secondView ?? '2dTop') === '2dTop' ? '2D Top' : (displayFlags.secondView ?? '').charAt(0).toUpperCase() + (displayFlags.secondView ?? '').slice(1)}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 3D RENDERED VIEWPORT */}
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-surface-container-lowest">
        <div ref={mountRef} className="h-full w-full min-w-0 overflow-hidden" />

        {paneLabel && (
          <div className="pointer-events-none absolute left-1/2 top-2 z-20 -translate-x-1/2 rounded-xs border border-primary/60 bg-surface-dim/90 px-gutter-sm py-gutter-2xs font-mono text-mono-sm text-primary">
            {paneLabel}
          </div>
        )}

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

        {/* Top-Right Orientation Axis Gizmo */}
        <div className="pointer-events-none absolute right-3 top-3 z-20">
          <OrientationCompass quaternion={camQuat} onSnapAxis={handleCompassSnap} />
        </div>

        {/* Metric scale bar (bottom-center): world units are metres. */}
        <div className="pointer-events-none absolute bottom-2 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-0.5 rounded-xs border border-outline-variant bg-surface-dim/85 px-gutter-sm py-gutter-2xs font-mono text-mono-sm text-on-surface">
          <div className="relative h-1.5 border-t-2 border-on-surface" style={{ width: scaleBar.px }}>
            <span className="absolute left-0 top-0 h-1.5 border-l-2 border-on-surface" />
            <span className="absolute right-0 top-0 h-1.5 border-r-2 border-on-surface" />
          </div>
          <span className="tabular-nums text-on-surface-variant">{scaleBar.label}</span>
        </div>

        {/* Bottom-Left HUD */}
        <div className="pointer-events-none absolute bottom-2 left-2 z-20 flex items-center gap-gutter-sm rounded-xs border border-outline-variant bg-surface-dim/85 px-gutter-sm py-gutter-2xs font-mono text-mono-sm">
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

