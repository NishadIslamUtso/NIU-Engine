// @ts-nocheck
import React, { useRef, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';
import { InfoTip } from '../ui/InfoTip';

type SettingsCat = 'controls' | 'graphics' | 'world' | 'sim' | 'plugins' | 'export';

const SettingRow: React.FC<{
  label: string;
  description?: string;
  tip?: string;
  unit?: string;
  children: React.ReactNode;
}> = ({ label, description, tip, unit, children }) => (
  <div className="grid grid-cols-[minmax(180px,240px)_1fr_auto] items-center gap-gutter-md p-gutter-sm">
    <div className="flex flex-col gap-0.5 min-w-0">
      <div className="flex items-center gap-1.5">
        <span className="font-body text-body-sm font-medium text-on-surface">{label}</span>
        {tip && <InfoTip text={tip} />}
      </div>
      {description && (
        <span className="font-body text-body-xs text-on-surface-variant leading-tight">{description}</span>
      )}
    </div>
    <div className="min-w-0">{children}</div>
    <span className="w-16 text-right font-mono text-mono-xs text-on-surface-variant shrink-0">{unit ?? ''}</span>
  </div>
);

export const SettingsWorkspace: React.FC = () => {
  const {
    settings,
    updateSettings,
    exportRustSceneSnapshot,
    exportGameViaBridge,
    importRustSceneSnapshot,
    plugins,
    togglePlugin,
    notify,
    setDisplayFlags,
    loadScenarioViaBridge,
    runBridgeCommands,
    resetCoreViaBridge,
    worldTime,
  } = useNiuEngine();

  const [cat, setCat] = useState<SettingsCat>('controls');
  const [importError, setImportError] = useState<string | null>(null);
  const [exportTarget, setExportTarget] = useState('Windows x64 (.exe)');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(236);

  const downloadSave = () => {
    const json = exportRustSceneSnapshot();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'niu_scene_snapshot.json';
    a.click();
    URL.revokeObjectURL(url);
    notify('Downloaded scene snapshot', 'success');
  };

  const applyToCore = () => {
    void runBridgeCommands([
      `apply_editor_command settings device_tier=${settings.deviceTier} shadow_map_size=${settings.shadowMapSize} max_texture_size=${settings.maxTextureSize} max_grains=${settings.maxGrains} max_particles=${settings.maxParticles} bloom_enabled=${settings.bloomEnabled} render_lod_bias=${settings.renderLodBias} sim_cadence_ms=${settings.simCadenceMs} headless_sim=${settings.headlessSim} dem_step_size=${settings.demStepSize} autosave_sec=${settings.autosaveSec}`,
    ]).then((res) => {
      if (res[0]?.ok === false) notify(`Settings rejected: ${res[0].output}`, 'warn');
      else notify('Settings saved and applied', 'success');
    });
  };

  const categories: Array<[SettingsCat, string]> = [
    ['controls', 'Controls & Camera'],
    ['graphics', 'Graphics & Performance'],
    ['world', 'World & Environment'],
    ['sim', 'Simulation'],
    ['plugins', 'Plugins'],
    ['export', 'Save & Export'],
  ];

  return (
    <div
      className="h-full w-full min-h-0 bg-surface-dim select-none"
      style={{ display: 'grid', gridTemplateColumns: `${sidebarWidth}px 8px 1fr` }}
    >
      {/* Left Category Sidebar */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 p-gutter-sm gap-1">
        <span className="font-title text-title-sm text-on-surface px-gutter-xs pb-gutter-xs border-b border-outline-variant mb-1">
          Settings
        </span>
        {categories.map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            onClick={() => setCat(id)}
            className={`text-left px-gutter-sm py-1.5 rounded-xs font-label text-label-sm ${
              cat === id
                ? 'bg-secondary-container text-on-secondary-container'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            {lbl}
          </button>
        ))}

        <div className="mt-auto pt-gutter-sm border-t border-outline-variant">
          <button
            type="button"
            onClick={applyToCore}
            className="w-full py-1.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
          >
            Save &amp; Apply
          </button>
        </div>
      </aside>

      <PanelResizeRail
        width={sidebarWidth}
        onWidthChange={setSidebarWidth}
        minWidth={170}
        maxWidth={340}
        variant="chevron"
      />

      {/* Main Content Area */}
      <main className="bg-surface-container-lowest p-gutter-lg overflow-y-auto flex flex-col gap-gutter-md">
        {cat === 'controls' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="flex items-end justify-between border-b border-outline-variant pb-gutter-xs">
              <div>
                <h1 className="font-headline text-headline-md text-on-surface">Controls &amp; Camera</h1>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Tune mouse speed, keyboard movement, and snapping for the 3D viewport. Changes apply immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  updateSettings({
                    mouseSensitivity: 0.45,
                    zoomSensitivity: 0.65,
                    panSensitivity: 0.65,
                    flySpeed: 0.8,
                    snapEnabled: false,
                    snapStepM: 0.5,
                    angleSnapDeg: 15,
                  });
                  notify('Controls reset to defaults', 'info');
                }}
                className="shrink-0 rounded-xs border border-outline-variant bg-surface-container px-gutter-sm py-1 font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
              >
                Reset Defaults
              </button>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              <SettingRow
                label="Mouse Orbit Sensitivity"
                description="How fast the camera rotates when dragging in 3D or on the compass."
                unit={`${(settings.mouseSensitivity ?? 0.45).toFixed(2)}×`}
              >
                <input
                  type="range"
                  aria-label="Mouse Orbit Sensitivity"
                  min={0.1}
                  max={2.0}
                  step={0.05}
                  value={settings.mouseSensitivity ?? 0.45}
                  onChange={(e) => updateSettings({ mouseSensitivity: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </SettingRow>

              <SettingRow
                label="Zoom Speed"
                description="Scroll-wheel zoom responsiveness."
                unit={`${(settings.zoomSensitivity ?? 0.65).toFixed(2)}×`}
              >
                <input
                  type="range"
                  aria-label="Zoom Speed"
                  min={0.1}
                  max={2.0}
                  step={0.05}
                  value={settings.zoomSensitivity ?? 0.65}
                  onChange={(e) => updateSettings({ zoomSensitivity: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </SettingRow>

              <SettingRow
                label="Pan Speed"
                description="Speed when panning across the scene with right-drag or middle-drag."
                unit={`${(settings.panSensitivity ?? 0.65).toFixed(2)}×`}
              >
                <input
                  type="range"
                  aria-label="Pan Speed"
                  min={0.1}
                  max={2.0}
                  step={0.05}
                  value={settings.panSensitivity ?? 0.65}
                  onChange={(e) => updateSettings({ panSensitivity: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </SettingRow>

              <SettingRow
                label="Keyboard Fly Speed"
                description="Movement speed for W/A/S/D and Q/E (hold Shift to move faster)."
                unit={`${(settings.flySpeed ?? 0.8).toFixed(2)}×`}
              >
                <input
                  type="range"
                  aria-label="Keyboard Fly Speed"
                  min={0.2}
                  max={3.0}
                  step={0.1}
                  value={settings.flySpeed ?? 0.8}
                  onChange={(e) => updateSettings({ flySpeed: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </SettingRow>

              <SettingRow
                label="Snap to Grid"
                description="Lock moving, rotating, and scaling gizmos to fixed steps."
              >
                <label className="inline-flex items-center gap-2 font-body text-body-sm text-on-surface cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.snapEnabled)}
                    onChange={(e) => updateSettings({ snapEnabled: e.target.checked })}
                    className="accent-primary"
                  />
                  <span>{settings.snapEnabled ? 'Enabled' : 'Disabled'}</span>
                </label>
              </SettingRow>

              <SettingRow label="Position Snap Step" description="Grid increment when moving objects." unit="m">
                <input
                  type="number"
                  min={0.1}
                  max={10}
                  step={0.1}
                  value={settings.snapStepM ?? 0.5}
                  onChange={(e) => updateSettings({ snapStepM: Math.max(0.05, Number(e.target.value) || 0.5) })}
                  className="w-28 rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                />
              </SettingRow>

              <SettingRow label="Angle Snap Step" description="Rotation increment when rotating objects." unit="deg">
                <input
                  type="number"
                  min={1}
                  max={90}
                  step={1}
                  value={settings.angleSnapDeg ?? 15}
                  onChange={(e) => updateSettings({ angleSnapDeg: Math.max(1, Number(e.target.value) || 15) })}
                  className="w-28 rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                />
              </SettingRow>
            </div>
          </section>
        )}

        {cat === 'graphics' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">Graphics &amp; Performance</h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Adjust visual quality and memory caps to keep framerate smooth on your machine.
              </p>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              <SettingRow
                label="Performance Preset"
                tip="Standard allows full lighting and GPU physics. Low and Ultra Low enforce smaller caps for laptops and older GPUs."
              >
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
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-body text-body-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="standard">Standard (Recommended)</option>
                  <option value="low">Low (Balanced for laptops)</option>
                  <option value="ultra_low">Ultra Low (Minimal memory)</option>
                </select>
              </SettingRow>

              <SettingRow
                label="Shadow Quality"
                description="Lower resolutions render significantly faster."
                unit="px"
              >
                <select
                  value={String(settings.shadowMapSize)}
                  onChange={(e) => updateSettings({ shadowMapSize: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="512">512 (Fastest)</option>
                  <option value="1024">1024 (Balanced · Default)</option>
                  <option value="2048">2048 (Sharp)</option>
                  <option value="4096">4096 (Ultra)</option>
                </select>
              </SettingRow>

              <SettingRow
                label="Detail Distance Bias"
                description="Controls mesh detail level without affecting simulation."
              >
                <select
                  value={String(settings.renderLodBias)}
                  onChange={(e) => updateSettings({ renderLodBias: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-body text-body-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="1">Full Detail (1.00)</option>
                  <option value="0.75">Medium (0.75)</option>
                  <option value="0.5">Performance (0.50)</option>
                </select>
              </SettingRow>

              <SettingRow
                label="Bloom Glow"
                description="Soft highlight glow in the 3D perspective camera."
              >
                <label className="inline-flex items-center gap-2 font-body text-body-sm text-on-surface cursor-pointer">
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
                  <span>{settings.bloomEnabled ? 'On' : 'Off'}</span>
                </label>
              </SettingRow>

              <SettingRow
                label="Granular Physics Backend"
                tip="CPU rigid bodies work everywhere. GPU DEM requires the Standard preset."
              >
                <select
                  value={settings.granularBackend}
                  onChange={(e) =>
                    updateSettings({ granularBackend: e.target.value as 'rigid_only' | 'dem_gpu' })
                  }
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-body text-body-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="rigid_only">CPU Rigid Only (Safe Default)</option>
                  <option value="dem_gpu" disabled={settings.deviceTier !== 'standard'}>
                    GPU DEM (Standard Preset Only)
                  </option>
                </select>
              </SettingRow>

              <SettingRow label="Max Texture Size" unit="px">
                <select
                  value={String(settings.maxTextureSize)}
                  onChange={(e) => updateSettings({ maxTextureSize: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="512">512</option>
                  <option value="1024">1024</option>
                  <option value="2048">2048</option>
                  <option value="4096">4096</option>
                </select>
              </SettingRow>

              <SettingRow label="Max Granular Grains" unit="count">
                <select
                  value={String(settings.maxGrains)}
                  onChange={(e) => updateSettings({ maxGrains: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="256">256</option>
                  <option value="1024">1024</option>
                  <option value="4096">4096</option>
                  <option value="8192">8192</option>
                </select>
              </SettingRow>

              <SettingRow label="Max Particles" unit="count">
                <select
                  value={String(settings.maxParticles)}
                  onChange={(e) => updateSettings({ maxParticles: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="256">256</option>
                  <option value="512">512</option>
                  <option value="1024">1024</option>
                  <option value="2048">2048</option>
                </select>
              </SettingRow>
            </div>
          </section>
        )}

        {cat === 'world' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">World &amp; Environment</h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Control time scale, manual sun angle, coastal salt exposure, and loaded scenarios.
              </p>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              <SettingRow
                label="Day Length"
                description="Real-world minutes for one full 24-hour day/night cycle."
                unit="min"
              >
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
                      notify(res[0]?.output ?? `Day length set to ${mins} min`, res[0]?.ok ? 'success' : 'warn');
                    }}
                    className="w-24 rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                  />
                  <span className="font-mono text-mono-xs text-on-surface-variant">
                    ({worldTime.ticksPerDay} ticks/day)
                  </span>
                </div>
              </SettingRow>

              <SettingRow label="Sun Direction (Azimuth)" unit={`${settings.sunAzimuthDeg}°`}>
                <input
                  type="range"
                  min={0}
                  max={360}
                  value={settings.sunAzimuthDeg}
                  onChange={(e) => updateSettings({ sunAzimuthDeg: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </SettingRow>

              <SettingRow label="Sun Height (Elevation)" unit={`${settings.sunElevationDeg}°`}>
                <input
                  type="range"
                  min={10}
                  max={88}
                  value={settings.sunElevationDeg}
                  onChange={(e) => updateSettings({ sunElevationDeg: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </SettingRow>

              <SettingRow
                label="Coastal Salt Exposure"
                description="Affects weathering and corrosion on exposed materials."
                unit={settings.ambientSaltMolKg.toFixed(2)}
              >
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.02}
                  value={settings.ambientSaltMolKg}
                  onChange={(e) => updateSettings({ ambientSaltMolKg: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </SettingRow>

              <SettingRow label="Load Scenario" description="Switch the active world map inside the engine.">
                <div className="flex flex-wrap gap-gutter-xs">
                  {([
                    ['grand_village_150km2', 'Grand Village (1.2×1.2 km)'],
                    ['village', 'Small Village'],
                    ['big_village', 'Big Village'],
                    ['minimal', 'Minimal'],
                    ['empty', 'Empty 20×20'],
                  ] as const).map(([sc, label]) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => void loadScenarioViaBridge(sc)}
                      className={`rounded-xs border px-2 py-1 font-label text-label-sm hover:border-primary hover:text-primary ${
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
                    className="rounded-xs border border-error/50 bg-surface-container-lowest px-2 py-1 font-label text-label-sm text-error hover:border-error"
                  >
                    Reset World
                  </button>
                </div>
              </SettingRow>
            </div>
          </section>
        )}

        {cat === 'sim' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">Simulation</h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Timing, random seed, physics precision, and undo history settings.
              </p>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              <SettingRow label="Random Seed" description="Use the same number to reproduce identical runs.">
                <input
                  type="number"
                  value={settings.splitMixSeed}
                  onChange={(e) => updateSettings({ splitMixSeed: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                />
              </SettingRow>

              <SettingRow label="Tick Rate" description="How often the simulation advances.">
                <select
                  value={String(settings.simCadenceMs)}
                  onChange={(e) => updateSettings({ simCadenceMs: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-body text-body-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="16">60 Hz (16.0 ms per tick)</option>
                  <option value="33.3">30 Hz (33.3 ms per tick)</option>
                </select>
              </SettingRow>

              <SettingRow label="Physics Step Precision">
                <select
                  value={String(settings.demStepSize)}
                  onChange={(e) => updateSettings({ demStepSize: Number(e.target.value) })}
                  className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="0.0005">0.0005 s (Standard)</option>
                  <option value="0.0001">0.0001 s (High Precision)</option>
                </select>
              </SettingRow>

              <SettingRow label="Undo History Limit" unit="steps">
                <input
                  type="number"
                  min={10}
                  max={200}
                  value={settings.undoCap}
                  onChange={(e) => updateSettings({ undoCap: Number(e.target.value) })}
                  className="w-28 rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                />
              </SettingRow>

              <SettingRow
                label="Headless Simulation"
                description="Run simulation ticks independently of rendering."
              >
                <label className="inline-flex items-center gap-2 font-body text-body-sm text-on-surface cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.headlessSim}
                    onChange={(e) => updateSettings({ headlessSim: e.target.checked })}
                    className="accent-primary"
                  />
                  <span>{settings.headlessSim ? 'Enabled' : 'Disabled'}</span>
                </label>
              </SettingRow>
            </div>
          </section>
        )}

        {cat === 'plugins' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">Plugins</h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Enable or disable extensions without removing project data.
              </p>
            </div>
            <div className="bg-surface-container border border-outline-variant rounded-xs divide-y divide-outline-variant">
              {plugins.length === 0 ? (
                <div className="p-gutter-md font-body text-body-sm text-on-surface-variant">
                  No plugins loaded yet.
                </div>
              ) : (
                plugins.map((p) => (
                  <div key={p.id} className="flex items-center justify-between p-gutter-sm gap-gutter-md">
                    <div>
                      <div className="font-body text-body-sm font-medium text-on-surface">{p.id}</div>
                      <div className="font-body text-body-xs text-on-surface-variant">{p.description}</div>
                    </div>
                    <label className="inline-flex items-center gap-2 font-body text-body-sm text-on-surface cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={p.enabled}
                        onChange={() => togglePlugin(p.id)}
                        className="accent-primary"
                      />
                      <span>{p.enabled ? 'On' : 'Off'}</span>
                    </label>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {cat === 'export' && (
          <section className="flex flex-col gap-gutter-md max-w-3xl">
            <div className="border-b border-outline-variant pb-gutter-xs">
              <h1 className="font-headline text-headline-md text-on-surface">Save &amp; Export</h1>
              <p className="font-body text-body-sm text-on-surface-variant">
                Export or load a JSON scene snapshot for backup or sharing.
              </p>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
              <select
                value={exportTarget}
                onChange={(e) => setExportTarget(e.target.value)}
                className="bg-surface-container-lowest border border-outline-variant rounded-xs px-2 py-1 font-body text-body-sm text-on-surface"
              >
                <option>Windows x64 (.exe)</option>
                <option>Linux x64 (AppImage)</option>
                <option>macOS arm64 (.app)</option>
              </select>
              <div className="flex flex-wrap items-center gap-gutter-xs">
                <button
                  type="button"
                  onClick={downloadSave}
                  className="px-gutter-sm py-1.5 rounded-xs bg-surface-container-high border border-outline-variant text-on-surface font-label text-label-sm hover:border-primary"
                >
                  Export Snapshot (JSON)
                </button>
                <button
                  type="button"
                  onClick={() => void exportGameViaBridge()}
                  className="px-gutter-sm py-1.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
                >
                  Build Playable ({exportTarget.split(' ')[0]})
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
                  className="px-gutter-sm py-1.5 rounded-xs bg-surface-container-high border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
                >
                  Load Snapshot…
                </button>
              </div>
            </div>

            {importError && (
              <div className="bg-error-container border border-error rounded-xs px-gutter-sm py-gutter-xs font-body text-body-sm text-on-error-container">
                Scene Import Error: {importError}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
