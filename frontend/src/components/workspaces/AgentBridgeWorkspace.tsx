import React, { useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';
import { loadLlmConfig, NpcPersonSummary, saveLlmConfig, talkToNpc } from '../../utils/npcVoiceLlm';

// Command templates are built inside the component from the live
// selection (see AgentBridgeWorkspace) so they target real core entities.

export const AgentBridgeWorkspace: React.FC = () => {
  const {
    executeCliCommand,
    agentProposals,
    applyAgentProposal,
    rejectAgentProposal,
    applyBatchMacro,
    bridgeStatus,
    probeLocalBridge,
    pullBridgeSnapshot,
    deterministicHash,
    world,
    undoStack,
    runBridgeCommands,
    notify,
  } = useNiuEngine();

  const selectedEntityId =
    world.selectedId && world.selectedId !== 'root_main'
      ? world.selectedId
      : (world.entities[0]?.id ?? '<entity-id>');
  const QUICK_COMMANDS = [
    'apply_editor_command spawn_entity kind=barrel name=buoy_prop_03 x=0.5 z=0.5',
    `apply_editor_command set_exposure id=${selectedEntityId} years=8.5 sunUv=0.8 hydration=0.6 saltMolKg=0.68`,
    'apply_editor_command expand_terrain dir=east cells=10',
    'apply_editor_command step_sim ticks=10',
  ];

  const [cliInput, setCliInput] = useState(QUICK_COMMANDS[0]);
  const [leftWidth, setLeftWidth] = useState(400);
  const [rightWidth, setRightWidth] = useState(360);
  const [macroHeight, setMacroHeight] = useState(250);
  const [cliResults, setCliResults] = useState<Array<{ cmd: string; ok: boolean; out: string }>>([
    {
      cmd: 'status --bridge',
      ok: true,
      out: 'AI Agent & Automation Bridge ready. All editor commands record Undo/Redo transactions.',
    },
  ]);
  const [llmCfg, setLlmCfg] = useState(() => loadLlmConfig());
  const [npcPrompt, setNpcPrompt] = useState('How are you doing today and what do you remember?');
  const [npcReply, setNpcReply] = useState<{ text: string; source: string; spoke: boolean } | null>(null);
  const [npcBusy, setNpcBusy] = useState(false);

  const firstAgent = world.entities.find((e) => e.partKind === 'agent');
  const activeNpc =
    world.entities.find((e) => e.id === world.selectedId && e.partKind === 'agent') ?? firstAgent ?? null;

  const handleNpcTalk = async () => {
    if (!activeNpc || npcBusy) return;
    setNpcBusy(true);
    try {
      let person: NpcPersonSummary | null = null;
      try {
        const res = await runBridgeCommands([`person ${activeNpc.id}`]);
        if (res[0]?.ok && res[0].output) {
          person = JSON.parse(res[0].output) as NpcPersonSummary;
        }
      } catch {
        /* fallback cleanly */
      }
      const out = await talkToNpc(person, activeNpc.name || `Villager ${activeNpc.id}`, npcPrompt, llmCfg);
      setNpcReply({ text: out.reply, source: out.source, spoke: out.spoke });
    } finally {
      setNpcBusy(false);
    }
  };

  const handleMicListen = () => {
    const SR = (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any })
      .SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;
    if (!SR) {
      notify('Speech recognition unavailable in this runtime; type your question instead.', 'warn');
      return;
    }
    const rec = new SR();
    rec.lang = 'en-US';
    rec.onresult = (ev: any) => {
      const heard = ev?.results?.[0]?.[0]?.transcript;
      if (heard) setNpcPrompt(String(heard));
    };
    rec.start();
  };

  const runCli = () => {
    const res = executeCliCommand(cliInput);
    setCliResults((prev) => [{ cmd: cliInput, ok: res.ok, out: res.output }, ...prev.slice(0, 24)]);
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      {/* Top Toolbar */}
      <div className="h-8 bg-surface-container-low border-b border-outline-variant px-gutter-md flex items-center justify-between gap-gutter-sm shrink-0">
        <div className="flex items-center gap-gutter-xs min-w-0">
          <span className="material-symbols-outlined text-[15px] text-primary">smart_toy</span>
          <span className="font-title text-title-sm text-on-surface truncate">
            AI Agent &amp; Automation Bridge (apply_editor_command · MCP / Live Bridge)
          </span>
          <span
            className={`font-mono text-mono-sm shrink-0 ${
              bridgeStatus.mode === 'Embedded Core' ? 'text-success' : 'text-tertiary'
            }`}
          >
            [{bridgeStatus.mode}]
          </span>
        </div>

        <div className="flex items-center gap-gutter-xs shrink-0">
          <span className="hidden lg:inline font-mono text-mono-sm text-on-surface-variant mr-gutter-xs">
            Hash: <strong className="text-on-surface">{deterministicHash}</strong>
          </span>
          <button
            type="button"
            onClick={() => probeLocalBridge()}
            className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
          >
            Connect Rust Bridge
          </button>
          <button
            type="button"
            onClick={() => pullBridgeSnapshot()}
            className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
          >
            Pull Snapshot
          </button>
          <button
            type="button"
            onClick={() => {
              const ctx = {
                selectedId: world.selectedId,
                activeChunk: world.activeChunk,
                terrainSizeM: [world.terrain.width, world.terrain.depth],
                entities: world.entities.map((e) => ({
                  id: e.id,
                  name: e.name,
                  pos: e.position,
                  material: e.material,
                  condition: e.condition,
                })),
              };
              navigator.clipboard?.writeText(JSON.stringify(ctx, null, 2)).catch(() => {});
              notify('Copied compact AI-agent world context JSON', 'success');
            }}
            className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
          >
            Copy World Context JSON
          </button>
        </div>
      </div>

      {/* 3-Column Resizable Workbench */}
      <div className="flex flex-1 min-h-0 min-w-0 bg-surface-container-lowest">
        {/* Column 1: CLI / MCP Executor */}
        <section className="flex flex-col min-h-0 shrink-0 bg-surface-container-low" style={{ width: leftWidth }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
            Direct CLI / MCP Command Executor
          </div>
          <div className="p-gutter-sm flex flex-col gap-gutter-sm flex-1 min-h-0">
            <div className="flex gap-gutter-xs">
              <input
                value={cliInput}
                onChange={(e) => setCliInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') runCli();
                }}
                className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
              />
              <button
                type="button"
                onClick={runCli}
                className="px-gutter-sm py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
              >
                Execute
              </button>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Command Templates
              </span>
              {QUICK_COMMANDS.map((cmd, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setCliInput(cmd)}
                  className="truncate bg-surface-container border border-outline-variant hover:border-primary rounded-xs px-gutter-xs py-1 text-left font-mono text-mono-xs text-primary"
                >
                  {cmd}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto bg-surface-container-lowest border border-outline-variant rounded-xs p-gutter-sm font-mono text-mono-sm flex flex-col gap-gutter-xs">
              {cliResults.map((r, i) => (
                <div key={i} className="border-b border-outline-variant/50 pb-1">
                  <div className="text-on-surface-variant">&gt; {r.cmd}</div>
                  <div className={r.ok ? 'text-success' : 'text-error'}>{r.out}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <PanelResizeRail orientation="vertical" width={leftWidth} minWidth={240} maxWidth={700} onWidthChange={setLeftWidth} />

        {/* Column 2: Scene-Diff Proposals */}
        <section className="flex flex-1 flex-col min-h-0 min-w-0 bg-surface-container-lowest">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
            Agent Scene-Diff Proposals (Approve / Reject)
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-sm flex flex-col gap-gutter-sm">
            {agentProposals.map((prop) => (
              <div
                key={prop.id}
                className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-title text-title-sm text-on-surface">{prop.agentName}</span>
                  <span
                    className={`font-mono text-mono-sm uppercase ${
                      prop.status === 'applied'
                        ? 'text-success'
                        : prop.status === 'rejected'
                          ? 'text-error'
                          : 'text-tertiary'
                    }`}
                  >
                    {prop.status}
                  </span>
                </div>
                <p className="font-body text-body-sm text-on-surface-variant">{prop.summary}</p>
                <div className="flex flex-col gap-1">
                  {prop.ops.map((op) => (
                    <div
                      key={op.id}
                      className="bg-surface-container-lowest border border-outline-variant rounded-xs p-gutter-xs font-mono text-mono-xs"
                    >
                      <div className="text-on-surface">{op.description}</div>
                      <div className="text-primary">{op.cliCommand}</div>
                    </div>
                  ))}
                </div>
                {prop.status === 'pending' && (
                  <div className="flex gap-gutter-xs pt-1">
                    <button
                      type="button"
                      onClick={() => applyAgentProposal(prop.id)}
                      className="flex-1 py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
                    >
                      Approve &amp; Commit Undoable Diff
                    </button>
                    <button
                      type="button"
                      onClick={() => rejectAgentProposal(prop.id)}
                      className="px-gutter-sm py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant hover:border-error text-error font-label text-label-sm"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        <PanelResizeRail orientation="vertical" width={rightWidth} minWidth={220} maxWidth={600} onWidthChange={setRightWidth} invert />

        {/* Column 3: Batch Macros & CLI Undo Stream */}
        <section className="flex flex-col min-h-0 shrink-0 bg-surface-container-low" style={{ width: rightWidth }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">Batch Macros</span>
            <span className="rounded-xs border border-success/50 bg-success/10 px-1.5 py-0.5 font-mono text-[10px] text-success shrink-0">RPC :19420</span>
          </div>
          <div className="p-gutter-sm flex flex-col gap-gutter-xs overflow-y-auto shrink-0" style={{ height: macroHeight }}>
            <button
              type="button"
              onClick={() => applyBatchMacro('moss_timber')}
              className="w-full bg-surface-container border border-outline-variant hover:border-primary rounded-xs p-gutter-xs text-left"
            >
              <div className="font-label text-label-md text-on-surface">
                Colonize All Timber with CoastalMoss
              </div>
              <div className="font-body text-body-sm text-on-surface-variant">
                Applies Organism:CoastalMoss (26%) to WoodPlanks &amp; PineWood entities.
              </div>
            </button>
            <button
              type="button"
              onClick={() => applyBatchMacro('salt_expose_all')}
              className="w-full bg-surface-container border border-outline-variant hover:border-primary rounded-xs p-gutter-xs text-left"
            >
              <div className="font-label text-label-md text-on-surface">
                Advance Coastal Aging +2.0 Years (All Entities)
              </div>
              <div className="font-body text-body-sm text-on-surface-variant">
                Syncs ambient salinity and recomputes MPa toughness across the scene.
              </div>
            </button>
            <button
              type="button"
              onClick={() => applyBatchMacro('ground_all_props')}
              className="w-full bg-surface-container border border-outline-variant hover:border-primary rounded-xs p-gutter-xs text-left"
            >
              <div className="font-label text-label-md text-on-surface">
                Snap-Ground All Entities to Sculpted Terrain
              </div>
              <div className="font-body text-body-sm text-on-surface-variant">
                Samples bilinear heightfield Y at every entity&apos;s (X, Z) coordinate.
              </div>
            </button>
          </div>

          <PanelResizeRail
            orientation="horizontal"
            size={macroHeight}
            minSize={110}
            maxSize={520}
            onResize={setMacroHeight}
          />

          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-t border-outline-variant font-title text-title-sm text-on-surface flex items-center justify-between shrink-0">
            <span>NPC Talk &amp; Voice (Local LLM / SAPI TTS)</span>
            <span className="font-mono text-mono-xs text-primary truncate max-w-[140px]">
              {activeNpc ? activeNpc.name : 'No agent'}
            </span>
          </div>
          <div className="p-gutter-sm flex flex-col gap-1.5 border-b border-outline-variant bg-surface-container-lowest shrink-0">
            {activeNpc && (
              <div className="grid grid-cols-4 gap-1">
                <select
                  aria-label="Bridge NPC LOD"
                  defaultValue="2"
                  onChange={async (e) => {
                    const res = await runBridgeCommands([`npc_lod ${activeNpc.id} ${e.target.value}`]);
                    setCliResults((prev) => [{ cmd: `npc_lod ${activeNpc.id} ${e.target.value}`, ok: Boolean(res[0]?.ok), out: res[0]?.output ?? '' }, ...prev]);
                  }}
                  className="bg-surface-container border border-outline-variant rounded-xs px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                >
                  <option value="0">LOD 0</option>
                  <option value="1">LOD 1</option>
                  <option value="2">LOD 2</option>
                </select>
                <select
                  aria-label="Bridge NPC mode"
                  defaultValue="free"
                  onChange={async (e) => {
                    const res = await runBridgeCommands([`npc_mode ${activeNpc.id} ${e.target.value}`]);
                    setCliResults((prev) => [{ cmd: `npc_mode ${activeNpc.id} ${e.target.value}`, ok: Boolean(res[0]?.ok), out: res[0]?.output ?? '' }, ...prev]);
                  }}
                  className="bg-surface-container border border-outline-variant rounded-xs px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                >
                  <option value="free">Free</option>
                  <option value="scripted">Scripted</option>
                  <option value="authored">Authored</option>
                </select>
                <select
                  aria-label="Bridge NPC species"
                  defaultValue="human"
                  onChange={async (e) => {
                    const res = await runBridgeCommands([`npc_species ${activeNpc.id} ${e.target.value}`]);
                    setCliResults((prev) => [{ cmd: `npc_species ${activeNpc.id} ${e.target.value}`, ok: Boolean(res[0]?.ok), out: res[0]?.output ?? '' }, ...prev]);
                  }}
                  className="bg-surface-container border border-outline-variant rounded-xs px-1 py-0.5 font-mono text-mono-xs text-on-surface"
                >
                  {['human', 'livestock', 'canine', 'feline', 'rodent', 'avian', 'aquatic', 'insect', 'mythic'].map((sp) => (
                    <option key={sp} value={sp}>{sp}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await runBridgeCommands([`npc_randomize ${activeNpc.id}`]);
                    setCliResults((prev) => [{ cmd: `npc_randomize ${activeNpc.id}`, ok: Boolean(res[0]?.ok), out: res[0]?.output ?? '' }, ...prev]);
                  }}
                  className="rounded-xs border border-outline-variant bg-surface-container px-1 py-0.5 font-label text-label-sm text-on-surface-variant hover:text-primary"
                >
                  Random
                </button>
              </div>
            )}
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={async () => {
                  const res = await runBridgeCommands(['economy_stats']);
                  setCliResults((prev) => [{ cmd: 'economy_stats', ok: Boolean(res[0]?.ok), out: res[0]?.output ?? '' }, ...prev]);
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-1.5 py-0.5 font-label text-label-sm text-primary hover:border-primary"
              >
                Economy Stats
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await runBridgeCommands(['politics_stats']);
                  setCliResults((prev) => [{ cmd: 'politics_stats', ok: Boolean(res[0]?.ok), out: res[0]?.output ?? '' }, ...prev]);
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-1.5 py-0.5 font-label text-label-sm text-primary hover:border-primary"
              >
                Politics Stats
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await runBridgeCommands(['hold_election']);
                  setCliResults((prev) => [{ cmd: 'hold_election', ok: Boolean(res[0]?.ok), out: res[0]?.output ?? '' }, ...prev]);
                }}
                className="rounded-xs border border-primary/50 bg-secondary-container px-1.5 py-0.5 font-label text-label-sm text-on-secondary-container hover:brightness-110"
              >
                Hold Election
              </button>
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                aria-label="Local LLM endpoint"
                value={llmCfg.endpoint}
                onChange={(e) => {
                  const next = { ...llmCfg, endpoint: e.target.value };
                  setLlmCfg(next);
                  saveLlmConfig(next);
                }}
                placeholder="http://127.0.0.1:11434/api/chat"
                className="flex-1 min-w-0 bg-surface-container border border-outline-variant rounded-xs px-1.5 py-0.5 font-mono text-mono-xs text-on-surface"
              />
              <label className="flex items-center gap-1 font-mono text-mono-xs text-on-surface-variant shrink-0">
                <input
                  type="checkbox"
                  checked={llmCfg.ttsEnabled}
                  onChange={(e) => {
                    const next = { ...llmCfg, ttsEnabled: e.target.checked };
                    setLlmCfg(next);
                    saveLlmConfig(next);
                  }}
                />
                TTS
              </label>
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                aria-label="NPC prompt"
                value={npcPrompt}
                onChange={(e) => setNpcPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleNpcTalk();
                }}
                className="flex-1 min-w-0 bg-surface-container border border-outline-variant rounded-xs px-1.5 py-0.5 font-body text-body-sm text-on-surface"
              />
              <button
                type="button"
                onClick={handleMicListen}
                title="Voice input (SpeechRecognition)"
                className="px-1.5 py-0.5 rounded-xs border border-outline-variant bg-surface-container text-on-surface hover:border-primary font-label text-label-sm"
              >
                Mic
              </button>
              <button
                type="button"
                disabled={!activeNpc || npcBusy}
                onClick={() => void handleNpcTalk()}
                className="px-2 py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm disabled:opacity-50"
              >
                {npcBusy ? '...' : 'Talk'}
              </button>
            </div>
            {npcReply && (
              <div className="rounded-xs border border-outline-variant bg-surface-container p-1.5 font-body text-body-sm text-on-surface">
                <span className="mr-1 font-mono text-mono-xs text-primary">
                  [{npcReply.source}{npcReply.spoke ? ' · SAPI' : ''}]
                </span>
                {npcReply.text}
              </div>
            )}
          </div>

          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface flex items-center justify-between shrink-0">
            <span>Recorded CLI Undo Stream</span>
            <span className="font-mono text-mono-sm text-primary">{undoStack.length}</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-sm flex flex-col gap-1 font-mono text-mono-xs">
            {[...undoStack].reverse().map((tx) => (
              <div
                key={tx.id}
                className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 text-primary"
              >
                {tx.cliCommand}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
