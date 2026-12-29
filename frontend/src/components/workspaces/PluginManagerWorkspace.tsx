// @ts-nocheck
import React, { useEffect, useMemo, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';

const SAMPLE_MANIFEST = JSON.stringify(
  {
    id: 'plugin_acoustic_surf',
    name: 'Coastal Acoustic Diffraction Solver',
    version: '0.4.0',
    runtime: 'Wasm Sandboxed',
    category: 'Rendering',
    dependencies: ['plugin_openworld_lod'],
    permissions: ['audio.emitter.write', 'terrain.bounds.read'],
    provides: ['AudioEmitter'],
    vramEstimateMb: 14,
    cpuEstimateMs: 0.3,
    description: 'Procedural shoreline surf occlusion and wind resonance across 10m chunks.',
  },
  null,
  2
);

export const PluginManagerWorkspace: React.FC = () => {
  const {
    plugins,
    corePlugins,
    togglePlugin,
    installPluginManifest,
    removePlugin,
    settings,
    runBridgeCommands,
    refreshCorePlugins,
    installPluginViaElectron,
    bridgeStatus,
    notify,
  } = useNiuEngine();
  const isElectron = bridgeStatus.mode === 'Embedded Core';
  const [diskPlugins, setDiskPlugins] = useState<Array<Record<string, any>>>([]);
  useEffect(() => {
    const api = (window as unknown as { niu?: { scanDiskPlugins?: () => Promise<Array<Record<string, any>>> } }).niu;
    if (api?.scanDiskPlugins) {
      api.scanDiskPlugins().then((list) => {
        if (Array.isArray(list)) setDiskPlugins(list);
      }).catch(() => {});
    }
  }, []);
  const allPlugins = useMemo(() => {
    if (plugins.length > 0) return plugins;
    if (corePlugins.length > 0) {
      return corePlugins.map((p: any) => ({
        id: p.name,
        name: p.name,
        version: p.version ?? '1.0.0',
        runtime: 'Core Plugin',
        category: 'Core',
        dependencies: [],
        permissions: [],
        provides: Array.isArray(p.commands) ? p.commands : [],
        vramEstimateMb: 0,
        cpuEstimateMs: 0.1,
        enabled: p.enabled !== false,
        tierRequirement: 'Any',
        description: `Loaded from engine/plugins (${Array.isArray(p.commands) ? p.commands.join(', ') : 'commands'})`,
      }));
    }
    return diskPlugins.map((d: any) => ({
      id: d.folder || d.name || 'plugin',
      name: d.name || d.folder || 'Plugin',
      version: d.version || '0.1.0',
      runtime: d.kind || d.runtime || 'Macro / Native / WASM',
      category: 'Bundled',
      dependencies: Array.isArray(d.dependencies) ? d.dependencies : [],
      permissions: Array.isArray(d.permissions) ? d.permissions : [],
      provides: d.commands ? Object.keys(d.commands) : [],
      vramEstimateMb: 0,
      cpuEstimateMs: 0.1,
      enabled: true,
      tierRequirement: 'Any',
      description: d.description || `Bundled plugin manifest: ${d.manifestPath ?? ''}`,
    }));
  }, [plugins, corePlugins, diskPlugins]);

  const toggleCorePlugin = async (name: string, enabled: boolean) => {
    const res = await runBridgeCommands([`plugin_toggle name=${name} enabled=${enabled ? 1 : 0}`]);
    if (res[0]?.ok) {
      notify(`Core plugin ${name} ${enabled ? 'enabled' : 'disabled'}`, 'success');
      await refreshCorePlugins();
    } else {
      notify(`Core refused plugin toggle: ${res[0]?.output ?? 'unknown'}`, 'error');
    }
  };

  const installCorePlugin = async () => {
    const r = await installPluginViaElectron();
    if (r.ok) notify(`Installed plugin folder ${r.name ?? ''} and reloaded core plugins`, 'success');
    else if (r.error !== 'cancelled') notify(`Plugin install failed: ${r.error ?? 'unknown'}`, 'error');
  };
  const [selectedId, setSelectedId] = useState(plugins[0]?.id ?? '');
  const [showInstaller, setShowInstaller] = useState(false);
  const [manifestDraft, setManifestDraft] = useState(SAMPLE_MANIFEST);
  const [installError, setInstallError] = useState<string | null>(null);

  const selectedPlugin = useMemo(
    () => allPlugins.find((p) => p.id === selectedId) ?? allPlugins[0] ?? null,
    [allPlugins, selectedId]
  );

  const [rightWidth, setRightWidth] = useState(320);
  const budgetStats = useMemo(() => {
    const enabled = allPlugins.filter((p) => p.enabled);
    return {
      count: enabled.length,
      vram: enabled.reduce((a, b) => a + (b.vramEstimateMb ?? 0), 0),
      cpu: enabled.reduce((a, b) => a + (b.cpuEstimateMs ?? 0), 0),
    };
  }, [allPlugins]);

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      {/* Header Bar */}
      <div className="h-8 bg-surface-container-low border-b border-outline-variant px-gutter-md flex items-center justify-between gap-gutter-sm shrink-0">
        <div className="flex items-center gap-gutter-xs min-w-0">
          <span className="material-symbols-outlined text-[15px] text-primary">extension</span>
          <span className="font-title text-title-sm text-on-surface truncate">
            Modular Plugin &amp; Resource Manager (&quot;Lego-Block&quot; Subsystem Registry)
          </span>
        </div>

        <div className="flex items-center gap-gutter-sm shrink-0">
          <span className="hidden md:inline font-mono text-mono-sm text-on-surface-variant">
            Active: <strong className="text-on-surface">{budgetStats.count}/{allPlugins.length}</strong> · VRAM{' '}
            <strong className="text-primary">{budgetStats.vram} MB</strong> · CPU{' '}
            <strong className="text-success">{budgetStats.cpu.toFixed(1)} ms</strong> · Tier{' '}
            <strong className="text-tertiary">{settings.deviceTier}</strong>
          </span>
          <button
            type="button"
            onClick={() => setShowInstaller((v) => !v)}
            className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
          >
            {showInstaller ? 'Close Installer' : '+ Install manifest.json'}
          </button>
        </div>
      </div>

      {/* Rust core data plugins (real bridge list from engine/plugins) */}
      <div className="border-b border-outline-variant bg-surface-container-low px-gutter-md py-gutter-xs shrink-0">
        <div className="flex items-center justify-between gap-gutter-sm">
          <div className="font-label text-label-sm text-on-surface-variant">
            Rust core plugins (engine/plugins via bridge){' '}
            <span className="text-primary">{corePlugins.length} loaded</span>
            {corePlugins.length === 0 ? ' — none (mock preview, or empty plugins dir)' : ''}
          </div>
          {isElectron && (
            <button
              type="button"
              onClick={() => void installCorePlugin()}
              className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:border-primary font-label text-label-sm"
            >
              Install Folder…
            </button>
          )}
        </div>
        {corePlugins.length > 0 && (
          <div className="flex flex-wrap gap-gutter-xs pt-1">
            {corePlugins.map((p) => (
              <span key={p.name} className="inline-flex items-center gap-1 rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-mono text-mono-sm text-on-surface">
                {p.name} v{p.version} · commands: {p.commands.join(', ')}
                {isElectron && (
                  <button
                    type="button"
                    onClick={() => void toggleCorePlugin(p.name, p.enabled === false)}
                    className={`rounded-xs px-1 py-0.5 text-mono-xs border ${p.enabled === false ? 'text-on-surface-variant border-outline-variant' : 'text-success border-success/50'}`}
                  >
                    {p.enabled === false ? 'DISABLED — enable' : 'ENABLED — disable'}
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
      </div>

      {showInstaller && (
        <div className="border-b border-outline-variant bg-surface-container p-gutter-md flex flex-col gap-gutter-xs shrink-0">
          <div className="flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">
              Install Modular Plugin Manifest (JSON)
            </span>
            <button
              type="button"
              onClick={() => {
                const res = installPluginManifest(manifestDraft);
                if (!res.ok) setInstallError(res.error || 'Install failed');
                else {
                  setInstallError(null);
                  setShowInstaller(false);
                }
              }}
              className="px-gutter-sm py-gutter-2xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm"
            >
              Validate &amp; Register Plugin
            </button>
          </div>
          <textarea
            value={manifestDraft}
            onChange={(e) => {
              setManifestDraft(e.target.value);
              setInstallError(null);
            }}
            rows={7}
            spellCheck={false}
            className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs p-gutter-sm font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
          />
          {installError && (
            <div className="font-mono text-mono-sm text-error">Manifest Error: {installError}</div>
          )}
        </div>
      )}

      <div className="flex flex-1 min-h-0 min-w-0">
        {/* Plugin Registry Grid */}
        <div className="flex-1 overflow-y-auto bg-surface-container-lowest p-gutter-md grid grid-cols-1 md:grid-cols-2 gap-gutter-sm content-start">
          {allPlugins.map((p) => {
            const tierBlocked =
              p.tierRequirement === 'Standard Only' && settings.deviceTier !== 'standard';
            const selected = selectedPlugin?.id === p.id;
            return (
              <article
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`cursor-pointer rounded-xs border p-gutter-sm flex flex-col gap-gutter-xs bg-surface-container ${
                  selected
                    ? 'border-primary'
                    : 'border-outline-variant hover:border-primary/70'
                }`}
              >
                <div className="flex items-start justify-between gap-gutter-xs">
                  <div className="min-w-0">
                    <div className="font-title text-title-sm text-on-surface truncate">{p.name}</div>
                    <div className="font-mono text-mono-xs text-on-surface-variant truncate">
                      {p.id} · v{p.version} · {p.runtime}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlugin(p.id);
                    }}
                    className={`shrink-0 rounded-xs px-2 py-0.5 font-mono text-mono-xs border ${
                      p.enabled
                        ? 'bg-success-container text-on-success-container border-success/50'
                        : tierBlocked
                          ? 'bg-error-container text-on-error-container border-error/50'
                          : 'bg-surface-container-high text-on-surface-variant border-outline-variant hover:text-on-surface'
                    }`}
                  >
                    {p.enabled ? 'ENABLED' : tierBlocked ? 'TIER LOCKED' : 'DISABLED'}
                  </button>
                </div>
                <p className="font-body text-body-sm text-on-surface-variant">{p.description}</p>
                <div className="flex items-center justify-between pt-gutter-2xs border-t border-outline-variant/60 font-mono text-mono-xs text-primary">
                  <span className="truncate">Provides: {p.provides.join(', ')}</span>
                  <span className="shrink-0">
                    {p.vramEstimateMb} MB · {p.cpuEstimateMs} ms
                  </span>
                </div>
              </article>
            );
          })}
        </div>

        <PanelResizeRail orientation="vertical" width={rightWidth} minWidth={220} maxWidth={560} onWidthChange={setRightWidth} invert />

        {/* Right Plugin Inspector (Edge-to-Edge Sections) */}
        <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col shrink-0 min-h-0 overflow-y-auto" style={{ width: rightWidth }}>
          <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-md py-gutter-xs flex items-center justify-between shrink-0">
            <span className="font-label text-label-md text-primary">Plugin Inspector</span>
            <span className="font-mono text-mono-sm text-on-surface-variant">Manifest v1</span>
          </div>

          {selectedPlugin && (
            <>
              <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex flex-col gap-0.5">
                <span className="font-headline text-headline-sm text-on-surface">
                  {selectedPlugin.name}
                </span>
                <span className="font-mono text-mono-sm text-primary">
                  {selectedPlugin.apiVersion} · {selectedPlugin.runtime}
                </span>
              </div>

              <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
                Dependencies &amp; Permissions
              </div>
              <div className="p-gutter-sm border-b border-outline-variant flex flex-col gap-gutter-xs font-mono text-mono-sm">
                <div>
                  <span className="text-on-surface-variant">Requires: </span>
                  <span className="text-on-surface">
                    {selectedPlugin.dependencies.length
                      ? selectedPlugin.dependencies.join(', ')
                      : 'None (Standalone)'}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  {selectedPlugin.permissions.map((perm) => (
                    <div
                      key={perm}
                      className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 text-mono-xs text-tertiary"
                    >
                      {perm}
                    </div>
                  ))}
                </div>
              </div>

              <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
                Raw manifest.json
              </div>
              <div className="p-gutter-sm flex flex-col gap-gutter-sm">
                <pre className="max-h-52 overflow-auto bg-surface-container-lowest border border-outline-variant rounded-xs p-gutter-xs font-mono text-mono-xs text-primary">
                  {JSON.stringify(selectedPlugin, null, 2)}
                </pre>
                {!selectedPlugin.enabled && (
                  <button
                    type="button"
                    onClick={() => removePlugin(selectedPlugin.id)}
                    className="w-full py-gutter-xs rounded-xs bg-error-container border border-error/50 text-on-error-container font-label text-label-sm hover:brightness-110"
                  >
                    Uninstall Inactive Plugin
                  </button>
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
