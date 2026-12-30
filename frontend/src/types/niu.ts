// @ts-nocheck
﻿export type WorkspaceId =
  | '3d'
  | 'shaders'
  | 'animate'
  | 'softtissue'
  | 'particles'
  | 'physics'
  | 'voxel'
  | 'items'
  | 'script'
  | 'assets'
  | 'debugger'
  | 'agent'
  | 'plugins'
  | 'audio'
  | 'settings'
  | 'medical'
  | 'emotion'
  | 'bodily'
  | 'visualscripting';

export type EditorToolMode = 'objects' | 'terrain' | 'chunks';

export type ObjectTool = 'Select' | 'Move' | 'Rotate' | 'Scale' | 'Place';
export type TerrainBrush =
  | 'Raise'
  | 'Dig'
  | 'Flatten'
  | 'Smooth'
  | 'Terrace'
  | 'Pour'
  | 'Drain'
  | 'Paint';

export type ActiveTool = ObjectTool | TerrainBrush | 'Chunk';

export type ViewMode =
  | 'lit'
  | 'realistic'
  | 'wireframe'
  | 'moisture'
  | 'heat'
  | 'pollution'
  | 'grains';

export type CameraPreset = 'Perspective' | 'Top' | 'Front' | 'Side';
export type PlacementMode = 'Fixed' | 'Free' | 'Snap';
export type ProvenanceKind = 'Measured' | 'Estimated (DEB)' | 'Derived';
export type SimState = 'stopped' | 'running' | 'paused';

export type PartKind =
  | 'root'
  | 'env'
  | 'terrain'
  | 'water'
  | 'structure'
  | 'prop'
  | 'plant'
  | 'rock'
  | 'agent'
  | 'primitive'
  | 'light';

export interface AssemblyPart {
  id: string;
  name: string;
  shape: 'box' | 'cylinder' | 'sphere' | 'cone';
  material: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  /** Optional explicit ambientCG PBR texture set id (e.g. 'bricks', 'copper_metal'). */
  pbrTextureId?: string;
  /** Optional explicit physicallybased.info measured material name (e.g. 'Copper', 'Marble'). */
  pbMaterialName?: string;
  /** Optional explicit Material Maker `.ptex` preset id (e.g. 'Bricks_Masonry'). */
  ptexPresetId?: string;
}

export interface ColonizationState {
  organism: string;
  percent: number;
}

export interface EntityNode {
  id: string;
  name: string;
  assetId: string;
  nodeType: string;
  sourcePath: string;
  parentId: string | null;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  visible: boolean;
  material: string;
  condition: number;
  years: number;
  sunUv: number;
  hydration: number;
  saltMolKg: number;
  provenance: ProvenanceKind;
  placement: PlacementMode;
  components: string[];
  groups: string[];
  colonization: ColonizationState | null;
  partKind: PartKind;
  massKg: number;
  /** Organism snapshot fields (core scene v5+; organisms only). */
  organismSpecies?: number;
  organismAge?: number;
  sizeMul?: number;
  orgHeightM?: number;
  orgCrownM?: number;
  orgBranches?: number;
  /** Dominant urge strength 0..1 + kind (1 hunger, 2 breed, 3 habitat,
   *  4 sick; agents: 10+goal). */
  orgUrge?: number;
  orgUrgeKind?: number;
  /** Sickness 0..1 + local environment (organisms; drives infection /
   *  environment tinting in the viewport). */
  orgSick?: number;
  orgEnvWater?: number;
  orgEnvTempC?: number;
  orgEnvPollution?: number;
  orgEnvPh?: number;
  health?: number;
  age?: number;
  job?: string;
  activity?: string;
  disabilities?: string[];
  heldItem?: string;
  faction?: string;
  socialClass?: string;
  wanted?: boolean;
  thought?: string;
  rustFrac?: number;
  tempK?: number;
  isPlaceholder?: boolean;
  replacementHistory?: string[];
  assemblyParts?: AssemblyPart[];
}

export interface TerrainState {
  width: number;
  depth: number;
  originX: number;
  originZ: number;
  cellSizeM?: number;
  hasTerrain: boolean;
  hasWater: boolean;
  waterLevel: number;
  heights: number[];
  materials: string[];
  moisture: number[];
  heat: number[];
  pollution: number[];
}

export interface WorldSnapshot {
  entities: EntityNode[];
  terrain: TerrainState;
  selectedId: string;
  selectedIds?: string[];
  activeChunk: [number, number];
}

