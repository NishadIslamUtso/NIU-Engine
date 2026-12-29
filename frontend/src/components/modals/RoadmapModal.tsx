import React, { useEffect } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';

export const RoadmapModal: React.FC = () => {
  const { showRoadmapModal, setShowRoadmapModal } = useNiuEngine();
  useEffect(() => {
    if (!showRoadmapModal) return;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowRoadmapModal(false); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [showRoadmapModal, setShowRoadmapModal]);
  if (!showRoadmapModal) return null;

  const items = [
    {
      phase: 'Implemented in this frontend',
      status: 'Ready',
      color: 'text-success',
      details:
        'Single-window workbench: docks, Three.js viewport (Perspective + Ortho, TransformControls, terrain brushes, chunks), Inspector, Scene Tree, Palette (Materials / Organisms / Placeables), Skeleton Selector, and all 19 workspaces.',
    },
    {
      phase: 'Native C++ / CUDA Solvers (niu-core.exe)',
      status: 'Active',
      color: 'text-success',
      details:
        'Cantera 3.2 + Reaktoro 2.13 chemistry, Project Chrono NSC rigid bodies, explicit-cudaMalloc CUDA sm_86 Hertz-Mindlin DEM, and safe-pocket Chrono::FSI::SPH CUDA fluid pocket.',
    },
    {
      phase: 'Desktop shell & AI Agent HTTP RPC',
      status: 'Active',
      color: 'text-success',
      details:
        'Electron main supervises niu-core over stdio JSON-lines (protocol v1) and serves an AI Agent HTTP/JSON RPC bridge on http://127.0.0.1:19420 (/health, /capabilities, /status, /physics_audit, /entities, /events, /command, /screenshot).',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-dim/80 p-gutter-lg select-none"
      onClick={() => setShowRoadmapModal(false)}
    >
      <div
        className="w-full max-w-xl rounded-xs border border-outline-variant bg-surface-container"
        onClick={(e) => e.stopPropagation()}
      >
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
