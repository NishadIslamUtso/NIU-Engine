// @ts-nocheck
import React, { useEffect, useRef, useState } from 'react';
import { sampleTerrainHeight } from '../../data/initialWorld';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { RigState } from '../../types/niu';
import { PanelResizeRail } from '../ui/PanelResizeRail';

interface TissueSpec {
  label: string;
  rigidity: number;
  damping: number;
  mass: number;
  squash: number;
  youngsKpa: number;
  fill: string;
  stroke: string;
}

const TISSUE_PRESETS: Record<RigState['softTissuePreset'], TissueSpec> = {
  adipose: { label: 'Adipose / Fat (Soft)', rigidity: 0.28, damping: 0.55, mass: 2.1, squash: 0.65, youngsKpa: 18, fill: 'rgba(214, 184, 126, 0.34)', stroke: '#D6B87E' },
  muscle: { label: 'Muscle Belly (Med)', rigidity: 0.68, damping: 0.38, mass: 3.4, squash: 0.45, youngsKpa: 64, fill: 'rgba(186, 78, 78, 0.36)', stroke: '#D46E6E' },
  tendon: { label: 'Tendon / Cartilage', rigidity: 0.92, damping: 0.24, mass: 1.1, squash: 0.12, youngsKpa: 185, fill: 'rgba(206, 214, 224, 0.28)', stroke: '#CED6E0' },
  pouch: { label: 'Leather Pouch (Swing)', rigidity: 0.52, damping: 0.42, mass: 1.4, squash: 0.3, youngsKpa: 44, fill: 'rgba(148, 108, 72, 0.36)', stroke: '#B0855B' },
  cloth: { label: 'Woven Cloak / Cloth', rigidity: 0.36, damping: 0.64, mass: 0.6, squash: 0.15, youngsKpa: 28, fill: 'rgba(110, 148, 192, 0.32)', stroke: '#8AB4E2' },
  rigid: { label: 'Disabled (Rigid)', rigidity: 1.0, damping: 0.95, mass: 0.4, squash: 0.0, youngsKpa: 500, fill: 'rgba(130, 140, 154, 0.32)', stroke: '#9BA5B4' },
};

const COLS = 6;
const ROWS = 4;

interface LatticeNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rx: number;
  ry: number;
  pinned: boolean;
}

interface SpringEdge {
  a: number;
  b: number;
  rest: number;
  shear: boolean;
}

function buildLattice(): { nodes: LatticeNode[]; springs: SpringEdge[] } {
  const nodes: LatticeNode[] = [];
  const springs: SpringEdge[] = [];
  const spacing = 0.22;
  const x0 = -((COLS - 1) * spacing) / 2;
  const y0 = 0.38;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const rx = x0 + c * spacing;
      const ry = y0 - r * spacing;
      nodes.push({ x: rx, y: ry, vx: 0, vy: 0, rx, ry, pinned: r === 0 });
    }
  }
  const idx = (r: number, c: number) => r * COLS + c;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (c + 1 < COLS) springs.push({ a: idx(r, c), b: idx(r, c + 1), rest: spacing, shear: false });
      if (r + 1 < ROWS) springs.push({ a: idx(r, c), b: idx(r + 1, c), rest: spacing, shear: false });
      if (r + 1 < ROWS && c + 1 < COLS) {
        springs.push({ a: idx(r, c), b: idx(r + 1, c + 1), rest: spacing * Math.SQRT2, shear: true });
        springs.push({ a: idx(r, c + 1), b: idx(r + 1, c), rest: spacing * Math.SQRT2, shear: true });
      }
    }
  }
  return { nodes, springs };
}

