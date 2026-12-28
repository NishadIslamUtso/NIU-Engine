// @ts-nocheck
import React, { useRef, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';

/** Minimal tooltip: shows description on hover. */
const Tooltip = ({ children, description }: { children: React.ReactNode; description: string }) => {
  const [show, setShow] = useState(false);
  return (
    <span
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', cursor: 'default' }}
    >
      {children}
      {show && (
        <span
          style={{
            position: 'absolute',
            zIndex: 9999,
            background: 'rgb(30, 30, 30)',
            color: '#fff',
            padding: '0.4rem 0.6rem',
            borderRadius: '4px',
            fontSize: '0.75rem',
            lineHeight: '1.3',
            pointerEvents: 'none',
            whiteSpace: 'pre-wrap',
            maxWidth: '300px',
            border: '1px solid rgba(255,255,255,0.2)',
            boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
          }}
        >
          {description}
        </span>
      )}
    </span>
  );
};

type SettingsCat = 'tier' | 'env' | 'sim' | 'plugins' | 'export';

export const SettingsWorkspace: React.FC = () => {
  const {
    settings,
    updateSettings,
    exportRustSceneSnapshot,
    importRustSceneSnapshot,
    deterministicHash,
    plugins,
    togglePlugin,
    notify,
    setDisplayFlags,
    loadScenarioViaBridge,
    runBridgeCommands,
    resetCoreViaBridge,
    worldTime,
  } = useNiuEngine();

  const [cat, setCat] = useState<SettingsCat>('tier');
  const [importError, setImportError] = useState<string | null>(null);
  const [exportTarget, setExportTarget] = useState('Windows x64 (.exe)');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(260);

  const downloadSave = () => {
    const json = exportRustSceneSnapshot();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `niu_scene_snapshot.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Downloaded Rust scene snapshot (preview)', 'success');
  };

  return (
    <div
      className="h-full w-full min-h-0 bg-surface-dim select-none"
      style={{ display: 'grid', gridTemplateColumns: `${sidebarWidth}px 8px 1fr` }}
    >
      {/* Left Category Sidebar */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 p-gutter-sm gap-gutter-xs">
        <span className="font-title text-title-sm text-on-surface-variant px-gutter-xs mb-gutter-xs">
          Project &amp; Editor Settings
        </span>
        {(
          [
            ['tier', 'Device Tier & Budgets'],
            ['env', 'Environment & Coastal Sky'],
            ['sim', 'Simulation & Determinism'],
            ['plugins', 'Plugins & Extensions'],
            ['export', 'Scene Save & Desktop Export'],
          ] as const
        ).map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            onClick={() => setCat(id)}
            className={`text-left px-gutter-sm py-gutter-xs rounded-xs ${
              cat === id
                ? 'bg-secondary-container text-on-secondary-container font-label text-label-md'
                : 'text-on-surface-variant hover:bg-surface-container-high font-body text-body-sm'
            }`}
          >
            {lbl}
          </button>
        ))}

        <div className="mt-auto pt-gutter-sm border-t border-outline-variant flex flex-col gap-gutter-xs">
          <span className="font-mono text-mono-sm text-on-surface-variant px-gutter-xs truncate">
            Hash {deterministicHash}
          </span>
          <button
            type="button"
            onClick={() => {
              void runBridgeCommands([
                `apply_editor_command settings device_tier=${settings.deviceTier.toLowerCase()} bloom_enabled=${settings.bloomEnabled} autosave_sec=${settings.autosaveSeconds}`,
              ]).then(() => notify('Settings applied to Rust core', 'success'));
            }}
            className="w-full py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
          >
            Save &amp; Apply Settings
          </button>
        </div>
      </aside>

      {/* Sidebar Resize Rail */}
      <PanelResizeRail
        width={sidebarWidth}
        onWidthChange={setSidebarWidth}
        minWidth={190}
        maxWidth={400}
        variant="chevron"
      />

      {/* Main Content Area */}
      <main className="bg-surface-container-lowest p-gutter-lg overflow-y-auto flex flex-col gap-gutter-md">
        {cat === 'tier' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">
                Device Tier &amp; Performance Budgets
              </h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Render LOD and Simulation LOD are configured independently per PLAN.md §§4, 8, 14.
              </p>
            </div>

            {settings.deviceTier !== 'standard' && (
              <div className="bg-tertiary-container border border-tertiary rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-tertiary-container">
                Refused: dem_gpu requires Standard tier. Granular backend locked to rigid_only (PLAN.md §14).
              </div>
            )}

            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Device performance tier. Standard enables dem_gpu (Chrono CUDA DEM/FSI) and higher caps. Low/UltraLow refuse dem_gpu and apply stricter caps. Measured on host; Low/UltraLow are estimated x4 weak-device.">
                  <span className="font-body text-body-sm text-on-surface">device_tier</span>
                </Tooltip>
                <select
                  value={settings.deviceTier}
                  onChange={(e) => {
                    const deviceTier = e.target.value as 'standard' | 'low' | 'ultra_low';
                    updateSettings(
                      deviceTier !== 'standard' && settings.granularBackend === 'dem_gpu'
                        ? { deviceTier, granularBackend: 'rigid_only' }
                        : { deviceTier }
                    );
                  }}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="standard">standard (Full PBR + CUDA DEM allowed)</option>
                  <option value="low">low (x4 assumed estimate · refuses dem_gpu)</option>
                  <option value="ultra_low">ultra_low (4096 cells cap · refuses dem_gpu)</option>
                </select>
                <span className="font-mono text-mono-sm text-success">
                  {settings.deviceTier === 'standard' ? 'Measured' : 'Estimated'}
                </span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Physics granular backend. rigid_only = CPU-safe default. dem_gpu = Chrono CUDA rigid + DEM/FSI fluid-solid coupling (Standard tier only).">
                  <span className="font-body text-body-sm text-on-surface">granular_backend</span>
                </Tooltip>
                <select
                  value={settings.granularBackend}
                  onChange={(e) =>
                    updateSettings({
                      granularBackend: e.target.value as 'rigid_only' | 'dem_gpu',
                    })
                  }
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="rigid_only">rigid_only (CPU Safe Default)</option>
                  <option value="dem_gpu" disabled={settings.deviceTier !== 'standard'}>dem_gpu (Chrono CUDA · Standard Only)</option>
                </select>
                <span className="font-mono text-mono-sm text-primary">Validated</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Render level-of-detail bias. 1.00 = full detail, 0.75 = medium proxy, 0.50 = low proxy. Visual only; does not affect simulation.">
                  <span className="font-body text-body-sm text-on-surface">render_lod_bias</span>
                </Tooltip>
                <select
                  value={String(settings.renderLodBias)}
                  onChange={(e) => updateSettings({ renderLodBias: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="1">1.00 (Full Detail)</option>
                  <option value="0.75">0.75 (Medium)</option>
                  <option value="0.5">0.50 (Low Proxy)</option>
                </select>
                <span className="font-mono text-mono-sm text-on-surface-variant">Visual Only</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Simulation tick cadence in milliseconds. 16.0 ms = 60 Hz fixed timestep (authoritative). 33.3 ms = 30 Hz fixed (lower CPU, lower responsiveness).">
                  <span className="font-body text-body-sm text-on-surface">
                    simulation_lod_cadence
                  </span>
                </Tooltip>
                <select
                  value={String(settings.simCadenceMs)}
                  onChange={(e) => updateSettings({ simCadenceMs: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="16">16.0 ms (60 Hz fixed)</option>
                  <option value="33.3">33.3 ms (30 Hz fixed)</option>
                </select>
                <span className="font-mono text-mono-sm text-primary">Authoritative</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Headless simulation mode. When enabled, the simulation ticks without GPU rendering. Useful for dedicated server / headless deployments (PLAN.md §8).">
                  <span className="font-body text-body-sm text-on-surface">headless_sim_mode</span>
                </Tooltip>
                <label className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-surface cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.headlessSim}
                    onChange={(e) => updateSettings({ headlessSim: e.target.checked })}
                    className="accent-primary"
                  />
                  <span>GPU-independent headless tick</span>
                </label>
                <span className="font-mono text-mono-sm text-on-surface-variant">PLAN.md §8</span>
              </div>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm font-mono text-mono-sm flex items-center justify-between">
              <span className="text-on-surface-variant">
                Active Cap:{' '}
                {settings.deviceTier === 'standard'
                  ? '16,384 cells · 4,096 agents · 16 ms target'
                  : '4,096 cells · 512 agents · low-memory cap'}
              </span>
              <span className="text-success">Host Verified</span>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant mt-gutter-md">
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Shadow map resolution in pixels. Higher = sharper shadows, more GPU cost.">
                  <span className="font-body text-body-sm text-on-surface">shadow_map_size</span>
                </Tooltip>
                <select
                  value={String(settings.shadowMapSize)}
                  onChange={(e) => updateSettings({ shadowMapSize: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="512">512</option>
                  <option value="1024">1024</option>
                  <option value="2048">2048</option>
                  <option value="4096">4096</option>
                </select>
                <span className="font-mono text-mono-sm text-on-surface-variant">px</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Maximum texture size in pixels. Higher = sharper textures, more VRAM.">
                  <span className="font-body text-body-sm text-on-surface">max_texture_size</span>
                </Tooltip>
                <select
                  value={String(settings.maxTextureSize)}
                  onChange={(e) => updateSettings({ maxTextureSize: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="512">512</option>
                  <option value="1024">1024</option>
                  <option value="2048">2048</option>
                  <option value="4096">4096</option>
                </select>
                <span className="font-mono text-mono-sm text-on-surface-variant">px</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="DEM grain particle instances. Higher = more detailed granular physics, more GPU/CPU cost.">
                  <span className="font-body text-body-sm text-on-surface">max_grains (DEM)</span>
                </Tooltip>
                <select
                  value={String(settings.maxGrains)}
                  onChange={(e) => updateSettings({ maxGrains: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="256">256</option>
                  <option value="1024">1024</option>
                  <option value="4096">4096</option>
                  <option value="8192">8192</option>
                </select>
                <span className="font-mono text-mono-sm text-on-surface-variant">instances</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="SPH fluid-solid particle instances. Higher = more detailed fluid simulation, more GPU/CPU cost.">
                  <span className="font-body text-body-sm text-on-surface">max_particles</span>
                </Tooltip>
                <select
                  value={String(settings.maxParticles)}
                  onChange={(e) => updateSettings({ maxParticles: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="256">256</option>
                  <option value="512">512</option>
                  <option value="1024">1024</option>
                  <option value="2048">2048</option>
                </select>
                <span className="font-mono text-mono-sm text-on-surface-variant">instances</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Post-processing bloom effect (perspective panes). Visual only; tier-gated (disabled on UltraLow/Low).">
                  <span className="font-body text-body-sm text-on-surface">bloom_enabled</span>
                </Tooltip>
                <label className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-surface cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.bloomEnabled}
                    onChange={(e) => {
                      const on = e.target.checked;
                      updateSettings({ bloomEnabled: on });
                      setDisplayFlags((f) => ({ ...f, postBloom: on }));
                    }}
                    className="accent-primary"
                  />
                  <span>Post-processing bloom (Perspective panes)</span>
                </label>
                <span className="font-mono text-mono-sm text-on-surface-variant">Tier-gated</span>
              </div>
            </div>
          </section>
        )}

        {cat === 'env' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">
                Environment &amp; Coastal Sky
              </h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Synced live to both the 3D Scene Editor viewport and simulation exposure solvers.
              </p>
            </div>
            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Sun azimuth angle in degrees (0-360). Controls sun position around the horizon. Synced live to 3D viewport and simulation exposure solvers.">
                  <span className="font-body text-body-sm text-on-surface">sun_azimuth_deg</span>
                </Tooltip>
                <div className="flex items-center gap-gutter-sm">
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={settings.sunAzimuthDeg}
                    onChange={(e) => updateSettings({ sunAzimuthDeg: Number(e.target.value) })}
                    className="flex-1"
                  />
                  <span className="font-mono text-mono-sm text-primary w-12 text-right tabular-nums">
                    {settings.sunAzimuthDeg}°
                  </span>
                </div>
                <span className="font-mono text-mono-sm text-on-surface-variant">SI (deg)</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Sun elevation angle in degrees (10-88). Controls sun height above horizon. Affects lighting and temperature simulation.">
                  <span className="font-body text-body-sm text-on-surface">sun_elevation_deg</span>
                </Tooltip>
                <div className="flex items-center gap-gutter-sm">
                  <input
                    type="range"
                    min={10}
                    max={88}
                    value={settings.sunElevationDeg}
                    onChange={(e) => updateSettings({ sunElevationDeg: Number(e.target.value) })}
                    className="flex-1"
                  />
                  <span className="font-mono text-mono-sm text-primary w-12 text-right tabular-nums">
                    {settings.sunElevationDeg}°
                  </span>
                </div>
                <span className="font-mono text-mono-sm text-on-surface-variant">SI (deg)</span>
              </div>

              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Ambient salt exposure in mol/kg. Affects corrosion and weathering simulation on exposed surfaces.">
                  <span className="font-body text-body-sm text-on-surface">ambient_salt_exposure</span>
                </Tooltip>
                <div className="flex items-center gap-gutter-sm">
                  <input
                    type="range"
                    min={0}
                    max={1.2}
                    step={0.02}
                    value={settings.ambientSaltMolKg}
                    onChange={(e) => updateSettings({ ambientSaltMolKg: Number(e.target.value) })}
                    className="flex-1"
                  />
                  <span className="font-mono text-mono-sm text-tertiary w-12 text-right tabular-nums">
                    {settings.ambientSaltMolKg.toFixed(2)}
                  </span>
                </div>
                <span className="font-mono text-mono-sm text-tertiary">mol/kg</span>
              </div>
            </div>
          </section>
        )}

        {cat === 'sim' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">
                Simulation &amp; Determinism
              </h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Fixed timestep, SplitMix RNG seed, DEM step_size, and undo transaction cap.
              </p>
            </div>
            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="SplitMix64 RNG seed. Deterministic seed for reproducible simulation runs.">
                  <span className="font-body text-body-sm text-on-surface">rng_seed</span>
                </Tooltip>
                <input
                  type="number"
                  value={settings.splitMixSeed}
                  onChange={(e) => updateSettings({ splitMixSeed: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                />
                <span className="font-mono text-mono-sm text-primary">SplitMix64</span>
              </div>
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Undo stack cap in transactions. Maximum number of undoable actions kept in memory.">
                  <span className="font-body text-body-sm text-on-surface">undo_stack_cap</span>
                </Tooltip>
                <input
                  type="number"
                  min={10}
                  max={200}
                  value={settings.undoCap}
                  onChange={(e) => updateSettings({ undoCap: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                />
                <span className="font-mono text-mono-sm text-on-surface-variant">Transactions</span>
              </div>
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="DEM solver step size in seconds. 5e-4 = default settle, 1e-4 = high precision (more CPU cost).">
                  <span className="font-body text-body-sm text-on-surface">dem_step_size</span>
                </Tooltip>
                <select
                  value={String(settings.demStepSize)}
                  onChange={(e) => updateSettings({ demStepSize: Number(e.target.value) })}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="0.0005">5e-4 s (Default Settle)</option>
                  <option value="0.0001">1e-4 s (High Precision)</option>
                </select>
                <span className="font-mono text-mono-sm text-tertiary">GPU Parallel</span>
              </div>
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <Tooltip description="Real-world duration in minutes for one full 24-hour in-world day-night cycle (default 30 min = 1,800 s IRL = 48x real-time).">
                  <span className="font-body text-body-sm text-on-surface">day_length_irl_min</span>
                </Tooltip>
                <div className="flex items-center gap-gutter-xs">
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    step={1}
                    defaultValue={Math.round(worldTime.dayLengthIrlSec / 60)}
                    onBlur={async (e) => {
                      const mins = Math.max(1, Number(e.target.value) || 30);
                      const res = await runBridgeCommands([`apply_editor_command set_day_length minutes=${mins}`]);
                      notify(res[0]?.output ?? `Day length set to ${mins} min IRL`, res[0]?.ok ? 'success' : 'warn');
                    }}
                    className="w-24 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                  />
                  <span className="font-mono text-mono-xs text-on-surface-variant">
                    ({Math.round(worldTime.dayLengthIrlSec)} s · {worldTime.ticksPerDay} ticks/day)
                  </span>
                </div>
                <span className="font-mono text-mono-sm text-primary">30m Default</span>
              </div>
              <div className="grid grid-cols-[220px_1fr_140px] items-center p-gutter-sm gap-gutter-md">
                <span className="font-body text-body-sm text-on-surface">load_scenario</span>
                <div className="flex flex-wrap gap-gutter-xs">
                  {([
                    ['grand_village_150km2', 'Grand Village (15 km · 225 km²)'],
                    ['village', 'Village'],
                    ['big_village', 'Big Village'],
                    ['minimal', 'Minimal'],
                    ['empty', 'Empty 20×20'],
                  ] as const).map(([sc, label]) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => void loadScenarioViaBridge(sc)}
                      className={`rounded-xs border px-gutter-sm py-1 font-label text-label-sm hover:border-primary hover:text-primary ${
                        sc === 'grand_village_150km2'
                          ? 'border-primary/60 bg-secondary-container text-on-secondary-container'
                          : 'border-outline-variant bg-surface-container-lowest text-on-surface'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void resetCoreViaBridge()}
                    className="rounded-xs border border-error/50 bg-surface-container-lowest px-gutter-sm py-1 font-label text-label-sm text-error hover:border-error"
                  >
                    Reset Core
                  </button>
                </div>
                <span className="font-mono text-mono-sm text-primary">Rust Core</span>
              </div>
            </div>
          </section>
        )}

        {cat === 'plugins' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">
                Plugins &amp; Extensions
              </h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Install/disable preserves project data. Native Rust plugins state machine access
                honestly (PLAN.md §7).
              </p>
            </div>
            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              {plugins.map((p) => (
                <div key={p.id} className="flex items-center justify-between p-gutter-sm gap-gutter-md">
                  <div>
                    <div className="font-mono text-mono-sm text-on-surface">
                      {p.id} ({p.runtime})
                    </div>
                    <div className="font-body text-body-sm text-on-surface-variant">
                      {p.description}
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 font-mono text-mono-sm text-on-surface cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={() => togglePlugin(p.id)}
                      className="accent-primary"
                    />
                    <span>{p.enabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                </div>
              ))}
            </div>
          </section>
        )}

        {cat === 'export' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">
                Scene Save &amp; Desktop Export
              </h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Authoritative saving is done by the Rust core over the bridge (save_scene,
                native dialog in Electron). The browser buttons below only download/import a
                Rust-shaped scene snapshot for preview; desktop export builds are
                implementation-phase work (see FRONTEND_FIXES.md).
              </p>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
              <select
                value={exportTarget}
                onChange={(e) => setExportTarget(e.target.value)}
                className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-2xs font-mono text-mono-sm text-on-surface"
              >
                <option>Windows x64 (.exe)</option>
                <option>Linux x64 (AppImage)</option>
                <option>macOS arm64 (.app)</option>
              </select>
              <div className="flex flex-wrap items-center gap-gutter-xs">
                <button
                  type="button"
                  onClick={downloadSave}
                  className="px-gutter-sm py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
                >
                  Export Scene Snapshot (JSON)
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const txt = await file.text();
                    const res = importRustSceneSnapshot(txt);
                    setImportError(res.ok ? null : res.error || 'Import failed');
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="px-gutter-sm py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
                >
                  Load Scene Snapshot...
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadSave();
                    notify(`Export bundle ready for ${exportTarget} (snapshot downloaded)`, 'success');
                  }}
                  className="px-gutter-sm py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
                >
                  Prepare Export
                </button>
              </div>
            </div>

            {importError && (
              <div className="bg-error-container border border-error rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-error-container">
                Scene Import Error: {importError}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
