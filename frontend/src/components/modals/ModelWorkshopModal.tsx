import React, { useEffect, useState } from 'react';
import { sampleTerrainHeight } from '../../data/initialWorld';
import { useNiuEngine } from '../../state/useNiuEngine';
import { AssemblyPart } from '../../types/niu';

export const ModelWorkshopModal: React.FC = () => {
  const {
    showWorkshopModal,
    setShowWorkshopModal,
    spawnEntity,
    materialSpecs,
    world,
    setActiveWorkspace,
  } = useNiuEngine();
  useEffect(() => {
    if (!showWorkshopModal) return;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowWorkshopModal(false); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [showWorkshopModal, setShowWorkshopModal]);

  const [tab, setTab] = useState<'synth' | 'parts' | 'audit'>('synth');
  const [name, setName] = useState('salt_oak_piling');
  const [material, setMaterial] = useState('WoodPlanks');
  const [massKg, setMassKg] = useState(65);
  const [parts, setParts] = useState<AssemblyPart[]>([
    {
      id: 'p1',
      name: 'Stone Plinth',
      shape: 'box',
      material: 'Stone',
      position: [0, 0.35, 0],
      rotation: [0, 0, 0],
      scale: [1.0, 0.8, 1.0],
    },
    {
      id: 'p2',
      name: 'Timber Mast',
      shape: 'cylinder',
      material: 'WoodPlanks',
      position: [0, 1.15, 0],
      rotation: [0, 0, 0],
      scale: [0.35, 1.4, 0.35],
    },
    {
      id: 'p3',
      name: 'Bronze Cap',
      shape: 'cone',
      material: 'CopperBronze',
      position: [0, 1.95, 0],
      rotation: [0, 0, 0],
      scale: [0.6, 0.65, 0.6],
    },
  ]);

  if (!showWorkshopModal) return null;

  const updatePart = (idx: number, patch: Partial<AssemblyPart>) => {
    setParts((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-dim/80 p-gutter-lg select-none"
      onClick={() => setShowWorkshopModal(false)}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xs border border-outline-variant bg-surface-container"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-gutter-md py-gutter-sm bg-surface-container-low border-b border-outline-variant flex items-center justify-between">
          <span className="font-title text-title-sm text-on-surface">
            NIU Asset &amp; Model Workshop · Minimum-Input Synthesis
          </span>
          <button
            type="button"
            onClick={() => setShowWorkshopModal(false)}
            aria-label="Close Workshop"
            className="text-on-surface-variant hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>

        <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-md flex items-center gap-gutter-xs">
          {(
            [
              ['synth', 'Minimum-Input Synthesis'],
              ['parts', `Assembly Parts (${parts.length})`],
              ['audit', 'glTF Metadata Audit'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-gutter-sm py-gutter-xs border-t-2 font-label text-label-sm ${
                tab === id
                  ? 'bg-surface-container text-primary border-primary'
                  : 'text-on-surface-variant hover:text-on-surface border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-gutter-md flex flex-col gap-gutter-sm font-mono text-mono-sm">
          {tab === 'synth' && (
            <div className="flex flex-col gap-gutter-sm">
              <p className="font-body text-body-sm text-on-surface-variant">
                Supply only what you have (rough mesh, texture, or short description). NIU derives
                collision proxies, LODs, and estimated physics/chemistry properties.
              </p>
              <div className="grid grid-cols-3 gap-gutter-sm">
                <label className="flex flex-col gap-1 text-on-surface-variant">
                  Entity Name
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-gutter-2xs text-on-surface"
                  />
                </label>
                <label className="flex flex-col gap-1 text-on-surface-variant">
                  Primary Material
                  <select
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-gutter-2xs text-on-surface"
                  >
                    {materialSpecs.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-on-surface-variant">
                  Mass (kg)
                  <input
                    type="number"
                    value={massKg}
                    onChange={(e) => setMassKg(Number(e.target.value))}
                    className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-gutter-2xs text-on-surface tabular-nums"
                  />
                </label>
              </div>
              <div className="bg-surface-container-lowest border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-2xs">
                <div className="flex justify-between">
                  <span className="text-primary">NIU Derived Record: {name}</span>
                  <span className="text-tertiary">Provenance: Estimated</span>
                </div>
                <div className="text-on-surface">
                  Proxy: Capsule/Box Collider · LOD0/LOD1/LOD2 Generated
                </div>
                <div className="text-on-surface-variant">
                  Physics: Mass {massKg} kg · Material {material}
                </div>
              </div>
              <div className="flex items-center justify-end gap-gutter-xs">
                <button
                  type="button"
                  onClick={() => {
                    setShowWorkshopModal(false);
                    setActiveWorkspace('voxel');
                  }}
                  className="px-gutter-sm py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
                >
                  Open Full Voxel Workshop →
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const t = world.terrain;
                    const csM = Math.max(1, t.cellSizeM || 1);
                    const focusPts = world.entities.filter((e) => e.partKind === 'structure' || e.partKind === 'agent');
                    const cx = focusPts.length
                      ? focusPts.reduce((s, e) => s + e.position[0], 0) / focusPts.length
                      : (t.originX + t.width * 0.5) * csM;
                    const cz = focusPts.length
                      ? focusPts.reduce((s, e) => s + e.position[2], 0) / focusPts.length
                      : (t.originZ + t.depth * 0.5) * csM;
                    const groundY = sampleTerrainHeight(t, cx, cz);
                    spawnEntity('primitive', name, [cx, cz], {
                      material,
                      massKg,
                      assemblyParts: parts.map((p) => ({
                        ...p,
                        position: [p.position[0], p.position[1], p.position[2]] as [number, number, number],
                      })),
                      components: ['RigidBody', 'ProceduralAssembly'],
                    });
                    setShowWorkshopModal(false);
                  }}
                  className="px-gutter-sm py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
                >
                  Spawn Multi-Part Assembly in 3D Scene
                </button>
              </div>
            </div>
          )}

          {tab === 'parts' && (
            <div className="flex flex-col gap-gutter-xs">
              {parts.map((part, idx) => (
                <div
                  key={part.id}
                  className="grid grid-cols-6 items-center gap-gutter-xs rounded-xs border border-outline-variant bg-surface-container-lowest p-gutter-xs"
                >
                  <input
                    value={part.name}
                    onChange={(e) => updatePart(idx, { name: e.target.value })}
                    className="col-span-2 rounded-xs border border-outline-variant bg-surface-container px-1.5 py-1 text-on-surface"
                  />
                  <select
                    value={part.shape}
                    onChange={(e) =>
                      updatePart(idx, { shape: e.target.value as AssemblyPart['shape'] })
                    }
                    className="rounded-xs border border-outline-variant bg-surface-container px-1 py-1 text-on-surface"
                  >
                    <option value="box">Box</option>
                    <option value="cylinder">Cylinder</option>
                    <option value="sphere">Sphere</option>
                    <option value="cone">Cone</option>
                  </select>
                  <select
                    value={part.material}
                    onChange={(e) => updatePart(idx, { material: e.target.value })}
                    className="rounded-xs border border-outline-variant bg-surface-container px-1 py-1 text-on-surface"
                  >
                    {materialSpecs.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step={0.1}
                    value={part.position[1]}
                    onChange={(e) =>
                      updatePart(idx, {
                        position: [part.position[0], Number(e.target.value), part.position[2]],
                      })
                    }
                    className="rounded-xs border border-outline-variant bg-surface-container px-1.5 py-1 text-right text-on-surface tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setParts((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-xs border border-outline-variant bg-surface-container-high py-1 text-error hover:bg-error-container"
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setParts((prev) => [
                    ...prev,
                    {
                      id: `p_${Date.now()}`,
                      name: `Part ${prev.length + 1}`,
                      shape: 'box',
                      material: 'WoodPlanks',
                      position: [0, 0.5, 0],
                      rotation: [0, 0, 0],
                      scale: [0.6, 0.6, 0.6],
                    },
                  ])
                }
                className="self-start rounded-xs border border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs text-primary hover:border-primary"
              >
                + Add Sub-Part
              </button>
            </div>
          )}

          {tab === 'audit' && (
            <div className="flex flex-col gap-gutter-xs">
              {world.entities
                .filter((e) => e.partKind !== 'root' && e.partKind !== 'env')
                .map((e) => (
                  <div
                    key={e.id}
                    className="flex items-center justify-between rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-sm py-gutter-xs"
                  >
                    <div>
                      <div className="text-on-surface">
                        {e.name} <span className="text-on-surface-variant">({e.sourcePath})</span>
                      </div>
                      <div className="text-on-surface-variant">
                        SI Scale [{e.scale.join(', ')}] · Material {e.material} · Mass {e.massKg} kg
                      </div>
                    </div>
                    <span className={e.isPlaceholder ? 'text-tertiary' : 'text-success'}>
                      {e.isPlaceholder ? 'TRIG-CLAY Placeholder' : 'SI Verified'}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
