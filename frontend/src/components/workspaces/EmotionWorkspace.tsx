import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';

interface EmotionRow {
  kind: string;
  valence: number;
  intensity: number;
  half_life: number;
  target: string;
}

export const EmotionWorkspace: React.FC = () => {
  const {
    world,
    selectedEntity,
    runBridgeCommands,
    notify,
  } = useNiuEngine();

  const [emotions, setEmotions] = useState<EmotionRow[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [leftWidth, setLeftWidth] = useState(260);

  const loadEmotions = useCallback(async () => {
    if (!selectedAgentId) { setEmotions([]); return; }
    const res = await runBridgeCommands([`apply_editor_command agent_emotions id=${selectedAgentId}`]);
    const out = res[0]?.ok ? res[0].output : res[0]?.output ?? 'no response';
    if (out.includes('(none)')) { setEmotions([]); return; }
    const body = out.replace(/^ok:\s*agent\s+\d+\s+emotions:\s*/, '');
    const rows = body.split(' | ').filter(Boolean).map((line) => {
      const m = line.match(/^(\S+)\s+v=([\d.-]+)\s+i=([\d.-]+)\s+hl=([\d.-]+)tgt=(\S+)$/);
      if (!m) return null;
      return {
        kind: m[1],
        valence: parseFloat(m[2]),
        intensity: parseFloat(m[3]),
        half_life: parseFloat(m[4]),
        target: m[5] === 'none' ? '—' : m[5],
      };
    }).filter((r): r is EmotionRow => r !== null);
    setEmotions(rows);
  }, [runBridgeCommands, selectedAgentId]);

  useEffect(() => {
    void loadEmotions();
  }, [loadEmotions]);

  const agents = useMemo(() => {
    return world?.entities?.filter((e) => e.partKind === 'agent') ?? [];
  }, [world?.entities]);

  const valenceColor = (v: number) => {
    if (v > 0.3) return 'text-emotion-positive';
    if (v < -0.3) return 'text-emotion-negative';
    return 'text-emotion-neutral';
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
        {/* Left Panel: Agent Selection */ }
        <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Agent Emotions</span>
          </div>
          <div className="p-gutter-sm border-b border-outline-variant">
            <label className="block text-label-sm text-on-surface-variant mb-gutter-xxs">Select Agent</label>
            <select
              value={selectedAgentId ?? ''}
              onChange={(e) => setSelectedAgentId(e.target.value || null)}
              className="w-full bg-surface-container-highest border border-outline-variant rounded px-gutter-sm py-gutter-xs text-on-surface"
            >
              <option value="">-- Select Agent --</option>
              {agents.map((a) => (
                <option key={a.id} value={String(a.id)}>
                  Agent {a.id} · {a.name || 'unnamed'}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs">
            {selectedAgentId ? (
              <>
                {emotions.length === 0 ? (
                  <div className="text-center text-on-surface-variant py-gutter-lg">No emotions</div>
                ) : (
                  <div className="space-y-gutter-xxs">
                    {emotions.map((e, idx) => {
                      const vc = valenceColor(e.valence);
                      const dir = e.valence >= 0 ? '↑' : '↓';
                      return (
                        <div key={`${e.kind}-${idx}`} className="p-gutter-xs rounded border border-outline-variant/50 hover:border-primary/50 transition-colors">
                          <div className="flex items-center justify-between mb-gutter-xxs">
                            <span className={`font-label-md ${vc}`}>{e.kind}</span>
                            <span className={`font-mono text-mono-xs ${vc}`}>{dir} {Math.abs(e.valence).toFixed(2)}</span>
                          </div>
                          <div className="font-mono text-mono-xs text-on-surface-variant space-y-gutter-xxs">
                            <div>Intensity: {e.intensity.toFixed(2)} · Half-life: {e.half_life.toFixed(0)}t</div>
                            <div>Target: {e.target}</div>
                          </div>
                          <div className="w-full bg-surface-container-highest h-1 mt-gutter-xs rounded overflow-hidden">
                            <div
                              className={`h-full ${e.valence >= 0 ? 'bg-emotion-positive' : 'bg-emotion-negative'} transition-all duration-500`}
                              style={{ width: `${Math.min(e.intensity * 100, 100)}%` }}
                            ></div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <div className="text-center text-on-surface-variant py-gutter-lg">Select an agent to view emotions</div>
            )}
          </div>
        </aside>

        <PanelResizeRail minWidth={180} maxWidth={400} width={leftWidth} onWidthChange={setLeftWidth} orientation="vertical" />

        {/* Right Panel: Emotion Legend & Guide */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-surface-dim">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant">
            <span className="font-title text-title-sm text-on-surface">Emotion Guide</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-md space-y-gutter-md">
            <div className="bg-surface-container rounded-lg p-gutter-md border border-outline-variant">
              <div className="font-title text-title-md text-on-surface mb-gutter-sm">How emotions work</div>
              <div className="font-mono text-mono-sm text-on-surface-variant space-y-gutter-xs">
                <div>Emotions arise from specific events (theft→anger, promise_broken→betrayal, treated→gratitude, death→grief, etc.)</div>
                <div>Each emotion has a target entity (the agent it's about) and decays by half-life over time.</div>
                <div><span className="text-emotion-positive">▲</span> Positive = gratitude, trust, joy, affection</div>
                <div><span className="text-emotion-negative">▼</span> Negative = anger, betrayal, grief, fear</div>
                <div>Intensity drives behavior; high negative emotions can trigger aggression or flight.</div>
              </div>
            </div>
            <div className="bg-surface-container rounded-lg p-gutter-md border border-outline-variant">
              <div className="font-title text-title-md text-on-surface mb-gutter-sm">Valence color key</div>
              <div className="space-y-gutter-xs font-mono text-mono-sm">
                <div><span className="text-emotion-positive">●</span> Positive (&gt; +0.3): agent feels well-disposed toward target</div>
                <div><span className="text-emotion-neutral">●</span> Neutral (-0.3 to +0.3): mild or mixed feeling</div>
                <div><span className="text-emotion-negative">●</span> Negative (&lt; -0.3): agent feels ill-disposed toward target</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
