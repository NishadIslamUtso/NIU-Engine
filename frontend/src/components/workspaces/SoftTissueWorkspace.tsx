// @ts-nocheck
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sampleTerrainHeight } from '../../data/initialWorld';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { RigState } from '../../types/niu';
import { PanelResizeRail } from '../ui/PanelResizeRail';
import { ClothPatchSim, ClothPinMode, setSharedClothParams } from '../../utils/clothPhysics';

interface TissueSpec {
  label: string;
  rigidity: number;
  damping: number;
  mass: number;
  squash: number;
  bend: number;
  gravity: number;
  wind: number;
  youngsKpa: number;
  pinMode: ClothPinMode;
  tex: string;
  color: string;
  stroke: string;
}

const TISSUE_PRESETS: Record<string, TissueSpec> = {
  cloth: { label: 'Linen Banner / Flag', rigidity: 0.82, damping: 0.032, mass: 0.6, squash: 0.15, bend: 0.24, gravity: -9.81, wind: 1.35, youngsKpa: 32, pinMode: 'leftEdge', tex: 'fabric', color: '#B54434', stroke: '#E07A6A' },
  cloak: { label: 'Wool Cloak / Cape', rigidity: 0.72, damping: 0.045, mass: 1.2, squash: 0.2, bend: 0.34, gravity: -11.5, wind: 0.9, youngsKpa: 28, pinMode: 'topEdge', tex: 'fabric', color: '#3E5E7C', stroke: '#8AB4E2' },
  canopy: { label: 'Market Canopy Awning', rigidity: 0.88, damping: 0.038, mass: 1.8, squash: 0.1, bend: 0.42, gravity: -9.2, wind: 1.0, youngsKpa: 54, pinMode: 'topCorners', tex: 'fabric', color: '#C89236', stroke: '#E6B968' },
  pouch: { label: 'Leather Pouch / Satchel', rigidity: 0.90, damping: 0.06, mass: 1.5, squash: 0.35, bend: 0.55, gravity: -10.0, wind: 0.45, youngsKpa: 48, pinMode: 'topEdge', tex: 'leather', color: '#8A5D3B', stroke: '#C29368' },
  muscle: { label: 'Muscle Belly (Soft)', rigidity: 0.66, damping: 0.055, mass: 3.4, squash: 0.5, bend: 0.52, gravity: -7.5, wind: 0.2, youngsKpa: 64, pinMode: 'topEdge', tex: 'fabric', color: '#A64646', stroke: '#D46E6E' },
  adipose: { label: 'Adipose / Fat (Jiggle)', rigidity: 0.38, damping: 0.042, mass: 2.1, squash: 0.75, bend: 0.28, gravity: -6.8, wind: 0.25, youngsKpa: 18, pinMode: 'topEdge', tex: 'fabric', color: '#C8A870', stroke: '#D6B87E' },
};

