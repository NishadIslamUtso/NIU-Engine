// @ts-nocheck
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNiuEngine, ElectronAssetEntry } from '../../state/useNiuEngine';
import { getCachedMeshGroup } from '../../utils/assetGeometryCache';
import { loadPhysicallyBasedDb, PbNormalizedMaterial } from '../../utils/physicallyBasedDb';
import { MATERIAL_MAKER_PRESETS, synthesizeMaterialMakerMaps } from '../../utils/materialMakerEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';

interface TextureManifestEntry {
  id: string;
  label: string;
  category: string;
  source: string;
  assetId: string;
  license: string;
  maps: { diff?: string; nor?: string; rough?: string; ao?: string; metal?: string };
  bytes: number;
}

export const AssetLibWorkspace: React.FC = () => {
  const {
    assets,
    world,
    importLocalAssetFiles,
    replacePlaceholderAsset,
    modules,
    toggleModule,
    spawnEntity,
    setActiveWorkspace,
    listElectronAssets,
    setElectronAssetSettings,
    saveElectronThumb,
    selectedEntity,
    shaderGraph,
    setShaderGraph,
    notify,
  } = useNiuEngine();

  const [filterMode, setFilterMode] = useState<'all' | 'needed' | 'placeholders'>('all');
  const [search, setSearch] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState<string>(assets[0]?.assetId ?? '');
  const [cc0Assets, setCc0Assets] = useState<Array<{ file: string; label: string; category: string; targetHeightM: number; bytes: number }>>([]);
  const [cc0Cat, setCc0Cat] = useState<string>('all');
  const [libraryTab, setLibraryTab] = useState<'models' | 'textures' | 'pb' | 'ptex' | 'catalog'>('models');
  const [pbrTextures, setPbrTextures] = useState<TextureManifestEntry[]>([]);
  const [texCat, setTexCat] = useState<string>('all');
  const [pbMaterials, setPbMaterials] = useState<PbNormalizedMaterial[]>([]);
  const [pbCat, setPbCat] = useState<string>('all');
  useEffect(() => {
    fetch('./assets/3d/manifest.json')
      .then((r) => r.json())
      .then((d) => { if (Array.isArray(d?.assets)) setCc0Assets(d.assets); })
      .catch(() => {});
    fetch('./assets/textures/manifest.json')
      .then((r) => r.json())
      .then((d) => { if (Array.isArray(d?.textures)) setPbrTextures(d.textures); })
      .catch(() => {});
    loadPhysicallyBasedDb().then((db) => setPbMaterials(db.materials)).catch(() => {});
  }, []);
  useEffect(() => {
    (window as unknown as { __niuSetAssetTab?: (t: string) => void }).__niuSetAssetTab = (t) => {
      setLibraryTab(t as 'models' | 'textures' | 'pb' | 'ptex' | 'catalog');
    };
    return () => { delete (window as unknown as { __niuSetAssetTab?: unknown }).__niuSetAssetTab; };
  }, []);
  const filteredCc0 = useMemo(() => {
    return cc0Assets.filter((a) => {
      if (cc0Cat !== 'all' && a.category !== cc0Cat) return false;
      if (search.trim() && !a.label.toLowerCase().includes(search.toLowerCase()) && !a.file.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [cc0Assets, cc0Cat, search]);
  const filteredTextures = useMemo(() => {
    return pbrTextures.filter((t) => {
      if (texCat !== 'all' && t.category !== texCat) return false;
      if (search.trim() && !t.label.toLowerCase().includes(search.toLowerCase()) && !t.id.toLowerCase().includes(search.toLowerCase()) && !t.assetId.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [pbrTextures, texCat, search]);
  const pbCategories = useMemo(() => {
    return ['all', ...Array.from(new Set(pbMaterials.map((m) => m.category))).sort()];
  }, [pbMaterials]);
  const filteredPb = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pbMaterials.filter((m) => {
      if (pbCat !== 'all' && m.category !== pbCat) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q) && !m.tags.some((t) => t.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [pbMaterials, pbCat, search]);
  const applyTextureSetToSelected = (tex: TextureManifestEntry) => {
    if (!selectedEntity) {
      notify('Select an entity in the 3D Scene first', 'warn');
      return;
    }
    setShaderGraph((s) => ({
      ...s,
      entityTexturesPbr: {
        ...(s.entityTexturesPbr ?? {}),
        [selectedEntity.id]: {
          map: tex.maps.diff ? `./assets/textures/${tex.maps.diff}` : undefined,
          normal: tex.maps.nor ? `./assets/textures/${tex.maps.nor}` : undefined,
          roughness: tex.maps.rough ? `./assets/textures/${tex.maps.rough}` : undefined,
          ao: tex.maps.ao ? `./assets/textures/${tex.maps.ao}` : undefined,
          metalness: tex.maps.metal ? `./assets/textures/${tex.maps.metal}` : undefined,
        },
      },
    }));
    notify(`Applied ambientCG PBR "${tex.label}" to ${selectedEntity.name}`, 'success');
  };
  const applyPbToSelected = (m: PbNormalizedMaterial) => {
    if (!selectedEntity) {
      notify('Select an entity in the 3D Scene first', 'warn');
      return;
    }
    setShaderGraph((s) => ({
      ...s,
      entityPhysicalOverrides: {
        ...(s.entityPhysicalOverrides ?? {}),
        [selectedEntity.id]: {
          name: m.name,
          color: m.hex,
          roughness: m.roughness,
          metalness: m.metalness,
          ior: m.ior,
          transmission: m.transmission,
        },
      },
    }));
    notify(`Applied physicallybased.info "${m.name}" to ${selectedEntity.name}`, 'success');
  };
  const [replacePath, setReplacePath] = useState('res://models/basalt_scanned_lod0.glb');
  const [leftWidth, setLeftWidth] = useState(248);
  const [rightWidth, setRightWidth] = useState(320);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const worldAssetIds = useMemo(
    () => new Set(world.entities.map((e) => e.assetId)),
    [world.entities]
  );

  const neededCount = useMemo(
    () => assets.filter((a) => worldAssetIds.has(a.assetId)).length,
    [assets, worldAssetIds]
  );
  const placeholderCount = useMemo(
    () => assets.filter((a) => a.isPlaceholder).length,
    [assets]
  );
  const meshCandidates = useMemo(() => {
    const list = assets
      .filter(
        (a) =>
          !a.isPlaceholder &&
          /\.(glb|gltf|obj|fbx)$/i.test(a.sourcePath)
      )
      .map((a) => a.sourcePath);
    if (!list.includes('res://models/basalt_scanned_lod0.glb')) {
      list.unshift('res://models/basalt_scanned_lod0.glb');
    }
    return Array.from(new Set(list));
  }, [assets]);

  const filteredAssets = useMemo(() => {
    return assets.filter((a) => {
      if (filterMode === 'needed' && !worldAssetIds.has(a.assetId)) return false;
      if (filterMode === 'placeholders' && !a.isPlaceholder) return false;
      if (
        search.trim() &&
        !a.assetId.toLowerCase().includes(search.toLowerCase()) &&
        !a.description.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [assets, filterMode, search, worldAssetIds]);

  const activeAsset =
    filteredAssets.find((a) => a.assetId === selectedAssetId) ?? filteredAssets[0] ?? null;

  const [diskAssets, setDiskAssets] = useState<ElectronAssetEntry[]>([]);
  const [scaleDraft, setScaleDraft] = useState('1');
  const [texChannel, setTexChannel] = useState<'map' | 'normal' | 'roughness' | 'metalness' | 'ao'>('map');
  const refreshDisk = async () => {
    setDiskAssets(await listElectronAssets());
  };
  useEffect(() => {
    void refreshDisk();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const diskEntry = activeAsset
    ? diskAssets.find((d) => d.name === (activeAsset.sourcePath.split('/').pop() ?? ''))
    : undefined;
  useEffect(() => {
    setScaleDraft(String(diskEntry?.scale ?? 1));
  }, [diskEntry?.guid, diskEntry?.scale]);
  const referencedBy = activeAsset
    ? world.entities.filter((e) => e.assetId === activeAsset.assetId).length
    : 0;

  // Dependency graph (shell-scanned external references).
  const activeBaseName = activeAsset ? (activeAsset.sourcePath.split('/').pop() ?? '') : '';
  const diskNames = new Set(diskAssets.map((d) => d.name));
  const depsOf: string[] = diskEntry?.deps ?? [];
  const missingDeps = depsOf.filter((n) => !diskNames.has(n));
  const usedByDisk = activeBaseName ? diskAssets.filter((d) => (d.deps ?? []).includes(activeBaseName)) : [];
  const selectDiskAsset = (fileName: string) => {
    const found = assets.find((a) => (a.sourcePath.split('/').pop() ?? '') === fileName);
    if (found) {
      setSelectedAssetId(found.assetId);
    } else {
      notify(`${fileName} is on disk but not in the catalog yet — import it to inspect`, 'warn');
    }
  };

  const captureThumbnail = async () => {
    if (!activeAsset) return;
    const grp = getCachedMeshGroup(activeAsset.sourcePath);
    if (!grp) {
      notify('Import the asset first (preview parse caches its mesh), then capture', 'warn');
      return;
    }
    if (!diskEntry?.guid) {
      notify('No GUID yet — import in Electron so the asset persists to disk first', 'warn');
      return;
    }
    const pts: Array<[number, number]> = [];
    grp.traverse((o: unknown) => {
      const mesh = o as { isMesh?: boolean; geometry?: { attributes?: { position?: { count: number; getX: (i: number) => number; getY: (i: number) => number; getZ: (i: number) => number } } } };
      const pos = mesh.isMesh ? mesh.geometry?.attributes?.position : undefined;
      if (!pos) return;
      const step = Math.max(1, Math.floor(pos.count / 1500));
      for (let i = 0; i < pos.count && pts.length < 4000; i += step) {
        pts.push([pos.getX(i) * 0.85 + pos.getZ(i) * 0.35, pos.getY(i)]);
      }
    });
    if (pts.length === 0) {
      notify('Cached mesh has no vertices to thumbnail', 'warn');
      return;
    }
    const cv = document.createElement('canvas');
    cv.width = 192;
    cv.height = 144;
    const g = cv.getContext('2d');
    if (!g) return;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const sx = 176 / Math.max(1e-6, maxX - minX);
    const sy = 128 / Math.max(1e-6, maxY - minY);
    const s = Math.min(sx, sy);
    g.fillStyle = '#0A0E15';
    g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#9ECAFF';
    for (const [px, py] of pts) {
      g.fillRect(8 + (px - minX) * s, cv.height - 8 - (py - minY) * s, 2, 2);
    }
    const res = await saveElectronThumb(diskEntry.guid, cv.toDataURL('image/png'));
    if (res.ok) {
      notify('Thumbnail captured to asset index', 'success');
      void refreshDisk();
    } else {
      notify(`Thumbnail save refused: ${res.error ?? 'unknown'}`, 'warn');
    }
  };

  return (
    <div className="flex h-full w-full min-h-0 bg-surface-dim select-none">
      {/* Left Dock: Content Packs, Filters, Snap-In Modules & TRIG-CLAY Pipeline */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: leftWidth, flexShrink: 0 }}>
        <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-sm py-gutter-xs flex items-center justify-between shrink-0">
          <span className="font-label text-label-md text-on-surface">Content Packs</span>
          <span className="font-mono text-mono-sm text-primary">{assets.length} Registry</span>
        </div>

        <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant shrink-0">
          {(
            [
              ['all', 'All Registry Items', assets.length],
              ['needed', 'Needed by Current World', neededCount],
              ['placeholders', 'TRIG-CLAY Placeholders', placeholderCount],
            ] as const
          ).map(([k, lbl, count]) => {
            const active = filterMode === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setFilterMode(k)}
                className={`flex items-center justify-between px-gutter-sm py-gutter-xs rounded-xs text-left ${
                  active
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                <span className={active ? 'font-label text-label-md' : 'font-body text-body-sm'}>
                  {lbl}
                </span>
                <span className="font-mono text-mono-sm">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant shrink-0">
          <span className="font-title text-title-sm text-on-surface">
            Snap-In Modules &amp; Mods
          </span>
          <div className="flex flex-col gap-1 font-mono text-mono-sm">
            {(
              [
                ['terrain', 'Terrain & Water'],
                ['pbr', 'Realistic PBR Sky'],
                ['physics', 'Chrono Physics'],
                ['npc', 'NPCs & Ecology'],
                ['openworld', 'Open-World Mod Pack'],
              ] as const
            ).map(([k, lbl]) => (
              <label
                key={k}
                className="flex items-center justify-between px-1.5 py-1 rounded-xs bg-surface-container cursor-pointer text-on-surface hover:bg-surface-container-high"
              >
                <span>{lbl}</span>
                <input
                  type="checkbox"
                  checked={modules[k]}
                  onChange={() => toggleModule(k)}
                />
              </label>
            ))}
          </div>
        </div>

        <div className="p-gutter-sm flex flex-col gap-gutter-xs">
          <span className="font-title text-title-sm text-on-surface">TRIG-CLAY Pipeline</span>
          <p className="font-body text-body-sm text-on-surface-variant leading-relaxed">
            Placed entity IDs stay independent of mesh files. Replacing a placeholder preserves
            simulation history, aging, and component links.
          </p>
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

      {/* Center: Search + Import Toolbar & 2-Col Asset Cards */}
      <main className="flex flex-col min-w-0 min-h-0 bg-surface-container-lowest flex-1">
        <div className="bg-surface-container border-b border-outline-variant px-gutter-md py-gutter-xs flex flex-wrap items-center justify-between gap-gutter-sm shrink-0">
          <div className="flex flex-wrap items-center gap-gutter-xs flex-1 min-w-[200px]">
            {(
              [
                ['models', `3D Models (${cc0Assets.length})`],
                ['textures', `PBR Textures (${pbrTextures.length})`],
                ['pb', `PhysicallyBased (${pbMaterials.length})`],
                ['ptex', `Material Maker (${MATERIAL_MAKER_PRESETS.length})`],
                ['catalog', `Scene Catalog (${assets.length})`],
              ] as const
            ).map(([tabKey, lbl]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setLibraryTab(tabKey)}
                className={`whitespace-nowrap rounded-xs border px-gutter-xs py-1 font-label text-label-sm ${libraryTab === tabKey ? 'border-primary bg-secondary-container text-on-secondary-container' : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:border-primary'}`}
              >
                {lbl}
              </button>
            ))}
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search models, textures, physicallybased materials..."
              className="flex-1 min-w-[160px] max-w-md bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-sm py-gutter-xs font-body text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none"
            />
          </div>
          {libraryTab === 'models' && (
            <div className="flex items-center gap-1 flex-wrap">
              {['all', 'building', 'human', 'animal', 'fish', 'flora', 'prop'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCc0Cat(cat)}
                  className={`rounded-xs border px-1.5 py-0.5 font-mono text-mono-xs capitalize ${cc0Cat === cat ? 'border-primary bg-primary-container text-on-primary-container' : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:border-primary'}`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
          {libraryTab === 'textures' && (
            <div className="flex items-center gap-1 flex-wrap">
              {['all', 'terrain', 'architecture', 'nature', 'metal', 'fabric'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setTexCat(cat)}
                  className={`rounded-xs border px-1.5 py-0.5 font-mono text-mono-xs capitalize ${texCat === cat ? 'border-primary bg-primary-container text-on-primary-container' : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:border-primary'}`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
          {libraryTab === 'pb' && (
            <select
              value={pbCat}
              onChange={(e) => setPbCat(e.target.value)}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-xs text-on-surface"
            >
              {pbCategories.map((c) => (
                <option key={c} value={c}>{c === 'all' ? 'All Categories' : c}</option>
              ))}
            </select>
          )}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".glb,.gltf,.obj,.fbx,.json,.bin,.png,.jpg,.jpeg,.webp,.niupack"
              onChange={(e) => {
                if (e.target.files?.length) {
                  importLocalAssetFiles(e.target.files);
                }
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              Import glTF / Pack
            </button>
          </div>
        </div>

        {libraryTab === 'models' && (
          <div className="px-gutter-md py-gutter-xs border-b border-outline-variant bg-surface-container-low flex flex-wrap items-center gap-1.5 shrink-0 font-mono text-mono-xs">
            <span className="text-on-surface-variant mr-1">Basic Primitives:</span>
            {([
              ['Cube', 'prop', 'kind:crate'],
              ['Sphere', 'prop', 'kind:sphere'],
              ['Cylinder', 'prop', 'kind:barrel'],
              ['Boulder', 'rock', 'kind:rock'],
              ['Boat', 'structure', 'kind:boat'],
              ['Cave', 'structure', 'kind:cave'],
            ] as const).map(([lbl, kind, assetId]) => (
              <button
                key={lbl}
                type="button"
                onClick={() => {
                  spawnEntity(kind, lbl, undefined, { assetId });
                  notify(`Spawned ${lbl} in 3D Scene`, 'success');
                  setActiveWorkspace('3d');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-2 py-0.5 text-on-surface hover:border-primary"
              >
                + {lbl}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-gutter-md grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-gutter-sm content-start">
          {libraryTab === 'models' ? (
            filteredCc0.map((a) => (
              <article
                key={a.file}
                className="bg-surface-container border border-outline-variant hover:border-primary/70 rounded-xs p-gutter-sm flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-title text-title-sm text-on-surface truncate">{a.label}</span>
                  <span className="font-mono text-mono-xs px-1.5 py-0.5 rounded-xs bg-surface-container-high text-primary capitalize shrink-0">
                    {a.category}
                  </span>
                </div>
                <span className="font-mono text-mono-xs text-on-surface-variant truncate">
                  assets/3d/{a.file}
                </span>
                <div className="flex items-center justify-between pt-gutter-2xs border-t border-outline-variant/60 font-mono text-mono-xs text-on-surface-variant">
                  <span>{a.targetHeightM} m · {Math.round(a.bytes / 1024)} KB</span>
                  <button
                    type="button"
                    onClick={() => {
                      const kind =
                        a.category === 'human'
                          ? 'agent'
                          : a.category === 'building'
                            ? 'structure'
                            : a.category === 'flora'
                              ? 'plant'
                              : 'prop';
                      spawnEntity(kind, a.file.replace(/\.glb$/i, ''), undefined, {
                        sourcePath: `assets/3d/${a.file}`,
                        assetId: `cc0:${a.file}`,
                      });
                      notify(`Spawned ${a.label} in 3D Scene`, 'success');
                      setActiveWorkspace('3d');
                    }}
                    className="rounded-xs bg-primary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-primary-container hover:brightness-110"
                  >
                    Spawn in 3D
                  </button>
                </div>
              </article>
            ))
          ) : libraryTab === 'textures' ? (
            filteredTextures.map((tex) => (
              <article
                key={tex.id}
                className="bg-surface-container border border-outline-variant hover:border-primary/70 rounded-xs p-gutter-sm flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center gap-gutter-sm">
                  {tex.maps.diff && (
                    <img
                      src={`./assets/textures/${tex.maps.diff}`}
                      alt={tex.label}
                      className="h-14 w-14 rounded-xs object-cover border border-outline-variant shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                    <span className="font-title text-title-sm text-on-surface truncate">{tex.label}</span>
                    <span className="font-mono text-mono-xs text-on-surface-variant truncate">{tex.source} · {tex.assetId}</span>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {Object.keys(tex.maps).map((ch) => (
                        <span key={ch} className="rounded-xs bg-surface-container-high px-1 py-0.2 font-mono text-[10px] uppercase text-primary">
                          {ch}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-gutter-2xs border-t border-outline-variant/60 font-mono text-mono-xs text-on-surface-variant">
                  <span className="capitalize">{tex.category} · {Math.round(tex.bytes / 1024)} KB · CC0</span>
                  <button
                    type="button"
                    onClick={() => applyTextureSetToSelected(tex)}
                    className="whitespace-nowrap shrink-0 rounded-xs bg-primary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-primary-container hover:brightness-110"
                  >
                    Apply to Selected
                  </button>
                </div>
              </article>
            ))
          ) : libraryTab === 'pb' ? (
            filteredPb.map((m) => (
              <article
                key={m.name}
                className="bg-surface-container border border-outline-variant hover:border-primary/70 rounded-xs p-gutter-sm flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center gap-gutter-sm">
                  <div
                    className="h-10 w-10 rounded-xs border border-outline-variant shrink-0"
                    style={{
                      background: `radial-gradient(circle at 32% 30%, #ffffff55 0%, ${m.hex} 46%, #00000066 100%)`,
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-title text-title-sm text-on-surface truncate">{m.name}</div>
                    <div className="font-mono text-mono-xs text-on-surface-variant">{m.category} · {m.hex}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-mono-xs text-on-surface-variant">
                  <span>Metal: <strong className="text-on-surface">{m.metalness.toFixed(2)}</strong></span>
                  <span>Rough: <strong className="text-on-surface">{m.roughness.toFixed(2)}</strong></span>
                  <span>IOR: <strong className="text-on-surface">{m.ior.toFixed(2)}</strong></span>
                  <span>{m.densityKgM3 ? `${m.densityKgM3} kg/m³` : 'CC0 Ref'}</span>
                </div>
                <div className="flex items-center justify-end pt-gutter-2xs border-t border-outline-variant/60">
                  <button
                    type="button"
                    onClick={() => applyPbToSelected(m)}
                    className="whitespace-nowrap shrink-0 rounded-xs bg-primary-container px-gutter-xs py-0.5 font-label text-label-sm text-on-primary-container hover:brightness-110"
                  >
                    Apply to Selected
                  </button>
                </div>
              </article>
            ))
          ) : libraryTab === 'ptex' ? (
            MATERIAL_MAKER_PRESETS.map((p) => (
              <article
                key={p.id}
                className="bg-surface-container border border-outline-variant hover:border-primary/70 rounded-xs p-gutter-sm flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center gap-gutter-sm">
                  <div
                    className="h-12 w-12 rounded-xs border border-outline-variant shrink-0"
                    style={{
                      background: `linear-gradient(135deg, ${p.baseColorA} 0%, ${p.baseColorB} 100%)`,
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-title text-title-sm text-on-surface truncate">{p.name}</div>
                    <div className="font-mono text-mono-xs text-on-surface-variant">
                      .ptex · {p.generator} · {p.nodes.length} nodes
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-gutter-2xs border-t border-outline-variant/60 font-mono text-mono-xs text-on-surface-variant">
                  <span>R {p.roughness.toFixed(2)} · M {p.metalness.toFixed(2)}</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (!selectedEntity) {
                          notify('Select an entity in the 3D Scene first', 'warn');
                          return;
                        }
                        const maps = synthesizeMaterialMakerMaps(p, 256);
                        setShaderGraph((s) => ({
                          ...s,
                          entityTexturesPbr: {
                            ...(s.entityTexturesPbr ?? {}),
                            [selectedEntity.id]: {
                              map: maps.map,
                              normal: maps.normal,
                              roughness: maps.roughness,
                              ao: maps.ao,
                            },
                          },
                          entityPhysicalOverrides: {
                            ...(s.entityPhysicalOverrides ?? {}),
                            [selectedEntity.id]: {
                              name: p.name,
                              color: '#ffffff',
                              roughness: p.roughness,
                              metalness: p.metalness,
                            },
                          },
                        }));
                        notify(`Applied procedural "${p.name}" to ${selectedEntity.name}`, 'success');
                      }}
                      className="rounded-xs border border-outline-variant bg-surface-container-high px-1.5 py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        localStorage.setItem('niu-active-ptex-preset', p.id);
                        setActiveWorkspace('shaders');
                      }}
                      className="rounded-xs bg-primary-container px-1.5 py-0.5 font-label text-label-sm text-on-primary-container hover:brightness-110"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              </article>
            ))
          ) : filteredAssets.map((a) => {
            const isSelected = activeAsset?.assetId === a.assetId;
            return (
              <article
                key={a.assetId}
                onClick={() => setSelectedAssetId(a.assetId)}
                className={`bg-surface-container border rounded-xs p-gutter-sm flex flex-col gap-gutter-xs cursor-pointer ${
                  isSelected
                    ? 'border-primary'
                    : 'border-outline-variant hover:border-primary/70'
                }`}
              >
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-title text-title-sm text-on-surface truncate">
                    {a.assetId}
                  </span>
                  <span
                    className={`font-mono text-mono-sm px-1.5 py-0.5 rounded-xs shrink-0 ${
                      a.isPlaceholder
                        ? 'bg-secondary-container text-on-secondary-container'
                        : 'bg-surface-container-high text-primary'
                    }`}
                  >
                    {a.badge}
                  </span>
                </div>
                <span className="font-mono text-mono-sm text-on-surface-variant truncate">
                  {a.sourcePath}
                </span>
                <p className="font-body text-body-sm text-on-surface-variant">{a.description}</p>
                <div className="flex items-center justify-between pt-gutter-2xs border-t border-outline-variant/60 font-mono text-mono-xs text-on-surface-variant">
                  <span>{a.bounds}</span>
                  <span className={worldAssetIds.has(a.assetId) ? 'text-success' : ''}>
                    {worldAssetIds.has(a.assetId) ? 'In Active World' : a.links}
                  </span>
                </div>
              </article>
            );
          })}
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

      {/* Right Dock: Asset Inspector */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
        <div className="bg-surface-container-lowest border-b border-outline-variant px-gutter-md py-gutter-xs flex items-center justify-between shrink-0">
          <span className="font-label text-label-md text-primary">Asset Inspector</span>
          <span className="font-mono text-mono-sm text-on-surface-variant">TRIG-CLAY</span>
        </div>

        {activeAsset ? (
          <div className="p-gutter-md flex flex-col gap-gutter-md">
            <div>
              <h2 className="font-headline text-headline-sm text-on-surface break-all">
                {activeAsset.assetId}
              </h2>
              <span className="font-mono text-mono-sm text-primary">
                {activeAsset.badge} · {activeAsset.isPlaceholder ? 'Placeholder' : 'Measured Mesh'}
              </span>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Source</span>
                <span className="text-on-surface truncate">{activeAsset.sourcePath}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Bounds</span>
                <span className="text-on-surface">{activeAsset.bounds}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Links</span>
                <span className="text-primary truncate">{activeAsset.links}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">GUID</span>
                <span className="text-on-surface truncate" title={diskEntry?.guid ?? 'import in Electron to assign'}>
                  {diskEntry?.guid ? `${diskEntry.guid.slice(0, 8)}…` : '— (not on disk)'}
                </span>
              </div>
              <div className="flex justify-between gap-2 items-center">
                <span className="text-on-surface-variant">Scale</span>
                <input
                  type="number"
                  step={0.1}
                  min={0.01}
                  value={scaleDraft}
                  onChange={(e) => setScaleDraft(e.target.value)}
                  onBlur={async () => {
                    const name = activeAsset.sourcePath.split('/').pop() ?? '';
                    const v = Number(scaleDraft);
                    if (name && Number.isFinite(v)) {
                      await setElectronAssetSettings(name, { scale: v });
                      void refreshDisk();
                    }
                  }}
                  className="w-20 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface text-right focus:border-primary focus:outline-none"
                />
              </div>
              <div className="flex justify-between gap-2 items-center">
                <span className="text-on-surface-variant">Register in core on import</span>
                <input
                  type="checkbox"
                  checked={diskEntry?.register ?? true}
                  onChange={async (e) => {
                    const name = activeAsset.sourcePath.split('/').pop() ?? '';
                    if (name) {
                      await setElectronAssetSettings(name, { register: e.target.checked });
                      void refreshDisk();
                    }
                  }}
                />
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Referenced by world</span>
                <span className="text-on-surface">{referencedBy} entit{referencedBy === 1 ? 'y' : 'ies'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Depends on</span>
                {depsOf.length === 0 ? (
                  <span className="text-on-surface text-right">— self-contained</span>
                ) : (
                  <span className="flex flex-wrap justify-end gap-1">
                    {depsOf.map((n) =>
                      diskNames.has(n) ? (
                        <button key={n} type="button" onClick={() => selectDiskAsset(n)} className="text-primary hover:underline" title="Select dependency">
                          {n}
                        </button>
                      ) : (
                        <span key={n} className="text-error" title="Referenced but missing from disk assets">
                          {n} (missing)
                        </span>
                      )
                    )}
                  </span>
                )}
              </div>
              {missingDeps.length > 0 && (
                <div className="text-error">
                  Missing dependencies: {missingDeps.join(', ')} — import them so the asset loads complete
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Used by</span>
                {usedByDisk.length === 0 ? (
                  <span className="text-on-surface">— nothing</span>
                ) : (
                  <span className="flex flex-wrap justify-end gap-1">
                    {usedByDisk.map((d) => (
                      <button key={d.name} type="button" onClick={() => selectDiskAsset(d.name)} className="text-primary hover:underline" title="Select dependent asset">
                        {d.name}
                      </button>
                    ))}
                  </span>
                )}
              </div>
            </div>

            <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
              {diskEntry?.thumb ? (
                <img src={diskEntry.thumb} alt="asset thumbnail" className="w-full rounded-xs border border-outline-variant" />
              ) : (
                <span className="font-mono text-mono-sm text-on-surface-variant">No thumbnail yet.</span>
              )}
              {diskEntry && /\.(png|jpe?g|webp)$/i.test(diskEntry.name) && (
                <>
                  <div className="flex items-center gap-gutter-xs">
                    <span className="text-on-surface-variant">PBR channel</span>
                    <select
                      aria-label="Texture channel"
                      value={texChannel}
                      onChange={(e) => setTexChannel(e.target.value as typeof texChannel)}
                      className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                    >
                      <option value="map">Color (map)</option>
                      <option value="normal">Normal</option>
                      <option value="roughness">Roughness</option>
                      <option value="metalness">Metalness</option>
                      <option value="ao">Ambient occlusion</option>
                    </select>
                  </div>
                  {selectedEntity && (
                    <span className="text-on-surface-variant">
                      {selectedEntity.name}: {Object.entries(shaderGraph.entityTexturesPbr?.[selectedEntity.id] ?? {})
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ') || (shaderGraph.entityTextures?.[selectedEntity.id] ? `map: ${shaderGraph.entityTextures[selectedEntity.id]}` : 'no texture')}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!selectedEntity}
                    title={selectedEntity ? `Apply ${diskEntry.name} as ${texChannel} texture on ${selectedEntity.name}` : 'Select an entity first'}
                    onClick={() => {
                      if (!selectedEntity || !diskEntry) return;
                      setShaderGraph((s) => ({
                        ...s,
                        entityTextures: texChannel === 'map'
                          ? { ...(s.entityTextures ?? {}), [selectedEntity.id]: diskEntry.name }
                          : s.entityTextures,
                        entityTexturesPbr: {
                          ...(s.entityTexturesPbr ?? {}),
                          [selectedEntity.id]: { ...(s.entityTexturesPbr?.[selectedEntity.id] ?? {}), [texChannel]: diskEntry.name },
                        },
                      }));
                      notify(`Texture ${diskEntry.name} applied as ${texChannel} on ${selectedEntity.name} (saved with project)`, 'success');
                    }}
                    className="py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110 disabled:opacity-40"
                  >
                    Apply Texture to Selected Entity
                  </button>
                  {selectedEntity && (shaderGraph.entityTexturesPbr?.[selectedEntity.id]?.[texChannel] === diskEntry.name || (texChannel === 'map' && shaderGraph.entityTextures?.[selectedEntity.id] === diskEntry.name)) && (
                    <button
                      type="button"
                      onClick={() =>
                        setShaderGraph((s) => {
                          const pbr = { ...(s.entityTexturesPbr ?? {}) };
                          const rec = { ...(pbr[selectedEntity.id] ?? {}) };
                          delete rec[texChannel];
                          if (Object.keys(rec).length) pbr[selectedEntity.id] = rec; else delete pbr[selectedEntity.id];
                          const legacy = { ...(s.entityTextures ?? {}) };
                          if (texChannel === 'map') delete legacy[selectedEntity.id];
                          return { ...s, entityTexturesPbr: pbr, entityTextures: legacy };
                        })
                      }
                      className="py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant text-on-surface-variant hover:border-error font-label text-label-sm"
                    >
                      Clear Entity Texture
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => void captureThumbnail()}
                className="py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant text-on-surface hover:border-primary font-label text-label-sm"
              >
                Capture Thumbnail from Preview Mesh
              </button>
              <button
                type="button"
                onClick={() => void refreshDisk()}
                className="py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant text-on-surface-variant hover:border-primary font-label text-label-sm"
              >
                Refresh Disk Index
              </button>
            </div>

            {activeAsset.isPlaceholder && (
              <div className="bg-surface-container border border-tertiary/60 rounded-xs p-gutter-sm flex flex-col gap-gutter-xs">
                <span className="font-title text-title-sm text-tertiary">
                  TRIG-CLAY Mesh Replacement
                </span>
                <select
                  aria-label="Replacement Mesh Source"
                  value={meshCandidates.includes(replacePath) ? replacePath : ''}
                  onChange={(e) => {
                    if (e.target.value) setReplacePath(e.target.value);
                  }}
                  className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="">-- Select Imported / Built-in Mesh --</option>
                  {meshCandidates.map((path) => (
                    <option key={path} value={path}>
                      {path}
                    </option>
                  ))}
                </select>
                <input
                  value={replacePath}
                  onChange={(e) => setReplacePath(e.target.value)}
                  className="w-full bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    replacePlaceholderAsset(
                      activeAsset.assetId,
                      replacePath,
                      replacePath.split('/').pop() || 'Final Mesh'
                    )
                  }
                  className="w-full py-gutter-xs rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
                >
                  Replace Placeholder Mesh (TRIG-CLAY)
                </button>
              </div>
            )}

            {activeAsset.partKind && (
              <button
                type="button"
                onClick={() => {
                  spawnEntity(activeAsset.partKind!, activeAsset.assetId, undefined, {
                    assetId: activeAsset.assetId,
                  });
                  setActiveWorkspace('3d');
                }}
                className="w-full py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant hover:border-primary text-on-surface font-label text-label-sm"
              >
                Spawn &amp; Arm in 3D Scene
              </button>
            )}

            {activeAsset.replacementHistory.length > 0 && (
              <div className="border-t border-outline-variant pt-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
                <span className="font-title text-title-sm text-on-surface">
                  Replacement Audit Log
                </span>
                <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-1 text-mono-sm text-success">
                  {activeAsset.replacementHistory.map((h, i) => (
                    <span key={i}>{h}</span>
                  ))}
                </div>
              </div>
            )}

            <div className="border-t border-outline-variant pt-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
              <span className="font-title text-title-sm text-on-surface">
                Loaded Libraries
              </span>
              <div className="bg-surface-container border border-outline-variant rounded-xs p-gutter-sm flex flex-col gap-1 text-mono-xs text-on-surface-variant">
                <span className="text-on-surface">3D Models: {cc0Assets.length} GLB</span>
                <span className="text-on-surface">PBR Sets: {pbrTextures.length}</span>
                <span className="text-on-surface">PhysicallyBased: {pbMaterials.length}</span>
                <span className="text-on-surface">Material Maker: {MATERIAL_MAKER_PRESETS.length}</span>
                <span className="text-primary">Scene Entities: {world.entities.length}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-gutter-md font-body text-body-sm text-on-surface-variant">
            No asset matches the active filter.
          </div>
        )}
      </aside>
    </div>
  );
};
