import React, { useEffect, useMemo, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { NEW_PROJECT_TEMPLATES, NewProjectTemplate } from '../../data/projectTemplates';

export const NewProjectModal: React.FC = () => {
  const { showNewProjectModal, setShowNewProjectModal, createNewProject } = useNiuEngine();
  const [selectedTemplate, setSelectedTemplate] = useState<string>('empty');
  useEffect(() => {
    if (!showNewProjectModal) return;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowNewProjectModal(false); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [showNewProjectModal, setShowNewProjectModal]);
  const template = NEW_PROJECT_TEMPLATES.find(t => t.id === selectedTemplate) || NEW_PROJECT_TEMPLATES[0];
  const preview = useMemo(() => template.buildSnapshot(), [template]);
  if (!showNewProjectModal) return null;

  const handleCreate = () => {
    createNewProject(template.id);
    setShowNewProjectModal(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-dim/80 p-gutter-lg select-none"
      onClick={() => setShowNewProjectModal(false)}
    >
      <div
        className="w-full max-w-2xl rounded-xs border border-outline-variant bg-surface-container"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-low px-gutter-md py-gutter-sm">
          <span className="font-title text-title-sm text-on-surface">
            New Project
          </span>
          <button
            type="button"
            onClick={() => setShowNewProjectModal(false)}
            aria-label="Close New Project"
            className="text-on-surface-variant hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
        <div className="p-gutter-md flex flex-col gap-gutter-sm max-h-[70vh] overflow-auto">
          <p className="font-body text-body-sm text-on-surface-variant">
            Choose a template to start your project. Templates provide pre-configured worlds with terrain, entities, and editor settings.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-sm">
            {NEW_PROJECT_TEMPLATES.map((t: NewProjectTemplate) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTemplate(t.id)}
                className={`relative rounded-xs border p-gutter-sm flex flex-col gap-2 text-left transition-all ${
                  selectedTemplate === t.id
                    ? 'border-primary bg-primary-container/10'
                    : 'border-outline-variant bg-surface-container-lowest hover:border-primary'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[24px] text-on-surface">
                    {t.icon}
                  </span>
                  <span className="font-title text-title-sm text-on-surface">{t.name}</span>
                </div>
                <p className="font-body text-body-xs text-on-surface-variant leading-relaxed">
                  {t.description}
                </p>
                {selectedTemplate === t.id && (
                  <div className="absolute inset-0 border-2 border-primary pointer-events-none rounded-xs" />
                )}
              </button>
            ))}
          </div>
          <div className="rounded-xs border border-outline-variant bg-surface-container-lowest p-gutter-sm flex flex-col gap-2">
            <span className="font-label text-label-sm text-on-surface">Preview: {template.name}</span>
            <p className="font-body text-body-xs text-on-surface-variant">{template.description}</p>
            <div className="flex flex-wrap gap-1">
              <span className="px-2 py-0.5 rounded text-mono-xs bg-surface-container-highest text-on-surface-variant">
                Entities: {preview.entities.length}
              </span>
              <span className="px-2 py-0.5 rounded text-mono-xs bg-surface-container-highest text-on-surface-variant">
                Terrain: {preview.terrain.hasTerrain ? 'Yes' : 'No'}
              </span>
              <span className="px-2 py-0.5 rounded text-mono-xs bg-surface-container-highest text-on-surface-variant">
                Water: {preview.terrain.hasWater ? 'Yes' : 'No'}
              </span>
            </div>
          </div>
          <div className="flex justify-end gap-gutter-xs pt-gutter-xs border-t border-outline-variant">
            <button
              type="button"
              onClick={() => setShowNewProjectModal(false)}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-md py-gutter-xs font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCreate}
              className="rounded-xs border border-primary bg-primary-container px-gutter-md py-gutter-xs font-label text-label-sm text-on-primary-container hover:brightness-110"
            >
              Create Project
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};