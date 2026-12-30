import { playPop, playThud, playChime, playBuzz } from '../utils/sfx';
import { detectSkeletonType } from '../utils/skeletonPresets';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CHUNK_SIZE_M,
  DEFAULT_MATERIAL_SPECS,
  MaterialSpec,
  buildPaletteFromSchemas,
  computeChunkTelemetry,
  computeConservationTotals,
  computeEntityExposure,
  getCoastalHeight,
  makeBlankWorldSnapshot,
  sampleTerrainHeight,
} from '../data/initialWorld';
import { getTemplateById } from '../data/projectTemplates';
import {
  ActiveTool,
  AgentProposal,
  AssemblyPart,
  AssetRegistryItem,
  CameraPreset,
  CausalEvent,
  ChunkTelemetry,
  DisplayFlags,
  EditorToolMode,
  EmergentDiscovery,
  EngineModules,
  EngineSettings,
  EntityNode,
  PaletteItem,
  PartKind,
  ParticleSyncState,
  PluginManifest,
  RigBone,
  RigClip,
  RigState,
  RuntimeMetrics,
  SceneTab,
  ShaderGraphState,
  SimState,
  SpatialAudioWeatherState,
  TerrainBrush,
  TerrainState,
  TransactionRecord,
  ViewMode,
  VirtualFile,
  WorkspaceId,
  WorldTimeState,
  WorldSnapshot,
} from '../types/niu';
import {
  parseAndCacheMeshAsset,
  convertMeshFileToGltfJson,
  registerScannedFallbackMesh,
} from '../utils/assetGeometryCache';
import { createBridge, type NiuBridge } from '../bridge/niuBridge';
import type { EntitySnapshot as CoreEntitySnapshot, TerrainCellSnapshot } from '../bridge/protocol';

export interface OutputLogEntry {
  id: string;
  time: string;
  source: string;
  message: string;
  level: 'info' | 'warn' | 'error' | 'success';
}

export interface CorePluginInfo {
  name: string;
  version: string;
  description: string;
  commands: string[];
  enabled?: boolean;
}

export interface CoreEventItem {
  id: number;
  tick: number;
  kind: string;
  text: string;
  actors: number[];
  cause?: number | null;
}

export interface ElectronAssetEntry {
  name: string;
  path: string;
  size: number;
  guid?: string;
  scale?: number;
  register?: boolean;
  /** Basenames of external files this asset references (glTF buffers/images, OBJ mtllib). */
  deps?: string[];
  /** PNG data URL from the shell's thumbnail store, when captured. */
  thumb?: string;
}

export interface BridgeStatus {
  mode: 'Mock Preview' | 'Embedded Core';
  endpoint: string;
  lastProbeAt: string | null;
  lastError: string | null;
  commandsSent: number;
}

export interface ToastNotice {
  id: string;
  message: string;
  level: 'info' | 'success' | 'warn' | 'error';
}

function cloneSnapshot(snap: WorldSnapshot): WorldSnapshot {
  return {
    selectedId: snap.selectedId,
    selectedIds: snap.selectedIds ? [...snap.selectedIds] : [snap.selectedId],
    activeChunk: [snap.activeChunk[0], snap.activeChunk[1]],
    entities: snap.entities.map((e) => ({
      ...e,
      position: [...e.position] as [number, number, number],
      rotation: [...e.rotation] as [number, number, number],
      scale: [...e.scale] as [number, number, number],
      components: [...e.components],
      groups: [...e.groups],
      colonization: e.colonization ? { ...e.colonization } : null,
      replacementHistory: e.replacementHistory ? [...e.replacementHistory] : undefined,
      assemblyParts: e.assemblyParts ? e.assemblyParts.map((p) => ({ ...p })) : undefined,
    })),
    terrain: {
      ...snap.terrain,
      heights: [...snap.terrain.heights],
      materials: [...snap.terrain.materials],
      moisture: [...snap.terrain.moisture],
      heat: [...snap.terrain.heat],
      pollution: [...snap.terrain.pollution],
    },
  };
}

/** Map Rust `scene` entities (protocol.ts) into renderer nodes. Presentation only:
 *  fields the core does not send yet (material, condition, aging) stay at neutral
 *  defaults instead of being invented in TypeScript. */
function protocolEntitiesToNodes(entities: CoreEntitySnapshot[]): EntityNode[] {
  return entities.map((e) => ({
    id: e.id,
    name: e.name,
    assetId: e.entity_type,
    nodeType: e.entity_type,
    sourcePath: e.model_path || '',
    parentId: e.parent_id && e.parent_id !== '0' ? e.parent_id : 'root_main',
    position: [e.position[0], e.position[1], e.position[2]],
    rotation: [e.rotation[0], e.rotation[1], e.rotation[2]],
    scale: [e.scale[0], e.scale[1], e.scale[2]],
    visible: e.visible ?? true,
    material: e.material_name || '',
    condition:
      e.condition !== undefined
        ? Math.round(e.condition)
        : e.health !== undefined
          ? Math.round(e.health)
          : 100,
    health: e.health,
    age: e.age,
    job: e.job,
    activity: e.activity,
    disabilities: e.disabilities ? [...e.disabilities] : undefined,
    heldItem: e.held_item ?? '',
    faction: e.faction ?? '',
    socialClass: e.social_class ?? '',
    wanted: Boolean(e.wanted),
    thought: e.thought || '',
    rustFrac: e.rust ?? 0,
    tempK: e.temp_k ?? 298.15,
    years: 0,
    sunUv: e.sun_dose ?? 0,
    hydration: e.wetness ?? 0,
    saltMolKg: 0,
    provenance: 'Derived',
    placement: 'Fixed',
    components: e.components ? [...e.components] : [],
    groups: [],
    colonization:
      (e.moss ?? 0) > 0.02
        ? { organism: 'Moss', percent: Math.round((e.moss ?? 0) * 100) }
        : (e.fungi ?? 0) > 0.02
          ? { organism: 'Fungi', percent: Math.round((e.fungi ?? 0) * 100) }
          : null,
    partKind:
      e.entity_type === 'agent'
        ? 'agent'
        : e.entity_type === 'organism'
          ? 'plant'
          : e.entity_type === 'structure' || e.entity_type === 'market'
            ? 'structure'
            : e.entity_type === 'terrain'
              ? 'terrain'
              : e.entity_type === 'grain_pile'
                ? 'rock'
                : 'prop',
    massKg: e.mass ?? 0,
    organismSpecies: e.organism_species,
    organismAge: e.organism_age,
    sizeMul: e.size_mul,
    orgHeightM: e.org_height_m,
    orgCrownM: e.org_crown_m,
    orgBranches: e.org_branches,
    orgUrge: e.org_urge,
    orgUrgeKind: e.org_urge_kind,
    orgSick: e.org_sick,
    orgEnvWater: e.org_env_water,
    orgEnvTempC: e.org_env_temp_c,
    orgEnvPollution: e.org_env_pollution,
    orgEnvPh: e.org_env_ph,
  }));
}

