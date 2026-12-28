// @ts-nocheck
import React, { useEffect, useRef, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { RigState } from '../../types/niu';
import { PanelResizeRail } from '../ui/PanelResizeRail';

// Core muscle-chain soft tissue (2026-12-14): the canvas renders real
// Rust-core parcels (soft_pt0..4) linked by core muscle PD actuators
// (muscle_link / set_muscle / tick_muscles + dynamic parcel gravity).
// Poke/drop/click apply real core velocities (set_velocity). Preset
// kPa labels are descriptive only — core stiffness is in PD units.

const TISSUE_PRESETS: Record<
  RigState['softTissuePreset'],
  { label: string; rigidity: number; damping: number; mass: number; youngsKpa: number }
> = {
  adipose: { label: 'Adipose / Fat (Soft)', rigidity: 0.28, damping: 0.62, mass: 2.1, youngsKpa: 18 },
  muscle: { label: 'Muscle Belly (Med)', rigidity: 0.72, damping: 0.42, mass: 3.4, youngsKpa: 64 },
  tendon: { label: 'Tendon / Cartilage', rigidity: 0.92, damping: 0.25, mass: 1.1, youngsKpa: 185 },
  pouch: { label: 'Leather Pouch (Swing)', rigidity: 0.56, damping: 0.48, mass: 1.4, youngsKpa: 44 },
  cloth: { label: 'Woven Cloak / Cloth', rigidity: 0.36, damping: 0.7, mass: 0.6, youngsKpa: 28 },
  rigid: { label: 'Disabled (Rigid)', rigidity: 1.0, damping: 1.0, mass: 0.2, youngsKpa: 500 },
};

const PT_COUNT = 5;
const PT_X0 = -0.7;
const PT_DX = 0.35;
const PT_Y = 2.5;

export const SoftTissueWorkspace: React.FC = () => {
  const { rigState, setRigState, world, runBridgeCommands, startSim, notify } = useNiuEngine();
  const [windGust, setWindGust] = useState(false);
  const [showStrain, setShowStrain] = useState(true);
  const [showCage, setShowCage] = useState(true);
  const [linkCount, setLinkCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [leftWidth, setLeftWidth] = useState(256);
  const [rightWidth, setRightWidth] = useState(316);
  const [bottomHeight, setBottomHeight] = useState(176);

  const latticeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const worldRef = useRef(world);
  worldRef.current = world;
  const cageRef = useRef(showCage);
  cageRef.current = showCage;
  const strainRef = useRef(showStrain);
  strainRef.current = showStrain;
  const linkIdsRef = useRef<string[]>([]);
  const ptIdsRef = useRef<string[]>([]);
  const pokeScaleRef = useRef(1);
  pokeScaleRef.current = rigState.softDamping;

  const project = (wx: number, wy: number) => ({
    x: 270 + wx * 170,
    y: 240 - (wy + 5) * 26,
  });

  const corePoints = (): Array<{ id: string; x: number; y: number } | null> => {
    const byName = new Map<string, { id: string; position: [number, number, number] }>();
    for (const e of worldRef.current.entities) byName.set(e.name, e);
    const pts: Array<{ id: string; x: number; y: number } | null> = [];
    for (let i = 0; i < PT_COUNT; i++) {
      const e = byName.get(`soft_pt${i}`);
      pts.push(e ? { id: e.id, x: e.position[0], y: e.position[1] } : null);
    }
    return pts;
  };

  const buildChain = async (stiffness: number) => {
    setBusy(true);
    try {
      const existing = worldRef.current.entities.filter((e) => e.name.startsWith('soft_pt'));
      if (existing.length > 0) {
        await runBridgeCommands([
          `apply_editor_command delete_entity id=${existing.map((e) => e.id).join(',')}`,
        ]);
      }
      const ids: string[] = [];
      for (let i = 0; i < PT_COUNT; i++) {
        const x = PT_X0 + i * PT_DX;
        const dyn = i === 0 ? '' : ' dynamic=1';
        const res = await runBridgeCommands([
          `apply_editor_command spawn_entity kind=sphere name=soft_pt${i} x=${x.toFixed(2)} y=${PT_Y} z=0.5${dyn} overlap=1`,
        ]);
        const m = (res[0]?.output ?? '').match(/(\d+)\s*$/);
        if (!res[0]?.ok || !m) {
          notify(`Core refused soft node ${i}: ${res[0]?.output ?? 'unknown'}`, 'error');
          return;
        }
        ids.push(m[1]);
      }
      ptIdsRef.current = ids;
      const linkCmds: string[] = [];
      for (let i = 0; i + 1 < ids.length; i++) {
        linkCmds.push(
          `apply_editor_command muscle_link a=${ids[i]} b=${ids[i + 1]} stiffness=${Math.max(0.05, stiffness).toFixed(3)}`
        );
      }
      const linkRes = await runBridgeCommands(linkCmds);
      const mids: string[] = [];
      for (const r of linkRes) {
        const m = r.output.match(/muscle (\d+)/);
        if (r.ok && m) mids.push(m[1]);
      }
      linkIdsRef.current = mids;
      setLinkCount(mids.length);
      startSim();
      notify(`Core chain built: ${ids.length} nodes, ${mids.length} muscle links (stiffness ${stiffness.toFixed(2)})`, 'success');
    } finally {
      setBusy(false);
    }
  };

  const applyStiffness = async (value: number) => {
    setRigState((r) => ({ ...r, softRigidity: value }));
    const links = linkIdsRef.current;
    if (links.length === 0) return;
    const stiff = Math.max(0.05, value * 1.2);
    await runBridgeCommands(links.map((id) => `apply_editor_command set_muscle id=${id} stiffness=${stiff.toFixed(3)}`));
  };

  const impulse = async (ptIdx: number, vx: number, vy: number) => {
    const pts = corePoints();
    const pt = pts[ptIdx];
    if (!pt) {
      notify('Build the core chain first (Rebuild Chain)', 'warn');
      return;
    }
    await runBridgeCommands([`apply_editor_command set_velocity id=${pt.id} vx=${vx.toFixed(2)} vy=${vy.toFixed(2)} vz=0`]);
  };

  // Wind: periodic small core velocity nudges on dynamic nodes.
  useEffect(() => {
    if (!windGust) return;
    const t = setInterval(() => {
      const pts = corePoints();
      const cmds = pts
        .map((p, i) => ({ p, i }))
        .filter(({ p, i }) => p && i > 0)
        .map(({ p }) => `apply_editor_command set_velocity id=${p!.id} vx=${(Math.sin(Date.now() / 700) * 0.9).toFixed(2)}`);
      if (cmds.length) void runBridgeCommands(cmds);
    }, 600);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windGust]);

  // Canvas: renders core positions every frame (hook state updates on pull).
  useEffect(() => {
    const canvas = latticeCanvasRef.current;
    const waveCanvas = waveCanvasRef.current;
    if (!canvas || !waveCanvas) return;
    const ctx = canvas.getContext('2d');
    const wCtx = waveCanvas.getContext('2d');
    if (!ctx || !wCtx) return;
    const waveHistory: number[] = Array(140).fill(0);
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const pts = corePoints();

      ctx.fillStyle = '#0A0E15';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#1c2431';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 240 - (-5 + 5) * 26);
      ctx.lineTo(canvas.width, 240 - (-5 + 5) * 26);
      ctx.stroke();

      const projected = pts.map((p) => (p ? project(p.x, p.y) : null));
      if (cageRef.current) {
        for (let i = 0; i + 1 < projected.length; i++) {
          const a = projected[i];
          const b = projected[i + 1];
          if (!a || !b) continue;
          const pa = pts[i]!;
          const pb = pts[i + 1]!;
          const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
          const strain = Math.min(1, Math.abs(dist / PT_DX - 1));
          ctx.strokeStyle = strainRef.current
            ? `rgb(${Math.round(90 + strain * 165)}, ${Math.round(180 - strain * 100)}, 90)`
            : '#3A7AB9';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      projected.forEach((pr, i) => {
        if (!pr) return;
        ctx.fillStyle = i === 0 ? '#7FB2E5' : '#9ECAFF';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, i === 0 ? 5 : 4, 0, Math.PI * 2);
        ctx.fill();
      });
      if (projected.every((p) => !p)) {
        ctx.fillStyle = '#6b7686';
        ctx.font = '12px monospace';
        ctx.fillText('No core chain yet — click “Rebuild Core Chain”.', 90, 140);
      }

      const center = pts[2];
      waveHistory.push(center ? center.y - PT_Y : 0);
      if (waveHistory.length > 140) waveHistory.shift();
      wCtx.fillStyle = '#0A0E15';
      wCtx.fillRect(0, 0, waveCanvas.width, waveCanvas.height);
      wCtx.strokeStyle = '#363C45';
      wCtx.beginPath();
      wCtx.moveTo(0, waveCanvas.height / 2);
      wCtx.lineTo(waveCanvas.width, waveCanvas.height / 2);
      wCtx.stroke();
      wCtx.strokeStyle = '#9ECAFF';
      wCtx.lineWidth = 1.8;
      wCtx.beginPath();
      waveHistory.forEach((val, idx) => {
        const x = (idx / (waveHistory.length - 1)) * waveCanvas.width;
        const y = waveCanvas.height / 2 - val * 40;
        if (idx === 0) wCtx.moveTo(x, y);
        else wCtx.lineTo(x, y);
      });
      wCtx.stroke();
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentSpec = TISSUE_PRESETS[rigState.softTissuePreset] ?? TISSUE_PRESETS.pouch;
  const ptsNow = corePoints();
  const stretches = ptsNow.slice(0, -1).map((p, i) => {
    const q = ptsNow[i + 1];
    if (!p || !q) return null;
    return Math.hypot(q.x - p.x, q.y - p.y) / PT_DX;
  }).filter((v): v is number => v !== null);
  const avgStretch = stretches.length ? stretches.reduce((a, b) => a + b, 0) / stretches.length : 0;

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="bg-tertiary-container/40 border-b border-outline-variant px-gutter-sm py-1 font-mono text-mono-sm text-on-surface-variant">
        LIVE CORE CHAIN — points are Rust-core parcels linked by core muscle PD actuators (tick_muscles); poke applies real core velocities.
      </div>
      <div className="flex flex-1 w-full min-h-0">
      {/* Left Dock: Tissue Rigidity Presets */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
        <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
          <span className="font-title text-title-sm text-on-surface">Tissue Rigidity Presets</span>
          <span className="font-mono text-mono-sm text-primary">PD units</span>
        </div>
        <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm">
          {(Object.keys(TISSUE_PRESETS) as Array<keyof typeof TISSUE_PRESETS>).map((key) => {
            const p = TISSUE_PRESETS[key];
            const active = rigState.softTissuePreset === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setRigState((r) => ({
                    ...r,
                    softTissuePreset: key,
                    softRigidity: p.rigidity,
                    softDamping: p.damping,
                    softMass: p.mass,
                  }));
                  void buildChain(Math.max(0.05, p.rigidity * 1.2));
                }}
                className={`text-left px-gutter-sm py-gutter-xs rounded-xs flex items-center justify-between ${
                  active
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                <span className="truncate">{p.label}</span>
                <span className="text-mono-xs text-primary shrink-0">k={p.rigidity.toFixed(2)}</span>
              </button>
            );
          })}
        </div>
        <div className="p-gutter-sm border-t border-outline-variant">
          <button
            type="button"
            disabled={busy}
            onClick={() => void buildChain(Math.max(0.05, rigState.softRigidity * 1.2))}
            className="w-full px-gutter-sm py-1 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110 disabled:opacity-50"
          >
            {busy ? 'Building…' : 'Rebuild Core Chain'}
          </button>
        </div>
      </aside>

      {/* Resize rail between left sidebar and center */}
      <PanelResizeRail
        orientation="vertical"
        size={leftWidth}
        minSize={180}
        maxSize={400}
        onResize={setLeftWidth}
        className="border-l border-r border-outline-variant"
      />

      {/* Center: Core Chain Canvas + Waveform */}
      <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden flex-1">
        <div className="h-8 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0 font-mono text-mono-sm">
          <div className="flex items-center gap-gutter-xs overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => void impulse(2, 1.2 * pokeScaleRef.current, 2.5 * pokeScaleRef.current)}
              className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              Poke / Impulse
            </button>
            <button
              type="button"
              onClick={() => {
                for (let i = 1; i < PT_COUNT; i++) void impulse(i, 0, 5 * pokeScaleRef.current);
              }}
              className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant hover:border-tertiary text-tertiary"
            >
              Drop Test
            </button>
            <button
              type="button"
              onClick={() => setWindGust((v) => !v)}
              className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border ${
                windGust
                  ? 'bg-tertiary-container border-tertiary text-on-tertiary-container'
                  : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Wind Gust
            </button>
          </div>
          <div className="flex items-center gap-gutter-xs shrink-0">
            <button
              type="button"
              onClick={() => setShowCage((v) => !v)}
              className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border ${
                showCage
                  ? 'bg-surface-container-highest border-primary/50 text-on-surface'
                  : 'bg-surface-container border-outline-variant text-on-surface-variant'
              }`}
            >
              Muscle Links
            </button>
            <button
              type="button"
              onClick={() => setShowStrain((v) => !v)}
              className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border ${
                showStrain
                  ? 'bg-surface-container-highest border-primary/50 text-on-surface'
                  : 'bg-surface-container border-outline-variant text-on-surface-variant'
              }`}
            >
              Strain Heatmap
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 bg-surface-container-lowest flex items-center justify-center p-gutter-sm overflow-hidden">
          <canvas
            ref={latticeCanvasRef}
            width={540}
            height={280}
            onClick={(e) => {
              const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
              const mx = ((e.clientX - rect.left) / rect.width) * 540;
              const my = ((e.clientY - rect.top) / rect.height) * 280;
              const pts = corePoints();
              let best = -1;
              let bestD = Infinity;
              pts.forEach((p, i) => {
                if (!p || i === 0) return;
                const pr = project(p.x, p.y);
                const d = Math.hypot(pr.x - mx, pr.y - my);
                if (d < bestD) {
                  bestD = d;
                  best = i;
                }
              });
              if (best >= 0) {
                const p = pts[best]!;
                const pr = project(p.x, p.y);
                const vx = Math.sign(pr.x - mx || 1) * 1.4 * pokeScaleRef.current;
                void impulse(best, vx, 2.2 * pokeScaleRef.current);
              }
            }}
            className="w-full h-full object-contain cursor-crosshair"
          />
          <div className="absolute top-gutter-sm left-gutter-sm pointer-events-none flex items-center gap-gutter-xs font-mono text-mono-sm">
            <span className="px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant text-on-surface">
              Core chain: {ptsNow.filter(Boolean).length}/{PT_COUNT} nodes · {linkCount} muscle links
            </span>
            <span className="px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant text-primary">
              avg stretch {avgStretch ? `${(avgStretch * 100).toFixed(0)}%` : '—'}
            </span>
          </div>
          <div className="absolute top-gutter-sm right-gutter-sm pointer-events-none px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/80 border border-outline-variant font-mono text-mono-sm text-on-surface-variant">
            Click a node: core velocity impulse
          </div>
        </div>

        <PanelResizeRail orientation="horizontal" invert value={bottomHeight} min={90} max={420} onChange={setBottomHeight} />

        <section className="bg-surface-container-low flex flex-col shrink-0 font-mono text-mono-sm" style={{ height: bottomHeight }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">
              Center Node Height (core parcel Y)
            </span>
            <span className="font-mono text-mono-xs text-primary">● offset from spawn (m)</span>
          </div>
          <div className="flex-1 min-h-0 p-gutter-xs">
            <canvas
              ref={waveCanvasRef}
              width={540}
              height={120}
              className="w-full h-full block bg-surface-container-lowest border border-outline-variant rounded-xs"
            />
          </div>
        </section>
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

      {/* Right Dock: Core Muscle Inspector */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
        <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between">
          <span className="font-headline text-headline-sm text-on-surface capitalize">
            {rigState.softTissuePreset}
          </span>
          <span className="font-mono text-mono-sm text-primary">
            PD k={Math.max(0.05, rigState.softRigidity * 1.2).toFixed(2)}
          </span>
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant flex items-center justify-between">
          <span className="font-title text-title-sm text-on-surface">
            Core Muscle Actuators
          </span>
          <span className="font-mono text-mono-sm text-success">tick_muscles</span>
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
          <div className="flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">
              Muscle Stiffness (core PD)
            </span>
            <span className="text-primary tabular-nums">{rigState.softRigidity.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.02}
            value={rigState.softRigidity}
            onChange={(e) => void applyStiffness(Number(e.target.value))}
            className="w-full"
          />

          <div className="flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">
              Poke Strength (impulse scale)
            </span>
            <span className="text-on-surface tabular-nums">{rigState.softDamping.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.05}
            max={1.5}
            step={0.05}
            value={rigState.softDamping}
            onChange={(e) =>
              setRigState((r) => ({ ...r, softDamping: Number(e.target.value) }))
            }
            className="w-full"
          />

          <div className="flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">
              Preset Mass (kg, rebuild)
            </span>
            <span className="text-tertiary tabular-nums">{rigState.softMass.toFixed(2)} kg</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={5}
            step={0.1}
            value={rigState.softMass}
            onChange={(e) => setRigState((r) => ({ ...r, softMass: Number(e.target.value) }))}
            className="w-full"
          />
          <div className="text-on-surface-variant text-mono-sm">
            Preset “{currentSpec.label}” ≈ {currentSpec.youngsKpa} kPa tissue (descriptive; core PD units are authoritative here).
          </div>
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Live Core Telemetry
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Muscle Links</span>
            <span className="text-primary">{linkCount}</span>
          </div>
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Avg Link Stretch</span>
            <span className="text-primary">{avgStretch ? `${(avgStretch * 100).toFixed(1)}% of rest` : '—'}</span>
          </div>
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Wind Excitation</span>
            <span className={windGust ? 'text-tertiary' : 'text-success'}>
              {windGust ? 'Core velocity nudges active' : 'Calm Baseline'}
            </span>
          </div>
        </div>
      </aside>
      </div>
    </div>
  );
};
