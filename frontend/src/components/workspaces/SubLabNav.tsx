import React from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { WorkspaceId } from '../../types/niu';

const SUB_LABS: Array<{ id: WorkspaceId; label: string }> = [
  { id: '3d', label: '← 3D Scene' },
  { id: 'animate', label: 'Animate' },
  { id: 'physics', label: 'Physics' },
  { id: 'softtissue', label: 'SoftTissue' },
  { id: 'particles', label: 'Particles' },
  { id: 'voxel', label: 'Voxel' },
  { id: 'items', label: 'Items' },
  { id: 'visualscripting', label: 'Visual Script' },
  { id: 'audio', label: 'Audio' },
  { id: 'medical', label: 'Medical' },
  { id: 'emotion', label: 'Emotion' },
  { id: 'bodily', label: 'Bodily' },
  { id: 'agent', label: 'Agent' },
  { id: 'plugins', label: 'Plugins' },
];

export const SubLabNav: React.FC = () => {
  const { activeWorkspace, setActiveWorkspace } = useNiuEngine();

  return (
    <div className="h-7 shrink-0 bg-surface-container-lowest border-b border-outline-variant px-gutter-xs flex items-center gap-gutter-2xs select-none">
      <span className="font-mono text-mono-xs uppercase tracking-wider text-on-surface-variant shrink-0 mr-1">
        NIU Sub-Lab
      </span>
      <div className="toolbar-scroll flex min-w-0 flex-1 items-center gap-gutter-2xs overflow-x-auto">
      {SUB_LABS.map((lab) => {
        const active = activeWorkspace === lab.id;
        return (
          <button
            key={lab.id}
            type="button"
            onClick={() => setActiveWorkspace(lab.id)}
            className={`shrink-0 whitespace-nowrap px-gutter-xs py-0.5 rounded-xs font-label text-label-sm leading-tight transition-colors ${
              active
                ? 'bg-secondary-container text-on-secondary-container'
                : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
            }`}
          >
            {lab.label}
          </button>
        );
      })}
      </div>
    </div>
  );
};
