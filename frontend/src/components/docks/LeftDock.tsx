import React, { useEffect, useMemo, useState } from 'react';
import { useNiuEngine, ElectronAssetEntry } from '../../state/useNiuEngine';
import { EntityNode, PartKind } from '../../types/niu';
import { PanelResizeRail } from '../ui/PanelResizeRail';

type PaletteCat = 'materials' | 'organisms' | 'placeables';

export const LeftDock: React.FC = () => {
  const {
    world,
    selectedIds,
    selectEntity,
    toggleEntityVisibility,
    spawnEntity,
    duplicateEntity,
    deleteEntity,
    reparentEntity,
    virtualFiles,
    selectedFileId,
    setSelectedFileId,
    setInspectFileInDock,
    createVirtualFile,
    renameVirtualFile,
    duplicateVirtualFile,
    paletteItems,
    materialSpecs,
    armedPaletteId,
    setArmedPaletteId,
    setToolMode,
    setActiveTool,
    setPaintMaterial,
    setActiveWorkspace,
    listElectronAssets,
    bridgeStatus,
  } = useNiuEngine();
  const isElectron = bridgeStatus.mode === 'Embedded Core';
  const [diskAssets, setDiskAssets] = useState<ElectronAssetEntry[]>([]);

  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    void listElectronAssets().then((list) => {
      if (alive) setDiskAssets(list);
    });
    return () => {
      alive = false;
    };
  }, [isElectron, listElectronAssets]);

  const [treeFilter, setTreeFilter] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [expandedBuckets, setExpandedBuckets] = useState<Record<string, boolean>>({
    structures: true,
    villagers: false,
    organisms: false,
    props: false,
  });
  const [showAllBuckets, setShowAllBuckets] = useState<Record<string, boolean>>({});
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [draggedEntityId, setDraggedEntityId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // FileSystem compact controls
  const [currentFolder, setCurrentFolder] = useState<string>('res://');
  const [folderHistory, setFolderHistory] = useState<string[]>(['res://']);
  const [histIdx, setHistIdx] = useState(0);
  const [newFilePrompt, setNewFilePrompt] = useState(false);
  const [newFileName, setNewFileName] = useState('custom_rule.json');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  // Palette filter
  const [paletteCat, setPaletteCat] = useState<PaletteCat>('organisms');

  // Resizable & collapsible LeftDock sections
  const [treeHeight, setTreeHeight] = useState(260);
  const [paletteHeight, setPaletteHeight] = useState(280);
  const [treeOpen, setTreeOpen] = useState(true);
  const [fsOpen, setFsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(true);

  const childrenMap = useMemo(() => {
    const map = new Map<string | null, EntityNode[]>();
    for (const ent of world.entities) {
      const list = map.get(ent.parentId) ?? [];
      list.push(ent);
      map.set(ent.parentId, list);
    }
    return map;
  }, [world.entities]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const getNodeIcon = (ent: EntityNode): { icon: string; colorClass: string } => {
    if (ent.partKind === 'root') return { icon: 'radio_button_checked', colorClass: 'text-axis-x' };
    if (ent.partKind === 'env') return { icon: 'public', colorClass: 'text-primary' };
    if (ent.partKind === 'terrain') return { icon: 'landscape', colorClass: 'text-tertiary' };
    if (ent.partKind === 'water') return { icon: 'water', colorClass: 'text-axis-z' };
    if (ent.partKind === 'structure') return { icon: 'deployed_code', colorClass: 'text-primary' };
    if (ent.partKind === 'prop') return { icon: 'inventory_2', colorClass: 'text-tertiary' };
    if (ent.partKind === 'plant') return { icon: 'forest', colorClass: 'text-success' };
    if (ent.partKind === 'agent') return { icon: 'accessibility_new', colorClass: 'text-primary' };
    return { icon: 'deployed_code', colorClass: 'text-on-surface-variant' };
  };

  const renderBucketedRootChildren = (parentId: string): React.ReactNode => {
    const kids = childrenMap.get(parentId) ?? [];
    const q = treeFilter.trim().toLowerCase();
    // Keep flat rendering for small scenes or active searches (capped at 80 rows)
    if (kids.length <= 40 || q) {
      return renderTreeRows(parentId);
    }
    const coreNodes: EntityNode[] = [];
    const buckets: Array<{ key: string; label: string; icon: string; items: EntityNode[] }> = [
      { key: 'structures', label: 'Structures', icon: 'home', items: [] },
      { key: 'villagers', label: 'Villagers', icon: 'groups', items: [] },
      { key: 'organisms', label: 'Animals & Flora', icon: 'forest', items: [] },
      { key: 'props', label: 'Props & Other', icon: 'inventory_2', items: [] },
    ];
    for (const ent of kids) {
      if (ent.partKind === 'env' || ent.partKind === 'terrain' || ent.partKind === 'water' || ent.partKind === 'light') {
        coreNodes.push(ent);
      } else if (ent.partKind === 'structure') {
        buckets[0].items.push(ent);
      } else if (ent.partKind === 'agent') {
        buckets[1].items.push(ent);
      } else if (ent.partKind === 'plant') {
        buckets[2].items.push(ent);
      } else {
        buckets[3].items.push(ent);
      }
    }
    const renderSingleRow = (ent: EntityNode) => {
      const isSelected = selectedIds.includes(ent.id) || world.selectedId === ent.id;
      const { icon, colorClass } = getNodeIcon(ent);
      return (
        <div
          key={ent.id}
          onClick={(e) => selectEntity(ent.id, e.shiftKey || e.ctrlKey || e.metaKey)}
          className={`group flex cursor-pointer items-center justify-between px-gutter-xs py-gutter-2xs transition-colors ${
            isSelected
              ? 'bg-secondary-container text-on-secondary-container'
              : 'text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <div className="flex min-w-0 items-center gap-gutter-xs">
            <span className={`material-symbols-outlined text-[13px] ${colorClass}`} aria-hidden="true">{icon}</span>
            <span className="truncate font-body text-body-sm">{ent.name}</span>
          </div>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); toggleEntityVisibility(ent.id); }}
            aria-label="Toggle visibility"
            className="text-on-surface-variant hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
              {ent.visible ? 'visibility' : 'visibility_off'}
            </span>
          </button>
        </div>
      );
    };
    return (
      <>
        {coreNodes.map(renderSingleRow)}
        {buckets.map((b) => {
          if (b.items.length === 0) return null;
          const isOpen = Boolean(expandedBuckets[b.key]);
          const showAll = Boolean(showAllBuckets[b.key]);
          const shown = showAll ? b.items : b.items.slice(0, 40);
          return (
            <div key={b.key} className="mt-0.5 flex flex-col">
              <button
                type="button"
                onClick={() => setExpandedBuckets((p) => ({ ...p, [b.key]: !p[b.key] }))}
                className="flex items-center justify-between rounded-xs px-gutter-xs py-1 text-left font-label text-label-sm text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
              >
                <span className="flex items-center gap-1">
                  <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                    {isOpen ? 'expand_more' : 'chevron_right'}
                  </span>
                  <span className="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">{b.icon}</span>
                  {b.label}
                </span>
                <span className="font-mono text-mono-xs tabular-nums">{b.items.length}</span>
              </button>
              {isOpen && (
                <div className="ml-gutter-sm flex flex-col border-l border-outline-variant pl-gutter-xs">
                  {shown.map(renderSingleRow)}
                  {b.items.length > 40 && (
                    <button
                      type="button"
                      onClick={() => setShowAllBuckets((p) => ({ ...p, [b.key]: !p[b.key] }))}
                      className="py-1 text-left font-mono text-mono-xs text-primary hover:underline"
                    >
                      {showAll ? 'Show fewer' : `Show all ${b.items.length}…`}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  };

  const renderTreeRows = (parentId: string | null): React.ReactNode => {
    const nodes = childrenMap.get(parentId) ?? [];
    return nodes.map((ent) => {
      const kids = childrenMap.get(ent.id) ?? [];
      const matches =
        !treeFilter.trim() ||
        ent.name.toLowerCase().includes(treeFilter.toLowerCase()) ||
        ent.nodeType.toLowerCase().includes(treeFilter.toLowerCase());
      const isSelected = selectedIds.includes(ent.id) || world.selectedId === ent.id;
      const isDragTarget = dragOverId === ent.id;
      const isCollapsed = Boolean(collapsedIds[ent.id]);
      const { icon, colorClass } = getNodeIcon(ent);

      return (
        <React.Fragment key={ent.id}>
          {matches && (
            <div
              draggable={ent.id !== 'root_main'}
              onDragStart={(e) => {
                if (ent.id === 'root_main') return;
                setDraggedEntityId(ent.id);
                e.dataTransfer.setData('text/plain', ent.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!draggedEntityId || draggedEntityId === ent.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverId !== ent.id) setDragOverId(ent.id);
              }}
              onDragLeave={() => {
                if (dragOverId === ent.id) setDragOverId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const srcId = draggedEntityId || e.dataTransfer.getData('text/plain');
                setDraggedEntityId(null);
                setDragOverId(null);
                if (srcId && srcId !== ent.id) {
                  reparentEntity(srcId, ent.id);
                }
              }}
              onDragEnd={() => {
                setDraggedEntityId(null);
                setDragOverId(null);
              }}
              onClick={(e) => selectEntity(ent.id, e.shiftKey || e.ctrlKey || e.metaKey)}
              className={`group flex cursor-pointer items-center justify-between px-gutter-xs py-gutter-2xs transition-colors ${
                isDragTarget
                  ? 'border border-dashed border-primary bg-primary-container/30 text-on-surface'
                  : isSelected
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface hover:bg-surface-container-high'
              }`}
            >
              <div className="flex min-w-0 items-center gap-gutter-xs">
                {kids.length > 0 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCollapse(ent.id);
                    }}
                    className="flex items-center text-on-surface-variant hover:text-on-surface"
                  >
                    <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                      {isCollapsed ? 'chevron_right' : 'expand_more'}
                    </span>
                  </button>
                ) : null}
                <span className={`material-symbols-outlined text-[13px] ${colorClass}`} aria-hidden="true">
                  {icon}
                </span>
                <span className="truncate font-body text-body-sm">{ent.name}</span>
                {ent.isPlaceholder && (
                  <span className="rounded-xs border border-tertiary/50 px-1 font-mono text-mono-xs text-tertiary">
                    TRIG
                  </span>
                )}
              </div>

              <div className="flex items-center gap-gutter-2xs">
                {ent.id !== 'root_main' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteEntity(ent.id);
                    }}
                    title="Delete node"
                    className="hidden group-hover:inline-flex text-on-surface-variant hover:text-error"
                  >
                    <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                      close
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleEntityVisibility(ent.id);
                  }}
                  aria-label="Toggle visibility"
                  title={ent.visible ? 'Hide node' : 'Show node'}
                  className="text-on-surface-variant hover:text-on-surface"
                >
                  <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                    {ent.visible ? 'visibility' : 'visibility_off'}
                  </span>
                </button>
              </div>
            </div>
          )}
          {!isCollapsed && kids.length > 0 && (
            <div className="ml-gutter-sm flex flex-col border-l border-outline-variant pl-gutter-xs">
              {renderTreeRows(ent.id)}
            </div>
          )}
        </React.Fragment>
      );
    });
  };

  const folders = useMemo(() => {
    const set = new Set<string>(['res://']);
    virtualFiles.forEach((f) => set.add(f.folder));
    return Array.from(set).sort();
  }, [virtualFiles]);

  const navigateFolder = (folder: string) => {
    const nextHist = [...folderHistory.slice(0, histIdx + 1), folder];
    setFolderHistory(nextHist);
    setHistIdx(nextHist.length - 1);
    setCurrentFolder(folder);
  };

  const visibleFiles = useMemo(() => {
    return virtualFiles.filter((f) => currentFolder === 'res://' || f.folder === currentFolder);
  }, [virtualFiles, currentFolder]);

  const filteredPalette = useMemo(
    () => paletteItems.filter((item) => item.category === paletteCat),
    [paletteItems, paletteCat]
  );

  const armedItem = useMemo(
    () => paletteItems.find((p) => p.id === armedPaletteId) ?? paletteItems[0],
    [paletteItems, armedPaletteId]
  );

  const handlePlaceArmed = () => {
    if (!armedItem) return;
    if (armedItem.category === 'materials') {
      const spec = materialSpecs.find(
        (m) =>
          m.id === armedItem.assetId ||
          m.name === armedItem.name ||
          m.id.toLowerCase() === armedItem.name.toLowerCase()
      );
      setPaintMaterial(spec?.id ?? armedItem.name);
      setToolMode('terrain');
      setActiveTool('Paint');
    } else {
      spawnEntity(armedItem.partKind, armedItem.name.toLowerCase().replace(/\s+/g, '_'), undefined, {
        assetId: armedItem.assetId,
        material: armedItem.name,
        massKg: armedItem.massKg,
      });
    }
  };

  return (
    <aside className="flex h-full min-h-0 min-w-0 select-none flex-col overflow-hidden border-r border-outline-variant bg-surface-container-low">
      {/* 1. SCENE TREE */}
      <section
        className="flex min-h-0 flex-col border-b border-outline-variant"
        style={treeOpen ? { height: fsOpen || paletteOpen ? treeHeight : undefined, flex: !fsOpen && !paletteOpen ? 1 : undefined, flexShrink: fsOpen || paletteOpen ? 0 : 1 } : { flexShrink: 0 }}
      >
        <div className="relative flex items-center justify-between border-b border-outline-variant bg-surface-container-lowest">
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setTreeOpen((v) => !v)}
              title={treeOpen ? 'Collapse Scene Tree' : 'Expand Scene Tree'}
              className="flex items-center gap-1 border-r border-t-2 border-outline-variant border-t-primary bg-surface-container-low px-gutter-sm py-gutter-xs font-label text-label-sm text-primary"
            >
              <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                {treeOpen ? 'expand_more' : 'chevron_right'}
              </span>
              Scene ({world.entities.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveWorkspace('assets')}
              className="px-gutter-md py-gutter-xs font-label text-label-sm text-on-surface-variant hover:text-on-surface"
            >
              Import
            </button>
          </div>
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => duplicateEntity(world.selectedId)}
              title="Duplicate Selected (Ctrl+D)"
              aria-label="Duplicate node"
              className="px-gutter-xs text-on-surface-variant hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                content_copy
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddMenu((v) => !v)}
              title="Add Child Node (Ctrl+A)"
              aria-label="Add node"
              className="px-gutter-xs text-on-surface-variant hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                add
              </span>
            </button>
          </div>

          {showAddMenu && (
            <div className="absolute right-1 top-full z-40 mt-0.5 flex w-52 flex-col rounded-xs border border-primary/60 bg-surface-container-high py-1 font-body text-body-sm">
              {(
                [
                  ['structure', 'Structure'],
                  ['prop', 'Prop (RigidBody)'],
                  ['rock', 'Rock (Static)'],
                  ['plant', 'Plant (Organism)'],
                  ['agent', 'Agent'],
                ] as Array<[PartKind, string]>
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    spawnEntity(kind);
                    setShowAddMenu(false);
                  }}
                  className="px-gutter-sm py-1 text-left text-on-surface hover:bg-secondary-container"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {treeOpen && (
          <>
            <div className="border-b border-outline-variant bg-surface-container p-gutter-xs">
              <input
                type="search"
                value={treeFilter}
                onChange={(e) => setTreeFilter(e.target.value)}
                placeholder="Filter nodes..."
                className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-body text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none"
              />
            </div>

            <div className="flex flex-1 flex-col overflow-y-auto p-gutter-xs">
              {childrenMap.get(null)?.map((root) => {
                const isSelected = selectedIds.includes(root.id) || world.selectedId === root.id;
                const { icon, colorClass } = getNodeIcon(root);
                return (
                  <React.Fragment key={root.id}>
                    <div
                      onClick={(e) => selectEntity(root.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                      className={`flex cursor-pointer items-center gap-gutter-xs px-gutter-xs py-gutter-2xs ${
                        isSelected ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface hover:bg-surface-container-high'
                      }`}
                    >
                      <span className={`material-symbols-outlined text-[13px] ${colorClass}`} aria-hidden="true">{icon}</span>
                      <span className="truncate font-body text-body-sm">{root.name}</span>
                    </div>
                    <div className="ml-gutter-sm flex flex-col border-l border-outline-variant pl-gutter-xs">
                      {renderBucketedRootChildren(root.id)}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </>
        )}
      </section>

      {treeOpen && (fsOpen || paletteOpen) && (
        <PanelResizeRail orientation="horizontal" width={treeHeight} minWidth={90} maxWidth={560} onWidthChange={setTreeHeight} />
      )}

      {/* 2. FILESYSTEM */}
      <section
        className="flex min-h-0 flex-col border-b border-outline-variant"
        style={fsOpen ? { flex: 1, minHeight: 80 } : { flexShrink: 0 }}
      >
        <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs">
          <button
            type="button"
            onClick={() => setFsOpen((v) => !v)}
            className="flex items-center gap-1 font-label text-label-sm text-on-surface hover:text-primary"
          >
            <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
              {fsOpen ? 'expand_more' : 'chevron_right'}
            </span>
            FileSystem
          </button>
          <div className="flex items-center gap-gutter-xs">
            <select
              aria-label="Folder Filter"
              value={currentFolder}
              onChange={(e) => navigateFolder(e.target.value)}
              className="bg-transparent pr-4 font-mono text-mono-sm text-on-surface-variant hover:text-on-surface focus:outline-none"
            >
              {folders.map((folder) => (
                <option key={folder} value={folder} className="bg-surface-container text-on-surface">
                  {folder === 'res://' ? 'res://assets' : folder}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setNewFilePrompt((v) => !v)}
              title="New Schema / Script File"
              className="text-on-surface-variant hover:text-primary"
            >
              <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                note_add
              </span>
            </button>
          </div>
        </div>

        {fsOpen && newFilePrompt && (
          <div className="flex items-center gap-1 border-b border-outline-variant bg-surface-container p-gutter-xs font-mono text-mono-sm">
            <input
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              className="min-w-0 flex-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                const folder = currentFolder === 'res://' ? 'res://data' : currentFolder;
                const kind = newFileName.endsWith('.rs') ? 'script' : 'json';
                createVirtualFile(folder, newFileName, kind);
                setNewFilePrompt(false);
              }}
              className="rounded-xs bg-primary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-primary-container"
            >
              New
            </button>
          </div>
        )}

        {fsOpen && (
        <div className="flex flex-1 flex-col gap-gutter-2xs overflow-y-auto p-gutter-xs font-mono text-mono-sm">
          {visibleFiles.map((file) => {
            const active = file.id === selectedFileId;
            const iconMeta =
              file.kind === 'scene'
                ? { icon: 'folder', color: 'text-primary' }
                : file.kind === 'model'
                  ? { icon: 'deployed_code', color: 'text-on-surface-variant' }
                  : file.kind === 'json'
                    ? { icon: 'data_object', color: file.name.includes('species') ? 'text-success' : 'text-tertiary' }
                    : file.kind === 'script'
                      ? { icon: 'code', color: 'text-primary' }
                      : { icon: 'package_2', color: 'text-on-surface-variant' };

            return (
              <div
                key={file.id}
                onClick={() => {
                  setSelectedFileId(file.id);
                  if (file.kind === 'json' || file.kind === 'scene') {
                    setInspectFileInDock(true);
                  } else if (file.kind === 'script') {
                    setActiveWorkspace('script');
                  }
                }}
                className={`group flex cursor-pointer items-center justify-between px-gutter-xs py-gutter-2xs ${
                  active
                    ? 'bg-surface-container-high text-primary'
                    : 'text-on-surface hover:bg-surface-container-high'
                }`}
              >
                <div className="flex min-w-0 items-center gap-gutter-xs">
                  <span className={`material-symbols-outlined text-[13px] ${iconMeta.color}`} aria-hidden="true">
                    {iconMeta.icon}
                  </span>
                  {renamingId === file.id ? (
                    <input
                      autoFocus
                      value={renameText}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameText(e.target.value)}
                      onBlur={() => {
                        renameVirtualFile(file.id, renameText);
                        setRenamingId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          renameVirtualFile(file.id, renameText);
                          setRenamingId(null);
                        }
                      }}
                      className="w-28 rounded-xs border border-primary bg-surface-container-lowest px-1 text-mono-sm text-on-surface focus:outline-none"
                    />
                  ) : (
                    <span className="truncate">
                      {file.folder.replace('res://', '') ? `${file.folder.replace('res://', '')}/` : ''}
                      {file.name}
                    </span>
                  )}
                </div>

                <div className="hidden items-center gap-gutter-2xs group-hover:flex">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingId(file.id);
                      setRenameText(file.name);
                    }}
                    title="Rename"
                    className="text-on-surface-variant hover:text-on-surface"
                  >
                    <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                      edit
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateVirtualFile(file.id);
                    }}
                    title="Duplicate"
                    className="text-on-surface-variant hover:text-on-surface"
                  >
                    <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                      content_copy
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
          {isElectron && (
            <>
              <div className="px-gutter-xs pt-1 text-mono-xs uppercase tracking-wider text-on-surface-variant">
                Project Assets (on disk)
              </div>
              {diskAssets.length === 0 ? (
                <div className="px-gutter-xs text-on-surface-variant">No imported assets yet — use AssetLib Import.</div>
              ) : (
                diskAssets.map((a) => (
                  <div
                    key={a.path}
                    title={a.path}
                    className="flex items-center justify-between gap-gutter-xs px-gutter-xs py-gutter-2xs text-on-surface hover:bg-surface-container-high"
                  >
                    <span className="truncate">{a.name}</span>
                    <span className="shrink-0 text-mono-xs text-on-surface-variant">
                      {(a.size / 1024).toFixed(1)} KB
                    </span>
                  </div>
                ))
              )}
            </>
          )}
        </div>
        )}
      </section>

      {paletteOpen && (treeOpen || fsOpen) && (
        <PanelResizeRail orientation="horizontal" width={paletteHeight} minWidth={110} maxWidth={520} onWidthChange={setPaletteHeight} invert />
      )}

      {/* 3. NIU PALETTE (Crisp Flat Technical List) */}
      <section
        className="flex min-h-0 flex-col"
        style={paletteOpen ? { height: paletteHeight, flexShrink: 0, minHeight: 110 } : { flexShrink: 0 }}
      >
        <div className="flex items-center justify-between gap-1 border-b border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs">
          <button
            type="button"
            onClick={() => setPaletteOpen((v) => !v)}
            className="flex items-center gap-1 font-label text-label-sm text-on-surface hover:text-primary shrink-0"
          >
            <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
              {paletteOpen ? 'expand_more' : 'chevron_right'}
            </span>
            Palette
          </button>
          <button
            type="button"
            onClick={() => {
              if (!armedPaletteId) {
                const first = filteredPalette[0] ?? paletteItems[0];
                if (first) setArmedPaletteId(first.id);
              } else {
                handlePlaceArmed();
              }
            }}
            className="truncate rounded-xs bg-primary-container px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-primary-container hover:bg-primary hover:text-on-primary"
          >
            {armedPaletteId ? `${armedItem?.category === 'materials' ? 'Paint ' : 'Place '}${armedItem?.name ?? 'Item'}` : 'Arm Item'}
          </button>
        </div>

        {paletteOpen && (
        <>
        <div className="grid grid-cols-3 gap-gutter-2xs border-b border-outline-variant bg-surface-container p-gutter-xs">
          {(
            [
              ['materials', 'Materials'],
              ['organisms', 'Organisms'],
              ['placeables', 'Placeables'],
            ] as const
          ).map(([cat, label]) => (
            <button
              key={cat}
              type="button"
              onClick={() => setPaletteCat(cat)}
              className={`rounded-xs py-gutter-2xs font-label text-label-sm ${
                paletteCat === cat
                  ? 'bg-secondary-container text-on-secondary-container'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-1 flex-col gap-gutter-2xs overflow-y-auto p-gutter-xs">
          {filteredPalette.map((item) => {
            const isArmed = armedPaletteId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (isArmed) {
                    setArmedPaletteId(null);
                  } else {
                    setArmedPaletteId(item.id);
                    if (item.category === 'materials') {
                      const spec = materialSpecs.find(
                        (m) =>
                          m.id === item.assetId ||
                          m.name === item.name ||
                          m.id.toLowerCase() === item.name.toLowerCase()
                      );
                      setPaintMaterial(spec?.id ?? item.name);
                      setToolMode('terrain');
                      setActiveTool('Paint');
                    } else {
                      setToolMode('objects');
                      setActiveTool('Place');
                    }
                  }
                }}
                title={`${item.description} (${item.provenance})`}
                className={`flex items-center justify-between rounded-xs border px-gutter-xs py-1 ${
                  isArmed
                    ? 'border-primary/50 bg-secondary-container text-on-secondary-container'
                    : 'border-outline-variant bg-surface-container-high text-on-surface hover:border-primary'
                }`}
              >
                <div className="flex min-w-0 items-center gap-gutter-xs">
                  <span
                    className="h-2.5 w-2.5 shrink-0 border border-outline"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="truncate font-body text-body-sm">{item.name}</span>
                </div>
                <span className="shrink-0 font-mono text-mono-xs text-on-surface-variant">
                  {item.category === 'materials' ? 'paint' : '+'}
                </span>
              </button>
            );
          })}
        </div>
        </>
        )}
      </section>
    </aside>
  );
};
