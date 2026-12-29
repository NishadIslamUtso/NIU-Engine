// @ts-nocheck
import React, { useEffect, useRef, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';

interface ParticleNode {
  id: string;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  color: string;
  kind: 'EMITTER' | 'SOLVER' | 'OUTPUT' | 'REROUTE';
}

const INITIAL_PARTICLE_NODES: ParticleNode[] = [
  { id: 'emit', title: 'CoastalSprayEmitter', subtitle: 'Rate: 120 grains/s', x: 32, y: 48, color: '#9ECAFF', kind: 'EMITTER' },
  { id: 'dem', title: 'ChronoDEM_Granular', subtitle: 'Hertz-Mindlin repose 32°', x: 32, y: 164, color: '#7FB2E5', kind: 'SOLVER' },
  { id: 'fsi', title: 'ChronoFSI_Solver', subtitle: 'Saline drag + Archimedes', x: 280, y: 80, color: '#63B85A', kind: 'SOLVER' },
  { id: 'render', title: 'GPU_PointRenderer', subtitle: 'Lit WebGL2 Preview', x: 520, y: 120, color: '#98CBFF', kind: 'OUTPUT' },
];

const INITIAL_EDGES: Array<[string, string]> = [
  ['emit', 'fsi'],
  ['dem', 'fsi'],
  ['fsi', 'render'],
];

export const ParticlesWorkspace: React.FC = () => {
  const { settings, simTick, particleSync, setParticleSync, setParticleEmitLive, runtimeMetrics, notify, runBridgeCommands, startSim, bridgeStatus } =
    useNiuEngine();
  const [nodes, setNodes] = useState<ParticleNode[]>(() => {
    try {
      const raw = localStorage.getItem('niu-particle-graph-v1');
      if (raw) {
        const p = JSON.parse(raw);
        if (Array.isArray(p.nodes) && p.nodes.length) return p.nodes;
      }
    } catch {
      /* fresh graph */
    }
    return INITIAL_PARTICLE_NODES;
  });
  const [edges, setEdges] = useState<Array<[string, string]>>(() => {
    try {
      const raw = localStorage.getItem('niu-particle-graph-v1');
      if (raw) {
        const p = JSON.parse(raw);
        if (Array.isArray(p.edges)) return p.edges;
      }
    } catch {
      /* fresh graph */
    }
    return INITIAL_EDGES;
  });
  // Graph persists locally (editor document); emission spawns real core grains.
  useEffect(() => {
    try {
      localStorage.setItem('niu-particle-graph-v1', JSON.stringify({ nodes, edges }));
    } catch {
      /* storage unavailable */
    }
  }, [nodes, edges]);
  const [wireFromId, setWireFromId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState('fsi');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [compiled, setCompiled] = useState(false);
  // Compiled emission profile: Compile snapshots emitter+rate+repose;
  // emission and the 2D preview consume ONLY this profile (graph edits
  // invalidate it until recompile).
  const [profile, setProfile] = useState<{ emitterId: string; rate: number; repose: number } | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  useEffect(() => {
    setCompiled(false);
    setProfile(null);
  }, [nodes, edges]);
  const [nodeFilter, setNodeFilter] = useState('');
  const [leftWidth, setLeftWidth] = useState(236);
  const [rightWidth, setRightWidth] = useState(292);
  const [bottomHeight, setBottomHeight] = useState(176);

  const deleteNode = (id: string) => {
    const target = nodes.find((n) => n.id === id);
    if (!target) return;
    if (target.kind === 'OUTPUT' && nodes.filter((n) => n.kind === 'OUTPUT').length <= 1) {
      notify('Cannot delete the last OUTPUT node', 'warn');
      return;
    }
    const remaining = nodes.filter((n) => n.id !== id);
    setNodes(remaining);
    setEdges((prev) => prev.filter(([a, b]) => a !== id && b !== id));
    if (wireFromId === id) setWireFromId(null);
    if (selectedNodeId === id) {
      setSelectedNodeId(remaining[0]?.id ?? '');
    }
    setCompiled(false);
    setProfile(null);
    notify(`Removed node "${target.title}"`, 'info');
  };

  const resetGraph = () => {
    setNodes(INITIAL_PARTICLE_NODES);
    setEdges(INITIAL_EDGES);
    setWireFromId(null);
    setSelectedNodeId('fsi');
    setCompiled(false);
    setProfile(null);
    notify('Particle graph reset to defaults', 'info');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const sel = nodes.find((n) => n.id === selectedNodeId);
        if (sel && !(sel.kind === 'OUTPUT' && nodes.filter((n) => n.kind === 'OUTPUT').length <= 1)) {
          e.preventDefault();
          deleteNode(sel.id);
        }
      } else if (e.key === 'Escape' && wireFromId) {
        setWireFromId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nodes, selectedNodeId, wireFromId]);

  const addRerouteNode = () => {
    const id = `reroute_${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      { id, title: 'Reroute', subtitle: 'wire bend', x: 250 + (prev.length % 5) * 24, y: 90 + (prev.length % 4) * 30, color: '#717781', kind: 'REROUTE' },
    ]);
    setSelectedNodeId(id);
    notify('Reroute node added — wire into its left port, out of its right port', 'success');
  };
  const dragOffset = useRef({ dx: 0, dy: 0 });
  const previewRef = useRef<HTMLCanvasElement | null>(null);

  const rateRef = useRef(particleSync.spawnRate);
  rateRef.current = particleSync.spawnRate;
  const viscRef = useRef(particleSync.viscosity);
  viscRef.current = particleSync.viscosity;
  const reposeRef = useRef(particleSync.reposeAngle);
  reposeRef.current = particleSync.reposeAngle;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const emittedIdsRef = useRef<string[]>([]);

  // Hoist live emission state to useNiuEngine so emitting continues when switching to the 3D viewport!
  useEffect(() => {
    setParticleEmitLive(Boolean(particleSync.enabled));
  }, [particleSync.enabled, setParticleEmitLive]);

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const particles: Array<{ x: number; y: number; vx: number; vy: number; color: string }> = [];
    let raf = 0;

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const prof = profileRef.current;
      const emitterNode =
        nodesRef.current.find((n) => n.id === prof?.emitterId) ??
        nodesRef.current.find((n) => n.kind === 'EMITTER');
      // Preview origin follows the compiled emitter's graph position
      // (same mapping as live emission), so moving the emitter node
      // visibly moves both previews after recompiling.
      const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
      const originX = emitterNode
        ? ((clampN((emitterNode.x - 270) / 200, -1.2, 1.2) + 1.4) / 2.8) * canvas.width
        : canvas.width * 0.5;
      const countToAdd = prof ? Math.max(1, Math.round(prof.rate / 45)) : 0;
      const pSize = prof ? 2 + (prof.repose / 180) * 10 : 3;
      for (let i = 0; i < countToAdd && particles.length < 280; i++) {
        const isFluid = i % 2 === 0;
        particles.push({
          x: originX + (Math.random() - 0.5) * 60,
          y: 16,
          vx: (Math.random() - 0.5) * 2.2,
          vy: Math.random() * 1.4,
          color: isFluid ? '#9ECAFF' : '#CBB88D',
        });
      }

      ctx.fillStyle = '#0A0E15';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = 'rgba(32, 85, 121, 0.35)';
      ctx.fillRect(0, canvas.height * 0.65, canvas.width, canvas.height * 0.35);

      const drag = 1 - viscRef.current * 0.08;
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.vy += 0.12;
        if (p.y > canvas.height * 0.65) {
          p.vx *= drag;
          p.vy *= 0.85;
        }
        p.x += p.vx;
        p.y += p.vy;
        if (p.y >= canvas.height - 6) {
          p.y = canvas.height - 6;
          p.vy *= -0.35;
          p.vx *= 0.82;
        }
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, pSize, pSize);
      }
      if (particles.length > 260) particles.splice(0, 20);
      if (!prof) {
        ctx.fillStyle = 'rgba(158,154,169,0.9)';
        ctx.font = '12px monospace';
        ctx.fillText('press Compile Graph — preview follows the compiled profile', 12, 20);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const activeNode = nodes.find((n) => n.id === selectedNodeId) ?? nodes[2] ?? nodes[0];

  const toggleEdge = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    setEdges((prev) => {
      const exists = prev.some(([a, b]) => a === fromId && b === toId);
      if (exists) return prev.filter(([a, b]) => !(a === fromId && b === toId));
      return [...prev, [fromId, toId]];
    });
  };

  const compileGraph = (): boolean => {
    const reasons: string[] = [];
    if (!nodes.some((n) => n.kind === 'EMITTER')) reasons.push('no emitter node');
    if (!nodes.some((n) => n.kind === 'SOLVER')) reasons.push('no solver node');
    if (!nodes.some((n) => n.kind === 'OUTPUT')) reasons.push('no output node');
    const ids = new Set(nodes.map((n) => n.id));
    if (edges.some(([a, b]) => !ids.has(a) || !ids.has(b))) reasons.push('edge references a missing node');
    const adj = new Map<string, string[]>();
    edges.forEach(([a, b]) => adj.set(a, [...(adj.get(a) ?? []), b]));
    const visitState = new Map<string, number>();
    let cyclic = false;
    const visit = (id: string): void => {
      if (cyclic) return;
      const s = visitState.get(id) ?? 0;
      if (s === 1) {
        cyclic = true;
        return;
      }
      if (s === 2) return;
      visitState.set(id, 1);
      (adj.get(id) ?? []).forEach(visit);
      visitState.set(id, 2);
    };
    nodes.forEach((n) => visit(n.id));
    if (cyclic) reasons.push('graph contains a cycle');
    if (reasons.length > 0) {
      setCompiled(false);
      setProfile(null);
      notify(`Graph invalid: ${reasons.join(', ')}`, 'warn');
      return false;
    }
    const emitter = nodes.find((n) => n.kind === 'EMITTER')!;
    setCompiled(true);
    setProfile({ emitterId: emitter.id, rate: particleSync.spawnRate, repose: particleSync.reposeAngle });
    notify(`Compiled emission profile (emitter=${emitter.title}, rate=${particleSync.spawnRate}/s, repose=${particleSync.reposeAngle}°) — emission + preview now follow it`, 'success');
    return true;
  };

  const addSimNode = (title: string, kind: ParticleNode['kind'], color: string) => {
    const id = `p_${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      {
        id,
        title,
        subtitle: 'Added solver node',
        x: 180 + (prev.length % 3) * 40,
        y: 220,
        color,
        kind,
      },
    ]);
    if (kind !== 'OUTPUT') {
      setEdges((prev) => [...prev, [id, kind === 'EMITTER' ? 'fsi' : 'render']]);
    }
    setSelectedNodeId(id);
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
        {/* Left Dock: Simulation Nodes & Presets */}
        <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between gap-gutter-xs">
            <span className="font-title text-title-sm text-on-surface">Simulation Nodes</span>
            <input value={nodeFilter} onChange={(e) => setNodeFilter(e.target.value)} placeholder="Search nodes…" className="w-28 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface placeholder:text-on-surface-variant" />
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-xs font-mono text-mono-sm">
          {([
            { group: 'Emitters', items: [
              { label: 'CoastalSprayEmitter', kind: 'EMITTER', color: '#9ECAFF', cls: 'text-on-surface' },
              { label: 'GranularSandPour', kind: 'EMITTER', color: '#7FB2E5', cls: 'text-on-surface' },
              { label: 'CanteraSmokePlume', kind: 'EMITTER', color: '#FF897D', cls: 'text-on-surface' },
            ] },
            { group: 'Forces & Solvers', items: [
              { label: 'CoastalWindField', kind: 'SOLVER', color: '#7FB2E5', cls: 'text-tertiary' },
              { label: 'ChronoFSI_Solver', kind: 'SOLVER', color: '#63B85A', cls: 'text-success' },
            ] },
          ] as const).map((g) => {
            const items = g.items.filter((n) => n.label.toLowerCase().includes(nodeFilter.toLowerCase()));
            if (!items.length) return null;
            return (
              <React.Fragment key={g.group}>
                <div className="text-mono-xs text-on-surface-variant uppercase tracking-wider px-1">{g.group}</div>
                {items.map((n) => (
                  <button key={n.label} type="button" onClick={() => addSimNode(n.label, n.kind, n.color)} className={`text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary ${n.cls}`}>
                    + {n.label}
                  </button>
                ))}
              </React.Fragment>
            );
          })}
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

      {/* Center: Toolbar + Node Graph + Live Particle Preview Drawer */}
      <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden flex-1">
        <div className="h-8 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0 overflow-hidden font-mono text-mono-sm">
          <div className="flex shrink-0 items-center gap-gutter-xs">
            <button
              type="button"
              onClick={compileGraph}
              className="whitespace-nowrap shrink-0 px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              Compile Graph
            </button>
            <button
              type="button"
              onClick={() => {
                if (!particleSync.enabled && !profile) {
                  if (!compileGraph()) return;
                }
                setParticleSync((p) => ({ ...p, enabled: !p.enabled }));
              }}
              className={`whitespace-nowrap shrink-0 px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                particleSync.enabled
                  ? 'bg-secondary-container border-primary/50 text-on-secondary-container'
                  : 'bg-surface-container border-outline-variant text-on-surface-variant'
              }`}
            >
              Emit in 3D Scene: {particleSync.enabled ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              disabled={!activeNode || (activeNode.kind === 'OUTPUT' && nodes.filter((n) => n.kind === 'OUTPUT').length <= 1)}
              onClick={() => activeNode && deleteNode(activeNode.id)}
              title="Delete selected node (Delete / Backspace)"
              className="whitespace-nowrap shrink-0 px-gutter-xs py-0.5 rounded-xs border border-outline-variant bg-surface-container font-label text-label-sm text-error hover:border-error disabled:opacity-35"
            >
              Delete Node
            </button>
            <button
              type="button"
              onClick={resetGraph}
              title="Reset particle graph to default nodes"
              className="whitespace-nowrap shrink-0 px-gutter-xs py-0.5 rounded-xs border border-outline-variant bg-surface-container font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Reset
            </button>
            <span className="whitespace-nowrap shrink-0 text-primary">
              {settings.granularBackend} · Tick {simTick}
            </span>
          </div>
          <span
            className="min-w-0 truncate text-right text-success"
            title={
              compiled && profile
                ? `Compiled profile · emitter=${profile.emitterId} · rate=${profile.rate}/s · repose=${profile.repose}° · ${nodes.length} nodes · ${edges.length} links (recompile after slider/graph edits)`
                : `Not compiled · ${nodes.length} nodes · ${edges.length} links — press Compile Graph (emission gated on it)`
            }
          >
            {compiled && profile
              ? `Compiled · ${profile.emitterId} · ${profile.rate}/s · ${profile.repose}° · ${nodes.length}N/${edges.length}L`
              : `Not compiled · ${nodes.length}N/${edges.length}L`}
          </span>
        </div>

        <div
          className="relative flex-1 min-h-0 bg-surface-container-lowest overflow-hidden"
          style={{
            backgroundImage: 'radial-gradient(#2B3139 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
          onPointerMove={(e) => {
            if (!draggingId) return;
            const rect = e.currentTarget.getBoundingClientRect();
            setNodes((prev) =>
              prev.map((n) =>
                n.id === draggingId
                  ? {
                      ...n,
                      x: Math.max(10, e.clientX - rect.left - dragOffset.current.dx),
                      y: Math.max(10, e.clientY - rect.top - dragOffset.current.dy),
                    }
                  : n
              )
            );
          }}
          onPointerUp={() => setDraggingId(null)}
        >
          <svg className="absolute inset-0 h-full w-full">
            {edges.map(([aId, bId]) => {
              const a = nodes.find((n) => n.id === aId);
              const b = nodes.find((n) => n.id === bId);
              if (!a || !b) return null;
              const x1 = a.x + (a.kind === 'REROUTE' ? 40 : 200);
              const y1 = a.y + (a.kind === 'REROUTE' ? 20 : 34);
              const x2 = b.x;
              const y2 = b.y + (b.kind === 'REROUTE' ? 20 : 34);
              const cx = (x1 + x2) / 2;
              return (
                <path
                  key={`${aId}_${bId}`}
                  d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={a.color}
                  strokeWidth={2.5}
                  strokeOpacity={0.8}
                  className="cursor-pointer hover:stroke-error"
                  onClick={() => toggleEdge(aId, bId)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    const rect = e.currentTarget.ownerSVGElement?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
                    const id = `reroute_${Date.now()}`;
                    const nx = Math.max(0, e.clientX - rect.left - 20);
                    const ny = Math.max(0, e.clientY - rect.top - 20);
                    setNodes((prev) => [...prev, { id, title: 'Reroute', subtitle: 'wire bend', x: nx, y: ny, color: '#717781', kind: 'REROUTE' }]);
                    setEdges((prev) => [...prev.filter(([x, y]) => !(x === aId && y === bId)), [aId, id], [id, bId]]);
                    notify('Wire split through reroute node', 'success');
                  }}
                >
                  <title>Click wire to disconnect {aId} → {bId} · Right-click to split via reroute</title>
                </path>
              );
            })}
          </svg>

          {nodes.map((n) => (n.kind === 'REROUTE' ? (
            <div
              key={n.id}
              onPointerDown={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                dragOffset.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                setSelectedNodeId(n.id);
                setDraggingId(n.id);
              }}
              style={{ left: n.x, top: n.y }}
              title="Reroute — drag to bend wires"
              className={`absolute flex h-10 w-10 cursor-grab items-center justify-center rounded-full border-2 bg-surface-container-high active:cursor-grabbing ${selectedNodeId === n.id ? 'border-primary' : 'border-outline-variant'}`}
            >
              <button
                type="button"
                title="Reroute input"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (wireFromId && wireFromId !== n.id) {
                    toggleEdge(wireFromId, n.id);
                    setWireFromId(null);
                  }
                }}
                className={`absolute -left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border ${wireFromId && wireFromId !== n.id ? 'border-primary bg-primary animate-pulse' : 'border-outline bg-surface-container-highest hover:border-primary'}`}
              />
              <button
                type="button"
                title="Reroute output"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setWireFromId((cur) => (cur === n.id ? null : n.id));
                }}
                className={`absolute -right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border ${wireFromId === n.id ? 'border-tertiary bg-tertiary' : 'border-outline bg-surface-container-highest hover:border-primary'}`}
              />
              <button
                type="button"
                title="Delete reroute node"
                aria-label="Delete reroute node"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  deleteNode(n.id);
                }}
                className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-outline-variant bg-surface-container-lowest text-[10px] leading-none text-on-surface-variant hover:border-error hover:text-error"
              >
                ×
              </button>
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: n.color }} />
            </div>
          ) : (
            <div
              key={n.id}
              onPointerDown={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                dragOffset.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                setSelectedNodeId(n.id);
                setDraggingId(n.id);
              }}
              style={{ left: n.x, top: n.y }}
              className={`absolute w-[200px] cursor-grab rounded-xs border bg-surface-container ${
                selectedNodeId === n.id ? 'border-primary' : 'border-outline-variant'
              }`}
            >
              {n.kind !== 'EMITTER' && (
                <button
                  type="button"
                  title="Connect wire to this input port"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (wireFromId && wireFromId !== n.id) {
                      toggleEdge(wireFromId, n.id);
                      setWireFromId(null);
                    }
                  }}
                  className={`absolute -left-2 top-[28px] h-3.5 w-3.5 rounded-full border ${
                    wireFromId && wireFromId !== n.id
                      ? 'border-primary bg-primary animate-pulse'
                      : 'border-outline bg-surface-container-highest hover:border-primary'
                  }`}
                />
              )}
              {n.kind !== 'OUTPUT' && (
                <button
                  type="button"
                  title="Start wire from this output port"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setWireFromId((cur) => (cur === n.id ? null : n.id));
                  }}
                  className={`absolute -right-2 top-[28px] h-3.5 w-3.5 rounded-full border ${
                    wireFromId === n.id
                      ? 'border-tertiary bg-tertiary'
                      : 'border-outline bg-surface-container-highest hover:border-primary'
                  }`}
                />
              )}
              <div
                style={{ borderTopColor: n.color }}
                className="flex items-center justify-between gap-1 border-t-2 px-2.5 py-1 font-title text-title-sm text-on-surface"
              >
                <span className="truncate">{n.title}</span>
                {!(n.kind === 'OUTPUT' && nodes.filter((x) => x.kind === 'OUTPUT').length <= 1) && (
                  <button
                    type="button"
                    title={`Delete ${n.title}`}
                    aria-label={`Delete ${n.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteNode(n.id);
                    }}
                    className="shrink-0 rounded-xs px-1 text-mono-sm leading-none text-on-surface-variant hover:bg-surface-container-high hover:text-error"
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="border-t border-outline-variant bg-surface-container-low px-2.5 py-1 font-mono text-mono-xs text-on-surface-variant">
                {n.subtitle}
              </div>
            </div>
          )))}

          <div className="absolute top-gutter-sm left-gutter-sm flex items-center gap-gutter-xs px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant font-mono text-mono-sm text-on-surface">
            <button type="button" onClick={addRerouteNode} title="Insert a reroute point (wire bend)" className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">+ Reroute</button>
            <span className="pointer-events-none">
              {wireFromId
                ? `Wiring from ${wireFromId} — Click target input port (○)`
                : 'Graph: coastal_wave_spray.niugraph · Click port ● → ○ to Wire · Drag to Move · Right-click wire to split'}
            </span>
          </div>
        </div>

        <PanelResizeRail orientation="horizontal" invert value={bottomHeight} min={90} max={420} onChange={setBottomHeight} />

        <section className="bg-surface-container-low flex flex-col shrink-0 font-mono text-mono-sm" style={{ height: bottomHeight }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">
              Live Graph Output Preview (2D rate preview — emission itself is live in the core)
            </span>
            <span className="text-primary tabular-nums">
              {particleSync.spawnRate} grains/s · Repose {particleSync.reposeAngle}°
            </span>
          </div>
          <div className="flex-1 min-h-0 p-gutter-xs">
            <canvas
              ref={previewRef}
              width={640}
              height={130}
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

      {/* Right Dock: Node & Solver Inspector */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
        <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between">
          <span className="font-headline text-headline-sm text-on-surface truncate">
            {activeNode?.title}
          </span>
          <span className="font-mono text-mono-sm text-success shrink-0">{activeNode?.kind}</span>
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Node Parameters
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
          <div className="flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">
              Emit Rate (grains/s)
            </span>
            <span className="text-primary tabular-nums">{particleSync.spawnRate} /s</span>
          </div>
          <input
            type="range"
            min={20}
            max={300}
            value={particleSync.spawnRate}
            onChange={(e) =>
              setParticleSync((p) => ({ ...p, spawnRate: Number(e.target.value) }))
            }
            className="w-full"
          />

          <div className="flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">
              Viscosity / Drag (2D preview)
            </span>
            <span className="text-on-surface tabular-nums">
              {particleSync.viscosity.toFixed(2)} (preview)
            </span>
          </div>
          <input
            type="range"
            min={0.05}
            max={0.95}
            step={0.05}
            value={particleSync.viscosity}
            onChange={(e) =>
              setParticleSync((p) => ({ ...p, viscosity: Number(e.target.value) }))
            }
            className="w-full"
          />

          <div className="flex items-center justify-between pt-1">
            <span className="font-body text-body-sm text-on-surface-variant">
              Spawn Cone Angle (°)
            </span>
            <input
              type="number"
              value={particleSync.reposeAngle}
              onChange={(e) =>
                setParticleSync((p) => ({ ...p, reposeAngle: Number(e.target.value) }))
              }
              className="w-20 bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-right text-on-surface tabular-nums"
            />
          </div>
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Conservation &amp; Budget
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Backend</span>
            <span className="text-success">{settings.granularBackend}</span>
          </div>
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Mass Drift Δm</span>
            <span className="text-success tabular-nums">
              {runtimeMetrics.conservationDeltaKg.toFixed(6)} kg
            </span>
          </div>
        </div>
      </aside>
      </div>
    </div>
  );
};
