// @ts-nocheck
import React, { useEffect, useRef, useState } from 'react';
import { useNiuEngine, CoreEventItem } from '../../state/useNiuEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';

type DbgTab = 'profiler' | 'events' | 'emergent' | 'conservation';

export const DebuggerWorkspace: React.FC = () => {
  const {
    causalEvents,
    discoveries,
    addSimulatedDiscovery,
    promoteDiscovery,
    world,
    selectedEntity,
    simTick,
    simTimeSec,
    settings,
    deterministicHash,
    runtimeMetrics,
    activeChunkTelemetry,
    stepSimTicks,
    fetchCoreEvents,
    runBridgeCommands,
    simState,
    bridgeStatus,
    notify,
  } = useNiuEngine();

  const [tab, setTab] = useState<DbgTab>('profiler');
  const [coreEvents, setCoreEvents] = useState<CoreEventItem[]>([]);
  const [tracedIds, setTracedIds] = useState<Set<number>>(new Set());
  const [rightWidth, setRightWidth] = useState(320);
  const isElectron = bridgeStatus.mode === 'Embedded Core';

  // Live causal events from the Rust core (audit: was seed fake data).
  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    const poll = async () => {
      const evs = await fetchCoreEvents(150);
      if (alive) setCoreEvents(evs);
    };
    void poll();
    const t = setInterval(() => void poll(), 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [isElectron, fetchCoreEvents]);

  // ---- Breakpoints: core auto-pauses when an event kind matches. ----
  const BREAK_KINDS = ['dig', 'slope_failure', 'script_log', 'script_error', 'build', 'birth', 'death', 'craft', 'condition_contracted', 'condition_cured', 'treatment_applied', 'gossip'] as const;
  const [breaks, setBreaks] = useState<string[]>([]);
  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    void (async () => {
      const res = await runBridgeCommands(['apply_editor_command list_breaks']);
      const txt = res[0]?.output ?? '';
      if (!alive) return;
      const m = txt.match(/breakpoints: (.+)$/);
      setBreaks(m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : []);
    })();
    return () => {
      alive = false;
    };
  }, [isElectron, runBridgeCommands]);
  const toggleBreak = async (kind: string) => {
    const on = breaks.includes(kind);
    const res = await runBridgeCommands([
      `apply_editor_command ${on ? 'break_clear' : 'break_on'} kind=${kind}`,
    ]);
    if (res[0]?.ok) {
      setBreaks((prev) => (on ? prev.filter((k) => k !== kind) : [...prev, kind].sort()));
      notify(on ? `Breakpoint on ${kind} removed` : `Breakpoint on ${kind} set — sim auto-pauses on hit`, 'info');
    } else {
      notify(`Breakpoint refused: ${res[0]?.output ?? 'no response'}`, 'warn');
    }
  };
  const lastEvent = coreEvents[coreEvents.length - 1];
  const breakHit =
    isElectron && simState !== 'running' && lastEvent && breaks.includes(lastEvent.kind)
      ? lastEvent
      : null;

  // ---- Profiler history: ring buffer of core tick/frame ms. ----
  const histRef = useRef<Array<{ tickMs: number; frameMs: number }>>([]);
  const sparkRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const h = histRef.current;
    h.push({ tickMs: runtimeMetrics.simTickMs, frameMs: runtimeMetrics.frameMs });
    if (h.length > 180) h.shift();
    const cv = sparkRef.current;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;
    const W = cv.width;
    const H = cv.height;
    g.clearRect(0, 0, W, H);
    const maxV = Math.max(1, ...h.map((s) => Math.max(s.tickMs, s.frameMs))) * 1.15;
    const draw = (get: (s: { tickMs: number; frameMs: number }) => number, color: string) => {
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.beginPath();
      h.forEach((s, i) => {
        const x = (i / Math.max(1, 179)) * W;
        const y = H - (get(s) / maxV) * (H - 6) - 3;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.stroke();
    };
    draw((s) => s.tickMs, '#4ade80');
    draw((s) => s.frameMs, '#9ecaff');
  }, [runtimeMetrics]);

  return (
    <div className="flex h-full w-full min-h-0 bg-surface-dim select-none">
      {/* Main Profiler / Events / Emergent / Conservation Panel */}
      <main className="flex flex-col min-w-0 min-h-0 bg-surface-container-lowest flex-1">
        <div className="bg-tertiary-container/40 border-b border-outline-variant px-gutter-sm py-1 font-mono text-mono-sm text-on-surface-variant">
          {isElectron
            ? 'LIVE — causal events stream from the Rust core; conservation computed from snapshot masses.'
            : 'PREVIEW — local metrics only (open in Electron for live core telemetry).'}
        </div>
        {breakHit && (
          <div className="bg-error-container border-b border-outline-variant px-gutter-sm py-1 font-mono text-mono-sm text-on-error-container">
            BREAKPOINT HIT — {breakHit.kind} at tick {breakHit.tick}: {breakHit.text} (sim auto-paused by core; Play/Step to continue)
          </div>
        )}
        <div className="bg-surface-container-low border-b border-outline-variant px-gutter-md flex items-center justify-between shrink-0">
          <div className="flex items-center">
            {(
              [
                ['profiler', 'Profiler & Solvers'],
                ['events', `Causal Event Log (${isElectron ? coreEvents.length : causalEvents.length})`],
                ['emergent', `Emergent / Unscripted (${discoveries.length})`],
                ['conservation', 'Conservation & Mass'],
              ] as const
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-gutter-md py-gutter-xs font-label text-label-md border-t-2 ${
                  tab === id
                    ? 'bg-surface-container text-primary border-primary border-r border-outline-variant'
                    : 'text-on-surface-variant hover:text-on-surface border-transparent'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-gutter-xs py-gutter-2xs">
            <span className="hidden xl:inline font-mono text-mono-sm text-on-surface-variant mr-gutter-xs">
              Tick {simTick} ({simTimeSec.toFixed(2)}s)
            </span>
            <button
              type="button"
              onClick={() => stepSimTicks(1)}
              className="px-gutter-xs py-gutter-2xs rounded-xs bg-surface-container-high border border-outline-variant font-label text-label-sm text-on-surface hover:border-primary"
            >
              Step +1
            </button>
            <button
              type="button"
              onClick={() => stepSimTicks(50)}
              className="px-gutter-xs py-gutter-2xs rounded-xs bg-primary-container font-label text-label-sm text-on-primary-container hover:brightness-110"
            >
              Run 50 Ticks
            </button>
          </div>
        </div>

        {tab === 'profiler' && (
          <div className="flex-1 overflow-y-auto p-gutter-md flex flex-col gap-gutter-md">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-gutter-sm">
              <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant block">
                  Editor Frame
                </span>
                <span className="font-headline text-headline-md text-on-surface tabular-nums">
                  {runtimeMetrics.frameMs.toFixed(1)} ms
                </span>
              </div>
              <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant block">
                  Sim Tick (Core)
                </span>
                <span className="font-headline text-headline-md text-success tabular-nums">
                  {runtimeMetrics.simTickMs.toFixed(2)} ms
                </span>
              </div>
              <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant block">
                  WebGL / Render (est.)
                </span>
                <span className="font-headline text-headline-md text-primary tabular-nums">
                  {runtimeMetrics.renderMs.toFixed(2)} ms
                </span>
              </div>
              <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant block">
                  Terrain Volume
                </span>
                <span className="font-headline text-headline-md text-tertiary tabular-nums">
                  {runtimeMetrics.terrainVolumeM3.toFixed(0)} m³
                </span>
              </div>
              <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm">
                <span className="font-label text-label-sm text-on-surface-variant block">
                  Entities Tracked
                </span>
                <span className="font-headline text-headline-md text-on-surface tabular-nums">
                  {world.entities.length}
                </span>
              </div>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant block">
                Perf History (180 samples)
              </span>
              <canvas ref={sparkRef} width={900} height={90} className="w-full h-[90px] mt-gutter-2xs" />
              <div className="flex gap-gutter-md font-mono text-mono-sm text-on-surface-variant">
                <span><span className="text-success">●</span> core tick ms</span>
                <span><span className="text-primary">●</span> editor frame ms</span>
                <span>now: tick {runtimeMetrics.simTickMs.toFixed(2)} ms · frame {runtimeMetrics.frameMs.toFixed(1)} ms</span>
              </div>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm">
              <span className="font-title text-title-sm text-on-surface block">Breakpoints (core auto-pauses on hit)</span>
              <div className="flex flex-wrap gap-gutter-2xs mt-gutter-2xs">
                {BREAK_KINDS.map((k) => {
                  const on = breaks.includes(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => void toggleBreak(k)}
                      className={`px-gutter-sm py-gutter-2xs rounded-xs font-mono text-mono-sm border ${on ? 'bg-error-container text-on-error-container border-error' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container-high'}`}
                    >
                      {on ? '● ' : '○ '}{k}
                    </button>
                  );
                })}
              </div>
              <span className="font-mono text-mono-sm text-on-surface-variant block mt-gutter-2xs">
                {isElectron
                  ? breaks.length > 0
                    ? `Active: ${breaks.join(', ')} — persisted in scene saves.`
                    : 'No breakpoints set.'
                  : 'Breakpoints need the Rust core (Electron).'}
              </span>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs overflow-hidden">
              <div className="px-gutter-md py-gutter-xs bg-surface-container-high border-b border-outline-variant flex items-center justify-between">
                <span className="font-title text-title-sm text-on-surface">
                  Authoritative Core Solver Adapters
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant">
                  Determinism Scope Declared
                </span>
              </div>
              <table className="w-full text-left border-collapse font-mono text-mono-sm">
                <thead>
                  <tr className="border-b border-outline-variant bg-surface-container-low text-on-surface-variant">
                    <th className="px-gutter-md py-gutter-xs">Module</th>
                    <th className="px-gutter-md py-gutter-xs">Status</th>
                    <th className="px-gutter-md py-gutter-xs">Determinism</th>
                    <th className="px-gutter-md py-gutter-xs">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant">
                  <tr>
                    <td className="px-gutter-md py-gutter-xs text-on-surface">waken-core (Flecs ECS)</td>
                    <td className="px-gutter-md py-gutter-xs text-success">Verified</td>
                    <td className="px-gutter-md py-gutter-xs text-primary">Bit-exact JSON</td>
                    <td className="px-gutter-md py-gutter-xs text-on-surface-variant">
                      Scene hash: {deterministicHash}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-gutter-md py-gutter-xs text-on-surface">waken-chrono (Rigid)</td>
                    <td className="px-gutter-md py-gutter-xs text-success">In core tick</td>
                    <td className="px-gutter-md py-gutter-xs text-primary">Host-deterministic</td>
                    <td className="px-gutter-md py-gutter-xs text-on-surface-variant">
                      chrono_on steps NSC inside Tick/Step/auto-loop; analytic gravity suspended for tracked parcels
                    </td>
                  </tr>
                  <tr>
                    <td className="px-gutter-md py-gutter-xs text-on-surface">waken-dem (Granular)</td>
                    <td className="px-gutter-md py-gutter-xs text-success">
                      In core tick (GPU)
                    </td>
                    <td className="px-gutter-md py-gutter-xs text-primary">
                      {settings.granularBackend}
                    </td>
                    <td className="px-gutter-md py-gutter-xs text-on-surface-variant">
                      dem_on seeds grains + steps inside tick (core step 2e-3 s, warmup at activation)
                    </td>
                  </tr>
                  <tr>
                    <td className="px-gutter-md py-gutter-xs text-on-surface">
                      waken-chem (Active · Aqueous &amp; Gas Equilibrium)
                    </td>
                    <td className="px-gutter-md py-gutter-xs text-success">Verified</td>
                    <td className="px-gutter-md py-gutter-xs text-primary">Serialized Mutex</td>
                    <td className="px-gutter-md py-gutter-xs text-on-surface-variant">
                      2-phase H2O-CO2-Acid pH + adiabatic HP combustion · Ambient salt {settings.ambientSaltMolKg.toFixed(2)} mol/kg
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'events' && (
          <div className="flex-1 overflow-y-auto p-gutter-md flex flex-col gap-gutter-xs font-mono text-mono-sm">
            {isElectron ? (
              coreEvents.length === 0 ? (
                <div className="text-on-surface-variant">No core events yet — run the sim or edit the world.</div>
              ) : (
                coreEvents.map((ev) => (
                  <div
                    key={ev.id}
                    title={ev.cause != null ? `Caused by event #${ev.cause} — click to trace the chain` : 'Click to trace cause chain'}
                    onClick={() => {
                      const byId = new Map(coreEvents.map((e) => [e.id, e]));
                      const chain = new Set<number>();
                      let cur: CoreEventItem | undefined = ev;
                      while (cur && !chain.has(cur.id)) {
                        chain.add(cur.id);
                        cur = cur.cause != null ? byId.get(cur.cause) : undefined;
                      }
                      setTracedIds(chain);
                    }}
                    className={`bg-surface-container border rounded-xs p-gutter-sm flex items-center justify-between gap-gutter-sm cursor-pointer hover:border-primary ${tracedIds.has(ev.id) ? 'border-primary bg-secondary-container' : 'border-outline-variant'}`}
                  >
                    <span className="text-tertiary">
                      [Tick {ev.tick}] {ev.kind} #{ev.id}
                      {ev.actors.length > 0 ? ` @ ${ev.actors.join(',')}` : ''}
                      {ev.cause != null ? ` ← #${ev.cause}` : ''}
                    </span>
                    <span className="text-on-surface-variant text-right">{ev.text}</span>
                  </div>
                ))
              )
            ) : (
              causalEvents.map((ev, i) => (
                <div
                  key={i}
                  className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex items-center justify-between gap-gutter-sm"
                >
                  <span className="text-tertiary">
                    [Tick {ev.tick}] {ev.type} @ {ev.target}
                  </span>
                  <span className="text-on-surface-variant text-right">{ev.cause}</span>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'emergent' && (
          <div className="flex-1 overflow-y-auto p-gutter-md flex flex-col gap-gutter-sm font-mono text-mono-sm">
            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex items-center justify-between gap-gutter-sm">
              <div>
                <div className="font-title text-title-sm text-on-surface">
                  Unscripted &amp; Emergent Discovery Feed
                </div>
                <div className="font-body text-body-sm text-on-surface-variant">
                  Detects interactions solved from physics, chemistry, biology, and NPC agency with
                  mass conservation verified.
                </div>
              </div>
              <button
                type="button"
                onClick={addSimulatedDiscovery}
                className="shrink-0 px-gutter-sm py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
              >
                Simulate Unscripted Event
              </button>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              {discoveries.map((d) => (
                <div
                  key={d.id}
                  className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex items-center justify-between gap-gutter-sm"
                >
                  <div className="flex flex-col gap-0.5">
                    <span className="text-tertiary">
                      [Unscripted · {d.domain}] {d.title} (Δm {d.massDeltaKg.toFixed(3)} kg)
                    </span>
                    <span className="text-on-surface-variant">{d.cause}</span>
                  </div>
                  {d.promoted ? (
                    <span className="shrink-0 text-success">✓ In patterns.json</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => promoteDiscovery(d.id)}
                      className="shrink-0 px-gutter-xs py-gutter-2xs rounded-xs bg-surface-container-high border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
                    >
                      Promote to Schema
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'conservation' && (
          <div className="flex-1 overflow-y-auto p-gutter-md flex flex-col gap-gutter-sm font-mono text-mono-sm">
            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex justify-between">
              <span className="text-on-surface">
                Total Tracked Entity Mass (Baseline: {runtimeMetrics.baselineMassKg.toFixed(2)} kg)
              </span>
              <span className="text-success tabular-nums">
                {runtimeMetrics.currentMassKg.toFixed(2)} kg
              </span>
            </div>
            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex justify-between">
              <span className="text-on-surface">
                Active Terrain Volume ({world.terrain.width}×{world.terrain.depth} m)
              </span>
              <span className="text-primary tabular-nums">
                {runtimeMetrics.terrainVolumeM3.toFixed(2)} m³
              </span>
            </div>
            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex justify-between">
              <span className="text-on-surface">Water Basin Volume (Above Bed)</span>
              <span className="text-primary tabular-nums">
                {runtimeMetrics.waterVolumeM3.toFixed(2)} m³
              </span>
            </div>
            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex justify-between">
              <span className="text-on-surface">Entity Mass Conservation Delta (Δm)</span>
              <span
                className={`tabular-nums ${
                  Math.abs(runtimeMetrics.conservationDeltaKg) < 0.01 ? 'text-success' : 'text-tertiary'
                }`}
              >
                {runtimeMetrics.conservationDeltaKg >= 0 ? '+' : ''}
                {runtimeMetrics.conservationDeltaKg.toFixed(6)} kg
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                const dm = runtimeMetrics.conservationDeltaKg;
                const pass = Math.abs(dm) < 0.01;
                notify(
                  `Conservation ${pass ? 'within tolerance' : 'OUT OF TOLERANCE'}: Δm = ${dm >= 0 ? '+' : ''}${dm.toFixed(6)} kg vs baseline ${runtimeMetrics.baselineMassKg.toFixed(3)} kg (threshold 0.01 kg) · Water = ${runtimeMetrics.waterVolumeM3.toFixed(1)} m³`,
                  pass ? 'success' : 'warn'
                );
              }}
              className="self-start px-gutter-md py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm"
            >
              Run Conservation Check
            </button>
          </div>
        )}
      </main>

      {/* Resize rail between center and right sidebar */}
      <PanelResizeRail
        orientation="vertical"
        size={rightWidth}
        minSize={200}
        maxSize={540}
        onResize={setRightWidth}
        invert
        className="border-l border-r border-outline-variant"
      />

      {/* Right Dock: World Watch */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
        <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-md py-gutter-xs">
          <span className="font-label text-label-md text-primary">World Watch (Core Telemetry)</span>
        </div>
        <div className="p-gutter-md flex flex-col gap-gutter-sm font-mono text-mono-sm">
          <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-2xs">
            <span className="text-on-surface-variant">
              Selected: {selectedEntity ? `${selectedEntity.name} (${selectedEntity.id})` : 'None'}
            </span>
            <span className="text-on-surface">
              Condition: {selectedEntity ? `${selectedEntity.condition}%` : '—'} (Measured)
            </span>
            <span className="text-success">
              Material: {selectedEntity ? selectedEntity.material : '—'}
            </span>
          </div>
          <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-2xs">
            <span className="text-on-surface-variant">
              Active Chunk ({world.activeChunk[0]}, {world.activeChunk[1]}) ·{' '}
              {activeChunkTelemetry.dominantMaterial}
            </span>
            <span className="text-primary">
              Avg H: {activeChunkTelemetry.avgHeightM.toFixed(2)}m · Moisture:{' '}
              {activeChunkTelemetry.avgMoisture.toFixed(2)}
            </span>
            <span className="text-tertiary">
              Seed: {settings.splitMixSeed} · Salt: {settings.ambientSaltMolKg.toFixed(2)} mol/kg
            </span>
          </div>
          <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-2xs">
            <span className="text-on-surface-variant">Replay Hash</span>
            <span className="text-on-surface">{deterministicHash}</span>
          </div>
        </div>
      </aside>
    </div>
  );
};
