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

const RULE_PRESETS = [
  'no_hit',
  'no_trade',
  'no_give',
  'no_eat',
  'no_drink',
  'no_magic',
  'no_leave_home',
  'curfew:20:6',
];

const JOBS = ['none', 'farmer', 'lumberjack', 'builder', 'herbalist', 'trader', 'fisher', 'cook', 'herder'];

export const EmotionWorkspace: React.FC = () => {
  const { world, selectedEntity, runBridgeCommands, stepSimTicks, notify } = useNiuEngine();

  const agents = useMemo(() => world?.entities?.filter((e) => e.partKind === 'agent') ?? [], [world?.entities]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [leftWidth, setLeftWidth] = useState(320);

  const [emotions, setEmotions] = useState<EmotionRow[]>([]);
  const [rulesRaw, setRulesRaw] = useState('');
  const [rulesList, setRulesList] = useState<string[]>([]);
  const [violations, setViolations] = useState(0);
  const [displayRules, setDisplayRules] = useState<string[]>([]);
  const [jobRole, setJobRole] = useState('none');
  const [rankVal, setRankVal] = useState(0);
  const [customRule, setCustomRule] = useState('no_hit');
  const [drType, setDrType] = useState('hide_emotion');
  const [drTarget, setDrTarget] = useState('anger');
  const [drShow, setDrShow] = useState(false);
  const [dialogues, setDialogues] = useState<string[]>([]);
  const [dialogueOut, setDialogueOut] = useState('');

  // Auto-select matching 3D agent or first available agent
  useEffect(() => {
    if (selectedAgentId && agents.some((a) => String(a.id) === selectedAgentId)) return;
    if (selectedEntity?.partKind === 'agent') setSelectedAgentId(String(selectedEntity.id));
    else if (agents.length > 0) setSelectedAgentId(String(agents[0].id));
  }, [agents, selectedEntity, selectedAgentId]);

  const loadAll = useCallback(async () => {
    if (!selectedAgentId) {
      setEmotions([]);
      setRulesList([]);
      setDisplayRules([]);
      return;
    }
    const res = await runBridgeCommands([
      `apply_editor_command agent_emotions id=${selectedAgentId}`,
      `rule list ${selectedAgentId}`,
      `display_rule list ${selectedAgentId}`,
      `list_dialogues`,
    ]);

    const emOut = res[0]?.output ?? '';
    if (emOut.includes('(none)') || !res[0]?.ok) {
      setEmotions([]);
    } else {
      const body = emOut.replace(/^ok:\s*agent\s+\d+\s+emotions:\s*/, '');
      setEmotions(
        body
          .split(' | ')
          .filter(Boolean)
          .map((line) => {
            const m = line.match(/^(\S+)\s+v=([\d.-]+)\s+i=([\d.-]+)\s+hl=([\d.-]+)\s*tgt=(\S+)$/);
            if (!m) return null;
            return {
              kind: m[1],
              valence: parseFloat(m[2]),
              intensity: parseFloat(m[3]),
              half_life: parseFloat(m[4]),
              target: m[5] === 'none' ? '—' : m[5],
            };
          })
          .filter((r): r is EmotionRow => r !== null)
      );
    }

    const rOut = res[1]?.output ?? '';
    setRulesRaw(rOut);
    const rm = rOut.match(/rules=\[([^\]]*)\]\s+violations=(\d+)/);
    if (rm) {
      setRulesList(rm[1].split(',').map((s) => s.trim()).filter(Boolean));
      setViolations(Number(rm[2]) || 0);
    } else {
      setRulesList([]);
      setViolations(0);
    }

    const dOut = res[2]?.output ?? '';
    const dm = dOut.match(/display_rules=\[([^\]]*)\]/);
    setDisplayRules(dm ? dm[1].split(',').map((s) => s.trim()).filter(Boolean) : []);

    const dlgOut = res[3]?.output ?? '';
    const dlgBody = dlgOut.replace(/^ok:\s*dialogues:\s*/i, '').trim();
    setDialogues(
      dlgBody && dlgBody !== '(none)'
        ? dlgBody
            .split(/\s*\|\s*/)
            .map((entry) => entry.trim())
            .filter(Boolean)
            .map((entry) => entry.split(/\s+-\s+/)[0].trim())
            .filter((s) => s && !s.includes('no dialogue'))
        : []
    );
  }, [runBridgeCommands, selectedAgentId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runAction = async (cmd: string, okMsg: string) => {
    const res = await runBridgeCommands([cmd]);
    if (res[0]?.ok) notify(res[0].output || okMsg, 'success');
    else notify(res[0]?.output || 'Command refused', 'warn');
    await loadAll();
  };

  const valenceColor = (v: number) =>
    v > 0.3 ? 'text-emotion-positive' : v < -0.3 ? 'text-emotion-negative' : 'text-emotion-neutral';
  const valenceBarBg = (v: number) =>
    v > 0.3 ? 'bg-emotion-positive' : v < -0.3 ? 'bg-emotion-negative' : 'bg-emotion-neutral';

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0 min-w-0">
        {/* Left Panel: Agent Picker & Emotions */}
        <aside
          className="bg-surface-container-low border-r border-outline-variant flex flex-col shrink-0 min-h-0 overflow-hidden"
          style={{ width: leftWidth }}
        >
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between gap-gutter-xs">
            <span className="font-title text-title-sm text-on-surface">Emotions</span>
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
            ) : emotions.length === 0 ? (
              <div className="text-center font-body text-body-sm text-on-surface-variant py-gutter-lg">
                No active emotions yet. Step simulation ticks to generate events.
              </div>
            ) : (
              <div className="space-y-gutter-xs">
                {emotions.map((e, idx) => (
                  <div key={`${e.kind}-${idx}`} className="p-gutter-xs rounded-xs border border-outline-variant bg-surface-container">
                    <div className="flex items-center justify-between mb-1">
                      <span className={`font-label text-label-md ${valenceColor(e.valence)}`}>{e.kind}</span>
                      <span className={`font-mono text-mono-xs tabular-nums ${valenceColor(e.valence)}`}>
                        {e.valence >= 0 ? '▲' : '▼'} {e.valence.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between font-mono text-mono-xs text-on-surface-variant">
                      <span>I: {e.intensity.toFixed(2)} · HL: {e.half_life.toFixed(0)}t</span>
                      <span>→ {e.target}</span>
                    </div>
                    <div className="w-full bg-surface-container-highest h-1.5 mt-1 rounded-xs overflow-hidden">
                      <div
                        className={`h-full ${valenceBarBg(e.valence)}`}
                        style={{ width: `${Math.min(e.intensity * 100, 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        <PanelResizeRail orientation="vertical" width={leftWidth} minWidth={220} maxWidth={560} onWidthChange={setLeftWidth} />

        {/* Right Panel: Live Controls for Rules, Display Rules, Job/Rank & Dialogue */}
        <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden bg-surface-dim">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Rules, Social &amp; Dialogue</span>
            <span className="font-mono text-mono-xs text-on-surface-variant">
              Violations: <strong className="text-on-surface tabular-nums">{violations}</strong>
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-gutter-md grid grid-cols-1 xl:grid-cols-2 gap-gutter-md content-start">
            {/* Regulation Rules */}
            <section className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
              <div className="font-title text-title-sm text-on-surface">Regulation Rules</div>
              <div className="flex gap-gutter-xs">
                <input
                  list="niu-rule-presets"
                  value={customRule}
                  onChange={(e) => setCustomRule(e.target.value)}
                  className="flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-sm text-on-surface"
                  placeholder="no_hit"
                />
                <datalist id="niu-rule-presets">
                  {RULE_PRESETS.map((r) => (
                    <option key={r} value={r} />
                  ))}
                </datalist>
                <button
                  type="button"
                  disabled={!selectedAgentId || !customRule.trim()}
                  onClick={() => void runAction(`rule add ${selectedAgentId} ${customRule.trim()}`, 'Rule added')}
                  className="px-gutter-sm py-1 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm disabled:opacity-40"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {rulesList.length === 0 ? (
                  <span className="font-mono text-mono-xs text-on-surface-variant">{rulesRaw || 'No rules assigned'}</span>
                ) : (
                  rulesList.map((rule) => (
                    <span key={rule} className="inline-flex items-center gap-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-xs text-primary">
                      {rule}
                      <button
                        type="button"
                        aria-label={`Remove ${rule}`}
                        onClick={() => void runAction(`rule remove ${selectedAgentId} ${rule}`, 'Rule removed')}
                        className="text-on-surface-variant hover:text-error"
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
            </section>

            {/* Job & Rank */}
            <section className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
              <div className="font-title text-title-sm text-on-surface">Job &amp; Rank</div>
              <div className="flex gap-gutter-xs items-center">
                <select
                  value={jobRole}
                  onChange={(e) => setJobRole(e.target.value)}
                  className="flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-sm text-on-surface"
                >
                  {JOBS.map((j) => (
                    <option key={j} value={j}>{j}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedAgentId}
                  onClick={() => void runAction(`job ${selectedAgentId} ${jobRole}`, 'Job assigned')}
                  className="px-gutter-sm py-1 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm disabled:opacity-40"
                >
                  Set Job
                </button>
              </div>
              <div className="flex gap-gutter-xs items-center">
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={rankVal}
                  onChange={(e) => setRankVal(Number(e.target.value))}
                  className="w-24 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-sm text-on-surface tabular-nums"
                />
                <button
                  type="button"
                  disabled={!selectedAgentId}
                  onClick={() => void runAction(`rank id=${selectedAgentId} rank=${rankVal}`, 'Rank updated')}
                  className="px-gutter-sm py-1 rounded-xs border border-outline-variant bg-surface-container-high text-on-surface font-label text-label-sm hover:border-primary disabled:opacity-40"
                >
                  Set Rank
                </button>
              </div>
            </section>

            {/* Display Rules */}
            <section className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
              <div className="font-title text-title-sm text-on-surface">Display Rules</div>
              <div className="grid grid-cols-[1fr_1fr_auto] gap-gutter-xs items-center">
                <input
                  value={drType}
                  onChange={(e) => setDrType(e.target.value)}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-xs text-on-surface"
                  placeholder="rule_type"
                />
                <input
                  value={drTarget}
                  onChange={(e) => setDrTarget(e.target.value)}
                  className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 font-mono text-mono-xs text-on-surface"
                  placeholder="target_kind"
                />
                <label className="inline-flex items-center gap-1 font-mono text-mono-xs text-on-surface-variant">
                  <input type="checkbox" checked={drShow} onChange={(e) => setDrShow(e.target.checked)} />
                  show
                </label>
              </div>
              <button
                type="button"
                disabled={!selectedAgentId}
                onClick={() => void runAction(`display_rule add ${selectedAgentId} ${drType} ${drTarget} none ${drShow} always 1.0`, 'Display rule added')}
                className="self-start px-gutter-sm py-1 rounded-xs border border-outline-variant bg-surface-container-high font-label text-label-sm text-on-surface hover:border-primary disabled:opacity-40"
              >
                Add Display Rule
              </button>
              <div className="flex flex-col gap-1 font-mono text-mono-xs text-on-surface-variant">
                {displayRules.length === 0 ? <span>None</span> : displayRules.map((d) => <div key={d} className="truncate text-primary">{d}</div>)}
              </div>
            </section>

            {/* Dialogue Trigger & Interactive Response */}
            <section className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
              <div className="font-title text-title-sm text-on-surface">Dialogue</div>
              <div className="flex flex-wrap gap-1">
                {dialogues.length === 0 ? (
                  <span className="font-mono text-mono-xs text-on-surface-variant">No dialogues loaded</span>
                ) : (
                  dialogues.slice(0, 10).map((dlg) => (
                    <button
                      key={dlg}
                      type="button"
                      disabled={!selectedAgentId}
                      onClick={async () => {
                        const res = await runBridgeCommands([`dialogue_start id=${selectedAgentId} dialogue=${dlg}`]);
                        setDialogueOut(res[0]?.output ?? '');
                      }}
                      className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-xs text-primary hover:border-primary disabled:opacity-40"
                    >
                      {dlg}
                    </button>
                  ))
                )}
              </div>
              {dialogueOut && (
                <>
                  <pre className="max-h-28 overflow-auto rounded-xs bg-surface-container-lowest p-gutter-xs font-mono text-mono-xs text-on-surface-variant whitespace-pre-wrap">
                    {dialogueOut}
                  </pre>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-mono text-mono-xs text-on-surface-variant">Respond:</span>
                    {(() => {
                      const jsonIdx = dialogueOut.indexOf('{');
                      let parsedResps: Array<{ id: string; text: string }> = [];
                      if (jsonIdx >= 0) {
                        try {
                          const obj = JSON.parse(dialogueOut.slice(jsonIdx));
                          if (Array.isArray(obj?.responses)) parsedResps = obj.responses;
                        } catch { /* ignore */ }
                      }
                      if (parsedResps.length > 0) {
                        return parsedResps.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            disabled={!selectedAgentId}
                            onClick={async () => {
                              const res = await runBridgeCommands([`dialogue_respond id=${selectedAgentId} response=${r.id}`]);
                              setDialogueOut(res[0]?.output ?? '');
                              await loadAll();
                            }}
                            className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-mono text-mono-xs text-on-surface hover:border-primary disabled:opacity-40"
                          >
                            {r.text}
                          </button>
                        ));
                      }
                      return [0, 1, 2].map((idx) => (
                        <button
                          key={idx}
                          type="button"
                          disabled={!selectedAgentId}
                          onClick={async () => {
                            const res = await runBridgeCommands([`dialogue_respond id=${selectedAgentId} choice=${idx}`]);
                            setDialogueOut(res[0]?.output ?? '');
                            await loadAll();
                          }}
                          className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-mono text-mono-xs text-on-surface hover:border-primary disabled:opacity-40"
                        >
                          Choice {idx + 1}
                        </button>
                      ));
                    })()}
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
