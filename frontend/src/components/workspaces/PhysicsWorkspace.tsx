import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sampleTerrainHeight } from '../../data/initialWorld';
import { useNiuEngine } from '../../state/useNiuEngine';
import { SubLabNav } from './SubLabNav';
import { PanelResizeRail } from '../ui/PanelResizeRail';
import {
  buildEntityMeshGroup,
  disposeObject3D,
  getMaterialColorHex,
} from '../../utils/meshFactory';

interface SimBody {
  id: string;
  x: number;
  y: number;
  z: number;
  vy: number;
  buoyant: boolean;
  dynamic: boolean;
  group: THREE.Group;
}

export const PhysicsWorkspace: React.FC = () => {
  const {
    world,
    materialSpecs,
    settings,
    simState,
    runtimeMetrics,
    startSim,
    pauseSim,
    stepSimTicks,
    runBridgeCommands,
    selectEntity,
    selectedEntity,
    notify,
  } = useNiuEngine();
  const [showContacts, setShowContacts] = useState(true);
  const [showBuoyancy, setShowBuoyancy] = useState(true);
  const [dropFixture, setDropFixture] = useState<'coastal' | 'stack' | 'slope'>('coastal');
  const [solverStatus, setSolverStatus] = useState<string>('solvers: ready (click Probe or toggle)');
  const [chronoOn, setChronoOn] = useState(false);
  const [demOn, setDemOn] = useState(false);
  const [sphOn, setSphOn] = useState(false);
  const [demBackend, setDemBackend] = useState<string>('CUDA sm_86');
  const [chemSummary, setChemSummary] = useState<string>('Cantera 3.2 + Reaktoro 2.13');
  const [solverMs, setSolverMs] = useState<{ chrono: number; dem: number; sph: number }>({ chrono: 0, dem: 0, sph: 0 });
  const camSavedRef = useRef<{ pos: [number, number, number]; tgt: [number, number, number] } | null>(null);

  const refreshPhysicsAudit = async () => {
    try {
      const res = await runBridgeCommands(['get_physics_audit']);
      if (res[0]?.ok && res[0].output) {
        const raw = res[0].output as unknown;
        const d = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (typeof d.chrono_active === 'boolean') setChronoOn(d.chrono_active);
        if (typeof d.dem_active === 'boolean') setDemOn(d.dem_active);
        if (typeof d.sph_active === 'boolean') setSphOn(d.sph_active);
        if (typeof d.dem_backend === 'string') setDemBackend(d.dem_backend);
        setSolverMs({
          chrono: Number(d.chrono_last_ms ?? 0),
          dem: Number(d.dem_last_ms ?? 0),
          sph: Number(d.sph_last_ms ?? 0),
        });
      }
    } catch { /* ignore on older core */ }
  };
  useEffect(() => {
    void refreshPhysicsAudit();
  }, []);
  const [jointA, setJointA] = useState<string>('');
  const [jointB, setJointB] = useState<string>('');
  const [jointStiffness, setJointStiffness] = useState(0.5);
  const [musclesText, setMusclesText] = useState<string>('muscles: (refresh to list)');
  const [leftWidth, setLeftWidth] = useState(248);
  const [rightWidth, setRightWidth] = useState(296);

  const assignLayer = async (n: number) => {
    const target = selectedEntity && selectedEntity.id !== 'root_main' ? selectedEntity : world.entities.find((e) => e.partKind !== 'root' && e.partKind !== 'env');
    if (!target) {
      notify('Select a body first, then assign a layer', 'warn');
      return;
    }
    const cmds = [0, 1, 2, 3].map((l) => `apply_editor_command remove_component id=${target.id} component=layer:${l}`);
    if (n > 0) cmds.push(`apply_editor_command add_component id=${target.id} component=layer:${n}`);
    const res = await runBridgeCommands(cmds);
    const ok = res.every((r) => r.ok);
    notify(ok ? `${target.name} → layer ${n}${n === 0 ? ' (all layers collide)' : ` (skips collision with other layer:${n})`}` : `Layer refused: ${res.find((r) => !r.ok)?.output ?? ''}`, ok ? 'success' : 'warn');
  };

  const linkJoint = async () => {
    if (!jointA || !jointB || jointA === jointB) {
      notify('Pick two different bodies for the joint', 'warn');
      return;
    }
    const res = await runBridgeCommands([
      `apply_editor_command muscle_link a=${jointA} b=${jointB} stiffness=${jointStiffness}`,
    ]);
    if (res[0]?.ok) {
      notify(res[0].output, 'success');
      void refreshMuscles();
    } else {
      notify(`Joint refused: ${res[0]?.output ?? 'no response'}`, 'warn');
    }
  };

  const refreshMuscles = async () => {
    const res = await runBridgeCommands(['apply_editor_command list_muscles']);
    setMusclesText(res[0]?.output ?? 'muscles: no response');
  };

  const breakMuscle = async (mid: string) => {
    const res = await runBridgeCommands([`apply_editor_command set_muscle id=${mid} stiffness=0`]);
    notify(res[0]?.ok ? res[0].output : `Break refused: ${res[0]?.output ?? ''}`, res[0]?.ok ? 'success' : 'warn');
    void refreshMuscles();
  };

  const toggleSolver = async (which: 'chrono' | 'dem' | 'sph') => {
    const on = which === 'chrono' ? chronoOn : which === 'dem' ? demOn : sphOn;
    const res = await runBridgeCommands([`${which}_${on ? 'off' : 'on'}`]);
    const first = res[0];
    if (first?.ok) {
      if (which === 'chrono') setChronoOn(!on);
      else if (which === 'dem') {
        setDemOn(!on);
        if (first.output.includes('cuda_sm86')) setDemBackend('waken_dem_gpu_cuda_sm86');
      } else setSphOn(!on);
      setSolverStatus(first.output);
      notify(first.output, 'success');
      void refreshPhysicsAudit();
    } else {
      setSolverStatus(first?.output ?? 'solver command failed');
      notify(first?.output ?? 'Solver command failed (release core needed?)', 'warn');
    }
  };

  const runProbe = async (which: 'chem_probe' | 'dem_probe') => {
    const res = await runBridgeCommands([which]);
    const first = res[0];
    const msg = first?.output ?? 'probe failed';
    setSolverStatus(msg);
    if (first?.ok) {
      if (which === 'chem_probe') setChemSummary(msg);
      else if (msg.includes('cuda_sm86')) setDemBackend('waken_dem_gpu_cuda_sm86');
      notify(msg, 'success');
    } else {
      notify(msg, 'warn');
    }
  };

  const mountRef = useRef<HTMLDivElement | null>(null);
  const simRunningRef = useRef(false);
  simRunningRef.current = simState === 'running';
  const flagsRef = useRef({ showContacts, showBuoyancy, dropFixture });
  flagsRef.current = { showContacts, showBuoyancy, dropFixture };
  const bodiesRef = useRef<SimBody[]>([]);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const w = el.clientWidth || 720;
    const h = el.clientHeight || 420;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0A0E15');

    const cam = new THREE.PerspectiveCamera(45, w / h, 0.1, 200);
    if (camSavedRef.current) cam.position.set(...camSavedRef.current.pos);
    else cam.position.set(11.5, 8.2, 12.8);
    const controls = new OrbitControls(cam, renderer.domElement);
    if (camSavedRef.current) controls.target.set(...camSavedRef.current.tgt);
    else controls.target.set(0, 0.8, 0);
    controls.addEventListener('change', () => {
      camSavedRef.current = {
        pos: [cam.position.x, cam.position.y, cam.position.z],
        tgt: [controls.target.x, controls.target.y, controls.target.z],
      };
    });

    scene.add(new THREE.HemisphereLight('#c4daf4', '#312b23', 0.7));
    const sun = new THREE.DirectionalLight('#fff2da', 2.0);
    sun.position.set(14, 18, 12);
    sun.castShadow = true;
    scene.add(sun);

    // Build actual terrain mesh from world.terrain (scaled by cellSizeM)
    const t = world.terrain;
    const csM = Math.max(1, t.cellSizeM || 1);
    const worldW = Math.max(1, t.width * csM);
    const worldD = Math.max(1, t.depth * csM);
    const segW = Math.max(2, t.width - 1);
    const segD = Math.max(2, t.depth - 1);
    const terrainGeo = new THREE.PlaneGeometry(worldW, worldD, segW, segD);
    terrainGeo.rotateX(-Math.PI / 2);
    const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const tmpCol = new THREE.Color();
    for (let gz = 0; gz < t.depth; gz++) {
      for (let gx = 0; gx < t.width; gx++) {
        const idx = gz * t.width + gx;
        const h = t.heights[idx] ?? 0;
        posAttr.setY(idx, h);
        const matLower = (t.materials[idx] || 'Dirt').toLowerCase();
        if (h < t.waterLevel) {
          tmpCol.set('#163F5C');
        } else if (h < t.waterLevel + 0.9) {
          tmpCol.set('#8A7754');
        } else if (matLower.includes('path')) {
          tmpCol.set('#5E5040');
        } else if (matLower.includes('stone') || h > 19.5) {
          tmpCol.set(h > 28 ? '#6E7580' : '#565D68');
        } else if (matLower.includes('sand')) {
          tmpCol.set('#A89164');
        } else if (matLower.includes('clay')) {
          tmpCol.set('#6E4F3A');
        } else {
          const jitter = Math.sin(gx * 0.37 + gz * 0.23) * 0.028;
          tmpCol.set(h > 15 ? '#4E5E35' : '#37692E');
          tmpCol.offsetHSL(0, 0, jitter);
        }
        colors[idx * 3] = tmpCol.r;
        colors[idx * 3 + 1] = tmpCol.g;
        colors[idx * 3 + 2] = tmpCol.b;
      }
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.28,
      side: THREE.DoubleSide,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    const centerX = t.originX * csM + worldW / 2;
    const centerZ = t.originZ * csM + worldD / 2;
    terrainMesh.position.set(centerX, 0, centerZ);
    terrainMesh.receiveShadow = true;
    scene.add(terrainMesh);

    const camFar = Math.max(500, Math.max(worldW, worldD) * 2.5);
    cam.near = csM > 1 ? 2.0 : 0.1;
    cam.far = camFar;
    cam.updateProjectionMatrix();
    const focusEnt = world.entities.find((e) => e.name.startsWith('fixture_'))
      ?? world.entities.find((e) => /Grand Town Hall|Central Market Plaza/i.test(e.name))
      ?? world.entities.find((e) => e.partKind === 'agent' || e.partKind === 'structure');
    const fx = focusEnt ? focusEnt.position[0] : centerX;
    const fy = focusEnt ? sampleTerrainHeight(t, fx, focusEnt.position[2]) : sampleTerrainHeight(t, centerX, centerZ);
    const fz = focusEnt ? focusEnt.position[2] : centerZ;
    cam.position.set(fx + 65, fy + 40, fz + 76);
    controls.target.set(fx, fy + 3.0, fz);
    controls.update();

    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(worldW + 16 * csM, worldD + 16 * csM),
      new THREE.MeshStandardMaterial({
        color: 0x1b6291,
        transparent: true,
        opacity: 0.85,
        roughness: 0.15,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(centerX, t.waterLevel, centerZ);
    scene.add(water);

    // Spawn all active world entities
    const simBodies: SimBody[] = [];
    const dropOffset = dropFixture === 'stack' ? 2.4 : dropFixture === 'slope' ? 1.1 : 0;
    for (const ent of world.entities) {
      if (
        ent.partKind === 'root' ||
        ent.partKind === 'env' ||
        ent.partKind === 'terrain' ||
        ent.partKind === 'water'
      ) {
        continue;
      }
      const grp = buildEntityMeshGroup(ent, materialSpecs, false);
      const isBuoyant = ent.components.includes('Buoyancy') || ent.partKind === 'prop';
      // Electron-hydrated core entities carry no RigidBody tag / Free
      // placement by default; treat movable kinds as dynamic in preview
      // so bodies actually fall and Commit Poses has something to send.
      const isDynamic =
        ent.placement === 'Free' ||
        ent.components.includes('RigidBody') ||
        ent.partKind === 'agent' ||
        ent.partKind === 'prop' ||
        ent.partKind === 'primitive' ||
        ent.partKind === 'rock';
      const startY = grp.userData?.isGlb && ent.placement !== 'Free'
        ? sampleTerrainHeight(t, ent.position[0], ent.position[2])
        : ent.position[1];
      grp.position.set(ent.position[0], startY, ent.position[2]);
      grp.rotation.set(
        THREE.MathUtils.degToRad(ent.rotation[0]),
        THREE.MathUtils.degToRad(ent.rotation[1]),
        THREE.MathUtils.degToRad(ent.rotation[2])
      );
      if (grp.userData?.isGlb) {
        grp.scale.set(1, 1, 1);
      } else {
        grp.scale.set(ent.scale[0], ent.scale[1], ent.scale[2]);
      }
      scene.add(grp);
      simBodies.push({
        id: ent.id,
        x: ent.position[0],
        y: startY,
        z: ent.position[2],
        vy: 0,
        buoyant: isBuoyant,
        dynamic: isDynamic && ent.partKind !== 'structure',
        group: grp,
      });
    }
    bodiesRef.current = simBodies;

    const buoyAnchor = simBodies.find((b) => b.buoyant) ?? simBodies[0];
    const buoyArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(buoyAnchor?.x ?? 2, (buoyAnchor?.y ?? 0.5) + 0.5, buoyAnchor?.z ?? 0.4),
      1.3,
      0x63b85a
    );
    scene.add(buoyArrow);

    const contactMarkers = simBodies
      .filter((b) => b.dynamic)
      .map((b) => {
        const m = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 10, 10),
          new THREE.MeshBasicMaterial({ color: 0x7fb2e5 })
        );
        m.position.set(b.x, b.y, b.z);
        scene.add(m);
        return { id: b.id, mesh: m };
      });

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      cam.aspect = r.width / Math.max(1, r.height);
      cam.updateProjectionMatrix();
      renderer.setSize(r.width, r.height);
    });
    ro.observe(el);

    let raf = 0;
    let timeSec = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = simRunningRef.current ? 1 / 60 : 1 / 180;
      timeSec += dt;

      const waterY = t.waterLevel + Math.sin(timeSec * 1.4) * 0.03;
      water.position.y = waterY;

      // Core-driven posing: bodies sit at their Rust-core snapshot
      // positions (effect rebuilds on each pull while running). No
      // local integration — gravity lives in core tick_parcels.
      for (const b of simBodies) {
        b.group.position.set(b.x, b.y, b.z);
      }

      if (buoyAnchor) {
        buoyArrow.position.set(buoyAnchor.x, buoyAnchor.y + 0.55, buoyAnchor.z);
        buoyArrow.visible = flagsRef.current.showBuoyancy && buoyAnchor.y < waterY;
      }
      for (const cm of contactMarkers) {
        const body = simBodies.find((b) => b.id === cm.id);
        if (body) {
          const groundY = sampleTerrainHeight(t, body.x, body.z);
          cm.mesh.position.set(body.x, groundY + 0.04, body.z);
          // Contact marker shown only when the core body rests near ground.
          cm.mesh.visible = flagsRef.current.showContacts && body.y <= groundY + 0.65;
        }
      }

      controls.update();
      renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      bodiesRef.current = [];
      for (const b of simBodies) disposeObject3D(b.group);
      terrainGeo.dispose();
      terrainMat.dispose();
      water.geometry.dispose();
      (water.material as THREE.Material).dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, [materialSpecs, world.entities, world.terrain, dropFixture]);

  const activeBodies = world.entities.filter(
    (e) => e.partKind !== 'root' && e.partKind !== 'env' && e.partKind !== 'terrain' && e.partKind !== 'water'
  );

  // Fixtures spawn REAL dynamic parcels in the Rust core (gravity in
  // tick_parcels); the stage renders core snapshot poses only.
  const spawnFixture = async (k: 'coastal' | 'stack' | 'slope') => {
    setDropFixture(k);
    const t = world.terrain;
    const csM = Math.max(1, t.cellSizeM || 1);
    const cx = (t.originX + t.width * 0.45) * csM;
    const cz = (t.originZ + t.depth * 0.49) * csM;
    const groundY = sampleTerrainHeight(t, cx, cz);
    const specs: Record<string, string[]> = {
      coastal: [-2.0, 0, 2.0].map(
        (dx) =>
          `apply_editor_command spawn_entity kind=sphere dynamic=1 name=fixture_coastal x=${(cx + dx).toFixed(1)} y=${(groundY + 4.0).toFixed(1)} z=${cz.toFixed(1)} overlap=1`
      ),
      stack: [0, 1, 2, 3].map(
        (i) =>
          `apply_editor_command spawn_entity kind=box dynamic=1 name=fixture_stack${i} x=${cx.toFixed(1)} y=${(groundY + 2.0 + i * 1.1).toFixed(1)} z=${cz.toFixed(1)} size=0.9,0.9,0.9 overlap=1`
      ),
      slope: [-3.0, -1.0, 1.0, 3.0].map(
        (dx, i) =>
          `apply_editor_command spawn_entity kind=sphere dynamic=1 name=fixture_slope${i} x=${(cx + dx).toFixed(1)} y=${(groundY + 5.5 - i * 0.4).toFixed(1)} z=${cz.toFixed(1)} overlap=1`
      ),
    };
    const res = await runBridgeCommands(specs[k]);
    const ok = res.filter((r) => r.ok).length;
    if (ok > 0) {
      startSim();
      notify(`Spawned ${ok} dynamic fixture bodies in Rust core`, 'success');
    } else {
      notify(`Core refused fixture spawn: ${res[0]?.output ?? 'unknown'}`, 'error');
    }
  };

  const clearFixtures = async () => {
    const ids = world.entities.filter((e) => e.name.startsWith('fixture_')).map((e) => e.id);
    if (!ids.length) {
      notify('No fixture bodies in scene', 'warn');
      return;
    }
    const res = await runBridgeCommands([`apply_editor_command delete_entity id=${ids.join(',')}`]);
    if (res[0]?.ok) notify(`Cleared ${ids.length} fixture bodies from Rust core`, 'success');
    else notify(`Core refused clear: ${res[0]?.output ?? 'unknown'}`, 'error');
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div
        className="flex-1 w-full min-h-0 overflow-hidden"
        style={{ display: 'grid', gridTemplateColumns: `${leftWidth}px 8px 1fr 8px ${rightWidth}px` }}
      >
      {/* Left Dock: Physics Bodies + Chrono Test Fixtures */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-y-auto">
        <section className="flex flex-col border-b border-outline-variant min-h-[120px] max-h-[200px] shrink-0">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between shrink-0">
            <span className="font-title text-title-sm text-on-surface">Physics Bodies</span>
            <span className="font-mono text-mono-sm text-success">{activeBodies.length} Rigid/DEM</span>
          </div>
          <div className="flex-1 overflow-y-auto py-gutter-2xs font-mono text-mono-sm">
            {activeBodies.slice(0, 120).map((b) => (
              <div
                key={b.id}
                onClick={() => selectEntity(b.id)}
                className="flex cursor-pointer items-center justify-between px-gutter-sm py-1 text-on-surface hover:bg-surface-container-high"
              >
                <span className="truncate">{b.name}</span>
                <span className="text-mono-xs text-primary shrink-0">{b.massKg} kg</span>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-col shrink-0">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between shrink-0">
            <span className="font-title text-title-sm text-on-surface">Core Drop Fixtures</span>
            <span className="font-mono text-mono-sm text-on-surface-variant">PLAN §2</span>
          </div>
          <div className="flex-1 overflow-y-auto p-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm">
            {(
              [
                ['coastal', 'buoyancy_flood_drag'],
                ['stack', 'elevated_drop_settle'],
                ['slope', 'shoreline_slope_contact'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => void spawnFixture(k)}
                className={`text-left px-gutter-sm py-gutter-xs rounded-xs ${
                  dropFixture === k
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </section>

        <section className="flex flex-col border-t border-outline-variant">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Native C++ / CUDA Solvers</span>
            <span className="font-mono text-mono-sm text-on-surface-variant">NSC + DEM + SPH</span>
          </div>
          <div className="p-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm">
            <button
              type="button"
              onClick={() => void toggleSolver('chrono')}
              className={`text-left px-gutter-sm py-gutter-xs rounded-xs ${chronoOn ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'}`}
            >
              Chrono NSC Rigid: {chronoOn ? 'ON (stepping in tick)' : 'OFF'}
            </button>
            <div className="flex gap-gutter-2xs">
              <button
                type="button"
                onClick={() => void toggleSolver('dem')}
                className={`flex-1 text-left px-gutter-sm py-gutter-xs rounded-xs ${demOn ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'}`}
              >
                CUDA sm_86 DEM: {demOn ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => void runProbe('dem_probe')}
                className="px-gutter-sm py-gutter-xs rounded-xs border border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
              >
                Probe
              </button>
            </div>
            <button
              type="button"
              onClick={() => void toggleSolver('sph')}
              className={`text-left px-gutter-sm py-gutter-xs rounded-xs ${sphOn ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'}`}
            >
              FSI-SPH CUDA (Safe 0.72m): {sphOn ? 'ON (stepping)' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => void runProbe('chem_probe')}
              className="text-left px-gutter-sm py-gutter-xs rounded-xs border border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
            >
              Cantera 3.2 + Reaktoro 2.13 Probe
            </button>
            <div title={solverStatus} className="h-6 overflow-hidden truncate rounded-xs bg-surface-container-lowest px-gutter-xs py-1 text-mono-xs text-on-surface-variant">{solverStatus}</div>
          </div>
        </section>

        <section className="flex flex-col border-t border-outline-variant">
          <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Layers &amp; Joints</span>
            <span className="font-mono text-mono-sm text-on-surface-variant">collision groups</span>
          </div>
          <div className="p-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm">
            <div className="px-gutter-sm text-on-surface-variant">
              Assign layer to selected body (same-layer bodies don&apos;t collide):
            </div>
            <div className="flex gap-gutter-2xs px-gutter-sm">
              {[0, 1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => void assignLayer(n)}
                  className="px-gutter-sm py-gutter-2xs rounded-xs border border-outline-variant text-on-surface-variant hover:bg-surface-container-high"
                >
                  L{n}
                </button>
              ))}
            </div>
            <div className="px-gutter-sm text-on-surface-variant mt-gutter-2xs">Joint (muscle link) between:</div>
            <div className="flex gap-gutter-2xs px-gutter-sm">
              <select value={jointA} onChange={(e) => setJointA(e.target.value)} className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface">
                <option value="">Body A…</option>
                {world.entities.filter((e) => e.partKind !== 'root' && e.partKind !== 'env').map((e) => (
                  <option key={e.id} value={e.id}>{e.name}</option>
                ))}
              </select>
              <select value={jointB} onChange={(e) => setJointB(e.target.value)} className="min-w-0 flex-1 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface">
                <option value="">Body B…</option>
                {world.entities.filter((e) => e.partKind !== 'root' && e.partKind !== 'env').map((e) => (
                  <option key={e.id} value={e.id}>{e.name}</option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-gutter-2xs px-gutter-sm text-on-surface-variant">
              <span className="w-20 shrink-0">Stiffness {jointStiffness.toFixed(2)}</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={jointStiffness}
                onChange={(e) => setJointStiffness(Number(e.target.value))}
                className="min-w-0 flex-1 accent-primary"
              />
            </label>
            <div className="flex gap-gutter-2xs px-gutter-sm">
              <button type="button" onClick={() => void linkJoint()} className="px-gutter-sm py-gutter-2xs rounded-xs bg-primary-container text-on-primary-container hover:brightness-110">
                Link Joint
              </button>
              <button type="button" onClick={() => void refreshMuscles()} className="px-gutter-sm py-gutter-2xs rounded-xs border border-outline-variant text-on-surface-variant hover:bg-surface-container-high">
                Refresh Joints
              </button>
            </div>
            <div className="px-gutter-sm py-gutter-2xs text-on-surface-variant break-words">{musclesText}</div>
            {musclesText.includes('muscle(s):') &&
              musclesText
                .replace(/^ok:\s*\d+\s*muscle\(s\):\s*/i, '')
                .split('; ')
                .map((seg) => seg.split(':')[0]?.trim())
                .filter((id) => id && /^\d+$/.test(id))
                .map((mid) => (
                  <button
                    key={mid}
                    type="button"
                    onClick={() => void breakMuscle(mid)}
                    className="mx-gutter-sm text-left px-gutter-sm py-gutter-2xs rounded-xs border border-outline-variant text-on-surface-variant hover:bg-surface-container-high"
                  >
                    Break joint #{mid} (stiffness → 0)
                  </button>
                ))}
          </div>
        </section>
      </aside>

      {/* Left Resize Rail */}
      <PanelResizeRail
        width={leftWidth}
        onWidthChange={setLeftWidth}
        minWidth={190}
        maxWidth={400}
        variant="chevron"
      />

      {/* Center: Transport Toolbar + 3D Physics Stage */}
      <main className="bg-surface-container-lowest flex flex-col min-h-0 min-w-0 overflow-hidden">
        <div className="h-8 bg-surface-container-low border-b border-outline-variant px-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0 font-mono text-mono-sm">
          <div className="flex items-center gap-gutter-xs overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => (simState === 'running' ? pauseSim() : startSim())}
              className="whitespace-nowrap px-gutter-sm py-0.5 rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm hover:brightness-110"
            >
              {simState === 'running' ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              onClick={() => stepSimTicks(5)}
              className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-on-surface hover:border-primary"
            >
              +5 Ticks
            </button>
            <button
              type="button"
              onClick={() => void clearFixtures()}
              className="whitespace-nowrap px-gutter-xs py-0.5 rounded-xs bg-surface-container border border-outline-variant text-primary hover:border-primary"
            >
              Clear Fixtures
            </button>
          </div>
          <div className="flex items-center gap-gutter-xs shrink-0">
            <button
              type="button"
              title="Editor overlay estimate from snapshot height — not core contact forces"
              onClick={() => setShowContacts((v) => !v)}
              className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border ${
                showContacts
                  ? 'bg-surface-container-highest border-primary/50 text-on-surface'
                  : 'bg-surface-container border-outline-variant text-on-surface-variant'
              }`}
            >
              Contacts (est.)
            </button>
            <button
              type="button"
              title="Editor overlay estimate from snapshot height vs water level — not core buoyancy forces"
              onClick={() => setShowBuoyancy((v) => !v)}
              className={`whitespace-nowrap px-gutter-xs py-0.5 rounded-xs border ${
                showBuoyancy
                  ? 'bg-surface-container-highest border-primary/50 text-on-surface'
                  : 'bg-surface-container border-outline-variant text-on-surface-variant'
              }`}
            >
              Buoyancy (est.)
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 overflow-hidden">
          <div ref={mountRef} className="w-full h-full" />
          <div className="absolute top-gutter-sm left-gutter-sm pointer-events-none flex items-center gap-gutter-xs font-mono text-mono-sm">
            <span className="px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant text-success">
              {simState.toUpperCase()} · {activeBodies.length} Scene Bodies
            </span>
            <span className="px-gutter-xs py-0.5 rounded-xs bg-surface-container-high/90 border border-outline-variant text-primary">
              Fixture: {dropFixture}
            </span>
          </div>
        </div>
      </main>

      {/* Right Resize Rail */}
      <PanelResizeRail
        width={rightWidth}
        onWidthChange={setRightWidth}
        minWidth={240}
        maxWidth={540}
        invert
        variant="chevron"
      />

      {/* Right Dock: Solver Budget & Conservation Telemetry */}
      <aside className="bg-surface-container-low border-l border-outline-variant flex flex-col min-h-0 overflow-y-auto">
        <div className="p-gutter-sm border-b border-outline-variant bg-surface-container flex items-center justify-between">
          <span className="font-headline text-headline-sm text-on-surface">
            Scene Rigid Coupling
          </span>
          <span className="font-mono text-mono-sm text-primary">RIGID + BUOY</span>
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Solver Telemetry
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs border-b border-outline-variant font-mono text-mono-sm">
          <div className="flex justify-between">
            <span className="text-on-surface-variant">Rigid Backend</span>
            <span className="text-primary">{chronoOn ? 'Project Chrono NSC' : 'Native Rust / Analytic'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-on-surface-variant">Granular Backend</span>
            <span className="text-on-surface">{demBackend}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-on-surface-variant">Fluid SPH</span>
            <span className={sphOn ? 'text-success' : 'text-on-surface-variant'}>{sphOn ? 'CUDA Safe 0.72m ON' : 'CUDA Ready'}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-on-surface-variant shrink-0">Chemistry</span>
            <span className="text-tertiary truncate" title={chemSummary}>Cantera + Reaktoro</span>
          </div>
          <div className="flex justify-between">
            <span className="text-on-surface-variant">DEM Substep</span>
            <span className="text-tertiary tabular-nums">{settings.demStepSize} s</span>
          </div>
          <div className="flex justify-between">
            <span className="text-on-surface-variant">Last Step (ms)</span>
            <span className="text-on-surface tabular-nums">C:{solverMs.chrono.toFixed(1)} D:{solverMs.dem.toFixed(1)} S:{solverMs.sph.toFixed(1)}</span>
          </div>
        </div>

        <div className="px-gutter-sm py-gutter-xs bg-surface-container-high border-b border-outline-variant font-title text-title-sm text-on-surface">
          Conservation &amp; Stability
        </div>
        <div className="p-gutter-sm flex flex-col gap-gutter-xs font-mono text-mono-sm">
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Mass Drift Δm</span>
            <span className="text-success tabular-nums">
              {runtimeMetrics.conservationDeltaKg.toFixed(6)} kg
            </span>
          </div>
          <div className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-1 flex justify-between">
            <span className="text-on-surface-variant">Water Basin Vol</span>
            <span className="text-primary tabular-nums">
              {runtimeMetrics.waterVolumeM3.toFixed(2)} m³
            </span>
          </div>
        </div>
      </aside>
      </div>
    </div>
  );
};