export interface ChunkTelemetry {
  cx: number;
  cz: number;
  cellCount: number;
  avgHeightM: number;
  avgMoisture: number;
  avgHeat: number;
  avgPollution: number;
  dominantMaterial: string;
  entityCount: number;
  entityMassKg: number;
  conservationDeltaKg: number;
}

export interface ParticleSyncState {
  enabled: boolean;
  spawnRate: number;
  viscosity: number;
  reposeAngle: number;
}

export interface RuntimeMetrics {
  frameMs: number;
  simTickMs: number;
  renderMs: number;
  baselineMassKg: number;
  currentMassKg: number;
  conservationDeltaKg: number;
  terrainVolumeM3: number;
  waterVolumeM3: number;
}

export interface SpatialAudioWeatherState {
  surfGain: number;
  windGain: number;
  masterGain: number;
  listenerPan: number;
  worldAgeScrubYr: number;
  tideOffsetM: number;
}

export interface TransactionRecord {
  id: string;
  label: string;
  cliCommand: string;
  timestamp: string;
  before: WorldSnapshot;
  after: WorldSnapshot;
}

export interface SceneTab {
  id: string;
  name: string;
  path: string;
  dirty: boolean;
  snapshot: WorldSnapshot;
}

export interface PaletteItem {
  id: string;
  name: string;
  category: 'materials' | 'organisms' | 'placeables';
  provenance: string;
  color: string;
  partKind: PartKind;
  assetId: string;
  massKg: number;
  description: string;
}

export interface VirtualFile {
  id: string;
  name: string;
  path: string;
  folder: string;
  kind: 'scene' | 'model' | 'json' | 'script' | 'pack';
  content: string;
}

export interface AssetRegistryItem {
  assetId: string;
  kind: string;
  sourcePath: string;
  provenance: string;
  bounds: string;
  links: string;
  category: 'model' | 'pack' | 'plugin';
  badge: string;
  description: string;
  isPlaceholder?: boolean;
  replacementHistory: string[];
  partKind?: PartKind;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: string;
  runtime: 'Wasm Sandboxed' | 'Native Rust/CUDA';
  category: 'Physics' | 'Chemistry' | 'Biology' | 'Rendering' | 'Content Pack';
  enabled: boolean;
  tierRequirement: 'Any' | 'Standard Only';
  dependencies: string[];
  permissions: string[];
  provides: string[];
  vramEstimateMb: number;
  cpuEstimateMs: number;
  status: 'Verified' | 'Implemented' | 'Refused (Tier)';
  description: string;
}

export interface AgentDiffOp {
  id: string;
  description: string;
  cliCommand: string;
  targetEntityId?: string;
  diffJson: Record<string, unknown>;
}

export interface AgentProposal {
  id: string;
  agentName: string;
  summary: string;
  createdAt: string;
  status: 'pending' | 'applied' | 'rejected';
  ops: AgentDiffOp[];
}

export interface WorldTimeState {
  day: number;
  hourOfDay: number;
  ticksPerDay: number;
  dayLengthIrlSec: number;
}

export interface EngineSettings {
  deviceTier: 'standard' | 'low' | 'ultra_low';
  granularBackend: 'rigid_only' | 'dem_gpu';
  renderLodBias: number;
  simCadenceMs: number;
  headlessSim: boolean;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  ambientSaltMolKg: number;
  splitMixSeed: number;
  undoCap: number;
  autosaveSec: number;
  demStepSize: number;
  snapEnabled: boolean;
  snapStepM: number;
  angleSnapDeg: number;
  // Camera & mouse controls
  mouseSensitivity: number;
  zoomSensitivity: number;
  panSensitivity: number;
  flySpeed: number;
  // Renderer & simulation budgets (driven by device tier, overridable)
  shadowMapSize: number;
  maxTextureSize: number;
  maxGrains: number;
  maxParticles: number;
  bloomEnabled: boolean;
  invertMouseY?: boolean;
  qualityPreset?: 'high' | 'balanced' | 'performance';
  exposure?: number;
  fogDensity?: number;
}

