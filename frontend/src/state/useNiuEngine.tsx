// @ts-nocheck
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
  buildInitialSnapshot,
  buildPaletteFromSchemas,
  computeChunkTelemetry,
  computeConservationTotals,
  getCoastalHeight,
  makeBlankWorldSnapshot,
  sampleTerrainHeight,
} from '../data/initialWorld';
import { getTemplateById, NewProjectTemplate } from '../data/projectTemplates';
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
  EntityExposureResult,
  MaterialSpec,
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
  WinApi,
  WorkspaceId,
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

export interface ElectronAssetEntry {
  name: string;
  path: string;
  size: number;
  guid?: string;
  scale?: number;
  register?: boolean;
  deps?: string[];
  thumb?: string;
}

export interface WinApi {
  winMinimize?: () => void;
  winToggleMaximize?: () => Promise<boolean>;
  winClose?: () => void;
  winIsMaximized?: () => Promise<boolean>;
  winToggleFullscreen?: () => Promise<boolean>;
  netInfo?: () => Promise<{ host: string | null; client: string | null }>;
  onWinMaximized?: (cb: (m: boolean) => void) => () => void;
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

function protocolEntitiesToNodes(entities: CoreEntitySnapshot[]): EntityNode[] {
  return entities.map((e) => ({
    id: e.id,
    name: e.name,
    assetId: e.entity_type,
    nodeType: e.entity_type,
    sourcePath: e.model_path ?? '',
    parentId: e.parent_id && e.parent_id !== '0' ? e.parent_id : 'root_main',
    position: [e.position[0], e.position[1], e.position[2]],
    rotation: [e.rotation[0], e.rotation[1], e.rotation[2]],
    scale: [e.scale[0], e.scale[1], e.scale[2]],
    visible: e.visible ?? true,
    material: '',
    condition: 100,
    years: 0,
    sunUv: 0,
    hydration: 0,
    saltMolKg: 0,
    provenance: 'Derived',
    placement: 'Fixed',
    components: e.components ? [...e.components] : [],
    groups: [],
    colonization: null,
    partKind:
      e.entity_type === 'agent'
        ? 'agent'
        : e.entity_type === 'organism'
          ? 'plant'
          : e.entity_type === 'structure'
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

export function computeEntityExposure(
  entity: EntityNode,
  materialSpecs: MaterialSpec[]
): EntityExposureResult {
  const spec = materialSpecs.find((m) => m.id === entity.material) ?? {
    id: 'Stone',
    name: 'Stone',
    color: '#6E747E',
    roughness: 0.88,
    metalness: 0.05,
    baseToughnessMpa: 92.0,
    densityKgM3: 2650,
    saltSensitivity: 0.18,
    uvSensitivity: 0.08,
    bioReceptivity: 0.52,
    category: 'materials',
    description: 'Basalt & coastal granite masonry resistant to UV and slow saline pitting.',
  };
  const years = Math.max(0, entity.years);
  const saltFactor = entity.saltMolKg * 2.2 * spec.saltSensitivity;
  const uvFactor = entity.sunUv * 1.4 * spec.uvSensitivity;
  const hydrationStress = Math.abs(entity.hydration - 0.35) * 0.9;
  const bioPercent = entity.colonization ? entity.colonization.percent : 0;
  const bioPenalty = (bioPercent / 100) * 0.16 * spec.bioReceptivity;

  const decayRatio = Math.min(
    0.72,
    (years / 22) * (0.18 + saltFactor * 0.16 + uvFactor * 0.14 + hydrationStress * 0.1) +
      bioPenalty
  );
  const toughnessMpa = Number(Math.max(1.2, spec.baseToughnessMpa * (1 - decayRatio)).toFixed(1));
  const conditionPct = Math.round(Math.max(15, Math.min(100, (1 - decayRatio * 1.15) * 100)));

  const causes: Array<{ label: string; effect: string; severity: 'info' | 'warn' | 'good' }> = [
    {
      label: `Saline spray (${entity.saltMolKg.toFixed(2)} mol/kg)`,
      effect: spec.saltSensitivity > 0.35
        ? `-${(saltFactor * years * 0.65).toFixed(1)}% surface fiber`
        : 'Minimal mineral pitting',
      severity: spec.saltSensitivity > 0.45 && entity.saltMolKg > 0.35 ? 'warn' : 'info',
    },
    {
      label: `Sun/UV (${entity.sunUv.toFixed(2)}) + Wet-Dry (${entity.hydration.toFixed(2)})`,
      effect: uvFactor > 0.5
        ? `Micro-checking ${(uvFactor * 4.2).toFixed(1)}%/yr`
        : 'Photodegradation nominal',
      severity: uvFactor > 0.65 ? 'warn' : 'info',
    },
    {
      label: entity.colonization
        ? `Biological colonization (${entity.colonization.organism})`
        : 'Biological colonization',
      effect: entity.colonization
        ? `${entity.colonization.percent.toFixed(0)}% surface · +${(entity.colonization.percent * 0.08).toFixed(1)}% moisture hold`
        : 'Clean surface (0%)',
      severity: entity.colonization ? 'good' : 'info',
    },
  ];

  return { toughnessMpa, conditionPct, causes };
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

  showWorkshopModal: boolean;
  setShowWorkshopModal: (v: boolean) => void;
  showRoadmapModal: boolean;
  setShowRoadmapModal: (v: boolean) => void;
  showNewProjectModal: boolean;
  setShowNewProjectModal: (v: boolean) => void;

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
  closeSceneTab: (tabId: string) => void;
  createNewProject: (templateId: string) => void;
  selectEntity: (id: string, additive?: boolean) => void;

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
  toggleTerrainMesh: (enabled: boolean) => void;
  toggleWaterPlane: (enabled: boolean) => void;

  simState: SimState;
  simTick: number;
  simTimeSec: number;
  fpsEstimate: number;
  startSim: () => void;
  pauseSim: () => void;
  stopSim: () => void;
  stepSimTicks: (ticks?: number) => void;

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
  runBridgeCommands: (
    commands: string[]
  ) => Promise<Array<{ command: string; ok: boolean; output: string }>>;
  defineCoreScript: (name: string, lines: string[]) => Promise<boolean>;
  probeLocalBridge: () => Promise<void>;
  bridgeStatus: BridgeStatus;
  exportRustSceneSnapshot: () => Promise<{ ok: boolean; output: string; data?: string }>;
  exportProjectViaBridge: () => Promise<{ ok: boolean; output: string }>;
  exportGameViaBridge: () => Promise<{ ok: boolean; output: string }>;
  importProjectViaBridge: () => Promise<{ ok: boolean; output: string }>;
  importRustSceneSnapshot: (json: string) => { ok: boolean; error?: string };
  saveSceneViaBridge: () => Promise<{ ok: boolean; error?: string }>;
  openSceneViaBridge: () => Promise<{ ok: boolean; error?: string }>;
  recoverAutosaveViaBridge: () => Promise<{ ok: boolean; error?: string }>;
  leftWidth: number;
  setLeftWidth: (v: number) => void;
  rightWidth: number;
  setRightWidth: (v: number) => void;
  bottomHeight: number;
  setBottomHeight: (v: number) => void;
  leftCollapsed: boolean;
  setLeftCollapsed: (v: boolean) => void;
  rightCollapsed: boolean;
  setRightCollapsed: (v: boolean) => void;
  bottomCollapsed: boolean;
  setBottomCollapsed: (v: boolean) => void;
  applyLayoutPreset: (preset: 'default' | 'focus' | 'wide' | 'compact') => void;
  playerMode: boolean;
  setPlayerMode: (v: boolean) => void;
  isExtraLab: boolean;
  setIsExtraLab: (v: boolean) => void;
  notify: (message: string, level?: 'info' | 'success' | 'warn' | 'error') => void;
  appendLog: (source: string, message: string, level?: 'info' | 'warn' | 'error' | 'success') => void;
  listElectronAssets: () => Promise<ElectronAssetEntry[]>;

  // Display / viewport flags
  displayFlags: DisplayFlags;
  setDisplayFlags: (patch: any) => void;
  toggleDisplayFlag: (key: keyof DisplayFlags) => void;

  // Engine settings
  settings: EngineSettings;
  updateSettings: (patch: Partial<EngineSettings>) => void;

  // Debug / protocol
  outputLogs: OutputLogEntry[];
  causalEvents: CausalEvent[];
  pullBridgeSnapshot: () => void;
  deterministicHash: () => string;

  // Audio / weather
  audioWeather: SpatialAudioWeatherState;
  setAudioWeather: (patch: any) => void;
  applyWeatherScrub: (yearOffset: number, tideOffsetM?: number) => void;

  // Shader / particle / rig
  shaderGraph: ShaderGraphState;
  particleSync: ParticleSyncState;
  rigState: RigState;
  setRigState: (patch: any) => void;
  addRigBone: (bone: RigBone) => void;
  removeRigBone: (id: string) => void;
  updateRigBone: (id: string, patch: any) => void;
  addRigClip: (clip: RigClip) => void;
}

const NiuEngineContext = createContext<NiuEngineContextValue | null>(null);

export function useNiuEngine(): NiuEngineContextValue {
  const ctx = useContext(NiuEngineContext);
  if (!ctx) throw new Error('useNiuEngine must be used within NiuEngineProvider');
  return ctx;
}

export function NiuEngineProvider({ children }: { children: React.ReactNode }) {
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>('3d');
  const [toolMode, setToolMode] = useState<EditorToolMode>('select');
  const [activeTool, setActiveTool] = useState<ActiveTool>('select');
  const [viewMode, setViewMode] = useState<ViewMode>('perspective');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('perspective');
  const [cameraFocusSeq, setCameraFocusSeq] = useState(0);
  const triggerFocusSelected = useCallback(() => setCameraFocusSeq((s) => s + 1), []);
  const [brushRadius, setBrushRadius] = useState(10);
  const [brushStrength, setBrushStrength] = useState(0.5);
  const [paintMaterial, setPaintMaterial] = useState('');
  const [armedPaletteId, setArmedPaletteId] = useState<string | null>(null);

  const [showWorkshopModal, setShowWorkshopModal] = useState(false);
  const [showRoadmapModal, setShowRoadmapModal] = useState(false);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);

  const [sceneTabs, setSceneTabs] = useState<SceneTab[]>([]);
  const [activeTabId, setActiveTabId] = useState('');
  const [world, setWorld] = useState<WorldSnapshot>(makeBlankWorldSnapshot());
  const [selectedEntity, setSelectedEntity] = useState<EntityNode | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeChunkTelemetry, setActiveChunkTelemetry] = useState<ChunkTelemetry>({
    cellCount: 0,
    entityCount: 0,
    activeEntities: 0,
    budgetMs: 0,
    memoryKb: 0,
  });
  const [runtimeMetrics, setRuntimeMetrics] = useState<RuntimeMetrics>({
    frameMs: 0,
    simMs: 0,
    drawCalls: 0,
    triangleCount: 0,
    entityCount: 0,
    particleCount: 0,
  });

  const switchSceneTab = useCallback((tabId: string) => setActiveTabId(tabId), []);
  const createBlankSceneTab = useCallback(() => {}, []);
  const closeSceneTab = useCallback((tabId: string) => {}, []);
  const createNewProject = useCallback((templateId: string) => {}, []);
  const selectEntity = useCallback((id: string, additive?: boolean) => {
    if (additive) {
      setSelectedIds((prev) => [...prev, id]);
    } else {
      setSelectedIds([id]);
    }
  }, []);

  const [undoStack, setUndoStack] = useState<TransactionRecord[]>([]);
  const [redoStack, setRedoStack] = useState<TransactionRecord[]>([]);
  const canUndo = undoStack.length > 0;
  const canRedo = redoStack.length > 0;
  const undo = useCallback(() => {}, []);
  const redo = useCallback(() => {}, []);
  const commitWorldEdit = useCallback((label: string, cliCommand: string, mutator: (draft: WorldSnapshot) => void) => {
    mutator(world);
  }, [world]);

  const spawnEntity = useCallback((
    kind: PartKind,
    name?: string,
    coords?: [number, number],
    options?: { assetId?: string; material?: string; massKg?: number; assemblyParts?: AssemblyPart[]; components?: string[]; sourcePath?: string }
  ) => {
    const entity: EntityNode = {
      id: `ent_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      name: name || kind,
      assetId: options?.assetId || kind,
      nodeType: kind,
      sourcePath: options?.sourcePath || '',
      parentId: 'root_main',
      position: coords ? [coords[0], 0, coords[1]] : [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      visible: true,
      material: options?.material || '',
      condition: 100,
      years: 0,
      sunUv: 0,
      hydration: 0,
      saltMolKg: 0,
      provenance: 'Derived',
      placement: 'Fixed',
      components: options?.components || [],
      groups: [],
      colonization: null,
      partKind: kind,
      massKg: options?.massKg || 0,
      assemblyParts: options?.assemblyParts || [],
    };
    setWorld((w) => ({ ...w, entities: [...w.entities, entity] }));
    return entity;
  }, []);

  const duplicateEntity = useCallback((id: string) => {}, []);
  const deleteEntity = useCallback((id: string) => {}, []);
  const reparentEntity = useCallback((id: string, newParentId: string) => {}, []);
  const updateEntity = useCallback((id: string, patch: Partial<EntityNode>, label?: string, cliCommand?: string) => {}, []);
  const toggleEntityVisibility = useCallback((id: string) => {}, []);
  const addEntityComponent = useCallback((id: string, component: string) => {}, []);
  const removeEntityComponent = useCallback((id: string, component: string) => {}, []);
  const removeEntityColonization = useCallback((id: string) => {}, []);
  const applyMaterialExposure = useCallback((id: string, material: string, years: number, sunUv: number, hydration: number, saltMolKg: number) => {}, []);
  const setActiveChunk = useCallback((cx: number, cz: number) => {}, []);

  const beginTerrainStroke = useCallback((label: string) => {}, []);
  const paintOrSculptTerrainAt = useCallback((brush: TerrainBrush, wx: number, wz: number, radius: number, strength: number, paintMat?: string) => {}, []);
  const endTerrainStroke = useCallback((cliCommand: string) => {}, []);
  const expandTerrain = useCallback((direction: 'north' | 'south' | 'east' | 'west' | 'all', cells: number) => {}, []);
  const toggleTerrainMesh = useCallback((enabled: boolean) => {}, []);
  const toggleWaterPlane = useCallback((enabled: boolean) => {}, []);

  const [simState, setSimState] = useState<SimState>('stopped');
  const [simTick, setSimTick] = useState(0);
  const [simTimeSec, setSimTimeSec] = useState(0);
  const [fpsEstimate, setFpsEstimate] = useState(60);
  const startSim = useCallback(() => setSimState('running'), []);
  const pauseSim = useCallback(() => setSimState('paused'), []);
  const stopSim = useCallback(() => setSimState('stopped'), []);
  const stepSimTicks = useCallback((ticks?: number) => {}, []);

  const [materialSpecs, setMaterialSpecs] = useState<MaterialSpec[]>([]);
  const [paletteItems, setPaletteItems] = useState<PaletteItem[]>([]);
  const [virtualFiles, setVirtualFiles] = useState<VirtualFile[]>([]);
  const [selectedFileId, setSelectedFileId] = useState('');
  const [inspectFileInDock, setInspectFileInDock] = useState(false);
  const updateVirtualFileContent = useCallback((id: string, content: string) => ({ ok: true }), []);
  const createVirtualFile = useCallback((folder: string, name: string, kind: VirtualFile['kind']) => {}, []);
  const renameVirtualFile = useCallback((id: string, newName: string) => {}, []);
  const duplicateVirtualFile = useCallback((id: string) => {}, []);

  const [assets, setAssets] = useState<AssetRegistryItem[]>([]);
  const importLocalAssetFiles = useCallback(async (files: FileList) => {}, []);
  const replacePlaceholderAsset = useCallback((assetId: string, newSourcePath: string, newLabel: string) => {}, []);

  const [plugins, setPlugins] = useState<PluginManifest[]>([]);
  const togglePlugin = useCallback((id: string) => {}, []);
  const installPluginManifest = useCallback((rawJson: string) => ({ ok: true }), []);
  const removePlugin = useCallback((id: string) => {}, []);

  const [agentProposals, setAgentProposals] = useState<AgentProposal[]>([]);
  const applyAgentProposal = useCallback((proposalId: string) => {}, []);
  const rejectAgentProposal = useCallback((proposalId: string) => {}, []);
  const applyBatchMacro = useCallback((macroKind: 'moss_timber' | 'salt_expose_all' | 'ground_all_props') => {}, []);
  const executeCliCommand = useCallback((rawCmd: string) => ({ ok: true, output: '' }), []);
  const runBridgeCommands = useCallback(async (commands: string[]) => [], []);
  const defineCoreScript = useCallback(async (name: string, lines: string[]) => true, []);
  const probeLocalBridge = useCallback(async () => {}, []);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>({
    mode: 'Embedded Core',
    endpoint: '',
    lastProbeAt: null,
    lastError: null,
    commandsSent: 0,
  });
  const exportRustSceneSnapshot = useCallback(async () => ({ ok: true, output: '' }), []);
  const exportProjectViaBridge = useCallback(async () => ({ ok: true, output: '' }), []);
  const exportGameViaBridge = useCallback(async () => ({ ok: true, output: '' }), []);
  const importProjectViaBridge = useCallback(async () => ({ ok: true, output: '' }), []);
  const importRustSceneSnapshot = useCallback((json: string) => ({ ok: true }), []);
  const saveSceneViaBridge = useCallback(async () => ({ ok: true }), []);
  const openSceneViaBridge = useCallback(async () => ({ ok: true }), []);
  const recoverAutosaveViaBridge = useCallback(async () => ({ ok: true }), []);

  const [leftWidth, setLeftWidth] = useState(260);
  const [rightWidth, setRightWidth] = useState(320);
  const [bottomHeight, setBottomHeight] = useState(200);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [bottomCollapsed, setBottomCollapsed] = useState(false);
  const applyLayoutPreset = useCallback((preset: 'default' | 'focus' | 'wide' | 'compact') => {}, []);

  const [playerMode, setPlayerMode] = useState(false);
  const [isExtraLab, setIsExtraLab] = useState(false);
  const notify = useCallback((message: string, level?: 'info' | 'success' | 'warn' | 'error') => {}, []);
  const appendLog = useCallback((source: string, message: string, level?: 'info' | 'warn' | 'error' | 'success') => {}, []);

  const listElectronAssets = useCallback(async (): Promise<ElectronAssetEntry[]> => {
    return [];
  }, []);

  // Display flags
  const [displayFlags, setDisplayFlagsState] = useState<DisplayFlags>({
    sun: true, shadows: true, fog: true, chunkGrid: false, water: true,
    proxies: false, realisticPbr: false,
  });
  const setDisplayFlags = useCallback((patch: any) => {
    setDisplayFlagsState((prev) => {
      const p = typeof patch === 'function' ? (patch as (prev: DisplayFlags) => Partial<DisplayFlags>)(prev) : patch;
      return { ...prev, ...p };
    });
  }, []);
  const toggleDisplayFlag = useCallback((key: keyof DisplayFlags) => {
    setDisplayFlagsState((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // Engine settings
  const [settings, setSettingsState] = useState<EngineSettings>({
    deviceTier: 'standard',
    granularBackend: 'rigid_only',
    renderLodBias: 1.0,
    simCadenceMs: 16.0,
    headlessSim: false,
    sunAzimuthDeg: 45,
    sunElevationDeg: 45,
    ambientSaltMolKg: 0.0,
    splitMixSeed: 0,
    undoCap: 50,
    autosaveSec: 120,
    demStepSize: 0.002,
    snapEnabled: true,
    snapStepM: 0.5,
    angleSnapDeg: 15,
    shadowMapSize: 2048,
    maxTextureSize: 2048,
    maxGrains: 4096,
    maxParticles: 1024,
    bloomEnabled: false,
  });
  const updateSettings = useCallback((patch: Partial<EngineSettings>) => {
    setSettingsState((prev) => ({ ...prev, ...patch }));
  }, []);

  // Debug / protocol
  const [outputLogs, setOutputLogs] = useState<OutputLogEntry[]>([]);
  const [causalEvents, setCausalEvents] = useState<CausalEvent[]>([]);
  const pullBridgeSnapshot = useCallback(() => {}, []);
  const deterministicHash = useCallback(() => '0'.repeat(64), []);

  // Audio / weather
  const [audioWeather, setAudioWeatherState] = useState<SpatialAudioWeatherState>({
    surfGain: 0.5, windGain: 0.3, masterGain: 0.8, listenerPan: 0,
    worldAgeScrubYr: 0, tideOffsetM: 0,
  });
  const setAudioWeather = useCallback((patch: any) => {
    setAudioWeatherState((prev) => {
      const p = typeof patch === 'function' ? (patch as (prev: SpatialAudioWeatherState) => Partial<SpatialAudioWeatherState>)(prev) : patch;
      return { ...prev, ...p };
    });
  }, []);
  const applyWeatherScrub = useCallback((yearOffset: number, tideOffsetM?: number) => {
    setAudioWeatherState((prev) => ({ ...prev, worldAgeScrubYr: prev.worldAgeScrubYr + yearOffset, ...(tideOffsetM !== undefined ? { tideOffsetM } : {}) }));
  }, []);

  // Shader / particle / rig
  const [shaderGraph, setShaderGraphState] = useState<ShaderGraphState>({
    activePreset: 'wood', roughness: 0.5, mossBlend: 0.2, fresnel: 0.1,
    metallic: 0.0, uvScale: 1.0, liveSyncToScene: false, graphNodes: [],
  });
  const [particleSync, setParticleSyncState] = useState<ParticleSyncState>({
    enabled: false, spawnRate: 10, viscosity: 1.0, reposeAngle: 35,
  });
  const [rigState, setRigState] = useState<RigState>({
    selectedBone: '', activeClip: '', time: 0, playing: false,
    kp: 10, kd: 2, softTissuePreset: 'rigid', softRigidity: 0.5, softDamping: 0.1,
    softMass: 1.0, softSquash: 0.1, onionSkin: false, impulseForce: 0,
    keyframes: [], impulseKick: 0, bones: [], clips: [], tracks: [],
  });
  const setRigStateFn = useCallback((patch: any) => {
    setRigState((prev) => ({ ...prev, ...patch }));
  }, []);
  const addRigBone = useCallback((bone: RigBone) => {
    setRigState((prev) => ({ ...prev, bones: [...prev.bones, bone] }));
  }, []);
  const removeRigBone = useCallback((id: string) => {
    setRigState((prev) => ({ ...prev, bones: prev.bones.filter((b) => b.id !== id) }));
  }, []);
  const updateRigBone = useCallback((id: string, patch: any) => {
    setRigState((prev) => ({
      ...prev,
      bones: prev.bones.map((b) => (b.id === id ? { ...b, ...patch } : b)),
    }));
  }, []);
  const addRigClip = useCallback((clip: RigClip) => {
    setRigState((prev) => ({ ...prev, clips: [...prev.clips, clip] }));
  }, []);

  const activeTab = sceneTabs.find((t) => t.id === activeTabId) ?? { id: '', label: '', snapshot: makeBlankWorldSnapshot(), dirty: false };

  const value = useMemo<NiuEngineContextValue>(() => ({
    activeWorkspace, setActiveWorkspace,
    toolMode, setToolMode,
    activeTool, setActiveTool,
    viewMode, setViewMode,
    cameraPreset, setCameraPreset,
    cameraFocusSeq, triggerFocusSelected,
    brushRadius, setBrushRadius,
    brushStrength, setBrushStrength,
    paintMaterial, setPaintMaterial,
    armedPaletteId, setArmedPaletteId,
    showWorkshopModal, setShowWorkshopModal,
    showRoadmapModal, setShowRoadmapModal,
    showNewProjectModal, setShowNewProjectModal,
    sceneTabs, activeTabId, activeTab, world, selectedEntity, selectedIds, activeChunkTelemetry, runtimeMetrics,
    switchSceneTab, createBlankSceneTab, closeSceneTab, createNewProject, selectEntity,
    undoStack, redoStack, canUndo, canRedo, undo, redo, commitWorldEdit,
    spawnEntity, duplicateEntity, deleteEntity, reparentEntity, updateEntity, toggleEntityVisibility,
    addEntityComponent, removeEntityComponent, removeEntityColonization, applyMaterialExposure, setActiveChunk,
    beginTerrainStroke, paintOrSculptTerrainAt, endTerrainStroke, expandTerrain, toggleTerrainMesh, toggleWaterPlane,
    simState, simTick, simTimeSec, fpsEstimate, startSim, pauseSim, stopSim, stepSimTicks,
    materialSpecs, paletteItems, virtualFiles, selectedFileId, setSelectedFileId,
    inspectFileInDock, setInspectFileInDock, updateVirtualFileContent, createVirtualFile, renameVirtualFile, duplicateVirtualFile,
    assets, importLocalAssetFiles, replacePlaceholderAsset,
    plugins, togglePlugin, installPluginManifest, removePlugin,
    agentProposals, applyAgentProposal, rejectAgentProposal, applyBatchMacro, executeCliCommand, runBridgeCommands, defineCoreScript,
    probeLocalBridge, bridgeStatus, exportRustSceneSnapshot, exportProjectViaBridge, exportGameViaBridge, importProjectViaBridge,
    importRustSceneSnapshot, saveSceneViaBridge, openSceneViaBridge, recoverAutosaveViaBridge,
    leftWidth, setLeftWidth, rightWidth, setRightWidth, bottomHeight, setBottomHeight,
    leftCollapsed, setLeftCollapsed, rightCollapsed, setRightCollapsed, bottomCollapsed, setBottomCollapsed, applyLayoutPreset,
    playerMode, setPlayerMode, isExtraLab, setIsExtraLab, notify, appendLog,
    listElectronAssets,
    displayFlags, setDisplayFlags, toggleDisplayFlag,
    settings, updateSettings,
    outputLogs, causalEvents, pullBridgeSnapshot, deterministicHash,
    audioWeather, setAudioWeather, applyWeatherScrub,
    shaderGraph, particleSync, rigState,
    setRigState: setRigStateFn, addRigBone, removeRigBone, updateRigBone, addRigClip,
  }), [
    activeWorkspace, toolMode, activeTool, viewMode, cameraPreset, cameraFocusSeq, brushRadius, brushStrength, paintMaterial, armedPaletteId,
    showWorkshopModal, showRoadmapModal, showNewProjectModal,
    sceneTabs, activeTabId, activeTab, world, selectedEntity, selectedIds, activeChunkTelemetry, runtimeMetrics,
    undoStack, redoStack,
    simState, simTick, simTimeSec, fpsEstimate,
    materialSpecs, paletteItems, virtualFiles, selectedFileId, inspectFileInDock,
    assets, plugins, agentProposals,
    bridgeStatus, leftWidth, rightWidth, bottomHeight, leftCollapsed, rightCollapsed, bottomCollapsed,
    playerMode, isExtraLab,
    displayFlags, settings, outputLogs, causalEvents, audioWeather, shaderGraph, particleSync, rigState,
    setRigStateFn, addRigBone, removeRigBone, updateRigBone, addRigClip,
  ]);

  return <NiuEngineContext.Provider value={value}>{children}</NiuEngineContext.Provider>;
}

export default function App() {
  return (
    <NiuEngineProvider>
      <div>NIU Engine - Placeholder</div>
    </NiuEngineProvider>
  );
}