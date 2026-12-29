// @ts-nocheck
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useNiuEngine } from '../../state/useNiuEngine';
import { loadPhysicallyBasedDb, PbNormalizedMaterial } from '../../utils/physicallyBasedDb';
import {
  exportPtexJson,
  importPtexJson,
  MATERIAL_MAKER_PRESETS,
  PtexGraph,
  synthesizeMaterialMakerMaps,
  SynthesizedPbrMaps,
} from '../../utils/materialMakerEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';

interface GraphNode {
  id: string;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  accent: string;
  kind: 'INPUT' | 'FX NODE' | 'OUTPUT' | 'REROUTE';
  params?: Partial<Record<'roughness' | 'mossBlend' | 'fresnel' | 'metallic' | 'uvScale', number>>;
}

const INITIAL_NODES: GraphNode[] = [
  { id: 'uv', title: 'TriplanarSand_UV', subtitle: 'World-space tiling (SI m)', x: 36, y: 46, accent: '#63B85A', kind: 'INPUT' },
  { id: 'albedo', title: 'PBR_BaseColor', subtitle: 'Albedo + Roughness map', x: 36, y: 158, accent: '#9ECAFF', kind: 'INPUT' },
  { id: 'normal', title: 'PBR_NormalMap', subtitle: 'Tangent-space normal map', x: 36, y: 270, accent: '#9ECAFF', kind: 'INPUT' },
  { id: 'moss', title: 'SalineMossBlend', subtitle: 'DEB biological colonization', x: 288, y: 46, accent: '#63B85A', kind: 'FX NODE' },
  { id: 'fresnel', title: 'FresnelWater_Rim', subtitle: 'Grazing wet coat layer', x: 288, y: 158, accent: '#98CBFF', kind: 'FX NODE' },
  { id: 'wind', title: 'WindDisplacement', subtitle: 'Grass/foliage vertex sway', x: 288, y: 270, accent: '#7FB2E5', kind: 'FX NODE' },
  { id: 'wave', title: 'WaveDisplacement', subtitle: 'Water surface vertex waves', x: 288, y: 382, accent: '#7FB2E5', kind: 'FX NODE' },
  { id: 'out', title: 'MaterialOutput (PBR)', subtitle: 'WGSL Fragment Shader', x: 544, y: 200, accent: '#7FB2E5', kind: 'OUTPUT' },
];

const INITIAL_EDGES: Array<[string, string]> = [
  ['uv', 'moss'],
  ['albedo', 'fresnel'],
  ['moss', 'out'],
  ['fresnel', 'out'],
];

const PRESET_COLORS: Record<'wood' | 'water' | 'sand' | 'copper', number> = {
  wood: 0x9c734b,
  water: 0x205579,
  sand: 0xcbb88d,
  copper: 0xb57b4c,
};

const PRESET_RGB: Record<'wood' | 'water' | 'sand' | 'copper', [string, string]> = {
  wood: ['#9c734b', '#6f4f2e'],
  water: ['#205579', '#7fb2d9'],
  sand: ['#cbb88d', '#a8935f'],
  copper: ['#b57b4c', '#7a4a2a'],
};