export interface DisplayFlags {
  sun: boolean;
  terrain?: boolean;
  shadows: boolean;
  fog: boolean;
  chunkGrid: boolean;
  water: boolean;
  proxies: boolean;
  realisticPbr: boolean;
  /** Multi-viewport: show a second viewport pane beside the main one. */
  splitView?: boolean;
  /** Second-pane camera: '2dTop' = orthographic top-down (2D view, rotation locked). */
  secondView?: 'top' | 'front' | 'side' | '2dTop';
  /** Post-processing bloom (Perspective panes only; off by default for low-end editors). */
  postBloom?: boolean;
  /** Volumetric crepuscular sun shafts (god rays). */
  godRays?: boolean;
  /** Single-draw-call interior-mapped building windows. */
  interiorWindows?: boolean;
  /** Winter snow accumulation with blue skylight shadows, SSS ridges & carved tracks. */
  /** Zero-extra-pass analytical Contact AO & crevice darkening. */
  contactAo?: boolean;
  /** Winter snow / sculpted drift shader mode. */
  snowMode?: boolean;
  /** Angular building-shadow occlusion culling for props/agents behind close buildings. */
  occlusionCulling?: boolean;
  /** Category & per-entity live skeleton / AnimationMixer controls. */
  skelHumans?: boolean;
  skelLivestock?: boolean;
  skelWildlife?: boolean;
  skelSmallAnimals?: boolean;
  skelSelectedOnly?: boolean;
  skelOverrides?: Record<string, 'on' | 'off'>;
}

export interface CausalEvent {
  tick: number;
  type: string;
  target: string;
  cause: string;
  severity: 'info' | 'warn' | 'success';
}

export interface EmergentDiscovery {
  id: string;
  domain: string;
  title: string;
  cause: string;
  massDeltaKg: number;
  promoted: boolean;
}

export interface EntityShaderMaterial {
  /** GLSL fragment compiled from the shader graph at Apply time. */
  fragment: string;
  /** Numeric uniforms baked from graph node params (uFresnel, uMossBlend, …). */
  uniforms: Record<string, number>;
  colorA: string;
  colorB: string;
}

export interface ShaderGraphState {
  activePreset: 'wood' | 'water' | 'sand' | 'copper';
  roughness: number;
  mossBlend: number;
  fresnel: number;
  metallic: number;
  uvScale: number;
  liveSyncToScene: boolean;
  /// Node ids currently in the shader graph (viewport enables the
  /// matching GLSL effects: 'moss' -> colonisation blend, 'fresnel'
  /// -> grazing rim). Synced by the Shaders workspace.
  graphNodes: string[];
  /** Per-entity compiled materials (entityId -> GLSL). Applied in the 3D
   *  viewport as real ShaderMaterials; persisted with the project. */
  entityMaterials?: Record<string, EntityShaderMaterial>;
  /** Per-entity image texture assignments (entityId -> asset file name).
   *  Applied in the viewport as MeshStandardMaterial maps. */
  entityTextures?: Record<string, string>;
  /** Per-entity PBR channel assignments (entityId -> channel -> asset
   *  file name). `map` mirrors entityTextures for compatibility. */
  entityTexturesPbr?: Record<string, { map?: string; normal?: string; roughness?: string; metalness?: string; ao?: string }>;
  /** Per-entity physicallybased.info measured physical material override. */
  entityPhysicalOverrides?: Record<
    string,
    {
      name: string;
      color: string;
      roughness: number;
      metalness: number;
      ior?: number;
      transmission?: number;
    }
  >;
}

export interface RigBone {
  id: string;
  name: string;
  parentId: string | null;
  mirror?: string;
  muscleGroup: string;
  kp: number;
  kd: number;
  maxTorque: number;
  rot: [number, number, number];
  limitLabel: string;
  segmentMassKg: number;
  capsuleRadiusM: number;
  lengthM: number;
  offset: [number, number, number];
  /** Editor shape for this bone in the rig view. */
  shapeKind?: 'capsule' | 'box' | 'sphere' | 'line';
  /** Soft-tissue jiggle overlay enabled for this bone (authoring preview). */
  jiggle?: boolean;
  /** Jiggle amplitude factor 0..1 for the midpoint overlay. */
  jiggleAmp?: number;
  constraints?: BoneConstraint[];
}

export type BoneConstraint =
  | { type: 'copy-rotation'; target: string }
  | { type: 'limit-rotation'; min: [number, number, number]; max: [number, number, number] };

export interface RigClip {
  id: string;
  name: string;
  tag: 'PD' | 'FK' | 'IK+PD';
  durationSec: number;
  /** Imported GLB animation curves: boneId -> sampled quaternion track (xyzw). */
  tracks?: Record<string, { times: number[]; quats: number[] }>;
  /** Imported GLB root-motion position tracks: boneId -> sampled vec3 track. */
  posTracks?: Record<string, { times: number[]; values: number[] }>;
  /** Kimodo NPZ motion id (resolved in AnimateWorkspace npzMotions ref). */
  npzId?: string;
  /** Scene sequencer tracks snapshot (clip library: applying the clip
   *  restores these tracks in the 3D viewport). */
  sceneTracks?: RigTrack[];
  /** FK keyframes snapshot restored when the clip is applied. */
  keyframes?: number[];
}

