import React, { useEffect, useRef, useState } from 'react';
import { SceneViewport3D } from './components/SceneViewport3D';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BottomDock } from './components/docks/BottomDock';
import { LeftDock } from './components/docks/LeftDock';
import { RightDock } from './components/docks/RightDock';
import { ModelWorkshopModal } from './components/modals/ModelWorkshopModal';
import { RoadmapModal } from './components/modals/RoadmapModal';
import { NewProjectModal } from './components/modals/NewProjectModal';
import { AgentBridgeWorkspace } from './components/workspaces/AgentBridgeWorkspace';
import { EmotionWorkspace } from './components/workspaces/EmotionWorkspace';
import { BodilyWorkspace } from './components/workspaces/BodilyWorkspace';
import { AnimateWorkspace } from './components/workspaces/AnimateWorkspace';
import { AssetLibWorkspace } from './components/workspaces/AssetLibWorkspace';
import { DebuggerWorkspace } from './components/workspaces/DebuggerWorkspace';
import { ItemDetailWorkspace } from './components/workspaces/ItemDetailWorkspace';
import { MedicalWorkspace } from './components/workspaces/MedicalWorkspace';
import { ParticlesWorkspace } from './components/workspaces/ParticlesWorkspace';
import { PhysicsWorkspace } from './components/workspaces/PhysicsWorkspace';
import { PluginManagerWorkspace } from './components/workspaces/PluginManagerWorkspace';
import { ScriptWorkspace } from './components/workspaces/ScriptWorkspace';
import { SettingsWorkspace } from './components/workspaces/SettingsWorkspace';
import { ShadersWorkspace } from './components/workspaces/ShadersWorkspace';
import { SoftTissueWorkspace } from './components/workspaces/SoftTissueWorkspace';
import { VoxelWorkshopWorkspace } from './components/workspaces/VoxelWorkshopWorkspace';
import { AudioWorkspace } from './components/workspaces/AudioWorkspace';
import { VisualScriptingWorkspace } from './components/workspaces/VisualScriptingWorkspace';
import { NiuEngineProvider, useNiuEngine } from './state/useNiuEngine';
import { WorkspaceId } from './types/niu';

const MODE_TABS: Array<{ id: WorkspaceId; label: string; title?: string; icon: string }> = [
  { id: '3d', label: '3D', icon: 'view_in_ar' },
  { id: 'shaders', label: 'Shaders', icon: 'gradient' },
  { id: 'animate', label: 'Animate', icon: 'animation' },
  { id: 'visualscripting', label: 'Visual', title: 'Visual Scripting', icon: 'account_tree' },
  { id: 'script', label: 'Script', icon: 'code' },
  { id: 'assets', label: 'Assets', title: 'Asset Library', icon: 'inventory_2' },
  { id: 'debugger', label: 'Debug', title: 'Debugger', icon: 'bug_report' },
  { id: 'settings', label: 'Settings', icon: 'tune' },
];

const EXTRA_LAB_IDS: WorkspaceId[] = [
  'visualscripting',
  'physics',
  'softtissue',
  'particles',
  'voxel',
  'items',
  'agent',
  'plugins',
  'audio',
  'medical',
  'emotion',
  'bodily',
];

