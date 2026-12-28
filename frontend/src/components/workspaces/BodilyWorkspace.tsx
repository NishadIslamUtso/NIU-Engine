import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';

const MAGIC_VERBS = ['thermal', 'kinetic', 'growth', 'vital', 'earth', 'light'];

export const BodilyWorkspace: React.FC = () => {
  const { world, selectedEntity, runBridgeCommands, stepSimTicks, setActiveWorkspace, notify } = useNiuEngine();

  const agents = useMemo(() => world?.entities?.filter((e) => e.partKind === 'agent') ?? [], [world?.entities]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [leftWidth, setLeftWidth] = useState(320);

  const [bodily, setBodily] = useState('');
  const [contagionStats, setContagionStats] = useState('');
  const [agentConditions, setAgentConditions] = useState('');
  const [infectDisorder, setInfectDisorder] = useState('flu');
  const [magicVerb, setMagicVerb] = useState('growth');
  const [magicTarget, setMagicTarget] = useState('');
  const [magicFlux, setMagicFlux] = useState(1.0);
  const [magicOut, setMagicOut] = useState('');

  useEffect(() => {
    if (selectedAgentId && agents.some((a) => String(a.id) === selectedAgentId)) return;
    if (selectedEntity?.partKind === 'agent') setSelectedAgentId(String(selectedEntity.id));
    else if (agents.length > 0) setSelectedAgentId(String(agents[0].id));
  }, [agents, selectedEntity, selectedAgentId]);

  useEffect(() => {
    if (!magicTarget && selectedEntity && selectedEntity.id !== 'root_main') {
      setMagicTarget(String(selectedEntity.id));
    } else if (!magicTarget && selectedAgentId) {
      setMagicTarget(selectedAgentId);
    }
  }, [selectedEntity, selectedAgentId, magicTarget]);

  const loadAll = useCallback(async () => {
    const cmds = ['contagion stats'];
    if (selectedAgentId) {
      cmds.push(`apply_editor_command agent_bodily id=${selectedAgentId}`);
      cmds.push(`contagion list ${selectedAgentId}`);
    }
    const res = await runBridgeCommands(cmds);
    setContagionStats(res[0]?.output ?? '');
    setBodily(selectedAgentId ? res[1]?.output ?? '' : '');
    setAgentConditions(selectedAgentId ? res[2]?.output ?? '' : '');
  }, [runBridgeCommands, selectedAgentId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const bodilyPairs = useMemo(() => {
    const pairs: Array<[string, number]> = [];
    if (!bodily) return pairs;
    const body = bodily.replace(/^ok:\s*agent\s+\d+\s+bodily:\s*/, '');
    for (const part of body.split(/\s+/)) {
      const m = part.match(/^([a-z_]+)=([\d.-]+)$/);
      if (m) pairs.push([m[1], parseFloat(m[2])]);
    }
    return pairs;
  }, [bodily]);

  const barTone = (key: string, val: number): 'pos' | 'mid' | 'neg' => {
    const normalized = val <= 1.0 && ['blood', 'health', 'willpower', 'hunger', 'thirst', 'fear', 'ill'].includes(key) ? val * 100 : val;
    if (['hunger', 'thirst', 'sleep', 'sleep_pressure', 'social', 'social_need', 'fear', 'ill', 'injury', 'pain'].includes(key)) {
      return normalized > 70 ? 'neg' : normalized > 40 ? 'mid' : 'pos';
    }
    if (['willpower', 'blood', 'health'].includes(key)) {
      return normalized < 30 ? 'neg' : normalized < 60 ? 'mid' : 'pos';
    }
    return 'mid';
  };
  const toneText = { pos: 'text-emotion-positive', mid: 'text-emotion-neutral', neg: 'text-emotion-negative' };
  const toneBg = { pos: 'bg-emotion-positive', mid: 'bg-emotion-neutral', neg: 'bg-emotion-negative' };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0 min-w-0">
        {/* Left Panel: Bodily Meters */}
        <aside
          className="bg-surface-container-low border-r border-outline-variant flex flex-col shrink-0 min-h-0 overflow-hidden"
          style={{ width: leftWidth }}
        >
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between gap-gutter-xs">
            <span className="font-title text-title-sm text-on-surface">Bodily State</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void loadAll()}
                className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
              >
                Refresh
              </button>
              <button
                type="button"
                onClick={() => {
                  stepSimTicks(10);
                  setTimeout(() => void loadAll(), 350);
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
              >
                +10t
              </button>
            </div>
          </div>

          <div className="p-gutter-sm border-b border-outline-variant">
            <select
              aria-label="Select agent"
              value={selectedAgentId ?? ''}
              onChange={(e) => setSelectedAgentId(e.target.value || null)}
              className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface"
            >
              <option value="">-- Select Agent --</option>
              {agents.map((a) => (
                <option key={a.id} value={String(a.id)}>
                  Agent {a.id} · {a.name || 'unnamed'}
                </option>
              ))}
            </select>
          </div>

          <div className="flex-1 overflow-y-auto p-gutter-sm">
            {!selectedAgentId ? (
              <div className="text-center font-body text-body-sm text-on-surface-variant py-gutter-lg">
                No agents in scene. Place a Villager from the 3D Palette.
              </div>
            ) : bodilyPairs.length === 0 ? (
              <div className="font-mono text-mono-xs text-on-surface-variant p-gutter-xs break-words">
                {bodily || 'No bodily data returned.'}
              </div>
            ) : (
              <div className="space-y-gutter-xs">
                {bodilyPairs.map(([key, val]) => {
                  const label = key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
                  const pct = val <= 1.0 && val >= 0 ? val * 100 : Math.min(Math.max(val, 0), 100);
                  const tone = barTone(key, val);
                  return (
                    <div key={key} className="border border-outline-variant rounded-xs p-gutter-xs bg-surface-container">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-label text-label-sm text-on-surface">{label}</span>
                        <span className={`font-mono text-mono-xs tabular-nums ${toneText[tone]}`}>{val.toFixed(2)}</span>
                      </div>
                      <div className="w-full bg-surface-container-highest h-2 rounded-xs overflow-hidden">
                        <div className={`h-full ${toneBg[tone]}`} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        <PanelResizeRail orientation="vertical" width={leftWidth} minWidth={220} maxWidth={560} onWidthChange={setLeftWidth} />

        {/* Right Panel: Contagion & Magic Cast */}
        <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden bg-surface-dim">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Contagion &amp; Magic</span>
            <button
              type="button"
              onClick={() => setActiveWorkspace('medical')}
              className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
            >
              Open Medical Lab →
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-gutter-md grid grid-cols-1 xl:grid-cols-2 gap-gutter-md content-start">
            <section className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
              <div className="font-title text-title-sm text-on-surface">Contagion Monitor</div>
              <div className="rounded-xs bg-surface-container-lowest p-gutter-xs font-mono text-mono-xs text-primary break-words">
                {contagionStats || 'No stats'}
              </div>
              <div className="rounded-xs bg-surface-container-lowest p-gutter-xs font-mono text-mono-xs text-on-surface-variant break-words">
                {agentConditions || 'Select an agent'}
              </div>
              <div className="flex gap-gutter-xs pt-1">
                <input
                  value={infectDisorder}
                  onChange={(e) => setInfectDisorder(e.target.value)}
                  placeholder="disorder id (e.g. flu)"
                  className="flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-sm text-on-surface"
                />
                <button
                  type="button"
                  disabled={!selectedAgentId || !infectDisorder.trim()}
                  onClick={async () => {
                    const res = await runBridgeCommands([`contagion infect ${selectedAgentId} ${infectDisorder.trim()} severity=0.6`]);
                    notify(res[0]?.output ?? 'Infected', res[0]?.ok ? 'success' : 'warn');
                    await loadAll();
                  }}
                  className="px-gutter-sm py-1 rounded-xs border border-error/60 bg-error-container text-on-error-container font-label text-label-sm disabled:opacity-40"
                >
                  Infect
                </button>
              </div>
            </section>

            <section className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
              <div className="font-title text-title-sm text-on-surface">Cast Magic (Core Solver)</div>
              <div className="grid grid-cols-3 gap-gutter-xs">
                <select
                  value={magicVerb}
                  onChange={(e) => setMagicVerb(e.target.value)}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-xs text-on-surface"
                >
                  {MAGIC_VERBS.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
                <input
                  value={magicTarget}
                  onChange={(e) => setMagicTarget(e.target.value)}
                  placeholder="target id"
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-xs text-on-surface"
                />
                <input
                  type="number"
                  step={0.5}
                  min={0.1}
                  max={100}
                  value={magicFlux}
                  onChange={(e) => setMagicFlux(Number(e.target.value))}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-xs text-on-surface tabular-nums"
                />
              </div>
              <button
                type="button"
                disabled={!selectedAgentId || !magicTarget.trim()}
                onClick={async () => {
                  const res = await runBridgeCommands([`cast ${magicVerb} ${selectedAgentId} ${magicTarget.trim()} ${magicFlux}`]);
                  setMagicOut(res[0]?.output ?? '');
                  notify(res[0]?.output ?? 'Cast', res[0]?.ok ? 'success' : 'warn');
                }}
                className="self-start px-gutter-sm py-1 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm disabled:opacity-40"
              >
                Cast Spell
              </button>
              {magicOut && (
                <div className="rounded-xs bg-surface-container-lowest p-gutter-xs font-mono text-mono-xs text-primary break-words">
                  {magicOut}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
