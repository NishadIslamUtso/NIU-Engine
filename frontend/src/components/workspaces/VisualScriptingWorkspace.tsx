// @ts-nocheck
/** Visual Scripting Workspace Component
 *  Docked 3-column resizable node-graph editor for visual scripting.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import {
  VisualScriptGraph,
  VisualScriptVariable,
  canConnect,
} from '../../utils/visualScripting';
import {
  VISUAL_SCRIPT_STDLIB,
  getNodeDefinition,
  createNodeFromDefinition,
  validateGraph,
} from '../../utils/visualScriptingStdlib';
import { createExecutor, VisualScriptExecutor } from '../../utils/visualScriptingExecutor';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';

interface VisualScriptingWorkspaceProps {
  onClose?: () => void;
}

const NODE_CATEGORIES = [
  { id: 'event', name: 'Events', color: '#E06C75' },
  { id: 'flow', name: 'Flow', color: '#4ECDC4' },
  { id: 'data', name: 'Data', color: '#61AFEF' },
  { id: 'action', name: 'Actions', color: '#98C379' },
  { id: 'subgraph', name: 'Sub-Graphs', color: '#9370DB' },
  { id: 'script', name: 'Scripts', color: '#C678DD' },
];

const NODE_WIDTH = 196;

function portOffsetY(node: any, portId: string, isOutput: boolean): number {
  const headerH = 28;
  const rowH = 20;
  const ports = isOutput ? node.outputs : node.inputs;
  const execPorts = ports.filter((p: any) => p.type === 'exec');
  const dataPorts = ports.filter((p: any) => p.type !== 'exec');
  const ordered = isOutput ? [...dataPorts, ...execPorts] : [...execPorts, ...dataPorts];
  const idx = Math.max(0, ordered.findIndex((p: any) => p.id === portId));
  return headerH + 14 + idx * rowH;
}

function canConnectPortTypes(fromPort: any, toPort: any): boolean {
  if (!fromPort || !toPort) return false;
  if (typeof canConnect === 'function') return Boolean(canConnect(fromPort.type, toPort.type));
  return fromPort.type === toPort.type || fromPort.type === 'any' || toPort.type === 'any';
}

export const VisualScriptingWorkspace: React.FC<VisualScriptingWorkspaceProps> = ({ onClose }) => {
  const { notify, executeCliCommand, stepSimTicks, visualScriptGraph, setVisualScriptGraph } = useNiuEngine();
  const [graph, setGraph] = useState<VisualScriptGraph>(() => {
    if (visualScriptGraph && typeof visualScriptGraph === 'object') {
      return visualScriptGraph as VisualScriptGraph;
    }
    const g = createDefaultGraph();
    if (!g.nodes || g.nodes.length === 0) {
      const tickDef = getNodeDefinition('on_tick') ?? VISUAL_SCRIPT_STDLIB.find((d) => d.category === 'event');
      const randDef = getNodeDefinition('random') ?? VISUAL_SCRIPT_STDLIB.find((d) => d.category === 'data');
      const logDef = getNodeDefinition('log') ?? VISUAL_SCRIPT_STDLIB.find((d) => d.category === 'action');
      const nodes: any[] = [];
      const edges: any[] = [];
      if (tickDef) {
        const n1 = createNodeFromDefinition(tickDef, { x: 80, y: 120 });
        nodes.push(n1);
        g.entryPoints = [n1.id];
        if (logDef) {
          const n2 = createNodeFromDefinition(logDef, { x: 360, y: 120 });
          nodes.push(n2);
          const outExec = n1.outputs.find((p: any) => p.type === 'exec');
          const inExec = n2.inputs.find((p: any) => p.type === 'exec');
          if (outExec && inExec) {
            edges.push({ id: `e_init_1`, fromNodeId: n1.id, fromPortId: outExec.id, toNodeId: n2.id, toPortId: inExec.id });
          }
        }
      }
      if (randDef) nodes.push(createNodeFromDefinition(randDef, { x: 180, y: 270 }));
      g.nodes = nodes;
      g.edges = edges;
    }
    return g;
  });
  useEffect(() => {
    setVisualScriptGraph(graph);
  }, [graph, setVisualScriptGraph]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 40, y: 40 });
  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [dragNode, setDragNode] = useState<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [connecting, setConnecting] = useState<{ nodeId: string; portId: string; isOutput: boolean } | null>(null);
  const [mouseWorld, setMouseWorld] = useState<{ x: number; y: number } | null>(null);

  // Docked layout panels + sizes
  const [leftWidth, setLeftWidth] = useState(236);
  const [rightWidth, setRightWidth] = useState(272);
  const [varsHeight, setVarsHeight] = useState(260);
  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);

  const [executor, setExecutor] = useState<VisualScriptExecutor | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [breakpoints, setBreakpoints] = useState<Set<string>>(new Set());
  const [watches, setWatches] = useState<string[]>([]);
  const [executingNodeId, setExecutingNodeId] = useState<string | null>(null);
  const [execLogs, setExecLogs] = useState<string[]>([]);
  const canvasRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const exec = createExecutor(graph, {
      onNodeExecute: (nodeId) => {
        setExecutingNodeId(nodeId);
        setTimeout(() => setExecutingNodeId((prev) => (prev === nodeId ? null : prev)), 180);
      },
      onVariableChange: () => {},
      onLog: (message, level) => {
        setExecLogs((prev) => [`[${level}] ${message}`, ...prev.slice(0, 49)]);
      },
      onAction: async (action, params) => {
        if (action === 'command' && params?.command) {
          const r = executeCliCommand(String(params.command));
          setExecLogs((prev) => [`[action] ${params.command} -> ${r.ok ? 'ok' : r.output}`, ...prev.slice(0, 49)]);
          return r;
        }
        if (action === 'step' || action === 'tick') {
          const n = Math.max(1, Math.min(20, Number(params?.ticks ?? 1)));
          stepSimTicks(n);
          setExecLogs((prev) => [`[action] stepped +${n} tick(s)`, ...prev.slice(0, 49)]);
          return { ok: true, ticks: n };
        }
        if (action === 'notify' && params?.message) {
          notify(String(params.message), 'info');
          return { ok: true };
        }
        const r = executeCliCommand(`${action} ${params ? JSON.stringify(params) : ''}`.trim());
        setExecLogs((prev) => [`[action] ${action} -> ${r.ok ? 'ok' : 'logged'}`, ...prev.slice(0, 49)]);
        return r;
      },
    });
    setExecutor(exec);
  }, [graph, executeCliCommand, stepSimTicks, notify]);

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom]
  );

  const addNode = useCallback((type: string, position?: { x: number; y: number }) => {
    const def = getNodeDefinition(type);
    if (!def) return;
    const pos = position ?? {
      x: Math.round((-pan.x + 180 + (graph.nodes.length % 4) * 36) / zoom),
      y: Math.round((-pan.y + 100 + (graph.nodes.length % 5) * 32) / zoom),
    };
    const newNode = createNodeFromDefinition(def, pos);
    setGraph((g) => ({
      ...g,
      nodes: [...g.nodes, newNode],
      entryPoints: def.category === 'event' ? [...(g.entryPoints ?? []), newNode.id] : (g.entryPoints ?? []),
    }));
    setSelectedNodeId(newNode.id);
  }, [pan, zoom, graph.nodes.length]);

  const deleteNode = useCallback((nodeId: string) => {
    setGraph((g) => ({
      ...g,
      nodes: g.nodes.filter((n) => n.id !== nodeId),
      edges: g.edges.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId),
    }));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  }, [selectedNodeId]);

  const deleteEdge = useCallback((edgeId: string) => {
    setGraph((g) => ({
      ...g,
      edges: g.edges.filter((e) => e.id !== edgeId),
    }));
    if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
  }, [selectedEdgeId]);

  const completeConnection = useCallback((targetNodeId: string, targetPortId: string, targetIsOutput: boolean) => {
    if (!connecting) return;
    if (connecting.nodeId === targetNodeId || connecting.isOutput === targetIsOutput) {
      setConnecting(null);
      return;
    }
    const fromNodeId = connecting.isOutput ? connecting.nodeId : targetNodeId;
    const fromPortId = connecting.isOutput ? connecting.portId : targetPortId;
    const toNodeId = connecting.isOutput ? targetNodeId : connecting.nodeId;
    const toPortId = connecting.isOutput ? targetPortId : connecting.portId;
    const fromNode = graph.nodes.find((n) => n.id === fromNodeId);
    const toNode = graph.nodes.find((n) => n.id === toNodeId);
    const fromPort = fromNode?.outputs.find((p) => p.id === fromPortId);
    const toPort = toNode?.inputs.find((p) => p.id === toPortId);
    if (!canConnectPortTypes(fromPort, toPort)) {
      notify(`Cannot connect ${fromPort?.type ?? '?'} → ${toPort?.type ?? '?'}`, 'warn');
      setConnecting(null);
      return;
    }
    setGraph((g) => {
      if (g.edges.some((e) => e.fromNodeId === fromNodeId && e.fromPortId === fromPortId && e.toNodeId === toNodeId && e.toPortId === toPortId)) {
        return g;
      }
      return {
        ...g,
        edges: [
          ...g.edges,
          {
            id: `edge_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            fromNodeId,
            fromPortId,
            toNodeId,
            toPortId,
          },
        ],
      };
    });
    setConnecting(null);
  }, [connecting, graph.nodes, notify]);

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 1 || (e.button === 0 && (e.altKey || e.target === e.currentTarget || (e.target as HTMLElement).dataset?.bg === '1'))) {
      setIsPanning(true);
      setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
      if (connecting) setConnecting(null);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isPanning) {
      setPan({ x: e.clientX - panStart.x, y: e.clientY - panStart.y });
      return;
    }
    if (dragNode) {
      const dx = (e.clientX - dragNode.startX) / zoom;
      const dy = (e.clientY - dragNode.startY) / zoom;
      setGraph((g) => ({
        ...g,
        nodes: g.nodes.map((n) =>
          n.id === dragNode.id
            ? { ...n, position: { x: Math.round(dragNode.origX + dx), y: Math.round(dragNode.origY + dy) } }
            : n
        ),
      }));
      return;
    }
    if (connecting) {
      setMouseWorld(toWorld(e.clientX, e.clientY));
    }
  };

  const handleCanvasMouseUp = () => {
    setIsPanning(false);
    setDragNode(null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    setZoom((z) => Math.max(0.35, Math.min(2.5, z * factor)));
  };

  const addVariable = () => {
    const newVar: VisualScriptVariable = {
      id: `var_${Date.now()}`,
      name: `var_${graph.variables.length + 1}`,
      type: 'float',
      defaultValue: 0,
      isPublic: true,
    };
    setGraph((g) => ({ ...g, variables: [...g.variables, newVar] }));
  };

  const removeVariable = (varId: string) => {
    setGraph((g) => ({ ...g, variables: g.variables.filter((v) => v.id !== varId) }));
  };

  const updateVariable = (varId: string, updates: Partial<VisualScriptVariable>) => {
    setGraph((g) => ({
      ...g,
      variables: g.variables.map((v) => (v.id === varId ? { ...v, ...updates } : v)),
    }));
  };

  const toggleBreakpoint = (nodeId: string) => {
    setBreakpoints((b) => {
      const next = new Set(b);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      if (executor) executor.setBreakpoint(nodeId, next.has(nodeId));
      return next;
    });
  };

  const handlePlay = () => {
    setIsPlaying(true);
    try {
      const entries = (graph.entryPoints?.length ?? 0) > 0
        ? graph.entryPoints
        : graph.nodes.filter((n) => (n as any).category === 'event').map((n) => n.id);
      if (entries.length === 0) {
        setExecLogs((prev) => ['[warn] Add an Event node (e.g. On Tick) before running.', ...prev.slice(0, 49)]);
        notify('Add an Event node first', 'warn');
        setIsPlaying(false);
        return;
      }
      if (executor) {
        executor.continue();
        if (typeof (executor as any).tick === 'function') {
          void (executor as any).tick();
        }
      }
      setExecLogs((prev) => [`[exec] Triggered ${entries.length} entry node(s) across ${graph.nodes.length} nodes`, ...prev.slice(0, 49)]);
      notify(`Executed visual script (${entries.length} entry node)`, 'success');
    } catch (err) {
      notify(`Execution error: ${String(err)}`, 'error');
    }
  };

  const handlePause = () => {
    setIsPlaying(false);
    notify('Visual script paused', 'info');
  };

  const validateGraphState = () => {
    const result = validateGraph(graph);
    if (result.valid) notify('Graph is valid', 'success');
    else notify(`Graph errors: ${result.errors.join(', ')}`, 'error');
    for (const w of result.warnings) notify(w, 'warn');
  };

  const exportGraph = () => {
    const json = JSON.stringify(graph, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${graph.name.replace(/\s+/g, '_')}.viscript.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Graph exported', 'success');
  };

  const importGraph = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result));
        if (!Array.isArray(imported.nodes) || !Array.isArray(imported.edges)) {
          notify('Invalid graph JSON (missing nodes/edges)', 'error');
          return;
        }
        setGraph(imported);
        notify('Graph imported', 'success');
      } catch {
        notify('Invalid graph file', 'error');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="flex h-full w-full min-h-0 min-w-0 flex-1 flex-col bg-surface-dim select-none">
      <SubLabNav />

      {/* Top Toolbar */}
      <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-x-gutter-sm gap-y-1 border-b border-outline-variant bg-surface-container-low px-gutter-sm py-1">
        <div className="flex items-center gap-gutter-sm">
          <span className="font-title text-title-sm text-on-surface whitespace-nowrap">{graph.name}</span>
          <span className="font-mono text-mono-xs text-on-surface-variant whitespace-nowrap">
            {graph.nodes.length} nodes · {graph.edges.length} edges · {Math.round(zoom * 100)}%
          </span>
        </div>
        <div className="flex items-center gap-gutter-xs">
          <button type="button" onClick={validateGraphState} className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Validate</button>
          <button type="button" onClick={exportGraph} className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Export</button>
          <input type="file" accept=".json,.viscript.json" onChange={(e) => importGraph(e.target.files?.[0])} className="hidden" id="vs-import" />
          <label htmlFor="vs-import" className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary cursor-pointer">Import</label>
          <div className="w-px h-4 bg-outline-variant mx-1" />
          {!isPlaying ? (
            <button type="button" onClick={handlePlay} className="rounded-xs bg-primary-container px-gutter-sm py-0.5 font-label text-label-sm text-on-primary-container hover:brightness-110">Play</button>
          ) : (
            <button type="button" onClick={handlePause} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-sm py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Pause</button>
          )}
          <button type="button" onClick={() => executor?.stepInto()} disabled={!isPlaying} className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary disabled:opacity-40">Step Into</button>
          <button type="button" onClick={() => executor?.stepOver()} disabled={!isPlaying} className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary disabled:opacity-40">Step Over</button>
          <div className="w-px h-4 bg-outline-variant mx-1" />
          <button type="button" onClick={() => setShowLeft((v) => !v)} className={`rounded-xs border px-gutter-xs py-0.5 font-label text-label-sm ${showLeft ? 'border-primary bg-secondary-container text-on-secondary-container' : 'border-outline-variant bg-surface-container text-on-surface-variant'}`}>Nodes</button>
          <button type="button" onClick={() => setShowRight((v) => !v)} className={`rounded-xs border px-gutter-xs py-0.5 font-label text-label-sm ${showRight ? 'border-primary bg-secondary-container text-on-secondary-container' : 'border-outline-variant bg-surface-container text-on-surface-variant'}`}>Inspector</button>
          {onClose && <button type="button" onClick={onClose} className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Close</button>}
        </div>
      </div>

      {/* Docked 3-Column Resizable Workspace */}
      <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
        {/* Left Dock: Node Palette */}
        {showLeft && (
          <>
            <aside className="flex flex-col shrink-0 min-h-0 bg-surface-container-low border-r border-outline-variant overflow-hidden" style={{ width: leftWidth }}>
              <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant font-title text-title-sm text-on-surface shrink-0">
                Node Palette
              </div>
              <div className="flex-1 overflow-y-auto p-gutter-xs space-y-gutter-sm">
                {NODE_CATEGORIES.map((cat) => {
                  const defs = VISUAL_SCRIPT_STDLIB.filter((d) => d.category === cat.id);
                  if (!defs.length) return null;
                  return (
                    <div key={cat.id} className="border-b border-outline-variant pb-gutter-xs">
                      <div className="font-label text-label-sm text-on-surface-variant mb-1 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-xs shrink-0" style={{ background: cat.color }} />
                        {cat.name}
                      </div>
                      <div className="grid grid-cols-1 gap-1">
                        {defs.map((def) => (
                          <button
                            key={def.type}
                            type="button"
                            onClick={() => addNode(def.type)}
                            className="text-left px-gutter-xs py-1 rounded-xs border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-high hover:border-primary font-mono text-mono-xs truncate"
                          >
                            + {def.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>
            <PanelResizeRail orientation="vertical" size={leftWidth} minSize={160} maxSize={380} onResize={setLeftWidth} />
          </>
        )}

        {/* Center Canvas */}
        <div
          ref={canvasRef}
          data-bg="1"
          className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-surface-container-lowest cursor-default"
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={handleCanvasMouseUp}
          onMouseLeave={handleCanvasMouseUp}
          onWheel={handleWheel}
          onContextMenu={(e) => e.preventDefault()}
        >
          {/* Background grid */}
          <div
            data-bg="1"
            className="absolute inset-0 pointer-events-none"
            style={{
              backgroundImage: 'radial-gradient(#2B3139 1px, transparent 1px)',
              backgroundSize: `${Math.max(12, 24 * zoom)}px ${Math.max(12, 24 * zoom)}px`,
              backgroundPosition: `${pan.x}px ${pan.y}px`,
            }}
          />

          {/* Transformed Graph Stage */}
          <div
            data-bg="1"
            className="absolute inset-0 origin-top-left"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          >
            {/* Edges SVG */}
            <svg className="absolute inset-0 overflow-visible pointer-events-none" width="1" height="1">
              {graph.edges.map((edge) => {
                const fromNode = graph.nodes.find((n) => n.id === edge.fromNodeId);
                const toNode = graph.nodes.find((n) => n.id === edge.toNodeId);
                if (!fromNode || !toNode) return null;
                const x1 = fromNode.position.x + NODE_WIDTH;
                const y1 = fromNode.position.y + portOffsetY(fromNode, edge.fromPortId, true);
                const x2 = toNode.position.x;
                const y2 = toNode.position.y + portOffsetY(toNode, edge.toPortId, false);
                const mx = (x1 + x2) / 2;
                const isSel = selectedEdgeId === edge.id;
                return (
                  <g key={edge.id} className="pointer-events-auto cursor-pointer" onClick={(e) => { e.stopPropagation(); setSelectedEdgeId(edge.id); setSelectedNodeId(null); }}>
                    <path
                      d={`M ${x1} ${y1} C ${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`}
                      stroke={isSel ? '#9ECAFF' : '#6A7686'}
                      strokeWidth={isSel ? 3 : 2}
                      fill="none"
                      strokeLinecap="round"
                    />
                    {isSel && (
                      <circle
                        cx={mx}
                        cy={(y1 + y2) / 2}
                        r={7}
                        fill="#14181E"
                        stroke="#9ECAFF"
                        strokeWidth={2}
                        onClick={(e) => { e.stopPropagation(); deleteEdge(edge.id); }}
                      />
                    )}
                  </g>
                );
              })}

              {/* Active Connection Preview */}
              {connecting && mouseWorld && (() => {
                const fromNode = graph.nodes.find((n) => n.id === connecting.nodeId);
                if (!fromNode) return null;
                const x1 = fromNode.position.x + (connecting.isOutput ? NODE_WIDTH : 0);
                const y1 = fromNode.position.y + portOffsetY(fromNode, connecting.portId, connecting.isOutput);
                const x2 = mouseWorld.x;
                const y2 = mouseWorld.y;
                const mx = (x1 + x2) / 2;
                return (
                  <path
                    d={`M ${x1} ${y1} C ${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`}
                    stroke="#9ECAFF"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    fill="none"
                  />
                );
              })()}
            </svg>

            {/* Nodes */}
            {graph.nodes.map((node) => {
              const def = getNodeDefinition(node.type);
              const color = def?.color || '#7E91A6';
              const isSel = selectedNodeId === node.id;
              const isBp = breakpoints.has(node.id);
              const isExec = executingNodeId === node.id;
              const inOrdered = [...node.inputs.filter((p) => p.type === 'exec'), ...node.inputs.filter((p) => p.type !== 'exec')];
              const outOrdered = [...node.outputs.filter((p) => p.type !== 'exec'), ...node.outputs.filter((p) => p.type === 'exec')];
              const rows = Math.max(inOrdered.length, outOrdered.length, 1);

              return (
                <div
                  key={node.id}
                  style={{ left: node.position.x, top: node.position.y, width: NODE_WIDTH }}
                  className={`absolute rounded-xs border bg-surface-container-low shadow-lg ${
                    isExec ? 'border-success ring-2 ring-success' : isSel ? 'border-primary ring-1 ring-primary' : isBp ? 'border-error' : 'border-outline-variant'
                  }`}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId(node.id);
                    setSelectedEdgeId(null);
                  }}
                >
                  {/* Draggable Header */}
                  <div
                    className="flex items-center justify-between px-2 h-7 cursor-grab active:cursor-grabbing border-b border-outline-variant rounded-t-xs"
                    style={{ background: `${color}28` }}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      setSelectedNodeId(node.id);
                      setDragNode({
                        id: node.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: node.position.x,
                        origY: node.position.y,
                      });
                    }}
                  >
                    <span className="font-label text-label-sm text-on-surface truncate">{node.name}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); toggleBreakpoint(node.id); }}
                        title="Toggle Breakpoint"
                        className={`p-0.5 rounded-xs hover:bg-surface-container-high ${isBp ? 'text-error' : 'text-on-surface-variant'}`}
                      >
                        <span className="material-symbols-outlined text-[12px]">
                          {isBp ? 'radio_button_checked' : 'radio_button_unchecked'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); deleteNode(node.id); }}
                        title="Delete node"
                        className="p-0.5 rounded-xs hover:bg-surface-container-high text-on-surface-variant hover:text-error"
                      >
                        <span className="material-symbols-outlined text-[12px]">close</span>
                      </button>
                    </div>
                  </div>

                  {/* Ports Grid */}
                  <div className="py-1.5 px-1.5 flex flex-col gap-0.5">
                    {Array.from({ length: rows }).map((_, i) => {
                      const ip = inOrdered[i];
                      const op = outOrdered[i];
                      return (
                        <div key={i} className="flex items-center justify-between h-[20px] gap-1">
                          {ip ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (connecting) completeConnection(node.id, ip.id, false);
                                else setConnecting({ nodeId: node.id, portId: ip.id, isOutput: false });
                              }}
                              className="flex items-center gap-1 min-w-0 text-left hover:text-primary"
                              title={`${ip.name}: ${ip.type}`}
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full border shrink-0"
                                style={{ borderColor: typeToColor(ip.type), background: typeToColor(ip.type) + '44' }}
                              />
                              <span className="font-mono text-mono-xs text-on-surface-variant truncate">{ip.name}</span>
                            </button>
                          ) : <span />}

                          {op ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (connecting) completeConnection(node.id, op.id, true);
                                else setConnecting({ nodeId: node.id, portId: op.id, isOutput: true });
                              }}
                              className="flex items-center justify-end gap-1 min-w-0 text-right hover:text-primary"
                              title={`${op.name}: ${op.type}`}
                            >
                              <span className="font-mono text-mono-xs text-on-surface-variant truncate">{op.name}</span>
                              <span
                                className="w-2.5 h-2.5 rounded-full border shrink-0"
                                style={{ borderColor: typeToColor(op.type), background: typeToColor(op.type) + '44' }}
                              />
                            </button>
                          ) : <span />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pointer-events-none absolute bottom-2 left-2 px-gutter-xs py-0.5 rounded-xs bg-surface-container-low/90 border border-outline-variant font-mono text-mono-xs text-on-surface-variant">
            {connecting ? 'Click target port to connect · Click background to cancel' : 'Drag node headers · Click ports to wire · Wheel to zoom · Drag background to pan'}
          </div>
        </div>

        {/* Right Dock: Variables + Debugger */}
        {showRight && (
          <>
            <PanelResizeRail orientation="vertical" size={rightWidth} minSize={190} maxSize={480} onResize={setRightWidth} invert />
            <aside className="flex flex-col shrink-0 min-h-0 bg-surface-container-low border-l border-outline-variant overflow-hidden" style={{ width: rightWidth }}>
              {/* Variables */}
              <div className="flex flex-col min-h-0 overflow-hidden" style={{ height: varsHeight }}>
                <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between shrink-0">
                  <span className="font-title text-title-sm text-on-surface">Variables</span>
                  <button type="button" onClick={addVariable} className="px-gutter-xs py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110">
                    + Add
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-gutter-xs space-y-gutter-xs">
                  {graph.variables.length === 0 ? (
                    <div className="font-body text-body-sm text-on-surface-variant px-gutter-xs py-gutter-sm">No graph variables.</div>
                  ) : (
                    graph.variables.map((v) => (
                      <div key={v.id} className="border border-outline-variant rounded-xs bg-surface-container-lowest p-gutter-xs space-y-1">
                        <div className="flex items-center gap-1">
                          <input
                            value={v.name}
                            onChange={(e) => updateVariable(v.id, { name: e.target.value })}
                            className="min-w-0 flex-1 rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                          />
                          <select
                            value={v.type}
                            onChange={(e) => updateVariable(v.id, { type: e.target.value as any })}
                            className="rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                          >
                            <option value="bool">Bool</option>
                            <option value="int">Int</option>
                            <option value="float">Float</option>
                            <option value="vector3">Vec3</option>
                            <option value="string">Str</option>
                          </select>
                          <button type="button" onClick={() => removeVariable(v.id)} className="text-on-surface-variant hover:text-error px-1">×</button>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-mono-xs text-on-surface-variant">
                          <label className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={Boolean(v.isPublic)}
                              onChange={(e) => updateVariable(v.id, { isPublic: e.target.checked })}
                              className="accent-primary"
                            />
                            Public
                          </label>
                          <input
                            type={v.type === 'string' ? 'text' : 'number'}
                            step="any"
                            value={v.defaultValue as any}
                            onChange={(e) => updateVariable(v.id, { defaultValue: v.type === 'string' ? e.target.value : parseFloat(e.target.value) || 0 })}
                            className="min-w-0 flex-1 rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 text-on-surface"
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <PanelResizeRail orientation="horizontal" size={varsHeight} minSize={110} maxSize={520} onResize={setVarsHeight} />

              {/* Debugger & Output */}
              <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
                <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant font-title text-title-sm text-on-surface shrink-0">
                  Debugger ({breakpoints.size} bp)
                </div>
                <div className="flex-1 overflow-y-auto p-gutter-xs space-y-gutter-sm font-mono text-mono-xs">
                  <div>
                    <div className="font-label text-label-sm text-on-surface-variant mb-1">Breakpoints</div>
                    {breakpoints.size === 0 ? (
                      <div className="text-on-surface-variant">None set</div>
                    ) : (
                      Array.from(breakpoints).map((nodeId) => {
                        const node = graph.nodes.find((n) => n.id === nodeId);
                        return (
                          <div key={nodeId} className="flex items-center justify-between px-1 py-0.5 bg-surface-container-lowest rounded-xs mb-0.5">
                            <span className="truncate text-on-surface">{node?.name || nodeId}</span>
                            <button type="button" onClick={() => toggleBreakpoint(nodeId)} className="text-on-surface-variant hover:text-error">×</button>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="border-t border-outline-variant pt-gutter-xs">
                    <div className="font-label text-label-sm text-on-surface-variant mb-1">Watches</div>
                    {watches.map((w) => (
                      <div key={w} className="flex items-center justify-between px-1 py-0.5 bg-surface-container-lowest rounded-xs mb-0.5">
                        <span className="text-on-surface">{w}</span>
                        <span className="text-primary">{String(executor?.getVariable(w) ?? 'undefined')}</span>
                      </div>
                    ))}
                    <input
                      type="text"
                      placeholder="Add watch + Enter…"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                          const val = e.currentTarget.value.trim();
                          setWatches((prev) => [...prev, val]);
                          e.currentTarget.value = '';
                        }
                      }}
                      className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface"
                    />
                  </div>

                  <div className="border-t border-outline-variant pt-gutter-xs">
                    <div className="font-label text-label-sm text-on-surface-variant mb-1">Execution Log</div>
                    <div className="space-y-0.5 max-h-40 overflow-y-auto text-on-surface-variant">
                      {execLogs.length === 0 ? <div>Idle</div> : execLogs.map((l, i) => <div key={i}>{l}</div>)}
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  );
};

function typeToColor(type: string): string {
  switch (type) {
    case 'exec': return '#E06C75';
    case 'bool': return '#4ECDC4';
    case 'int':
    case 'float': return '#61AFEF';
    case 'vector2':
    case 'vector3':
    case 'vector4': return '#98C379';
    case 'color': return '#C678DD';
    case 'string': return '#98D8C8';
    case 'entity': return '#A9BED4';
    default: return '#8A94A3';
  }
}

function createDefaultGraph(): VisualScriptGraph {
  return {
    id: `graph_${Date.now()}`,
    name: 'New Visual Script',
    version: 1,
    nodes: [],
    edges: [],
    variables: [],
    entryPoints: [],
    subGraphs: [],
  };
}

export default VisualScriptingWorkspace;