const WorkbenchShell: React.FC = () => {
  const {
    activeWorkspace,
    setActiveWorkspace,
    createBlankSceneTab,
    canUndo,
    canRedo,
    undo,
    redo,
    simState,
    simTick,
    deterministicHash,
    startSim,
    pauseSim,
    stopSim,
    stepSimTicks,
    exportRustSceneSnapshot,
    exportProjectViaBridge,
    importProjectViaBridge,
    exportGameViaBridge,
    importRustSceneSnapshot,
    saveSceneViaBridge,
    openSceneViaBridge,
    loadScenarioViaBridge,
    recoverAutosaveViaBridge,
    world,
    toggleTerrainMesh,
    toggleWaterPlane,
    setShowWorkshopModal,
    setShowRoadmapModal,
    setShowNewProjectModal,
    probeLocalBridge,
    bridgeStatus,
    playerMode,
    displayFlags,
    setDisplayFlags,
    settings,
    notify,
    appendLog,
  } = useNiuEngine();

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  // Layout Editor state (persisted): panel widths/heights + collapse,
  // restored on launch and edited live from the Layout Editor dialog.
  const [savedLayout] = useState<Record<string, number | boolean>>(() => {
    try {
      const raw = localStorage.getItem('niu.layout.v1');
      return raw ? (JSON.parse(raw) as Record<string, number | boolean>) : {};
    } catch {
      return {};
    }
  });
  const numOr = (v: number | boolean | undefined, dflt: number) => (typeof v === 'number' ? v : dflt);
  const boolOr = (v: number | boolean | undefined, dflt: boolean) => (typeof v === 'boolean' ? v : dflt);
  const [leftWidth, setLeftWidth] = useState(() => numOr(savedLayout.leftWidth, 260));
  const [rightWidth, setRightWidth] = useState(() => numOr(savedLayout.rightWidth, 308));
  const [leftCollapsed, setLeftCollapsed] = useState(() => boolOr(savedLayout.leftCollapsed, false));
  const [rightCollapsed, setRightCollapsed] = useState(() => boolOr(savedLayout.rightCollapsed, false));
  const [bottomHeight, setBottomHeight] = useState(() => numOr(savedLayout.bottomHeight, 124));
  const [bottomCollapsed, setBottomCollapsed] = useState(() => boolOr(savedLayout.bottomCollapsed, false));
  const [showLayoutEditor, setShowLayoutEditor] = useState(false);
  const [netInfo, setNetInfo] = useState<{ host: string | null; client: string | null } | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(
        'niu.layout.v1',
        JSON.stringify({ leftWidth, rightWidth, leftCollapsed, rightCollapsed, bottomHeight, bottomCollapsed }),
      );
    } catch {
      /* storage unavailable */
    }
  }, [leftWidth, rightWidth, leftCollapsed, rightCollapsed, bottomHeight, bottomCollapsed]);
  const applyLayoutPreset = (preset: 'default' | 'focus' | 'wide' | 'compact') => {
    if (preset === 'default') {
      setLeftWidth(260); setRightWidth(308); setBottomHeight(124);
      setLeftCollapsed(false); setRightCollapsed(false); setBottomCollapsed(false);
    } else if (preset === 'focus') {
      setLeftCollapsed(true); setRightCollapsed(true); setBottomCollapsed(true);
    } else if (preset === 'wide') {
      setLeftWidth(340); setRightWidth(420); setBottomHeight(160);
      setLeftCollapsed(false); setRightCollapsed(false); setBottomCollapsed(false);
    } else {
      setLeftWidth(210); setRightWidth(260); setBottomHeight(92);
      setLeftCollapsed(false); setRightCollapsed(false); setBottomCollapsed(false);
    }
  };

  const fileLoadRef = useRef<HTMLInputElement | null>(null);

  const startDragLeft = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initW = leftWidth;
    const onMove = (ev: PointerEvent) => {
      setLeftWidth(Math.max(160, Math.min(520, initW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startDragRight = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initW = rightWidth;
    const onMove = (ev: PointerEvent) => {
      setRightWidth(Math.max(220, Math.min(620, initW - (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startDragBottom = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const initH = bottomHeight;
    const onMove = (ev: PointerEvent) => {
      setBottomHeight(Math.max(60, Math.min(420, initH - (ev.clientY - startY))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const downloadSave = () => {
    // Browser-preview convenience only: downloads the last Rust-shaped scene snapshot.
    // Authoritative saving is bridge save_scene via the Electron native dialog.
    const json = exportRustSceneSnapshot();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `niu_scene_snapshot.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Exported Rust scene snapshot (preview download)', 'success');
  };

  const isExtraLab = EXTRA_LAB_IDS.includes(activeWorkspace);

  const menus: Record<
    string,
    Array<{ label: string; shortcut?: string; dividerBefore?: boolean; action: () => void }>
  > = {
    Scene: [
      { label: 'New Project...', shortcut: 'Ctrl+N', action: () => setShowNewProjectModal(true) },
      { label: 'Load Village Scenario', action: () => void loadScenarioViaBridge('village') },
      { label: 'Load Big Village Scenario', action: () => void loadScenarioViaBridge('big_village') },
      { label: 'Reset to Empty 20×20 World', action: () => void loadScenarioViaBridge('empty') },
      {
        label: world.terrain.hasTerrain ? 'Hide Terrain Layer' : 'Add / Show Terrain Layer',
        action: () => toggleTerrainMesh(!world.terrain.hasTerrain),
      },
      {
        label: world.terrain.hasWater ? 'Hide Water Layer' : 'Add / Show Water Layer',
        action: () => toggleWaterPlane(!world.terrain.hasWater),
      },
      {
        label: 'Open Scene (.niu.json)...',
        action: () =>
          bridgeStatus.mode === 'Embedded Core' ? void openSceneViaBridge() : fileLoadRef.current?.click(),
      },
      {
        label: 'Save Scene...',
        shortcut: 'Ctrl+S',
        action: () => void saveSceneViaBridge(),
      },
      {
        label: 'Recover Autosave',
        action: () => void recoverAutosaveViaBridge(),
      },
      {
        label: 'Export Scene Snapshot (JSON)',
        dividerBefore: true,
        action: downloadSave,
      },
      {
        label: 'Export Project (.niuproject)...',
        dividerBefore: true,
        action: () => void exportProjectViaBridge(),
      },
      {
        label: 'Import Project (.niuproject)...',
        action: () => void importProjectViaBridge(),
      },
      {
        label: 'Export Playable Build...',
        dividerBefore: true,
        action: () => void exportGameViaBridge(),
      },
      { label: 'Undo', shortcut: 'Ctrl+Z', action: undo },
      { label: 'Redo', shortcut: 'Ctrl+Y', action: redo },
    ],
    NIU: [
      { label: 'Model Workshop (Primitives / glTF)', action: () => setShowWorkshopModal(true) },
      { label: 'Physics Simulation', dividerBefore: true, action: () => setActiveWorkspace('physics') },
      { label: 'Soft-Tissue & Jiggle Lab', action: () => setActiveWorkspace('softtissue') },
      { label: 'Particle & Fluid Node Graph', action: () => setActiveWorkspace('particles') },
      { label: 'Voxel & Procedural Workshop', action: () => setActiveWorkspace('voxel') },
      { label: 'Detailed Item & Entity View', action: () => setActiveWorkspace('items') },
      { label: 'Medical & Conditions Lab', dividerBefore: true, action: () => setActiveWorkspace('medical') },
      { label: 'Spatial Audio & Weather Lab', action: () => setActiveWorkspace('audio') },
      { label: 'Agent Emotion Viewer', action: () => setActiveWorkspace('emotion') },
      { label: 'Agent Bodily State Viewer', action: () => setActiveWorkspace('bodily') },
      { label: 'AI Agent & Automation Bridge', action: () => setActiveWorkspace('agent') },
      { label: 'Plugin & Content Manager', action: () => setActiveWorkspace('plugins') },
      { label: 'Layout Editor', action: () => setShowLayoutEditor(true) },
      { label: 'Run Headless +10 Ticks', dividerBefore: true, action: () => stepSimTicks(10) },
      { label: 'Connect Rust Bridge', action: () => probeLocalBridge() },
    ],
  };

  const renderModeTab = (ws: { id: WorkspaceId; label: string; title?: string; icon: string }) => {
    const active = activeWorkspace === ws.id;
    return (
      <button
        key={ws.id}
        type="button"
        title={ws.title ?? ws.label}
        onClick={() => setActiveWorkspace(ws.id)}
        className={`inline-flex h-full shrink-0 items-center gap-gutter-2xs whitespace-nowrap border-t-2 px-gutter-sm ${
          active
            ? 'border-x border-x-outline-variant border-t-primary bg-surface-container text-primary'
            : 'border-t-transparent text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
        }`}
      >
        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
          {ws.icon}
        </span>
        <span className="font-label text-label-sm whitespace-nowrap">{ws.label}</span>
      </button>
    );
  };

  // Game-only player mode (shell NIU_PLAYER=1 / --player): editor
  // chrome hidden, bundled scene auto-plays, transport stays.
  useEffect(() => {
    if (playerMode) startSim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerMode]);

  // Frameless window controls, drawn in the app's own top bar.
  type WinApi = {
    winMinimize?: () => void;
    winToggleMaximize?: () => Promise<boolean>;
    winClose?: () => void;
    winIsMaximized?: () => Promise<boolean>;
    winToggleFullscreen?: () => Promise<boolean>;
    netInfo?: () => Promise<{ host: string | null; client: string | null }>;
    onWinMaximized?: (cb: (m: boolean) => void) => () => void;
  };
  const getWinApi = () => (window as unknown as { niu?: WinApi }).niu;
  const [winMaximized, setWinMaximized] = useState(false);
  const [winFullscreen, setWinFullscreen] = useState(false);
  useEffect(() => {
    const api = getWinApi();
    if (!api) return;
    void api.winIsMaximized?.().then((m) => {
      if (typeof m === 'boolean') setWinMaximized(m);
    });
    void api.netInfo?.().then((s) => setNetInfo(s)).catch(() => undefined);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void api.winToggleFullscreen?.().then((m) => { if (typeof m === 'boolean') setWinFullscreen(m); });
      }
    };
    window.addEventListener('keydown', onKey);
    const offMax = api.onWinMaximized?.((m) => setWinMaximized(m));
    return () => { window.removeEventListener('keydown', onKey); offMax?.(); };
  }, []);
  const WindowControls: React.FC = () => (
    <div className="flex items-center" data-nodrag>
      <button
        type="button"
        aria-label="Minimize window"
        title="Minimize"
        onClick={() => getWinApi()?.winMinimize?.()}
        className="flex h-8 w-10 items-center justify-center text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
      >
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">remove</span>
      </button>
      <button
        type="button"
        aria-label={winMaximized ? 'Restore window' : 'Maximize window'}
        title={winMaximized ? 'Restore' : 'Maximize'}
        onClick={() =>
          void getWinApi()
            ?.winToggleMaximize?.()
            .then((m) => { if (typeof m === 'boolean') setWinMaximized(m); })
        }
        className="flex h-8 w-10 items-center justify-center text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
      >
        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
          {winMaximized ? 'filter_none' : 'crop_square'}
        </span>
      </button>
      <button
        type="button"
        aria-label="Toggle fullscreen"
        title="Fullscreen (F11) — covers the Windows taskbar"
        onClick={() =>
          void getWinApi()
            ?.winToggleFullscreen?.()
            .then((m) => { if (typeof m === 'boolean') setWinFullscreen(m); })
        }
        className="flex h-8 w-10 items-center justify-center text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
      >
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
          {winFullscreen ? 'fullscreen_exit' : 'fullscreen'}
        </span>
      </button>
      <button
        type="button"
        aria-label="Close window"
        title="Close"
        onClick={() => getWinApi()?.winClose?.()}
        className="flex h-8 w-10 items-center justify-center text-on-surface-variant hover:bg-error-container hover:text-on-error-container"
      >
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
      </button>
    </div>
  );

  // One app only: outside the desktop shell there is no web/mock mode.
  if (bridgeStatus.mode === 'Mock Preview') {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-surface-dim text-on-surface">
        <div className="flex max-w-md flex-col items-center gap-3 rounded-xs border border-outline-variant bg-surface-container p-6 text-center">
          <span className="material-symbols-outlined text-[32px] text-primary" aria-hidden="true">desktop_windows</span>
          <span className="font-title text-title-md">NIU Engine is a desktop app</span>
          <span className="font-body text-body-sm text-on-surface-variant">
            This page is not the app. Launch the installed NIU Engine application — the editor and its
            embedded Rust engine run together in that one app (no web version, no separate bridge).
          </span>
        </div>
      </div>
    );
  }

  if (playerMode) {
    return (
      <div className="relative h-screen w-screen overflow-hidden bg-surface-dim text-on-surface">
        <SceneViewport3D />
        <div className="app-topbar absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-gutter-2xs rounded-xs border border-outline-variant bg-surface-container px-gutter-sm py-gutter-xs shadow-lg">
          <span className="mr-gutter-xs font-title text-title-sm text-on-surface">NIU Player</span>
          <div className="flex items-center rounded-xs border border-outline-variant bg-surface-container-lowest">
            <button
              type="button"
              onClick={startSim}
              title="Play Simulation (F5)"
              aria-label="Play simulation"
              className={`flex h-6 w-6 items-center justify-center border-r border-outline-variant hover:bg-surface-container-high ${
                simState === 'running' ? 'bg-success-container text-on-success-container' : 'text-success'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">play_arrow</span>
            </button>
            <button
              type="button"
              onClick={pauseSim}
              title="Pause Simulation (F7)"
              aria-label="Pause simulation"
              className={`flex h-6 w-6 items-center justify-center border-r border-outline-variant hover:bg-surface-container-high ${
                simState === 'paused' ? 'text-primary' : 'text-on-surface-variant hover:text-primary'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">pause</span>
            </button>
            <button
              type="button"
              onClick={() => stepSimTicks(1)}
              title="Step Tick (F10)"
              aria-label="Step tick"
              className="flex h-6 w-6 items-center justify-center border-r border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[15px]">skip_next</span>
            </button>
            <button
              type="button"
              onClick={stopSim}
              title="Stop (F8) — resets to the loaded scene"
              aria-label="Stop simulation"
              className="flex h-6 w-6 items-center justify-center text-on-surface-variant hover:bg-surface-container-high hover:text-error"
            >
              <span className="material-symbols-outlined text-[15px]">stop</span>
            </button>
          </div>
          <WindowControls />
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden bg-surface-dim text-on-surface"
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
    >
      <input
        ref={fileLoadRef}
        type="file"
        accept=".json,.niu"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const res = importRustSceneSnapshot(await f.text());
          if (!res.ok) notify(res.error || 'Invalid scene file', 'error');
        }}
        className="hidden"
      />

      {/* GODOT 4 STYLE TOP MENU & WORKSPACE BAR */}
      <header className="app-topbar relative z-30 flex h-8 shrink-0 select-none items-center justify-between gap-gutter-sm border-b border-outline-variant bg-surface-container-low px-gutter-sm">
        {/* Left: Brand + Editor Menu */}
        <div className="flex shrink-0 items-center gap-gutter-xs">
          <div className="flex shrink-0 items-center gap-gutter-xs border-r border-outline-variant pr-gutter-xs">
            <span className="material-symbols-outlined text-[15px] text-primary" aria-hidden="true">
              deployed_code
            </span>
            <span className="whitespace-nowrap font-title text-title-sm text-on-surface">
              NIU Engine
            </span>
          </div>

          <nav aria-label="Main editor menu" className="relative flex items-center gap-gutter-2xs">
            {/* Scene Dropdown */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'Scene' ? null : 'Scene'))}
                className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
              >
                Scene
              </button>
              {openMenu === 'Scene' && (
                <div className="absolute left-0 top-full z-50 mt-0.5 flex w-60 flex-col rounded-xs border border-outline-variant bg-surface-container-high py-gutter-2xs">
                  {menus.Scene.map((item) => (
                    <React.Fragment key={item.label}>
                      {item.dividerBefore && <div className="my-gutter-2xs border-t border-outline-variant" />}
                      <button
                        type="button"
                        onClick={() => {
                          item.action();
                          setOpenMenu(null);
                        }}
                        className="flex items-center justify-between px-gutter-sm py-gutter-xs text-left font-body text-body-sm text-on-surface hover:bg-secondary-container"
                      >
                        <span>{item.label}</span>
                        {item.shortcut && (
                          <span className="font-mono text-mono-sm text-on-surface-variant">
                            {item.shortcut}
                          </span>
                        )}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setActiveWorkspace('settings')}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Project
            </button>
            <button
              type="button"
              onClick={() => setActiveWorkspace('debugger')}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Debug
            </button>
            <button
              type="button"
              onClick={() => setActiveWorkspace('settings')}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Editor
            </button>
            <button
              type="button"
              onClick={() => setShowLayoutEditor(true)}
              title="Layout Editor — panel sizes, visibility and presets (saved automatically)"
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Layout
            </button>

            {/* NIU Dropdown (Hosts Sub-Workbenches & Runtime Tools) */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'NIU' ? null : 'NIU'))}
                className={`rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm hover:border-primary ${
                  isExtraLab ? 'border-primary/60 bg-secondary-container text-primary' : 'text-primary'
                }`}
              >
                NIU
              </button>
              {openMenu === 'NIU' && (
                <div className="absolute left-0 top-full z-50 mt-0.5 flex w-60 flex-col rounded-xs border border-outline-variant bg-surface-container-high py-gutter-2xs">
                  {menus.NIU.map((item) => (
                    <React.Fragment key={item.label}>
                      {item.dividerBefore && <div className="my-gutter-2xs border-t border-outline-variant" />}
                      <button
                        type="button"
                        onClick={() => {
                          item.action();
                          setOpenMenu(null);
                        }}
                        className="px-gutter-sm py-gutter-xs text-left font-body text-body-sm text-on-surface hover:bg-secondary-container"
                      >
                        {item.label}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowRoadmapModal(true);
                appendLog('NIU', 'Opened PLAN.md status & architecture notes', 'info');
              }}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Help
            </button>
          </nav>
        </div>

        {/* Center: Flat Godot-Style Mode Tabs (Single-Window Switcher) */}
        <div className="toolbar-scroll flex h-full min-w-0 shrink items-center">
          {MODE_TABS.map(renderModeTab)}
        </div>

        {/* Right: Undo/Redo + Play Transport + Save + Window Controls */}
        <div className="flex shrink-0 items-center gap-gutter-xs">
          {(netInfo?.host || netInfo?.client) && (
            <span
              className="hidden max-w-[220px] truncate rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-primary md:inline"
              title={netInfo?.host ? `Multiplayer host: other NIU instances can connect to this core on ${netInfo.host}` : `Multiplayer client: this instance shares the host world at ${netInfo?.client}`}
            >
              {netInfo?.host ? `Multiplayer host ${netInfo.host}` : `Multiplayer → ${netInfo?.client}`}
            </span>
          )}
          <div className="flex items-center rounded-xs border border-outline-variant bg-surface-container-lowest">
            <button
              type="button"
              disabled={!canUndo}
              onClick={undo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="flex h-6 w-6 items-center justify-center border-r border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface disabled:opacity-35"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                undo
              </span>
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={redo}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
              className="flex h-6 w-6 items-center justify-center text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface disabled:opacity-35"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                redo
              </span>
            </button>
          </div>
          <div className="flex items-center rounded-xs border border-outline-variant bg-surface-container-lowest">
            <button
              type="button"
              onClick={startSim}
              title="Play Simulation (F5)"
              aria-label="Play simulation"
              className={`flex h-6 w-6 items-center justify-center border-r border-outline-variant hover:bg-surface-container-high ${
                simState === 'running' ? 'bg-success-container text-on-success-container' : 'text-success'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                play_arrow
              </span>
            </button>
            <button
              type="button"
              onClick={pauseSim}
              title="Pause Simulation (F7)"
              aria-label="Pause simulation"
              className={`flex h-6 w-6 items-center justify-center border-r border-outline-variant hover:bg-surface-container-high ${
                simState === 'paused' ? 'text-primary' : 'text-on-surface-variant hover:text-primary'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                pause
              </span>
            </button>
            <button
              type="button"
              onClick={() => stepSimTicks(1)}
              title="Step Tick (F10)"
              aria-label="Step tick"
              className="flex h-6 w-6 items-center justify-center border-r border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                skip_next
              </span>
            </button>
            <button
              type="button"
              onClick={stopSim}
              title="Stop (F8) — exits play mode, restores the pre-play scene"
              aria-label="Stop simulation"
              className="flex h-6 w-6 items-center justify-center text-on-surface-variant hover:bg-surface-container-high hover:text-error"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                stop
              </span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => void saveSceneViaBridge()}
            title="Save Scene (Ctrl+S) — Rust core native dialog"
            className="inline-flex items-center gap-gutter-xs rounded-xs border border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-2xs text-on-surface hover:border-primary"
          >
            <span className="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">
              save
            </span>
            <span className="font-label text-label-sm">Save</span>
          </button>
          <WindowControls />
        </div>
      </header>

      {/* MAIN WORKBENCH BODY */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeWorkspace === '3d' ? (
          <div
            className="grid min-h-0 min-w-0 w-full flex-1 overflow-hidden"
            style={{
              gridTemplateColumns: `${leftCollapsed ? '16px' : `${leftWidth}px`} 16px minmax(0, 1fr) 16px ${
                rightCollapsed ? '16px' : `${rightWidth}px`
              }`,
            }}
          >
            <div className="min-h-0 min-w-0 overflow-hidden">
              {!leftCollapsed && <LeftDock />}
            </div>

            <div
              onPointerDown={startDragLeft}
              title="Drag to resize Left Dock"
              className="relative flex cursor-col-resize justify-center bg-surface-container-lowest transition-colors hover:bg-primary/30"
            >
              <button
                type="button"
                aria-label={leftCollapsed ? 'Expand left panel' : 'Collapse left panel'}
                title={leftCollapsed ? 'Expand left panel' : 'Collapse left panel'}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setLeftCollapsed((v) => !v)}
                className="absolute top-1/2 flex h-8 w-4 -translate-y-1/2 items-center justify-center rounded-xs border border-outline-variant bg-surface-container-high text-on-surface-variant hover:border-primary hover:text-on-surface"
              >
                <span className="material-symbols-outlined text-[13px]" aria-hidden="true">{leftCollapsed ? 'chevron_right' : 'chevron_left'}</span>
              </button>
            </div>

            <div className="flex min-h-0 min-w-0 overflow-hidden">
              <div className="min-w-0 flex-1">
                <ErrorBoundary>
                  <SceneViewport3D
                    onToggleLeftDock={() => setLeftCollapsed((v) => !v)}
                    onToggleRightDock={() => setRightCollapsed((v) => !v)}
                  />
                </ErrorBoundary>
              </div>
              {displayFlags.splitView && (
                <div className="min-w-0 flex-1 border-l border-outline-variant">
                <ErrorBoundary>
                  <SceneViewport3D
                    key={`pane2-${displayFlags.secondView ?? '2dTop'}`}
                    panePreset={
                      displayFlags.secondView === 'front'
                        ? 'Front'
                        : displayFlags.secondView === 'side'
                          ? 'Side'
                          : 'Top'
                    }
                    paneLabel={
                      displayFlags.secondView === '2dTop'
                        ? '2D TOP · orthographic'
                        : displayFlags.secondView === 'front'
                          ? 'FRONT'
                          : displayFlags.secondView === 'side'
                            ? 'SIDE'
                            : 'TOP'
                    }
                    lockRotate={displayFlags.secondView === '2dTop'}
                  />
                </ErrorBoundary>
                </div>
              )}
            </div>

            <div
              onPointerDown={startDragRight}
              title="Drag to resize Right Dock"
              className="relative flex cursor-col-resize justify-center bg-surface-container-lowest transition-colors hover:bg-primary/30"
            >
              <button
                type="button"
                aria-label={rightCollapsed ? 'Expand right panel' : 'Collapse right panel'}
                title={rightCollapsed ? 'Expand right panel' : 'Collapse right panel'}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setRightCollapsed((v) => !v)}
                className="absolute top-1/2 flex h-8 w-4 -translate-y-1/2 items-center justify-center rounded-xs border border-outline-variant bg-surface-container-high text-on-surface-variant hover:border-primary hover:text-on-surface"
              >
                <span className="material-symbols-outlined text-[13px]" aria-hidden="true">{rightCollapsed ? 'chevron_left' : 'chevron_right'}</span>
              </button>
            </div>

            <div className="min-h-0 min-w-0 overflow-hidden">
              {!rightCollapsed && <RightDock />}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {activeWorkspace === 'shaders' ? (
              <ShadersWorkspace />
            ) : activeWorkspace === 'animate' ? (
              <AnimateWorkspace />
            ) : activeWorkspace === 'softtissue' ? (
              <SoftTissueWorkspace />
            ) : activeWorkspace === 'visualscripting' ? (
              <VisualScriptingWorkspace />
            ) : activeWorkspace === 'particles' ? (
              <ParticlesWorkspace />
            ) : activeWorkspace === 'physics' ? (
              <PhysicsWorkspace />
            ) : activeWorkspace === 'voxel' ? (
              <VoxelWorkshopWorkspace />
            ) : activeWorkspace === 'items' ? (
              <ItemDetailWorkspace />
            ) : activeWorkspace === 'script' ? (
              <ScriptWorkspace />
            ) : activeWorkspace === 'assets' ? (
              <AssetLibWorkspace />
            ) : activeWorkspace === 'debugger' ? (
              <DebuggerWorkspace />
            ) : activeWorkspace === 'agent' ? (
              <AgentBridgeWorkspace />
            ) : activeWorkspace === 'plugins' ? (
              <PluginManagerWorkspace />
            ) : activeWorkspace === 'audio' ? (
              <AudioWorkspace />
            ) : activeWorkspace === 'medical' ? (
              <MedicalWorkspace />
            ) : activeWorkspace === 'emotion' ? (
              <EmotionWorkspace />
            ) : activeWorkspace === 'bodily' ? (
              <BodilyWorkspace />
            ) : (
              <SettingsWorkspace />
            )}
          </div>
        )}

        {/* Resizable Bottom Dock spanning full width */}
        {!bottomCollapsed && (
          <div
            onPointerDown={startDragBottom}
            title="Resize Bottom Panel"
            className="h-1 shrink-0 cursor-row-resize bg-surface-container-lowest hover:bg-primary/50"
          />
        )}
        <div
          style={{ height: bottomCollapsed ? 28 : bottomHeight }}
          className="shrink-0 overflow-hidden"
        >
          <BottomDock
            collapsed={bottomCollapsed}
            onToggleCollapse={() => setBottomCollapsed((c) => !c)}
          />
        </div>
      </div>

      {showLayoutEditor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-surface-dim/80"
          onClick={() => setShowLayoutEditor(false)}
          role="dialog"
          aria-label="Layout Editor"
        >
          <div
            className="w-[460px] max-w-[94vw] rounded-xs border border-outline-variant bg-surface-container p-gutter-md shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-headline text-headline-sm text-on-surface">Layout Editor</span>
              <button
                type="button"
                aria-label="Close layout editor"
                onClick={() => setShowLayoutEditor(false)}
                className="flex h-7 w-7 items-center justify-center rounded-xs border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:border-primary hover:text-on-surface"
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
              </button>
            </div>
            <p className="pt-gutter-2xs font-body text-body-sm text-on-surface-variant">
              Drag the sliders or toggle panels — changes apply immediately and are saved for next launch. You can also drag panel edges and use the ‹ › tabs in the editor.
            </p>
            <div className="flex flex-col gap-gutter-sm pt-gutter-sm font-mono text-mono-sm">
              <label className="flex items-center gap-gutter-sm">
                <span className="w-36 shrink-0 text-on-surface-variant">Left panel width</span>
                <input
                  aria-label="Layout left width"
                  type="range" min={190} max={420} step={10} value={leftWidth}
                  onChange={(e) => setLeftWidth(Number(e.target.value))}
                  className="min-w-0 flex-1 accent-[#9ECAFF]"
                />
                <span className="w-14 shrink-0 text-right tabular-nums text-on-surface">{leftWidth}px</span>
              </label>
              <label className="flex items-center gap-gutter-sm">
                <span className="w-36 shrink-0 text-on-surface-variant">Right panel width</span>
                <input
                  aria-label="Layout right width"
                  type="range" min={240} max={460} step={10} value={rightWidth}
                  onChange={(e) => setRightWidth(Number(e.target.value))}
                  className="min-w-0 flex-1 accent-[#9ECAFF]"
                />
                <span className="w-14 shrink-0 text-right tabular-nums text-on-surface">{rightWidth}px</span>
              </label>
              <label className="flex items-center gap-gutter-sm">
                <span className="w-36 shrink-0 text-on-surface-variant">Bottom panel height</span>
                <input
                  aria-label="Layout bottom height"
                  type="range" min={76} max={320} step={8} value={bottomHeight}
                  onChange={(e) => setBottomHeight(Number(e.target.value))}
                  className="min-w-0 flex-1 accent-[#9ECAFF]"
                />
                <span className="w-14 shrink-0 text-right tabular-nums text-on-surface">{bottomHeight}px</span>
              </label>
              <div className="flex flex-wrap items-center gap-gutter-md pt-gutter-2xs">
                <label className="flex items-center gap-gutter-xs text-on-surface">
                  <input
                    aria-label="Layout show left panel"
                    type="checkbox" checked={!leftCollapsed}
                    onChange={(e) => setLeftCollapsed(!e.target.checked)}
                    className="accent-[#9ECAFF]"
                  />
                  Left panel
                </label>
                <label className="flex items-center gap-gutter-xs text-on-surface">
                  <input
                    aria-label="Layout show right panel"
                    type="checkbox" checked={!rightCollapsed}
                    onChange={(e) => setRightCollapsed(!e.target.checked)}
                    className="accent-[#9ECAFF]"
                  />
                  Right panel
                </label>
                <label className="flex items-center gap-gutter-xs text-on-surface">
                  <input
                    aria-label="Layout show bottom panel"
                    type="checkbox" checked={!bottomCollapsed}
                    onChange={(e) => setBottomCollapsed(!e.target.checked)}
                    className="accent-[#9ECAFF]"
                  />
                  Bottom panel
                </label>
                <label className="flex items-center gap-gutter-xs text-on-surface">
                  <input
                    aria-label="Layout split view"
                    type="checkbox" checked={!!displayFlags.splitView}
                    onChange={(e) => setDisplayFlags((f: any) => ({ ...f, splitView: e.target.checked }))}
                    className="accent-[#9ECAFF]"
                  />
                  Split 3D view
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-gutter-xs border-t border-outline-variant pt-gutter-sm">
                <span className="text-on-surface-variant">Presets:</span>
                {(['default', 'focus', 'wide', 'compact'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyLayoutPreset(preset)}
                    className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-primary"
                  >
                    {preset === 'default' ? 'Default' : preset === 'focus' ? 'Focus viewport' : preset === 'wide' ? 'Wide inspectors' : 'Compact'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    applyLayoutPreset('default');
                    setDisplayFlags((f: any) => ({ ...f, splitView: false }));
                    notify('Layout reset to defaults', 'success');
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-surface hover:border-error"
                >
                  Reset layout
                </button>
              </div>
              <span className="text-on-surface-variant">
                Multiplayer: {netInfo?.host ? `hosting on ${netInfo.host} — other NIU instances set NIU_NET_CLIENT to this machine` : netInfo?.client ? `connected to host ${netInfo.client} (shared world)` : 'off — set NIU_NET_HOST on the host instance and NIU_NET_CLIENT on others, then relaunch'}
              </span>
            </div>
          </div>
        </div>
      )}

      <ModelWorkshopModal />
      <RoadmapModal />
      <NewProjectModal />

      {/* Bottom Engine Status Strip (keeps top header uncluttered at 1440×900) */}
      <footer className="flex h-6 shrink-0 select-none items-center justify-between border-t border-outline-variant bg-surface-container-lowest px-gutter-sm font-mono text-[11px] text-on-surface-variant">
        <div className="flex items-center gap-gutter-md">
          <span className="inline-flex items-center gap-1.5 text-on-surface">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                bridgeStatus.mode === 'Embedded Core' ? 'bg-success' : 'bg-warning'
              }`}
              aria-hidden="true"
            />
            {bridgeStatus.mode}
          </span>
          <span className="tabular-nums">Tier: {settings.deviceTier === 'standard' ? 'Standard' : settings.deviceTier}</span>
          <span className="tabular-nums">Tick: {simTick}</span>
          <span className="tabular-nums">Entities: {world.entities.length}</span>
        </div>
        <div className="flex items-center gap-gutter-md">
          <span className="tabular-nums">State: {simState}</span>
          <span>Protocol v1</span>
          <span className="hidden sm:inline tabular-nums">Hash: {deterministicHash}</span>
        </div>
      </footer>

      {/* Notices are written to the Output log only — nothing is announced over the viewport screen. */}
    </div>
  );
};

export default function App() {
  return (
      <NiuEngineProvider>
        <ErrorBoundary fallback={<div className="flex h-screen w-screen items-center justify-center bg-surface-dim text-on-surface"><div className="max-w-md p-6 text-center"><span className="material-symbols-outlined text-[48px] text-error" aria-hidden="true">error</span><h1 className="font-headline text-headline-md text-on-surface">NIU Engine failed to load</h1><p className="font-body text-body-sm text-on-surface-variant">Check the terminal for error details</p></div></div>}>
          <WorkbenchShell />
        </ErrorBoundary>
      </NiuEngineProvider>
  );
}
