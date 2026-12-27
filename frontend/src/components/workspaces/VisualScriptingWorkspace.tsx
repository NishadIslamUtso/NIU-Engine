// @ts-nocheck
/** Visual Scripting Workspace Component
 *  Node-graph editor for visual scripting.
 */

import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { VisualScriptGraph, VisualScriptNode, VisualScriptEdge, VisualScriptVariable, VisualScriptNodeDefinition } from '../../utils/visualScripting';
import { VISUAL_SCRIPT_STDLIB, getNodeDefinition, createNodeFromDefinition, validateGraph } from '../../utils/visualScriptingStdlib';
import { createExecutor, VisualScriptExecutor } from '../../utils/visualScriptingExecutor';
import { SubLabNav } from './SubLabNav';

interface VisualScriptingWorkspaceProps {
  onClose?: () => void;
}

const NODE_CATEGORIES = [
  { id: 'event', name: 'Events', color: '#FF6B6B' },
  { id: 'flow', name: 'Flow', color: '#4ECDC4' },
  { id: 'data', name: 'Data', color: '#45B7D1' },
  { id: 'action', name: 'Actions', color: '#FF8C69' },
  { id: 'subgraph', name: 'Sub-Graphs', color: '#9370DB' },
  { id: 'script', name: 'Scripts', color: '#DA70D6' },
];

