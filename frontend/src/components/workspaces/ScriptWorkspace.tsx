// @ts-nocheck
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';

export const ScriptWorkspace: React.FC = () => {
  const {
    virtualFiles,
    selectedFileId,
    setSelectedFileId,
    updateVirtualFileContent,
    createVirtualFile,
    runBridgeCommands,
    defineCoreScript,
    addEntityComponent,
    world,
    selectedEntity,
    bridgeStatus,
    notify,
    appendLog,
  } = useNiuEngine();
  const isElectron = bridgeStatus.mode === 'Embedded Core';

  const codeFiles = useMemo(
    () => virtualFiles.filter((f) => f.kind === 'script' || f.kind === 'json'),
    [virtualFiles]
  );

  const activeFile =
    codeFiles.find((f) => f.id === selectedFileId) ?? codeFiles[0] ?? null;

  const [draft, setDraft] = useState(activeFile?.content ?? '');
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('my_commands.txt');
  const [leftWidth, setLeftWidth] = useState(240);
  const [outputHeight, setOutputHeight] = useState(140);

  // Persist script files locally so Electron-boot (empty virtual FS)
  // restores them; seed once from storage.
  const seededRef = useRef<string>('pending');
  useEffect(() => {
    try {
      const map: Record<string, string> = {};
      for (const f of virtualFiles) if (f.kind === 'script') map[f.name] = f.content;
      if (Object.keys(map).length) localStorage.setItem('niu-scripts-v1', JSON.stringify(map));
    } catch {
      /* storage unavailable */
    }
  }, [virtualFiles]);
  useEffect(() => {
    if (seededRef.current === 'done') return;
    let stored: Record<string, string> = {};
    try {
      const raw = localStorage.getItem('niu-scripts-v1');
      if (raw) stored = JSON.parse(raw) as Record<string, string>;
    } catch {
      /* no stored scripts */
    }
    const names = Object.keys(stored);
    if (!names.length) {
      if (virtualFiles.filter((f) => f.kind === 'script').length === 0) {
        const starters: Array<[string, string]> = [
          ['village_status.txt', '# Inspect village telemetry & active agents\nstatus\nlist_agents\n'],
          ['weather_erosion.txt', '# Trigger light rain + hydraulic erosion\nclimate rain\nerode_hydraulic 120\n'],
          ['market_supply.txt', '# Spawn a wooden supply crate in the plaza\nspawn_entity kind=barrel name=market_supply_01 x=534 y=6 z=608\n'],
        ];
        for (const [nm, body] of starters) {
          createVirtualFile('res://scripts', nm, 'script');
          try { stored[nm] = body; } catch {}
        }
        try { localStorage.setItem('niu-scripts-v1', JSON.stringify(stored)); } catch {}
        seededRef.current = 'created';
        return;
      }
      seededRef.current = 'done';
      return;
    }
    if (virtualFiles.length === 0) {
      for (const name of names) createVirtualFile('res://scripts', name, 'script');
      seededRef.current = 'created';
      return;
    }
    for (const f of virtualFiles) {
      if (stored[f.name] !== undefined && f.content !== stored[f.name]) {
        updateVirtualFileContent(f.id, stored[f.name]);
      }
    }
    if (names.every((n) => virtualFiles.some((f) => f.name === n))) {
      seededRef.current = 'done';
    }
  }, [virtualFiles, createVirtualFile, updateVirtualFileContent]);

  useEffect(() => {
    if (activeFile) {
      setDraft(activeFile.content);
      setError(null);
    }
  }, [activeFile?.id, activeFile?.content]);

  // Command scripts: one core editor command per line (# comments).
  // Validation runs BEFORE saving; Run executes lines via the bridge.
  const scriptLines = (text: string) =>
    text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));

  const validateLines = (text: string): string[] => {
    if (/\bpub\s+fn\b/.test(text) || /\bfn\s+[a-z_]+\s*\(/.test(text)) {
      return ['Rust source detected — this editor runs command scripts (one core command per line), not Rust code.'];
    }
    const errs: string[] = [];
    scriptLines(text).forEach((line, i) => {
      const head = line.split(/\s+/)[0].replace(/=.*$/, '');
      if (!/^[a-z_][a-z0-9_]*$/i.test(head)) errs.push(`line ${i + 1}: bad command start “${head}”`);
    });
    return errs;
  };

  const saveScript = () => {
    if (!activeFile) return;
    if (activeFile.kind === 'script') {
      const errs = validateLines(draft);
      if (errs.length) {
        setError(errs.join(' · '));
        return;
      }
    }
    const res = updateVirtualFileContent(activeFile.id, draft);
    if (!res.ok) {
      setError(res.error || 'Save failed');
      return;
    }
    setError(null);
    appendLog('Script', `Saved ${activeFile.name} (command script, ${scriptLines(draft).length} lines)`, 'success');
    notify(`Saved ${activeFile.name}`, 'success');
  };

  const runScript = async () => {
    if (!activeFile) return;
    const errs = validateLines(draft);
    if (errs.length) {
      setError(errs.join(' · '));
      return;
    }
    const lines = scriptLines(draft);
    if (!lines.length) {
      notify('Script has no commands', 'warn');
      return;
    }
    if (!isElectron) {
      notify('Running scripts needs the Electron bridge (Rust core)', 'warn');
      return;
    }
    const res = await runBridgeCommands(lines);
    const okCount = res.filter((r) => r.ok).length;
    const firstBad = res.find((r) => !r.ok);
    if (okCount === res.length) {
      notify(`Ran ${activeFile.name}: ${okCount}/${res.length} commands ok`, 'success');
    } else {
      notify(`Ran ${activeFile.name}: ${okCount}/${res.length} ok — first refusal: ${firstBad?.output ?? 'unknown'}`, 'warn');
    }
    appendLog('Script', `Ran ${activeFile.name}: ${okCount}/${res.length} commands accepted by core`, okCount === res.length ? 'success' : 'warn');
  };

  const attachScript = async () => {
    if (!activeFile) {
      notify('Create or open a script file first, then Attach', 'warn');
      return;
    }
    // Prefer the selected entity; fall back to the first real scene
    // entity (the default selection is the root, which can't tick).
    const target =
      selectedEntity && selectedEntity.id !== 'root_main' && selectedEntity.partKind !== 'root'
        ? selectedEntity
        : world.entities.find((e) => e.partKind !== 'root' && e.partKind !== 'env') ?? selectedEntity;
    if (!target) {
      notify('Select an entity in the 3D scene first, then Attach', 'warn');
      return;
    }
    const scriptName = activeFile.name.replace(/\.[^.]+$/, '');
    const lines = draft
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    // Real per-entity script tick: define in core, attach in core.
    // Lines may use {self} for the attached entity's id.
    const defined = await defineCoreScript(scriptName, lines);
    if (defined) {
      const res = await runBridgeCommands([
        `apply_editor_command attach_script id=${target.id} name=${scriptName}`,
      ]);
      if (res[0]?.ok) {
        addEntityComponent(target.id, `Script:${activeFile.name}`);
        notify(`Attached ${activeFile.name} to ${target.name} — runs every tick in core`, 'success');
        appendLog('Script', res[0].output, 'success');
        return;
      }
      notify(`Core refused attach: ${res[0]?.output ?? 'no response'}`, 'warn');
      return;
    }
    addEntityComponent(target.id, `Script:${activeFile.name}`);
    notify(`Attached ${activeFile.name} to ${target.name} (tag only — no Rust bridge)`, 'success');
  };

  // ---- Visual scripting: node graph compiled to core script lines.
  // Nodes: On Tick (source) → Delay (@every) / Set Velocity / Move To /
  // Log. Compile walks the DAG from every source in order; a Delay
  // prefixes the next action with `@every <n>`. Attach defines the
  // compiled lines in the core and attaches them per-entity. ----
  type VNodeType = 'source' | 'delay' | 'setvel' | 'move' | 'log' | 'setvar' | 'incvar' | 'ifvar';
  interface VNode { id: string; type: VNodeType; x: number; y: number; params: Record<string, string> }
  const [mode, setMode] = useState<'text' | 'visual'>('text');
  const [vnodes, setVnodes] = useState<VNode[]>(() => {
    try {
      const raw = localStorage.getItem('niu-visual-script-v1');
      const p: unknown = raw ? JSON.parse(raw) : null;
      if (p && typeof p === 'object' && Array.isArray((p as { nodes?: unknown }).nodes)) {
        return (p as { nodes: VNode[] }).nodes;
      }
    } catch { /* fresh graph */ }
    return [
      { id: 'vs_src', type: 'source', x: 40, y: 60, params: {} },
      { id: 'vs_vel', type: 'setvel', x: 300, y: 60, params: { vx: '0', vy: '1.5', vz: '0' } },
    ];
  });
  const [vedges, setVedges] = useState<Array<[string, string]>>(() => {
    try {
      const raw = localStorage.getItem('niu-visual-script-v1');
      const p: unknown = raw ? JSON.parse(raw) : null;
      if (p && typeof p === 'object' && Array.isArray((p as { edges?: unknown }).edges)) {
        return (p as { edges: Array<[string, string]> }).edges;
      }
    } catch { /* fresh graph */ }
    return [['vs_src', 'vs_vel']];
  });
  useEffect(() => {
    try {
      localStorage.setItem('niu-visual-script-v1', JSON.stringify({ nodes: vnodes, edges: vedges }));
    } catch { /* storage unavailable */ }
  }, [vnodes, vedges]);
  const [wireFrom, setWireFrom] = useState<string | null>(null);
  const [compiledLines, setCompiledLines] = useState<string[]>([]);
  const vdragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);

  const addVNode = (type: VNodeType) => {
    const id = `vn_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    const defaults: Record<VNodeType, Record<string, string>> = {
      source: {},
      delay: { ticks: '3' },
      setvel: { vx: '0', vy: '1.5', vz: '0' },
      move: { gx: '0', gy: '2', gz: '0' },
      log: { text: 'hello from visual script {self}' },
      setvar: { name: 'count', value: '0' },
      incvar: { name: 'count', delta: '1' },
      ifvar: { source: 'count', op: 'ge', value: '3' },
    };
    setVnodes((prev) => [...prev, { id, type, x: 60 + (prev.length % 4) * 190, y: 60 + (prev.length % 3) * 90, params: defaults[type] }]);
  };

  const compileVisual = (): { lines: string[]; errors: string[] } => {
    const errors: string[] = [];
    const lines: string[] = [];
    const byId = new Map(vnodes.map((n) => [n.id, n]));
    const adj = new Map<string, string[]>();
    vedges.forEach(([a, b]) => {
      if (!byId.has(a) || !byId.has(b)) errors.push(`edge ${a}->${b} references a missing node`);
      adj.set(a, [...(adj.get(a) ?? []), b]);
    });
    const sources = vnodes.filter((n) => n.type === 'source');
    if (sources.length === 0) errors.push('no On Tick source node');
    const state = new Map<string, number>();
    let pendingDelay: string | null = null;
    const emit = (body: string) => {
      lines.push(pendingDelay ? `${pendingDelay} ${body}` : body);
      pendingDelay = null;
    };
    const visit = (id: string): void => {
      const s = state.get(id) ?? 0;
      if (s === 1) {
        errors.push('graph contains a cycle');
        return;
      }
      if (s === 2) return;
      state.set(id, 1);
      const n = byId.get(id);
      if (n) {
        if (n.type === 'delay') {
          const ticks = Math.max(1, Math.floor(Number(n.params.ticks ?? '1') || 1));
          pendingDelay = `@every ${ticks}`;
        } else if (n.type === 'setvel') {
          emit(`apply_editor_command set_velocity id={self} vx=${n.params.vx ?? '0'} vy=${n.params.vy ?? '0'} vz=${n.params.vz ?? '0'}`);
        } else if (n.type === 'move') {
          emit(`apply_editor_command transform id={self} pos=${n.params.gx ?? '0'},${n.params.gy ?? '0'},${n.params.gz ?? '0'}`);
        } else if (n.type === 'log') {
          emit(`log ${n.params.text ?? ''}`);
        } else if (n.type === 'setvar') {
          emit(`@set ${(n.params.name ?? 'var').trim() || 'var'} ${(n.params.value ?? '0').trim() || '0'}`);
        } else if (n.type === 'incvar') {
          emit(`@inc ${(n.params.name ?? 'var').trim() || 'var'} ${(n.params.delta ?? '1').trim() || '1'}`);
        } else if (n.type === 'ifvar') {
          // Branch: 1st outgoing wire = true branch, 2nd = false (dashed).
          if (pendingDelay) {
            errors.push('Delay before If is not supported — place the Delay inside a branch');
            pendingDelay = null;
          }
          const src = (n.params.source ?? 'count').trim() || 'count';
          const op = (n.params.op ?? 'ge').trim() || 'ge';
          const val = (n.params.value ?? '0').trim() || '0';
          lines.push(`@if ${src} ${op} ${val}`);
          const kids = adj.get(id) ?? [];
          if (kids[0]) visit(kids[0]);
          if (kids[1]) {
            lines.push('@else');
            visit(kids[1]);
          }
          if (kids.length > 2) errors.push('If node has more than 2 wires (1st = true, 2nd = false)');
          lines.push('@endif');
          state.set(id, 2);
          return;
        }
      }
      (adj.get(id) ?? []).forEach(visit);
      state.set(id, 2);
    };
    sources.forEach((s) => visit(s.id));
    if (lines.length === 0 && errors.length === 0) errors.push('graph emits no actions (wire source to an action node)');
    return { lines, errors };
  };

  const compileVisualGraph = () => {
    const { lines, errors } = compileVisual();
    if (errors.length > 0) {
      setCompiledLines([]);
      notify(`Visual compile failed: ${errors.join('; ')}`, 'warn');
      return;
    }
    setCompiledLines(lines);
    notify(`Visual graph compiled: ${lines.length} line(s)`, 'success');
  };

  const attachVisual = async () => {
    const target =
      selectedEntity && selectedEntity.id !== 'root_main' && selectedEntity.partKind !== 'root'
        ? selectedEntity
        : world.entities.find((e) => e.partKind !== 'root' && e.partKind !== 'env') ?? selectedEntity;
    if (!target) {
      notify('Select an entity first, then Attach Visual', 'warn');
      return;
    }
    const { lines, errors } = compileVisual();
    if (errors.length > 0) {
      notify(`Visual compile failed: ${errors.join('; ')}`, 'warn');
      return;
    }
    setCompiledLines(lines);
    const defined = await defineCoreScript('visual_main', lines);
    if (!defined) {
      notify('Visual attach needs the Rust bridge (script_define refused)', 'warn');
      return;
    }
    const res = await runBridgeCommands([`apply_editor_command attach_script id=${target.id} name=visual_main`]);
    if (res[0]?.ok) {
      addEntityComponent(target.id, 'Script:visual_main');
      notify(`Visual script attached to ${target.name} — ${lines.length} line(s) run every tick in core`, 'success');
      appendLog('Script', res[0].output, 'success');
    } else {
      notify(`Core refused attach: ${res[0]?.output ?? 'no response'}`, 'warn');
    }
  };

  return (
    <div className="flex h-full w-full min-h-0 bg-surface-dim select-none">
      {/* Left Dock: Scripts & Wasm Rules */}
      <aside className="bg-surface-container-low border-r border-outline-variant p-gutter-sm flex flex-col gap-gutter-xs min-h-0 overflow-y-auto font-mono text-mono-sm" style={{ width: leftWidth, flexShrink: 0 }}>
        <span className="font-title text-title-sm text-on-surface">Scripts</span>
        <details className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1 text-on-surface-variant">
          <summary className="cursor-pointer font-label text-label-sm">Syntax help</summary>
          <p className="mt-1 font-mono text-mono-xs leading-snug">
            One command per line (# comment). Use {'{self}'} for entity id, @set, @inc, @if / @else / @endif, and {'{var:name}'}.
          </p>
        </details>
        <div className="flex gap-gutter-2xs pb-gutter-xs border-b border-outline-variant">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-gutter-2xs text-on-surface focus:border-primary focus:outline-none"
          />
          <button
            type="button"
            onClick={() =>
              createVirtualFile(
                newName.endsWith('.json') ? 'res://data' : 'res://scripts',
                newName,
                newName.endsWith('.json') ? 'json' : 'script'
              )
            }
            className="shrink-0 px-gutter-xs py-gutter-2xs rounded-xs bg-surface-container-high border border-outline-variant hover:border-primary text-primary font-label text-label-sm"
          >
            + New
          </button>
        </div>

        <div className="flex flex-col gap-gutter-2xs">
          {codeFiles.map((f) => {
            const active = activeFile?.id === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedFileId(f.id)}
                className={`flex items-center justify-between text-left px-gutter-sm py-gutter-xs rounded-xs ${
                  active
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                <span className="truncate">{f.name}</span>
                <span className="text-mono-xs opacity-75">{f.kind}</span>
              </button>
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

      {/* Main Editor */}
      <main className="bg-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm min-w-0 min-h-0 font-mono text-mono-sm flex-1">
        <div className="flex items-center justify-between border-b border-outline-variant pb-gutter-xs shrink-0">
          <span className="font-title text-title-sm text-on-surface truncate">
            {activeFile ? `${activeFile.name} (Sandboxed Wasm / Rust Schema)` : 'No file selected'}
          </span>
          <div className="flex items-center gap-gutter-xs shrink-0">
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`px-gutter-sm py-gutter-2xs rounded-xs border font-label text-label-sm ${mode === 'text' ? 'bg-secondary-container border-primary/50 text-on-secondary-container' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container-high'}`}
            >
              Text
            </button>
            <button
              type="button"
              onClick={() => setMode('visual')}
              className={`px-gutter-sm py-gutter-2xs rounded-xs border font-label text-label-sm ${mode === 'visual' ? 'bg-secondary-container border-primary/50 text-on-secondary-container' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container-high'}`}
            >
              Visual
            </button>
            <button
              type="button"
              onClick={() => void runScript()}
              className="px-gutter-sm py-gutter-2xs rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:bg-surface-container-high font-label text-label-sm"
            >
              Run Script
            </button>
            <button
              type="button"
              onClick={attachScript}
              className="px-gutter-sm py-gutter-2xs rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:bg-surface-container-high font-label text-label-sm"
            >
              Attach to Selected
            </button>
            <button
              type="button"
              onClick={saveScript}
              className="px-gutter-sm py-gutter-2xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              Save Script
            </button>
          </div>
        </div>

        {mode === 'text' ? (
          <textarea
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            spellCheck={false}
            className="w-full flex-1 resize-none bg-surface-container border border-outline-variant rounded-xs p-gutter-sm text-on-surface font-mono text-mono-sm leading-relaxed focus:border-primary focus:outline-none"
          />
        ) : (
          <div className="flex flex-col flex-1 min-h-0 gap-gutter-xs">
            <div className="flex flex-wrap items-center gap-gutter-2xs shrink-0">
              <span className="text-on-surface-variant">Add node:</span>
              {([
                ['source', 'On Tick'],
                ['delay', 'Delay (@every)'],
                ['setvel', 'Set Velocity'],
                ['move', 'Move To'],
                ['log', 'Log'],
                ['setvar', 'Set Var'],
                ['incvar', 'Increment Var'],
                ['ifvar', 'If (branch)'],
              ] as Array<[VNodeType, string]>).map(([t, lbl]) => (
                <button key={t} type="button" onClick={() => addVNode(t)} className="px-gutter-sm py-gutter-2xs rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:border-primary font-label text-label-sm">
                  + {lbl}
                </button>
              ))}
              <button type="button" onClick={compileVisualGraph} className="px-gutter-sm py-gutter-2xs rounded-xs bg-primary-container text-on-primary-container hover:brightness-110 font-label text-label-sm">
                Compile Graph
              </button>
              <button type="button" onClick={() => void attachVisual()} className="px-gutter-sm py-gutter-2xs rounded-xs bg-secondary-container text-on-secondary-container hover:brightness-110 font-label text-label-sm">
                Attach Visual to Selected
              </button>
              <span className="text-on-surface-variant">{wireFrom ? `wiring from ${wireFrom} — click a target node` : 'drag headers to move · → to wire · × deletes · If: 1st wire = true, 2nd (dashed) = false'}</span>
            </div>
            <div
              className="relative flex-1 min-h-[240px] bg-surface-container border border-outline-variant rounded-xs overflow-hidden"
              style={{ backgroundImage: 'radial-gradient(#2B3139 1px, transparent 1px)', backgroundSize: '20px 20px' }}
              onPointerMove={(e) => {
                const d = vdragRef.current;
                if (!d) return;
                const rect = e.currentTarget.getBoundingClientRect();
                setVnodes((prev) => prev.map((n) => (n.id === d.id ? { ...n, x: Math.max(0, e.clientX - rect.left - d.dx), y: Math.max(0, e.clientY - rect.top - d.dy) } : n)));
              }}
              onPointerUp={() => {
                vdragRef.current = null;
              }}
            >
              <svg className="absolute inset-0 h-full w-full pointer-events-none">
                {vedges.map(([aId, bId]) => {
                  const a = vnodes.find((n) => n.id === aId);
                  const b = vnodes.find((n) => n.id === bId);
                  if (!a || !b) return null;
                  const fromIdx = vedges.filter(([x]) => x === aId).findIndex(([x, y]) => x === aId && y === bId);
                  const isFalseBranch = a.type === 'ifvar' && fromIdx === 1;
                  return (
                    <line key={`${aId}->${bId}`} x1={a.x + 176} y1={a.y + 24} x2={b.x} y2={b.y + 24} stroke={isFalseBranch ? '#D8C27A' : '#9ECAFF'} strokeWidth={2} strokeDasharray={isFalseBranch ? '5 3' : undefined} />
                  );
                })}
              </svg>
              {vnodes.map((n) => (
                <div
                  key={n.id}
                  className="absolute w-44 bg-surface-container-high border border-outline-variant rounded-xs shadow"
                  style={{ left: n.x, top: n.y }}
                >
                  <div
                    className="flex items-center justify-between px-gutter-xs py-gutter-2xs bg-surface-container-lowest border-b border-outline-variant cursor-grab"
                    onPointerDown={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      vdragRef.current = { id: n.id, dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                    }}
                  >
                    <span className="font-label text-label-sm text-on-surface truncate">
                      {n.type === 'source' ? 'On Tick' : n.type === 'delay' ? 'Delay' : n.type === 'setvel' ? 'Set Velocity' : n.type === 'move' ? 'Move To' : n.type === 'setvar' ? 'Set Var' : n.type === 'incvar' ? 'Increment Var' : n.type === 'ifvar' ? 'If' : 'Log'}
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title="Wire from this node"
                        onClick={() => setWireFrom(wireFrom === n.id ? null : n.id)}
                        className={`px-gutter-xs rounded-xs border ${wireFrom === n.id ? 'bg-primary-container text-on-primary-container border-primary' : 'border-outline-variant text-on-surface-variant'}`}
                      >
                        →
                      </button>
                      <button
                        type="button"
                        title="Connect incoming wire here"
                        onClick={() => {
                          if (!wireFrom || wireFrom === n.id) return;
                          setVedges((prev) => (prev.some(([a, b]) => a === wireFrom && b === n.id) ? prev : [...prev, [wireFrom, n.id]]));
                          setWireFrom(null);
                        }}
                        className="px-gutter-xs rounded-xs border border-outline-variant text-on-surface-variant"
                      >
                        ⇥
                      </button>
                      <button
                        type="button"
                        title="Delete node"
                        onClick={() => {
                          setVnodes((prev) => prev.filter((x) => x.id !== n.id));
                          setVedges((prev) => prev.filter(([a, b]) => a !== n.id && b !== n.id));
                        }}
                        className="px-gutter-xs rounded-xs border border-outline-variant text-on-surface-variant hover:text-error"
                      >
                        ×
                      </button>
                    </span>
                  </div>
                  <div className="p-gutter-xs flex flex-col gap-gutter-2xs">
                    {Object.entries(n.params).map(([k, v]) => (
                      <label key={k} className="flex items-center gap-gutter-2xs text-on-surface-variant">
                        <span className="w-10 shrink-0">{k}</span>
                        <input
                          value={v}
                          onChange={(e) =>
                            setVnodes((prev) => prev.map((x) => (x.id === n.id ? { ...x, params: { ...x.params, [k]: e.target.value } } : x)))
                          }
                          className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                        />
                      </label>
                    ))}
                    {n.type === 'source' && <span className="text-on-surface-variant">runs every tick</span>}
                  </div>
                </div>
              ))}
            </div>
            {compiledLines.length > 0 && (
              <>
                <PanelResizeRail
                  orientation="horizontal"
                  size={outputHeight}
                  minSize={64}
                  maxSize={380}
                  onResize={setOutputHeight}
                  invert
                />
                <pre className="shrink-0 overflow-y-auto bg-surface-container border border-outline-variant rounded-xs p-gutter-sm text-on-surface-variant whitespace-pre-wrap" style={{ height: outputHeight }}>
                  {compiledLines.join('\n')}
                </pre>
              </>
            )}
          </div>
        )}

        {error ? (
          <div className="bg-error-container border border-error rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-xs text-on-error-container shrink-0">
            Validation Error: {error}
          </div>
        ) : (
          <div className="bg-surface-container border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-xs text-success shrink-0">
            Ready · {scriptLines(draft).length} command line(s) · validation runs before save · {isElectron ? 'bridge: Electron (Rust core)' : 'bridge: mock preview (Run needs Electron)'}
          </div>
        )}
      </main>
    </div>
  );
};
