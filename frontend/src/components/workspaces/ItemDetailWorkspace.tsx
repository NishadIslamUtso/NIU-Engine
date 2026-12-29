// @ts-nocheck
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useNiuEngine, computeEntityExposure } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { buildEntityMeshGroup, disposeObject3D } from '../../utils/meshFactory';
import { PanelResizeRail } from '../ui/PanelResizeRail';

export const ItemDetailWorkspace: React.FC = () => {
  const {
    world,
    selectedEntity,
    rigState,
    selectEntity,
    spawnEntity,
    duplicateEntity,
    applyMaterialExposure,
    addEntityComponent,
    removeEntityComponent,
    materialSpecs,
    runBridgeCommands,
    notify,
  } = useNiuEngine();

  // --- Organisms & species registry (core species_list/set/traits) ---
  const [speciesRows, setSpeciesRows] = useState<Array<Record<string, string>>>([]);
  const [selSpecies, setSelSpecies] = useState<number | null>(null);
  const [speciesScriptName, setSpeciesScriptName] = useState('');
  const [newSpName, setNewSpName] = useState('');
  const [newSpSci, setNewSpSci] = useState('');
  const [newSpParent, setNewSpParent] = useState('0');
  const [leftWidth, setLeftWidth] = useState(244);
  const [rightWidth, setRightWidth] = useState(312);
  const [agentTraits, setAgentTraits] = useState<Array<[string, string]>>([]);
  const [newTraitName, setNewTraitName] = useState('');
  const [newTraitValue, setNewTraitValue] = useState('0.5');

  const loadSpecies = useCallback(async () => {
    const res = await runBridgeCommands(['apply_editor_command species_list']);
    const out = res[0]?.ok ? res[0].output : '';
    const body = out.replace(/^ok:\s*species:\s*/, '');
    const rows = body.split(' | ').filter(Boolean).map((line) => {
      const row: Record<string, string> = {};
      const m = line.match(/^#(\d+)\s+(\S+)\s*(.*)$/);
      if (!m) return row;
      row.id = m[1];
      row.name = m[2];
      for (const tok of m[3].split(' ')) {
        const eq = tok.indexOf('=');
        if (eq > 0) row[tok.slice(0, eq)] = tok.slice(eq + 1);
      }
      return row;
    }).filter((r) => r.id !== undefined);
    setSpeciesRows(rows);
  }, [runBridgeCommands]);
  useEffect(() => {
    void loadSpecies();
    // Bridge may not be ready on first mount — one delayed retry.
    const t = setTimeout(() => void loadSpecies(), 1200);
    return () => clearTimeout(t);
  }, [loadSpecies]);

  const loadAgentTraits = useCallback(async () => {
    if (!selectedEntity || selectedEntity.partKind !== 'agent') { setAgentTraits([]); return; }
    const res = await runBridgeCommands([`apply_editor_command list_agent_traits id=${selectedEntity.id}`]);
    const out = res[0]?.ok ? res[0].output : '';
    const body = out.replace(/^ok:\s*traits\s+\d+:\s*/, '');
    setAgentTraits(body.split(' ').filter(Boolean).map((tok) => {
      const eq = tok.indexOf('=');
      return [tok.slice(0, eq), tok.slice(eq + 1)] as [string, string];
    }));
  }, [runBridgeCommands, selectedEntity]);
  useEffect(() => { void loadAgentTraits(); }, [loadAgentTraits]);

  const speciesCmd = useCallback(async (cmd: string) => {
    const res = await runBridgeCommands([`apply_editor_command ${cmd}`]);
    notify(res[0]?.ok ? res[0].output : `Refused: ${res[0]?.output ?? 'core unreachable'}`, res[0]?.ok ? 'success' : 'warn');
    await loadSpecies();
    return res[0]?.ok ?? false;
  }, [runBridgeCommands, notify, loadSpecies]);

  const urgeLabel = (kind?: number, v?: number) => {
    const names: Record<number, string> = { 1: 'hunger', 2: 'breed', 3: 'habitat', 4: 'sick', 10: 'idle', 11: 'seek food', 12: 'work', 13: 'rest', 14: 'dig', 15: 'build', 16: 'trade' };
    return `${names[kind ?? 0] ?? '—'} ${Math.round((v ?? 0) * 100)}%`;
  };

  const [filter, setFilter] = useState('');
  const [autoSpin, setAutoSpin] = useState(true);
  const [compPick, setCompPick] = useState('Buoyancy');
  const [lodBaked, setLodBaked] = useState<Record<string, boolean>>({});

  const mountRef = useRef<HTMLDivElement | null>(null);
  const spinRef = useRef(true);
  spinRef.current = autoSpin;
  const grpRef = useRef<THREE.Group | null>(null);
  const camRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  const inspectableEntities = useMemo(
    () =>
      world.entities.filter(
        (e) =>
          e.partKind !== 'root' &&
          e.partKind !== 'env' &&
          (!filter.trim() || e.name.toLowerCase().includes(filter.toLowerCase()))
      ),
    [world.entities, filter]
  );

  const activeItem =
    inspectableEntities.find((e) => e.id === selectedEntity?.id) ??
    inspectableEntities[0] ??
    null;

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const w = el.clientWidth || 500;
    const h = el.clientHeight || 360;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0A0E15');
    const cam = new THREE.PerspectiveCamera(40, w / h, 0.1, 200);
    cam.position.set(3.8, 2.6, 4.4);
    camRef.current = cam;
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    controlsRef.current = controls;

    scene.add(new THREE.GridHelper(6, 12, 0x3a7ab9, 0x262a31));
    scene.add(new THREE.HemisphereLight('#c4daf4', '#312b23', 0.8));
    const sun = new THREE.DirectionalLight('#fff2da', 2.0);
    sun.position.set(4, 8, 5);
    scene.add(sun);

    const container = new THREE.Group();
    scene.add(container);
    grpRef.current = container;

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      cam.aspect = r.width / Math.max(1, r.height);
      cam.updateProjectionMatrix();
      renderer.setSize(r.width, r.height);
    });
    ro.observe(el);

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (spinRef.current) container.rotation.y += 0.008;
      controls.update();
      renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      disposeObject3D(container);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    const container = grpRef.current;
    if (!container) return;
    while (container.children.length > 0) {
      const c = container.children[0];
      container.remove(c);
      disposeObject3D(c);
    }
    if (activeItem) {
      const mesh = buildEntityMeshGroup(activeItem, materialSpecs, false, rigState.bones);
      container.add(mesh);
      // Auto-frame camera via bounding box so large buildings like Grand Town Hall never trap camera inside walls!
      const box = new THREE.Box3().setFromObject(mesh);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const radius = Math.max(0.8, size.length() * 0.55);
        const cam = camRef.current;
        const ctrls = controlsRef.current;
        if (cam && ctrls) {
          cam.near = Math.max(0.05, radius * 0.01);
          cam.far = Math.max(200, radius * 20);
          cam.updateProjectionMatrix();
          ctrls.target.copy(center);
          cam.position.set(center.x + radius * 1.45, center.y + radius * 0.9, center.z + radius * 1.65);
          ctrls.update();
        }
      }
    }
  }, [activeItem, materialSpecs]);

  const exposure = useMemo(
    () => (activeItem ? computeEntityExposure(activeItem, materialSpecs) : null),
    [activeItem, materialSpecs]
  );

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
      {/* Left Dock: Project Items & Entities */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
        <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
          <span className="font-title text-title-sm text-on-surface">
            Project Items &amp; Entities
          </span>
          <span className="font-mono text-mono-sm text-primary">
            {inspectableEntities.length} Items
          </span>
        </div>
        <div className="p-gutter-xs border-b border-outline-variant">
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter items..."
            className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-gutter-2xs font-body text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none"
          />
        </div>
        <div className="flex-1 overflow-y-auto py-gutter-2xs font-mono text-mono-sm">
          {inspectableEntities.map((ent) => {
            const active = activeItem?.id === ent.id;
            return (
              <button
                key={ent.id}
                type="button"
                onClick={() => selectEntity(ent.id)}
                className={`flex w-full items-center justify-between px-gutter-sm py-1 text-left ${
                  active
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                <span className="truncate">{ent.name}</span>
                <span className="text-mono-xs shrink-0">{ent.condition}%</span>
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

      {/* Center: Item Action Toolbar + 3D Turntable */}
      <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden flex-1">
        <div className="h-8 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0 font-mono text-mono-sm">
          {activeItem ? (
            <div className="flex items-center gap-gutter-xs overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => spawnEntity(activeItem.partKind, `${activeItem.name}_spawn`)}
                className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
              >
                Spawn in Scene
              </button>
              <button
                type="button"
                onClick={() => duplicateEntity(activeItem.id)}
                className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:border-primary"
              >
                Duplicate
              </button>
              <button
                type="button"
                onClick={() =>
                  applyMaterialExposure(
                    activeItem.id,
                    activeItem.material,
                    0,
                    activeItem.sunUv,
                    0.25,
                    0
                  )
                }
                className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-tertiary hover:border-tertiary"
              >
                Reset Aging
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !lodBaked[activeItem.id];
                  setLodBaked((p) => ({ ...p, [activeItem.id]: next }));
                    notify(
                      `LOD preview markers ${next ? 'enabled' : 'cleared'} for ${activeItem.name}`,
                      next ? 'success' : 'info'
                    );
                }}
                className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-success hover:border-success"
              >
                {lodBaked[activeItem.id] ? 'LOD0–2 Baked ✓' : 'Bake LODs'}
              </button>
              {lodBaked[activeItem.id] ? (
                <span className="whitespace-nowrap font-mono text-mono-xs text-success">proxies: baked (preview markers)</span>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(JSON.stringify(activeItem, null, 2)).catch(() => {});
                  notify(`Copied ${activeItem.name} JSON spec`, 'success');
                }}
                className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-primary hover:border-primary"
              >
                Copy Agent JSON
              </button>
            </div>
          ) : (
            <span className="text-on-surface-variant">No entity selected</span>
          )}

          <button
            type="button"
            onClick={() => setAutoSpin((v) => !v)}
            className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border shrink-0 ${
              autoSpin
                ? 'bg-surface-container-highest border-primary/50 text-on-surface'
                : 'bg-surface-container border-outline-variant text-on-surface-variant'
            }`}
          >
            Auto-Spin
          </button>
        </div>

        <div className="relative flex-1 min-h-0 overflow-hidden">
          <div ref={mountRef} className="w-full h-full" />
          {activeItem && (
            <div className="absolute top-gutter-sm left-gutter-sm pointer-events-none flex items-center gap-gutter-xs font-mono text-mono-sm">
              <span className="px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant text-on-surface">
                {activeItem.name} · {activeItem.provenance}
              </span>
              <span className="px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant text-primary">
                Mass {activeItem.massKg} kg
              </span>
            </div>
          )}
        </div>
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

      {/* Right Dock: Item Physical & Aging Inspector */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
        {activeItem && exposure ? (
          <>
            <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between">
              <span className="font-headline text-headline-sm text-on-surface truncate">
                {activeItem.name}
              </span>
              <span className="font-mono text-mono-sm text-success shrink-0">
                {activeItem.provenance}
              </span>
            </div>

            <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface flex items-center justify-between">
              <span>Organisms &amp; Species</span>
              <button
                type="button"
                onClick={() => void loadSpecies()}
                className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface-variant hover:border-primary"
              >
                Refresh Species
              </button>
            </div>
            <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
              {speciesRows.length === 0 && (
                <span className="text-on-surface-variant">No species loaded (needs the Electron core). Press Refresh Species.</span>
              )}
              {speciesRows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelSpecies(Number(r.id))}
                  className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xs border px-gutter-xs py-1 text-left ${selSpecies === Number(r.id) ? 'border-primary bg-secondary-container text-on-secondary-container' : 'border-outline-variant text-on-surface-variant hover:border-primary'}`}
                >
                  <span className="text-on-surface">#{r.id}&nbsp;{r.name}</span>{' '}
                  <span className="truncate max-w-[160px]">{(r.sci ?? '').replace(/_/g, ' ')}</span>{' '}
                  <span>diet {r.diet} · {r.cat}</span>{' '}
                  <span>detail {r.detail} · beh {r.beh}</span>
                  {r.tags && r.tags !== '[]' && <span> · tags {r.tags}</span>}
                  {Number(r.parent) !== 255 && <span> · parent #{r.parent}</span>}
                </button>
              ))}
              {selSpecies != null && (() => {
                const r = speciesRows.find((x) => Number(x.id) === selSpecies);
                if (!r) return null;
                const fields: Array<[string, string, string]> = [
                  ['Assimilation', 'assim', 'assim_rate'],
                  ['Maintenance', 'maint', 'maint_rate'],
                  ['Lifespan', 'life', 'lifespan'],
                  ['Seed biomass', 'seedbio', 'seed_biomass'],
                  ['Breed biomass', 'breedbio', 'breed_biomass'],
                  ['Breed energy', 'breedemin', 'breed_energy_min'],
                  ['Height m', 'height', 'mature_height_m'],
                  ['Crown m', 'crown', 'crown_radius_m'],
                  ['Branches', 'branches', 'branch_count'],
                  ['Roam/tick', 'roam', 'roam_rate'],
                  ['Water min', 'wmin', 'habitat_water_min'],
                  ['Temp min °C', 'tmin', 'temp_min_c'],
                  ['Temp max °C', 'tmax', 'temp_max_c'],
                  ['pH min', 'phmin', 'ph_min'],
                  ['pH max', 'phmax', 'ph_max'],
                  ['Aggression', 'aggr', 'aggression'],
                  ['Appetite', 'app', 'appetite'],
                  ['Immunity', 'imm', 'immunity'],
                  ['Aura heat', 'aura', 'aura_heat'],
                  ['Fruit rate', 'fruit', 'fruit_rate'],
                ];
                const tagText = (r.tags ?? '').replace(/^\[|\]$/g, '');
                return (
                  <div className="flex flex-col gap-gutter-2xs rounded-xs border border-outline-variant p-gutter-sm">
                    <span className="text-on-surface">
                      {r.name} <span className="text-on-surface-variant">({(r.sci ?? '').replace(/_/g, ' ')}) · parent #{r.parent} · diet {r.diet} · {r.cat}</span>
                    </span>
                    <div className="flex flex-col gap-1">
                      {fields.map(([label, keyName, setField]) => (
                        <label key={`${r.id}-${setField}`} className="flex items-center justify-between gap-2 min-w-0">
                          <span className="text-on-surface-variant truncate" title={label}>{label}</span>
                          <input
                            key={`${r.id}-${setField}-inp`}
                            aria-label={`${r.name} ${label}`}
                            defaultValue={r[keyName] ?? ''}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v !== '') void speciesCmd(`species_set id=${r.id} field=${setField} value=${v}`);
                            }}
                            className="w-24 shrink-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-gutter-2xs">
                      <label className="flex items-center gap-1">
                        <span className="text-on-surface-variant">Detail</span>
                        <select
                          aria-label={`${r.name} detail`}
                          value={r.detail ?? '1'}
                          onChange={(e) => void speciesCmd(`species_set id=${r.id} field=detail_level value=${e.target.value}`)}
                          className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                        >
                          <option value="0">0 ambient</option>
                          <option value="1">1 basic</option>
                          <option value="2">2 full</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1">
                        <span className="text-on-surface-variant">Behavior</span>
                        <select
                          aria-label={`${r.name} behavior`}
                          value={r.beh ?? '0'}
                          onChange={(e) => void speciesCmd(`species_set id=${r.id} field=behavior_mode value=${e.target.value}`)}
                          className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                        >
                          <option value="0">0 simulation</option>
                          <option value="1">1 script-only</option>
                          <option value="2">2 hybrid</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1 min-w-0">
                        <span className="text-on-surface-variant">Tags</span>
                        <input
                          aria-label={`${r.name} tags`}
                          defaultValue={tagText}
                          placeholder="undead,fiend,nocturnal"
                          onBlur={(e) => void speciesCmd(`species_tags id=${r.id} tags=${e.target.value.trim()}`)}
                          className="w-44 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-gutter-2xs">
                      <input
                        aria-label="Species script name"
                        value={speciesScriptName}
                        onChange={(e) => setSpeciesScriptName(e.target.value)}
                        placeholder="script name (species-wide)"
                        className="w-44 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                      />
                      <button type="button" onClick={() => { if (speciesScriptName.trim()) void speciesCmd(`species_script species=${r.id} name=${speciesScriptName.trim()}`); }} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 text-on-surface hover:border-primary">
                        Attach Script to Species
                      </button>
                      <button type="button" onClick={() => void speciesCmd(`species_script species=${r.id} name=none`)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 text-on-surface-variant hover:border-error">
                        Clear Species Script
                      </button>
                      <button
                        type="button"
                        onClick={() => void speciesCmd(`spawn_organism species=${r.name} gx=${world.activeChunk[0]} gz=${world.activeChunk[1]}`)}
                        className="rounded-xs bg-primary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-primary-container hover:brightness-110"
                      >
                        Spawn at Active Chunk
                      </button>
                    </div>
                  </div>
                );
              })()}
              <div className="flex flex-wrap items-center gap-gutter-2xs">
                <span className="text-on-surface-variant">New species:</span>
                <input aria-label="New species name" value={newSpName} onChange={(e) => setNewSpName(e.target.value)} placeholder="name (e.g. ember_wraith)" className="w-40 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none" />
                <input aria-label="New species scientific name" value={newSpSci} onChange={(e) => setNewSpSci(e.target.value)} placeholder="scientific name" className="w-36 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none" />
                <input aria-label="New species parent" value={newSpParent} onChange={(e) => setNewSpParent(e.target.value)} placeholder="parent id/name" className="w-24 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none" />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newSpName.trim()) return;
                    const ok = await speciesCmd(`species_new name=${newSpName.trim()} parent=${newSpParent.trim() || '0'} sci=${newSpSci.trim() || newSpName.trim()}`);
                    if (ok) { setNewSpName(''); setNewSpSci(''); }
                  }}
                  className="rounded-xs bg-tertiary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-tertiary-container hover:brightness-110"
                >
                  Create Species (inherits parent)
                </button>
              </div>
              {selectedEntity && (selectedEntity.organismSpecies != null || selectedEntity.partKind === 'agent') && (
                <div className="flex flex-col gap-gutter-2xs rounded-xs border border-outline-variant p-gutter-sm">
                  <span className="text-on-surface">
                    Selected: {selectedEntity.name}
                    <span className="text-on-surface-variant">
                      {' '}· urge {urgeLabel(selectedEntity.orgUrgeKind, selectedEntity.orgUrge)}
                      {selectedEntity.organismSpecies != null && ` · age ${Math.round(selectedEntity.organismAge ?? 0)} ticks · biomass ${Number(selectedEntity.massKg ?? 0).toFixed(2)}`}
                    </span>
                  </span>
                  {selectedEntity.organismSpecies != null && (
                    <>
                      <div className="grid grid-cols-2 gap-gutter-2xs">
                        {(['assim_rate', 'maint_rate', 'lifespan', 'seed_cost', 'pollution_coeff', 'roam_rate', 'size_mul', 'immunity', 'bite_fraction'] as const).map((f) => (
                          <label key={f} className="flex items-center gap-1 min-w-0">
                            <span className="text-on-surface-variant w-28 shrink-0 truncate" title={f}>{f}</span>
                            <input
                              aria-label={`Organism override ${f}`}
                              placeholder="species default"
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v !== '') void speciesCmd(`organism_set id=${selectedEntity.id} field=${f} value=${v}`);
                              }}
                              className="w-20 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none"
                            />
                          </label>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-gutter-2xs">
                        <label className="flex items-center gap-1">
                          <span className="text-on-surface-variant">Detail</span>
                          <select aria-label="Organism detail override" defaultValue="" onChange={(e) => { if (e.target.value !== '') void speciesCmd(`organism_set id=${selectedEntity.id} field=detail value=${e.target.value}`); }} className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none">
                            <option value="">species default</option>
                            <option value="0">0 ambient</option>
                            <option value="1">1 basic</option>
                            <option value="2">2 full</option>
                          </select>
                        </label>
                        <label className="flex items-center gap-1">
                          <span className="text-on-surface-variant">Behavior</span>
                          <select aria-label="Organism behavior override" defaultValue="" onChange={(e) => { if (e.target.value !== '') void speciesCmd(`organism_set id=${selectedEntity.id} field=behavior value=${e.target.value}`); }} className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none">
                            <option value="">species default</option>
                            <option value="0">simulation</option>
                            <option value="1">script-only</option>
                            <option value="2">hybrid</option>
                          </select>
                        </label>
                        <button type="button" onClick={() => void speciesCmd(`organism_clear id=${selectedEntity.id}`)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 text-on-surface-variant hover:border-error">
                          Clear Overrides
                        </button>
                      </div>
                    </>
                  )}
                  {selectedEntity.partKind === 'agent' && (
                    <>
                      <div className="grid grid-cols-2 gap-gutter-2xs">
                        {(['hunger', 'health', 'food', 'goods', 'flux', 'attention'] as const).map((f) => (
                          <label key={f} className="flex items-center gap-1 min-w-0">
                            <span className="text-on-surface-variant w-24 shrink-0 truncate" title={f}>{f}</span>
                            <input
                              aria-label={`Agent ${f}`}
                              placeholder="set…"
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v !== '') void speciesCmd(`agent_set id=${selectedEntity.id} field=${f} value=${v}`);
                              }}
                              className="w-20 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none"
                            />
                          </label>
                        ))}
                      </div>
                      <span className="text-on-surface-variant">Character traits (sins · virtue · kinks) and detail/behavior:</span>
                      <div className="grid grid-cols-2 gap-gutter-2xs">
                        {agentTraits.map(([name, val]) => name === 'detail' || name === 'behavior' ? (
                          <label key={name} className="flex items-center gap-1 min-w-0">
                            <span className="text-on-surface-variant w-24 shrink-0 truncate">{name}</span>
                            <select
                              aria-label={`Agent trait ${name}`}
                              value={val}
                              onChange={(e) => void speciesCmd(`agent_trait id=${selectedEntity.id} name=${name} value=${e.target.value}`).then(() => void loadAgentTraits())}
                              className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                            >
                              <option value="0">0</option>
                              <option value="1">1</option>
                              <option value="2">2</option>
                            </select>
                          </label>
                        ) : (
                          <label key={name} className="flex items-center gap-1 min-w-0">
                            <span className="text-on-surface-variant w-24 shrink-0 truncate" title={name}>{name}</span>
                            <input
                              aria-label={`Agent trait ${name}`}
                              defaultValue={val}
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v !== '') void speciesCmd(`agent_trait id=${selectedEntity.id} name=${name} value=${v}`).then(() => void loadAgentTraits());
                              }}
                              className="w-20 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none"
                            />
                          </label>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-gutter-2xs">
                        <input aria-label="New trait name" value={newTraitName} onChange={(e) => setNewTraitName(e.target.value)} placeholder="kink/trait name" className="w-36 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none" />
                        <input aria-label="New trait value" value={newTraitValue} onChange={(e) => setNewTraitValue(e.target.value)} className="w-16 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none" />
                        <button
                          type="button"
                          onClick={async () => {
                            const n = newTraitName.trim();
                            if (!n) return;
                            const ok = await speciesCmd(`agent_trait id=${selectedEntity.id} name=${n} value=${newTraitValue.trim() || '0.5'}`);
                            if (ok) { setNewTraitName(''); void loadAgentTraits(); }
                          }}
                          className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 text-on-surface hover:border-primary"
                        >
                          Add Trait
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {selectedEntity?.partKind === 'terrain' && (() => {
              const gx = Math.round(selectedEntity.position?.[0] ?? 0);
              const gz = Math.round(selectedEntity.position?.[2] ?? 0);
              const curPh = selectedEntity.orgEnvPh ?? 7;
              const curTemp = selectedEntity.orgEnvTempC ?? 20;
              const numField = (label: string, aria: string, defVal: string, cmd: (v: string) => string) => (
                <label className="flex items-center gap-1 min-w-0">
                  <span className="text-on-surface-variant w-24 shrink-0 truncate" title={label}>{label}</span>
                  <input
                    key={`${selectedEntity.id}:${defVal}`}
                    aria-label={aria}
                    defaultValue={defVal}
                    placeholder="set…"
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v !== '') void speciesCmd(cmd(v));
                    }}
                    className="w-20 min-w-0 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none"
                  />
                </label>
              );
              return (
                <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
                  <span className="text-on-surface">
                    Terrain Cell ({gx}, {gz}) <span className="text-on-surface-variant">— editable like an item: material, water, climate</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-gutter-2xs">
                    <span className="text-on-surface-variant">Material</span>
                    <select
                      aria-label="Terrain material"
                      defaultValue=""
                      onChange={(e) => { if (e.target.value) void speciesCmd(`paint ${gx} ${gz} ${e.target.value}`); }}
                      className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                    >
                      <option value="">paint…</option>
                      {['dirt', 'clay', 'sand', 'stone', 'path'].map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                    <button type="button" onClick={() => void speciesCmd(`water ${gx} ${gz} 0.8`)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 text-on-surface hover:border-primary">Flood 0.8</button>
                    <button type="button" onClick={() => void speciesCmd(`water ${gx} ${gz} 0`)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 text-on-surface-variant hover:border-error">Drain</button>
                  </div>
                  <div className="grid grid-cols-2 gap-gutter-2xs">
                    {numField('Water depth', 'Terrain water depth', (selectedEntity.orgEnvWater ?? 0).toFixed(2), (v) => `water ${gx} ${gz} ${v}`)}
                    {numField('pH (0–14)', 'Terrain pH', curPh.toFixed(1), (v) => `climate ${gx} ${gz} ${v} ${curTemp}`)}
                    {numField('Temp °C', 'Terrain temperature', curTemp.toFixed(1), (v) => `climate ${gx} ${gz} ${curPh} ${v}`)}
                    {numField('Pollution', 'Terrain pollution', (selectedEntity.orgEnvPollution ?? 0).toFixed(3), (v) => `set_pollution ${gx} ${gz} ${v}`)}
                  </div>
                  <span className="text-on-surface-variant">Terrain edits go to the core like any item (undoable, saved with the scene).</span>
                </div>
              );
            })()}

            <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
              Physical &amp; Buoyancy Specs
            </div>
            <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Material</span>
                <span className="text-on-surface">{activeItem.material}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Mass</span>
                <span className="text-on-surface tabular-nums">{activeItem.massKg} kg</span>
              </div>
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Toughness</span>
                <span className="text-primary tabular-nums">{exposure.toughnessMpa} MPa</span>
              </div>
            </div>

            <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
              Aging &amp; Coastal Exposure
            </div>
            <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Condition</span>
                <span className="text-tertiary tabular-nums">{exposure.conditionPct}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Hydration</span>
                <span className="text-primary tabular-nums">{activeItem.hydration}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Exposure</span>
                <span className="text-on-surface tabular-nums">{activeItem.years} yr</span>
              </div>
            </div>

            <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
              Attached Components
            </div>
            <div className="p-gutter-sm flex flex-col gap-gutter-sm font-mono text-mono-sm">
              <div className="flex flex-wrap gap-1">
                {activeItem.components.map((c) => (
                  <span
                    key={c}
                    className="inline-flex items-center gap-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface"
                  >
                    {c}
                    <button
                      type="button"
                      onClick={() => removeEntityComponent(activeItem.id, c)}
                      className="text-on-surface-variant hover:text-error"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1">
                <select
                  value={compPick}
                  onChange={(e) => setCompPick(e.target.value)}
                  className="flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-1.5 py-1 text-on-surface"
                >
                  {[
                    'RigidBody',
                    'Buoyancy',
                    'Organism:CoastalMoss',
                    'Combustible',
                    'PointLight',
                  ].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => addEntityComponent(activeItem.id, compPick)}
                  className="px-gutter-sm py-1 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm"
                >
                  + Add
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="p-gutter-md font-body text-body-sm text-on-surface-variant">
            Select an entity from the left dock.
          </div>
        )}
      </aside>
      </div>
    </div>
  );
};