export const VisualScriptingWorkspace: React.FC<VisualScriptingWorkspaceProps> = ({ onClose }) => {
  const { notify } = useNiuEngine();
  const [graph, setGraph] = useState<VisualScriptGraph>(() => createDefaultGraph());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [connecting, setConnecting] = useState<{ nodeId: string; portId: string; isOutput: boolean } | null>(null);
  const [showNodePalette, setShowNodePalette] = useState(false);
  const [showVariables, setShowVariables] = useState(false);
  const [showDebugger, setShowDebugger] = useState(false);
  const [executor, setExecutor] = useState<VisualScriptExecutor | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [breakpoints, setBreakpoints] = useState<Set<string>>(new Set());
  const [watches, setWatches] = useState<string[]>([]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [executingNodeId, setExecutingNodeId] = useState<string | null>(null);

  // Initialize executor
  useEffect(() => {
    const exec = createExecutor(graph, {
      onNodeExecute: (nodeId, graphId) => {
        setExecutingNodeId(nodeId);
        // Clear highlight after a short delay
        setTimeout(() => setExecutingNodeId(prev => prev === nodeId ? null : prev), 100);
      },
      onVariableChange: (name, value, graphId) => {
        // Update variable watch
      },
      onLog: (message, level) => {
        console.log(`[VisualScript] ${message}`, level);
      },
    });
    setExecutor(exec);
  }, [graph]);

  // Graph operations
  const addNode = useCallback((type: string, position: { x: number; y: number }) => {
    const def = getNodeDefinition(type);
    if (!def) return;
    const newNode = createNodeFromDefinition(def, position);
    setGraph(g => ({
      ...g,
      nodes: [...g.nodes, newNode],
    }));
  }, []);

  const deleteNode = useCallback((nodeId: string) => {
    setGraph(g => ({
      ...g,
      nodes: g.nodes.filter(n => n.id !== nodeId),
      edges: g.edges.filter(e => e.fromNodeId !== nodeId && e.toNodeId !== nodeId),
    }));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  }, [selectedNodeId]);

  const deleteEdge = useCallback((edgeId: string) => {
    setGraph(g => ({
      ...g,
      edges: g.edges.filter(e => e.id !== edgeId),
    }));
    if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
  }, [selectedEdgeId]);

  const handleCanvasClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left - pan.x) / zoom;
    const y = (e.clientY - rect.top - pan.y) / zoom;

    if (connecting) {
      // Check if clicked on a port
      const node = findNodeAtPosition(graph, x, y);
      if (node) {
        const port = findPortAtPosition(node, x, y, true);
        if (port && canConnectPorts(connecting, node, port)) {
          createEdge(connecting.nodeId, connecting.portId, node.id, port.id);
          setConnecting(null);
          return;
        }
      }
      setConnecting(null);
      return;
    }

    // Check if clicked on a node
    const node = findNodeAtPosition(graph, x, y);
    if (node) {
      setSelectedNodeId(node.id);
      setSelectedEdgeId(null);

      // Check if clicked on a port
      const port = findPortAtPosition(node, x, y, false);
      if (port) {
        startConnection(node.id, port.id, true);
      }
      return;
    }

    // Check if clicked on an edge
    const edge = findEdgeAtPosition(graph.edges, x, y, pan, zoom);
    if (edge) {
      setSelectedEdgeId(edge.id);
      setSelectedNodeId(null);
      return;
    }

    // Clicked on empty space
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, [graph, pan, zoom, connecting, selectedNodeId, selectedEdgeId]);

  const handleCanvasMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      setIsPanning(true);
      setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
      e.preventDefault();
    }
  }, [pan]);

  const handleCanvasMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (isPanning) {
      setPan({ x: e.clientX - panStart.x, y: e.clientY - panStart.y });
    }
  }, [isPanning, panStart]);

  const handleCanvasMouseUp = useCallback(() => {
    setIsPanning(false);
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setZoom(z => Math.max(0.25, Math.min(4, z * delta)));
  }, []);

  const startConnection = (nodeId: string, portId: string, isOutput: boolean) => {
    setConnecting({ nodeId, portId, isOutput });
  };

  const createEdge = (fromNodeId: string, fromPortId: string, toNodeId: string, toPortId: string) => {
    setGraph(g => ({
      ...g,
      edges: [...g.edges, {
        id: `edge_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        fromNodeId,
        fromPortId,
        toNodeId,
        toPortId,
      }],
    }));
  };

  const addVariable = () => {
    const newVar: VisualScriptVariable = {
      id: `var_${Date.now()}`,
      name: `var_${Date.now().toString(36).slice(2, 6)}`,
      type: 'float',
      defaultValue: 0,
      isPublic: true,
    };
    setGraph(g => ({
      ...g,
      variables: [...g.variables, newVar],
    }));
  };

  const removeVariable = (varId: string) => {
    setGraph(g => ({
      ...g,
      variables: g.variables.filter(v => v.id !== varId),
    }));
  };

  const updateVariable = (varId: string, updates: Partial<VisualScriptVariable>) => {
    setGraph(g => ({
      ...g,
      variables: g.variables.map(v => v.id === varId ? { ...v, ...updates } : v),
    }));
  };

  const toggleBreakpoint = (nodeId: string) => {
    setBreakpoints(b => {
      const newSet = new Set(b);
      if (newSet.has(nodeId)) {
        newSet.delete(nodeId);
      } else {
        newSet.add(nodeId);
      }
      if (executor) executor.setBreakpoint(nodeId, newSet.has(nodeId));
      return newSet;
    });
  };

  const handlePlay = () => {
    setIsPlaying(true);
    if (executor) executor.continue();
  };

  const handlePause = () => {
    setIsPlaying(false);
    if (executor) executor.continue(); // Will pause due to breakpoints
  };

  const handleStep = () => {
    if (executor) executor.stepInto();
  };

  const validateGraphState = () => {
    const result = validateGraph(graph);
    if (result.valid) {
      notify('Graph is valid', 'success');
    } else {
      notify(`Graph errors: ${result.errors.join(', ')}`, 'error');
    }
    for (const w of result.warnings) {
      notify(w, 'warn');
    }
  };

  const exportGraph = () => {
    const json = JSON.stringify(graph, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${graph.name}.viscript.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Graph exported', 'success');
  };

  const importGraph = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(reader.result as string);
        setGraph(imported);
        notify('Graph imported', 'success');
      } catch {
        notify('Invalid graph file', 'error');
      }
    };
    reader.readAsText(file);
  };

  // Render
  const nodes = graph.nodes.map(node => (
    <VisualScriptNodeComponent
      key={node.id}
      node={node}
      isSelected={selectedNodeId === node.id}
      isBreakpoint={breakpoints.has(node.id)}
      isExecuting={executingNodeId === node.id}
      zoom={zoom}
      pan={pan}
      onSelect={() => setSelectedNodeId(node.id)}
      onDelete={() => deleteNode(node.id)}
      onToggleBreakpoint={() => toggleBreakpoint(node.id)}
      onConnectStart={startConnection}
    />
  ));

  const edges = graph.edges.map(edge => (
    <VisualScriptEdgeComponent
      key={edge.id}
      edge={edge}
      fromNode={graph.nodes.find(n => n.id === edge.fromNodeId)}
      toNode={graph.nodes.find(n => n.id === edge.toNodeId)}
      isSelected={selectedEdgeId === edge.id}
      zoom={zoom}
      pan={pan}
      onSelect={() => setSelectedEdgeId(edge.id)}
      onDelete={() => deleteEdge(edge.id)}
    />
  ));

  return (
    <div className="flex h-full w-full min-w-0 flex-1 flex-col bg-surface-container-low">
      <SubLabNav />
      {/* Toolbar */}
      <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-x-gutter-sm gap-y-1 border-b border-outline-variant bg-surface-container px-gutter-sm py-1">
        <div className="flex items-center gap-gutter-sm">
          <span className="font-title text-title-sm text-on-surface whitespace-nowrap">{graph.name}</span>
          <span className="font-mono text-[11px] text-on-surface-variant whitespace-nowrap">{graph.nodes.length} nodes, {graph.edges.length} edges</span>
        </div>
        <div className="flex items-center gap-gutter-xs">
          <button onClick={validateGraphState} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Validate</button>
          <button onClick={exportGraph} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Export</button>
          <input type="file" accept=".json,.viscript.json" onChange={e => importGraph(e.target.files?.[0]!)} className="hidden" id="vs-import" />
          <label htmlFor="vs-import" className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary cursor-pointer">Import</label>
          <div className="w-px h-6 bg-outline-variant mx-1" />
          {!isPlaying ? (
            <button onClick={handlePlay} className="rounded-xs bg-primary px-gutter-sm py-0.5 font-label text-label-sm text-on-primary">Play</button>
          ) : (
            <button onClick={handlePause} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-sm py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Pause</button>
          )}
          <button onClick={handleStep} disabled={!isPlaying} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary" title="Step Into (F11)">Step Into</button>
          <button onClick={() => executor?.stepOver()} disabled={!isPlaying} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary" title="Step Over (F10)">Step Over</button>
          <button onClick={() => executor?.stepOut()} disabled={!isPlaying} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary" title="Step Out (Shift+F11)">Step Out</button>
          {isPlaying && (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-xs bg-success-container text-on-success-container font-mono text-mono-xs animate-pulse">
              <span className="w-1.5 h-1.5 rounded-full bg-success" />
              Live
            </span>
          )}
          <div className="w-px h-6 bg-outline-variant mx-1" />
          <button onClick={() => setShowNodePalette(!showNodePalette)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Nodes</button>
          <button onClick={() => setShowVariables(!showVariables)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Variables</button>
          <button onClick={() => setShowDebugger(!showDebugger)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Debug</button>
          {onClose && <button onClick={onClose} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Close</button>}
        </div>
      </div>

      {/* Canvas */}
      <div
        ref={canvasRef}
        className="flex-1 relative overflow-hidden bg-surface-container-lowest"
        onClick={handleCanvasClick}
        onMouseDown={handleCanvasMouseDown}
        onMouseMove={handleCanvasMouseMove}
        onMouseUp={handleCanvasMouseUp}
        onWheel={handleWheel}
        onContextMenu={e => e.preventDefault()}
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: '0 0' }}
      >
        {/* Grid background */}
        <div className="absolute inset-0" style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg width='50' height='50' viewBox='0 0 50 50' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M 50 0 L 0 0 0 50' fill='none' stroke='%23363C45' stroke-width='0.5'/%3E%3C/svg%3E")`,
          backgroundSize: `${50 / zoom}px ${50 / zoom}px`,
        }} />

        {/* Connection preview */}
        {connecting && (
          <VisualScriptConnectionPreview
            fromNodeId={connecting.nodeId}
            fromPortId={connecting.portId}
            isOutput={connecting.isOutput}
            mousePos={getMousePosition()}
            zoom={zoom}
            pan={pan}
          />
        )}

        {/* Edges */}
        <svg ref={svgRef} className="absolute inset-0 pointer-events-none" style={{ overflow: 'visible' }}>
          {edges}
        </svg>

        {/* Nodes */}
        <div className="absolute inset-0 pointer-events-none">
          {nodes}
        </div>

        {/* Connection preview line */}
        {connecting && (
          <VisualScriptConnectionLine
            fromNodeId={connecting.nodeId}
            fromPortId={connecting.portId}
            isOutput={connecting.isOutput}
            zoom={zoom}
            pan={pan}
          />
        )}
        </div>

      {/* Node Palette */}
      {showNodePalette && (
        <div className="fixed top-16 right-4 z-40 w-64 max-h-96 border border-outline-variant bg-surface-container-low shadow-xl overflow-auto">
          <div className="p-2 border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Add Node</span>
            <button onClick={() => setShowNodePalette(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
          </div>
          <div className="max-h-[600px] overflow-auto p-2 space-y-2">
            {NODE_CATEGORIES.map(cat => (
              <div key={cat.id} className="border-b border-outline-variant pb-2">
                <h4 className="font-label text-label-sm text-on-surface-variant mb-1 flex items-center gap-1">
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: cat.color }} />
                  {cat.name}
                </h4>
                <div className="grid grid-cols-2 gap-1">
                  {VISUAL_SCRIPT_STDLIB.filter(d => d.category === cat.id).map(def => (
                    <button
                      key={def.type}
                      onClick={() => {
                        const rect = canvasRef.current?.getBoundingClientRect();
                        if (rect) {
                          addNode(def.type, { x: 100, y: 100 });
                        }
                        setShowNodePalette(false);
                      }}
                      className="text-left p-1.5 rounded-xs border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container hover:border-primary text-xs font-mono"
                    >
                      {def.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Variables Panel */}
      <>
      {showVariables && (
          <>
          <div className="p-2 border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Variables</span>
            <button onClick={() => setShowVariables(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
          </div>
          <div className="p-2 space-y-2">
            <button onClick={addVariable} className="w-full rounded-xs border border-primary bg-primary-container px-2 py-1 font-label text-label-sm text-on-primary">+ Add Variable</button>
            {graph.variables.map(v => (
              <div key={v.id} className="border border-outline-variant rounded-xs bg-surface-container-lowest p-2">
                <div className="flex items-center gap-2 mb-1">
                  <input
                    value={v.name}
                    onChange={e => updateVariable(v.id, { name: e.target.value })}
                    className="flex-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                  />
                  <select value={v.type} onChange={e => updateVariable(v.id, { type: e.target.value as any })} className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface">
                    <option value="bool">Bool</option>
                    <option value="int">Int</option>
                    <option value="float">Float</option>
                    <option value="vector3">Vector3</option>
                    <option value="string">String</option>
                  </select>
                  <button onClick={() => removeVariable(v.id)} className="text-on-surface-variant hover:text-error">×</button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="checkbox"
                    checked={v.isPublic}
                    onChange={e => updateVariable(v.id, { isPublic: e.target.checked })}
                    className="accent-primary"
                  />
                  <label className="font-body text-body-xs text-on-surface-variant">Public</label>
                  <input
                    type="number"
                    step="any"
                    value={v.defaultValue}
                    onChange={e => updateVariable(v.id, { defaultValue: parseFloat(e.target.value) || 0 })}
                    className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                  />
                </div>
                <input
                  value={v.description || ''}
                  onChange={e => updateVariable(v.id, { description: e.target.value })}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                />
              </div>
            ))}
          </div>
          </>
        )}

      {showDebugger && (
          <>
          <div className="fixed bottom-4 right-4 z-40 w-96 border border-outline-variant bg-surface-container-low shadow-xl max-h-[500px]">
          <div className="p-2 border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Debugger</span>
            <button onClick={() => setShowDebugger(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
          </div>
          <div className="p-2 space-y-2 max-h-[400px] overflow-auto">
            <div className="font-label text-label-sm text-on-surface-variant">Breakpoints ({breakpoints.size})</div>
            <div className="max-h-32 overflow-auto border border-outline-variant rounded-xs bg-surface-container-lowest p-1">
              {Array.from(breakpoints).map(nodeId => {
                const node = graph.nodes.find(n => n.id === nodeId);
                return (
                  <div key={nodeId} className="flex items-center justify-between p-1 hover:bg-surface-container rounded-xs">
                    <span className="font-mono text-mono-xs text-on-surface truncate">{node?.name || nodeId}</span>
                    <button onClick={() => toggleBreakpoint(nodeId)} className="text-on-surface-variant hover:text-error">×</button>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-outline-variant pt-2">
              <div className="font-label text-label-sm text-on-surface-variant">Watches</div>
              <div className="space-y-1">
                {watches.map(w => (
                  <div key={w} className="flex items-center justify-between p-1 rounded-xs bg-surface-container-lowest">
                    <span className="font-mono text-mono-xs text-on-surface">{w}</span>
                    <span className="font-mono text-mono-xs text-on-surface-variant">
                      {executor?.getVariable(w) ?? 'undefined'}
                    </span>
                  </div>
                ))}
              <input
                type="text"
                placeholder="Add watch expression..."
                onKeyDown={e => {
                  if (e.key === 'Enter' && e.currentTarget.value) {
                    setWatches(w => [...w, e.currentTarget.value]);
                    e.currentTarget.value = '';
                  }
                }}
                className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-mono-xs text-on-surface"
              />
            </div>

            <div className="border-t border-outline-variant pt-2">
              <div className="font-label text-label-sm text-on-surface-variant">Call Stack</div>
              <div className="max-h-32 overflow-auto border border-outline-variant rounded-xs bg-surface-container-lowest p-1 font-mono text-mono-xs text-on-surface-variant">
                {executor?.getExecutionState().callStack.map((frame, i) => (
                  <div key={i} className="text-[10px]">
                    {frame.graphId}: {frame.nodeId} (ip: {frame.instructionPointer})
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
        </>
      )}
      </>

      {/* Minimap indicator */}
      <div className="absolute bottom-4 right-4 z-20 w-32 h-32 border border-outline-variant bg-surface-container-low/80 pointer-events-none">
        <div className="w-full h-full relative">
          <div className="absolute w-4 h-4 bg-primary/50" style={{
            left: `${(-pan.x / zoom + 200) / 400 * 100}%`,
            top: `${(-pan.y / zoom + 200) / 400 * 100}%`,
            width: `${100 / zoom}%`,
            height: `${100 / zoom}%`,
          }} />
        </div>
      </div>
    </div>
  );
};

// Helper components
function VisualScriptNodeComponent({ node, isSelected, isBreakpoint, isExecuting, zoom, pan, onSelect, onDelete, onToggleBreakpoint, onConnectStart }: any) {
  const def = getNodeDefinition(node.type);
  const color = def?.color || '#888888';
  const inputPorts = node.inputs.filter(p => p.type !== 'exec');
  const execInputs = node.inputs.filter(p => p.type === 'exec');
  const execOutputs = node.outputs.filter(p => p.type === 'exec');
  const outputPorts = node.outputs.filter(p => p.type !== 'exec');

  return (
    <div
      className={`absolute pointer-events-auto transition-all duration-100 ${
        isSelected ? 'ring-2 ring-primary' : ''
      } ${isBreakpoint ? 'ring-2 ring-error' : ''} ${isExecuting ? 'ring-2 ring-success animate-pulse' : ''}`}
      style={{
        left: node.position.x * zoom,
        top: node.position.y * zoom,
        transform: `scale(${zoom})`,
        transformOrigin: '0 0',
        zIndex: 10,
      }}
      onClick={e => { e.stopPropagation(); onSelect(); }}
    >
      <div className="rounded-xs shadow-lg min-w-[180px]" style={{ background: `linear-gradient(135deg, ${color}22, ${color}11)`, border: `1px solid ${color}88` }}>
        {/* Header */}
        <div className="flex items-center justify-between px-2 py-1" style={{ background: `${color}33`, borderBottom: `1px solid ${color}66`, borderRadius: '4px 4px 0 0' }}>
          <span className="font-label text-label-sm text-on-surface truncate">{node.name}</span>
          <div className="flex items-center gap-1">
            <button onClick={e => { e.stopPropagation(); onToggleBreakpoint(); }} className="p-0.5 rounded hover:bg-surface-container" title="Toggle Breakpoint">
              <span className="material-symbols-outlined text-[12px] text-error">radio_button_unchecked</span>
            </button>
            <button onClick={e => { e.stopPropagation(); }} className="p-0.5 rounded hover:bg-surface-container" title="Delete">
              <span className="material-symbols-outlined text-[12px] text-on-surface-variant">close</span>
            </button>
          </div>
        </div>

        {/* Exec inputs */}
        <div className="px-2 py-1 space-y-1">
          {execInputs.map(port => (
            <div key={port.id} className="flex items-center gap-1" onMouseDown={e => { e.stopPropagation(); onConnectStart(node.id, port.id, false); }}>
              <div className="w-2 h-2 rounded-full border-2 border-red-500 bg-surface-container-high" title={port.name} />
              <span className="font-mono text-mono-xs text-on-surface-variant truncate">{port.name}</span>
            </div>
          ))}
        </div>

        {/* Data inputs */}
        <div className="px-2 py-1 space-y-1 border-y border-outline-variant/50">
          {inputPorts.map(port => (
            <div key={port.id} className="flex items-center gap-1" onMouseDown={e => { e.stopPropagation(); onConnectStart(node.id, port.id, false); }}>
              <div className="w-2 h-2 rounded-full border-2" style={{ borderColor: typeToColor(port.type), background: typeToColor(port.type) + '33' }} title={`${port.name}: ${port.type}`} />
              <span className="font-mono text-mono-xs text-on-surface-variant truncate">{port.name}</span>
            </div>
          ))}
        </div>

        {/* Node properties (compact) */}
        {Object.keys(node.properties).length > 0 && (
          <div className="px-2 py-1 space-y-1 border-y border-outline-variant/50">
            {Object.entries(node.properties).slice(0, 3).map(([key, value]) => (
              <div key={key} className="flex items-center gap-1">
                <span className="font-mono text-mono-xs text-on-surface-variant">{key}:</span>
                <span className="font-mono text-mono-xs text-on-surface truncate">{String(value).slice(0, 20)}</span>
              </div>
            ))}
            {Object.keys(node.properties).length > 3 && <span className="font-mono text-mono-xs text-on-surface-variant">…</span>}
          </div>
        )}

        {/* Data outputs */}
        <div className="px-2 py-1 space-y-1 border-y border-outline-variant/50">
          {outputPorts.map(port => (
            <div key={port.id} className="flex items-center justify-end gap-1" onMouseDown={e => { e.stopPropagation(); onConnectStart(node.id, port.id, true); }}>
              <span className="font-mono text-mono-xs text-on-surface-variant truncate">{port.name}</span>
              <div className="w-2 h-2 rounded-full border-2" style={{ borderColor: typeToColor(port.type), background: typeToColor(port.type) + '33' }} title={`${port.name}: ${port.type}`} />
            </div>
          ))}
        </div>

        {/* Exec outputs */}
        <div className="px-2 py-1 space-y-1">
          {execOutputs.map(port => (
            <div key={port.id} className="flex items-center justify-end gap-1" onMouseDown={e => { e.stopPropagation(); onConnectStart(node.id, port.id, true); }}>
              <span className="font-mono text-mono-xs text-on-surface-variant truncate">{port.name}</span>
              <div className="w-2 h-2 rounded-full border-2 border-red-500 bg-surface-container-high" title={port.name} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function VisualScriptEdgeComponent({ edge, fromNode, toNode, isSelected, zoom, pan, onSelect, onDelete }: any) {
  if (!fromNode || !toNode) return null;

  const fromPort = fromNode.outputs.find(p => p.id === edge.fromPortId);
  const toPort = toNode.inputs.find(p => p.id === edge.toPortId);
  if (!fromPort || !toPort) return null;

  const fromX = fromNode.position.x + 180; // approximate node width
  const fromY = fromNode.position.y + 30 + (fromNode.outputs.findIndex(p => p.id === edge.fromPortId) * 24);
  const toX = toNode.position.x;
  const toY = toNode.position.y + 30 + (toNode.inputs.findIndex(p => p.id === edge.toPortId) * 24);

  const midX = (fromX + toX) / 2;
  const midY = (fromY + toY) / 2;

  return (
    <g onClick={e => { e.stopPropagation(); onSelect(); }}>
      <path
        d={`M ${fromX} ${fromY} C ${midX} ${fromY} ${midX} ${toY} ${toX} ${toY}`}
        stroke={isSelected ? 'var(--primary)' : 'var(--outline-variant)'}
        strokeWidth={isSelected ? 2.5 : 1.5}
        fill="none"
        strokeLinecap="round"
        filter="drop-shadow(0 1px 2px rgba(0,0,0,0.2))"
        onClick={e => { e.stopPropagation(); onSelect(); }}
      />
      {isSelected && (
        <circle
          cx={midX}
          cy={midY}
          r={6}
          fill="var(--surface-container-lowest)"
          stroke="var(--primary)"
          strokeWidth={2}
          onClick={e => { e.stopPropagation(); onDelete(); }}
        />
      )}
    </g>
  );
}

function VisualScriptConnectionPreview({ fromNodeId, fromPortId, isOutput, mousePos, zoom, pan }: any) {
  if (!mousePos) return null;
  const fromNode = graph.nodes.find(n => n.id === fromNodeId);
  if (!fromNode) return null;
  const port = isOutput 
    ? fromNode.outputs.find(p => p.id === fromPortId)
    : fromNode.inputs.find(p => p.id === fromPortId);
  if (!port) return null;

  const fromX = fromNode.position.x + (isOutput ? 180 : 0);
  const fromY = fromNode.position.y + 30 + (isOutput 
    ? fromNode.outputs.findIndex(p => p.id === fromPortId) * 24
    : fromNode.inputs.findIndex(p => p.id === fromPortId) * 24);

  return (
    <svg className="absolute inset-0 pointer-events-none" style={{ overflow: 'visible' }}>
      <path
        d={`M ${fromX} ${fromY} C ${(fromX + mousePos.x) / 2} ${fromY} ${(fromX + mousePos.x) / 2} ${mousePos.y} ${mousePos.x} ${mousePos.y}`}
        stroke="var(--primary)"
        strokeWidth={2}
        fill="none"
        strokeLinecap="round"
        strokeDasharray="5,5"
      />
      <circle cx={mousePos.x} cy={mousePos.y} r={6} fill="var(--primary)" stroke="var(--surface-container-lowest)" strokeWidth={2} />
    </svg>
  );
}

function VisualScriptConnectionLine({ fromNodeId, fromPortId, isOutput, zoom, pan }: any) {
  // Similar to ConnectionPreview but for the actual connection line
  return null;
}

function getMousePosition(): { x: number; y: number } | null {
  // This would need to be tracked via mouse move events
  return null;
}

function findNodeAtPosition(graph: any, x: number, y: number): any {
  for (const node of graph.nodes) {
    const nodeX = node.position.x;
    const nodeY = node.position.y;
    const nodeW = 180;
    const nodeH = 30 + (node.inputs.length + node.outputs.length) * 24 + 50;
    if (x >= nodeX && x <= nodeX + nodeW && y >= nodeY && y <= nodeY + nodeH) {
      return node;
    }
  }
  return null;
}

function findPortAtPosition(node: any, x: number, y: number, isOutput: boolean): any {
  // Simplified - would need precise hit testing
  return null;
}

function findEdgeAtPosition(edges: any[], x: number, y: number, pan: any, zoom: any): any {
  // Simplified - would need precise hit testing
  return null;
}

function typeToColor(type: string): string {
  switch (type) {
    case 'exec': return '#FF6B6B';
    case 'bool': return '#4ECDC4';
    case 'int': return '#45B7D1';
    case 'float': return '#45B7D1';
    case 'vector2': return '#FFA07A';
    case 'vector3': return '#FF8C69';
    case 'vector4': return '#FF7F50';
    case 'color': return '#DA70D6';
    case 'string': return '#98D8C8';
    case 'entity': return '#FFD700';
    case 'asset': return '#9370DB';
    case 'any': return '#C0C0C0';
    default: return '#888888';
  }
}

function canConnectPorts(connecting: any, node: any, port: any): boolean {
  if (connecting.isOutput) {
    const fromPort = node.outputs.find((p: any) => p.id === connecting.portId);
    return fromPort && canConnect(fromPort.type, port.type);
  } else {
    const toPort = node.inputs.find((p: any) => p.id === connecting.portId);
    return toPort && canConnect(port.type, toPort.type);
  }
}

function createDefaultGraph(): any {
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
