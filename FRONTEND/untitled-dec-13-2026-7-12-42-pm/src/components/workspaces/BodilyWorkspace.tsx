import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';

export const BodilyWorkspace: React.FC = () => {
  const {
    world,
    selectedEntity,
    runBridgeCommands,
    notify,
  } = useNiuEngine();

  const [bodily, setBodily] = useState<string>('');
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [leftWidth, setLeftWidth] = useState(260);

  const loadBodily = useCallback(async () => {
    if (!selectedAgentId) { setBodily(''); return; }
    const res = await runBridgeCommands([`apply_editor_command agent_bodily id=${selectedAgentId}`]);
    const out = res[0]?.ok ? res[0].output : res[0]?.output ?? 'no response';
    setBodily(out);
  }, [runBridgeCommands, selectedAgentId]);

  useEffect(() => {
    void loadBodily();
  }, [loadBodily]);

  const agents = useMemo(() => {
    return world?.entities?.filter((e) => e.partKind === 'agent') ?? [];
  }, [world?.entities]);

  // Parse bodily output into key-value pairs
  const bodilyPairs = useMemo(() => {
    const pairs: Array<[string, number]> = [];
    if (!bodily) return pairs;
    const body = bodily.replace(/^ok:\s*agent\s+\d+\s+bodily:\s*/, '');
    for (const part of body.split(' ')) {
      const m = part.match(/^([a-z_]+)=([\d.-]+)$/);
      if (m) pairs.push([m[1], parseFloat(m[2])]);
    }
    return pairs;
  }, [bodily]);

  const barColor = (key: string, val: number) => {
    // Danger thresholds: hunger/thirst/sleep/social/fear/ill high = bad; willpower/blood/health low = bad
    if (['hunger','thirst','sleep_pressure','social_need','fear','ill'].includes(key)) return val > 70 ? 'text-emotion-negative' : val > 40 ? 'text-emotion-neutral' : 'text-emotion-positive';
    if (['willpower','blood','health'].includes(key)) return val < 30 ? 'text-emotion-negative' : val < 60 ? 'text-emotion-neutral' : 'text-emotion-positive';
    return 'text-on-surface';
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
        {/* Left Panel: Agent Selection */ }
        <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Bodily State</span>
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
              bodilyPairs.length === 0 ? (
                <div className="text-center text-on-surface-variant py-gutter-lg">No bodily data</div>
              ) : (
                <div className="space-y-gutter-sm">
                  {bodilyPairs.map(([key, val]) => {
                    const label = key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
                    const clamped = Math.min(Math.max(val, 0), 100);
                    return (
                      <div key={key} className="border border-outline-variant/50 rounded-lg p-gutter-sm bg-surface-container">
                        <div className="flex items-center justify-between mb-gutter-xxs">
                          <span className="font-label-sm text-on-surface">{label}</span>
                          <span className={`font-mono text-mono-xs ${barColor(key, val)}`}>{val.toFixed(1)}</span>
                        </div>
                        <div className="w-full bg-surface-container-highest h-2 rounded overflow-hidden">
                          <div
                            className={`h-full ${barColor(key, val)} transition-all duration-500`}
                            style={{ width: `${clamped}%` }}
                          ></div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="text-center text-on-surface-variant py-gutter-lg">Select an agent to view bodily state</div>
            )}
          </div>
        </aside>

        <PanelResizeRail minWidth={180} maxWidth={400} width={leftWidth} onWidthChange={setLeftWidth} orientation="vertical" />

        {/* Right Panel: Bodily Coupling Guide */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-surface-dim">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant">
            <span className="font-title text-title-sm text-on-surface">Coupling Guide</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-md space-y-gutter-md">
            <div className="bg-surface-container rounded-lg p-gutter-md border border-outline-variant">
              <div className="font-title text-title-md text-on-surface mb-gutter-sm">How bodily coupling works</div>
              <div className="font-mono text-mono-sm text-on-surface-variant space-y-gutter-xs">
                <div><strong>Blood → Shock → Consciousness:</strong> Deep cuts bleed; blood &lt; 0.3 forces unconsciousness (rest only), drains willpower & attention.</div>
                <div><strong>Temperature → Digestion:</strong> Cold increases hunger burn; heat increases thirst.</div>
                <div><strong>Injury → Pain → Behavior:</strong> Pain increases fear, drains willpower, reduces attention, forces rest.</div>
                <div><strong>Illness → Willpower/Attention:</strong> Sickness reduces willpower budget and attention capacity.</div>
              </div>
            </div>
            <div className="bg-surface-container rounded-lg p-gutter-md border border-outline-variant">
              <div className="font-title text-title-md text-on-surface mb-gutter-sm">Bar color key</div>
              <div className="space-y-gutter-xs font-mono text-mono-sm">
                <div><span className="text-emotion-negative">●</span> Danger: high need (hunger/thirst/fear/etc.) or low resource (willpower/blood/health)</div>
                <div><span className="text-emotion-neutral">●</span> Caution: moderate levels</div>
                <div><span className="text-emotion-positive">●</span> Good: healthy levels</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
