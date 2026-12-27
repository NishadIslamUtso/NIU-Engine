import React from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';

export const RoadmapModal: React.FC = () => {
  const { showRoadmapModal, setShowRoadmapModal } = useNiuEngine();
  if (!showRoadmapModal) return null;

  const items = [
    {
      phase: 'Implemented in this frontend (UI only)',
      status: 'Ready',
      color: 'text-success',
      details:
        'Godot-4 single-window workbench: docks, Three.js viewport (Perspective + Ortho Top/Front, TransformControls, terrain brushes, 10m chunks), Inspector, Scene Tree, Palette (Materials / Organisms / Placeables), and all workspaces. The renderer renders Rust snapshots and sends commands via src/bridge — it never simulates.',
    },
    {
      phase: 'Preview solvers (browser, labelled)',
      status: 'Preview Only',
      color: 'text-tertiary',
      details:
        'Particle, Physics, Animate and Soft-Tissue screens show visual authoring previews (draggable nodes, poke/drop tests, rig playback). These previews are NOT the simulation: real Chrono rigid/DEM/FSI, Cantera/Reaktoro chemistry, and PD-muscle solving run in the Rust core and stream back through the bridge.',
    },
    {
      phase: 'Native desktop backend (Embedded Core)',
      status: 'Active',
      color: 'text-success',
      details:
        'Electron main supervises niu-core over stdio JSON-lines (protocol v1, src/bridge/protocol.ts), owns native save/open dialogs, and streams authoritative scene snapshots. No HTTP ports. Note: waken-chem FFI chemistry is currently gated behind an opt-in Cargo feature (inactive in default builds).',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-dim/80 p-gutter-lg select-none">
      <div className="w-full max-w-xl rounded-xs border border-outline-variant bg-surface-container">
        <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-low px-gutter-md py-gutter-sm">
          <span className="font-title text-title-sm text-on-surface">
            NIU Engine — Status &amp; PLAN.md Roadmap
          </span>
          <button
            type="button"
            onClick={() => setShowRoadmapModal(false)}
            aria-label="Close Roadmap"
            className="text-on-surface-variant hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
        <div className="p-gutter-md flex flex-col gap-gutter-sm">
          {items.map((item) => (
            <div
              key={item.phase}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest p-gutter-sm flex flex-col gap-1"
            >
              <div className="flex items-center justify-between">
                <span className="font-title text-title-sm text-on-surface">{item.phase}</span>
                <span className={`font-mono text-mono-sm ${item.color}`}>{item.status}</span>
              </div>
              <p className="font-body text-body-sm text-on-surface-variant leading-relaxed">
                {item.details}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