export const SoftTissueWorkspace: React.FC = () => {
  const { rigState, setRigState, world, runBridgeCommands, startSim, notify } = useNiuEngine();
  const [presetKey, setPresetKey] = useState<string>(() => (TISSUE_PRESETS[rigState.softTissuePreset] ? rigState.softTissuePreset : 'cloth'));
  const [windGust, setWindGust] = useState(true);
  const [showWire, setShowWire] = useState(false);
  const [showCollider, setShowCollider] = useState(true);
  const [windStrength, setWindStrength] = useState(1.25);
  const [bendStiffness, setBendStiffness] = useState(0.32);
  const [busy, setBusy] = useState(false);
  const [leftWidth, setLeftWidth] = useState(244);
  const [rightWidth, setRightWidth] = useState(292);
  const [bottomHeight, setBottomHeight] = useState(120);
  const [telemetry, setTelemetry] = useState({ dispMm: 0, maxStrainPct: 0, verts: 140, constraints: 0 });

  const mountRef = useRef<HTMLDivElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<ClothPatchSim | null>(null);
  const geoRef = useRef<THREE.BufferGeometry | null>(null);
  const matRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const colliderMeshRef = useRef<THREE.Mesh | null>(null);
  const paramsRef = useRef({
    rigidity: 0.82,
    damping: 0.032,
    windGust: true,
    windStrength: 1.25,
    bendStiffness: 0.32,
    gravity: -9.81,
    showWire: false,
    showCollider: true,
    color: '#B54434',
  });
  const specNow = TISSUE_PRESETS[presetKey] ?? TISSUE_PRESETS.cloth;
  paramsRef.current = {
    rigidity: rigState.softRigidity,
    damping: Math.max(0.008, Math.min(0.18, rigState.softDamping * 0.09)),
    windGust,
    windStrength,
    bendStiffness,
    gravity: specNow.gravity,
    showWire,
    showCollider,
    color: specNow.color,
  };

  const rebuildCloth = (key: string) => {
    const sp = TISSUE_PRESETS[key] ?? TISSUE_PRESETS.cloth;
    const sim = new ClothPatchSim(
      {
        cols: 14,
        rows: 10,
        widthM: sp.pinMode === 'topCorners' ? 3.2 : 2.1,
        heightM: sp.pinMode === 'topCorners' ? 2.2 : 2.6,
        stiffness: sp.rigidity,
        bendStiffness: sp.bend,
        damping: sp.damping,
        gravity: sp.gravity,
        windScale: sp.wind,
        pinMode: sp.pinMode,
        iterations: 5,
        collider: paramsRef.current.showCollider && sp.pinMode !== 'topCorners' ? { center: [0, -1.15, 0.25], radius: 0.52 } : null,
      },
      7
    );
    sim.applyImpulse(1.2, 0.2, 1.8);
    simRef.current = sim;
    if (geoRef.current) {
      const old = geoRef.current;
      const next = sim.buildGeometry();
      old.setAttribute('position', next.attributes.position);
      old.setAttribute('uv', next.attributes.uv);
      old.setAttribute('uv1', next.attributes.uv1);
      old.setIndex(next.getIndex());
      old.computeVertexNormals();
      next.dispose();
    }
    if (matRef.current) {
      matRef.current.color.set(sp.color);
      matRef.current.wireframe = paramsRef.current.showWire;
      matRef.current.needsUpdate = true;
    }
    setTelemetry((t) => ({ ...t, verts: sim.count, constraints: sim.constraints.length }));
  };

  const applyToVillage = () => {
    const sp = TISSUE_PRESETS[presetKey] ?? TISSUE_PRESETS.cloth;
    setSharedClothParams({
      stiffness: Math.max(0.25, Math.min(0.98, rigState.softRigidity)),
      damping: Math.max(0.01, Math.min(0.14, rigState.softDamping * 0.08)),
      windScale: windGust ? windStrength : 0.08,
      gravity: sp.gravity,
      preset: presetKey,
    });
    notify(`Applied PBD cloth parameters (${sp.label}, wind ${windStrength.toFixed(2)}×) to live 3D village banners & market canopies`, 'success');
  };

  const syncToCore = async () => {
    setBusy(true);
    try {
      const existing = world.entities.filter((e) => e.name.startsWith('soft_pt'));
      if (existing.length > 0) {
        await runBridgeCommands([`apply_editor_command delete_entity id=${existing.map((e) => e.id).join(',')}`]);
      }
      const t = world.terrain;
      const csM = Math.max(1, t.cellSizeM || 1);
      const cx = (t.originX + t.width * 0.45) * csM;
      const cz = (t.originZ + t.depth * 0.5) * csM;
      const gy = sampleTerrainHeight(t, cx, cz);
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const x = cx - 0.7 + i * 0.35;
        const dyn = i === 0 ? '' : ' dynamic=1';
        const res = await runBridgeCommands([
          `apply_editor_command spawn_entity kind=sphere name=soft_pt${i} x=${x.toFixed(2)} y=${(gy + 2.5).toFixed(2)} z=${cz.toFixed(2)}${dyn} overlap=1`,
        ]);
        const m = (res[0]?.output ?? '').match(/(\d+)\s*$/);
        if (res[0]?.ok && m) ids.push(m[1]);
      }
      const k = Math.max(0.05, rigState.softRigidity * 1.2);
      const linkCmds: string[] = [];
      for (let i = 0; i + 1 < ids.length; i++) {
        linkCmds.push(`apply_editor_command muscle_link a=${ids[i]} b=${ids[i + 1]} stiffness=${k.toFixed(3)}`);
      }
      if (linkCmds.length > 0) await runBridgeCommands(linkCmds);
      startSim();
      notify(`Synced ${ids.length} soft-tissue nodes to 3D core`, 'success');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const el = mountRef.current;
    const waveCanvas = waveCanvasRef.current;
    if (!el || !waveCanvas) return;
    const wCtx = waveCanvas.getContext('2d');
    const w0 = el.clientWidth || 640;
    const h0 = el.clientHeight || 360;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w0, h0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0B1017');
    scene.add(new THREE.GridHelper(10, 20, '#2A3648', '#17202D'));

    const cam = new THREE.PerspectiveCamera(42, w0 / Math.max(1, h0), 0.1, 60);
    cam.position.set(2.4, -0.35, 4.4);
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0.1, -1.15, 0);
    controls.update();

    const hemi = new THREE.HemisphereLight('#A8CFFF', '#2D3440', 0.9);
    const dir = new THREE.DirectionalLight('#FFEED4', 2.4);
    dir.position.set(4, 6, 5);
    const rim = new THREE.DirectionalLight('#6EA6D8', 0.9);
    rim.position.set(-4, -1, -4);
    scene.add(hemi, dir, rim);

    // Anchor bar + pole
    const barMat = new THREE.MeshStandardMaterial({ color: '#586475', metalness: 0.72, roughness: 0.35 });
    const barMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.45, 10), barMat);
    barMesh.rotation.z = Math.PI / 2;
    barMesh.position.set(0, 0.06, 0);
    scene.add(barMesh);

    const colMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.52, 24, 18),
      new THREE.MeshStandardMaterial({ color: '#3B485B', roughness: 0.42, metalness: 0.28 })
    );
    colMesh.position.set(0, -1.15, 0.25);
    colliderMeshRef.current = colMesh;
    scene.add(colMesh);

    // Texture loader using real ambientCG fabric PBR set
    const loader = new THREE.TextureLoader();
    const mapTex = loader.load('./assets/textures/fabric_diff.jpg');
    mapTex.wrapS = THREE.RepeatWrapping; mapTex.wrapT = THREE.RepeatWrapping;
    mapTex.colorSpace = THREE.SRGBColorSpace;
    const norTex = loader.load('./assets/textures/fabric_nor.jpg');
    norTex.wrapS = THREE.RepeatWrapping; norTex.wrapT = THREE.RepeatWrapping;

    const initialSim = new ClothPatchSim(
      {
        cols: 14,
        rows: 10,
        widthM: 2.1,
        heightM: 2.6,
        stiffness: specNow.rigidity,
        bendStiffness: specNow.bend,
        damping: specNow.damping,
        gravity: specNow.gravity,
        windScale: specNow.wind,
        pinMode: specNow.pinMode,
        iterations: 5,
        collider: { center: [0, -1.15, 0.25], radius: 0.52 },
      },
      7
    );
    initialSim.applyImpulse(1.2, 0.1, 1.8);
    simRef.current = initialSim;
    setTelemetry({ dispMm: 0, maxStrainPct: 0, verts: initialSim.count, constraints: initialSim.constraints.length });

    const geo = initialSim.buildGeometry();
    geoRef.current = geo;
    const mat = new THREE.MeshStandardMaterial({
      color: specNow.color,
      map: mapTex,
      normalMap: norTex,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
      wireframe: showWire,
    });
    matRef.current = mat;
    const clothMesh = new THREE.Mesh(geo, mat);
    scene.add(clothMesh);

    // Interactive 3D grab
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const dragPlane = new THREE.Plane();
    const hitPt = new THREE.Vector3();
    let grabIdx = -1;

    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, cam);
      const hits = raycaster.intersectObject(clothMesh, false);
      if (hits.length > 0 && simRef.current) {
        const idx = simRef.current.pickVertex(hits[0].point.x, hits[0].point.y, hits[0].point.z, 0.85);
        if (idx >= 0) {
          grabIdx = idx;
          controls.enabled = false;
          const camDir = new THREE.Vector3();
          cam.getWorldDirection(camDir);
          dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hits[0].point);
        }
      }
    };
    const onMove = (ev: PointerEvent) => {
      if (grabIdx < 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, cam);
      raycaster.ray.intersectPlane(dragPlane, hitPt);
    };
    const onUp = () => {
      if (grabIdx >= 0) {
        grabIdx = -1;
        controls.enabled = true;
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width < 16 || r.height < 16) return;
      cam.aspect = r.width / r.height;
      cam.updateProjectionMatrix();
      renderer.setSize(r.width, r.height);
    });
    ro.observe(el);

    const waveHistory: number[] = Array(140).fill(0);
    let lastTel = 0;
    let raf = 0;
    let prevMs = 0;

    const loop = (tMs: number) => {
      raf = requestAnimationFrame(loop);
      const dt = prevMs > 0 ? Math.min(0.025, Math.max(0.008, (tMs - prevMs) * 0.001)) : 0.016;
      prevMs = tMs;
      const p = paramsRef.current;
      const sim = simRef.current;
      if (sim && geoRef.current) {
        sim.config.stiffness = Math.max(0.15, Math.min(0.99, p.rigidity));
        sim.config.damping = p.damping;
        sim.config.windScale = p.windGust ? p.windStrength : 0.0;
        sim.config.gravity = p.gravity;
        sim.config.collider = p.showCollider && sim.config.pinMode !== 'topCorners' ? { center: [0, -1.15, 0.25], radius: 0.52 } : null;
        if (colliderMeshRef.current) {
          colliderMeshRef.current.visible = Boolean(sim.config.collider);
        }
        if (matRef.current && matRef.current.wireframe !== p.showWire) {
          matRef.current.wireframe = p.showWire;
        }
        const windVec: [number, number, number] = [3.6, 0.4, 2.8];
        const res = sim.step(dt, windVec, tMs * 0.001, grabIdx, grabIdx >= 0 ? [hitPt.x, hitPt.y, hitPt.z] : undefined);
        sim.writeToGeometry(geoRef.current);

        // Displacement waveform
        const midIdx = ((sim.rows - 1) * sim.cols + Math.floor(sim.cols / 2)) * 3;
        const disp = sim.pos[midIdx + 2];
        waveHistory.push(disp);
        if (waveHistory.length > 140) waveHistory.shift();
        if (wCtx) {
          const ww = waveCanvas.width || 600;
          const wh = waveCanvas.height || 80;
          wCtx.fillStyle = '#0A0E15';
          wCtx.fillRect(0, 0, ww, wh);
          wCtx.strokeStyle = '#2B3139';
          wCtx.beginPath(); wCtx.moveTo(0, wh / 2); wCtx.lineTo(ww, wh / 2); wCtx.stroke();
          wCtx.strokeStyle = p.color;
          wCtx.lineWidth = 2;
          wCtx.beginPath();
          waveHistory.forEach((v, i) => {
            const px = (i / (waveHistory.length - 1)) * ww;
            const py = wh / 2 - v * wh * 0.35;
            if (i === 0) wCtx.moveTo(px, py); else wCtx.lineTo(px, py);
          });
          wCtx.stroke();
        }
        if (tMs - lastTel > 140) {
          lastTel = tMs;
          setTelemetry({
            dispMm: Math.round(res.maxDisp * 1000),
            maxStrainPct: Math.round(res.maxStrain * 100),
            verts: sim.count,
            constraints: sim.constraints.length,
          });
        }
      }
      controls.update();
      renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      controls.dispose();
      geo.dispose();
      mat.dispose();
      mapTex.dispose();
      norTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="flex flex-1 w-full min-h-0">
        {/* Left Dock: Cloth & Soft-Tissue Presets */}
        <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden" style={{ width: leftWidth, flexShrink: 0 }}>
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">3D PBD Cloth &amp; Tissue</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-2xs">
            {Object.entries(TISSUE_PRESETS).map(([key, p]) => {
              const active = presetKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setPresetKey(key);
                    setBendStiffness(p.bend);
                    setWindStrength(p.wind);
                    setRigState((r) => ({
                      ...r,
                      softTissuePreset: (['adipose', 'muscle', 'tendon', 'pouch', 'cloth', 'rigid'].includes(key) ? key : 'cloth') as RigState['softTissuePreset'],
                      softRigidity: p.rigidity,
                      softDamping: p.damping * 10,
                      softMass: p.mass,
                      softSquash: p.squash,
                    }));
                    rebuildCloth(key);
                  }}
                  className={`text-left px-gutter-sm py-gutter-xs rounded-xs flex items-center justify-between font-body text-body-sm ${
                    active ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/20" style={{ backgroundColor: p.color }} />
                    <span className="truncate">{p.label}</span>
                  </span>
                  <span className="font-mono text-mono-xs text-primary shrink-0">{p.youngsKpa}k</span>
                </button>
              );
            })}
          </div>
          <div className="p-gutter-sm border-t border-outline-variant flex flex-col gap-gutter-xs">
            <button
              type="button"
              onClick={applyToVillage}
              className="w-full px-gutter-sm py-1.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              Apply Cloth Physics to 3D Village
            </button>
            <button
              type="button"
              onClick={() => rebuildCloth(presetKey)}
              className="w-full px-gutter-sm py-1 rounded-xs bg-surface-container border border-outline-variant font-label text-label-sm text-on-surface hover:border-primary"
            >
              Reset 3D Cloth
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void syncToCore()}
              className="w-full px-gutter-sm py-1 rounded-xs bg-surface-container border border-outline-variant font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface disabled:opacity-50"
            >
              {busy ? 'Syncing…' : 'Sync Soft Chain to Core'}
            </button>
          </div>
        </aside>

        <PanelResizeRail orientation="vertical" size={leftWidth} minSize={180} maxSize={380} onResize={setLeftWidth} />

        {/* Center: Real 3D WebGL PBD Verlet Cloth Viewport */}
        <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden flex-1">
          <div className="h-9 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0">
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => simRef.current?.applyImpulse(3.4, 0.8, 4.8)}
                className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
              >
                Gust / Impulse
              </button>
              <button
                type="button"
                onClick={() => setWindGust((v) => !v)}
                className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                  windGust ? 'bg-secondary-container border-primary/60 text-on-secondary-container' : 'bg-surface-container border-outline-variant text-on-surface-variant'
                }`}
              >
                Wind: {windGust ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setShowCollider((v) => !v)}
                className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                  showCollider ? 'bg-secondary-container border-primary/60 text-on-secondary-container' : 'bg-surface-container border-outline-variant text-on-surface-variant'
                }`}
              >
                Collider
              </button>
            </div>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setShowWire((v) => !v)}
                className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border font-label text-label-sm ${
                  showWire ? 'bg-surface-container-highest border-primary/50 text-on-surface' : 'bg-surface-container border-outline-variant text-on-surface-variant'
                }`}
              >
                Wireframe
              </button>
              <span className="font-mono text-mono-xs text-primary">{telemetry.verts}V · {telemetry.constraints}C PBD</span>
            </div>
          </div>

          <div className="relative flex-1 min-h-0 overflow-hidden bg-surface-container-lowest">
            <div ref={mountRef} className="h-full w-full" />
            <div className="pointer-events-none absolute bottom-2 left-2 rounded-xs border border-outline-variant bg-surface-dim/85 px-2 py-0.5 font-mono text-mono-xs text-on-surface-variant">
              3D PBD Verlet Cloth (Structural + Shear + Bend) · Drag cloth to pull · Drag background to orbit
            </div>
          </div>

          <PanelResizeRail orientation="horizontal" invert value={bottomHeight} min={72} max={240} onChange={setBottomHeight} />

          <section className="bg-surface-container-low flex flex-col shrink-0" style={{ height: bottomHeight }}>
            <div className="px-gutter-sm py-1 bg-surface-container border-b border-outline-variant flex items-center justify-between">
              <span className="font-title text-title-sm text-on-surface">Z-Billow Waveform</span>
              <span className="font-mono text-mono-xs text-on-surface-variant">Live PBD bottom-hem displacement</span>
            </div>
            <div className="flex-1 min-h-0 p-gutter-xs">
              <canvas ref={waveCanvasRef} width={640} height={80} className="h-full w-full block rounded-xs border border-outline-variant bg-surface-container-lowest" />
            </div>
          </section>
        </main>

        <PanelResizeRail orientation="vertical" size={rightWidth} minSize={200} maxSize={420} onResize={setRightWidth} invert />

        {/* Right Dock: PBD Solver Parameters */}
        <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto" style={{ width: rightWidth, flexShrink: 0 }}>
          <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between">
            <span className="font-headline text-headline-sm text-on-surface truncate">{specNow.label}</span>
            <span className="font-mono text-mono-xs text-primary shrink-0">PBD 5-iter</span>
          </div>

          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
            Cloth &amp; Soft-Body Solver
          </div>
          <div className="p-gutter-sm flex flex-col gap-gutter-sm border-b border-outline-variant font-body text-body-sm">
            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Stretch Stiffness</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{Math.round(rigState.softRigidity * 100)}%</span>
              </span>
              <input type="range" min={0.15} max={1} step={0.01} value={rigState.softRigidity} onChange={(e) => setRigState((r) => ({ ...r, softRigidity: Number(e.target.value) }))} className="accent-primary" />
            </label>

            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Bending Stiffness</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{Math.round(bendStiffness * 100)}%</span>
              </span>
              <input type="range" min={0.05} max={0.9} step={0.01} value={bendStiffness} onChange={(e) => setBendStiffness(Number(e.target.value))} className="accent-primary" />
            </label>

            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Air Damping</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{Math.round(rigState.softDamping * 100)}%</span>
              </span>
              <input type="range" min={0.05} max={1} step={0.01} value={rigState.softDamping} onChange={(e) => setRigState((r) => ({ ...r, softDamping: Number(e.target.value) }))} className="accent-primary" />
            </label>

            <label className="flex flex-col gap-1 text-on-surface-variant">
              <span className="flex justify-between">
                <span>Wind Strength</span>
                <span className="font-mono text-mono-xs text-primary tabular-nums">{windStrength.toFixed(2)}×</span>
              </span>
              <input type="range" min={0} max={2.5} step={0.05} value={windStrength} onChange={(e) => setWindStrength(Number(e.target.value))} className="accent-primary" />
            </label>
          </div>

          <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
            Live Telemetry
          </div>
          <div className="p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Billow Reach</span>
              <span className="text-on-surface tabular-nums">{telemetry.dispMm} mm</span>
            </div>
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Peak Strain</span>
              <span className={`tabular-nums ${telemetry.maxStrainPct > 22 ? 'text-error' : 'text-success'}`}>{telemetry.maxStrainPct}%</span>
            </div>
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Constraints</span>
              <span className="text-primary tabular-nums">{telemetry.constraints}</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
