// @ts-nocheck
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';

export const MedicalWorkspace: React.FC = () => {
  const {
    world,
    selectedEntity,
    runBridgeCommands,
    notify,
  } = useNiuEngine();

  // State
  const [conditions, setConditions] = useState<Array<Record<string, string>>>([]);
  const [disorders, setDisorders] = useState<Array<Record<string, string>>>([]);
  const [treatments, setTreatments] = useState<Array<Record<string, string>>>([]);
  const [agentConditions, setAgentConditions] = useState<Array<Record<string, string>>>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(() => {
    if (selectedEntity?.partKind === 'agent') return selectedEntity.id;
    return world.entities.find((e) => e.partKind === 'agent')?.id ?? null;
  });
  const [selectedCondition, setSelectedCondition] = useState<string | null>(null);
  const [selectedDisorder, setSelectedDisorder] = useState<string | null>(null);
  const [selectedTreatment, setSelectedTreatment] = useState<string | null>(null);
  const [treatmentItemId, setTreatmentItemId] = useState('');
  const [disorderToContract, setDisorderToContract] = useState('');
  const [contractSeverity, setContractSeverity] = useState('1.0');
  const [conditionsHeight, setConditionsHeight] = useState(185);
  const [leftWidth, setLeftWidth] = useState(260);
  const [midWidth, setMidWidth] = useState(280);
  const [filter, setFilter] = useState('');
  const [activeTab, setActiveTab] = useState<'conditions' | 'disorders' | 'treatments' | 'agent'>('conditions');
  const [history, setHistory] = useState<string[]>([]);

  // Load all condition types from disorders data
  const loadConditions = useCallback(async () => {
    const res = await runBridgeCommands(['apply_editor_command list_conditions']);
    const out = res[0]?.ok ? res[0].output : '';
    const body = out.replace(/^ok:\s*known conditions:\s*/, '');
    const rows = body.split(' | ').filter(Boolean).map((line) => {
      const row: Record<string, string> = {};
      const m = line.match(/^(\S+)\s+\(([^)]+)\)\s*-\s*(.*)$/);
      if (!m) return row;
      row.id = m[1];
      row.disorder = m[2];
      row.name = m[3];
      return row;
    }).filter((r) => r.id !== undefined);
    setConditions(rows);
  }, [runBridgeCommands]);

  // Load all disorders
  const loadDisorders = useCallback(async () => {
    const res = await runBridgeCommands(['apply_editor_command list_disorders']);
    const out = res[0]?.ok ? res[0].output : '';
    const body = out.replace(/^ok:\s*disorders:\s*/, '');
    const rows = body.split(' | ').filter(Boolean).map((line) => {
      const row: Record<string, string> = {};
      const m = line.match(/^(\S+)\s+\(([^)]+)\)\s+base_sev=([\d.]+)\s+inc=(\d+)\s+inf=(\d+)\s+trans=(\S+)\s+conds=(\d+)\s+treats=(\d+)\s+compl=(\d+)$/);
      if (!m) return row;
      row.id = m[1];
      row.name = m[2];
      row.base_severity = m[3];
      row.incubation = m[4];
      row.infectious = m[5];
      row.transmission = m[6];
      row.conditions = m[7];
      row.treatments = m[8];
      row.complications = m[9];
      return row;
    }).filter((r) => r.id !== undefined);
    setDisorders(rows);
  }, [runBridgeCommands]);

  // Load all treatment items
  const loadTreatments = useCallback(async () => {
    const res = await runBridgeCommands(['apply_editor_command list_treatments']);
    const out = res[0]?.ok ? res[0].output : '';
    const body = out.replace(/^ok:\s*treatments:\s*/, '');
    const rows = body.split(' | ').filter(Boolean).map((line) => {
      const row: Record<string, string> = {};
      const m = line.match(/^(\S+)\s+\(([^)]+)\)\s+type=(\S+)\s+eff=([\d.]+)$/);
      if (!m) return row;
      row.id = m[1];
      row.name = m[2];
      row.type = m[3];
      row.effectiveness = m[4];
      return row;
    }).filter((r) => r.id !== undefined);
    setTreatments(rows);
  }, [runBridgeCommands]);

  // Load conditions for selected agent
  const loadAgentConditions = useCallback(async () => {
    if (!selectedAgentId) { setAgentConditions([]); return; }
    const res = await runBridgeCommands([`apply_editor_command conditions id=${selectedAgentId}`]);
    const out = res[0]?.ok ? res[0].output : '';
    if (out.includes('no conditions')) { setAgentConditions([]); return; }
    const body = out.replace(/^ok:\s*conditions on \d+:\s*/, '');
    const rows = body.split(' | ').filter(Boolean).map((line) => {
      const row: Record<string, string> = {};
      const m = line.match(/^(.+?)\s+\(disorder=([^)]+)\)\s+severity=([\d.]+)\s+dur=(\d+)\s+mods=(.*)$/);
      if (!m) return row;
      row.name = m[1];
      row.disorder = m[2];
      row.severity = m[3];
      row.duration = m[4];
      row.mods = m[5];
      return row;
    }).filter((r) => r.name !== undefined);
    setAgentConditions(rows);
  }, [runBridgeCommands, selectedAgentId]);

  // Load initial data
  useEffect(() => {
    void loadConditions();
    void loadDisorders();
    void loadTreatments();
  }, [loadConditions, loadDisorders, loadTreatments]);

  // Reload agent conditions when selection changes
  useEffect(() => {
    void loadAgentConditions();
  }, [loadAgentConditions]);

  // Get available agents for dropdown
  const agents = useMemo(() => {
    return world?.entities?.filter((e) => e.partKind === 'agent') ?? [];
  }, [world?.entities]);

  // Filter functions
  const filteredConditions = useMemo(() => {
    return conditions.filter(c => 
      c.id.toLowerCase().includes(filter.toLowerCase()) ||
      c.name.toLowerCase().includes(filter.toLowerCase()) ||
      c.disorder.toLowerCase().includes(filter.toLowerCase())
    );
  }, [conditions, filter]);

  const filteredDisorders = useMemo(() => {
    return disorders.filter(d => 
      d.id.toLowerCase().includes(filter.toLowerCase()) ||
      d.name.toLowerCase().includes(filter.toLowerCase())
    );
  }, [disorders, filter]);

  const filteredTreatments = useMemo(() => {
    return treatments.filter(t => 
      t.id.toLowerCase().includes(filter.toLowerCase()) ||
      t.name.toLowerCase().includes(filter.toLowerCase())
    );
  }, [treatments, filter]);

  const filteredAgentConditions = useMemo(() => {
    return agentConditions.filter(c => 
      c.name.toLowerCase().includes(filter.toLowerCase()) ||
      c.disorder.toLowerCase().includes(filter.toLowerCase())
    );
  }, [agentConditions, filter]);

  // Action handlers
  const applyTreatment = async () => {
    if (!selectedAgentId || !treatmentItemId) return;
    const res = await runBridgeCommands([`apply_editor_command apply_treatment id=${selectedAgentId} item=${treatmentItemId}`]);
    const out = res[0]?.ok ? res[0].output : res[0]?.output ?? 'no response';
    notify(out, res[0]?.ok ? 'success' : 'warn');
    if (res[0]?.ok) {
      setHistory(prev => [`${new Date().toLocaleTimeString()} - Applied ${treatmentItemId} to agent ${selectedAgentId}: ${out}`, ...prev].slice(0, 50));
      void loadAgentConditions();
    }
  };

  const contractDisorder = async () => {
    if (!selectedAgentId || !disorderToContract) return;
    const res = await runBridgeCommands([`apply_editor_command contract_disorder id=${selectedAgentId} disorder=${disorderToContract} severity=${contractSeverity}`]);
    const out = res[0]?.ok ? res[0].output : res[0]?.output ?? 'no response';
    notify(out, res[0]?.ok ? 'success' : 'warn');
    if (res[0]?.ok) {
      setHistory(prev => [`${new Date().toLocaleTimeString()} - Contracted ${disorderToContract} on agent ${selectedAgentId}: ${out}`, ...prev].slice(0, 50));
      void loadAgentConditions();
    }
  };

  const tickConditions = async () => {
    if (!selectedAgentId) return;
    const res = await runBridgeCommands([`apply_editor_command tick_conditions id=${selectedAgentId}`]);
    const out = res[0]?.ok ? res[0].output : res[0]?.output ?? 'no response';
    notify(out, res[0]?.ok ? 'success' : 'warn');
    if (res[0]?.ok) {
      setHistory(prev => [`${new Date().toLocaleTimeString()} - Ticked conditions for agent ${selectedAgentId}: ${out}`, ...prev].slice(0, 50));
      void loadAgentConditions();
    }
  };

  const handleTabChange = (tab: 'conditions' | 'disorders' | 'treatments' | 'agent') => {
    setActiveTab(tab);
    setFilter('');
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
        {/* Left Panel: Master Lists (Conditions/Disorders/Treatments) */}
        <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">
              Medical Database
            </span>
            <input
              type="text"
              placeholder="Filter..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="bg-surface-container-highest border border-outline-variant rounded px-gutter-xs py-gutter-xxs text-on-surface text-mono-sm w-32"
            />
          </div>
          
          {/* Tab Bar */}
          <div className="flex border-b border-outline-variant bg-surface-container">
            {(['conditions', 'disorders', 'treatments'] as const).map(tab => (
              <button
                key={tab}
                onClick={() => handleTabChange(tab)}
                className={`flex-1 px-gutter-sm py-gutter-xs text-label-md font-mono text-mono-xs border-b-2 transition-colors ${
                  activeTab === tab 
                    ? 'text-primary border-primary bg-surface-container-highest' 
                    : 'text-on-surface-variant border-transparent hover:bg-surface-container-high'
                }`}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          {/* List Content */}
          <div className="flex-1 overflow-y-auto p-gutter-xs">
            {activeTab === 'conditions' && (
              <div className="space-y-gutter-xxs">
                {filteredConditions.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => { setSelectedCondition(c.id); setSelectedDisorder(null); setSelectedTreatment(null); setActiveTab('conditions'); }}
                    className={`p-gutter-xs rounded cursor-pointer transition-colors ${
                      selectedCondition === c.id 
                        ? 'bg-primary-container text-on-primary-container' 
                        : 'hover:bg-surface-container-high'
                    }`}
                  >
                    <div className="font-label text-label-md text-on-surface">{c.name}</div>
                    <div className="font-mono text-mono-xs text-on-surface-variant">
                      {c.id} <span className="text-primary">←</span> {c.disorder}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {activeTab === 'disorders' && (
              <div className="space-y-gutter-xxs">
                {filteredDisorders.map((d) => (
                  <div
                    key={d.id}
                    onClick={() => { setSelectedDisorder(d.id); setSelectedCondition(null); setSelectedTreatment(null); setActiveTab('disorders'); }}
                    className={`p-gutter-xs rounded cursor-pointer transition-colors ${
                      selectedDisorder === d.id 
                        ? 'bg-primary-container text-on-primary-container' 
                        : 'hover:bg-surface-container-high'
                    }`}
                  >
                    <div className="font-label text-label-md text-on-surface">{d.name} <span className="text-on-surface-variant">({d.id})</span></div>
                    <div className="font-mono text-mono-xs text-on-surface-variant">
                      sev={d.base_severity} inc={d.incubation} inf={d.infectious} trans={d.transmission}
                    </div>
                    <div className="font-mono text-mono-xs text-on-surface-variant">
                      conds: {d.conditions} treats: {d.treatments} compl: {d.complications}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {activeTab === 'treatments' && (
              <div className="space-y-gutter-xxs">
                {filteredTreatments.map((t) => (
                  <div
                    key={t.id}
                    onClick={() => { setSelectedTreatment(t.id); setSelectedCondition(null); setSelectedDisorder(null); setTreatmentItemId(t.id); }}
                    className={`p-gutter-xs rounded cursor-pointer transition-colors ${
                      selectedTreatment === t.id 
                        ? 'bg-primary-container text-on-primary-container' 
                        : 'hover:bg-surface-container-high'
                    }`}
                  >
                    <div className="font-label text-label-md text-on-surface">{t.name} <span className="text-on-surface-variant">({t.id})</span></div>
                    <div className="font-mono text-mono-xs text-on-surface-variant">
                      type: {t.type} · eff: {t.effectiveness}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        <PanelResizeRail 
          min={180} 
          max={420} 
          value={leftWidth} 
          onChange={setLeftWidth} 
          vertical 
        />

        {/* Middle Panel: Agent Selection & Conditions */}
        <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: midWidth, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">
              Agent Conditions
            </span>
            <button
              onClick={() => handleTabChange(activeTab === 'conditions' ? 'disorders' : 'conditions')}
              className="px-gutter-xs py-gutter-xxs rounded-xs font-label text-label-sm bg-surface-container-high text-on-surface hover:bg-surface-container-highest"
            >
              {activeTab === 'conditions' ? 'Disorders' : 'Conditions'}
            </button>
          </div>

          {/* Agent Selector */}
          <div className="p-gutter-sm border-b border-outline-variant">
            <label className="block font-label text-label-sm text-on-surface-variant mb-gutter-xxs">
              Select Agent
            </label>
            <select
              value={selectedAgentId ?? ''}
              onChange={(e) => setSelectedAgentId(e.target.value || null)}
              className="w-full bg-surface-container-highest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-xs text-on-surface"
            >
              <option value="">-- Select Agent --</option>
              {agents.map((a) => (
                <option key={a.id} value={String(a.id)}>
                  Agent {a.id} · {a.name || 'unnamed'} · hp={Math.round(a.health ?? a.organism_health ?? 100)}
                </option>
              ))}
            </select>
          </div>

          {/* Agent Conditions List */}
          <div className="flex-1 min-h-0 overflow-y-auto p-gutter-xs" style={selectedAgentId ? { height: conditionsHeight, flex: 'none' } : undefined}>
            {selectedAgentId ? (
              <>
                <div className="flex items-center justify-between mb-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">Active Conditions</span>
                  <button
                    onClick={tickConditions}
                    disabled={!selectedAgentId}
                    className="px-gutter-sm py-gutter-xs bg-surface-container-highest border border-outline-variant rounded-xs font-label text-label-sm text-on-surface hover:bg-surface-container-high disabled:opacity-50"
                  >
                    Tick Conditions
                  </button>
                </div>
                {filteredAgentConditions.length === 0 ? (
                  <div className="text-center font-body text-body-sm text-on-surface-variant py-gutter-lg">
                    No conditions
                  </div>
                ) : (
                  <div className="space-y-gutter-xxs">
                    {filteredAgentConditions.map((c, idx) => (
                      <div
                        key={`${c.name}-${idx}`}
                        className={`p-gutter-xs rounded-xs cursor-pointer transition-colors ${
                          selectedCondition === c.name 
                            ? 'bg-primary-container text-on-primary-container' 
                            : 'hover:bg-surface-container-high'
                        }`}
                      >
                        <div className="font-label text-label-md text-on-surface">{c.name}</div>
                        <div className="font-mono text-mono-xs text-on-surface-variant">
                          disorder: {c.disorder} · sev: {c.severity} · dur: {c.duration}
                        </div>
                        <div className="font-mono text-mono-xs text-on-surface-variant">
                          mods: {c.mods}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="text-center font-body text-body-sm text-on-surface-variant py-gutter-lg">
                Select an agent to view conditions
              </div>
            )}
          </div>

          {selectedAgentId && (
            <PanelResizeRail
              orientation="horizontal"
              size={conditionsHeight}
              minSize={110}
              maxSize={560}
              onResize={setConditionsHeight}
            />
          )}

          {/* Action Panel: Apply Treatment / Contract Disorder */}
          {selectedAgentId && (
            <div className="flex-1 min-h-0 overflow-y-auto p-gutter-sm border-t border-outline-variant bg-surface-container-lowest space-y-gutter-sm">
              <div className="font-label text-label-md text-on-surface">Actions</div>
              
              {/* Apply Treatment */}
              <div className="bg-surface-container rounded-xs p-gutter-sm space-y-gutter-xs">
                <div className="font-label text-label-sm text-on-surface">Apply Treatment</div>
                <div className="flex gap-gutter-xs">
                  <select
                    value={treatmentItemId}
                    onChange={(e) => setTreatmentItemId(e.target.value)}
                    className="flex-1 bg-surface-container-highest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-xs text-on-surface"
                  >
                    <option value="">-- Select Treatment --</option>
                    {treatments.map(t => (
                      <option key={t.id} value={t.id}>{t.name} ({t.id})</option>
                    ))}
                  </select>
                  <button
                    onClick={applyTreatment}
                    disabled={!treatmentItemId}
                    className="px-gutter-sm py-gutter-xs bg-primary text-on-primary rounded-xs font-label text-label-sm disabled:opacity-50"
                  >
                    Apply
                  </button>
                </div>
              </div>

              {/* Contract Disorder */}
              <div className="bg-surface-container rounded-xs p-gutter-sm space-y-gutter-xs">
                <div className="font-label text-label-sm text-on-surface">Contract Disorder</div>
                <div className="space-y-gutter-xs">
                  <select
                    value={disorderToContract}
                    onChange={(e) => setDisorderToContract(e.target.value)}
                    className="w-full bg-surface-container-highest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-xs text-on-surface"
                  >
                    <option value="">-- Select Disorder --</option>
                    {disorders.map(d => (
                      <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
                    ))}
                  </select>
                  <div className="flex gap-gutter-xs">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="1"
                      value={contractSeverity}
                      onChange={(e) => setContractSeverity(e.target.value)}
                      className="flex-1 bg-surface-container-highest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-xs text-on-surface"
                      placeholder="Severity (0-1)"
                    />
                    <button
                      onClick={contractDisorder}
                      disabled={!disorderToContract}
                      className="px-gutter-sm py-gutter-xs bg-tertiary-container text-on-tertiary-container rounded-xs font-label text-label-sm disabled:opacity-50"
                    >
                      Contract
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </aside>

        <PanelResizeRail 
          min={180} 
          max={400} 
          value={midWidth} 
          onChange={setMidWidth} 
          vertical 
        />

        {/* Right Panel: Detail View & History */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-surface-dim">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant">
            <span className="font-title text-title-sm text-on-surface">
              Detail & History
            </span>
          </div>
          
          <div className="flex-1 overflow-y-auto p-gutter-md space-y-gutter-md">
            {/* Agent Overview when Agent View is active */}
            {activeTab === 'agent' && selectedAgentId && (() => {
              const ag = agents.find((a) => String(a.id) === String(selectedAgentId));
              if (!ag) return null;
              return (
                <div className="bg-surface-container rounded-xs p-gutter-md border border-outline-variant">
                  <div className="font-title text-title-md text-on-surface mb-gutter-sm">
                    {ag.name || `Agent #${ag.id}`}
                  </div>
                  <div className="grid grid-cols-2 gap-gutter-xs font-mono text-mono-sm text-on-surface-variant">
                    <div><strong>ID:</strong> {ag.id}</div>
                    <div><strong>Health:</strong> {Math.round(ag.health ?? 100)} HP</div>
                    <div><strong>Age:</strong> {ag.age ?? 0} ticks</div>
                    <div><strong>Job:</strong> {ag.job || 'none'}</div>
                    <div className="col-span-2">
                      <strong>Disabilities:</strong> {ag.disabilities && ag.disabilities.length > 0 ? ag.disabilities.join(', ') : 'none'}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Selected Item Detail */}
            {(selectedCondition || selectedDisorder || selectedTreatment) && (
              <div className="bg-surface-container rounded-xs p-gutter-md border border-outline-variant">
                <div className="font-title text-title-md text-on-surface mb-gutter-sm">
                  {selectedCondition && conditions.find(c => c.id === selectedCondition)?.name}
                  {selectedDisorder && disorders.find(d => d.id === selectedDisorder)?.name}
                  {selectedTreatment && treatments.find(t => t.id === selectedTreatment)?.name}
                </div>
                {selectedCondition && (
                  <div className="space-y-gutter-xs font-mono text-mono-sm text-on-surface-variant">
                    <div><strong>ID:</strong> {selectedCondition}</div>
                    {(() => {
                      const c = conditions.find(x => x.id === selectedCondition);
                      return c ? (
                        <>
                          <div><strong>Disorder:</strong> {c.disorder}</div>
                          <div><strong>Name:</strong> {c.name}</div>
                        </>
                      ) : null;
                    })()}
                  </div>
                )}
                {selectedDisorder && (
                  <div className="space-y-gutter-xs font-mono text-mono-sm text-on-surface-variant">
                    <div><strong>ID:</strong> {selectedDisorder}</div>
                    {(() => {
                      const d = disorders.find(x => x.id === selectedDisorder);
                      return d ? (
                        <>
                          <div><strong>Name:</strong> {d.name}</div>
                          <div><strong>Base Severity:</strong> {d.base_severity}</div>
                          <div><strong>Incubation:</strong> {d.incubation} ticks</div>
                          <div><strong>Infectious:</strong> {d.infectious} ticks</div>
                          <div><strong>Transmission:</strong> {d.transmission}</div>
                          <div><strong>Conditions:</strong> {d.conditions}</div>
                          <div><strong>Treatments:</strong> {d.treatments}</div>
                          <div><strong>Complications:</strong> {d.complications}</div>
                        </>
                      ) : null;
                    })()}
                  </div>
                )}
                {selectedTreatment && (
                  <div className="space-y-gutter-xs font-mono text-mono-sm text-on-surface-variant">
                    <div><strong>ID:</strong> {selectedTreatment}</div>
                    {(() => {
                      const t = treatments.find(x => x.id === selectedTreatment);
                      return t ? (
                        <>
                          <div><strong>Name:</strong> {t.name}</div>
                          <div><strong>Type:</strong> {t.type}</div>
                          <div><strong>Effectiveness:</strong> {t.effectiveness}</div>
                        </>
                      ) : null;
                    })()}
                  </div>
                )}
              </div>
            )}

            {/* History Log */}
            <div className="bg-surface-container rounded-xs p-gutter-md border border-outline-variant">
              <div className="flex items-center justify-between mb-gutter-sm">
                <span className="font-title text-title-md text-on-surface">History</span>
                <button
                  onClick={() => setHistory([])}
                  className="px-gutter-sm py-gutter-xs bg-surface-container-highest border border-outline-variant rounded text-label-sm text-on-surface hover:bg-surface-container-high"
                >
                  Clear
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto font-mono text-mono-xs text-on-surface-variant space-y-gutter-xxs">
                {history.length === 0 ? (
                  <div className="text-center text-on-surface-variant py-gutter-lg">
                    No actions yet
                  </div>
                ) : (
                  history.map((entry, idx) => (
                    <div key={idx} className="border-l-2 border-primary pl-gutter-sm">
                      {entry}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};