export const SoftTissueWorkspace: React.FC = () => {
  const { rigState, setRigState, world, runBridgeCommands, startSim, notify } = useNiuEngine();
  const [windGust, setWindGust] = useState(false);
  const [showStrain, setShowStrain] = useState(true);
  const [showCage, setShowCage] = useState(true);
  const [busy, setBusy] = useState(false);
  const [leftWidth, setLeftWidth] = useState(244);
  const [rightWidth, setRightWidth] = useState(288);
  const [bottomHeight, setBottomHeight] = useState(144);
  const [telemetry, setTelemetry] = useState({ dispMm: 0, maxStrainPct: 0, energyMj: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef(buildLattice());
  const dragIdxRef = useRef<number>(-1);
  const pointerWorldRef = useRef({ x: 0, y: 0 });
  const rigRef = useRef(rigState);
  rigRef.current = rigState;
  const windRef = useRef(windGust);
  windRef.current = windGust;
  const cageRef = useRef(showCage);
  cageRef.current = showCage;
  const strainRef = useRef(showStrain);
  strainRef.current = showStrain;

  const resetLattice = () => {
    simRef.current = buildLattice();
    // Slight initial breathing drop so tissue feels alive immediately
    for (const n of simRef.current.nodes) {
      if (!n.pinned) n.vy = -0.35;
    }
  };

  const applyImpulse = (fx: number, fy: number) => {
    for (const n of simRef.current.nodes) {
      if (!n.pinned) {
        n.vx += fx;
        n.vy += fy;
      }
    }
  };

  const syncToCore = async () => {
    setBusy(true);
    try {
      const existing = world.entities.filter((e) => e.name.startsWith('soft_pt'));
      if (existing.length > 0) {
        await runBridgeCommands([`apply_editor_command delete_entity id=${existing.map((e) => e.id).join(',')}`]);
      }
      const t = world.terrain;
      const csM = Math.max(1, t.cellSizeM || 1);
      const cx = (t.originX + t.width * 0.45) * csM;
      const cz = (t.originZ + t.depth * 0.5) * csM;
      const gy = sampleTerrainHeight(t, cx, cz);
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const x = cx - 0.7 + i * 0.35;
        const dyn = i === 0 ? '' : ' dynamic=1';
        const res = await runBridgeCommands([
          `apply_editor_command spawn_entity kind=sphere name=soft_pt${i} x=${x.toFixed(2)} y=${(gy + 2.5).toFixed(2)} z=${cz.toFixed(2)}${dyn} overlap=1`,
        ]);
        const m = (res[0]?.output ?? '').match(/(\d+)\s*$/);
        if (res[0]?.ok && m) ids.push(m[1]);
      }
      const k = Math.max(0.05, rigState.softRigidity * 1.2);
      const linkCmds: string[] = [];
      for (let i = 0; i + 1 < ids.length; i++) {
        linkCmds.push(`apply_editor_command muscle_link a=${ids[i]} b=${ids[i + 1]} stiffness=${k.toFixed(3)}`);
      }
      if (linkCmds.length > 0) await runBridgeCommands(linkCmds);
      startSim();
      notify(`Synced ${ids.length} soft-tissue nodes to 3D core`, 'success');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const waveCanvas = waveCanvasRef.current;
    if (!canvas || !waveCanvas) return;
    const ctx = canvas.getContext('2d');
    const wCtx = waveCanvas.getContext('2d');
    if (!ctx || !wCtx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cr = canvas.getBoundingClientRect();
      if (cr.width > 10 && cr.height > 10) {
        canvas.width = Math.round(cr.width * dpr);
        canvas.height = Math.round(cr.height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const wr = waveCanvas.getBoundingClientRect();
      if (wr.width > 10 && wr.height > 10) {
        waveCanvas.width = Math.round(wr.width * dpr);
        waveCanvas.height = Math.round(wr.height * dpr);
        wCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    ro.observe(waveCanvas);

    // Give a gentle initial sway so motion is immediately obvious
    applyImpulse(0.9, -0.4);

    const waveHistory: number[] = Array(140).fill(0);
    let lastTel = 0;
    let raf = 0;

    const loop = (tMs: number) => {
      raf = requestAnimationFrame(loop);
      const { nodes, springs } = simRef.current;
      const rs = rigRef.current;
      const spec = TISSUE_PRESETS[rs.softTissuePreset] ?? TISSUE_PRESETS.muscle;
      const stiffness = rs.softTissuePreset === 'rigid' ? 950 : 90 + rs.softRigidity * 620;
      const damping = 0.015 + rs.softDamping * 0.085;
      const nodeMass = Math.max(0.15, rs.softMass * 0.35);
      const gravity = rs.softTissuePreset === 'rigid' ? 0 : -4.2;
      const subSteps = 4;
      const dt = 1 / 60 / subSteps;

      for (let s = 0; s < subSteps; s++) {
        const fx = new Float32Array(nodes.length);
        const fy = new Float32Array(nodes.length);
        for (let i = 0; i < nodes.length; i++) {
          fy[i] += gravity * nodeMass;
          if (windRef.current && !nodes[i].pinned) {
            fx[i] += (Math.sin(tMs * 0.004 + i * 0.5) * 0.9 + 1.1) * nodeMass * 2.2;
          }
          // Subtle squash restore keeps soft volume plump
          if (rs.softSquash > 0.01 && !nodes[i].pinned) {
            const dy = nodes[i].y - nodes[i].ry;
            fx[i] += Math.sign(nodes[i].rx) * Math.max(0, -dy) * rs.softSquash * 18;
          }
        }
        for (const sp of springs) {
          const a = nodes[sp.a];
          const b = nodes[sp.b];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1e-5;
          const ext = len - sp.rest;
          const k = sp.shear ? stiffness * 0.65 : stiffness;
          const nx = dx / len;
          const ny = dy / len;
          const f = k * ext;
          fx[sp.a] += nx * f;
          fy[sp.a] += ny * f;
          fx[sp.b] -= nx * f;
          fy[sp.b] -= ny * f;
        }
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          if (n.pinned) {
            n.x = n.rx;
            n.y = n.ry;
            n.vx = 0;
            n.vy = 0;
            continue;
          }
          if (dragIdxRef.current === i) {
            n.x = pointerWorldRef.current.x;
            n.y = pointerWorldRef.current.y;
            n.vx = 0;
            n.vy = 0;
            continue;
          }
          n.vx = (n.vx + (fx[i] / nodeMass) * dt) * (1 - damping);
          n.vy = (n.vy + (fy[i] / nodeMass) * dt) * (1 - damping);
          n.x += n.vx * dt;
          n.y += n.vy * dt;
          // Floor contact
          if (n.y < -0.58) {
            n.y = -0.58;
            n.vy *= -0.35;
          }
        }
      }

      const w = canvas.getBoundingClientRect().width || 600;
      const h = canvas.getBoundingClientRect().height || 360;
      const scale = Math.min(w, h) * 0.68;
      const toScreen = (wx: number, wy: number) => ({
        x: w / 2 + wx * scale,
        y: h * 0.44 - wy * scale,
      });

      // Background & subtle grid
      ctx.fillStyle = '#0A0E15';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#171E28';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 32) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 32) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
      }

      // Floor line
      const floorY = toScreen(0, -0.58).y;
      ctx.strokeStyle = '#2A3342';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(24, floorY); ctx.lineTo(w - 24, floorY); ctx.stroke();

      // Anchor bone bar along row 0
      const pL = toScreen(nodes[0].x - 0.1, nodes[0].y + 0.045);
      const pR = toScreen(nodes[COLS - 1].x + 0.1, nodes[COLS - 1].y + 0.045);
      ctx.fillStyle = '#4B5563';
      ctx.strokeStyle = '#7FB2E5';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(pL.x, pL.y - 8, pR.x - pL.x, 16, 4);
      ctx.fill();
      ctx.stroke();

      // Shaded anatomical tissue mesh cells
      for (let r = 0; r < ROWS - 1; r++) {
        for (let c = 0; c < COLS - 1; c++) {
          const a = toScreen(nodes[r * COLS + c].x, nodes[r * COLS + c].y);
          const b = toScreen(nodes[r * COLS + c + 1].x, nodes[r * COLS + c + 1].y);
          const d = toScreen(nodes[(r + 1) * COLS + c + 1].x, nodes[(r + 1) * COLS + c + 1].y);
          const e = toScreen(nodes[(r + 1) * COLS + c].x, nodes[(r + 1) * COLS + c].y);
          ctx.fillStyle = spec.fill;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.lineTo(d.x, d.y);
          ctx.lineTo(e.x, e.y);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Outer tissue contour
      ctx.strokeStyle = spec.stroke;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let c = 0; c < COLS; c++) {
        const p = toScreen(nodes[c].x, nodes[c].y);
        if (c === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      for (let r = 1; r < ROWS; r++) {
        const p = toScreen(nodes[r * COLS + COLS - 1].x, nodes[r * COLS + COLS - 1].y);
        ctx.lineTo(p.x, p.y);
      }
      for (let c = COLS - 2; c >= 0; c--) {
        const p = toScreen(nodes[(ROWS - 1) * COLS + c].x, nodes[(ROWS - 1) * COLS + c].y);
        ctx.lineTo(p.x, p.y);
      }
      for (let r = ROWS - 2; r >= 0; r--) {
        const p = toScreen(nodes[r * COLS].x, nodes[r * COLS].y);
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.stroke();

      // Internal spring cage & live strain heatmap
      let maxStrain = 0;
      for (const sp of springs) {
        const na = nodes[sp.a];
        const nb = nodes[sp.b];
        const len = Math.hypot(nb.x - na.x, nb.y - na.y);
        const strain = Math.abs(len / sp.rest - 1);
        if (strain > maxStrain) maxStrain = strain;
        if (!cageRef.current) continue;
        const pa = toScreen(na.x, na.y);
        const pb = toScreen(nb.x, nb.y);
        if (strainRef.current) {
          const sNorm = Math.min(1, strain * 4.5);
          const red = Math.round(80 + sNorm * 175);
          const grn = Math.round(200 - sNorm * 120);
          ctx.strokeStyle = `rgba(${red}, ${grn}, 110, ${sp.shear ? 0.42 : 0.85})`;
        } else {
          ctx.strokeStyle = sp.shear ? 'rgba(127, 178, 229, 0.28)' : 'rgba(158, 202, 255, 0.72)';
        }
        ctx.lineWidth = sp.shear ? 1 : 1.7;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }

      // Mass nodes
      nodes.forEach((n, i) => {
        const p = toScreen(n.x, n.y);
        ctx.fillStyle = n.pinned ? '#9ECAFF' : dragIdxRef.current === i ? '#FFFFFF' : spec.stroke;
        ctx.beginPath();
        ctx.arc(p.x, p.y, n.pinned ? 4.5 : 3.8, 0, Math.PI * 2);
        ctx.fill();
      });

      // Bottom displacement waveform
      const bottomCenter = nodes[(ROWS - 1) * COLS + Math.floor(COLS / 2)];
      const disp = bottomCenter.y - bottomCenter.ry;
      waveHistory.push(disp);
      if (waveHistory.length > 140) waveHistory.shift();

      const ww = waveCanvas.getBoundingClientRect().width || 600;
      const wh = waveCanvas.getBoundingClientRect().height || 90;
      wCtx.fillStyle = '#0A0E15';
      wCtx.fillRect(0, 0, ww, wh);
      wCtx.strokeStyle = '#2B3139';
      wCtx.beginPath(); wCtx.moveTo(0, wh / 2); wCtx.lineTo(ww, wh / 2); wCtx.stroke();
      wCtx.strokeStyle = spec.stroke;
      wCtx.lineWidth = 1.8;
      wCtx.beginPath();
      waveHistory.forEach((v, i) => {
        const px = (i / (waveHistory.length - 1)) * ww;
        const py = wh / 2 - v * wh * 1.1;
        if (i === 0) wCtx.moveTo(px, py); else wCtx.lineTo(px, py);
      });
      wCtx.stroke();

      if (tMs - lastTel > 120) {
        lastTel = tMs;
        let ke = 0;
        let avgDisp = 0;
        for (const n of nodes) {
          ke += 0.5 * nodeMass * (n.vx * n.vx + n.vy * n.vy);
          avgDisp += Math.hypot(n.x - n.rx, n.y - n.ry);
        }
        setTelemetry({
          dispMm: Math.round((avgDisp / nodes.length) * 1000),
          maxStrainPct: Math.round(maxStrain * 100),
          energyMj: Math.round(ke * 1000),
        });
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const pointerToWorld = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scale = Math.min(rect.width, rect.height) * 0.68;
    return {
      x: (e.clientX - rect.left - rect.width / 2) / scale,
      y: -(e.clientY - rect.top - rect.height * 0.44) / scale,
    };
  };

  const currentSpec = TISSUE_PRESETS[rigState.softTissuePreset] ?? TISSUE_PRESETS.muscle;

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
        {/* Left Dock: Tissue Presets */}
        <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Tissue Presets</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-2xs">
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
                      softSquash: p.squash,
                    }));
                    applyImpulse(0.6, -0.35);
                  }}
                  className={`text-left px-gutter-sm py-gutter-xs rounded-xs flex items-center justify-between font-body text-body-sm ${
                    active
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  <span className="truncate">{p.label}</span>
                  <span className="font-mono text-mono-xs text-primary shrink-0">{p.youngsKpa} kPa</span>
                </button>
              );
            })}
          </div>
          <div className="p-gutter-sm border-t border-outline-variant flex flex-col gap-gutter-xs">
            <button
              type="button"
              onClick={resetLattice}
              className="w-full px-gutter-sm py-1 rounded-xs bg-surface-container border border-outline-variant font-label text-label-sm text-on-surface hover:border-primary"
            >
              Reset Mesh
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void syncToCore()}
              className="w-full px-gutter-sm py-1 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110 disabled:opacity-50"
            >
              {busy ? 'Syncing…' : 'Sync to 3D Core'}
            </button>
          </div>
        </aside>

        <PanelResizeRail orientation="vertical" size={leftWidth} minSize={180} maxSize={380} onResize={setLeftWidth} />

        {/* Center: Live Soft-Tissue Canvas + Waveform */}
        <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden flex-1">
          <div className="h-9 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0">
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => applyImpulse(2.2, 0.9)}
                className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
              >
                Poke / Impulse
              </button>
              <button
                type="button"
                onClick={() => applyImpulse(0, -3.2)}
                className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant font-label text-label-sm text-on-surface hover:border-primary"
              >
                Drop Test
              </button>
              <button
                type="button"
                onClick={() => setWindGust((v) => !v)}
                className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                  windGust
                    ? 'bg-secondary-container border-primary/60 text-on-secondary-container'
                    : 'bg-surface-container border-outline-variant text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Wind: {windGust ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setShowCage((v) => !v)}
                className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                  showCage
                    ? 'bg-surface-container-highest border-primary/50 text-on-surface'
                    : 'bg-surface-container border-outline-variant text-on-surface-variant'
                }`}
              >
                Spring Mesh
              </button>
              <button
                type="button"
                onClick={() => setShowStrain((v) => !v)}
                className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                  showStrain
                    ? 'bg-surface-container-highest border-primary/50 text-on-surface'
                    : 'bg-surface-container border-outline-variant text-on-surface-variant'
                }`}
              >
                Strain Map
              </button>
            </div>
          </div>

          <div className="relative flex-1 min-h-0 bg-surface-container-lowest overflow-hidden">
            <canvas
              ref={canvasRef}
              onPointerDown={(e) => {
                const pt = pointerToWorld(e);
                pointerWorldRef.current = pt;
                let best = -1;
                let bestD = 0.25;
                simRef.current.nodes.forEach((n, i) => {
                  if (n.pinned) return;
                  const d = Math.hypot(n.x - pt.x, n.y - pt.y);
                  if (d < bestD) { bestD = d; best = i; }
                });
                dragIdxRef.current = best;
              }}
              onPointerMove={(e) => {
                if (dragIdxRef.current >= 0) {
                  pointerWorldRef.current = pointerToWorld(e);
                }
              }}
              onPointerUp={() => { dragIdxRef.current = -1; }}
              onPointerLeave={() => { dragIdxRef.current = -1; }}
              className="h-full w-full block cursor-grab active:cursor-grabbing"
            />
            <div className="pointer-events-none absolute bottom-2 left-2 font-mono text-mono-xs text-on-surface-variant bg-surface-dim/80 border border-outline-variant rounded-xs px-2 py-0.5">
              Drag any node to deform · {COLS}×{ROWS} mass-spring mesh
            </div>
          </div>

          <PanelResizeRail orientation="horizontal" invert value={bottomHeight} min={90} max={280} onChange={setBottomHeight} />

          <section className="bg-surface-container-low flex flex-col shrink-0" style={{ height: bottomHeight }}>
            <div className="px-gutter-sm py-1 bg-surface-container border-b border-outline-variant flex items-center justify-between">
              <span className="font-title text-title-sm text-on-surface">Displacement Waveform</span>
              <span className="font-mono text-mono-xs text-on-surface-variant">Vertical oscillation</span>
            </div>
            <div className="flex-1 min-h-0 p-gutter-xs">
              <canvas ref={waveCanvasRef} className="h-full w-full block rounded-xs border border-outline-variant bg-surface-container-lowest" />
            </div>
          </section>
        </main>

        <PanelResizeRail orientation="vertical" size={rightWidth} minSize={200} maxSize={420} onResize={setRightWidth} invert />

        {/* Right Dock: Tissue Properties */}
        <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
          <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between">
            <span className="font-headline text-headline-sm text-on-surface capitalize">{rigState.softTissuePreset}</span>
            <span className="font-mono text-mono-xs text-primary">{currentSpec.youngsKpa} kPa</span>
          </div>

          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
            Material Parameters
          </div>
          <div className="p-gutter-sm flex flex-col gap-gutter-sm border-b border-outline-variant font-body text-body-sm">
            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Rigidity (Stiffness)</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{Math.round(rigState.softRigidity * 100)}%</span>
              </span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={rigState.softRigidity}
                onChange={(e) => setRigState((r) => ({ ...r, softRigidity: Number(e.target.value) }))}
                className="accent-primary"
              />
            </label>

            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Damping</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{Math.round(rigState.softDamping * 100)}%</span>
              </span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={rigState.softDamping}
                onChange={(e) => setRigState((r) => ({ ...r, softDamping: Number(e.target.value) }))}
                className="accent-primary"
              />
            </label>

            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Mass</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{rigState.softMass.toFixed(1)} kg</span>
              </span>
              <input
                type="range"
                min={0.2}
                max={6}
                step={0.1}
                value={rigState.softMass}
                onChange={(e) => setRigState((r) => ({ ...r, softMass: Number(e.target.value) }))}
                className="accent-primary"
              />
            </label>

            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Volume Squash</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{Math.round(rigState.softSquash * 100)}%</span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={rigState.softSquash}
                onChange={(e) => setRigState((r) => ({ ...r, softSquash: Number(e.target.value) }))}
                className="accent-primary"
              />
            </label>
          </div>

          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
            Measurements
          </div>
          <div className="p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Avg Stretch</span>
              <span className="text-on-surface tabular-nums">{telemetry.dispMm} mm</span>
            </div>
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Peak Strain</span>
              <span className={`tabular-nums ${telemetry.maxStrainPct > 35 ? 'text-error' : 'text-success'}`}>{telemetry.maxStrainPct}%</span>
            </div>
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Kinetic Energy</span>
              <span className="text-primary tabular-nums">{telemetry.energyMj} mJ</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
