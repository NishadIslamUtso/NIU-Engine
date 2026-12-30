import React, { useEffect, useMemo, useState } from 'react';
import { CHUNK_SIZE_M, computeEntityExposure } from '../../data/initialWorld';
import { useNiuEngine } from '../../state/useNiuEngine';
import { PlacementMode } from '../../types/niu';
import { detectLocalLlmEndpoint, loadLlmConfig, NpcPersonSummary, saveLlmConfig, talkToNpc } from '../../utils/npcVoiceLlm';

type RightTab = 'inspector' | 'node' | 'history' | 'niu';

// Property presets storage
const PRESETS_KEY = 'niu.inspector.presets.v1';
interface InspectorPreset {
  name: string;
  properties: Record<string, unknown>;
  componentType?: string;
}

function loadPresets(): InspectorPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function savePresets(presets: InspectorPreset[]) {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
  } catch {
    /* storage unavailable */
  }
}

const AVAILABLE_COMPONENTS = [
  'RigidBody',
  'Buoyancy',
  'Organism:Moss',
  'Combustible',
  'PointLight',
];

export const RightDock: React.FC = () => {
  const {
    world,
    selectedEntity,
    selectedIds,
    activeChunkTelemetry,
    runtimeMetrics,
    updateEntity,
    applyMaterialExposure,
    addEntityComponent,
    removeEntityComponent,
    removeEntityColonization,
    materialSpecs,
    undoStack,
    undo,
    redo,
    canUndo,
    canRedo,
    virtualFiles,
    selectedFileId,
    inspectFileInDock,
    setInspectFileInDock,
    updateVirtualFileContent,
    setActiveChunk,
    displayFlags,
    setDisplayFlags,
    toggleDisplayFlag,
    setShowWorkshopModal,
    settings,
    simTick,
    simTimeSec,
    setActiveWorkspace,
    runBridgeCommands,
    duplicateEntity,
    deleteEntity,
    triggerFocusSelected,
    notify,
  } = useNiuEngine();

  const [tab, setTab] = useState<RightTab>('inspector');
  const [showCompPop, setShowCompPop] = useState(false);

  // Search/filter (Step 18a)
  const [inspectorFilter, setInspectorFilter] = useState('');

  // Presets (Step 18c)
  const [presets, setPresets] = useState<InspectorPreset[]>(() => loadPresets());
  const [showPresetModal, setShowPresetModal] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  // Context menu (Step 18e)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; property: string } | null>(null);

  // Editable material & aging drafts
  const [matDraft, setMatDraft] = useState('WoodPlanks');
  const [yearsDraft, setYearsDraft] = useState(0);
  const [uvDraft, setUvDraft] = useState(0.7);
  const [hydDraft, setHydDraft] = useState(0.5);
  const [saltDraft, setSaltDraft] = useState(0.58);

  // Universal Taxonomy NPC Inspector state
  const [npcProfile, setNpcProfile] = useState<NpcPersonSummary | null>(null);
  const [npcBackstoryDraft, setNpcBackstoryDraft] = useState('');
  const [npcTalkInput, setNpcTalkInput] = useState('');
  const [npcTalkReply, setNpcTalkReply] = useState('');
  const [npcTalkSource, setNpcTalkSource] = useState<'Local LLM' | 'Offline Cognitive' | ''>('');
  const [npcTalkBusy, setNpcTalkBusy] = useState(false);
  const [npcTtsOn, setNpcTtsOn] = useState(() => loadLlmConfig().ttsEnabled);

  const askSelectedNpc = async (promptText: string) => {
    if (!selectedEntity || !promptText.trim() || npcTalkBusy) return;
    setNpcTalkBusy(true);
    try {
      let person = npcProfile;
      try {
        const res = await runBridgeCommands([`person ${selectedEntity.id}`]);
        if (res[0]?.ok && res[0].output) {
          person = JSON.parse(res[0].output) as NpcPersonSummary;
          setNpcProfile(person);
        }
      } catch { /* fallback to existing profile */ }
      let cfg = loadLlmConfig();
      cfg = { ...cfg, ttsEnabled: npcTtsOn };
      const detected = await detectLocalLlmEndpoint();
      if (detected) {
        cfg = { ...cfg, ...detected };
        saveLlmConfig(cfg);
      }
      const { reply, source } = await talkToNpc(
        person,
        selectedEntity.name || `Villager ${selectedEntity.id}`,
        promptText.trim(),
        cfg,
        {
          thought: selectedEntity.thought,
          heldItem: selectedEntity.heldItem,
          faction: selectedEntity.faction,
          socialClass: selectedEntity.socialClass,
          skipRemote: !detected,
        }
      );
      setNpcTalkReply(reply);
      setNpcTalkSource(source);
      setNpcTalkInput('');
      notify(`[${source}] ${reply}`, 'info');
    } finally {
      setNpcTalkBusy(false);
    }
  };

  const refreshNpcProfile = async (id: string) => {
    try {
      const res = await runBridgeCommands([`person ${id}`]);
      if (res[0]?.ok && res[0].output) {
        const parsed = JSON.parse(res[0].output) as NpcPersonSummary;
        setNpcProfile(parsed);
        setNpcBackstoryDraft(parsed.backstory ?? '');
      }
    } catch {
      /* ignore parse error */
    }
  };

  useEffect(() => {
    if (selectedEntity?.partKind === 'agent') {
      void refreshNpcProfile(selectedEntity.id);
      setNpcTalkReply('');
      setNpcTalkSource('');
    } else {
      setNpcProfile(null);
      setNpcBackstoryDraft('');
      setNpcTalkReply('');
      setNpcTalkSource('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEntity?.id, selectedEntity?.partKind]);

  // Inline JSON Schema Editor state
  const selectedFile = useMemo(
    () => virtualFiles.find((f) => f.id === selectedFileId) ?? null,
    [virtualFiles, selectedFileId]
  );
  const [fileDraft, setFileDraft] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedEntity) {
      setMatDraft(selectedEntity.material);
      setYearsDraft(selectedEntity.years);
      setUvDraft(selectedEntity.sunUv);
      setHydDraft(selectedEntity.hydration);
      setSaltDraft(selectedEntity.saltMolKg);
    }
  }, [
    selectedEntity?.id,
    selectedEntity?.material,
    selectedEntity?.years,
    selectedEntity?.sunUv,
    selectedEntity?.hydration,
    selectedEntity?.saltMolKg,
  ]);

  useEffect(() => {
    if (selectedFile) {
      setFileDraft(selectedFile.content);
      setFileError(null);
    }
  }, [selectedFile?.id, selectedFile?.content]);

  const exposurePreview = useMemo(() => {
    if (!selectedEntity) return null;
    return computeEntityExposure(
      {
        ...selectedEntity,
        material: matDraft,
        years: yearsDraft,
        sunUv: uvDraft,
        hydration: hydDraft,
        saltMolKg: saltDraft,
      },
      materialSpecs
    );
  }, [selectedEntity, matDraft, yearsDraft, uvDraft, hydDraft, saltDraft, materialSpecs]);

  // Dynamic fixed 10m chunks covering terrain bounds — bounded 7×7 neighborhood around activeChunk so large worlds never render 10,000 DOM buttons!
  const chunkBounds = useMemo(() => {
    const t = world.terrain;
    const minCx = Math.floor(t.originX / CHUNK_SIZE_M);
    const maxCx = Math.max(minCx, Math.ceil((t.originX + t.width) / CHUNK_SIZE_M) - 1);
    const minCz = Math.floor(t.originZ / CHUNK_SIZE_M);
    const maxCz = Math.max(minCz, Math.ceil((t.originZ + t.depth) / CHUNK_SIZE_M) - 1);
    return { minCx, maxCx, minCz, maxCz, total: (maxCx - minCx + 1) * (maxCz - minCz + 1) };
  }, [world.terrain]);
  const chunkGridMeta = useMemo(() => {
    const { minCx, maxCx, minCz, maxCz } = chunkBounds;
    const [ax, az] = world.activeChunk;
    const r = 2; // compact 5×5 window centered on active chunk (max 25 buttons)
    const sx = Math.max(minCx, Math.min(Math.max(minCx, maxCx - 2 * r), ax - r));
    const ex = Math.min(maxCx, sx + 2 * r);
    const sz = Math.max(minCz, Math.min(Math.max(minCz, maxCz - 2 * r), az - r));
    const ez = Math.min(maxCz, sz + 2 * r);
    const coords: Array<[number, number]> = [];
    for (let cz = sz; cz <= ez; cz++) {
      for (let cx = sx; cx <= ex; cx++) {
        coords.push([cx, cz]);
      }
    }
    return coords;
  }, [chunkBounds, world.activeChunk]);

  const handleVectorEdit = (
    field: 'position' | 'rotation' | 'scale',
    axisIdx: 0 | 1 | 2,
    rawVal: string
  ) => {
    if (selectedIds.length === 0) return;
    const num = Number(rawVal);
    if (Number.isNaN(num)) return;

    // Get the reference entity (first selected) for the vector value
    const refEntity = world.entities.find((e) => e.id === selectedIds[0]);
    if (!refEntity) return;
    const nextVec = [...refEntity[field]] as [number, number, number];
    nextVec[axisIdx] = num;

    // Core transform keys are pos=/rot=/scale= (audit B2: position=/
    // rotation= were refused by the core on every keystroke).
    const coreKey = field === 'position' ? 'pos' : field === 'rotation' ? 'rot' : 'scale';

    // Apply to all selected entities (multi-edit)
    selectedIds.forEach((eid) => {
      const ent = world.entities.find((e) => e.id === eid);
      if (!ent) return;
      const entVec = [...ent[field]] as [number, number, number];
      entVec[axisIdx] = num;
      updateEntity(
        eid,
        { [field]: entVec },
        `Set ${ent.name} ${field}`,
        `apply_editor_command transform id=${eid} ${coreKey}=${entVec.join(',')}`
      );
    });
  };

  return (
    <aside className="flex h-full min-h-0 min-w-0 select-none flex-col overflow-hidden border-l border-outline-variant bg-surface-container-low">
      {/* Right Dock Tab Bar */}
      <div
        role="tablist"
        aria-label="Right dock"
        className="flex items-center border-b border-outline-variant bg-surface-container-lowest"
      >
        {(
          [
            ['inspector', 'Inspector'],
            ['node', 'Node'],
            ['history', 'History'],
            ['niu', 'NIU'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            type="button"
            onClick={() => setTab(id)}
            className={`border-t-2 px-gutter-sm py-gutter-xs font-label text-label-sm ${
              tab === id
                ? 'border-r border-outline-variant border-t-primary bg-surface-container-low px-gutter-md text-primary'
                : 'border-t-transparent text-on-surface-variant hover:text-on-surface'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* INSPECTOR: INLINE JSON SCHEMA EDITOR */}
      {tab === 'inspector' && inspectFileInDock && selectedFile && (
        <div className="flex flex-1 flex-col gap-gutter-sm overflow-hidden p-gutter-sm">
          <div className="flex items-center justify-between border-b border-outline-variant pb-gutter-xs">
            <div className="min-w-0">
              <div className="truncate font-headline text-headline-sm text-primary">
                {selectedFile.name}
              </div>
              <div className="truncate font-mono text-mono-sm text-on-surface-variant">
                {selectedFile.path}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInspectFileInDock(false)}
              className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Entity
            </button>
          </div>

          <textarea
            value={fileDraft}
            onChange={(e) => {
              setFileDraft(e.target.value);
              setFileError(null);
            }}
            spellCheck={false}
            className="flex-1 resize-none rounded-xs border border-outline-variant bg-surface-container-lowest p-gutter-sm font-mono text-mono-sm leading-relaxed text-on-surface focus:border-primary focus:outline-none"
          />

          {fileError && (
            <div className="rounded-xs border border-error/60 bg-error-container px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-error-container">
              Schema Error: {fileError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-gutter-xs">
            <button
              type="button"
              onClick={() => {
                const res = updateVirtualFileContent(selectedFile.id, fileDraft);
                if (!res.ok) setFileError(res.error || 'Validation failed');
                else setFileError(null);
              }}
              className="rounded-xs bg-primary-container py-gutter-xs font-label text-label-sm text-on-primary-container"
            >
              Validate &amp; Apply
            </button>
            <button
              type="button"
              onClick={() => {
                setFileDraft(selectedFile.content);
                setFileError(null);
              }}
              className="rounded-xs border border-outline-variant bg-surface-container-high py-gutter-xs font-label text-label-sm text-on-surface"
            >
              Revert
            </button>
          </div>
        </div>
      )}

      {/* INSPECTOR: EDGE-TO-EDGE GODOT ENTITY INSPECTOR */}
      {tab === 'inspector' && (!inspectFileInDock || !selectedFile) && selectedEntity && (
        <div className="flex flex-1 flex-col overflow-y-auto">
          {/* Entity Name Header */}
          <div className="flex items-center justify-between gap-gutter-xs border-b border-outline-variant bg-surface-container p-gutter-sm">
            <input
              type="text"
              aria-label="Entity Name"
              value={selectedEntity.name}
              onChange={(e) =>
                updateEntity(selectedEntity.id, { name: e.target.value }, `Rename ${selectedEntity.name}`)
              }
              className="min-w-0 flex-1 rounded-xs border border-transparent bg-transparent px-1 py-0.5 font-headline text-headline-sm text-on-surface hover:border-outline-variant focus:border-primary focus:bg-surface-container-lowest focus:outline-none"
            />
            <div className="flex shrink-0 items-center gap-1">
              {selectedIds.length > 1 && (
                <span className="rounded-xs bg-secondary-container px-1 py-0.5 font-mono text-mono-xs text-on-secondary-container">
                  {selectedIds.length} sel
                </span>
              )}
              <button
                type="button"
                title="Focus Camera (F)"
                onClick={() => triggerFocusSelected()}
                className="rounded-xs border border-outline-variant bg-surface-container p-0.5 text-on-surface-variant hover:border-primary hover:text-primary"
              >
                <span className="material-symbols-outlined text-[12px]">center_focus_strong</span>
              </button>
              <button
                type="button"
                title="Duplicate"
                onClick={() => duplicateEntity(selectedEntity.id)}
                className="rounded-xs border border-outline-variant bg-surface-container p-0.5 text-on-surface-variant hover:border-primary hover:text-primary"
              >
                <span className="material-symbols-outlined text-[12px]">content_copy</span>
              </button>
              {selectedEntity.id !== 'root_main' && (
                <button
                  type="button"
                  title="Delete"
                  onClick={() => deleteEntity(selectedEntity.id)}
                  className="rounded-xs border border-outline-variant bg-surface-container p-0.5 text-on-surface-variant hover:border-error hover:text-error"
                >
                  <span className="material-symbols-outlined text-[12px]">delete</span>
                </button>
              )}
              <span className="font-mono text-mono-sm text-primary">
                {selectedEntity.id}
              </span>
            </div>
          </div>

          {/* Type-specific Quick Actions (live Rust core commands) */}
          {(selectedEntity.partKind === 'agent' ||
            (selectedEntity.partKind === 'plant' &&
              /(cow|horse|sheep|goat|pig|bull|calf|lamb|foal|dog|cat|fox|wolf|deer|stag|fish|salmon|trout|carp|grazer|predator|rabbit|boar|bear|elk|rat|mouse|frog|snake|chicken|bird)/i.test(
                selectedEntity.name || ''
              ))) && (
            <div className="flex items-center justify-between gap-2 border-b border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant shrink-0">Live Skeleton</span>
              <div className="flex items-center gap-1 shrink-0">
                {(
                  [
                    ['auto', 'Auto', 'Auto (follows Skeletons menu)'],
                    ['on', 'ON', 'Force ON for this entity'],
                    ['off', 'OFF', 'Force OFF for this entity'],
                  ] as const
                ).map(([mode, label, tip]) => {
                  const cur = displayFlags.skelOverrides?.[selectedEntity.id] ?? 'auto';
                  const active = cur === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      title={tip}
                      onClick={() =>
                        setDisplayFlags((prev) => {
                          const nextOv = { ...(prev.skelOverrides ?? {}) };
                          if (mode === 'auto') delete nextOv[selectedEntity.id];
                          else nextOv[selectedEntity.id] = mode;
                          return { ...prev, skelOverrides: nextOv };
                        })
                      }
                      className={`whitespace-nowrap rounded-xs border px-1.5 py-0.5 font-mono text-mono-xs ${
                        active
                          ? mode === 'off'
                            ? 'border-error bg-error/15 text-error'
                            : 'border-primary bg-primary/15 text-primary'
                          : 'border-outline-variant bg-surface-container text-on-surface-variant hover:border-primary hover:text-on-surface'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {selectedEntity.partKind === 'agent' && (
            <div className="flex flex-col gap-1 border-b border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-mono-xs text-on-surface-variant">
                <span>HP: <strong className="text-on-surface">{Math.round(selectedEntity.health ?? selectedEntity.condition ?? 100)}</strong></span>
                <span>Age: <strong className="text-on-surface">{selectedEntity.age ?? 0}t</strong></span>
                <span>Job: <strong className="text-primary">{selectedEntity.job || 'none'}</strong></span>
                {selectedEntity.disabilities && selectedEntity.disabilities.length > 0 && (
                  <span className="text-tertiary">Traits: {selectedEntity.disabilities.join(', ')}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <select
                  aria-label="Agent job"
                  value={selectedEntity.job || 'none'}
                  onChange={async (e) => {
                    const res = await runBridgeCommands([`job ${selectedEntity.id} ${e.target.value}`]);
                    notify(res[0]?.output ?? 'Job updated', res[0]?.ok ? 'success' : 'warn');
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-xs text-on-surface"
                >
                  {['none', 'farmer', 'lumberjack', 'builder', 'herbalist', 'trader', 'fisher', 'cook', 'herder', 'smith', 'guard', 'teacher', 'collector', 'politician', 'miner'].map((role) => (
                    <option key={role} value={role}>Job: {role}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setActiveWorkspace('emotion')}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
                >
                  Emotions
                </button>
                <button
                  type="button"
                  onClick={() => setActiveWorkspace('bodily')}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
                >
                  Bodily
                </button>
                <button
                  type="button"
                  onClick={() => setActiveWorkspace('medical')}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
                >
                  Medical
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await runBridgeCommands([`heal ${selectedEntity.id}`]);
                    notify(res[0]?.output ?? 'Healed', res[0]?.ok ? 'success' : 'warn');
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-success hover:border-success"
                >
                  Heal
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await runBridgeCommands([`feed ${selectedEntity.id}`]);
                    notify(res[0]?.output ?? 'Fed', res[0]?.ok ? 'success' : 'warn');
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
                >
                  Feed
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await runBridgeCommands([`give ${selectedEntity.id} goods 5`]);
                    notify(res[0]?.output ?? 'Gave 5 goods', res[0]?.ok ? 'success' : 'warn');
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
                >
                  +5 Goods
                </button>
                <button
                  type="button"
                  onClick={() => void askSelectedNpc('How are you doing right now?')}
                  className="rounded-xs border border-primary/50 bg-secondary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-secondary-container hover:brightness-110"
                >
                  Talk / Speak
                </button>
              </div>
              {/* Inline Mind & Talk (Voice) Card (v34) */}
              <div className="mt-1 flex flex-col gap-1 rounded-xs border border-outline-variant bg-surface-container-lowest p-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-label text-label-sm font-medium text-primary">Mind & Talk</span>
                  <label className="flex cursor-pointer items-center gap-1 font-mono text-mono-xs text-on-surface-variant">
                    <input
                      type="checkbox"
                      checked={npcTtsOn}
                      onChange={(e) => {
                        const v = e.target.checked;
                        setNpcTtsOn(v);
                        saveLlmConfig({ ...loadLlmConfig(), ttsEnabled: v });
                      }}
                      className="accent-primary"
                    />
                    Voice
                  </label>
                </div>
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-mono-xs text-on-surface-variant">
                  <span>Fac: <strong className="text-on-surface">{selectedEntity.faction || npcProfile?.faction || 'none'}</strong></span>
                  <span>Class: <strong className="text-on-surface">{selectedEntity.socialClass || npcProfile?.social_class || 'working'}</strong></span>
                  {selectedEntity.heldItem && (
                    <span>Held: <strong className="text-tertiary">{selectedEntity.heldItem}</strong></span>
                  )}
                </div>
                <div className="rounded-xs bg-surface-container px-1.5 py-1 font-mono text-mono-xs italic text-on-surface">
                  “{selectedEntity.thought || `Focusing on ${(selectedEntity.activity || npcProfile?.activity || 'idle').replace(/_/g, ' ')} as a ${selectedEntity.job || npcProfile?.job || 'villager'}.`}”
                </div>
                <div className="flex flex-wrap gap-1">
                  {['What are you doing?', 'How do you feel?', 'What do you carry?'].map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={npcTalkBusy}
                      onClick={() => void askSelectedNpc(q)}
                      className="rounded-xs border border-outline-variant bg-surface-container px-1.5 py-0.5 font-mono text-mono-xs text-on-surface-variant hover:border-primary hover:text-primary"
                    >
                      {q.replace('?', '')}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1">
                  <input
                    type="text"
                    aria-label="Talk to villager"
                    placeholder="Ask this villager..."
                    value={npcTalkInput}
                    onChange={(e) => setNpcTalkInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void askSelectedNpc(npcTalkInput);
                    }}
                    className="min-w-0 flex-1 rounded-xs border border-outline-variant bg-surface-container px-1.5 py-0.5 font-mono text-mono-xs text-on-surface focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={npcTalkBusy || !npcTalkInput.trim()}
                    onClick={() => void askSelectedNpc(npcTalkInput)}
                    className="rounded-xs border border-primary/50 bg-primary/15 px-2 py-0.5 font-label text-label-sm text-primary hover:bg-primary/25 disabled:opacity-50"
                  >
                    {npcTalkBusy ? '...' : 'Ask'}
                  </button>
                </div>
                {npcTalkReply && (
                  <div className="rounded-xs border border-primary/30 bg-primary/5 px-1.5 py-1 font-mono text-mono-xs text-on-surface">
                    <span className="mr-1 rounded-xs bg-primary/20 px-1 py-0.25 text-[9px] font-semibold uppercase text-primary">
                      {npcTalkSource || 'Offline Cognitive'}
                    </span>
                    {npcTalkReply}
                  </div>
                )}
              </div>
              {/* Universal Taxonomy NPC: Realism LOD, Autonomy Mode, Species Profile, History & Randomize */}
              <div className="grid grid-cols-3 gap-1 pt-0.5">
                <select
                  aria-label="NPC realism LOD"
                  value={npcProfile?.lod ?? 2}
                  onChange={async (e) => {
                    const v = e.target.value;
                    const res = await runBridgeCommands([`npc_lod ${selectedEntity.id} ${v}`]);
                    notify(res[0]?.output ?? 'LOD updated', res[0]?.ok ? 'success' : 'warn');
                    await refreshNpcProfile(selectedEntity.id);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface min-w-0"
                >
                  <option value={0}>LOD 0: Ambient</option>
                  <option value={1}>LOD 1: Scripted</option>
                  <option value={2}>LOD 2: Emergent</option>
                </select>
                <select
                  aria-label="NPC autonomy mode"
                  value={npcProfile?.mode ?? 'free'}
                  onChange={async (e) => {
                    const res = await runBridgeCommands([`npc_mode ${selectedEntity.id} ${e.target.value}`]);
                    notify(res[0]?.output ?? 'Mode updated', res[0]?.ok ? 'success' : 'warn');
                    await refreshNpcProfile(selectedEntity.id);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface min-w-0"
                >
                  <option value="free">Mode: Free</option>
                  <option value="scripted">Mode: Scripted</option>
                  <option value="authored">Mode: Authored</option>
                </select>
                <select
                  aria-label="NPC species profile"
                  value={npcProfile?.species_profile ?? 'human'}
                  onChange={async (e) => {
                    const res = await runBridgeCommands([`npc_species ${selectedEntity.id} ${e.target.value}`]);
                    notify(res[0]?.output ?? 'Species updated', res[0]?.ok ? 'success' : 'warn');
                    await refreshNpcProfile(selectedEntity.id);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface min-w-0"
                >
                  {['human', 'livestock', 'canine', 'feline', 'rodent', 'avian', 'aquatic', 'insect', 'mythic'].map((sp) => (
                    <option key={sp} value={sp}>{sp}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1 pt-0.5">
                <input
                  type="text"
                  aria-label="NPC background history"
                  value={npcBackstoryDraft}
                  onChange={(e) => setNpcBackstoryDraft(e.target.value)}
                  placeholder="Background / history..."
                  className="flex-1 min-w-0 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-body text-body-xs text-on-surface"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const text = npcBackstoryDraft.trim();
                    if (!text) return;
                    const res = await runBridgeCommands([`npc_backstory ${selectedEntity.id} ${text}`]);
                    notify(res[0]?.output ?? 'History saved', res[0]?.ok ? 'success' : 'warn');
                    await refreshNpcProfile(selectedEntity.id);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary shrink-0"
                >
                  Set History
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await runBridgeCommands([`npc_randomize ${selectedEntity.id}`]);
                    notify(res[0]?.output ?? 'NPC randomized', res[0]?.ok ? 'success' : 'warn');
                    await refreshNpcProfile(selectedEntity.id);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface-variant hover:text-primary hover:border-primary shrink-0"
                >
                  Randomize
                </button>
              </div>
              {npcProfile && (
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-xs bg-surface-container-lowest px-gutter-xs py-1 font-mono text-mono-xs text-on-surface-variant">
                  <span>Faction: <strong className="text-on-surface">{npcProfile.faction || 'none'}</strong></span>
                  <span>Team: <strong className="text-on-surface">{npcProfile.team || 'none'}</strong></span>
                  <span>Class: <strong className="text-on-surface">{npcProfile.social_class || 'working'}</strong></span>
                  <span>Rank: <strong className="text-on-surface">{npcProfile.rank ?? 0}</strong></span>
                  <span>Learned: <strong className="text-primary">{npcProfile.implicit_values_count ?? 0}</strong></span>
                  {npcProfile.morals && (
                    <span>
                      Care:{' '}
                      <strong className="text-on-surface">{Math.round((npcProfile.morals.care ?? 0.5) * 100)}%</strong>
                      {' '}Fair:{' '}
                      <strong className="text-on-surface">{Math.round((npcProfile.morals.fairness ?? 0.5) * 100)}%</strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          {selectedEntity.partKind === 'plant' && (
            <div className="flex items-center justify-between gap-2 border-b border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-xs font-mono text-mono-xs">
              <span className="text-on-surface-variant shrink-0">Size ({(selectedEntity.sizeMul ?? 1).toFixed(1)}×)</span>
              <input
                key={`sz-${selectedEntity.id}`}
                type="range"
                min={0.3}
                max={3.0}
                step={0.1}
                defaultValue={selectedEntity.sizeMul ?? 1}
                onPointerUp={async (e) => {
                  const v = Number((e.target as HTMLInputElement).value);
                  const res = await runBridgeCommands([`apply_editor_command organism_set id=${selectedEntity.id} field=size_mul value=${v}`]);
                  notify(res[0]?.output ?? 'Size updated', res[0]?.ok ? 'success' : 'warn');
                }}
                onKeyUp={async (e) => {
                  const v = Number((e.target as HTMLInputElement).value);
                  const res = await runBridgeCommands([`apply_editor_command organism_set id=${selectedEntity.id} field=size_mul value=${v}`]);
                  notify(res[0]?.output ?? 'Size updated', res[0]?.ok ? 'success' : 'warn');
                }}
                className="flex-1 accent-primary"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await runBridgeCommands([`apply_editor_command organism_clear id=${selectedEntity.id}`]);
                  notify(res[0]?.output ?? 'Cleared', res[0]?.ok ? 'info' : 'warn');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 text-on-surface-variant hover:border-primary"
              >
                Reset
              </button>
            </div>
          )}
          {(selectedEntity.partKind === 'prop' || selectedEntity.partKind === 'structure' || selectedEntity.partKind === 'rock') && selectedEntity.id !== 'root_main' && (
            <div className="flex flex-wrap items-center gap-1 border-b border-outline-variant bg-surface-container-low px-gutter-sm py-gutter-xs">
              <button
                type="button"
                onClick={async () => {
                  const res = await runBridgeCommands([`ignite ${selectedEntity.id}`]);
                  notify(res[0]?.output ?? 'Ignite', res[0]?.ok ? 'success' : 'warn');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-error hover:border-error"
              >
                Ignite
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await runBridgeCommands([`crumble ${selectedEntity.id} 0.08`]);
                  notify(res[0]?.output ?? 'Crumble', res[0]?.ok ? 'success' : 'warn');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
              >
                Crumble
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await runBridgeCommands([`settlecheck ${selectedEntity.id}`]);
                  notify(res[0]?.output ?? 'Checked', res[0]?.ok ? 'info' : 'warn');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
              >
                Settle Check
              </button>
            </div>
          )}

          {/* Identity */}
          <div className="border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs font-title text-title-sm text-on-surface flex items-center gap-gutter-xs min-w-0">
            <span className="shrink-0 whitespace-nowrap">Identity</span>
            <input
              type="text"
              placeholder="Filter…"
              value={inspectorFilter}
              onChange={(e) => setInspectorFilter(e.target.value)}
              className="flex-1 min-w-0 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPresetModal((v) => !v)}
              className="shrink-0 whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
            >
              Presets
            </button>
          </div>
          {showPresetModal && (
            <div className="border-b border-primary/50 bg-surface-container p-gutter-sm flex flex-col gap-1.5 font-mono text-mono-xs">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-primary">Material &amp; Weathering Presets</span>
                <button type="button" onClick={() => setShowPresetModal(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {[
                  { label: 'Fresh Oak', material: 'WoodPlanks', years: 0, hydration: 0.2, saltMolKg: 0.01 },
                  { label: 'Aged Timber (10y)', material: 'WoodPlanks', years: 10, hydration: 0.45, saltMolKg: 0.05 },
                  { label: 'Damp Stone (5y)', material: 'Stone', years: 5, hydration: 0.72, saltMolKg: 0.08 },
                  { label: 'Weathered Iron', material: 'Iron', years: 12, hydration: 0.65, saltMolKg: 0.35 },
                ].map((pr) => (
                  <button
                    key={pr.label}
                    type="button"
                    onClick={() => {
                      selectedIds.forEach((eid) =>
                        updateEntity(
                          eid,
                          { material: pr.material, years: pr.years, hydration: pr.hydration, saltMolKg: pr.saltMolKg },
                          `Apply preset ${pr.label}`,
                          `apply_editor_command set_exposure id=${eid} years=${pr.years} hydration=${pr.hydration} saltMolKg=${pr.saltMolKg}`
                        )
                      );
                      notify(`Applied preset: ${pr.label}`, 'success');
                      setShowPresetModal(false);
                    }}
                    className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1 text-left text-on-surface hover:border-primary"
                  >
                    {pr.label}
                  </button>
                ))}
              </div>
              {presets.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1 border-t border-outline-variant">
                  {presets.map((p, idx) => (
                    <span
                      key={`${p.name}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-xs border border-outline-variant bg-surface-container-high px-1.5 py-0.5 text-primary"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const pp = p.properties as Record<string, any>;
                          selectedIds.forEach((eid) =>
                            updateEntity(
                              eid,
                              pp,
                              `Apply saved preset ${p.name}`,
                              `apply_editor_command set_exposure id=${eid} years=${pp.years ?? 0} hydration=${pp.hydration ?? 0.25} saltMolKg=${pp.saltMolKg ?? 0}${Number(pp.years ?? 0) <= 0 ? ' reset=1' : ''}`
                            )
                          );
                          setShowPresetModal(false);
                        }}
                        className="hover:underline"
                      >
                        {p.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete preset ${p.name}`}
                        onClick={() => {
                          const next = presets.filter((_, i) => i !== idx);
                          setPresets(next);
                          savePresets(next);
                        }}
                        className="text-on-surface-variant hover:text-error"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  const next: InspectorPreset[] = [
                    ...presets,
                    {
                      name: `Preset ${presets.length + 1}`,
                      properties: {
                        material: selectedEntity.material,
                        years: selectedEntity.years,
                        hydration: selectedEntity.hydration,
                        saltMolKg: selectedEntity.saltMolKg,
                      },
                    },
                  ];
                  setPresets(next);
                  savePresets(next);
                  notify('Saved current inspector values as preset', 'success');
                }}
                className="self-start rounded-xs bg-primary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-primary-container"
              >
                + Save Current as Preset
              </button>
            </div>
          )}
          <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm">
            {(() => {
              const properties = [
                { label: 'Asset ID', value: selectedEntity.assetId, type: 'text' as const },
                { label: 'Source (glTF)', value: selectedEntity.sourcePath, type: 'text' as const },
                { 
                  label: 'Mass (kg)', 
                  value: selectedEntity.massKg, 
                  type: 'number' as const,
                  onChange: (val: number) => selectedIds.forEach(eid => 
                    updateEntity(eid, { massKg: Math.max(0, val) }, `Set mass`, `apply_editor_command set_mass id=${eid} massKg=${val}`)
                  )
                },
              ];
              return properties
                .filter((p) => p.label.toLowerCase().includes(inspectorFilter.toLowerCase()))
                .map((p, idx) => (
                  <div key={idx} className="grid grid-cols-[88px_1fr] items-center gap-gutter-xs">
                    <span className="font-body text-body-sm text-on-surface-variant">{p.label}</span>
                    {p.type === 'text' ? (
                      <span className="truncate font-mono text-mono-sm text-on-surface">{p.value as string}</span>
                    ) : (
                      <input
                        type="number"
                        value={p.value as number}
                        onChange={(e) => p.onChange(Number(e.target.value))}
                        className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                      />
                    )}
                  </div>
                ));
            })()}
          </div>

          {/* Transform (SI Units) */}
          {(!inspectorFilter.trim() || 'transform position rotation scale x y z'.includes(inspectorFilter.trim().toLowerCase())) && (<>
          <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs">
            <span className="font-title text-title-sm text-on-surface">Transform</span>
            <div className="flex items-center gap-gutter-xs">
              <span className="font-mono text-mono-sm text-on-surface-variant">SI (m / deg)</span>
              {selectedIds.length > 1 && (
                <span className="rounded-xs bg-secondary-container px-1 py-0.5 font-mono text-mono-xs text-on-secondary-container">
                  {selectedIds.length} entities
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm">
            {(
              [
                ['Position', 'position'],
                ['Rotation', 'rotation'],
                ['Scale', 'scale'],
              ] as const
            ).map(([label, field]) => (
              <div key={field} className="grid grid-cols-[64px_1fr] items-center gap-gutter-xs">
                <span className="font-body text-body-sm text-on-surface-variant">{label}</span>
                <div className="grid grid-cols-3 gap-gutter-2xs">
                  {(
                    [
                      [0, 'border-l-axis-x'],
                      [1, 'border-l-axis-y'],
                      [2, 'border-l-axis-z'],
                    ] as const
                  ).map(([idx, borderCls]) => (
                    <input
                      key={idx}
                      type="number"
                      step={field === 'rotation' ? 1 : 0.1}
                      value={selectedEntity[field][idx]}
                      onChange={(e) => handleVectorEdit(field, idx, e.target.value)}
                      className={`min-w-0 rounded-xs border border-outline-variant border-l-2 ${borderCls} bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none`}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
          </>)}

          {/* Material & Aging */}
          {(!inspectorFilter.trim() || 'material aging exposure years sun uv hydration salt moss'.includes(inspectorFilter.trim().toLowerCase())) && (<>
          <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs">
            <span className="font-title text-title-sm text-on-surface">Material &amp; Aging</span>
            <span className="font-mono text-mono-sm text-success">{selectedEntity.provenance}</span>
          </div>
          <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm">
            <div className="grid grid-cols-[88px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Material</span>
              <select
                value={matDraft}
                onChange={(e) => setMatDraft(e.target.value)}
                className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-sm text-on-surface"
              >
                {materialSpecs.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Condition</span>
              <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                {exposurePreview?.conditionPct ?? selectedEntity.condition}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={exposurePreview?.conditionPct ?? selectedEntity.condition}
              onChange={(e) => {
                const targetCond = Number(e.target.value);
                const derivedYears = Number(((100 - targetCond) / 7).toFixed(1));
                setYearsDraft(derivedYears);
              }}
              className="w-full"
            />

            <div className="grid grid-cols-3 gap-gutter-2xs font-mono text-mono-sm">
              <label className="flex flex-col gap-0.5 text-on-surface-variant">
                Years
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  value={yearsDraft}
                  onChange={(e) => setYearsDraft(Number(e.target.value))}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-on-surface tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-on-surface-variant">
                Sun/UV
                <input
                  type="number"
                  step={0.05}
                  min={0}
                  max={1}
                  value={uvDraft}
                  onChange={(e) => setUvDraft(Number(e.target.value))}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-on-surface tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-on-surface-variant">
                Hydration
                <input
                  type="number"
                  step={0.05}
                  min={0}
                  max={1}
                  value={hydDraft}
                  onChange={(e) => setHydDraft(Number(e.target.value))}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-on-surface tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-[88px_1fr] items-center gap-gutter-xs font-mono text-mono-sm">
              <span className="font-body text-body-sm text-on-surface-variant">
                Salt ({saltDraft.toFixed(2)})
              </span>
              <input
                type="range"
                min={0}
                max={1.2}
                step={0.02}
                value={saltDraft}
                onChange={(e) => setSaltDraft(Number(e.target.value))}
                className="w-full"
              />
            </div>

            <div className="grid grid-cols-[88px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Toughness</span>
              <span className="font-mono text-mono-sm text-on-surface-variant">
                {exposurePreview?.toughnessMpa ?? '0.69'} MPa (Derived)
              </span>
            </div>

            <div className="grid grid-cols-[88px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Colonization</span>
              <span className="truncate font-mono text-mono-sm text-success">
                {selectedEntity.colonization
                  ? `${selectedEntity.colonization.organism} ${selectedEntity.colonization.percent}%`
                  : 'None (Clean Surface)'}
              </span>
            </div>

            {exposurePreview && (
              <div className="flex flex-col gap-0.5 rounded-xs border border-outline-variant bg-surface-container-lowest p-gutter-xs font-mono text-mono-sm text-on-surface-variant">
                <div className="flex items-center justify-between text-on-surface">
                  <span>Exposure Causes (NIU Log)</span>
                  {selectedEntity.colonization && (
                    <button
                      type="button"
                      onClick={() => removeEntityColonization(selectedEntity.id)}
                      className="text-error hover:underline"
                    >
                      Clear Bio
                    </button>
                  )}
                </div>
                {exposurePreview.causes.slice(0, 3).map((c, idx) => (
                  <span
                    key={idx}
                    className={
                      c.severity === 'warn'
                        ? 'text-tertiary'
                        : c.severity === 'good'
                          ? 'text-success'
                          : 'text-on-surface-variant'
                    }
                  >
                    · {c.label}: {c.effect}
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-gutter-xs pt-gutter-2xs">
              <button
                type="button"
                onClick={() =>
                  applyMaterialExposure(
                    selectedEntity.id,
                    matDraft,
                    yearsDraft,
                    uvDraft,
                    hydDraft,
                    saltDraft
                  )
                }
                className="rounded-xs bg-primary-container py-gutter-xs font-label text-label-sm text-on-primary-container hover:bg-primary hover:text-on-primary"
              >
                Apply Override
              </button>
              <button
                type="button"
                onClick={() => {
                  setYearsDraft(0);
                  setSaltDraft(0);
                  setHydDraft(0.25);
                  applyMaterialExposure(selectedEntity.id, matDraft, 0, uvDraft, 0.25, 0);
                  void runBridgeCommands([`apply_editor_command set_exposure id=${selectedEntity.id} years=0 sunUv=0 hydration=0.25 saltMolKg=0 reset=1`]);
                }}
                className="rounded-xs border border-outline-variant bg-surface-container-high py-gutter-xs font-label text-label-sm text-on-surface hover:border-primary"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Modular Components */}
          <div className="relative flex items-center justify-between border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs">
            <span className="font-title text-title-sm text-on-surface">Components</span>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setActiveWorkspace('items')}
                className="font-mono text-mono-sm text-on-surface-variant hover:text-primary"
              >
                Item View
              </button>
              <button
                type="button"
                onClick={() => setShowCompPop((v) => !v)}
                className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-mono text-mono-sm text-primary hover:border-primary"
              >
                + Add
              </button>
            </div>
            {showCompPop && (
              <div className="absolute right-2 top-full z-30 mt-0.5 flex w-44 flex-col rounded-xs border border-primary/60 bg-surface-container-high py-1 font-mono text-mono-sm">
                {AVAILABLE_COMPONENTS.map((comp) => (
                  <button
                    key={comp}
                    type="button"
                    onClick={() => {
                      addEntityComponent(selectedEntity.id, comp);
                      setShowCompPop(false);
                    }}
                    className="px-2 py-1 text-left text-on-surface hover:bg-secondary-container"
                  >
                    + {comp}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-1 border-b border-outline-variant p-gutter-sm font-mono text-mono-sm">
            {selectedEntity.components.map((comp) => (
              <span
                key={comp}
                className="inline-flex items-center gap-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface"
              >
                {comp}
                <button
                  type="button"
                  onClick={() => removeEntityComponent(selectedEntity.id, comp)}
                  className="text-on-surface-variant hover:text-error"
                >
                  ×
                </button>
              </span>
            ))}
          </div>

          </>)}

          {/* Placement */}
          <div className="border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs font-title text-title-sm text-on-surface">
            Placement
          </div>
          <div className="grid grid-cols-3 gap-gutter-2xs p-gutter-sm">
            {(['Fixed', 'Free', 'Snap'] as PlacementMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() =>
                  updateEntity(
                    selectedEntity.id,
                    { placement: mode },
                    `Set placement ${mode}`,
                    `apply_editor_command update_entity id=${selectedEntity.id} placement=${mode}`
                  )
                }
                className={`rounded-xs py-gutter-2xs font-label text-label-sm ${
                  selectedEntity.placement === mode
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'bg-surface-container-high text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* EMPTY STATE */}
      {(tab === 'inspector' || tab === 'node') && !selectedEntity && (
        <div className="flex flex-1 items-center justify-center p-gutter-md text-center font-mono text-mono-sm text-on-surface-variant">
          Select an entity in the Scene Tree or 3D viewport to inspect its properties.
        </div>
      )}

      {/* NODE TAB */}
      {tab === 'node' && selectedEntity && (
        <div className="flex flex-1 flex-col gap-gutter-sm p-gutter-sm font-mono text-mono-sm">
          <div className="flex flex-col gap-gutter-xs rounded-xs border border-outline-variant bg-surface-container p-gutter-sm">
            <span className="text-on-surface">Name: {selectedEntity.name} ({selectedEntity.id})</span>
            <span className="text-on-surface-variant">Kind: {selectedEntity.partKind} · Node: {selectedEntity.nodeType}</span>
            <span className="text-on-surface-variant">Groups: {selectedEntity.groups.length ? selectedEntity.groups.join(', ') : 'none'}</span>
            <span className="text-on-surface-variant">Material: {selectedEntity.material} · Mass: {selectedEntity.massKg} kg</span>
            <span className="text-primary">Components: {selectedEntity.components.length ? selectedEntity.components.join(', ') : 'none'}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowWorkshopModal(true)}
            className="rounded-xs border border-outline-variant bg-surface-container-high py-gutter-xs font-label text-label-sm text-on-surface hover:border-primary"
          >
            Inspect glTF &amp; Proxies
          </button>
        </div>
      )}

      {/* HISTORY TAB */}
      {tab === 'history' && (
        <div className="flex flex-1 flex-col gap-gutter-xs overflow-y-auto p-gutter-sm font-mono text-mono-sm">
          <div className="flex items-center justify-between border-b border-outline-variant pb-gutter-2xs text-on-surface-variant">
            <span>Transactions (Cap: {settings.undoCap})</span>
            <span>{undoStack.length}</span>
          </div>
          <div className="grid grid-cols-2 gap-gutter-xs">
            <button
              type="button"
              disabled={!canUndo}
              onClick={undo}
              className="rounded-xs border border-outline-variant bg-surface-container-high py-gutter-2xs text-on-surface hover:border-primary disabled:opacity-40"
            >
              Undo
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={redo}
              className="rounded-xs border border-outline-variant bg-surface-container-high py-gutter-2xs text-on-surface hover:border-primary disabled:opacity-40"
            >
              Redo
            </button>
          </div>
          <div className="flex flex-col gap-gutter-2xs">
            {undoStack.length === 0 ? (
              <div className="py-4 text-center text-on-surface-variant">
                No transactions yet. Edit transforms or terrain to record history.
              </div>
            ) : (
              [...undoStack].reverse().map((tx, idx) => (
                <div
                  key={tx.id}
                  className={`px-gutter-xs py-gutter-2xs ${
                    idx === 0
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'bg-surface-container-high text-on-surface-variant'
                  }`}
                >
                  <div>{tx.label}</div>
                  <div className="truncate text-mono-xs opacity-80">{tx.cliCommand}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* NIU CHUNK INSPECTOR TAB */}
      {tab === 'niu' && (
        <div className="flex flex-1 flex-col gap-gutter-xs overflow-y-auto p-gutter-sm font-mono text-mono-sm">
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant">Active Chunk (Click to Select)</span>
            <button
              type="button"
              onClick={() => setActiveChunk(0, 0)}
              className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 text-mono-sm text-on-surface hover:border-primary"
            >
              Reset
            </button>
          </div>

          <div className="text-mono-xs text-on-surface-variant">
            Showing {chunkGridMeta.length} nearby chunks of {chunkBounds.total} total (bounds {chunkBounds.minCx}..{chunkBounds.maxCx}, {chunkBounds.minCz}..{chunkBounds.maxCz})
          </div>
          <div className="grid grid-cols-5 gap-1">
            {chunkGridMeta.map(([cx, cz]) => {
              const isActive = cx === world.activeChunk[0] && cz === world.activeChunk[1];
              return (
                <button
                  key={`${cx}_${cz}`}
                  type="button"
                  onClick={() => setActiveChunk(cx, cz)}
                  className={`rounded-xs border px-1 py-1 text-mono-xs ${
                    isActive
                      ? 'border-primary bg-primary-container text-on-primary-container'
                      : 'border-outline-variant bg-surface-container text-on-surface-variant hover:border-primary'
                  }`}
                >
                  {cx},{cz}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-1 text-mono-sm">
            {([
              ['Town Square', Math.round((chunkBounds.minCx + chunkBounds.maxCx) * 0.48), Math.round((chunkBounds.minCz + chunkBounds.maxCz) * 0.50)],
              ['Farmlands', Math.round((chunkBounds.minCx + chunkBounds.maxCx) * 0.32), Math.round((chunkBounds.minCz + chunkBounds.maxCz) * 0.42)],
              ['River Docks', Math.round((chunkBounds.minCx + chunkBounds.maxCx) * 0.62), Math.round((chunkBounds.minCz + chunkBounds.maxCz) * 0.56)],
            ] as const).map(([label, cx, cz]) => (
              <button
                key={label}
                type="button"
                onClick={() => setActiveChunk(cx, cz)}
                className="truncate rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-1 text-on-surface-variant hover:border-primary"
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-gutter-2xs rounded-xs border border-outline-variant bg-surface-container p-gutter-sm">
            <div className="text-on-surface">
              Detail: {(world.terrain.cellSizeM || 1) > 1 ? `${world.terrain.cellSizeM}m grid` : '1m grid'} · Chunk ({world.activeChunk[0]}, {world.activeChunk[1]}) ·{' '}
              {activeChunkTelemetry.cellCount} cells
            </div>
            <div className="text-primary">
              Dom: {activeChunkTelemetry.dominantMaterial} · Avg H:{' '}
              {activeChunkTelemetry.avgHeightM.toFixed(2)}m · Moisture:{' '}
              {activeChunkTelemetry.avgMoisture.toFixed(2)}
            </div>
            <div className="text-on-surface-variant">
              Heat: {activeChunkTelemetry.avgHeat.toFixed(2)} · Pollution:{' '}
              {activeChunkTelemetry.avgPollution.toFixed(2)} · Salt: {settings.ambientSaltMolKg}{' '}
              mol/kg
            </div>
            <div className="text-on-surface-variant">
              Entities: {activeChunkTelemetry.entityCount} ({activeChunkTelemetry.entityMassKg.toFixed(1)}{' '}
              kg) · Tick {simTick} ({simTimeSec.toFixed(1)}s)
            </div>
            <div className="text-success">
              Conservation Delta: {runtimeMetrics.conservationDeltaKg.toFixed(6)} kg
            </div>
          </div>

          <button
            type="button"
            onClick={() => toggleDisplayFlag('proxies')}
            className="rounded-xs border border-outline-variant bg-surface-container-high py-gutter-xs font-label text-label-sm text-on-surface hover:border-primary"
          >
            Proxies: {displayFlags.proxies ? 'Enabled (Surroundings Proxied)' : 'Hidden'}
          </button>
        </div>
      )}
    </aside>
  );
};
