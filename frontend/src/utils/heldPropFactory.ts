import * as THREE from 'three';

const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.Material>();

function sharedGeo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

function sharedMat(key: string, make: () => THREE.Material): THREE.Material {
  let m = matCache.get(key);
  if (!m) {
    m = make();
    matCache.set(key, m);
  }
  return m;
}

function markShared(obj: THREE.Object3D): THREE.Object3D {
  obj.traverse((o) => {
    o.userData = { ...o.userData, sharedAsset: true };
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = false;
      o.receiveShadow = true;
    }
  });
  return obj;
}

/**
 * Shared-geometry, SI-scaled 3D hand props attached to villager Hand.R sockets.
 * Sizes are calibrated in meters relative to a 1.72 m human hand.
 */
export function buildHeldPropMesh(rawKey: string): THREE.Group | null {
  const key = (rawKey || '').trim().toLowerCase();
  if (!key) return null;

  const root = new THREE.Group();
  root.name = `held_prop_${key}`;
  root.userData.heldPropKey = key;

  const woodMat = sharedMat('wood', () => new THREE.MeshStandardMaterial({ color: '#6E4C2E', roughness: 0.85, metalness: 0.02 }));
  const barkMat = sharedMat('bark', () => new THREE.MeshStandardMaterial({ color: '#533A25', roughness: 0.94, metalness: 0.0 }));
  const ironMat = sharedMat('iron', () => new THREE.MeshStandardMaterial({ color: '#5B6470', roughness: 0.42, metalness: 0.82 }));
  const brassMat = sharedMat('brass', () => new THREE.MeshStandardMaterial({ color: '#B89146', roughness: 0.35, metalness: 0.85 }));
  const leatherMat = sharedMat('leather', () => new THREE.MeshStandardMaterial({ color: '#6B4226', roughness: 0.78, metalness: 0.04 }));
  const sackMat = sharedMat('sack', () => new THREE.MeshStandardMaterial({ color: '#A58E65', roughness: 0.92, metalness: 0.0 }));
  const breadMat = sharedMat('bread', () => new THREE.MeshStandardMaterial({ color: '#C88D44', roughness: 0.82, metalness: 0.0 }));
  const pageMat = sharedMat('page', () => new THREE.MeshStandardMaterial({ color: '#EAE1C8', roughness: 0.9, metalness: 0.0 }));
  const herbMat = sharedMat('herb', () => new THREE.MeshStandardMaterial({ color: '#4B823B', roughness: 0.86, metalness: 0.0 }));
  const glowMat = sharedMat('glow', () => new THREE.MeshBasicMaterial({ color: '#FFD67A' }));

  if (key === 'axe') {
    const handle = new THREE.Mesh(sharedGeo('axe_h', () => new THREE.CylinderGeometry(0.026, 0.031, 0.78, 6)), woodMat);
    handle.position.set(0, 0.28, 0);
    const blade = new THREE.Mesh(sharedGeo('axe_b', () => new THREE.BoxGeometry(0.22, 0.17, 0.038)), ironMat);
    blade.position.set(0.09, 0.58, 0);
    root.add(handle, blade);
  } else if (key === 'hammer') {
    const handle = new THREE.Mesh(sharedGeo('ham_h', () => new THREE.CylinderGeometry(0.024, 0.028, 0.52, 6)), woodMat);
    handle.position.set(0, 0.20, 0);
    const head = new THREE.Mesh(sharedGeo('ham_hd', () => new THREE.BoxGeometry(0.20, 0.10, 0.10)), ironMat);
    head.position.set(0, 0.42, 0);
    root.add(handle, head);
  } else if (key === 'hoe') {
    const handle = new THREE.Mesh(sharedGeo('hoe_h', () => new THREE.CylinderGeometry(0.024, 0.027, 1.32, 6)), woodMat);
    handle.position.set(0, 0.44, 0);
    const blade = new THREE.Mesh(sharedGeo('hoe_b', () => new THREE.BoxGeometry(0.22, 0.03, 0.15)), ironMat);
    blade.position.set(0, 1.05, 0.09);
    blade.rotation.x = 0.55;
    root.add(handle, blade);
  } else if (key === 'wood_log') {
    const log1 = new THREE.Mesh(sharedGeo('log', () => new THREE.CylinderGeometry(0.095, 0.108, 0.80, 7)), barkMat);
    log1.rotation.z = Math.PI / 2;
    log1.position.set(0, 0.06, 0.12);
    const log2 = new THREE.Mesh(sharedGeo('log', () => new THREE.CylinderGeometry(0.095, 0.108, 0.80, 7)), barkMat);
    log2.rotation.z = Math.PI / 2;
    log2.position.set(0, 0.20, 0.10);
    root.add(log1, log2);
  } else if (key === 'bread') {
    const loaf = new THREE.Mesh(sharedGeo('bread', () => new THREE.SphereGeometry(0.13, 8, 6)), breadMat);
    loaf.scale.set(1.45, 0.78, 1.0);
    loaf.position.set(0, 0.05, 0.08);
    root.add(loaf);
  } else if (key === 'pot') {
    const body = new THREE.Mesh(sharedGeo('pot', () => new THREE.CylinderGeometry(0.15, 0.125, 0.21, 8)), ironMat);
    body.position.set(0, -0.02, 0.09);
    const rim = new THREE.Mesh(sharedGeo('pot_r', () => new THREE.TorusGeometry(0.15, 0.018, 5, 10)), ironMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(0, 0.085, 0.09);
    root.add(body, rim);
  } else if (key === 'bag' || key === 'sack') {
    const isSack = key === 'sack';
    const body = new THREE.Mesh(
      sharedGeo(isSack ? 'sack' : 'bag', () => new THREE.SphereGeometry(isSack ? 0.22 : 0.16, 8, 6)),
      isSack ? sackMat : leatherMat
    );
    body.scale.set(0.95, 1.25, 0.75);
    body.position.set(0, -0.15, 0.04);
    const strap = new THREE.Mesh(sharedGeo('bag_s', () => new THREE.BoxGeometry(0.07, 0.14, 0.035)), brassMat);
    strap.position.set(0, 0.02, 0.03);
    root.add(body, strap);
  } else if (key === 'book') {
    const cover = new THREE.Mesh(sharedGeo('book_c', () => new THREE.BoxGeometry(0.21, 0.28, 0.055)), leatherMat);
    cover.position.set(0.05, 0.08, 0.09);
    cover.rotation.x = -0.35;
    const pages = new THREE.Mesh(sharedGeo('book_p', () => new THREE.BoxGeometry(0.19, 0.26, 0.044)), pageMat);
    pages.position.set(0.056, 0.08, 0.09);
    pages.rotation.x = -0.35;
    root.add(cover, pages);
  } else if (key === 'spear') {
    const shaft = new THREE.Mesh(sharedGeo('sp_s', () => new THREE.CylinderGeometry(0.022, 0.025, 2.05, 6)), woodMat);
    shaft.position.set(0, 0.56, 0);
    const tip = new THREE.Mesh(sharedGeo('sp_t', () => new THREE.ConeGeometry(0.052, 0.27, 4)), ironMat);
    tip.position.set(0, 1.66, 0);
    root.add(shaft, tip);
  } else if (key === 'lantern') {
    const hang = new THREE.Group();
    hang.name = 'lantern_jiggle_pivot';
    const cap = new THREE.Mesh(sharedGeo('lan_cap', () => new THREE.ConeGeometry(0.105, 0.08, 6)), ironMat);
    cap.position.set(0, -0.06, 0);
    const core = new THREE.Mesh(sharedGeo('lan_core', () => new THREE.CylinderGeometry(0.075, 0.068, 0.16, 6)), glowMat);
    core.position.set(0, -0.17, 0);
    const base = new THREE.Mesh(sharedGeo('lan_base', () => new THREE.CylinderGeometry(0.095, 0.10, 0.036, 6)), ironMat);
    base.position.set(0, -0.26, 0);
    hang.add(cap, core, base);
    root.add(hang);
  } else if (key === 'herb_pouch') {
    const pouch = new THREE.Mesh(sharedGeo('herb_b', () => new THREE.DodecahedronGeometry(0.13, 0)), herbMat);
    pouch.scale.set(1.0, 1.25, 0.88);
    pouch.position.set(0, -0.08, 0.05);
    root.add(pouch);
  } else if (key === 'rod') {
    const pole = new THREE.Mesh(sharedGeo('rod_p', () => new THREE.CylinderGeometry(0.011, 0.022, 2.2, 5)), woodMat);
    pole.position.set(0, 0.80, 0.36);
    pole.rotation.x = 0.52;
    root.add(pole);
  } else {
    return null;
  }

  return markShared(root) as THREE.Group;
}