function nowTime(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export function computeDeterministicHash(
  snapshot: WorldSnapshot,
  tick: number,
  seed: number
): string {
  let h = (2166136261 ^ seed ^ tick) >>> 0;
  for (const e of snapshot.entities) {
    for (let i = 0; i < e.id.length; i++) {
      h = Math.imul(h ^ e.id.charCodeAt(i), 16777619) >>> 0;
    }
    const nums = [
      e.position[0],
      e.position[1],
      e.position[2],
      e.condition,
      e.massKg,
    ];
    for (const n of nums) {
      const q = Math.round(n * 100);
      h = Math.imul(h ^ q, 16777619) >>> 0;
    }
  }
  const len = Math.min(snapshot.terrain.heights.length, 400);
  for (let i = 0; i < len; i += 3) {
    const q = Math.round(snapshot.terrain.heights[i] * 100);
    h = Math.imul(h ^ q, 16777619) >>> 0;
  }
  return `0x${h.toString(16).padStart(8, '0').toUpperCase()}`;
}

interface NiuEngineContextValue {
  // Workspace & Chrome
  activeWorkspace: WorkspaceId;
  setActiveWorkspace: (ws: WorkspaceId) => void;
  toolMode: EditorToolMode;
  setToolMode: (m: EditorToolMode) => void;
  activeTool: ActiveTool;
  setActiveTool: (t: ActiveTool) => void;
  viewMode: ViewMode;
  setViewMode: (v: ViewMode) => void;
  cameraPreset: CameraPreset;
  setCameraPreset: (p: CameraPreset) => void;
  cameraFocusSeq: number;
  triggerFocusSelected: () => void;
  brushRadius: number;
  setBrushRadius: (r: number) => void;
  brushStrength: number;
  setBrushStrength: (s: number) => void;
  paintMaterial: string;
  setPaintMaterial: (m: string) => void;
  armedPaletteId: string | null;
  setArmedPaletteId: (id: string | null) => void;

  // Modals & Docks
  showWorkshopModal: boolean;
  setShowWorkshopModal: (v: boolean) => void;
  showRoadmapModal: boolean;
  setShowRoadmapModal: (v: boolean) => void;
  showNewProjectModal: boolean;
  setShowNewProjectModal: React.Dispatch<React.SetStateAction<boolean>>;

  // Scene Tabs & Authoritative World
  sceneTabs: SceneTab[];
  activeTabId: string;
  activeTab: SceneTab;
  world: WorldSnapshot;
  selectedEntity: EntityNode | null;
  selectedIds: string[];
  activeChunkTelemetry: ChunkTelemetry;
  runtimeMetrics: RuntimeMetrics;
  switchSceneTab: (tabId: string) => void;
  createBlankSceneTab: () => void;
  createNewProject: (templateId: string) => void;
  closeSceneTab: (tabId: string) => void;
  selectEntity: (id: string, additive?: boolean) => void;

  // Undo / Redo & History
  undoStack: TransactionRecord[];
  redoStack: TransactionRecord[];
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  commitWorldEdit: (
    label: string,
    cliCommand: string,
    mutator: (draft: WorldSnapshot) => void
  ) => void;

  // Entity Operations
  spawnEntity: (
    kind: PartKind,
    name?: string,
    coords?: [number, number],
    options?: {
      assetId?: string;
      material?: string;
      massKg?: number;
      assemblyParts?: AssemblyPart[];
      components?: string[];
      sourcePath?: string;
    }
  ) => EntityNode;
  duplicateEntity: (id: string) => void;
  deleteEntity: (id: string) => void;
  reparentEntity: (id: string, newParentId: string) => void;
  updateEntity: (
    id: string,
    patch: Partial<EntityNode>,
    label?: string,
    cliCommand?: string
  ) => void;
  toggleEntityVisibility: (id: string) => void;
  addEntityComponent: (id: string, component: string) => void;
  removeEntityComponent: (id: string, component: string) => void;
  removeEntityColonization: (id: string) => void;
  applyMaterialExposure: (
    id: string,
    material: string,
    years: number,
    sunUv: number,
    hydration: number,
    saltMolKg: number
  ) => void;
  setActiveChunk: (cx: number, cz: number) => void;

  // Terrain Editing & Expansion
  beginTerrainStroke: (label: string) => void;
  paintOrSculptTerrainAt: (
    brush: TerrainBrush,
    wx: number,
    wz: number,
    radius: number,
    strength: number,
    paintMat?: string
  ) => void;
  endTerrainStroke: (cliCommand: string) => void;
  expandTerrain: (
    direction: 'north' | 'south' | 'east' | 'west' | 'all',
    cells: number
  ) => void;
  resizeTerrainMeters: (widthM: number, depthM: number) => Promise<void>;
  toggleTerrainMesh: (enabled: boolean) => void;
  toggleWaterPlane: (enabled: boolean) => void;

  // Simulation
  simState: SimState;
  simTick: number;
  simTimeSec: number;
  simSpeedScale: number;
  setSimSpeedScale: (scale: number) => void;
  ualPreview: {
    clip: string | null;
    paused: boolean;
    speed: number;
    scrub: number | null;
    targetMode: 'all' | 'selected';
  };
  setUalPreview: React.Dispatch<
    React.SetStateAction<{
      clip: string | null;
      paused: boolean;
      speed: number;
      scrub: number | null;
      targetMode: 'all' | 'selected';
    }>
  >;
  visualScriptGraph: unknown;
  setVisualScriptGraph: React.Dispatch<React.SetStateAction<unknown>>;
  particleEmitLive: boolean;
  setParticleEmitLive: (on: boolean) => void;
  worldTime: WorldTimeState;
  fpsEstimate: number;
  startSim: () => void;
  pauseSim: () => void;
  stopSim: () => void;
  stepSimTicks: (ticks?: number) => void;

  // Schemas, Palette, Filesystem, Assets, Plugins, AI Bridge
  materialSpecs: MaterialSpec[];
  paletteItems: PaletteItem[];
  virtualFiles: VirtualFile[];
  selectedFileId: string;
  setSelectedFileId: (id: string) => void;
  inspectFileInDock: boolean;
  setInspectFileInDock: (v: boolean) => void;
  updateVirtualFileContent: (id: string, content: string) => { ok: boolean; error?: string };
  createVirtualFile: (folder: string, name: string, kind: VirtualFile['kind']) => void;
  renameVirtualFile: (id: string, newName: string) => void;
  duplicateVirtualFile: (id: string) => void;

  assets: AssetRegistryItem[];
  importLocalAssetFiles: (files: FileList) => Promise<void>;
  replacePlaceholderAsset: (assetId: string, newSourcePath: string, newLabel: string) => void;

  plugins: PluginManifest[];
  togglePlugin: (id: string) => void;
  installPluginManifest: (rawJson: string) => { ok: boolean; error?: string };
  removePlugin: (id: string) => void;

  agentProposals: AgentProposal[];
  applyAgentProposal: (proposalId: string) => void;
  rejectAgentProposal: (proposalId: string) => void;
  applyBatchMacro: (macroKind: 'moss_timber' | 'salt_expose_all' | 'ground_all_props') => void;
  executeCliCommand: (rawCmd: string) => { ok: boolean; output: string };
  // Raw editor-command runner: in Electron mode sends each command to
  // the Rust core verbatim (no local dispatch), then re-pulls the scene
  // once. In mock preview it falls back to executeCliCommand per command.
  runBridgeCommands: (
    commands: string[]
  ) => Promise<Array<{ command: string; ok: boolean; output: string }>>;
  defineCoreScript: (name: string, lines: string[]) => Promise<boolean>;

  // Engine Settings, Display, Shaders, Rig, Logs
  settings: EngineSettings;
  updateSettings: (patch: Partial<EngineSettings>) => void;
  displayFlags: DisplayFlags;
  setDisplayFlags: React.Dispatch<React.SetStateAction<DisplayFlags>>;
  toggleDisplayFlag: (key: keyof DisplayFlags) => void;
  modules: EngineModules;
  toggleModule: (key: keyof EngineModules) => void;
  shaderGraph: ShaderGraphState;
  setShaderGraph: React.Dispatch<React.SetStateAction<ShaderGraphState>>;
  rigState: RigState;
  setRigState: React.Dispatch<React.SetStateAction<RigState>>;
  addRigBone: (parentBoneId: string, customName?: string) => RigBone | null;
  removeRigBone: (boneId: string) => void;
  updateRigBone: (boneId: string, patch: Partial<RigBone>) => void;
  addRigClip: (customName?: string) => void;
  removeRigClip: (clipId: string) => void;
  resetRigToHumanoid: () => void;
  resetCoreViaBridge: () => Promise<boolean>;
  particleSync: ParticleSyncState;
  setParticleSync: React.Dispatch<React.SetStateAction<ParticleSyncState>>;
  audioWeather: SpatialAudioWeatherState;
  setAudioWeather: React.Dispatch<React.SetStateAction<SpatialAudioWeatherState>>;
  applyWeatherScrub: (yearsDelta: number, tideOffsetM: number) => void;
  causalEvents: CausalEvent[];
  discoveries: EmergentDiscovery[];
  addSimulatedDiscovery: () => void;
  promoteDiscovery: (id: string) => void;

  // Save / Load / Snapshot / Bridge
  setVirtualFiles: React.Dispatch<React.SetStateAction<VirtualFile[]>>;
  exportProjectViaBridge: () => Promise<void>;
  importProjectViaBridge: () => Promise<void>;
  exportGameViaBridge: () => Promise<void>;
  exportRustSceneSnapshot: () => string;
  importRustSceneSnapshot: (raw: string) => { ok: boolean; error?: string };
  saveSceneViaBridge: () => Promise<void>;
  openSceneViaBridge: () => Promise<void>;
  loadScenarioViaBridge: (name: 'village' | 'big_village' | 'minimal' | 'empty') => Promise<void>;
  fetchCoreEvents: (limit?: number) => Promise<CoreEventItem[]>;
  refreshCorePlugins: () => Promise<void>;
  installPluginViaElectron: () => Promise<{ ok: boolean; name?: string; error?: string }>;
  saveAssetBytesViaElectron: (
    name: string,
    bytes: ArrayBuffer
  ) => Promise<{ ok: boolean; path?: string; name?: string; error?: string }>;
  listElectronAssets: () => Promise<ElectronAssetEntry[]>;
  setElectronAssetSettings: (name: string, patch: { scale?: number; register?: boolean }) => Promise<{ ok: boolean; guid?: string; scale?: number; register?: boolean; error?: string }>;
  saveElectronThumb: (guid: string, dataUrl: string) => Promise<{ ok: boolean; thumb?: string; error?: string }>;
  hasAutosaveRecovery: boolean;
  recoverAutosave: () => void;
  recoverAutosaveViaBridge: () => Promise<{ ok: boolean; error?: string }>;
  discardAutosave: () => void;
  deterministicHash: string;
  bridgeStatus: BridgeStatus;
  /** Game-only player mode (shell NIU_PLAYER=1 / --player): App renders
   *  the viewport + transport only and auto-plays the bundled scene. */
  playerMode: boolean;
  corePlugins: CorePluginInfo[];
  probeLocalBridge: () => Promise<void>;
  pullBridgeSnapshot: () => Promise<void>;

  outputLogs: OutputLogEntry[];
  appendLog: (source: string, message: string, level?: OutputLogEntry['level']) => void;
  toasts: ToastNotice[];
  notify: (message: string, level?: ToastNotice['level']) => void;
}

const NiuEngineContext = createContext<NiuEngineContextValue | null>(null);

export function NiuEngineProvider({ children }: { children: React.ReactNode }) {
  // Boot-time Electron detection (same signal createBridge uses): in
  // Electron the Rust core is authoritative, so demo/preview registries
  // start empty instead of masquerading as project data. Browser/mock
  // mode keeps the labelled preview datasets.
  const bootIsElectron =
    typeof window !== 'undefined' && !!(window as unknown as { niu?: unknown }).niu;

  const initialTab: SceneTab = useMemo(
    () => ({
      id: 'tab_untitled',
      name: 'untitled.niu',
      path: 'res://scenes/untitled.niu',
      dirty: false,
      snapshot: makeBlankWorldSnapshot(),
    }),
    []
  );

  const [sceneTabs, setSceneTabs] = useState<SceneTab[]>([initialTab]);
  const [activeTabId, setActiveTabId] = useState<string>('tab_untitled');
  const [undoStack, setUndoStack] = useState<TransactionRecord[]>([]);
  const [redoStack, setRedoStack] = useState<TransactionRecord[]>([]);

  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>('3d');
  const [toolMode, setToolMode] = useState<EditorToolMode>('objects');
  const [activeTool, setActiveTool] = useState<ActiveTool>('Select');
  const [viewMode, setViewMode] = useState<ViewMode>('realistic');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('Perspective');
  const [cameraFocusSeq, setCameraFocusSeq] = useState(0);
  const [brushRadius, setBrushRadius] = useState(2.5);
  const [brushStrength, setBrushStrength] = useState(0.28);
  const [paintMaterial, setPaintMaterial] = useState('Sand');
  const [armedPaletteId, setArmedPaletteId] = useState<string | null>(null);

  const [showWorkshopModal, setShowWorkshopModal] = useState(false);
  const [showRoadmapModal, setShowRoadmapModal] = useState(false);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);

  const [simState, setSimState] = useState<SimState>('stopped');
  const [simTick, setSimTick] = useState(0);
  const [simTimeSec, setSimTimeSec] = useState(0);
  const [worldTime, setWorldTime] = useState<WorldTimeState>({
    day: 1,
    hourOfDay: 8.0,
    ticksPerDay: 7200,
    dayLengthIrlSec: 1800,
  });

  const [virtualFiles, setVirtualFiles] = useState<VirtualFile[]>([]);
  const [selectedFileId, setSelectedFileId] = useState<string>('vf_materials');
  const [inspectFileInDock, setInspectFileInDock] = useState(false);

  const [assets, setAssets] = useState<AssetRegistryItem[]>(() => {
    try {
      const raw = localStorage.getItem('niu-assets-v1');
      if (raw) {
        const parsed = JSON.parse(raw) as AssetRegistryItem[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {
      /* storage unavailable */
    }
    return [];
  });
  useEffect(() => {
    try {
      if (assets.length) localStorage.setItem('niu-assets-v1', JSON.stringify(assets));
    } catch {
      /* storage unavailable */
    }
  }, [assets]);
  const [plugins, setPlugins] = useState<PluginManifest[]>([]);
  const [agentProposals, setAgentProposals] = useState<AgentProposal[]>([]);

  const [settings, setSettings] = useState<EngineSettings>(() => {
    const defaults: EngineSettings = {
      deviceTier: 'standard',
      granularBackend: 'rigid_only',
      renderLodBias: 1.0,
      simCadenceMs: 33.3,
      headlessSim: false,
      sunAzimuthDeg: 42,
      sunElevationDeg: 54,
      ambientSaltMolKg: 0.58,
      splitMixSeed: 4291337,
      undoCap: 50,
      autosaveSec: 30,
      demStepSize: 0.0005,
      snapEnabled: false,
      snapStepM: 0.5,
      angleSnapDeg: 15,
      mouseSensitivity: 0.45,
      zoomSensitivity: 0.65,
      panSensitivity: 0.65,
      flySpeed: 0.8,
      shadowMapSize: 1024,
      maxTextureSize: 2048,
      maxGrains: 4096,
      maxParticles: 1024,
      bloomEnabled: false,
    };
    try {
      const raw = localStorage.getItem('niu-settings-v1');
      if (raw) return { ...defaults, ...(JSON.parse(raw) as Partial<EngineSettings>) };
    } catch {
      /* storage unavailable — defaults */
    }
    return defaults;
  });

  // Settings persist locally across reloads (editor prefs, audit B9).
  useEffect(() => {
    try {
      localStorage.setItem('niu-settings-v1', JSON.stringify(settings));
    } catch {
      /* storage unavailable */
    }
  }, [settings]);

  const [playerMode, setPlayerMode] = useState(false);
  useEffect(() => {
    const api = (window as unknown as { niu?: { playerMode?: () => Promise<boolean> } }).niu;
    api?.playerMode?.().then((v) => setPlayerMode(v === true)).catch(() => undefined);
  }, []);
  const [displayFlags, setDisplayFlags] = useState<DisplayFlags>({
    sun: true,
    shadows: true,
    fog: true,
    chunkGrid: false,
    water: true,
    proxies: false,
    realisticPbr: true,
    splitView: false,
    secondView: '2dTop',
    godRays: true,
    interiorWindows: true,
    contactAo: true,
    snowMode: false,
    occlusionCulling: true,
    skelHumans: true,
    skelLivestock: true,
    skelWildlife: true,
    skelSmallAnimals: false,
    skelSelectedOnly: false,
    skelOverrides: {},
  });

  const [modules, setModules] = useState<EngineModules>({
    terrain: true,
    pbr: true,
    physics: true,
    npc: true,
    openworld: true,
  });

  const [shaderGraph, setShaderGraph] = useState<ShaderGraphState>({
    activePreset: 'wood',
    roughness: 0.72,
    mossBlend: 0.22,
    fresnel: 0.45,
    metallic: 0.06,
    uvScale: 2.0,
    liveSyncToScene: false,
    graphNodes: ['uv', 'albedo', 'moss', 'fresnel', 'out'],
    entityMaterials: {},
  });

  const [rigState, setRigState] = useState<RigState>({
    skeletonType: 'humanoid',
    selectedBone: 'bone_07',
    activeClip: 'walk',
    time: 1.2,
    playing: true,
    kp: 140,
    kd: 18.5,
    softTissuePreset: 'pouch',
    softRigidity: 0.48,
    softDamping: 0.45,
    softMass: 1.8,
    softSquash: 0.65,
    onionSkin: false,
    impulseForce: 45,
    keyframes: [0.0, 0.45, 0.9, 1.2, 1.75, 2.4, 3.1, 3.7],
    boneKeyframes: {},
    impulseKick: 0,
    tracks: [],
    animTransitions: [],
    animParams: { speed: 1 },
    xfadeMs: 250,
    xfadeFromTracks: null,
    clips: [
      { id: 'idle', name: 'Idle (subtle)', tag: 'FK', durationSec: 7.0 },
      { id: 'idle_restless', name: 'Idle (restless)', tag: 'FK', durationSec: 7.0 },
      { id: 'walk', name: 'Walk', tag: 'FK', durationSec: 4.0 },
      { id: 'walk_woman', name: 'Walk (female)', tag: 'FK', durationSec: 4.0 },
      { id: 'run', name: 'Jog', tag: 'FK', durationSec: 3.0 },
      { id: 'sprint', name: 'Sprint', tag: 'FK', durationSec: 0.7 },
      { id: 'jump', name: 'Jump', tag: 'FK', durationSec: 2.5 },
      { id: 'wave', name: 'Wave', tag: 'FK', durationSec: 3.0 },
      { id: 'punch', name: 'Hook', tag: 'FK', durationSec: 2.0 },
      { id: 'punch_b', name: 'Jab', tag: 'FK', durationSec: 2.0 },
      { id: 'one_two', name: 'One-two combo', tag: 'FK', durationSec: 4.5 },
      { id: 'kick', name: 'Kick', tag: 'FK', durationSec: 2.0 },
      { id: 'dance', name: 'Dance', tag: 'FK', durationSec: 5.0 },
      { id: 'robot_dance', name: 'Robot dance', tag: 'FK', durationSec: 6.0 },
      { id: 'sit', name: 'Sit down', tag: 'FK', durationSec: 3.0 },
      { id: 'sneak', name: 'Sneaky walk', tag: 'FK', durationSec: 4.0 },
      { id: 'sneak_b', name: 'Sneak (take B)', tag: 'FK', durationSec: 4.0 },
      { id: 'crouch_sneak', name: 'Crouch sneak', tag: 'FK', durationSec: 4.0 },
      { id: 'zombie_walk', name: 'Zombie walk', tag: 'FK', durationSec: 4.4 },
      { id: 'strafe_left', name: 'Strafe left', tag: 'FK', durationSec: 3.0 },
      { id: 'strafe_right', name: 'Strafe right', tag: 'FK', durationSec: 3.0 },
      { id: 'death', name: 'Death', tag: 'FK', durationSec: 3.0 },
      { id: 'death_b', name: 'Death (take B)', tag: 'FK', durationSec: 3.0 },
      { id: 'death_2', name: 'Death 2', tag: 'FK', durationSec: 4.0 },
      { id: 'death_2_b', name: 'Death 2 (take B)', tag: 'FK', durationSec: 4.0 },
      { id: 'hit_react', name: 'Hit react', tag: 'FK', durationSec: 2.0 },
      { id: 'cheer', name: 'Cheer', tag: 'FK', durationSec: 3.0 },
      { id: 'roll', name: 'Roll', tag: 'FK', durationSec: 3.0 },
      { id: 'fight_stance', name: 'Fighting stance', tag: 'FK', durationSec: 4.0 },
      { id: 'punch_combo', name: 'Punch combo', tag: 'FK', durationSec: 3.0 },
    ],
    bones: [
      {
        id: 'bone_00',
        name: 'Pelvis',
        parentId: null,
        muscleGroup: 'Core / Lumbar Stabilizer',
        kp: 220,
        kd: 28,
        maxTorque: 340,
        rot: [0, 0, 0],
        limitLabel: 'Root 6-DOF Free',
        segmentMassKg: 14.2,
        capsuleRadiusM: 0.14,
        lengthM: 0.16,
        offset: [0, 0.92, 0],
      },
      {
        id: 'bone_01',
        name: 'Spine_01',
        parentId: 'bone_00',
        muscleGroup: 'Erector Spinae Lower',
        kp: 185,
        kd: 22,
        maxTorque: 260,
        rot: [4, 0, 0],
        limitLabel: 'Ball (-25° .. 35°)',
        segmentMassKg: 9.4,
        capsuleRadiusM: 0.13,
        lengthM: 0.22,
        offset: [0, 0.14, 0],
      },
      {
        id: 'bone_02',
        name: 'Spine_02',
        parentId: 'bone_01',
        muscleGroup: 'Thoracic Core / Obliques',
        kp: 175,
        kd: 21,
        maxTorque: 240,
        rot: [2, 0, 0],
        limitLabel: 'Ball (-20° .. 30°)',
        segmentMassKg: 11.2,
        capsuleRadiusM: 0.15,
        lengthM: 0.26,
        offset: [0, 0.22, 0],
      },
      {
        id: 'bone_03',
        name: 'Neck',
        parentId: 'bone_15',
        muscleGroup: 'Sternocleidomastoid',
        kp: 90,
        kd: 11,
        maxTorque: 85,
        rot: [0, 0, 0],
        limitLabel: 'Ball (-35° .. 40°)',
        segmentMassKg: 1.8,
        capsuleRadiusM: 0.06,
        lengthM: 0.11,
        offset: [0, 0.13, 0],
      },
      {
        id: 'bone_04',
        name: 'Head',
        parentId: 'bone_03',
        muscleGroup: 'Suboccipital',
        kp: 75,
        kd: 9.5,
        maxTorque: 65,
        rot: [0, 0, 0],
        limitLabel: 'Ball (-30° .. 30°)',
        segmentMassKg: 4.5,
        capsuleRadiusM: 0.11,
        lengthM: 0.18,
        offset: [0, 0.12, 0],
      },
      {
        id: 'bone_05',
        name: 'Clavicle_L',
        parentId: 'bone_15',
        mirror: 'Clavicle_R',
        muscleGroup: 'Trapezius / Pectoral',
        kp: 110,
        kd: 14,
        maxTorque: 120,
        rot: [0, 0, 0],
        limitLabel: 'Swing (-15° .. 25°)',
        segmentMassKg: 2.1,
        capsuleRadiusM: 0.048,
        lengthM: 0.12,
        offset: [-0.04, 0.10, 0],
      },
      {
        id: 'bone_06',
        name: 'UpperArm_L',
        parentId: 'bone_05',
        mirror: 'UpperArm_R',
        muscleGroup: 'Deltoid / Biceps',
        kp: 95,
        kd: 12,
        maxTorque: 110,
        rot: [0, 0, 0],
        limitLabel: 'Ball (-60° .. 145°)',
        segmentMassKg: 2.4,
        capsuleRadiusM: 0.048,
        lengthM: 0.42,
        offset: [-0.11, -0.03, 0],
      },
      {
        id: 'bone_07',
        name: 'Thigh_L',
        parentId: 'bone_00',
        mirror: 'Thigh_R',
        muscleGroup: 'Hip Flexor / Quad',
        kp: 140,
        kd: 18.5,
        maxTorque: 220,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-45° .. 115°)',
        segmentMassKg: 6.8,
        capsuleRadiusM: 0.08,
        lengthM: 0.42,
        offset: [-0.085, -0.04, 0],
      },
      {
        id: 'bone_08',
        name: 'Knee_L',
        parentId: 'bone_07',
        mirror: 'Knee_R',
        muscleGroup: 'Hamstring / Gastroc',
        kp: 120,
        kd: 16,
        maxTorque: 175,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-130° .. 0°)',
        segmentMassKg: 3.9,
        capsuleRadiusM: 0.07,
        lengthM: 0.40,
        offset: [0, -0.42, 0],
      },
      {
        id: 'bone_09',
        name: 'Foot_L',
        parentId: 'bone_08',
        mirror: 'Foot_R',
        muscleGroup: 'Tibialis / Soleus',
        kp: 95,
        kd: 12,
        maxTorque: 130,
        rot: [0, 0, 0],
        limitLabel: 'Ankle (-35° .. 45°)',
        segmentMassKg: 1.3,
        capsuleRadiusM: 0.055,
        lengthM: 0.18,
        offset: [0, -0.40, 0.06],
      },
      {
        id: 'bone_10',
        name: 'Thigh_R',
        parentId: 'bone_00',
        mirror: 'Thigh_L',
        muscleGroup: 'Hip Flexor / Quad',
        kp: 140,
        kd: 18.5,
        maxTorque: 220,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-45° .. 115°)',
        segmentMassKg: 6.8,
        capsuleRadiusM: 0.08,
        lengthM: 0.42,
        offset: [0.085, -0.04, 0],
      },
      {
        id: 'bone_11',
        name: 'Knee_R',
        parentId: 'bone_10',
        mirror: 'Knee_L',
        muscleGroup: 'Hamstring / Gastroc',
        kp: 120,
        kd: 16,
        maxTorque: 175,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-130° .. 0°)',
        segmentMassKg: 3.9,
        capsuleRadiusM: 0.07,
        lengthM: 0.40,
        offset: [0, -0.42, 0],
      },
      {
        id: 'bone_12',
        name: 'Foot_R',
        parentId: 'bone_11',
        mirror: 'Foot_L',
        muscleGroup: 'Tibialis / Soleus',
        kp: 95,
        kd: 12,
        maxTorque: 130,
        rot: [0, 0, 0],
        limitLabel: 'Ankle (-35° .. 45°)',
        segmentMassKg: 1.3,
        capsuleRadiusM: 0.055,
        lengthM: 0.18,
        offset: [0, -0.40, 0.06],
      },
      {
        id: 'bone_13',
        name: 'Clavicle_R',
        parentId: 'bone_15',
        mirror: 'Clavicle_L',
        muscleGroup: 'Trapezius / Pectoral',
        kp: 110,
        kd: 14,
        maxTorque: 120,
        rot: [0, 0, 0],
        limitLabel: 'Swing (-25° .. 15°)',
        segmentMassKg: 2.1,
        capsuleRadiusM: 0.048,
        lengthM: 0.12,
        offset: [0.04, 0.10, 0],
      },
      {
        id: 'bone_14',
        name: 'UpperArm_R',
        parentId: 'bone_13',
        mirror: 'UpperArm_L',
        muscleGroup: 'Deltoid / Biceps',
        kp: 95,
        kd: 12,
        maxTorque: 110,
        rot: [0, 0, 0],
        limitLabel: 'Ball (-60° .. 145°)',
        segmentMassKg: 2.4,
        capsuleRadiusM: 0.048,
        lengthM: 0.42,
        offset: [0.11, -0.03, 0],
      },
      // AssetFurnace-structure completion (28-bone rig): Chest between Spine_02 and
      // Neck/Clavicles; forearm→hand→finger chains; toe bones. Lengths from the AF rig.
      {
        id: 'bone_15',
        name: 'Chest',
        parentId: 'bone_02',
        muscleGroup: 'Thoracic Core / Pectoral',
        kp: 175,
        kd: 21,
        maxTorque: 240,
        rot: [0, 0, 0],
        limitLabel: 'Ball (-20° .. 30°)',
        segmentMassKg: 8.2,
        capsuleRadiusM: 0.15,
        lengthM: 0.24,
        offset: [0, 0.24, 0],
      },
      {
        id: 'bone_16',
        name: 'ForeArm_L',
        parentId: 'bone_06',
        mirror: 'ForeArm_R',
        muscleGroup: 'Triceps / Forearm',
        kp: 85,
        kd: 11,
        maxTorque: 95,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-130° .. 0°)',
        segmentMassKg: 1.6,
        capsuleRadiusM: 0.05,
        lengthM: 0.26,
        offset: [0, -0.26, 0],
      },
      {
        id: 'bone_17',
        name: 'Hand_L',
        parentId: 'bone_16',
        mirror: 'Hand_R',
        muscleGroup: 'Wrist Extensors',
        kp: 60,
        kd: 8,
        maxTorque: 60,
        rot: [0, 0, 0],
        limitLabel: 'Ball (-45° .. 45°)',
        segmentMassKg: 0.5,
        capsuleRadiusM: 0.04,
        lengthM: 0.08,
        offset: [0, -0.08, 0],
      },
      {
        id: 'bone_18',
        name: 'Finger_L',
        parentId: 'bone_17',
        mirror: 'Finger_R',
        muscleGroup: 'Finger Flexors',
        kp: 40,
        kd: 6,
        maxTorque: 30,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-90° .. 10°)',
        segmentMassKg: 0.12,
        capsuleRadiusM: 0.025,
        lengthM: 0.05,
        offset: [0, -0.04, 0],
      },
      {
        id: 'bone_19',
        name: 'FingerMid_L',
        parentId: 'bone_18',
        mirror: 'FingerMid_R',
        muscleGroup: 'Finger Flexors',
        kp: 35,
        kd: 5,
        maxTorque: 25,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-90° .. 10°)',
        segmentMassKg: 0.08,
        capsuleRadiusM: 0.02,
        lengthM: 0.04,
        offset: [0, -0.03, 0],
      },
      {
        id: 'bone_20',
        name: 'FingerTip_L',
        parentId: 'bone_19',
        mirror: 'FingerTip_R',
        muscleGroup: 'Finger Flexors',
        kp: 35,
        kd: 5,
        maxTorque: 25,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-90° .. 10°)',
        segmentMassKg: 0.06,
        capsuleRadiusM: 0.018,
        lengthM: 0.04,
        offset: [0, -0.03, 0],
      },
      {
        id: 'bone_21',
        name: 'ForeArm_R',
        parentId: 'bone_14',
        mirror: 'ForeArm_L',
        muscleGroup: 'Triceps / Forearm',
        kp: 85,
        kd: 11,
        maxTorque: 95,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-130° .. 0°)',
        segmentMassKg: 1.6,
        capsuleRadiusM: 0.05,
        lengthM: 0.26,
        offset: [0, -0.26, 0],
      },
      {
        id: 'bone_22',
        name: 'Hand_R',
        parentId: 'bone_21',
        mirror: 'Hand_L',
        muscleGroup: 'Wrist Extensors',
        kp: 60,
        kd: 8,
        maxTorque: 60,
        rot: [0, 0, 0],
        limitLabel: 'Ball (-45° .. 45°)',
        segmentMassKg: 0.5,
        capsuleRadiusM: 0.04,
        lengthM: 0.08,
        offset: [0, -0.08, 0],
      },
      {
        id: 'bone_23',
        name: 'Finger_R',
        parentId: 'bone_22',
        mirror: 'Finger_L',
        muscleGroup: 'Finger Flexors',
        kp: 40,
        kd: 6,
        maxTorque: 30,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-90° .. 10°)',
        segmentMassKg: 0.12,
        capsuleRadiusM: 0.025,
        lengthM: 0.05,
        offset: [0, -0.04, 0],
      },
      {
        id: 'bone_24',
        name: 'FingerMid_R',
        parentId: 'bone_23',
        mirror: 'FingerMid_L',
        muscleGroup: 'Finger Flexors',
        kp: 35,
        kd: 5,
        maxTorque: 25,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-90° .. 10°)',
        segmentMassKg: 0.08,
        capsuleRadiusM: 0.02,
        lengthM: 0.04,
        offset: [0, -0.03, 0],
      },
      {
        id: 'bone_25',
        name: 'FingerTip_R',
        parentId: 'bone_24',
        mirror: 'FingerTip_L',
        muscleGroup: 'Finger Flexors',
        kp: 35,
        kd: 5,
        maxTorque: 25,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-90° .. 10°)',
        segmentMassKg: 0.06,
        capsuleRadiusM: 0.018,
        lengthM: 0.04,
        offset: [0, -0.03, 0],
      },
      {
        id: 'bone_26',
        name: 'Toe_L',
        parentId: 'bone_09',
        mirror: 'Toe_R',
        muscleGroup: 'Plantar Fascia',
        kp: 70,
        kd: 9,
        maxTorque: 80,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-45° .. 60°)',
        segmentMassKg: 0.4,
        capsuleRadiusM: 0.04,
        lengthM: 0.15,
        offset: [0, -0.03, 0.14],
      },
      {
        id: 'bone_27',
        name: 'Toe_R',
        parentId: 'bone_12',
        mirror: 'Toe_L',
        muscleGroup: 'Plantar Fascia',
        kp: 70,
        kd: 9,
        maxTorque: 80,
        rot: [0, 0, 0],
        limitLabel: 'Hinge X (-45° .. 60°)',
        segmentMassKg: 0.4,
        capsuleRadiusM: 0.04,
        lengthM: 0.15,
        offset: [0, -0.03, 0.14],
      },
    ],
  });

  const [particleSync, setParticleSync] = useState<ParticleSyncState>({
    enabled: false,
    spawnRate: 120,
    viscosity: 0.35,
    reposeAngle: 32,
  });

  // Snapshot of the initial default humanoid rig so the Animate workspace can always switch back or reset cleanly.
  const defaultHumanoidRigRef = useRef<RigState | null>(null);
  if (!defaultHumanoidRigRef.current) {
    defaultHumanoidRigRef.current = JSON.parse(JSON.stringify(rigState)) as RigState;
  }

  const resetRigToHumanoid = useCallback(() => {
    const base = defaultHumanoidRigRef.current;
    if (!base) return;
    setRigState({
      ...(JSON.parse(JSON.stringify(base)) as RigState),
      skeletonType: 'humanoid',
      boneKeyframes: {},
      playing: true,
    });
  }, []);

  // Rig persistence: authored rig/clips survive reloads (localStorage).
  const rigLoadedRef = useRef(false);
  useEffect(() => {
    if (rigLoadedRef.current) return;
    rigLoadedRef.current = true;
    try {
      const raw = localStorage.getItem('niu-rig-v4');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<RigState>;
        if (parsed && Array.isArray(parsed.bones) && parsed.bones.length) {
          const skel = parsed.skeletonType ?? detectSkeletonType(parsed.bones);
          setRigState((prev) => ({
            ...prev,
            ...parsed,
            skeletonType: skel,
            boneKeyframes: parsed.boneKeyframes ?? {},
            playing: true,
          }));
        }
      }
    } catch {
      /* storage unavailable */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('niu-rig-v4', JSON.stringify(rigState));
    } catch {
      /* storage unavailable */
    }
  }, [rigState]);

  const [audioWeather, setAudioWeather] = useState<SpatialAudioWeatherState>({
    surfGain: 62,
    windGain: 48,
    masterGain: 85,
    listenerPan: 0,
    worldAgeScrubYr: 0,
    tideOffsetM: 0,
  });

  const [frameMsSample, setFrameMsSample] = useState(16.4);
  const [simTickMsSample, setSimTickMsSample] = useState(0.64);
  const [simSpeedScale, setSimSpeedScaleState] = useState<number>(1);
  const [ualPreview, setUalPreview] = useState<{
    clip: string | null;
    paused: boolean;
    speed: number;
    scrub: number | null;
    targetMode: 'all' | 'selected';
  }>({ clip: null, paused: false, speed: 1, scrub: null, targetMode: 'all' });
  const [visualScriptGraph, setVisualScriptGraph] = useState<unknown>(null);
  const [particleEmitLive, setParticleEmitLive] = useState<boolean>(false);
  const setSimSpeedScale = useCallback((scale: number) => {
    const clamped = Math.max(0.25, Math.min(4, scale));
    setSimSpeedScaleState(clamped);
    if (bridgeRef.current.kind !== 'mock') {
      void bridgeRef.current.call({ type: 'command', command: `set_time_scale ${clamped}`, params: {} });
    }
  }, []);
  useEffect(() => {
    if (!particleEmitLive || bridgeRef.current.kind === 'mock') return;
    const id = window.setInterval(() => {
      const rate = Math.max(10, Math.min(400, Number(particleSync.spawnRate ?? 120)));
      const n = Math.max(1, Math.round(rate / 60));
      const t = worldRef.current.terrain;
      const csM = Math.max(1, t.cellSizeM || 1);
      const cx = (t.originX + t.width * 0.5) * csM;
      const cz = (t.originZ + t.depth * 0.5) * csM;
      void bridgeRef.current.call({
        type: 'command',
        command: `emit_grain ${cx.toFixed(1)} 10.0 ${cz.toFixed(1)} ${n}`,
        params: {},
      });
    }, 800);
    return () => window.clearInterval(id);
  }, [particleEmitLive, particleSync.spawnRate]);

  const baselineTotalsRef = useRef<number | null>(null);

  const [causalEvents, setCausalEvents] = useState<CausalEvent[]>([]);
  const [discoveries, setDiscoveries] = useState<EmergentDiscovery[]>([]);

  const [outputLogs, setOutputLogs] = useState<OutputLogEntry[]>([
    {
      id: 'log_init_1',
      time: nowTime(),
      source: 'NIU Workbench',
      message: bootIsElectron
        ? 'Loaded untitled.niu — connecting to Embedded Rust Core (niu-core stdio protocol v1).'
        : 'Loaded untitled.niu (30×30 m · 9 fixed 10m chunks · Mock Preview active).',
      level: 'info',
    },
    {
      id: 'log_init_2',
      time: nowTime(),
      source: 'Schema',
      message: 'Parsed materials.json, species.json, recipes.json, patterns.json.',
      level: 'success',
    },
  ]);

  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  // The renderer never owns world state: everything authoritative comes from the Rust
  // core through this bridge (Electron stdio in production, labelled mock in preview).
  const bridgeRef = useRef<NiuBridge>(createBridge());
  // Core material id -> name cache (terrain snapshots carry u8 ids;
  // the viewport colors by material name). Filled from `materials`.
  const coreMaterialNamesRef = useRef<Map<number, string>>(new Map());
  // True while a pre-play snapshot exists in the shell (Stop restores it).
  const playSnapshotRef = useRef(false);
  const isElectronBridge = bridgeRef.current.kind === 'electron';
  const pullBridgeSnapshotRef = useRef<() => Promise<void>>(async () => undefined);
  const pullLiveEntitiesRef = useRef<() => Promise<void>>(async () => undefined);
  const pullInFlightRef = useRef(false);
  // Autosave/recovery is a Rust-core/Electron-main responsibility (implementation phase).
  // There is no localStorage save format in the renderer.
  const [hasAutosaveRecovery, setHasAutosaveRecovery] = useState<boolean>(false);

  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>({
    mode: bridgeRef.current.kind === 'electron' ? 'Embedded Core' : 'Mock Preview',
    endpoint: bridgeRef.current.label,
    lastProbeAt: null,
    lastError: bridgeRef.current.kind === 'mock' ? 'Mock bridge only — no Rust world. Electron + niu-core (stdio) required.' : null,
    commandsSent: 0,
  });
  // Data plugins actually loaded by the Rust core (bridge `plugins` command).
  const [corePlugins, setCorePlugins] = useState<CorePluginInfo[]>([]);

  const appendLog = useCallback(
    (source: string, message: string, level: OutputLogEntry['level'] = 'info') => {
      setOutputLogs((prev) => [
        ...prev.slice(-140),
        { id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, time: nowTime(), source, message, level },
      ]);
    },
    []
  );

  const notify = useCallback((message: string, level: ToastNotice['level'] = 'info') => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, level }]);
    // Notices go to the Output log only — nothing is announced over the viewport screen.
    appendLog('Notice', message, level);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, [appendLog]);

  const activeTab = useMemo(
    () => sceneTabs.find((t) => t.id === activeTabId) ?? sceneTabs[0],
    [sceneTabs, activeTabId]
  );

  const world = activeTab.snapshot;

  const worldRef = useRef(world);
  worldRef.current = world;

  const selectedEntity = useMemo(
    () => world.entities.find((e) => e.id === world.selectedId) ?? null,
    [world]
  );

  const selectedIds = useMemo(
    () => (world.selectedIds && world.selectedIds.length > 0 ? world.selectedIds : [world.selectedId]),
    [world.selectedIds, world.selectedId]
  );

  const activeChunkTelemetry = useMemo(
    () => computeChunkTelemetry(world, world.activeChunk[0], world.activeChunk[1]),
    [world]
  );

  const runtimeMetrics: RuntimeMetrics = useMemo(() => {
    const totals = computeConservationTotals(world);
    if (baselineTotalsRef.current === null && world.entities.length > 1) {
      baselineTotalsRef.current = totals.entityMassKg;
    }
    const base = baselineTotalsRef.current ?? totals.entityMassKg;
    const delta = Number((totals.entityMassKg - base).toFixed(4));
    return {
      frameMs: frameMsSample,
      simTickMs: simTickMsSample,
      renderMs: Number(Math.max(1.2, frameMsSample - simTickMsSample).toFixed(2)),
      baselineMassKg: base,
      currentMassKg: totals.entityMassKg,
      conservationDeltaKg: delta,
      terrainVolumeM3: totals.terrainVolumeM3,
      waterVolumeM3: totals.waterVolumeM3,
    };
  }, [world, frameMsSample, simTickMsSample, simState]);

  // Lightweight live RAF frame-time sampler (~2Hz update)
  useEffect(() => {
    let raf = 0;
    let lastT = performance.now();
    let accum = 0;
    let frames = 0;
    const sample = (now: number) => {
      raf = requestAnimationFrame(sample);
      accum += now - lastT;
      lastT = now;
      frames++;
      if (accum >= 650) {
        setFrameMsSample(Number((accum / Math.max(1, frames)).toFixed(1)));
        accum = 0;
        frames = 0;
      }
    };
    raf = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Derived materialSpecs & palette from live JSON schemas
  const materialSpecs: MaterialSpec[] = useMemo(() => {
    const matFile = virtualFiles.find((f) => f.path === 'res://data/materials.json');
    if (!matFile) return DEFAULT_MATERIAL_SPECS;
    try {
      const parsed = JSON.parse(matFile.content) as { materials?: MaterialSpec[] };
      if (Array.isArray(parsed.materials) && parsed.materials.length > 0) {
        return parsed.materials;
      }
    } catch {
      // fallback safely to last good defaults
    }
    return DEFAULT_MATERIAL_SPECS;
  }, [virtualFiles]);

  const paletteItems: PaletteItem[] = useMemo(() => {
    const recFile = virtualFiles.find((f) => f.path === 'res://data/recipes.json');
    return buildPaletteFromSchemas(materialSpecs, recFile?.content ?? '{}');
  }, [materialSpecs, virtualFiles]);

  const setActiveSnapshot = useCallback(
    (next: WorldSnapshot, markDirty = true) => {
      setSceneTabs((prev) =>
        prev.map((tab) =>
          tab.id === activeTabId
            ? { ...tab, dirty: markDirty ? true : tab.dirty, snapshot: next }
            : tab
        )
      );
    },
    [activeTabId]
  );

  const commitWorldEdit = useCallback(
    (label: string, cliCommand: string, mutator: (draft: WorldSnapshot) => void) => {
      appendLog('Command', cliCommand, 'info');
      if (isElectronBridge) {
        // Rust core is authoritative: send the validated command, record history, then re-pull the scene.
        const before = cloneSnapshot(worldRef.current);
        void (async () => {
          const res = await bridgeRef.current.call({ type: 'command', command: cliCommand, params: {} });
          setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
          if (res.type === 'command' && !res.success) {
            appendLog('Command', `Rust core refused "${label}": ${res.error ?? 'unknown error'}`, 'error');
            notify(`Rust core refused edit: ${label}`, 'error');
            return;
          }
          const tx: TransactionRecord = {
            id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            label,
            cliCommand,
            timestamp: nowTime(),
            before,
            after: before,
          };
          setUndoStack((prev) => [...prev.slice(-(settings.undoCap - 1)), tx]);
          setRedoStack([]);
          await pullBridgeSnapshotRef.current();
        })();
        return;
      }
      // Mock preview only: local mutation for browser demo. Never authoritative —
      // the Bridge tab + logs state this; real edits need Electron + niu-core.
      const before = cloneSnapshot(worldRef.current);
      const after = cloneSnapshot(before);
      mutator(after);
      const tx: TransactionRecord = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label,
        cliCommand,
        timestamp: nowTime(),
        before,
        after,
      };
      setUndoStack((prev) => [...prev.slice(-(settings.undoCap - 1)), tx]);
      setRedoStack([]);
      setActiveSnapshot(after, true);
    },
    [settings.undoCap, setActiveSnapshot, appendLog, notify, isElectronBridge]
  );

  const undo = useCallback(() => {
    if (isElectronBridge) {
      void (async () => {
        const res = await bridgeRef.current.call({ type: 'command', command: 'undo', params: {} });
        setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
        if (res.type === 'command' && res.success) {
          setUndoStack((prev) => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            setRedoStack((r) => [...r, last]);
            return prev.slice(0, -1);
          });
          appendLog('Undo', 'Rust core undid the last command', 'warn');
          await pullBridgeSnapshotRef.current();
        } else {
          const msg = res.type === 'command' ? (res.error ?? 'nothing to undo') : 'no response';
          appendLog('Undo', `Nothing to undo: ${msg}`, 'info');
          notify(`Nothing to undo (${msg})`, 'info');
        }
      })();
      return;
    }
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, last]);
      setActiveSnapshot(cloneSnapshot(last.before), true);
      appendLog('Undo', `Reverted (mock preview): ${last.label}`, 'warn');
      notify(`Undo: ${last.label}`, 'info');
      return prev.slice(0, -1);
    });
  }, [setActiveSnapshot, appendLog, notify, isElectronBridge]);

  const redo = useCallback(() => {
    if (isElectronBridge) {
      void (async () => {
        const res = await bridgeRef.current.call({ type: 'command', command: 'redo', params: {} });
        setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
        if (res.type === 'command' && res.success) {
          setRedoStack((prev) => {
            if (prev.length === 0) return prev;
            const next = prev[prev.length - 1];
            setUndoStack((u) => [...u, next]);
            return prev.slice(0, -1);
          });
          appendLog('Redo', 'Rust core redid the command', 'info');
          await pullBridgeSnapshotRef.current();
        } else {
          const msg = res.type === 'command' ? (res.error ?? 'nothing to redo') : 'no response';
          appendLog('Redo', `Nothing to redo: ${msg}`, 'info');
          notify(`Nothing to redo (${msg})`, 'info');
        }
      })();
      return;
    }
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, next]);
      setActiveSnapshot(cloneSnapshot(next.after), true);
      appendLog('Redo', `Re-applied (mock preview): ${next.label}`, 'info');
      notify(`Redo: ${next.label}`, 'info');
      return prev.slice(0, -1);
    });
  }, [setActiveSnapshot, appendLog, notify, isElectronBridge]);

  // Scene tabs
  const switchSceneTab = useCallback(
    (tabId: string) => {
      setActiveTabId(tabId);
      setUndoStack([]);
      setRedoStack([]);
      appendLog('Scene', `Switched scene tab to ${tabId}`, 'info');
    },
    [appendLog]
  );

  const createBlankSceneTab = useCallback(() => {
    const n = sceneTabs.length + 1;
    const id = `tab_blank_${Date.now()}`;
    const name = `blank_world_${n}.niu`;
    const newTab: SceneTab = {
      id,
      name,
      path: `res://scenes/${name}`,
      dirty: false,
      snapshot: makeBlankWorldSnapshot(),
    };
    setSceneTabs((prev) => [...prev, newTab]);
    setActiveTabId(id);
    setUndoStack([]);
    setRedoStack([]);
    appendLog('Scene', `Created new blank 3D world: ${name}`, 'success');
    notify(`Created ${name}`, 'success');
  }, [sceneTabs.length, appendLog, notify]);

  const loadScenarioViaBridge = useCallback(
    async (name: 'village' | 'big_village' | 'minimal' | 'empty') => {
      const api = (window as unknown as {
        niu?: { loadScenario?: (n: string) => Promise<{ type?: string; success?: boolean; error?: string; message?: string }> };
      }).niu;
      if (!api?.loadScenario) {
        notify('Scenario loading requires the desktop app (niu-core).', 'warn');
        return;
      }
      const res = await api.loadScenario(name);
      if (res?.type === 'error' || res?.success === false) {
        const msg = String(res?.error ?? res?.message ?? 'failed');
        appendLog('Scenario', `Failed to load "${name}": ${msg}`, 'error');
        notify(`Scenario load failed: ${msg}`, 'error');
        return;
      }
      await pullBridgeSnapshotRef.current();
      appendLog('Scenario', `Loaded scenario "${name}" into niu-core.`, 'success');
      notify(`Loaded scenario: ${name}`, 'success');
    },
    [appendLog, notify]
  );

  const createNewProject = useCallback(
    (templateId: string) => {
      const template = getTemplateById(templateId);
      if (!template) {
        notify(`Unknown project template: ${templateId}`, 'error');
        return;
      }
      if (isElectronBridge) {
        const scenarioName =
          templateId === 'village'
            ? 'village'
            : templateId === 'empty'
              ? 'empty'
              : 'minimal';
        void loadScenarioViaBridge(scenarioName);
        if (template.editorState?.settings) {
          setSettings((prev) => ({ ...prev, ...template.editorState!.settings }));
        }
        return;
      }
      const id = `tab_proj_${Date.now()}`;
      const safeId = template.id.replace(/[^a-z0-9_-]/gi, '_');
      const name = `${safeId}_${sceneTabs.length + 1}.niu`;
      const newTab: SceneTab = {
        id,
        name,
        path: `res://scenes/${name}`,
        dirty: false,
        snapshot: template.buildSnapshot(),
      };
      setSceneTabs((prev) => [...prev, newTab]);
      setActiveTabId(id);
      setUndoStack([]);
      setRedoStack([]);
      if (template.editorState?.settings) {
        setSettings((prev) => ({ ...prev, ...template.editorState!.settings }));
      }
      if (template.editorState?.displayFlags) {
        setDisplayFlags((prev) => ({ ...prev, ...template.editorState!.displayFlags }));
      }
      if (template.editorState?.shaderGraph) {
        setShaderGraph((prev) => ({ ...prev, ...template.editorState!.shaderGraph }));
      }
      if (template.editorState?.rigState) {
        setRigState((prev) => ({ ...prev, ...template.editorState!.rigState }));
      }
      appendLog('Project', `Created project from template "${template.name}": ${name}`, 'success');
      notify(`Created ${template.name} (${name})`, 'success');
    },
    [sceneTabs.length, appendLog, notify]
  );

  const closeSceneTab = useCallback(
    (tabId: string) => {
      if (sceneTabs.length <= 1) {
        notify('Cannot close the last open scene tab', 'warn');
        return;
      }
      const nextTabs = sceneTabs.filter((t) => t.id !== tabId);
      setSceneTabs(nextTabs);
      if (activeTabId === tabId) {
        setActiveTabId(nextTabs[0].id);
        setUndoStack([]);
        setRedoStack([]);
      }
    },
    [sceneTabs, activeTabId, notify]
  );

  const selectEntity = useCallback(
    (id: string, additive = false) => {
      setInspectFileInDock(false);
      setSceneTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeTabId) return tab;
          const prevIds = tab.snapshot.selectedIds ?? [tab.snapshot.selectedId];
          let nextIds: string[];
          if (additive) {
            nextIds = prevIds.includes(id)
              ? prevIds.length > 1
                ? prevIds.filter((x) => x !== id)
                : prevIds
              : [...prevIds, id];
          } else {
            nextIds = [id];
          }
          return {
            ...tab,
            snapshot: {
              ...tab.snapshot,
              selectedId: id,
              selectedIds: nextIds,
            },
          };
        })
      );
    },
    [activeTabId]
  );

  const triggerFocusSelected = useCallback(() => {
    setCameraFocusSeq((s) => s + 1);
  }, []);

  const spawnEntity = useCallback(
    (
      kind: PartKind,
      customName?: string,
      coords?: [number, number],
      options?: {
        assetId?: string;
        material?: string;
        massKg?: number;
        assemblyParts?: AssemblyPart[];
        components?: string[];
        sourcePath?: string;
      }
    ): EntityNode => {
      const snap = worldRef.current;
      const idx = snap.entities.length + 1;
      const t = snap.terrain;
      const csM = Math.max(1, t.cellSizeM || 1);
      const minX = t.originX * csM + (t.width > 2 ? csM : 0);
      const maxX = (t.originX + Math.max(0, t.width - (t.width > 2 ? 2 : 1))) * csM;
      const minZ = t.originZ * csM + (t.depth > 2 ? csM : 0);
      const maxZ = (t.originZ + Math.max(0, t.depth - (t.depth > 2 ? 2 : 1))) * csM;
      let cx = (minX + maxX) / 2;
      let cz = (minZ + maxZ) / 2;
      if (csM > 1) {
        const focusPts = snap.entities.filter((e) => e.partKind === 'structure' || e.partKind === 'agent');
        if (focusPts.length) {
          cx = focusPts.reduce((s, e) => s + e.position[0], 0) / focusPts.length;
          cz = focusPts.reduce((s, e) => s + e.position[2], 0) / focusPts.length;
        } else {
          cx = (t.originX + t.width * 0.45) * csM;
          cz = (t.originZ + t.depth * 0.49) * csM;
        }
      }
      const spreadX = csM > 1 ? 24 : Math.max(0, Math.min(4, (maxX - minX) * 0.6));
      const spreadZ = csM > 1 ? 24 : Math.max(0, Math.min(4, (maxZ - minZ) * 0.6));
      const rawX = coords ? coords[0] : cx + (Math.random() - 0.5) * spreadX;
      const rawZ = coords ? coords[1] : cz + (Math.random() - 0.5) * spreadZ;
      const x = Number(Math.max(minX, Math.min(maxX, rawX)).toFixed(2));
      const z = Number(Math.max(minZ, Math.min(maxZ, rawZ)).toFixed(2));
      const y = sampleTerrainHeight(snap.terrain, x, z);
      const id = `ent_${String(160 + idx).padStart(4, '0')}`;
      const baseName =
        customName ||
        (kind === 'structure'
          ? `structure_${idx}`
          : kind === 'prop'
            ? `prop_${idx}`
            : kind === 'plant'
              ? `plant_${idx}`
              : kind === 'agent'
                ? `agent_${idx}`
                : kind === 'primitive'
                  ? `assembly_${idx}`
                  : `rock_${idx}`);

      const newEntity: EntityNode = {
        id,
        name: baseName,
        assetId: options?.assetId ?? `${kind}_custom`,
        nodeType:
          kind === 'agent'
            ? 'Agent'
            : kind === 'plant'
              ? 'Organism'
              : 'RigidBody',
        sourcePath: options?.sourcePath ?? `res://models/${kind}.glb`,
        parentId: 'root_main',
        position: [x, y, z],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        visible: true,
        material:
          options?.material ??
          (kind === 'structure' || kind === 'prop'
            ? 'WoodPlanks'
            : kind === 'plant'
              ? 'PineWood'
              : 'Stone'),
        condition: 100,
        years: 0,
        sunUv: 0.65,
        hydration: 0.44,
        saltMolKg: settings.ambientSaltMolKg,
        provenance: 'Derived',
        placement: kind === 'prop' || kind === 'agent' ? 'Free' : 'Fixed',
        components: options?.components ?? (kind === 'prop' ? ['RigidBody', 'Buoyancy'] : ['RigidBody']),
        groups: ['spawned'],
        colonization: null,
        partKind: kind,
        massKg: options?.massKg ?? (kind === 'structure' ? 4200 : kind === 'prop' ? 48 : 85),
        assemblyParts: options?.assemblyParts,
      };

      let coreCmd: string;
      const assetTag = options?.assetId ?? '';
      if (assetTag.startsWith('sp:')) {
        const sp = assetTag.slice(3);
        coreCmd = csM > 1
          ? `apply_editor_command spawn_organism species=${sp} x=${x.toFixed(2)} z=${z.toFixed(2)}`
          : `apply_editor_command spawn_organism species=${sp} gx=${Math.round(x)} gz=${Math.round(z)}`;
      } else if (assetTag.startsWith('cmd:')) {
        const sub = assetTag.slice(4);
        const cgx = csM > 1 ? Math.floor(x / csM) : Math.round(x);
        const cgz = csM > 1 ? Math.floor(z / csM) : Math.round(z);
        coreCmd = `apply_editor_command ${sub} ${cgx} ${cgz}`;
      } else if (assetTag.startsWith('kind:')) {
        const k = assetTag.slice(5);
        coreCmd = `apply_editor_command spawn_entity kind=${k} overlap=1 x=${x.toFixed(2)} z=${z.toFixed(2)}${customName ? ` name=${customName.replace(/\s+/g, '_')}` : ''}`;
      } else {
        coreCmd = `apply_editor_command spawn_entity kind=${kind} overlap=1 x=${x.toFixed(2)} z=${z.toFixed(2)}${customName ? ` name=${customName.replace(/\s+/g, '_')}` : ''}`;
      }

      commitWorldEdit(
        `Spawn ${baseName}`,
        coreCmd,
        (draft) => {
          draft.entities.push(newEntity);
          draft.selectedId = id;
          draft.selectedIds = [id];
        }
      );
      playPop();
      notify(`Spawned ${baseName} at (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`, 'success');
      return newEntity;
    },
    [commitWorldEdit, settings.ambientSaltMolKg, notify]
  );

  const duplicateEntity = useCallback(
    (id: string) => {
      const src = worldRef.current.entities.find((e) => e.id === id);
      if (!src || src.parentId === null || src.partKind === 'terrain' || src.partKind === 'water') {
        notify('Select a placeable entity or prop to duplicate', 'warn');
        return;
      }
      const nx = Number((src.position[0] + 1.25).toFixed(2));
      const nz = Number((src.position[2] + 0.75).toFixed(2));
      const ny = sampleTerrainHeight(worldRef.current.terrain, nx, nz);
      const copyId = `ent_${Date.now().toString(36).slice(-4)}`;
      const copyName = `${src.name}_copy`;
      commitWorldEdit(
        `Duplicate ${src.name}`,
        `apply_editor_command duplicate_entity src=${id} new_id=${copyId}`,
        (draft) => {
          draft.entities.push({
            ...src,
            id: copyId,
            name: copyName,
            position: [nx, ny, nz],
            components: [...src.components],
            groups: [...src.groups],
            colonization: src.colonization ? { ...src.colonization } : null,
          });
          draft.selectedId = copyId;
        }
      );
      notify(`Duplicated ${src.name} → ${copyName}`, 'success');
    },
    [commitWorldEdit, notify]
  );

  const deleteEntity = useCallback(
    (id: string) => {
      const snap = worldRef.current;
      const currentMulti = snap.selectedIds ?? [snap.selectedId];
      const seeds = currentMulti.includes(id) ? currentMulti : [id];
      const validSeeds = seeds.filter((sid) => sid !== 'root_main');
      if (validSeeds.length === 0) {
        notify('Cannot delete scene root Main node', 'warn');
        return;
      }
      const target = snap.entities.find((e) => e.id === id);
      const toRemove = new Set<string>(validSeeds);
      let added = true;
      while (added) {
        added = false;
        for (const e of snap.entities) {
          if (e.parentId && toRemove.has(e.parentId) && !toRemove.has(e.id)) {
            toRemove.add(e.id);
            added = true;
          }
        }
      }
      commitWorldEdit(
        toRemove.size > 1 ? `Delete ${toRemove.size} nodes` : `Delete ${target?.name ?? id}`,
        `apply_editor_command delete_entity id=${validSeeds.join(',')}`,
        (draft) => {
          draft.entities = draft.entities.filter((e) => !toRemove.has(e.id));
          if (toRemove.has(draft.selectedId)) {
            draft.selectedId = draft.entities[0]?.id ?? 'root_main';
          }
          draft.selectedIds = [draft.selectedId];
          if (toRemove.has('ent_terrain')) draft.terrain.hasTerrain = false;
          if (toRemove.has('ent_water')) draft.terrain.hasWater = false;
        }
      );
      playThud();
      notify(
        toRemove.size > 1 ? `Deleted ${toRemove.size} selected nodes` : `Deleted ${target?.name ?? id}`,
        'info'
      );
    },
    [commitWorldEdit, notify]
  );

  const reparentEntity = useCallback(
    (id: string, newParentId: string) => {
      if (id === 'root_main' || id === newParentId) return;
      const snap = worldRef.current;
      const ent = snap.entities.find((e) => e.id === id);
      const parent = snap.entities.find((e) => e.id === newParentId);
      if (!ent || !parent) return;

      // Prevent cycle (newParentId cannot be a descendant of id)
      let cursor: EntityNode | undefined = parent;
      while (cursor && cursor.parentId) {
        if (cursor.parentId === id) {
          notify('Cannot reparent a node into its own descendant', 'warn');
          return;
        }
        cursor = snap.entities.find((e) => e.id === cursor?.parentId);
      }

      commitWorldEdit(
        `Reparent ${ent.name} → ${parent.name}`,
        `apply_editor_command reparent_entity id=${id} parent=${newParentId}`,
        (draft) => {
          const item = draft.entities.find((e) => e.id === id);
          if (item) item.parentId = newParentId;
        }
      );
      notify(`Moved ${ent.name} under ${parent.name}`, 'success');
    },
    [commitWorldEdit, notify]
  );

  const updateEntity = useCallback(
    (id: string, patch: Partial<EntityNode>, label?: string, cliCommand?: string) => {
      const current = worldRef.current.entities.find((e) => e.id === id);
      if (!current) return;
      if (isElectronBridge && !cliCommand) {
        // Derive core commands for fields that have core equivalents
        // (audit B3): name -> update_entity name=, massKg -> set_mass,
        // position/rotation/scale -> transform pos=/rot=/scale=.
        const derived: string[] = [];
        if (patch.name !== undefined) {
          derived.push(`apply_editor_command update_entity id=${id} name=${patch.name.replace(/\s+/g, '_')}`);
        }
        if (patch.massKg !== undefined) {
          derived.push(`apply_editor_command set_mass id=${id} massKg=${patch.massKg}`);
        }
        if (patch.position) {
          derived.push(`apply_editor_command transform id=${id} pos=${patch.position.join(',')}`);
        }
        if (patch.rotation) {
          derived.push(`apply_editor_command transform id=${id} rot=${patch.rotation.join(',')}`);
        }
        if (patch.scale) {
          derived.push(`apply_editor_command transform id=${id} scale=${patch.scale.join(',')}`);
        }
        if (derived.length > 0) {
          for (const dc of derived) {
            commitWorldEdit(label ?? `Update ${current.name}`, dc, () => {});
          }
          return;
        }
        // Inspector presentation fields (material/condition/...) have no
        // core equivalent; only explicit core commands (name=, transforms,
        // mass, exposure...) are sent to the Rust core.
        notify('Presentation-only field — not stored in the Rust core (use a core command to edit sim state)', 'warn');
        return;
      }
      commitWorldEdit(
        label ?? `Update ${current.name}`,
        cliCommand ?? `apply_editor_command update_entity id=${id}`,
        (draft) => {
          const ent = draft.entities.find((e) => e.id === id);
          if (!ent) return;
          Object.assign(ent, patch);
          const { conditionPct } = computeEntityExposure(ent, materialSpecs);
          ent.condition = conditionPct;
        }
      );
    },
    [commitWorldEdit, materialSpecs, isElectronBridge, notify]
  );

  const toggleEntityVisibility = useCallback(
    (id: string) => {
      const target = worldRef.current.entities.find((e) => e.id === id);
      if (!target) return;
      commitWorldEdit(
        `Toggle visibility ${target.name}`,
        `apply_editor_command set_visibility id=${id} visible=${!target.visible}`,
        (draft) => {
          const ent = draft.entities.find((e) => e.id === id);
          if (ent) ent.visible = !ent.visible;
        }
      );
    },
    [commitWorldEdit]
  );

  const addEntityComponent = useCallback(
    (id: string, component: string) => {
      const target = worldRef.current.entities.find((e) => e.id === id);
      if (!target || target.components.includes(component)) return;
      commitWorldEdit(
        `Add ${component} to ${target.name}`,
        `apply_editor_command add_component id=${id} component=${component}`,
        (draft) => {
          const ent = draft.entities.find((e) => e.id === id);
          if (!ent) return;
          ent.components.push(component);
          if (component.startsWith('Organism:')) {
            const org = component.split(':')[1] || 'CoastalMoss';
            ent.colonization = { organism: org, percent: 14 };
            const { conditionPct } = computeEntityExposure(ent, materialSpecs);
            ent.condition = conditionPct;
          }
        }
      );
      notify(`Added ${component} to ${target.name}`, 'success');
    },
    [commitWorldEdit, materialSpecs, notify]
  );

  const removeEntityComponent = useCallback(
    (id: string, component: string) => {
      const target = worldRef.current.entities.find((e) => e.id === id);
      if (!target) return;
      commitWorldEdit(
        `Remove ${component} from ${target.name}`,
        `apply_editor_command remove_component id=${id} component=${component}`,
        (draft) => {
          const ent = draft.entities.find((e) => e.id === id);
          if (!ent) return;
          ent.components = ent.components.filter((c) => c !== component);
          if (component.startsWith('Organism:')) {
            ent.colonization = null;
          }
        }
      );
    },
    [commitWorldEdit]
  );

  const removeEntityColonization = useCallback(
    (id: string) => {
      const target = worldRef.current.entities.find((e) => e.id === id);
      if (!target) return;
      commitWorldEdit(
        `Clear bio colonization on ${target.name}`,
        `apply_editor_command clear_colonization id=${id}`,
        (draft) => {
          const ent = draft.entities.find((e) => e.id === id);
          if (!ent) return;
          ent.colonization = null;
          ent.components = ent.components.filter((c) => !c.startsWith('Organism:'));
          const { conditionPct } = computeEntityExposure(ent, materialSpecs);
          ent.condition = conditionPct;
        }
      );
    },
    [commitWorldEdit, materialSpecs]
  );

  const applyMaterialExposure = useCallback(
    (
      id: string,
      material: string,
      years: number,
      sunUv: number,
      hydration: number,
      saltMolKg: number
    ) => {
      const target = worldRef.current.entities.find((e) => e.id === id);
      if (!target) return;
      commitWorldEdit(
        `Apply material & exposure (${material}) to ${target.name}`,
        `apply_editor_command set_exposure id=${id}${material ? ` material=${material}` : ''} years=${years} sunUv=${sunUv} hydration=${hydration} saltMolKg=${saltMolKg}`,
        (draft) => {
          const ent = draft.entities.find((e) => e.id === id);
          if (!ent) return;
          if (material) ent.material = material;
          ent.years = years;
          ent.sunUv = sunUv;
          ent.hydration = hydration;
          ent.saltMolKg = saltMolKg;
          const spec = materialSpecs.find((m) => m.id === material);
          if (spec && spec.bioReceptivity > 0.45 && hydration >= 0.48 && years >= 1.5) {
            const pct = Math.min(68, Math.round(years * 3.8 * spec.bioReceptivity));
            ent.colonization = { organism: 'CoastalMoss', percent: pct };
            if (!ent.components.includes('Organism:CoastalMoss')) {
              ent.components.push('Organism:CoastalMoss');
            }
          } else if (hydration < 0.32 || years === 0) {
            ent.colonization = null;
          }
          const { conditionPct } = computeEntityExposure(ent, materialSpecs);
          ent.condition = conditionPct;
        }
      );
      notify(`Updated material & exposure on ${target.name}`, 'success');
    },
    [commitWorldEdit, materialSpecs, notify]
  );

  const setActiveChunk = useCallback(
    (cx: number, cz: number) => {
      setSceneTabs((prev) =>
        prev.map((tab) =>
          tab.id === activeTabId
            ? { ...tab, snapshot: { ...tab.snapshot, activeChunk: [cx, cz] } }
            : tab
        )
      );
    },
    [activeTabId]
  );

  // Terrain Sculpting Stroke buffering for crisp 60fps painting + single Undo commit
  const strokeBeforeRef = useRef<WorldSnapshot | null>(null);
  const strokeLabelRef = useRef<string>('Terrain Sculpt');
  const flattenTargetRef = useRef<number | null>(null);

  const beginTerrainStroke = useCallback((label: string) => {
    strokeBeforeRef.current = cloneSnapshot(worldRef.current);
    strokeLabelRef.current = label;
    flattenTargetRef.current = null;
  }, []);

  const paintOrSculptTerrainAt = useCallback(
    (
      brush: TerrainBrush,
      wx: number,
      wz: number,
      radius: number,
      strength: number,
      paintMat?: string
    ) => {
      const snap = cloneSnapshot(worldRef.current);
      const t = snap.terrain;
      if (!t.hasTerrain) return;

      if (brush === 'Flatten' && flattenTargetRef.current === null) {
        flattenTargetRef.current = sampleTerrainHeight(t, wx, wz);
      }

      const targetFlatten = flattenTargetRef.current ?? 0;
      const csM = Math.max(1, t.cellSizeM || 1);
      const effRadius = Math.max(radius, csM * 0.72);

      for (let gz = 0; gz < t.depth; gz++) {
        for (let gx = 0; gx < t.width; gx++) {
          const cx = (t.originX + gx + 0.5) * csM;
          const cz = (t.originZ + gz + 0.5) * csM;
          const dist = Math.hypot(cx - wx, cz - wz);
          if (dist > effRadius) continue;

          const falloff = Math.pow(1 - dist / Math.max(0.1, effRadius), 1.4);
          const idx = gz * t.width + gx;
          const h = t.heights[idx];

          if (brush === 'Raise') {
            t.heights[idx] = Number((h + strength * falloff * 0.45).toFixed(3));
          } else if (brush === 'Dig') {
            t.heights[idx] = Number((h - strength * falloff * 0.45).toFixed(3));
          } else if (brush === 'Flatten') {
            t.heights[idx] = Number((h + (targetFlatten - h) * Math.min(1, falloff * 0.6)).toFixed(3));
          } else if (brush === 'Smooth') {
            let sum = h;
            let count = 1;
            const dirs = [
              [-1, 0],
              [1, 0],
              [0, -1],
              [0, 1],
            ];
            for (const [dx, dz] of dirs) {
              const nx = gx + dx;
              const nz = gz + dz;
              if (nx >= 0 && nx < t.width && nz >= 0 && nz < t.depth) {
                sum += t.heights[nz * t.width + nx];
                count++;
              }
            }
            const avg = sum / count;
            t.heights[idx] = Number((h + (avg - h) * falloff * 0.55).toFixed(3));
          } else if (brush === 'Terrace') {
            const step = 0.75;
            const terraced = Math.round(h / step) * step;
            t.heights[idx] = Number((h + (terraced - h) * falloff * 0.65).toFixed(3));
          } else if (brush === 'Pour') {
            t.moisture[idx] = Number(Math.min(1, t.moisture[idx] + strength * falloff * 0.45).toFixed(2));
          } else if (brush === 'Drain') {
            t.moisture[idx] = Number(Math.max(0.02, t.moisture[idx] - strength * falloff * 0.45).toFixed(2));
          } else if (brush === 'Paint') {
            t.materials[idx] = paintMat || paintMaterial;
          }
        }
      }

      // Auto-re-ground props that sit on modified ground (except Free objects mid-water)
      for (const ent of snap.entities) {
        if (
          ent.partKind !== 'root' &&
          ent.partKind !== 'env' &&
          ent.partKind !== 'terrain' &&
          ent.partKind !== 'water' &&
          ent.placement !== 'Free'
        ) {
          ent.position[1] = sampleTerrainHeight(t, ent.position[0], ent.position[2]);
        }
      }

      setActiveSnapshot(snap, true);
    },
    [paintMaterial, setActiveSnapshot]
  );

  const endTerrainStroke = useCallback(
    (cliCommand: string) => {
      if (!strokeBeforeRef.current) return;
      const before = strokeBeforeRef.current;
      const after = cloneSnapshot(worldRef.current);
      strokeBeforeRef.current = null;
      flattenTargetRef.current = null;

      if (isElectronBridge) {
        // Audit B1: commit the stroke to the Rust core as per-cell sculpt
        // commands derived from the preview diff (raise/dig by height
        // delta, paint by material change, pour by moisture gain), then
        // re-pull — the core terrain replaces the local preview.
        const bt = before.terrain;
        const at = after.terrain;
        const cmds: string[] = [];
        let skippedPaint = 0;
        if (bt.width === at.width && bt.depth === at.depth && bt.originX === at.originX && bt.originZ === at.originZ) {
          const paintToken = (matName: string): string | null => {
            const lower = matName.trim().toLowerCase();
            if (
              [
                'dirt',
                'clay',
                'sand',
                'stone',
                'rock',
                'path',
                'cobble',
                'cobblestone',
                'mud',
                'grass',
                'gravel',
                'farmland',
              ].includes(lower)
            ) {
              return lower;
            }
            if (lower === 'topsoil' || lower === 'coastalmoss') return 'grass';
            if (lower === 'cobble / path' || lower === 'woodplanks' || lower === 'pinewood') return 'path';
            if (lower === 'copperbronze' || lower === 'galvanizedsteel') return 'stone';
            const spec = materialSpecs.find((m) => m.name === matName || m.id === matName);
            if (spec && /^\d+$/.test(spec.id)) return spec.id;
            return null;
          };
          for (let gz = 0; gz < at.depth; gz++) {
            for (let gx = 0; gx < at.width; gx++) {
              const idx = gz * at.width + gx;
              const wx = at.originX + gx;
              const wz = at.originZ + gz;
              const dh = at.heights[idx] - bt.heights[idx];
              if (Math.abs(dh) > 0.001) {
                cmds.push(
                  dh > 0
                    ? `raise ${wx} ${wz} ${Number(dh.toFixed(3))}`
                    : `dig ${wx} ${wz} ${Number((-dh).toFixed(3))}`
                );
              }
              if (at.materials[idx] !== bt.materials[idx]) {
                const tok = paintToken(at.materials[idx]);
                if (tok) cmds.push(`paint ${wx} ${wz} ${tok}`);
                else skippedPaint++;
              }
              const dm = at.moisture[idx] - bt.moisture[idx];
              if (dm > 0.01) cmds.push(`pour ${wx} ${wz} ${Number(dm.toFixed(2))}`);
              else if (dm < -0.01) cmds.push(`water ${wx} ${wz} ${Number(Math.max(0, at.moisture[idx]).toFixed(2))}`);
            }
          }
        }
        if (cmds.length === 0) {
          appendLog('Terrain', `${strokeLabelRef.current}: no net terrain change sent to core`, 'info');
          return;
        }
        setUndoStack((prev) => [
          ...prev.slice(-(settings.undoCap - 1)),
          { id: `tx_${Date.now()}_terrain`, label: `${strokeLabelRef.current} (${cmds.length} cells)`, cliCommand: cmds[0], timestamp: nowTime(), before, after },
        ]);
        setRedoStack([]);
        void (async () => {
          let failures = 0;
          let firstErr = '';
          for (const c of cmds.slice(0, 2000)) {
            const res = await bridgeRef.current.call({ type: 'command', command: c, params: {} });
            if (res.type === 'command' && !res.success) {
              failures++;
              if (!firstErr) firstErr = res.error ?? 'refused';
            }
          }
          await pullBridgeSnapshotRef.current();
          appendLog(
            'Terrain',
            `${strokeLabelRef.current}: sent ${cmds.length} core sculpt command(s)${failures > 0 ? ` (${failures} refused, first: ${firstErr})` : ''}${skippedPaint > 0 ? ` (${skippedPaint} paint(s) skipped: material not in core registry)` : ''}`,
            failures > 0 ? 'warn' : 'info'
          );
        })();
        return;
      }

      const tx: TransactionRecord = {
        id: `tx_${Date.now()}_terrain`,
        label: strokeLabelRef.current,
        cliCommand,
        timestamp: nowTime(),
        before,
        after,
      };
      setUndoStack((prev) => [...prev.slice(-(settings.undoCap - 1)), tx]);
      setRedoStack([]);
      appendLog('Terrain', cliCommand, 'info');
    },
    [settings.undoCap, appendLog, isElectronBridge, materialSpecs]
  );

  const resizeTerrainMeters = useCallback(
    async (widthM: number, depthM: number) => {
      const wm = Math.max(20, Math.min(25000, Math.round(widthM)));
      const dm = Math.max(20, Math.min(25000, Math.round(depthM)));
      if (isElectronBridge) {
        const res = await bridgeRef.current.call({
          type: 'command',
          command: `apply_editor_command resize_terrain width_m=${wm} depth_m=${dm}`,
          params: {},
        });
        if (res.type === 'command' && res.success) {
          await pullBridgeSnapshotRef.current();
          appendLog('Terrain', String(res.result ?? `Resized terrain to ${wm}×${dm} m`), 'success');
          notify(`Terrain resized to ${wm} × ${dm} m (1:1 SI)`, 'success');
        } else {
          appendLog('Terrain', `Resize failed: ${String((res as { error?: string }).error ?? 'error')}`, 'error');
        }
      }
    },
    [isElectronBridge, appendLog, notify]
  );

  const expandTerrain = useCallback(
    (direction: 'north' | 'south' | 'east' | 'west' | 'all', cells: number) => {
      const n = Math.max(1, Math.min(40, Math.round(cells)));
      commitWorldEdit(
        `Expand Terrain ${direction} +${n}m`,
        `apply_editor_command expand_terrain dir=${direction} cells=${n}`,
        (draft) => {
          const old = draft.terrain;
          const addN = direction === 'north' || direction === 'all' ? n : 0;
          const addS = direction === 'south' || direction === 'all' ? n : 0;
          const addW = direction === 'west' || direction === 'all' ? n : 0;
          const addE = direction === 'east' || direction === 'all' ? n : 0;

          const newOriginX = old.originX - addW;
          const newOriginZ = old.originZ - addN;
          const newW = old.width + addW + addE;
          const newD = old.depth + addN + addS;

          const heights: number[] = [];
          const materials: string[] = [];
          const moisture: number[] = [];
          const heat: number[] = [];
          const pollution: number[] = [];

          for (let gz = 0; gz < newD; gz++) {
            for (let gx = 0; gx < newW; gx++) {
              const ox = gx - addW;
              const oz = gz - addN;
              if (ox >= 0 && ox < old.width && oz >= 0 && oz < old.depth) {
                const idx = oz * old.width + ox;
                heights.push(old.heights[idx]);
                materials.push(old.materials[idx]);
                moisture.push(old.moisture[idx]);
                heat.push(old.heat[idx]);
                pollution.push(old.pollution[idx]);
              } else {
                const wx = newOriginX + gx + 0.5;
                const wz = newOriginZ + gz + 0.5;
                const h = old.hasTerrain ? getCoastalHeight(wx, wz) : 0;
                heights.push(h);
                materials.push(h < 0.6 ? 'Sand' : 'Topsoil');
                moisture.push(h < 0.3 ? 0.72 : 0.35);
                heat.push(0.38);
                pollution.push(0.02);
              }
            }
          }

          draft.terrain = {
            ...old,
            width: newW,
            depth: newD,
            originX: newOriginX,
            originZ: newOriginZ,
            heights,
            materials,
            moisture,
            heat,
            pollution,
          };
        }
      );
      notify(`Expanded terrain (${direction} +${n}m)`, 'success');
    },
    [commitWorldEdit, notify]
  );

  const toggleTerrainMesh = useCallback(
    (enabled: boolean) => {
      if (isElectronBridge) {
        // Display-only viewport toggle (not sim state): apply locally.
        const draft = cloneSnapshot(worldRef.current);
        draft.terrain.hasTerrain = enabled;
        const tEnt = draft.entities.find((e) => e.id === 'ent_terrain');
        if (tEnt) tEnt.visible = enabled;
        setActiveSnapshot(draft, true);
        appendLog('Command', `Terrain mesh ${enabled ? 'shown' : 'hidden'} (display only)`, 'info');
        return;
      }
      commitWorldEdit(
        enabled ? 'Enable Heightfield Terrain' : 'Remove Heightfield Terrain',
        `apply_editor_command set_terrain enabled=${enabled}`,
        (draft) => {
          draft.terrain.hasTerrain = enabled;
          const tEnt = draft.entities.find((e) => e.id === 'ent_terrain');
          if (tEnt) tEnt.visible = enabled;
        }
      );
    },
    [commitWorldEdit, isElectronBridge, setActiveSnapshot, appendLog]
  );

  const toggleWaterPlane = useCallback(
    (enabled: boolean) => {
      if (isElectronBridge) {
        // Display-only viewport toggle (not sim state): apply locally.
        const draft = cloneSnapshot(worldRef.current);
        draft.terrain.hasWater = enabled;
        const wEnt = draft.entities.find((e) => e.id === 'ent_water');
        if (wEnt) wEnt.visible = enabled;
        setActiveSnapshot(draft, true);
        appendLog('Command', `Water plane ${enabled ? 'shown' : 'hidden'} (display only)`, 'info');
        return;
      }
      commitWorldEdit(
        enabled ? 'Enable Water Volume' : 'Remove Water Volume',
        `apply_editor_command set_water enabled=${enabled}`,
        (draft) => {
          draft.terrain.hasWater = enabled;
          const wEnt = draft.entities.find((e) => e.id === 'ent_water');
          if (wEnt) wEnt.visible = enabled;
        }
      );
    },
    [commitWorldEdit, isElectronBridge, setActiveSnapshot, appendLog]
  );

    // Simulation authority is the Rust core. The renderer only sends tick/play/step
  // requests and renders returned snapshots â€” no physics, aging, buoyancy, or NPC
  // motion is computed in TypeScript (the old JS loop is removed; see FRONTEND_FIXES.md).
  const stepSimTicks = useCallback(
    (ticks = 1) => {
      void (async () => {
        const res = await bridgeRef.current.call({ type: 'tick', steps: ticks });
        setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
        if (res.type === 'tick') {
          if (res.success) setSimTickMsSample(Number(res.time_ms.toFixed(2)));
          else if (bridgeRef.current.kind === 'electron') appendLog('Sim', `Tick refused by Rust core: ${res.error ?? 'unknown'}`, 'error');
        }
        await pullBridgeSnapshotRef.current();
      })();
    },
    [appendLog]
  );

  const applyWeatherScrub = useCallback(
    (yearsDelta: number, tideOffsetM: number) => {
      setAudioWeather((prev) => ({
        ...prev,
        worldAgeScrubYr: yearsDelta,
        tideOffsetM,
      }));
      if (isElectronBridge) {
        void (async () => {
          const res = await bridgeRef.current.call({
            type: 'command',
            command: `weather_scrub years=${yearsDelta} tide=${tideOffsetM.toFixed(2)}`,
            params: { years: yearsDelta, tide: tideOffsetM },
          });
          setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
          if (res.type === 'command' && !res.success) {
            appendLog('Weather', `Rust core refused weather scrub: ${res.error ?? 'unknown'}`, 'error');
            notify('Weather scrub refused by Rust core', 'warn');
            return;
          }
          await pullBridgeSnapshotRef.current();
        })();
        return;
      }
      appendLog('Weather', `Mock preview: weather scrub (+${yearsDelta}yr, tide ${tideOffsetM.toFixed(2)}m) not applied — aging runs in Rust.`, 'warn');
      notify('Mock preview: weather scrub needs the Rust core', 'warn');
    },
    [appendLog, notify, isElectronBridge]
  );

  // While playing, poll lightweight entity-only deltas at ~6.7 Hz (zero 10k-cell terrain JSON, zero deep-clone!).
  useEffect(() => {
    if (simState !== 'running') return;
    let alive = true;
    const id = window.setInterval(() => {
      if (alive) void pullLiveEntitiesRef.current();
    }, 280);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [simState]);

  // Electron: handshake + hydrate once on mount (probe pulls scene + core plugins).
  useEffect(() => {
    if (bridgeRef.current.kind === 'electron') void probeLocalBridge();
  }, []);

  const startSim = useCallback(() => {
    void (async () => {
      // Play-entry snapshot (Electron only): first Play after load/stop
      // saves the edited scene; Stop restores it (see stopSim).
      if (isElectronBridge && !playSnapshotRef.current) {
        try {
          const api = (window as unknown as { niu?: { playSnapshotSave?: () => Promise<{ type?: string; success?: boolean }> } }).niu;
          const snapRes = await api?.playSnapshotSave?.();
          if (snapRes?.type === 'save_scene' && snapRes.success) {
            playSnapshotRef.current = true;
            appendLog('Sim', 'Pre-play scene snapshot saved (Stop will restore it)', 'info');
          }
        } catch { /* snapshot is best-effort; play proceeds */ }
      }
      const res = await bridgeRef.current.call({ type: 'play' });
      setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
      if (res.type === 'play' && res.success) {
        setSimState('running');
        appendLog('Sim', 'Rust core simulation running', 'success');
      } else {
        appendLog('Sim', bridgeRef.current.kind === 'electron' ? 'Rust core refused play' : 'Mock preview: play needs the Rust core (Electron + niu-core).', 'warn');
        notify('Simulation needs the Rust core — see FRONTEND_FIXES.md', 'warn');
      }
    })();
  }, [appendLog, notify]);

  const pauseSim = useCallback(() => {
    void (async () => {
      const res = await bridgeRef.current.call({ type: 'pause' });
      setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
      if (res.type === 'pause' && res.success) {
        setSimState('paused');
        appendLog('Sim', 'Paused by Rust core', 'info');
      } else if (bridgeRef.current.kind === 'electron') {
        appendLog('Sim', 'Rust core refused pause', 'error');
      }
    })();
  }, [appendLog]);

  const resetCoreViaBridge = useCallback(async (): Promise<boolean> => {
    const res = await bridgeRef.current.call({ type: 'reset', seed: settings.splitMixSeed });
    setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
    if (res.type === 'reset' && res.success) {
      setSimState('stopped');
      setSimTick(0);
      setSimTimeSec(0);
      setUndoStack([]);
      setRedoStack([]);
      appendLog('Sim', 'Rust core reset via { type: "reset" }', 'warn');
      notify('Rust core reset cleanly', 'success');
      await pullBridgeSnapshotRef.current();
      return true;
    }
    notify('Core refused reset', 'warn');
    return false;
  }, [appendLog, notify, settings.splitMixSeed]);

  const stopSim = useCallback(() => {
    void (async () => {
      // Restore the pre-play snapshot when one exists (play-session
      // edits/destruction never leak into the edited scene).
      if (isElectronBridge && playSnapshotRef.current) {
        try {
          const api = (window as unknown as { niu?: { playSnapshotLoad?: () => Promise<{ type?: string; success?: boolean }> } }).niu;
          const res = await api?.playSnapshotLoad?.();
          if (res?.type === 'load_scene' && res.success) {
            await bridgeRef.current.call({ type: 'pause' });
            playSnapshotRef.current = false;
            setSimState('paused');
            setSimTimeSec(0);
            appendLog('Sim', 'Stopped: pre-play scene restored', 'success');
            notify('Play stopped — pre-play scene restored', 'success');
            await pullBridgeSnapshotRef.current();
            return;
          }
        } catch { /* fall through to reset */ }
      }
      const res = await bridgeRef.current.call({ type: 'reset', seed: settings.splitMixSeed });
      setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
      if (res.type === 'reset' && res.success) {
        setSimState('stopped');
        setSimTick(0);
        setSimTimeSec(0);
        appendLog('Sim', 'Rust core reset', 'warn');
        await pullBridgeSnapshotRef.current();
      } else {
        setSimState('stopped');
        appendLog('Sim', bridgeRef.current.kind === 'electron' ? 'Rust core refused reset' : 'Mock preview: reset needs the Rust core.', 'warn');
      }
    })();
  }, [appendLog, settings.splitMixSeed]);

  // Skeletal Rig & PD-Muscle Bone Helpers
  const addRigBone = useCallback(
    (parentBoneId: string, customName?: string): RigBone | null => {
      let created: RigBone | null = null;
      setRigState((prev) => {
        const parent = prev.bones.find((b) => b.id === parentBoneId) ?? prev.bones[0];
        if (!parent) return prev;
        let num = prev.bones.length;
        let nextId = `bone_${String(num).padStart(2, '0')}`;
        while (prev.bones.some((b) => b.id === nextId)) {
          num++;
          nextId = `bone_${String(num).padStart(2, '0')}`;
        }
        const dirY = parent.id === 'bone_00' || parent.name.includes('Thigh') || parent.name.includes('Knee') ? -0.26 : 0.22;
        const name = customName?.trim() || `Bone_${String(num).padStart(2, '0')}`;
        created = {
          id: nextId,
          name,
          parentId: parent.id,
          muscleGroup: 'Custom PD Actuator',
          kp: 120,
          kd: 15,
          maxTorque: 150,
          rot: [0, 0, 0],
          limitLabel: 'Ball (-45° .. 45°)',
          segmentMassKg: 1.8,
          capsuleRadiusM: 0.055,
          lengthM: 0.26,
          offset: [0, dirY, 0],
        };
        return {
          ...prev,
          selectedBone: created.id,
          kp: created.kp,
          kd: created.kd,
          bones: [...prev.bones, created],
        };
      });
      if (created) {
        const b = created as RigBone;
        appendLog('Rig', `Added bone "${b.name}" (${b.id}) under ${parentBoneId}`, 'success');
        notify(`Added bone ${b.name}`, 'success');
      }
      return created;
    },
    [appendLog, notify]
  );

  const removeRigBone = useCallback(
    (boneId: string) => {
      if (boneId === 'bone_00') {
        notify('Cannot remove root bone Pelvis (bone_00)', 'warn');
        return;
      }
      let removedName = boneId;
      let removedCount = 0;
      setRigState((prev) => {
        const target = prev.bones.find((b) => b.id === boneId);
        if (!target || target.parentId === null) return prev;
        removedName = target.name;
        const toRemove = new Set<string>([boneId]);
        let added = true;
        while (added) {
          added = false;
          for (const b of prev.bones) {
            if (b.parentId && toRemove.has(b.parentId) && !toRemove.has(b.id)) {
              toRemove.add(b.id);
              added = true;
            }
          }
        }
        removedCount = toRemove.size;
        const remaining = prev.bones.filter((b) => !toRemove.has(b.id));
        const nextSelected = toRemove.has(prev.selectedBone)
          ? remaining.find((b) => b.id === target.parentId)?.id ?? remaining[0]?.id ?? 'bone_00'
          : prev.selectedBone;
        const selBone = remaining.find((b) => b.id === nextSelected);
        return {
          ...prev,
          bones: remaining,
          selectedBone: nextSelected,
          kp: selBone?.kp ?? prev.kp,
          kd: selBone?.kd ?? prev.kd,
        };
      });
      appendLog(
        'Rig',
        `Removed bone "${removedName}" (${removedCount} segment${removedCount === 1 ? '' : 's'})`,
        'warn'
      );
      notify(`Removed bone ${removedName}`, 'info');
    },
    [appendLog, notify]
  );

  const updateRigBone = useCallback((boneId: string, patch: Partial<RigBone>) => {
    setRigState((prev) => ({
      ...prev,
      kp: prev.selectedBone === boneId && patch.kp !== undefined ? patch.kp : prev.kp,
      kd: prev.selectedBone === boneId && patch.kd !== undefined ? patch.kd : prev.kd,
      bones: prev.bones.map((b) => (b.id === boneId ? { ...b, ...patch } : b)),
    }));
  }, []);

  const addRigClip = useCallback(
    (customName?: string) => {
      let clipName = '';
      setRigState((prev) => {
        const idx = prev.clips.length + 1;
        clipName = customName?.trim() || `custom_pd_clip_${idx}`;
        const clip: RigClip = {
          id: `${clipName}_${Date.now().toString(36)}`,
          name: clipName,
          tag: 'PD',
          durationSec: 4.0,
        };
        return {
          ...prev,
          activeClip: clip.id,
          clips: [...prev.clips, clip],
        };
      });
      if (clipName) {
        appendLog('Rig', `Created animation clip "${clipName}"`, 'success');
        notify(`Created clip ${clipName}`, 'success');
      }
    },
    [appendLog, notify]
  );

  const removeRigClip = useCallback(
    (clipId: string) => {
      setRigState((prev) => {
        if (prev.clips.length <= 1) return prev;
        const nextClips = prev.clips.filter((c) => c.id !== clipId);
        const nextActive = prev.activeClip === clipId ? nextClips[0].id : prev.activeClip;
        return { ...prev, clips: nextClips, activeClip: nextActive };
      });
    },
    []
  );

  // Virtual FileSystem & Schema validation
  const updateVirtualFileContent = useCallback(
    (id: string, content: string): { ok: boolean; error?: string } => {
      const target = virtualFiles.find((f) => f.id === id);
      if (!target) return { ok: false, error: 'File not found' };
      if (target.kind === 'json' || target.kind === 'scene') {
        try {
          const parsed = JSON.parse(content);
          if (target.path === 'res://data/materials.json') {
            if (!Array.isArray(parsed.materials) || parsed.materials.length === 0) {
              return { ok: false, error: 'materials.json must contain a non-empty "materials" array.' };
            }
            for (const m of parsed.materials) {
              if (!m.id || !m.name || !m.color) {
                return { ok: false, error: 'Every material needs id, name, and hex color.' };
              }
            }
          }
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid JSON syntax',
          };
        }
      }
      setVirtualFiles((prev) => prev.map((f) => (f.id === id ? { ...f, content } : f)));
      appendLog('FileSystem', `Saved & validated ${target.path}`, 'success');
      notify(`Applied ${target.name}`, 'success');
      return { ok: true };
    },
    [virtualFiles, appendLog, notify]
  );

  const createVirtualFile = useCallback(
    (folder: string, name: string, kind: VirtualFile['kind']) => {
      const cleanName = name.trim();
      if (!cleanName) return;
      const path = `${folder}/${cleanName}`;
      const newFile: VirtualFile = {
        id: `vf_${Date.now()}`,
        name: cleanName,
        path,
        folder,
        kind,
        content:
          kind === 'json'
            ? JSON.stringify({ schema: 'niu.custom.v1', items: [] }, null, 2)
            : kind === 'script'
              ? `# ${cleanName} — NIU command script: one core command per line.\n# Lines starting with # are comments. Run executes via the Rust bridge.\napply_editor_command tick 5\n`
              : `// ${cleanName}`,
      };
      setVirtualFiles((prev) => [...prev, newFile]);
      setSelectedFileId(newFile.id);
      appendLog('FileSystem', `Created ${path}`, 'success');
      notify(`Created ${cleanName}`, 'success');
    },
    [appendLog, notify]
  );

  const renameVirtualFile = useCallback(
    (id: string, newName: string) => {
      const clean = newName.trim();
      if (!clean) return;
      setVirtualFiles((prev) =>
        prev.map((f) =>
          f.id === id ? { ...f, name: clean, path: `${f.folder}/${clean}` } : f
        )
      );
      appendLog('FileSystem', `Renamed file to ${clean}`, 'info');
    },
    [appendLog]
  );

  const duplicateVirtualFile = useCallback(
    (id: string) => {
      const src = virtualFiles.find((f) => f.id === id);
      if (!src) return;
      const copyName = `copy_${src.name}`;
      const copy: VirtualFile = {
        ...src,
        id: `vf_${Date.now()}`,
        name: copyName,
        path: `${src.folder}/${copyName}`,
      };
      setVirtualFiles((prev) => [...prev, copy]);
      setSelectedFileId(copy.id);
      notify(`Duplicated ${src.name}`, 'info');
    },
    [virtualFiles, notify]
  );

  // Real local asset import (reads .glb/.gltf/.obj/.json/.niupack + caches real Three.js geometry)
  const importLocalAssetFiles = useCallback(
    async (files: FileList) => {
      for (const file of Array.from(files)) {
        const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
        const sourcePath = `res://imported/${file.name}`;
        let summary = `${(file.size / 1024).toFixed(1)} KB`;
        let parsedKind = 'Imported Mesh3D';

        if (ext === 'glb' || ext === 'gltf' || ext === 'obj') {
          const parsedMesh = await parseAndCacheMeshAsset(sourcePath, file);
          if (parsedMesh.ok) {
            summary = parsedMesh.boundsText;
          } else {
            summary = parsedMesh.error || summary;
          }
        } else if (ext === 'json') {
          try {
            const text = await file.text();
            const json = JSON.parse(text);
            summary = `JSON Schema (${Object.keys(json).slice(0, 3).join(', ')})`;
            parsedKind = 'JSON Data';
          } catch {
            summary = 'Malformed JSON file';
          }
        }

        const assetId = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_]/g, '_');
        const newAsset: AssetRegistryItem = {
          assetId,
          kind: parsedKind,
          sourcePath,
          provenance: 'Measured',
          bounds: summary,
          links: 'Unlinked',
          category: ext === 'niupack' ? 'pack' : 'model',
          badge: ext.toUpperCase(),
          description: `Imported & geometry-cached locally from disk (${summary}).`,
          replacementHistory: [],
          partKind: 'rock',
        };
        setAssets((prev) => [newAsset, ...prev]);
        appendLog('AssetLib', `Imported & cached ${file.name} (${summary})`, 'success');
        notify(`Imported ${file.name}`, 'success');

        // Persist bytes to the project assets folder (Electron) and
        // register glTF/JSON with the Rust core via importgltf.
        if (isElectronBridge) {
          try {
            const saved = await saveAssetBytesViaElectron(file.name, await file.arrayBuffer());
            if (saved.ok && saved.path) {
              const diskNow = await listElectronAssets();
              const registerOn = diskNow.find((e) => e.name === file.name)?.register ?? true;
              if ((ext === 'gltf' || ext === 'json') && registerOn) {
                const res = await bridgeRef.current.call({
                  type: 'command',
                  command: `importgltf ${assetId} ${saved.path}`,
                  params: {},
                });
                appendLog(
                  'AssetLib',
                  res.type === 'command' && res.success
                    ? `Registered ${assetId} in Rust core (${saved.path})`
                    : `Core importgltf refused ${file.name}: ${res.type === 'command' ? res.error ?? 'unknown' : 'no response'} (bytes saved to disk)`,
                  res.type === 'command' && res.success ? 'success' : 'warn'
                );
              } else if ((ext === 'fbx' || ext === 'glb' || ext === 'obj') && registerOn) {
                // Convert FBX/GLB/OBJ -> self-contained glTF text so the core
                // registers real geometry (meshes/bounds/skins) via
                // importgltf; fall back to metadata registration.
                let registered = false;
                try {
                  const gltfJson = await convertMeshFileToGltfJson(file);
                  const gltfName = `${file.name.replace(/\.[^.]+$/, '')}.gltf`;
                  const gltfSaved = await saveAssetBytesViaElectron(
                    gltfName,
                    typeof gltfJson === 'string'
                      ? (new TextEncoder().encode(gltfJson).buffer as ArrayBuffer)
                      : gltfJson
                  );
                  if (gltfSaved.ok && gltfSaved.path) {
                    const res = await bridgeRef.current.call({
                      type: 'command',
                      command: `importgltf ${assetId} ${gltfSaved.path}`,
                      params: {},
                    });
                    registered = res.type === 'command' && res.success;
                    appendLog(
                      'AssetLib',
                      registered
                        ? `Registered ${file.name} in Rust core via glTF conversion (${gltfSaved.path})`
                        : `Core importgltf refused converted ${gltfName} (original bytes saved to disk)`,
                      registered ? 'success' : 'warn'
                    );
                  }
                } catch {
                  registered = false;
                }
                if (!registered) {
                  const res = await bridgeRef.current.call({
                    type: 'command',
                    command: `register_asset id=${assetId} class=fbx path=${saved.path}`,
                    params: {},
                  });
                  appendLog(
                    'AssetLib',
                    res.type === 'command' && res.success
                      ? `Registered ${file.name} metadata in Rust core (conversion failed; geometry previews locally)`
                      : `Core registration refused ${file.name} (bytes saved to disk)`,
                    res.type === 'command' && res.success ? 'success' : 'warn'
                  );
                }
              } else if (ext === 'gltf' || ext === 'json') {
                appendLog(
                  'AssetLib',
                  `Saved ${file.name} to project assets (core registration off in asset settings)`,
                  'info'
                );
              } else {
                appendLog(
                  'AssetLib',
                  `Saved ${file.name} to project assets at ${saved.path} (FBX/GLB/OBJ register in the core via glTF conversion; other types preview locally)`,
                  'info'
                );
              }
            } else {
              appendLog('AssetLib', `Disk save failed for ${file.name}: ${saved.error ?? 'unknown'}`, 'error');
            }
          } catch {
            /* preview import already succeeded */
          }
        }
      }
    },
    [appendLog, notify, isElectronBridge]
  );

  const replacePlaceholderAsset = useCallback(
    (assetId: string, newSourcePath: string, newLabel: string) => {
      const targetAsset = assets.find((a) => a.assetId === assetId);
      if (!targetAsset) return;
      const applyLocalReplacement = () => {
        // Ensure non-uploaded built-in replacement paths register real high-detail geometry
        registerScannedFallbackMesh(newSourcePath);
        setAssets((prev) =>
          prev.map((a) =>
            a.assetId === assetId
              ? {
                  ...a,
                  kind: 'RigidBody3D',
                  badge: 'Replaced Mesh',
                  isPlaceholder: false,
                  sourcePath: newSourcePath,
                  replacementHistory: [
                    ...a.replacementHistory,
                    `${nowTime()}: ${a.sourcePath} -> ${newSourcePath} (${newLabel})`,
                  ],
                }
              : a
          )
        );
      };
      if (isElectronBridge) {
        // Audit: only flip local placeholder state when the core accepts
        // the replacement (previously flipped unconditionally).
        void (async () => {
          const res = await bridgeRef.current.call({
            type: 'command',
            command: `apply_editor_command replace_placeholder assetId=${assetId} source=${newSourcePath}`,
            params: {},
          });
          if (res.type === 'command' && res.success) {
            applyLocalReplacement();
            notify(`Replaced TRIG-CLAY placeholder (${assetId}) preserving entity IDs`, 'success');
          } else {
            notify(
              `Rust core refused placeholder replacement: ${res.type === 'command' ? res.error ?? 'unknown error' : 'no response'}`,
              'error'
            );
          }
        })();
        return;
      }
      applyLocalReplacement();

      commitWorldEdit(
        `Replace placeholder ${assetId}`,
        `apply_editor_command replace_placeholder assetId=${assetId} source=${newSourcePath}`,
        (draft) => {
          for (const ent of draft.entities) {
            if (ent.assetId === assetId) {
              ent.isPlaceholder = false;
              ent.sourcePath = newSourcePath;
              ent.replacementHistory = [
                ...(ent.replacementHistory ?? []),
                `${nowTime()}: Replaced with ${newLabel}`,
              ];
            }
          }
        }
      );
      notify(`Replaced TRIG-CLAY placeholder (${assetId}) preserving entity IDs`, 'success');
    },
    [assets, commitWorldEdit, notify, isElectronBridge]
  );

  // Settings & Device Tier Guard
  const updateSettings = useCallback(
    (patch: Partial<EngineSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (next.deviceTier !== 'standard' && next.granularBackend === 'dem_gpu') {
          next.granularBackend = 'rigid_only';
          appendLog(
            'TierGuard',
            `Refused dem_gpu on device tier "${next.deviceTier}" — reverted to rigid_only.`,
            'warn'
          );
          notify(`DEM GPU refused on ${next.deviceTier} tier (reverted to Rigid Only)`, 'warn');
        }
        return next;
      });
    },
    [appendLog, notify]
  );

  const toggleDisplayFlag = useCallback((key: keyof DisplayFlags) => {
    setDisplayFlags((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const toggleModule = useCallback(
    (key: keyof EngineModules) => {
      setModules((prev) => {
        const nextVal = !prev[key];
        appendLog('Modules', `${key.toUpperCase()} module ${nextVal ? 'enabled' : 'disabled'}`, 'info');
        return { ...prev, [key]: nextVal };
      });
    },
    [appendLog]
  );

  // Plugins
  const togglePlugin = useCallback(
    (id: string) => {
      const target = plugins.find((p) => p.id === id);
      if (!target) return;

      if (!target.enabled) {
        if (target.tierRequirement === 'Standard Only' && settings.deviceTier !== 'standard') {
          notify(`Refused: ${target.name} requires Standard device tier`, 'error');
          appendLog('Plugin', `Refused enabling ${target.id} on ${settings.deviceTier} tier`, 'error');
          return;
        }
        const missingDeps = target.dependencies.filter(
          (depId) => !plugins.find((p) => p.id === depId)?.enabled
        );
        if (missingDeps.length > 0) {
          notify(`Enable dependency first: ${missingDeps.join(', ')}`, 'warn');
          return;
        }
      } else {
        const dependents = plugins.filter((p) => p.enabled && p.dependencies.includes(id));
        if (dependents.length > 0) {
          notify(`Required by enabled plugin: ${dependents.map((d) => d.name).join(', ')}`, 'warn');
          return;
        }
      }

      setPlugins((prev) =>
        prev.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p))
      );
      appendLog('Plugin', `${!target.enabled ? 'Enabled' : 'Disabled'} ${target.name}`, 'info');
    },
    [plugins, settings.deviceTier, notify, appendLog]
  );

  const installPluginManifest = useCallback(
    (rawJson: string): { ok: boolean; error?: string } => {
      try {
        const p = JSON.parse(rawJson) as Partial<PluginManifest>;
        if (!p.id || !p.name || !p.version) {
          return { ok: false, error: 'Manifest requires "id", "name", and "version".' };
        }
        const manifest: PluginManifest = {
          id: p.id,
          name: p.name,
          version: p.version,
          apiVersion: p.apiVersion || 'niu-plugin/v1',
          runtime: p.runtime === 'Native Rust/CUDA' ? 'Native Rust/CUDA' : 'Wasm Sandboxed',
          category: p.category || 'Content Pack',
          enabled: false,
          tierRequirement: p.tierRequirement || 'Any',
          dependencies: Array.isArray(p.dependencies) ? p.dependencies : [],
          permissions: Array.isArray(p.permissions) ? p.permissions : ['scene.read'],
          provides: Array.isArray(p.provides) ? p.provides : ['CustomComponent'],
          vramEstimateMb: Number(p.vramEstimateMb ?? 16),
          cpuEstimateMs: Number(p.cpuEstimateMs ?? 0.5),
          status: 'Implemented',
          description: p.description || 'User-installed NIU modular plugin manifest.',
        };
        setPlugins((prev) => [manifest, ...prev.filter((x) => x.id !== manifest.id)]);
        notify(`Installed plugin ${manifest.name}`, 'success');
        appendLog('Plugin', `Installed manifest ${manifest.id} v${manifest.version}`, 'success');
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Invalid manifest JSON' };
      }
    },
    [notify, appendLog]
  );

  const removePlugin = useCallback(
    (id: string) => {
      const target = plugins.find((p) => p.id === id);
      if (!target) return;
      if (target.enabled) {
        notify('Disable plugin before uninstalling', 'warn');
        return;
      }
      setPlugins((prev) => prev.filter((p) => p.id !== id));
      notify(`Uninstalled ${target.name}`, 'info');
    },
    [plugins, notify]
  );

  // CLI / Agent Command Executor
  const executeCliCommand = useCallback(
    (rawCmd: string): { ok: boolean; output: string } => {
      const trimmed = rawCmd.trim();
      if (!trimmed) return { ok: false, output: 'Empty command' };

      const normalized = trimmed.startsWith('apply_editor_command ')
        ? trimmed.slice('apply_editor_command '.length).trim()
        : trimmed;

      const tokens = normalized.split(/\s+/);
      const action = tokens[0];
      const kv: Record<string, string> = {};
      for (const tok of tokens.slice(1)) {
        const eq = tok.indexOf('=');
        if (eq > 0) {
          kv[tok.slice(0, eq)] = tok.slice(eq + 1);
        }
      }

      if (action === 'spawn_entity') {
        // Full-field spawns (size=/y=/overlap=) go verbatim to the core —
        // the local spawnEntity regeneration would drop those fields.
        if (isElectronBridge && (kv.size !== undefined || kv.y !== undefined || kv.overlap !== undefined)) {
          void bridgeRef.current.call({ type: 'command', command: trimmed, params: {} }).then(async (res) => {
            if (res.type === 'command') {
              appendLog('CLI', res.success ? `${trimmed} -> ok` : `${trimmed} refused: ${res.error}`, res.success ? 'info' : 'error');
            }
            await pullBridgeSnapshotRef.current();
          });
          return { ok: true, output: `Sent to Rust core: ${trimmed}` };
        }
        const kind = (kv.kind as PartKind) || 'prop';
        const x = kv.x !== undefined ? Number(kv.x) : 0;
        const z = kv.z !== undefined ? Number(kv.z) : 0;
        const ent = spawnEntity(kind, kv.name, [isNaN(x) ? 0 : x, isNaN(z) ? 0 : z]);
        return { ok: true, output: `Spawned ${ent.name} (${ent.id}) at ${ent.position.join(', ')}` };
      }

      if (action === 'delete_entity' && kv.id) {
        deleteEntity(kv.id);
        return { ok: true, output: `Deleted ${kv.id}` };
      }

      if (action === 'move_entity' && kv.id) {
        const ent = worldRef.current.entities.find((e) => e.id === kv.id);
        if (!ent) return { ok: false, output: `Entity ${kv.id} not found` };
        const x = kv.x !== undefined ? Number(kv.x) : ent.position[0];
        const y = kv.y !== undefined ? Number(kv.y) : ent.position[1];
        const z = kv.z !== undefined ? Number(kv.z) : ent.position[2];
        updateEntity(kv.id, { position: [x, y, z] }, `CLI Move ${ent.name}`, trimmed);
        return { ok: true, output: `Moved ${ent.name} to [${x}, ${y}, ${z}]` };
      }

      if (action === 'set_exposure' && kv.id) {
        const ent = worldRef.current.entities.find((e) => e.id === kv.id);
        if (!ent) return { ok: false, output: `Entity ${kv.id} not found` };
        applyMaterialExposure(
          ent.id,
          kv.material || ent.material,
          kv.years !== undefined ? Number(kv.years) : ent.years,
          kv.sunUv !== undefined ? Number(kv.sunUv) : ent.sunUv,
          kv.hydration !== undefined ? Number(kv.hydration) : ent.hydration,
          kv.saltMolKg !== undefined ? Number(kv.saltMolKg) : ent.saltMolKg
        );
        return { ok: true, output: `Updated exposure on ${ent.name}` };
      }

      if (action === 'set_mass' && kv.id && kv.massKg) {
        const ent = worldRef.current.entities.find((e) => e.id === kv.id);
        if (!ent) return { ok: false, output: `Entity ${kv.id} not found` };
        updateEntity(ent.id, { massKg: Number(kv.massKg) }, `Set mass ${ent.name}`, trimmed);
        return { ok: true, output: `Set ${ent.name} massKg=${kv.massKg}` };
      }

      if (action === 'add_component' && kv.id && kv.component) {
        addEntityComponent(kv.id, kv.component);
        return { ok: true, output: `Added ${kv.component} to ${kv.id}` };
      }

      if (action === 'expand_terrain') {
        const dir = (kv.dir as 'north' | 'south' | 'east' | 'west' | 'all') || 'east';
        const cells = Number(kv.cells || 10);
        expandTerrain(dir, cells);
        return { ok: true, output: `Expanded terrain ${dir} +${cells}m` };
      }

      if (action === 'step_sim') {
        const n = Number(kv.ticks || 10);
        stepSimTicks(n);
        return { ok: true, output: `Stepped simulation +${n} ticks` };
      }

      if (action === 'set_chunk') {
        const cx = Number(kv.cx || 0);
        const cz = Number(kv.cz || 0);
        setActiveChunk(cx, cz);
        return { ok: true, output: `Selected chunk (${cx}, ${cz})` };
      }

      if (action === 'reparent_entity' && kv.id && kv.parent) {
        reparentEntity(kv.id, kv.parent);
        return { ok: true, output: `Reparented ${kv.id} under ${kv.parent}` };
      }

      // Audit B10: anything the local parser doesn't handle goes verbatim
      // to the Rust core in Electron mode (the core owns the full command
      // language: transform, raise/dig/paint, weather_scrub, help, ...).
      if (isElectronBridge) {
        void bridgeRef.current.call({ type: 'command', command: trimmed, params: {} }).then(async (res) => {
          if (res.type === 'command') {
            appendLog(
              'CLI',
              res.success
                ? `${trimmed} -> ${typeof res.result === 'string' ? res.result : 'ok'}`
                : `${trimmed} refused: ${res.error}`,
              res.success ? 'info' : 'error'
            );
          }
          await pullBridgeSnapshotRef.current();
        });
        return { ok: true, output: `Sent to Rust core: ${trimmed}` };
      }

      return {
        ok: false,
        output: `Unknown command "${action}" in mock preview. Try: spawn_entity, move_entity, reparent_entity, set_exposure, set_mass, add_component, expand_terrain, step_sim, set_chunk.`,
      };
    },
    [
      spawnEntity,
      deleteEntity,
      reparentEntity,
      updateEntity,
      applyMaterialExposure,
      addEntityComponent,
      expandTerrain,
      stepSimTicks,
      setActiveChunk,
      isElectronBridge,
      appendLog,
    ]
  );

  const runBridgeCommands = useCallback(
    async (
      commands: string[]
    ): Promise<Array<{ command: string; ok: boolean; output: string }>> => {
      const results: Array<{ command: string; ok: boolean; output: string }> = [];
      if (isElectronBridge) {
        for (const command of commands) {
          const res = await bridgeRef.current.call({ type: 'command', command, params: {} });
          setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
          if (res.type === 'command') {
            results.push({
              command,
              ok: res.success,
              output: res.success
                ? typeof res.result === 'string'
                  ? res.result
                  : JSON.stringify(res.result ?? 'ok')
                : (res.error ?? 'refused by Rust core'),
            });
          } else {
            results.push({ command, ok: false, output: 'no response from Rust core' });
          }
        }
        await pullBridgeSnapshotRef.current();
        return results;
      }
      for (const command of commands) {
        const r = executeCliCommand(command);
        results.push({ command, ok: r.ok, output: r.output });
      }
      return results;
    },
    [isElectronBridge, executeCliCommand]
  );

  type ElectronApi = {
    installPlugin?: () => Promise<{ ok: boolean; name?: string; error?: string }>;
    saveAssetBytes?: (name: string, bytes: ArrayBuffer) => Promise<{ ok: boolean; path?: string; name?: string; guid?: string; error?: string }>;
    listAssets?: () => Promise<ElectronAssetEntry[]>;
    setAssetSettings?: (name: string, settings: { scale?: number; register?: boolean }) => Promise<{ ok: boolean; guid?: string; scale?: number; register?: boolean; error?: string }>;
    saveThumb?: (guid: string, bytes: ArrayBuffer) => Promise<{ ok: boolean; thumb?: string; error?: string }>;
    exportProject?: (meta: unknown) => Promise<{ ok: boolean; path?: string; error?: string }>;
    importProject?: () => Promise<{ ok: boolean; meta?: unknown; error?: string }>;
    exportGame?: () => Promise<{ ok: boolean; path?: string; error?: string }>;
    playerMode?: () => Promise<boolean>;
  };
  const electronApi = useCallback((): ElectronApi | null => {
    const w = window as unknown as { niu?: ElectronApi };
    return w.niu && typeof w.niu.installPlugin === 'function' ? w.niu : null;
  }, []);

  const fetchCoreEvents = useCallback(
    async (limit = 100): Promise<CoreEventItem[]> => {
      if (bridgeRef.current.kind !== 'electron') return [];
      const res = await bridgeRef.current.call({ type: 'events', limit });
      if (res.type === 'events') return res.events as CoreEventItem[];
      return [];
    },
    []
  );

  const refreshCorePlugins = useCallback(async () => {
    if (bridgeRef.current.kind !== 'electron') return;
    const rp = await bridgeRef.current.call({ type: 'command', command: 'plugins', params: {} });
    if (rp.type === 'command' && rp.success) setCorePlugins(rp.result as CorePluginInfo[]);
  }, []);

  const installPluginViaElectron = useCallback(async () => {
    const api = electronApi();
    if (!api?.installPlugin) return { ok: false, error: 'Electron bridge required' };
    const r = await api.installPlugin();
    if (!r.ok) return r;
    const res = await runBridgeCommands(['plugin_reload']);
    if (!res[0]?.ok) return { ok: false, error: res[0]?.output ?? 'plugin_reload refused' };
    // Refresh the read-only core strip from the reloaded registry.
    const rp = await bridgeRef.current.call({ type: 'command', command: 'plugins', params: {} });
    if (rp.type === 'command' && rp.success) setCorePlugins(rp.result as CorePluginInfo[]);
    return { ok: true, name: r.name };
  }, [electronApi, runBridgeCommands]);

  const saveAssetBytesViaElectron = useCallback(
    async (name: string, bytes: ArrayBuffer) => {
      const api = electronApi();
      if (!api?.saveAssetBytes) return { ok: false, error: 'Electron bridge required' };
      return api.saveAssetBytes(name, bytes);
    },
    [electronApi]
  );

  const listElectronAssets = useCallback(async (): Promise<ElectronAssetEntry[]> => {
    const api = electronApi();
    if (!api?.listAssets) return [];
    try {
      return await api.listAssets();
    } catch {
      return [];
    }
  }, [electronApi]);

  const setElectronAssetSettings = useCallback(
    async (name: string, patch: { scale?: number; register?: boolean }) => {
      const api = electronApi();
      if (!api?.setAssetSettings) return { ok: false, error: 'Electron bridge required' };
      try {
        return await api.setAssetSettings(name, patch);
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    [electronApi]
  );

  const saveElectronThumb = useCallback(
    async (guid: string, dataUrl: string) => {
      const api = electronApi();
      if (!api?.saveThumb) return { ok: false, error: 'Electron bridge required' };
      try {
        const res = await fetch(dataUrl);
        const buf = await res.arrayBuffer();
        return await api.saveThumb(guid, buf);
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    [electronApi]
  );

  const readLsJson = (key: string): unknown => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const exportProjectViaBridge = useCallback(async () => {
    const api = electronApi();
    if (!api?.exportProject) {
      notify('Project export needs the Electron shell', 'warn');
      return;
    }
    const meta = {
      settings,
      displayFlags,
      shaderGraph,
      rigState,
      scripts: virtualFiles.filter((f) => f.kind === 'script' || f.kind === 'json'),
      prefabs: readLsJson('niu-prefabs-v1'),
      visualScript: readLsJson('niu-visual-script-v1'),
      particleGraph: readLsJson('niu-particle-graph-v1'),
      shaderGraphDoc: readLsJson('niu-shader-graph-v1'),
    };
    const res = await api.exportProject(meta);
    if (res.ok) {
      appendLog('Project', `Exported project to ${res.path ?? 'file'}`, 'success');
      notify('Project exported (.niuproject)', 'success');
    } else if (res.error !== 'cancelled') {
      appendLog('Project', `Project export refused: ${res.error ?? 'unknown'}`, 'error');
      notify(`Project export refused: ${res.error ?? 'unknown'}`, 'warn');
    }
  }, [electronApi, settings, displayFlags, shaderGraph, rigState, virtualFiles, appendLog, notify]);

  const importProjectViaBridge = useCallback(async () => {
    const api = electronApi();
    if (!api?.importProject) {
      notify('Project import needs the Electron shell', 'warn');
      return;
    }
    const res = await api.importProject();
    if (!res.ok) {
      if (res.error !== 'cancelled') {
        appendLog('Project', `Project import refused: ${res.error ?? 'unknown'}`, 'error');
        notify(`Project import refused: ${res.error ?? 'unknown'}`, 'warn');
      }
      return;
    }
    const meta = (res.meta && typeof res.meta === 'object' ? res.meta : {}) as Record<string, unknown>;
    if (meta.settings && typeof meta.settings === 'object') updateSettings(meta.settings as Partial<EngineSettings>);
    if (meta.displayFlags && typeof meta.displayFlags === 'object') setDisplayFlags(meta.displayFlags as DisplayFlags);
    if (meta.shaderGraph && typeof meta.shaderGraph === 'object') setShaderGraph(meta.shaderGraph as ShaderGraphState);
    if (meta.rigState && typeof meta.rigState === 'object') {
      setRigState((prev) => ({ ...prev, ...(meta.rigState as Partial<RigState>), playing: false }));
    }
    if (Array.isArray(meta.scripts)) setVirtualFiles(meta.scripts as VirtualFile[]);
    const putLs = (key: string, val: unknown) => {
      try {
        if (val !== null && val !== undefined) localStorage.setItem(key, JSON.stringify(val));
      } catch { /* storage unavailable */ }
    };
    putLs('niu-prefabs-v1', meta.prefabs);
    putLs('niu-visual-script-v1', meta.visualScript);
    putLs('niu-particle-graph-v1', meta.particleGraph);
    putLs('niu-shader-graph-v1', meta.shaderGraphDoc);
    playSnapshotRef.current = false;
    appendLog('Project', 'Project imported (core scene loaded, editor meta applied)', 'success');
    notify('Project imported', 'success');
    await pullBridgeSnapshotRef.current();
  }, [electronApi, updateSettings, appendLog, notify]);

  const exportGameViaBridge = useCallback(async () => {
    const api = electronApi();
    if (!api?.exportGame) {
      notify('Playable export needs the Electron shell', 'warn');
      return;
    }
    const res = await api.exportGame();
    if (res.ok) {
      appendLog('Project', `Playable build exported to ${res.path ?? 'folder'} (run start.bat)`, 'success');
      notify('Playable build exported — run start.bat in that folder', 'success');
    } else if (res.error !== 'cancelled') {
      appendLog('Project', `Playable export refused: ${res.error ?? 'unknown'}`, 'error');
      notify(`Playable export refused: ${res.error ?? 'unknown'}`, 'warn');
    }
  }, [electronApi, appendLog, notify]);

  const defineCoreScript = useCallback(
    async (name: string, lines: string[]): Promise<boolean> => {
      if (!isElectronBridge) return false;
      try {
        const call = bridgeRef.current.call as (r: unknown) => Promise<Record<string, unknown>>;
        const res = await call({ type: 'script_define', name, lines });
        if (res && res['type'] === 'command' && res['success'] === true) {
          setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    [isElectronBridge]
  );

  const applyAgentProposal = useCallback(
    (proposalId: string) => {
      const prop = agentProposals.find((p) => p.id === proposalId);
      if (!prop || prop.status !== 'pending') return;
      for (const op of prop.ops) {
        executeCliCommand(op.cliCommand);
      }
      setAgentProposals((prev) =>
        prev.map((p) => (p.id === proposalId ? { ...p, status: 'applied' } : p))
      );
      notify(`Applied agent proposal: ${prop.agentName}`, 'success');
    },
    [agentProposals, executeCliCommand, notify]
  );

  const rejectAgentProposal = useCallback(
    (proposalId: string) => {
      setAgentProposals((prev) =>
        prev.map((p) => (p.id === proposalId ? { ...p, status: 'rejected' } : p))
      );
      notify('Rejected agent diff proposal', 'info');
    },
    [notify]
  );

  const applyBatchMacro = useCallback(
    (macroKind: 'moss_timber' | 'salt_expose_all' | 'ground_all_props') => {
      commitWorldEdit(
        `Batch Macro: ${macroKind}`,
        `apply_editor_command batch_macro kind=${macroKind}`,
        (draft) => {
          for (const ent of draft.entities) {
            if (
              ent.partKind === 'root' ||
              ent.partKind === 'env' ||
              ent.partKind === 'terrain' ||
              ent.partKind === 'water'
            ) {
              continue;
            }
            if (macroKind === 'moss_timber' && (ent.material === 'WoodPlanks' || ent.material === 'PineWood')) {
              ent.colonization = { organism: 'CoastalMoss', percent: 26 };
              if (!ent.components.includes('Organism:CoastalMoss')) {
                ent.components.push('Organism:CoastalMoss');
              }
            } else if (macroKind === 'salt_expose_all') {
              ent.saltMolKg = settings.ambientSaltMolKg;
              ent.years = Number((ent.years + 2.0).toFixed(1));
            } else if (macroKind === 'ground_all_props') {
              ent.position[1] = sampleTerrainHeight(draft.terrain, ent.position[0], ent.position[2]);
            }
            const { conditionPct } = computeEntityExposure(ent, materialSpecs);
            ent.condition = conditionPct;
          }
        }
      );
      notify(`Executed zero-repetition batch macro: ${macroKind}`, 'success');
    },
    [commitWorldEdit, settings.ambientSaltMolKg, materialSpecs, notify]
  );

  // Discoveries
  const addSimulatedDiscovery = useCallback(() => {
    const nextId = `disc_${Date.now().toString(36)}`;
    const next: EmergentDiscovery = {
      id: nextId,
      domain: 'Thermochemical-Mechanical',
      title: 'Saline Mist Galvanic Patina on Oak Barrel Hoops',
      cause: `Ambient salt (${settings.ambientSaltMolKg.toFixed(2)} mol/kg) increases hoop friction roughness by +0.09 while conserving steel mass.`,
      massDeltaKg: 0.0,
      promoted: false,
    };
    setDiscoveries((prev) => [next, ...prev]);
    setCausalEvents((prev) => [
      {
        tick: simTick + 1,
        type: 'Emergent Discovery',
        target: 'prop_02',
        cause: next.title,
        severity: 'success',
      },
      ...prev,
    ]);
    notify('Logged emergent simulation discovery', 'success');
  }, [settings.ambientSaltMolKg, simTick, notify]);

  const promoteDiscovery = useCallback(
    (id: string) => {
      const d = discoveries.find((x) => x.id === id);
      if (!d || d.promoted) return;
      setDiscoveries((prev) => prev.map((x) => (x.id === id ? { ...x, promoted: true } : x)));
      const patternsFile = virtualFiles.find((f) => f.path === 'res://data/patterns.json');
      if (patternsFile) {
        try {
          const parsed = JSON.parse(patternsFile.content);
          parsed.patterns = [
            ...(parsed.patterns || []),
            {
              id: d.id,
              condition: d.domain,
              outcome: d.title,
            },
          ];
          updateVirtualFileContent(patternsFile.id, JSON.stringify(parsed, null, 2));
        } catch {
          // ignore
        }
      }
      notify(`Promoted "${d.title}" to patterns.json`, 'success');
    },
    [discoveries, virtualFiles, updateVirtualFileContent, notify]
  );

  // Rust scene snapshot export/import + bridge save (no renderer save format)
    const saveSceneViaBridge = useCallback(async () => {
    const res = await bridgeRef.current.saveScene();
    setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
    if (res.type === 'save_scene' && res.success) {
      setSceneTabs((prev) => prev.map((t) => (t.id === activeTabId ? { ...t, dirty: false } : t)));
      appendLog('Save', `Saved scene to ${res.path ?? 'file'} (Rust core)`, 'success');
      playChime();
      notify('Scene saved by Rust core', 'success');
    } else {
      const msg = res.type === 'save_scene' ? (res.error ?? 'save refused') : 'no response from bridge';
      if (msg !== 'cancelled') playBuzz();
      appendLog('Save', `Save refused: ${msg}`, 'error');
      notify('Save needs Electron + Rust core (native dialog)', 'warn');
    }
  }, [activeTabId, appendLog, notify]);

  // Audit B7: authoritative open — main process owns the native dialog AND
  // the load_scene bridge call (preload loadScenePath returns the core
  // load_scene response; cancelled is reported as error='cancelled').
  const openSceneViaBridge = useCallback(async () => {
    const w = window as unknown as {
      niu?: {
        loadScenePath?: () => Promise<{
          type: string;
          success?: boolean;
          path?: string | null;
          entities?: number | null;
          error?: string | null;
        } | null>;
      };
    };
    if (!w.niu?.loadScenePath) {
      notify('Scene open needs the Electron bridge (native dialog unavailable)', 'warn');
      return;
    }
    const res = await w.niu.loadScenePath();
    if (!res || res.error === 'cancelled') return;
    setBridgeStatus((prev) => ({ ...prev, commandsSent: prev.commandsSent + 1 }));
    if (res.type === 'load_scene' && res.success) {
      playSnapshotRef.current = false;
      appendLog('Open', `Loaded scene from ${res.path ?? 'file'} (${res.entities ?? '?'} entities)`, 'success');
      notify('Scene loaded by Rust core', 'success');
      await pullBridgeSnapshotRef.current();
    } else {
      const msg = res.error ?? 'load refused';
      appendLog('Open', `Load refused: ${msg}`, 'error');
      notify(`Rust core refused scene load: ${msg}`, 'error');
    }
  }, [appendLog, notify]);

  // Exports the last Rust-shaped scene snapshot (protocol.ts `scene` response).
  // Browser-preview convenience only â€” authoritative saving is bridge save_scene.
  const exportRustSceneSnapshot = useCallback(() => {
    const payload = {
      type: 'scene',
      version: 1,
      tick: simTick,
      entities: worldRef.current.entities
        .filter((e) => e.partKind !== 'root')
        .map((e) => ({
          id: e.id,
          name: e.name,
          entity_type: e.assetId,
          position: e.position,
          rotation: e.rotation,
          scale: e.scale,
        })),
      // Animation rig + clips travel with exported scene snapshots
      // (bridge save_scene core files stay pure Rust; see import).
      niuMeta: {
        rig: {
          selectedBone: rigState.selectedBone,
          activeClip: rigState.activeClip,
          kp: rigState.kp,
          kd: rigState.kd,
          softTissuePreset: rigState.softTissuePreset,
          softRigidity: rigState.softRigidity,
          softDamping: rigState.softDamping,
          softMass: rigState.softMass,
          softSquash: rigState.softSquash,
          onionSkin: rigState.onionSkin,
          impulseForce: rigState.impulseForce,
          keyframes: rigState.keyframes,
          clips: rigState.clips,
          tracks: rigState.tracks ?? [],
        },
      },
    };
    return JSON.stringify(payload, null, 2);
  }, [simTick, rigState]);

  const importRustSceneSnapshot = useCallback(
    (raw: string): { ok: boolean; error?: string } => {
      try {
        const parsed = JSON.parse(raw);
        if (parsed.type !== 'scene' || !Array.isArray(parsed.entities)) {
          return { ok: false, error: 'Unsupported file: expected a Rust scene snapshot ({ type: "scene", entities: [...] }).' };
        }
        for (const e of parsed.entities) {
          if (!e || typeof e.id !== 'string' || !Array.isArray(e.position) || e.position.length !== 3) {
            return { ok: false, error: 'Corrupted entity entry in scene file.' };
          }
        }
        // Animation clips saved in the snapshot restore onto the rig.
        const savedRig = (parsed as { niuMeta?: { rig?: Partial<RigState> } }).niuMeta?.rig;
        if (savedRig && typeof savedRig === 'object') {
          setRigState((prev) => ({ ...prev, ...savedRig, playing: false }));
          appendLog('Load', 'Animation rig/clips restored from scene snapshot', 'success');
        }
        if (isElectronBridge) {
          appendLog('Load', 'Scene file parsed, but authoritative loading uses bridge load_scene with a native path dialog (implementation phase).', 'warn');
          notify('Use Open via the Electron bridge to load scenes', 'warn');
          return { ok: false, error: 'Authoritative load requires the Electron bridge load_scene path.' };
        }
        const nodes = protocolEntitiesToNodes(parsed.entities as CoreEntitySnapshot[]);
        const cur = cloneSnapshot(worldRef.current);
        const keep = cur.entities.filter((e) => e.partKind === 'root' || e.partKind === 'env');
        cur.entities = [...keep, ...nodes];
        if (!cur.entities.some((e) => e.id === cur.selectedId)) cur.selectedId = cur.entities[0]?.id ?? 'root_main';
        cur.selectedIds = [cur.selectedId];
        setActiveSnapshot(cur, false);
        setUndoStack([]);
        setRedoStack([]);
        appendLog('Load', `Imported scene snapshot as mock preview (${nodes.length} entities)`, 'success');
        notify('Imported scene snapshot (mock preview)', 'success');
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Invalid scene JSON' };
      }
    },
    [setActiveSnapshot, appendLog, notify, isElectronBridge]
  );

  const recoverAutosave = useCallback(() => {
    setHasAutosaveRecovery(false);
    appendLog('Save', 'Autosave/recovery is handled by the Rust core + Electron main (implementation phase); nothing to recover in the renderer.', 'warn');
    notify('Autosave is managed by the Rust core — nothing to recover here', 'info');
  }, [appendLog, notify]);

  const recoverAutosaveViaBridge = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    const api = (window as unknown as { niu?: { recoverAutosave?: () => Promise<{ type?: string; success?: boolean; error?: string }> } }).niu;
    if (api?.recoverAutosave) {
      try {
        const res = await api.recoverAutosave();
        if (res?.type === 'load_scene' && res.success) {
          setHasAutosaveRecovery(false);
          await pullBridgeSnapshotRef.current();
          appendLog('Save', 'Recovered autosave from Electron shell.', 'success');
          notify('Recovered autosave', 'success');
          return { ok: true };
        }
        const err = String(res?.error ?? 'No autosave found');
        appendLog('Save', `Autosave recovery failed: ${err}`, 'warn');
        notify(`Autosave recovery failed: ${err}`, 'warn');
        return { ok: false, error: err };
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        notify(`Autosave recovery error: ${err}`, 'error');
        return { ok: false, error: err };
      }
    }
    recoverAutosave();
    return { ok: false, error: 'Autosave recovery requires Electron shell' };
  }, [recoverAutosave, appendLog, notify]);

  const discardAutosave = useCallback(() => {
    setHasAutosaveRecovery(false);
  }, []);

  // Bridge handshake + authoritative snapshot pull over the stdio protocol
  // (src/bridge). No HTTP, no ports, no JS-side world format.
  const probeLocalBridge = useCallback(async () => {
    try {
      const hello = await bridgeRef.current.call({ type: 'hello' });
      const status = await bridgeRef.current.call({ type: 'status' });
      setBridgeStatus((prev) => ({
        ...prev,
        mode: bridgeRef.current.kind === 'electron' ? 'Embedded Core' : 'Mock Preview',
        endpoint: bridgeRef.current.label,
        lastProbeAt: nowTime(),
        lastError: bridgeRef.current.kind === 'mock' ? 'Mock bridge only — no Rust world. Electron + niu-core (stdio) required.' : null,
        commandsSent: prev.commandsSent + 2,
      }));
      if (hello.type === 'hello') appendLog('NIUBridge', `Handshake ok: ${hello.engine} protocol v${hello.protocol}`, 'success');
      if (status.type === 'status') {
        setSimTick(status.tick);
        setSimState(status.running ? 'running' : 'paused');
      }
      if (bridgeRef.current.kind === 'electron') {
        // Hydrate once on connect so hierarchy/items show Rust entities
        // without waiting for the first play/mutation pull.
        void pullBridgeSnapshotRef.current();
        try {
          const rp = await bridgeRef.current.call({ type: 'command', command: 'plugins', params: {} });
          if (rp.type === 'command' && rp.success && Array.isArray(rp.result)) {
            setCorePlugins(rp.result as CorePluginInfo[]);
          }
        } catch { /* core plugin listing is best-effort */ }
      }
      if (bridgeRef.current.kind === 'mock') notify('Mock preview — no Rust world connected', 'warn');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'bridge error';
      setBridgeStatus((prev) => ({ ...prev, lastProbeAt: nowTime(), lastError: msg }));
      appendLog('NIUBridge', `Bridge probe failed: ${msg}`, 'error');
    }
  }, [appendLog, notify]);

  const pullBridgeSnapshot = useCallback(async () => {
    if (bridgeRef.current.kind === 'mock') {
      // Preview world is local-only; an empty mock scene must never wipe it.
      setBridgeStatus((prev) => ({ ...prev, lastProbeAt: nowTime(), lastError: 'Mock bridge only — no Rust world. Electron + niu-core (stdio) required.' }));
      return;
    }
    try {
      const [res, metricsRes] = await Promise.all([
        bridgeRef.current.call({ type: 'scene' }),
        bridgeRef.current.call({ type: 'metrics' }),
      ]);
      if (metricsRes.type === 'metrics') {
        setSimTick(metricsRes.tick);
        setSimTickMsSample(Number(metricsRes.tick_time_ms.toFixed(2)));
      }
      if (res.type !== 'scene') {
        appendLog('NIUBridge', `Unexpected scene response: ${res.type}`, 'error');
        return;
      }
      setSimTick(res.tick);
      {
        const tpd = Math.max(1, Number(res.ticks_per_day ?? 24));
        const dl = Math.max(1, Number(res.day_length_irl_sec ?? 1800));
        const hod = Number.isFinite(res.hour_of_day)
          ? Number(res.hour_of_day)
          : ((res.tick % tpd) * 24) / tpd;
        setWorldTime({
          day: Math.floor(res.tick / tpd) + 1,
          hourOfDay: hod,
          ticksPerDay: tpd,
          dayLengthIrlSec: dl,
        });
      }
      const nodes = protocolEntitiesToNodes(res.entities);
      const cur = cloneSnapshot(worldRef.current);
      // Authoritative terrain grid from Rust (scene v2). Sparse cells (islands
      // outside the bounding box) stay at the fill defaults; empty terrain
      // keeps the local preview grid untouched (mock preview never wipes).
      if (res.terrain && res.terrain.length > 0) {
        const cells: TerrainCellSnapshot[] = res.terrain;
        if (coreMaterialNamesRef.current.size === 0) {
          try {
            const mr = await bridgeRef.current.call({ type: 'command', command: 'materials', params: {} });
            if (mr.type === 'command' && mr.success && typeof mr.result === 'string') {
              for (const line of mr.result.split('\n').slice(1)) {
                const sep = line.indexOf(':');
                if (sep > 0) {
                  const idNum = Number(line.slice(0, sep));
                  if (Number.isFinite(idNum)) coreMaterialNamesRef.current.set(idNum, line.slice(sep + 1));
                }
              }
            }
          } catch { /* colors fall back to grey until names resolve */ }
        }
        let minGx = Infinity, minGz = Infinity, maxGx = -Infinity, maxGz = -Infinity;
        for (const c of cells) {
          if (c.gx < minGx) minGx = c.gx;
          if (c.gx > maxGx) maxGx = c.gx;
          if (c.gz < minGz) minGz = c.gz;
          if (c.gz > maxGz) maxGz = c.gz;
        }
        const DEFAULT_CORE_MATS: Record<number, string> = {
          0: 'Dirt',
          1: 'Clay',
          2: 'Sand',
          3: 'Stone',
          4: 'Path',
          5: 'Mud',
          6: 'Grass',
          7: 'Gravel',
          8: 'Farmland',
        };
        const width = maxGx - minGx + 1;
        const depth = maxGz - minGz + 1;
        const heights = new Array<number>(width * depth).fill(0);
        const materials = new Array<string>(width * depth).fill('Dirt');
        const moisture = new Array<number>(width * depth).fill(0);
        const heat = new Array<number>(width * depth).fill(0);
        const pollution = new Array<number>(width * depth).fill(0);
        let minHeight = Infinity;
        let basinWaterSum = 0;
        let basinCount = 0;
        let wetCount = 0;
        for (const c of cells) {
          const idx = (c.gz - minGz) * width + (c.gx - minGx);
          heights[idx] = c.height;
          if (c.height < minHeight) minHeight = c.height;
          materials[idx] =
            DEFAULT_CORE_MATS[c.material] ??
            coreMaterialNamesRef.current.get(c.material) ??
            'Dirt';
          moisture[idx] = Math.min(1, Math.max(0, c.water));
          heat[idx] = c.heat;
          pollution[idx] = c.pollution;
          if (c.water > 0.05) {
            wetCount += 1;
            if (c.height <= 0.25) {
              basinWaterSum += Math.min(0.18, c.height + Math.min(c.water, 0.35));
              basinCount += 1;
            }
          }
        }
        const hasWater = wetCount > 0 || basinCount > 0;
        const waterLevel = hasWater
          ? minHeight < -0.5
            ? -0.35
            : basinCount > 0
              ? basinWaterSum / basinCount
              : minHeight + 0.35
          : Number.isFinite(minHeight)
            ? minHeight - 0.5
            : -0.5;
        const cellSizeM = Math.max(1, Number(res.cell_size_m ?? 1));
        cur.terrain = { width, depth, cellSizeM, originX: minGx, originZ: minGz, hasTerrain: true, hasWater, waterLevel, heights, materials, moisture, heat, pollution };
      }
      const keep = cur.entities.filter((e) => e.partKind === 'root' || e.partKind === 'env');
      cur.entities = [...keep, ...nodes];
      if (!cur.entities.some((e) => e.id === cur.selectedId)) cur.selectedId = cur.entities[0]?.id ?? 'root_main';
      cur.selectedIds = cur.selectedIds?.filter((id) => cur.entities.some((e) => e.id === id)) ?? [cur.selectedId];
      if (cur.selectedIds.length === 0) cur.selectedIds = [cur.selectedId];
      // Reset mass baseline whenever hydrating an authoritative scene snapshot
      const hydratedMass = computeConservationTotals(cur).entityMassKg;
      if (baselineTotalsRef.current === null || (Math.abs(baselineTotalsRef.current - hydratedMass) > 1000 && cur.entities.length > 50)) {
        baselineTotalsRef.current = hydratedMass;
      }
      setActiveSnapshot(cur, false);
      setBridgeStatus((prev) => ({ ...prev, lastProbeAt: nowTime(), lastError: null, mode: 'Embedded Core', endpoint: bridgeRef.current.label }));
      appendLog('NIUBridge', `Hydrated authoritative scene from Rust core (${nodes.length} entities, tick ${res.tick}).`, 'success');
    } catch (err) {
      appendLog('NIUBridge', `Snapshot pull failed: ${err instanceof Error ? err.message : 'bridge error'}`, 'error');
    }
  }, [setActiveSnapshot, appendLog]);
  pullBridgeSnapshotRef.current = pullBridgeSnapshot;

  // Fast playback poll: dispatches high-rate events directly to SceneViewport3D (6.7 Hz, zero React stalls)
  // and throttles React workbench state updates to 1 Hz (every 1000 ms).
  const lastUiSyncMsRef = useRef(0);
  const pullLiveEntities = useCallback(async () => {
    if (bridgeRef.current.kind === 'mock' || pullInFlightRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    pullInFlightRef.current = true;
    try {
      const [entRes, metricsRes] = await Promise.all([
        bridgeRef.current.call({ type: 'entities' }),
        bridgeRef.current.call({ type: 'metrics' }),
      ]);
      const nowMs = performance.now();
      const syncUi = nowMs - lastUiSyncMsRef.current >= 1000;
      let tickOut = -1;
      if (metricsRes.type === 'metrics') {
        tickOut = metricsRes.tick;
        if (syncUi) {
          setSimTick(metricsRes.tick);
          setSimTickMsSample(Number(metricsRes.tick_time_ms.toFixed(2)));
          setWorldTime((prev) => {
            const tpd = Math.max(1, prev.ticksPerDay);
            return {
              ...prev,
              day: Math.floor(metricsRes.tick / tpd) + 1,
              hourOfDay: ((metricsRes.tick % tpd) * 24) / tpd,
            };
          });
        }
      }
      if (entRes.type !== 'entities') return;
      const nodes = protocolEntitiesToNodes(entRes.entities);
      const cur = worldRef.current;
      const keep = cur.entities.filter((e) => e.partKind === 'root' || e.partKind === 'env');
      const nextEntities = [...keep, ...nodes];
      const nextSnap: WorldSnapshot = { ...cur, entities: nextEntities };
      worldRef.current = nextSnap;
      window.dispatchEvent(
        new CustomEvent('niu-live-entities', {
          detail: { entities: nextEntities, tick: tickOut },
        })
      );
      if (syncUi) {
        lastUiSyncMsRef.current = nowMs;
        setActiveSnapshot(nextSnap, false);
      }
    } catch {
      /* ignore transient playback poll errors */
    } finally {
      pullInFlightRef.current = false;
    }
  }, [setActiveSnapshot]);
  pullLiveEntitiesRef.current = pullLiveEntities;

  const deterministicHash = useMemo(
    () => computeDeterministicHash(world, simTick, settings.splitMixSeed),
    [world, simTick, settings.splitMixSeed]
  );

  // Single authoritative global keyboard shortcuts (Undo/Redo/Save/Duplicate/Delete/Tools)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        e.preventDefault();
        redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveSceneViaBridge();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && !isEditingText) {
        e.preventDefault();
        setShowNewProjectModal(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !isEditingText && activeWorkspace === '3d') {
        e.preventDefault();
        spawnEntity('primitive', 'New Node', [0, 0]);
        return;
      }
      // Transport shortcuts promised by the top-bar titles (audit: were
      // previously unimplemented hints only).
      if (e.key === 'F5') {
        e.preventDefault();
        startSim();
        return;
      }
      if (e.key === 'F7') {
        e.preventDefault();
        pauseSim();
        return;
      }
      if (e.key === 'F10') {
        e.preventDefault();
        stepSimTicks(1);
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        stopSim();
        return;
      }
      if (isEditingText) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateEntity(worldRef.current.selectedId);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (activeWorkspace === '3d') {
          e.preventDefault();
          deleteEntity(worldRef.current.selectedId);
        }
        return;
      }
      if (activeWorkspace === '3d') {
        const k = e.key.toLowerCase();
        const rmbFly = Boolean((window as unknown as { __niuRmbFlyActive?: boolean }).__niuRmbFlyActive);
        if (!rmbFly) {
          if (k === 'q') {
            setToolMode('objects');
            setActiveTool('Select');
          } else if (k === 'w') {
            setToolMode('objects');
            setActiveTool('Move');
          } else if (k === 'e') {
            setToolMode('objects');
            setActiveTool('Rotate');
          } else if (k === 'r') {
            setToolMode('objects');
            setActiveTool('Scale');
          } else if (k === 'p') {
            setActiveTool('Place');
          } else if (k === 'f') {
            triggerFocusSelected();
          } else if (k === 'escape') {
            setArmedPaletteId(null);
            setActiveTool('Select');
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undo,
    redo,
    saveSceneViaBridge,
    startSim,
    pauseSim,
    stepSimTicks,
    stopSim,
    duplicateEntity,
    deleteEntity,
    activeWorkspace,
    triggerFocusSelected,
    notify,
  ]);

  const value: NiuEngineContextValue = {
    activeWorkspace,
    setActiveWorkspace,
    toolMode,
    setToolMode,
    activeTool,
    setActiveTool,
    viewMode,
    setViewMode,
    cameraPreset,
    setCameraPreset,
    cameraFocusSeq,
    triggerFocusSelected,
    brushRadius,
    setBrushRadius,
    brushStrength,
    setBrushStrength,
    paintMaterial,
    setPaintMaterial,
    armedPaletteId,
    setArmedPaletteId,
    showWorkshopModal,
    setShowWorkshopModal,
    showRoadmapModal,
    setShowRoadmapModal,
    showNewProjectModal,
    setShowNewProjectModal,
    sceneTabs,
    activeTabId,
    activeTab,
    world,
    selectedEntity,
    selectedIds,
    activeChunkTelemetry,
    runtimeMetrics,
    switchSceneTab,
    createBlankSceneTab,
    createNewProject,
    closeSceneTab,
    selectEntity,
    undoStack,
    redoStack,
    canUndo: isElectronBridge || undoStack.length > 0,
    canRedo: isElectronBridge || redoStack.length > 0,
    undo,
    redo,
    commitWorldEdit,
    spawnEntity,
    duplicateEntity,
    deleteEntity,
    reparentEntity,
    updateEntity,
    toggleEntityVisibility,
    addEntityComponent,
    removeEntityComponent,
    removeEntityColonization,
    applyMaterialExposure,
    setActiveChunk,
    beginTerrainStroke,
    paintOrSculptTerrainAt,
    endTerrainStroke,
    expandTerrain,
    resizeTerrainMeters,
    toggleTerrainMesh,
    toggleWaterPlane,
    simState,
    simTick,
    simTimeSec,
    simSpeedScale,
    setSimSpeedScale,
    ualPreview,
    setUalPreview,
    visualScriptGraph,
    setVisualScriptGraph,
    particleEmitLive,
    setParticleEmitLive,
    worldTime,
    fpsEstimate: Math.round(1000 / Math.max(1, frameMsSample)),
    startSim,
    pauseSim,
    stopSim,
    stepSimTicks,
    materialSpecs,
    paletteItems,
    virtualFiles,
    setVirtualFiles,
    exportProjectViaBridge,
    importProjectViaBridge,
    exportGameViaBridge,
    selectedFileId,
    setSelectedFileId,
    inspectFileInDock,
    setInspectFileInDock,
    updateVirtualFileContent,
    createVirtualFile,
    renameVirtualFile,
    duplicateVirtualFile,
    assets,
    importLocalAssetFiles,
    replacePlaceholderAsset,
    plugins,
    togglePlugin,
    installPluginManifest,
    removePlugin,
    agentProposals,
    applyAgentProposal,
    rejectAgentProposal,
    applyBatchMacro,
    executeCliCommand,
    runBridgeCommands,
    defineCoreScript,
    settings,
    updateSettings,
    displayFlags,
    setDisplayFlags,
    toggleDisplayFlag,
    modules,
    toggleModule,
    shaderGraph,
    setShaderGraph,
    rigState,
    setRigState,
    addRigBone,
    removeRigBone,
    updateRigBone,
    addRigClip,
    removeRigClip,
    resetRigToHumanoid,
    resetCoreViaBridge,
    particleSync,
    setParticleSync,
    audioWeather,
    setAudioWeather,
    applyWeatherScrub,
    causalEvents,
    discoveries,
    addSimulatedDiscovery,
    promoteDiscovery,
    exportRustSceneSnapshot,
    importRustSceneSnapshot,
    saveSceneViaBridge,
    openSceneViaBridge,
    loadScenarioViaBridge,
    fetchCoreEvents,
    refreshCorePlugins,
    installPluginViaElectron,
    saveAssetBytesViaElectron,
    listElectronAssets,
    setElectronAssetSettings,
    saveElectronThumb,
    hasAutosaveRecovery,
    recoverAutosave,
    recoverAutosaveViaBridge,
    discardAutosave,
    deterministicHash,
    bridgeStatus,
    playerMode,
    corePlugins,
    probeLocalBridge,
    pullBridgeSnapshot,
    outputLogs,
    appendLog,
    toasts,
    notify,
  };

  return <NiuEngineContext.Provider value={value}>{children}</NiuEngineContext.Provider>;
}

export { computeEntityExposure };

export function useNiuEngine(): NiuEngineContextValue {
  const ctx = useContext(NiuEngineContext);
  if (!ctx) {
    throw new Error('useNiuEngine must be used inside NiuEngineProvider');
  }
  return ctx;
}