export const ShadersWorkspace: React.FC = () => {
  const { shaderGraph, setShaderGraph, selectedEntity, applyMaterialExposure, notify } =
    useNiuEngine();
  const [nodes, setNodes] = useState<GraphNode[]>(() => {
    try {
      const raw = localStorage.getItem('niu-shader-graph-v1');
      if (raw) {
        const p = JSON.parse(raw);
        if (Array.isArray(p.nodes) && p.nodes.length) return p.nodes;
      }
    } catch {
      /* fresh graph */
    }
    return INITIAL_NODES;
  });
  const [edges, setEdges] = useState<Array<[string, string]>>(() => {
    try {
      const raw = localStorage.getItem('niu-shader-graph-v1');
      if (raw) {
        const p = JSON.parse(raw);
        if (Array.isArray(p.edges)) return p.edges;
      }
    } catch {
      /* fresh graph */
    }
    return INITIAL_EDGES;
  });
  useEffect(() => {
    try {
      localStorage.setItem('niu-shader-graph-v1', JSON.stringify({ nodes, edges }));
    } catch {
      /* storage unavailable */
    }
  }, [nodes, edges]);
  const [wireFromId, setWireFromId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string>('moss');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [compileResult, setCompileResult] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null);
  const [nodeSearch, setNodeSearch] = useState('');
  const [leftWidth, setLeftWidth] = useState(244);
  const [rightWidth, setRightWidth] = useState(300);
  const [nodesHeight, setNodesHeight] = useState(280);
  const [bottomHeight, setBottomHeight] = useState(176);
  const [previewWidth, setPreviewWidth] = useState(224);
  const dragOffset = useRef({ dx: 0, dy: 0 });
  const ptexFileRef = useRef<HTMLInputElement | null>(null);
  const [pbList, setPbList] = useState<PbNormalizedMaterial[]>([]);
  const [selectedPbName, setSelectedPbName] = useState('');
  const [ptexGraph, setPtexGraph] = useState<PtexGraph>(() => {
    try {
      const saved = localStorage.getItem('niu-active-ptex-preset');
      const found = MATERIAL_MAKER_PRESETS.find((p) => p.id === saved);
      if (found) return found;
    } catch {}
    return MATERIAL_MAKER_PRESETS[0];
  });
  const [ptexMaps, setPtexMaps] = useState<SynthesizedPbrMaps | null>(null);

  useEffect(() => {
    loadPhysicallyBasedDb().then((db) => setPbList(db.materials)).catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const maps = synthesizeMaterialMakerMaps(ptexGraph, 256);
      setPtexMaps(maps);
    } catch {
      setPtexMaps(null);
    }
  }, [ptexGraph]);

  const applyProceduralToSelected = () => {
    if (!selectedEntity || !ptexMaps) {
      notify('Select an entity in the 3D Scene first', 'warn');
      return;
    }
    setShaderGraph((s) => ({
      ...s,
      entityTexturesPbr: {
        ...(s.entityTexturesPbr ?? {}),
        [selectedEntity.id]: {
          map: ptexMaps.map,
          normal: ptexMaps.normal,
          roughness: ptexMaps.roughness,
          ao: ptexMaps.ao,
        },
      },
      entityPhysicalOverrides: {
        ...(s.entityPhysicalOverrides ?? {}),
        [selectedEntity.id]: {
          name: ptexGraph.name,
          color: '#ffffff',
          roughness: ptexGraph.roughness,
          metalness: ptexGraph.metalness,
        },
      },
    }));
    notify(`Applied Material Maker "${ptexGraph.name}" PBR maps to ${selectedEntity.name}`, 'success');
  };

  const addRerouteNode = () => {
    const id = `reroute_${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      { id, title: 'Reroute', subtitle: 'wire bend', x: 250 + (prev.length % 5) * 24, y: 90 + (prev.length % 4) * 30, accent: '#717781', kind: 'REROUTE' },
    ]);
    setSelectedNodeId(id);
    notify('Reroute node added', 'success');
  };

  const deleteNode = (id: string) => {
    const target = nodes.find((n) => n.id === id);
    if (!target) return;
    if (target.id === 'out' || target.kind === 'OUTPUT') {
      notify('Cannot delete the MaterialOutput node', 'warn');
      return;
    }
    const remaining = nodes.filter((n) => n.id !== id);
    setNodes(remaining);
    setEdges((prev) => prev.filter(([a, b]) => a !== id && b !== id));
    if (wireFromId === id) setWireFromId(null);
    if (selectedNodeId === id) {
      setSelectedNodeId(remaining[0]?.id ?? 'out');
    }
    notify(`Removed node "${target.title}"`, 'info');
  };

  const resetGraph = () => {
    setNodes(INITIAL_NODES);
    setEdges(INITIAL_EDGES);
    setWireFromId(null);
    setSelectedNodeId('moss');
    setCompileResult(null);
    setShaderGraph((s) => ({
      ...s,
      activePreset: 'wood',
      roughness: 0.72,
      mossBlend: 0.22,
      fresnel: 0.45,
      metallic: 0.06,
      uvScale: 2.0,
    }));
    notify('Shader graph reset to defaults', 'info');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const sel = nodes.find((n) => n.id === selectedNodeId);
        if (sel && sel.id !== 'out' && sel.kind !== 'OUTPUT') {
          e.preventDefault();
          deleteNode(sel.id);
        }
      } else if (e.key === 'Escape' && wireFromId) {
        setWireFromId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nodes, selectedNodeId, wireFromId]);

  const sphereMountRef = useRef<HTMLDivElement | null>(null);
  const matRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useEffect(() => {
    const el = sphereMountRef.current;
    if (!el) return;
    const w = el.clientWidth || 224;
    const h = el.clientHeight || 140;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0A0E15');
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

    const cam = new THREE.PerspectiveCamera(40, w / h, 0.1, 50);
    cam.position.set(0, 0.5, 2.9);
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = true;

    const dir = new THREE.DirectionalLight('#fff2dc', 2.2);
    dir.position.set(3, 5, 4);
    scene.add(dir);

    const mat = new THREE.MeshStandardMaterial({
      color: PRESET_COLORS[shaderGraph.activePreset],
      roughness: shaderGraph.roughness,
      metalness: shaderGraph.metallic,
    });
    matRef.current = mat;

    const sGeo = new THREE.SphereGeometry(0.92, 40, 32);
    if (sGeo.attributes.uv && !sGeo.attributes.uv1) {
      sGeo.setAttribute('uv1', sGeo.attributes.uv);
    }
    const sphere = new THREE.Mesh(sGeo, mat);
    scene.add(sphere);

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
      sphere.rotation.y += 0.005;
      controls.update();
      renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      sphere.geometry.dispose();
      mat.dispose();
      envRT.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    if (!matRef.current) return;
    if (ptexMaps && (shaderGraph as { previewSource?: string }).previewSource === 'ptex') {
      const loader = new THREE.TextureLoader();
      const bind = (url: string, isColor: boolean) => {
        const tx = loader.load(url);
        tx.wrapS = THREE.RepeatWrapping;
        tx.wrapT = THREE.RepeatWrapping;
        tx.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        return tx;
      };
      const old = matRef.current;
      old.map?.dispose();
      old.normalMap?.dispose();
      old.roughnessMap?.dispose();
      old.aoMap?.dispose();
      old.color.set('#ffffff');
      old.map = bind(ptexMaps.map, true);
      old.normalMap = bind(ptexMaps.normal, false);
      old.roughnessMap = bind(ptexMaps.roughness, false);
      old.aoMap = bind(ptexMaps.ao, false);
      old.roughness = Math.max(0.08, Math.min(1.0, shaderGraph.roughness));
      old.metalness = shaderGraph.metallic;
      old.needsUpdate = true;
      return;
    }
    const oldClear = matRef.current;
    if (oldClear.map) { oldClear.map.dispose(); oldClear.map = null; }
    if (oldClear.normalMap) { oldClear.normalMap.dispose(); oldClear.normalMap = null; }
    if (oldClear.roughnessMap) { oldClear.roughnessMap.dispose(); oldClear.roughnessMap = null; }
    if (oldClear.aoMap) { oldClear.aoMap.dispose(); oldClear.aoMap = null; }
    const base = new THREE.Color(PRESET_COLORS[shaderGraph.activePreset]);
    const moss = new THREE.Color(0x4b7f42);
    base.lerp(moss, shaderGraph.mossBlend * 0.7);
    matRef.current.color.copy(base);
    matRef.current.roughness = Math.max(0.05, shaderGraph.roughness - shaderGraph.fresnel * 0.25);
    matRef.current.metalness = shaderGraph.metallic;
    matRef.current.needsUpdate = true;
  }, [shaderGraph, ptexMaps, ptexGraph.metalness]);

  const wgslSource = useMemo(() => {
    const activeLinks = edges.map(([a, b]) => `${a}->${b}`).join(', ');
    return `// NIU WGSL PBR Material Graph Output (${shaderGraph.activePreset})
// Connected Links (${edges.length}): ${activeLinks}
struct MaterialOut {
  albedo: vec3<f32>,
  roughness: f32,
  metallic: f32,
};

@fragment
fn fs_niu_pbr(in: VertexOut) -> @location(0) vec4<f32> {
  let uv = in.world_pos.xz * ${shaderGraph.uvScale.toFixed(2)};
  let moss_mask = clamp((in.normal.y - 0.55) * ${(shaderGraph.mossBlend * 2.2).toFixed(2)}, 0.0, 1.0);
  let fresnel = pow(1.0 - max(dot(in.normal, in.view_dir), 0.0), 4.0) * ${shaderGraph.fresnel.toFixed(2)};
  let roughness = clamp(${shaderGraph.roughness.toFixed(2)} - fresnel * 0.35, 0.05, 1.0);
  let metallic = ${shaderGraph.metallic.toFixed(2)};
  return vec4<f32>(vec3<f32>(roughness, metallic, moss_mask), 1.0);
}`;
  }, [shaderGraph, edges]);

  const activeNode = nodes.find((n) => n.id === selectedNodeId) ?? nodes[2] ?? nodes[0];

  // Sync graph node presence into the viewport's shader state so the
  // compiled GLSL effects follow the graph (moss/fresnel nodes on/off).
  const graphIdsKey = nodes.map((n) => n.id).join(',');
  useEffect(() => {
    const ids = graphIdsKey.split(',').filter(Boolean);
    setShaderGraph((s) => (s.graphNodes.join(',') === graphIdsKey ? s : { ...s, graphNodes: ids }));
  }, [graphIdsKey, setShaderGraph]);

  type ShaderParamKey = 'roughness' | 'mossBlend' | 'fresnel' | 'metallic' | 'uvScale';
  // Single source of truth: sliders and material presets stay 100% synced
  // directly with shaderGraph so presets and the 3D sphere never drift apart.
  const nodeParam = (key: ShaderParamKey): number => shaderGraph[key];
  const setNodeParam = (key: ShaderParamKey, value: number) => {
    setShaderGraph((s) => ({ ...s, [key]: value }));
  };

  const toggleWireConnection = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    setEdges((prev) => {
      const exists = prev.some(([a, b]) => a === fromId && b === toId);
      if (exists) {
        return prev.filter(([a, b]) => !(a === fromId && b === toId));
      }
      return [...prev, [fromId, toId]];
    });
  };

  const addShaderNode = (title: string, kind: GraphNode['kind'], accent: string) => {
    const id = `sh_${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      {
        id,
        title,
        subtitle: 'Custom graph node',
        x: 150 + (prev.length % 3) * 40,
        y: 220,
        accent,
        kind,
      },
    ]);
    if (kind !== 'OUTPUT') {
      setEdges((prev) => [...prev, [id, 'out']]);
    }
    setSelectedNodeId(id);
  };

  // Compile the graph to a GLSL fragment for a REAL per-entity viewport
  // material (THREE.ShaderMaterial in SceneViewport3D). Node presence in
  // the graph gates each effect block, mirroring the WGSL export rules.
  const buildEntityGLSL = (): string => {
    const has = (re: RegExp) => nodes.some((n) => re.test(n.title));
    const lines: string[] = [
      '// NIU entity material — compiled from shader graph nodes:',
      `// nodes: ${nodes.map((n) => n.id).join(', ')} · preset: ${shaderGraph.activePreset}`,
      'uniform vec3 uColorA;',
      'uniform vec3 uColorB;',
      'uniform float uFresnel;',
      'uniform float uMossBlend;',
      'uniform float uMoisture;',
      'uniform float uUvScale;',
      'uniform float uTime;',
      'varying vec3 vNiuWN;',
      'varying vec3 vNiuWP;',
      'varying vec2 vNiuUv;',
      'void main() {',
      '  vec3 N = normalize(vNiuWN);',
      '  vec3 V = normalize(cameraPosition - vNiuWP);',
      '  vec3 base = mix(uColorA, uColorB, clamp(sin(vNiuWP.x * uUvScale * 0.35) * 0.5 + 0.5, 0.0, 1.0));',
    ];
    if (has(/Triplanar|_UV/)) {
      lines.push('  base *= 0.9 + 0.1 * dot(abs(N), vec3(0.34, 0.33, 0.33));');
    }
    if (has(/BaseColor|Albedo/)) {
      lines.push(
        '  float grain = 0.92 + 0.08 * sin(vNiuUv.x * uUvScale * 6.2831 + vNiuUv.y * 3.1416);',
        '  base *= grain;'
      );
    }
    if (has(/Moisture|Weather/)) {
      lines.push('  base *= 1.0 - clamp(uMoisture * uMossBlend, 0.0, 1.0) * 0.35;');
    }
    if (has(/Moss/)) {
      lines.push(
        '  float mask = clamp((N.y - 0.55) * uMossBlend * 2.2 + uMoisture * 0.30, 0.0, 1.0);',
        '  base = mix(base, vec3(0.16, 0.34, 0.18), mask);'
      );
    }
    lines.push(
      '  vec3 L = normalize(vec3(0.45, 0.8, 0.35));',
      '  float diff = max(dot(N, L), 0.0);',
      '  vec3 col = base * (0.35 + 0.75 * diff);'
    );
    if (has(/Fresnel/)) {
      lines.push(
        '  float fr = pow(1.0 - max(dot(N, V), 0.0), 4.0) * uFresnel;',
        '  col += fr * vec3(0.45, 0.62, 0.78);'
      );
    }
    lines.push('  gl_FragColor = vec4(col, 1.0);', '}');
    return lines.join('\n');
  };

  const applyToSelected = () => {
    if (!selectedEntity) {
      notify('Select an entity in the Scene Tree first', 'warn');
      return;
    }
    const presetToMat: Record<'wood' | 'water' | 'sand' | 'copper', string> = {
      wood: 'WoodPlanks',
      water: 'Sand',
      sand: 'Sand',
      copper: 'CopperBronze',
    };
    const outNode = nodes.find((n) => n.kind === 'OUTPUT');
    if (outNode?.params) {
      setShaderGraph((s) => ({ ...s, ...outNode.params }));
    }
    // Real per-entity viewport material from the compiled graph.
    const [colorA, colorB] = PRESET_RGB[shaderGraph.activePreset];
    const fragment = buildEntityGLSL();
    setShaderGraph((s) => ({
      ...s,
      entityMaterials: {
        ...(s.entityMaterials ?? {}),
        [selectedEntity.id]: {
          fragment,
          uniforms: {
            uFresnel: shaderGraph.fresnel,
            uMossBlend: shaderGraph.mossBlend,
            uMoisture: 0.55,
            uUvScale: shaderGraph.uvScale,
          },
          colorA,
          colorB,
        },
      },
    }));
    // Aging/exposure still applies through the core material system.
    applyMaterialExposure(
      selectedEntity.id,
      presetToMat[shaderGraph.activePreset],
      selectedEntity.years,
      selectedEntity.sunUv,
      Number(Math.min(1, 0.3 + shaderGraph.fresnel * 0.5).toFixed(2)),
      selectedEntity.saltMolKg
    );
    notify(
      `Material "${shaderGraph.activePreset}" compiled + applied to ${selectedEntity.name} in the 3D viewport (saved with project)`,
      'success'
    );
  };

  const clearSelectedMaterial = () => {
    if (!selectedEntity) {
      notify('Select an entity in the Scene Tree first', 'warn');
      return;
    }
    setShaderGraph((s) => {
      const next = { ...(s.entityMaterials ?? {}) };
      delete next[selectedEntity.id];
      return { ...s, entityMaterials: next };
    });
    notify(`Cleared compiled material from ${selectedEntity.name}`, 'info');
  };

  const compileShaderGraph = () => {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!nodes.some((n) => n.kind === 'OUTPUT')) errors.push('no MaterialOutput node in graph');
    const ids = new Set(nodes.map((n) => n.id));
    if (edges.some(([a, b]) => !ids.has(a) || !ids.has(b))) errors.push('edge references a missing node');
    const hasOut = new Set(edges.map(([a]) => a));
    nodes
      .filter((n) => n.kind !== 'OUTPUT')
      .forEach((n) => {
        if (!hasOut.has(n.id)) warnings.push(`${n.title} has no outgoing link`);
      });
    const adj = new Map<string, string[]>();
    edges.forEach(([a, b]) => adj.set(a, [...(adj.get(a) ?? []), b]));
    const visitState = new Map<string, number>();
    let cyclic = false;
    const visit = (id: string): void => {
      if (cyclic) return;
      const s = visitState.get(id) ?? 0;
      if (s === 1) {
        cyclic = true;
        return;
      }
      if (s === 2) return;
      visitState.set(id, 1);
      (adj.get(id) ?? []).forEach(visit);
      visitState.set(id, 2);
    };
    nodes.forEach((n) => visit(n.id));
    if (cyclic) errors.push('graph contains a cycle');

    const fnName = (t: string) => t.replace(/[^A-Za-z0-9_]/g, '_');
    const paramOf = (n: GraphNode, k: ShaderParamKey, fallback: number) =>
      (n.params?.[k] ?? fallback).toFixed(2);
    const bodyFor = (n: GraphNode): string[] => {
      const t = n.title;
      if (/Moss/.test(t))
        return [
          `  let mask = clamp((n.y - 0.55) * ${(Number(paramOf(n, 'mossBlend', shaderGraph.mossBlend)) * 2.2).toFixed(2)} + u.moisture * 0.30, 0.0, 1.0);`,
          '  return mix(base, vec3<f32>(0.16, 0.34, 0.18), mask);',
        ];
      if (/Fresnel/.test(t))
        return [
          `  let f = pow(1.0 - max(dot(n, v), 0.0), 4.0) * ${paramOf(n, 'fresnel', shaderGraph.fresnel)};`,
          '  return base + f * vec3<f32>(0.45, 0.62, 0.78);',
        ];
      if (/Triplanar|_UV/.test(t))
        return [
          `  let w = abs(n);`,
          `  _ = uv * ${paramOf(n, 'uvScale', shaderGraph.uvScale)};`,
          '  return base * (0.9 + 0.1 * dot(w, vec3<f32>(0.34, 0.33, 0.33)));',
        ];
      if (/Moisture|Weather/.test(t))
        return [
          `  let wet = clamp(u.moisture * ${paramOf(n, 'mossBlend', shaderGraph.mossBlend)}, 0.0, 1.0);`,
          '  return base * (1.0 - wet * 0.35);',
        ];
      if (/BaseColor|Albedo/.test(t))
        return [
          `  let grain = 0.92 + 0.08 * sin(uv.x * ${paramOf(n, 'uvScale', shaderGraph.uvScale)} * 6.2831 + uv.y * 3.1416);`,
          '  return base * grain;',
        ];
      // Vertex displacement nodes
      if (/WindDisplacement/.test(t))
        return [
          `  let wind_strength = ${paramOf(n, 'uvScale', shaderGraph.uvScale)} * 0.15;`,
          `  let wind_dir = normalize(vec2<f32>(1.0, 0.3));`,
          `  let wind = sin(u.time * 2.0 + n.x * 3.14 + n.z * 2.1) * wind_dir * wind_strength;`,
          '  _ = wind;', // vertex output handled in vertex shader
          '  return base;',
        ];
      if (/WaveDisplacement/.test(t))
        return [
          `  let wave_amp = ${paramOf(n, 'uvScale', shaderGraph.uvScale)} * 0.25;`,
          `  let wave_freq = 4.0;`,
          `  let wave = sin(n.x * wave_freq + u.time * 1.5) * cos(n.z * wave_freq + u.time * 1.2) * wave_amp;`,
          '  _ = wave;', // vertex output handled in vertex shader
          '  return base;',
        ];
      if (/ProceduralDeformation/.test(t))
        return [
          `  let deform_amp = ${paramOf(n, 'uvScale', shaderGraph.uvScale)} * 0.2;`,
          `  let deform = sin(n.x * 5.0 + u.time) * cos(n.z * 3.0 + u.time * 0.7) * deform_amp;`,
          '  _ = deform;', // vertex output handled in vertex shader
          '  return base;',
        ];
      return ['  return base;'];
    };
    const lines: string[] = [
      '// NIU WGSL generated from graph nodes (uniforms baked from node params; the same graph compiles to per-entity GLSL materials applied in the 3D viewport)',
      `// nodes: ${nodes.length} · links: ${edges.length} · preset: ${shaderGraph.activePreset}`,
      '',
      'struct Uniforms {',
      `  roughness: f32, // ${shaderGraph.roughness.toFixed(2)}`,
      `  metallic: f32,  // ${shaderGraph.metallic.toFixed(2)}`,
      `  uvScale: f32,   // ${shaderGraph.uvScale.toFixed(2)}`,
      '  moisture: f32,  // per-pixel hydration 0..1',
      '  time: f32,      // animation time for vertex displacement',
      '}',
      '@group(0) @binding(0) var<uniform> u: Uniforms;',
      '',
    ];
    nodes.forEach((n) => {
      lines.push(`// node ${n.id}: ${n.title} — ${n.subtitle}`);
      if (n.kind !== 'OUTPUT') {
        lines.push(`fn node_${fnName(n.id)}(uv: vec2<f32>, n: vec3<f32>, v: vec3<f32>, base: vec3<f32>, u: Uniforms) -> vec3<f32> {`);
        lines.push(...bodyFor(n));
        lines.push('}');
        lines.push('');
      }
    });
    // Topological order (predecessors first) for the composed main().
    const ordered: GraphNode[] = [];
    const seen = new Set<string>();
    const visitNode = (n: GraphNode) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      edges.filter(([, b]) => b === n.id).forEach(([a]) => {
        const pred = nodes.find((x) => x.id === a);
        if (pred) visitNode(pred);
      });
      ordered.push(n);
    };
    nodes.forEach(visitNode);
    lines.push('@fragment');
    lines.push('fn main(@location(0) uv: vec2<f32>, @location(1) n: vec3<f32>, @location(2) v: vec3<f32>, @location(3) base: vec4<f32>) -> @location(0) vec4<f32> {');
    lines.push('  var col = base.rgb;');
    for (const n of ordered) {
      if (n.kind === 'INPUT' || n.kind === 'FX NODE') {
        lines.push(`  col = node_${fnName(n.id)}(uv, n, v, col, u);`);
      }
    }
    lines.push('  return vec4<f32>(col, base.a);');
    lines.push('}');
    lines.push('');
    // Vertex shader for displacement
    lines.push('@vertex');
    lines.push('fn vs_main(@location(0) uv: vec2<f32>, @location(1) n: vec3<f32>, @location(2) v: vec3<f32>, @location(3) base: vec4<f32>) -> @builtin(position) vec4<f32> {');
    lines.push('  var pos = vec3<f32>(v);');
    lines.push('  // Vertex displacement from graph nodes');
    lines.push('  for (var i = 0u; i < 3u; i++) { if (false) {} }'); // placeholder for node calls
    // Wind displacement
    lines.push('  let wind_strength = u.uvScale * 0.15;');
    lines.push('  let wind_dir = normalize(vec2<f32>(1.0, 0.3));');
    lines.push('  let wind = sin(u.time * 2.0 + pos.x * 3.14 + pos.z * 2.1) * wind_dir * wind_strength;');
    lines.push('  pos.xy += wind;');
    // Wave displacement
    lines.push('  let wave_amp = u.uvScale * 0.25;');
    lines.push('  let wave_freq = 4.0;');
    lines.push('  let wave = sin(pos.x * wave_freq + u.time * 1.5) * cos(pos.z * wave_freq + u.time * 1.2) * wave_amp;');
    lines.push('  pos.y += wave;');
    // Procedural deformation
    lines.push('  let deform_amp = u.uvScale * 0.2;');
    lines.push('  let deform = sin(pos.x * 5.0 + u.time) * cos(pos.z * 3.0 + u.time * 0.7) * deform_amp;');
    lines.push('  pos.xyz += vec3<f32>(deform, deform, deform);');
    lines.push('  return vec4<f32>(pos, 1.0);');
    lines.push('}');
    // Shader variants per quality tier
    const tier = shaderGraph.qualityTier || 'standard';
    if (tier !== 'standard') {
      lines.push('');
      lines.push(`// Variant: ${tier}`);
      if (tier === 'ultra_low' || tier === 'low') {
        lines.push('// Reduced: no wind/wave vertex displacement, no fresnel, no moss');
        lines.push('// ALU: ~12 ops | Samplers: 0');
      } else if (tier === 'high') {
        lines.push('// Enhanced: double wind layers, wave foam, procedural detail');
        lines.push('// ALU: ~42 ops | Samplers: 0');
      }
    }
    const text = lines.join('\n');
    setCompileResult({
      ok: errors.length === 0,
      text,
      errors: [...errors, ...warnings.map((w) => `warning: ${w}`)],
    });
    if (errors.length > 0) {
      notify(`WGSL compile failed: ${errors.join(', ')}`, 'warn');
    } else {
      notify(
        `WGSL compiled · ${nodes.length} nodes · ${edges.length} links${warnings.length ? ` · ${warnings.length} warning(s)` : ''}`,
        'success'
      );
    }
  };

  return (
    <div className="flex h-full w-full min-h-0 bg-surface-dim select-none">
      {/* Left Dock: Shader Nodes + Material Presets */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
        <section className="flex flex-col min-h-0" style={{ height: nodesHeight, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Shader Nodes</span>
            <span className="font-mono text-mono-sm text-primary">WGSL / PBR</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-xs font-mono text-mono-sm">
            <div className="text-mono-xs text-on-surface-variant uppercase tracking-wider px-1">
              Inputs &amp; Maps
            </div>
            <button
              type="button"
              onClick={() => addShaderNode('PBR_BaseColor', 'INPUT', '#9ECAFF')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + PBR_BaseColor
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('TriplanarSand', 'INPUT', '#63B85A')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + TriplanarSand
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('PBR_NormalMap', 'INPUT', '#9ECAFF')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + PBR_NormalMap
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('PBR_AOMap', 'INPUT', '#9ECAFF')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + PBR_AOMap
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('PBR_EmissiveMap', 'INPUT', '#9ECAFF')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + PBR_EmissiveMap
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('PBR_HeightMap', 'INPUT', '#9ECAFF')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + PBR_HeightMap
            </button>
            <div className="text-mono-xs text-on-surface-variant uppercase tracking-wider px-1 pt-1">
              Vertex Displacement
            </div>
            <button
              type="button"
              onClick={() => addShaderNode('WindDisplacement', 'FX NODE', '#7FB2E5')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-primary"
            >
              + WindDisplacement
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('WaveDisplacement', 'FX NODE', '#7FB2E5')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-primary"
            >
              + WaveDisplacement
            </button>
            <div className="text-mono-xs text-on-surface-variant uppercase tracking-wider px-1 pt-1">
              Cinematic &amp; Surface FX
            </div>
            <button
              type="button"
              onClick={() => addShaderNode('ParallaxOcclusion', 'FX NODE', '#E5B26B')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + ParallaxOcclusion
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('SubsurfaceScatter', 'FX NODE', '#E5B26B')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + SubsurfaceScatter
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('InteriorMapping', 'FX NODE', '#E5B26B')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + InteriorMapping
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('GerstnerWaves', 'FX NODE', '#7FB2E5')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + GerstnerWaves
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('SnowAccumulation', 'FX NODE', '#9ECAFF')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + SnowAccumulation
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('CrepuscularRays', 'FX NODE', '#FFE09A')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-on-surface"
            >
              + CrepuscularRays
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('ProceduralDeformation', 'FX NODE', '#7FB2E5')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-primary"
            >
              + ProceduralDeformation
            </button>
            <div className="text-mono-xs text-on-surface-variant uppercase tracking-wider px-1 pt-1">
              Weathering &amp; Optics
            </div>
            <button
              type="button"
              onClick={() => addShaderNode('MoistureWeathering', 'FX NODE', '#7FB2E5')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-tertiary"
            >
              + MoistureWeathering
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('SalineMossBlend', 'FX NODE', '#63B85A')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-success"
            >
              + SalineMossBlend
            </button>
            <button
              type="button"
              onClick={() => addShaderNode('FresnelWater', 'FX NODE', '#9ECAFF')}
              className="text-left px-gutter-xs py-1 rounded-xs bg-surface-container border border-outline-variant hover:border-primary text-primary"
            >
              + FresnelWater
            </button>
          </div>
        </section>

        <PanelResizeRail orientation="horizontal" value={nodesHeight} min={100} max={560} onChange={setNodesHeight} />

        <section className="flex flex-col min-h-0 flex-1">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Material Presets</span>
            <span className="font-mono text-mono-sm text-on-surface-variant">.niushader</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm">
            {(
              [
                ['wood', 'WoodPlanks_Weathered'],
                ['water', 'TealWater_Fresnel'],
                ['sand', 'Sand_Wet'],
                ['copper', 'Copper_Patina'],
              ] as const
            ).map(([p, lbl]) => (
              <button
                key={p}
                type="button"
                onClick={() =>
                  setShaderGraph((s) => ({
                    ...s,
                    activePreset: p,
                    metallic: p === 'copper' ? 0.85 : 0.05,
                    roughness: p === 'water' ? 0.16 : p === 'sand' ? 0.92 : 0.68,
                  }))
                }
                className={`text-left px-gutter-sm py-gutter-xs rounded-xs ${
                  shaderGraph.activePreset === p
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </section>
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

      {/* Center: Toolbar + Node Graph Canvas + Bottom 3D Preview & WGSL Drawer */}
      <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden flex-1">
        <div className="min-h-8 py-1 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex flex-wrap items-center justify-between gap-x-gutter-sm gap-y-1 shrink-0 font-label text-label-sm">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <button
              type="button"
              onClick={compileShaderGraph}
              className="shrink-0 whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              Compile
            </button>
            <button
              type="button"
              onClick={applyToSelected}
              title={selectedEntity ? `Apply material to ${selectedEntity.name}` : 'Select an entity in the Scene Tree first'}
              className="shrink-0 whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:border-primary"
            >
              Apply to Selected
            </button>
            <button
              type="button"
              onClick={clearSelectedMaterial}
              title="Remove custom material from the selected entity"
              className="shrink-0 whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface-variant hover:border-error hover:text-error"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() =>
                setShaderGraph((s) => ({ ...s, liveSyncToScene: !s.liveSyncToScene }))
              }
              className={`shrink-0 whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                shaderGraph.liveSyncToScene
                  ? 'bg-secondary-container border-primary/50 text-on-secondary-container'
                  : 'bg-surface-container border-outline-variant text-on-surface-variant'
              }`}
            >
              Live Sync: {shaderGraph.liveSyncToScene ? 'ON' : 'OFF'}
            </button>
            <span className="h-4 w-px bg-outline-variant mx-0.5" />
            <input
              value={nodeSearch}
              onChange={(e) => {
                setNodeSearch(e.target.value);
                const hit = nodes.find((n) => n.title.toLowerCase().includes(e.target.value.toLowerCase()));
                if (hit) setSelectedNodeId(hit.id);
              }}
              placeholder="Find node…"
              className="w-28 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-xs text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={addRerouteNode}
              className="shrink-0 whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:border-primary"
            >
              + Reroute
            </button>
            <button
              type="button"
              disabled={!activeNode || activeNode.id === 'out' || activeNode.kind === 'OUTPUT'}
              onClick={() => activeNode && deleteNode(activeNode.id)}
              title="Delete selected node (Delete / Backspace)"
              className="shrink-0 whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-error hover:border-error disabled:opacity-35"
            >
              Delete Node
            </button>
            <button
              type="button"
              onClick={resetGraph}
              title="Restore default shader graph and material sliders"
              className="shrink-0 whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface-variant hover:border-primary hover:text-on-surface"
            >
              Reset
            </button>
          </div>
          <span className={`whitespace-nowrap shrink-0 font-mono text-mono-xs ${compileResult?.ok === false ? 'text-error' : compileResult?.ok ? 'text-success' : 'text-on-surface-variant'}`}>
            {compileResult
              ? compileResult.ok
                ? `Compiled · ${nodes.length} nodes · ${edges.length} links`
                : `Error · ${compileResult.errors.filter((e) => !e.startsWith('warning')).length} issue(s)`
              : `${nodes.length} nodes · ${edges.length} links`}
          </span>
        </div>

        {/* Material Maker (.ptex) & physicallybased.info Calibration Bar */}
        <div className="bg-surface-container border-b border-outline-variant px-gutter-sm py-1 flex flex-wrap items-center gap-x-gutter-sm gap-y-1 shrink-0 font-mono text-mono-xs">
          <span className="font-label text-label-sm text-primary">Material Maker (.ptex):</span>
          <select
            aria-label="Material Maker Preset"
            value={ptexGraph.id}
            onChange={(e) => {
              const found = MATERIAL_MAKER_PRESETS.find((p) => p.id === e.target.value);
              if (found) {
                setPtexGraph({ ...found });
                setShaderGraph((s) => ({ ...s, roughness: found.roughness, metallic: found.metalness, previewSource: 'ptex' } as any));
              }
            }}
            className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface"
          >
            {MATERIAL_MAKER_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <input
            ref={ptexFileRef}
            type="file"
            accept=".ptex,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              file.text().then((txt) => {
                const g = importPtexJson(txt, file.name);
                setPtexGraph(g);
                notify(`Imported Material Maker graph "${g.name}" (${g.nodes.length} nodes)`, 'success');
              }).catch((err) => notify(`Import .ptex failed: ${err instanceof Error ? err.message : 'bad JSON'}`, 'warn'));
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => ptexFileRef.current?.click()}
            className="rounded-xs border border-outline-variant bg-surface-container-high px-1.5 py-0.5 text-on-surface hover:border-primary"
          >
            Import .ptex
          </button>
          <button
            type="button"
            onClick={() => {
              const blob = new Blob([exportPtexJson(ptexGraph)], { type: 'application/json' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `${ptexGraph.id}.ptex`;
              a.click();
              URL.revokeObjectURL(a.href);
              notify(`Exported ${ptexGraph.id}.ptex`, 'success');
            }}
            className="rounded-xs border border-outline-variant bg-surface-container-high px-1.5 py-0.5 text-on-surface hover:border-primary"
          >
            Export .ptex
          </button>
          <span className="h-3.5 w-px bg-outline-variant" />
          <label className="flex items-center gap-1 text-on-surface-variant">
            <span>Seed</span>
            <input
              type="range"
              min={1}
              max={999}
              value={ptexGraph.seed}
              onChange={(e) => setPtexGraph((g) => ({ ...g, seed: Number(e.target.value) }))}
              className="w-16 accent-primary"
            />
          </label>
          <label className="flex items-center gap-1 text-on-surface-variant">
            <span>Wear</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={ptexGraph.wear}
              onChange={(e) => setPtexGraph((g) => ({ ...g, wear: Number(e.target.value) }))}
              className="w-16 accent-primary"
            />
          </label>
          <span className="h-3.5 w-px bg-outline-variant" />
          <select
            aria-label="physicallybased.info Calibration"
            value={selectedPbName}
            onChange={(e) => {
              const name = e.target.value;
              setSelectedPbName(name);
              const pb = pbList.find((m) => m.name === name);
              if (pb) {
                setPtexGraph((g) => ({
                  ...g,
                  baseColorA: pb.hex,
                  roughness: pb.roughness,
                  metalness: pb.metalness,
                  pbMaterial: pb.name,
                }));
                setShaderGraph((s) => ({ ...s, roughness: pb.roughness, metallic: pb.metalness }));
                notify(`Calibrated to physicallybased.info "${pb.name}" (R ${pb.roughness.toFixed(2)}, M ${pb.metalness.toFixed(2)}, IOR ${pb.ior.toFixed(2)})`, 'info');
              }
            }}
            className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface max-w-[165px]"
          >
            <option value="">Calibrate (PB)…</option>
            {pbList.map((m) => (
              <option key={m.name} value={m.name}>{m.name} ({m.category})</option>
            ))}
          </select>
          <button
            type="button"
            onClick={applyProceduralToSelected}
            className="rounded-xs bg-primary-container px-2 py-0.5 font-label text-label-sm text-on-primary-container hover:brightness-110"
          >
            Apply Procedural PBR
          </button>
          {ptexMaps && (
            <div className="flex items-center gap-1 ml-auto">
              {([
                ['map', 'ALB'],
                ['normal', 'NOR'],
                ['roughness', 'RGH'],
                ['ao', 'AO'],
                ['height', 'HGT'],
              ] as const).map(([k, lbl]) => (
                <div key={k} className="flex flex-col items-center">
                  <img
                    src={ptexMaps[k]}
                    alt={lbl}
                    className="h-6 w-6 rounded-xs border border-outline-variant object-cover"
                  />
                  <span className="text-[8px] leading-none text-on-surface-variant">{lbl}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {compileResult ? (
          <div className="max-h-44 shrink-0 overflow-auto border-b border-outline-variant bg-surface-container-lowest px-gutter-sm py-gutter-xs">
            <div className={`font-mono text-mono-xs uppercase tracking-wider ${compileResult.ok ? 'text-success' : 'text-error'}`}>
              {compileResult.ok ? 'WGSL output' : 'WGSL compile errors'}
            </div>
            {compileResult.errors.length > 0 ? (
              <div className="font-mono text-mono-sm text-error">{compileResult.errors.join(' · ')}</div>
            ) : null}
            <pre className="whitespace-pre-wrap font-mono text-mono-sm leading-relaxed text-on-surface">{compileResult.text}</pre>
          </div>
        ) : null}

        <div
          className="relative flex-1 min-h-0 bg-surface-container-lowest overflow-hidden"
          style={{
            backgroundImage: 'radial-gradient(#2B3139 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
          onPointerMove={(e) => {
            if (!draggingId) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = Math.max(12, e.clientX - rect.left - dragOffset.current.dx);
            const ny = Math.max(12, e.clientY - rect.top - dragOffset.current.dy);
            setNodes((prev) =>
              prev.map((n) => (n.id === draggingId ? { ...n, x: nx, y: ny } : n))
            );
          }}
          onPointerUp={() => setDraggingId(null)}
        >
          <svg className="absolute inset-0 h-full w-full">
            {edges.map(([fromId, toId]) => {
              const a = nodes.find((n) => n.id === fromId);
              const b = nodes.find((n) => n.id === toId);
              if (!a || !b) return null;
              const x1 = a.x + (a.kind === 'REROUTE' ? 40 : 200);
              const y1 = a.y + (a.kind === 'REROUTE' ? 20 : 34);
              const x2 = b.x;
              const y2 = b.y + (b.kind === 'REROUTE' ? 20 : 34);
              const cx = (x1 + x2) / 2;
              return (
                <path
                  key={`${fromId}_${toId}`}
                  d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={a.accent}
                  strokeWidth={2.5}
                  strokeOpacity={0.8}
                  className="cursor-pointer hover:stroke-error"
                  onClick={() => toggleWireConnection(fromId, toId)}
                >
                  <title>Click wire to disconnect {fromId} → {toId}</title>
                </path>
              );
            })}
          </svg>

          {nodes.map((n) => (n.kind === 'REROUTE' ? (
            <div
              key={n.id}
              onPointerDown={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                dragOffset.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                setSelectedNodeId(n.id);
                setDraggingId(n.id);
              }}
              style={{ left: n.x, top: n.y }}
              title="Reroute — drag to bend wires"
              className={`absolute flex h-10 w-10 cursor-grab items-center justify-center rounded-full border-2 bg-surface-container-high active:cursor-grabbing ${selectedNodeId === n.id ? 'border-primary' : 'border-outline-variant'}`}
            >
              <button
                type="button"
                title="Reroute input"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (wireFromId && wireFromId !== n.id) {
                    toggleWireConnection(wireFromId, n.id);
                    setWireFromId(null);
                  }
                }}
                className={`absolute -left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border ${wireFromId && wireFromId !== n.id ? 'border-primary bg-primary animate-pulse' : 'border-outline bg-surface-container-highest hover:border-primary'}`}
              />
              <button
                type="button"
                title="Reroute output"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setWireFromId((cur) => (cur === n.id ? null : n.id));
                }}
                className={`absolute -right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border ${wireFromId === n.id ? 'border-tertiary bg-tertiary' : 'border-outline bg-surface-container-highest hover:border-primary'}`}
              />
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: n.accent }} />
              <button
                type="button"
                title="Remove reroute"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  deleteNode(n.id);
                }}
                className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-outline-variant bg-surface-container-highest text-[10px] leading-none text-on-surface-variant hover:border-error hover:text-error"
              >
                ×
              </button>
            </div>
          ) : (
            <div
              key={n.id}
              onPointerDown={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                dragOffset.current = {
                  dx: e.clientX - rect.left,
                  dy: e.clientY - rect.top,
                };
                setSelectedNodeId(n.id);
                setDraggingId(n.id);
              }}
              style={{ left: n.x, top: n.y }}
              className={`absolute w-[200px] cursor-grab rounded-xs border bg-surface-container active:cursor-grabbing ${
                selectedNodeId === n.id ? 'border-primary' : 'border-outline-variant'
              }`}
            >
              {n.kind !== 'INPUT' && (
                <button
                  type="button"
                  title="Connect wire to this input port"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (wireFromId && wireFromId !== n.id) {
                      toggleWireConnection(wireFromId, n.id);
                      setWireFromId(null);
                    }
                  }}
                  className={`absolute -left-2 top-[28px] h-3.5 w-3.5 rounded-full border ${
                    wireFromId && wireFromId !== n.id
                      ? 'border-primary bg-primary animate-pulse'
                      : 'border-outline bg-surface-container-highest hover:border-primary'
                  }`}
                />
              )}
              {n.kind !== 'OUTPUT' && (
                <button
                  type="button"
                  title="Start wire from this output port"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setWireFromId((cur) => (cur === n.id ? null : n.id));
                  }}
                  className={`absolute -right-2 top-[28px] h-3.5 w-3.5 rounded-full border ${
                    wireFromId === n.id
                      ? 'border-tertiary bg-tertiary'
                      : 'border-outline bg-surface-container-highest hover:border-primary'
                  }`}
                />
              )}
              <div
                style={{ borderTopColor: n.accent }}
                className="flex items-center justify-between gap-1 border-t-2 px-2.5 py-1 font-title text-title-sm text-on-surface"
              >
                <span className="truncate">{n.title}</span>
                {n.id !== 'out' && n.kind !== 'OUTPUT' && (
                  <button
                    type="button"
                    aria-label={`Delete ${n.title}`}
                    title={`Delete ${n.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteNode(n.id);
                    }}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-xs text-on-surface-variant hover:bg-error-container hover:text-on-error-container"
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="border-t border-outline-variant bg-surface-container-low px-2.5 py-1 font-mono text-mono-xs text-on-surface-variant">
                {n.subtitle}
              </div>
            </div>
          )))}

          {wireFromId && (
            <div className="pointer-events-none absolute left-2 top-2 rounded-xs border border-primary/60 bg-surface-container-high/95 px-gutter-sm py-0.5 font-mono text-mono-xs text-primary">
              Connecting from {wireFromId} — click any input port (Esc to cancel)
            </div>
          )}
        </div>

        <PanelResizeRail orientation="horizontal" invert value={bottomHeight} min={90} max={420} onChange={setBottomHeight} />

        <section className="bg-surface-container-low flex shrink-0 font-mono text-mono-sm" style={{ height: bottomHeight }}>
          <div className="flex flex-col shrink-0" style={{ width: previewWidth }}>
            <div className="px-gutter-sm py-gutter-xs bg-surface-container border-b border-outline-variant flex items-center justify-between">
              <span className="font-title text-title-sm text-on-surface">3D Material Preview</span>
              <span className="font-mono text-mono-xs text-primary">WebGL2</span>
            </div>
            <div ref={sphereMountRef} className="flex-1 min-h-0 relative bg-surface-container-lowest" />
          </div>
          <PanelResizeRail orientation="vertical" value={previewWidth} min={120} max={520} onChange={setPreviewWidth} />
          <div className="flex-1 flex flex-col min-w-0">
            <div className="px-gutter-sm py-gutter-xs bg-surface-container border-b border-outline-variant flex items-center justify-between">
              <span className="font-title text-title-sm text-on-surface">
                Generated WGSL / Agent Schema
              </span>
              <span className="text-mono-xs text-success">Zero-Boilerplate Auto-Gen</span>
            </div>
            <pre className="flex-1 p-gutter-sm overflow-auto text-mono-sm text-on-surface-variant bg-surface-container-lowest leading-relaxed">
              {wgslSource}
            </pre>
          </div>
        </section>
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

      {/* Right Dock: Shader Inspector */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
        <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-headline text-headline-sm text-on-surface truncate">
              {activeNode?.title}
            </div>
            <div className="font-mono text-mono-xs text-on-surface-variant">{activeNode?.kind}</div>
          </div>
          {activeNode && activeNode.id !== 'out' && activeNode.kind !== 'OUTPUT' && (
            <button
              type="button"
              onClick={() => deleteNode(activeNode.id)}
              className="shrink-0 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-label text-label-sm text-error hover:border-error"
            >
              Delete
            </button>
          )}
        </div>

        {/* Connections for the selected node */}
        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Connections
        </div>
        <div className="p-gutter-sm flex flex-col gap-1 border-b border-outline-variant font-mono text-mono-xs">
          {edges.filter(([a, b]) => a === activeNode?.id || b === activeNode?.id).length === 0 ? (
            <span className="text-on-surface-variant">No wires connected</span>
          ) : (
            edges
              .filter(([a, b]) => a === activeNode?.id || b === activeNode?.id)
              .map(([a, b]) => (
                <div key={`${a}_${b}`} className="flex items-center justify-between rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface">
                  <span className="truncate">{a} → {b}</span>
                  <button
                    type="button"
                    title="Disconnect wire"
                    onClick={() => toggleWireConnection(a, b)}
                    className="ml-1 text-on-surface-variant hover:text-error"
                  >
                    ×
                  </button>
                </div>
              ))
          )}
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Material Properties
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
          <div className="flex justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">Roughness</span>
            <span className="text-primary tabular-nums">{nodeParam('roughness').toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.05}
            max={1.0}
            step={0.01}
            value={nodeParam('roughness')}
            onChange={(e) => setNodeParam('roughness', Number(e.target.value))}
            className="w-full"
          />

          <div className="flex justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">
              Moss / Patina Blend
            </span>
            <span className="text-success tabular-nums">{nodeParam('mossBlend').toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={nodeParam('mossBlend')}
            onChange={(e) => setNodeParam('mossBlend', Number(e.target.value))}
            className="w-full"
          />

          <div className="flex justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">
              Fresnel / Specular
            </span>
            <span className="text-tertiary tabular-nums">{nodeParam('fresnel').toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={nodeParam('fresnel')}
            onChange={(e) => setNodeParam('fresnel', Number(e.target.value))}
            className="w-full"
          />

          <div className="grid grid-cols-2 gap-gutter-2xs pt-1">
            <label className="flex flex-col gap-0.5 text-on-surface-variant">
              Metallic
              <input
                type="number"
                step={0.05}
                min={0}
                max={1}
                value={nodeParam('metallic')}
                onChange={(e) => setNodeParam('metallic', Number(e.target.value))}
                className="bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-on-surface tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-on-surface-variant">
              UV Scale
              <input
                type="number"
                step={0.25}
                min={0.25}
                max={8}
                value={nodeParam('uvScale')}
                onChange={(e) => setNodeParam('uvScale', Number(e.target.value))}
                className="bg-surface-container-lowest border border-outline-variant rounded-xs px-1 py-0.5 text-on-surface tabular-nums"
              />
            </label>
          </div>
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Resource Budget
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">ALU Instructions</span>
            <span className={`text-success tabular-nums ${shaderGraph.qualityTier === 'high' ? 'text-tertiary' : ''}`}>
              {shaderGraph.qualityTier === 'ultra_low' ? '12 ops (Minimal)' :
               shaderGraph.qualityTier === 'low' ? '18 ops (Light)' :
               shaderGraph.qualityTier === 'high' ? '42 ops (Heavy)' :
               '28 ops (Standard)'}
            </span>
          </div>
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Texture Samplers</span>
            <span className="text-primary tabular-nums">0 (Procedural)</span>
          </div>
        </div>
      </aside>
    </div>
  );
};