/** Conditioned clip→clip transition of the animation state machine.
 *  Evaluated every playback tick against animParams (+ builtins
 *  `speed` = playing?1:0 and `time` = current clip time). */
export interface AnimTransition {
  id: string;
  from: string;
  to: string;
  param: string;
  op: '>' | '<' | '>=' | '<=' | '==';
  value: number;
}

export interface BlendTreeNode {
  id: string;
  type: 'clip' | 'blend1d' | 'blend2d' | 'additive' | 'override';
  // Clip node
  clipId?: string;
  // Blend 1D node
  parameter?: string;
  thresholds?: number[]; // for 1D: parameter values at each child
  children?: BlendTreeNode[]; // for blend1d/blend2d
  // Blend 2D node
  parameters2d?: [string, string]; // [xParam, yParam]
  positions2d?: [number, number][]; // child positions in 2D parameter space
  // Additive/Override layer
  layerMask?: string[]; // bone IDs this layer affects
  weight?: number; // 0-1
  child?: BlendTreeNode;
}

export interface AnimLayer {
  id: string;
  name: string;
  type: 'override' | 'additive';
  mask: string[]; // bone IDs
  weight: number; // 0-1
  blendTree: BlendTreeNode;
}

export interface RigTrack {
  id: string;
  /** 'agents' (every agent entity) or a specific entity id. */
  target: string;
  /**
   * swing = rot_y delta (rad); bob = pos_y delta (m); pos_x/y/z and
   * rot_x/y/z are delta offsets from the core-synced transform;
   * scale is a multiplicative factor relative to the previous key.
   */
  channel: 'swing' | 'bob' | 'pos_x' | 'pos_y' | 'pos_z' | 'rot_x' | 'rot_y' | 'rot_z' | 'scale';
  keys: Array<{ t: number; v: number }>;
}

export type SkeletonType =
  | 'humanoid'
  | 'quadruped'
  | 'serpent'
  | 'bird'
  | 'insect'
  | 'fish'
  | 'plant';

export interface RigState {
  skeletonType?: SkeletonType;
  selectedBone: string;
  activeClip: string;
  time: number;
  playing: boolean;
  kp: number;
  kd: number;
  softTissuePreset: 'adipose' | 'muscle' | 'tendon' | 'pouch' | 'cloth' | 'rigid';
  softRigidity: number;
  softDamping: number;
  softMass: number;
  softSquash: number;
  onionSkin: boolean;
  impulseForce: number;
  keyframes: number[];
  /** Per-bone user-authored Euler degree keyframes (interpolated over procedural pose). */
  boneKeyframes?: Record<string, Array<{ t: number; rot: [number, number, number] }>>;
  impulseKick: number;
  bones: RigBone[];
  clips: RigClip[];
  /** Sequencer tracks baked from clips; applied in the 3D viewport. */
  tracks: RigTrack[];
  /** Animation state machine transitions (clip id -> clip id + condition). */
  animTransitions?: AnimTransition[];
  /** User parameters driving transitions (numbers; UI-editable). */
  animParams?: Record<string, number>;
  /** Crossfade window (ms) applied on clip transitions. */
  xfadeMs?: number;
  /** Previous clip's tracks, blended out over xfadeMs in the viewport. */
  xfadeFromTracks?: RigTrack[] | null;

  // Animation layers (Step 13)
  animLayers?: AnimLayer[];
  /** Root blend tree for the base layer (alternative to clip-based state machine) */
  rootBlendTree?: BlendTreeNode;
}

export interface EngineModules {
  terrain: boolean;
  pbr: boolean;
  physics: boolean;
  npc: boolean;
  openworld: boolean;
}

export interface MaterialSpec {
  id: string;
  name: string;
  color: string;
  roughness: number;
  metalness: number;
  baseToughnessMpa: number;
  densityKgM3: number;
  saltSensitivity: number;
  uvSensitivity: number;
  bioReceptivity: number;
  category: 'materials' | 'organisms';
  description: string;
}

export interface EntityExposureResult {
  toughnessMpa: number;
  conditionPct: number;
  causes: Array<{ label: string; effect: string; severity: 'info' | 'warn' | 'good' }>;
}

export function computeEntityExposure(
  entity: EntityNode,
  materialSpecs: MaterialSpec[]
): EntityExposureResult;
