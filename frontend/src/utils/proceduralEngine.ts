import * as THREE from 'three';
import { EntityNode, TerrainState } from '../types/niu';

/**
 * Shared 4-wave directional Gerstner wave evaluation.
 * Identical wave parameters are injected into the GPU water vertex shader so
 * wooden boats/barges visibly heave, pitch, and roll on the real wave crests.
 */
export interface GerstnerWaveParam {
  dx: number;
  dz: number;
  amp: number;
  wavelength: number;
  speed: number;
  steep: number;
}

export const GERSTNER_WAVES: GerstnerWaveParam[] = [
  { dx: 0.86, dz: 0.51, amp: 0.24, wavelength: 26.0, speed: 1.35, steep: 0.35 },
  { dx: -0.45, dz: 0.89, amp: 0.14, wavelength: 16.5, speed: 1.75, steep: 0.30 },
  { dx: 0.25, dz: -0.97, amp: 0.08, wavelength: 9.2, speed: 2.25, steep: 0.22 },
  { dx: -0.91, dz: -0.41, amp: 0.05, wavelength: 5.4, speed: 2.65, steep: 0.18 },
];

export function evalGerstnerWave(
  x: number,
  z: number,
  timeSec: number
): { y: number; nx: number; ny: number; nz: number } {
  let y = 0;
  let dHdx = 0;
  let dHdz = 0;
  for (let i = 0; i < GERSTNER_WAVES.length; i++) {
    const w = GERSTNER_WAVES[i];
    const k = (Math.PI * 2) / w.wavelength;
    const phase = k * (w.dx * x + w.dz * z) - w.speed * timeSec;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    y += w.amp * s;
    dHdx += w.amp * k * w.dx * c;
    dHdz += w.amp * k * w.dz * c;
  }
  const nx = -dHdx;
  const ny = 1.0;
  const nz = -dHdz;
  const invLen = 1.0 / Math.hypot(nx, ny, nz);
  return { y, nx: nx * invLen, ny: ny * invLen, nz: nz * invLen };
}

/** Generate GLSL chunk matching GERSTNER_WAVES verbatim. */
export function buildGerstnerGlslVertex(): string {
  const lines = GERSTNER_WAVES.map((w) => {
    const k = ((Math.PI * 2) / w.wavelength).toFixed(5);
    const q = (w.steep / ((Math.PI * 2 / w.wavelength) * w.amp * GERSTNER_WAVES.length)).toFixed(4);
    return `{
      float ph = ${k} * (${w.dx.toFixed(3)} * wpG.x + ${w.dz.toFixed(3)} * wpG.z) - ${w.speed.toFixed(3)} * uWaterTime;
      float sG = sin(ph);
      float cG = cos(ph);
      gDisp.x += ${q} * ${(w.amp * w.dx).toFixed(4)} * cG;
      gDisp.z += ${q} * ${(w.amp * w.dz).toFixed(4)} * cG;
      gDisp.y += ${w.amp.toFixed(4)} * sG;
    }`;
  });
  return `
  vec4 wpG4 = modelMatrix * vec4(transformed, 1.0);
  vec3 wpG = wpG4.xyz;
  vec3 gDisp = vec3(0.0);
  ${lines.join('\n  ')}
  // Water mesh is rotated -PI/2 around X, so local Z is world +Y.
  transformed.z += gDisp.y;
  `;
}

// Deterministic fast PRNG for procedural assets
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Merge plain non-indexed or indexed BufferGeometries (pos + normal + uv). */
function mergeSimpleGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of nonIndexed) {
    totalVerts += g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const nor = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  let vOff = 0;
  for (const g of nonIndexed) {
    const p = g.attributes.position;
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      pos[(vOff + i) * 3 + 0] = p.getX(i);
      pos[(vOff + i) * 3 + 1] = p.getY(i);
      pos[(vOff + i) * 3 + 2] = p.getZ(i);
      nor[(vOff + i) * 3 + 0] = n.getX(i);
      nor[(vOff + i) * 3 + 1] = n.getY(i);
      nor[(vOff + i) * 3 + 2] = n.getZ(i);
      uv[(vOff + i) * 2 + 0] = u ? u.getX(i) : 0;
      uv[(vOff + i) * 2 + 1] = u ? u.getY(i) : 0;
    }
    vOff += p.count;
  }
  for (let i = 0; i < nonIndexed.length; i++) {
    if (nonIndexed[i] !== geos[i]) nonIndexed[i].dispose();
    geos[i].dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return merged;
}

/**
 * Real 3D L-System branching tree generator (merged into 2 draw calls:
 * tapered bark trunk/branches + backlit subsurface-scattering foliage clusters).
 */
export function generateLSystemTree(
  seed = 1337,
  iterations = 3,
  heightM = 11.5,
  sunDirUniform?: { value: THREE.Vector3 }
): THREE.Group {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.name = `niu_lsystem_tree_${seed}`;

  // Stochastic L-system string expansion: F -> F[+F][-F][^F]F
  let axiom = 'F';
  const iters = Math.max(1, Math.min(3, iterations));
  for (let it = 0; it < iters; it++) {
    let next = '';
    for (let i = 0; i < axiom.length; i++) {
      const ch = axiom[i];
      if (ch === 'F') {
        const r = rng();
        if (it === 0) next += 'FF[+F&F][-F^F]';
        else if (r < 0.48) next += 'F[+F^L][-F&L]';
        else if (r < 0.82) next += 'F[+F&L][*F^L]';
        else next += 'F[+L][-L]';
      } else {
        next += ch;
      }
    }
    axiom = next;
  }

  const barkGeos: THREE.BufferGeometry[] = [];
  const leafGeos: THREE.BufferGeometry[] = [];

  interface Turtle {
    pos: THREE.Vector3;
    quat: THREE.Quaternion;
    radius: number;
    len: number;
    depth: number;
  }
  const stack: Turtle[] = [];
  const cur: Turtle = {
    pos: new THREE.Vector3(0, 0, 0),
    quat: new THREE.Quaternion(),
    radius: heightM * 0.042,
    len: heightM * 0.16,
    depth: 0,
  };
  const up = new THREE.Vector3(0, 1, 0);
  const qRot = new THREE.Quaternion();
  const vAxis = new THREE.Vector3();

  for (let i = 0; i < axiom.length; i++) {
    const ch = axiom[i];
    if (ch === 'F') {
      const segLen = cur.len * (0.86 + rng() * 0.28);
      const rBot = Math.max(0.04, cur.radius);
      const rTop = Math.max(0.025, cur.radius * 0.72);
      const cyl = new THREE.CylinderGeometry(rTop, rBot, segLen, cur.depth < 2 ? 6 : 5, 1);
      cyl.translate(0, segLen * 0.5, 0);
      cyl.applyQuaternion(cur.quat);
      cyl.translate(cur.pos.x, cur.pos.y, cur.pos.z);
      barkGeos.push(cyl);

      const dir = new THREE.Vector3(0, segLen, 0).applyQuaternion(cur.quat);
      cur.pos.add(dir);
      cur.radius = rTop;
      cur.len *= 0.85;
      // Subtle organic bend
      vAxis.set(rng() - 0.5, 0, rng() - 0.5).normalize();
      qRot.setFromAxisAngle(vAxis, (rng() - 0.5) * 0.18);
      cur.quat.multiply(qRot);
    } else if (ch === 'L') {
      const clusterSize = heightM * (0.095 + rng() * 0.065);
      for (let k = 0; k < 2; k++) {
        const card = new THREE.IcosahedronGeometry(clusterSize * (k === 0 ? 1.0 : 0.74), 0);
        card.scale(1.18, 0.72, 1.06);
        card.rotateX(rng() * Math.PI);
        card.rotateY(rng() * Math.PI);
        card.translate(
          cur.pos.x + (rng() - 0.5) * clusterSize * 1.1,
          cur.pos.y + (rng() - 0.2) * clusterSize * 0.7,
          cur.pos.z + (rng() - 0.5) * clusterSize * 1.1
        );
        leafGeos.push(card);
      }
    } else if (ch === '[') {
      stack.push({
        pos: cur.pos.clone(),
        quat: cur.quat.clone(),
        radius: cur.radius,
        len: cur.len,
        depth: cur.depth,
      });
      cur.depth += 1;
      cur.radius *= 0.76;
      cur.len *= 0.78;
    } else if (ch === ']') {
      const prev = stack.pop();
      if (prev) {
        cur.pos.copy(prev.pos);
        cur.quat.copy(prev.quat);
        cur.radius = prev.radius;
        cur.len = prev.len;
        cur.depth = prev.depth;
      }
    } else if (ch === '+') {
      qRot.setFromAxisAngle(up, 1.05 + (rng() - 0.5) * 0.5);
      cur.quat.multiply(qRot);
      vAxis.set(1, 0, 0);
      qRot.setFromAxisAngle(vAxis, 0.42 + rng() * 0.26);
      cur.quat.multiply(qRot);
    } else if (ch === '-') {
      qRot.setFromAxisAngle(up, -1.15 + (rng() - 0.5) * 0.5);
      cur.quat.multiply(qRot);
      vAxis.set(1, 0, 0);
      qRot.setFromAxisAngle(vAxis, -(0.38 + rng() * 0.26));
      cur.quat.multiply(qRot);
    } else if (ch === '^') {
      vAxis.set(0, 0, 1);
      qRot.setFromAxisAngle(vAxis, 0.36 + rng() * 0.28);
      cur.quat.multiply(qRot);
    } else if (ch === '&') {
      vAxis.set(0, 0, 1);
      qRot.setFromAxisAngle(vAxis, -(0.36 + rng() * 0.28));
      cur.quat.multiply(qRot);
    } else if (ch === '*') {
      qRot.setFromAxisAngle(up, 2.1 + (rng() - 0.5) * 0.4);
      cur.quat.multiply(qRot);
      vAxis.set(1, 0, 0);
      qRot.setFromAxisAngle(vAxis, 0.48 + rng() * 0.2);
      cur.quat.multiply(qRot);
    }
  }

  if (barkGeos.length > 0) {
    const barkGeo = mergeSimpleGeos(barkGeos);
    const barkMat = new THREE.MeshStandardMaterial({
      color: '#5A4331',
      roughness: 0.94,
      metalness: 0.02,
    });
    const barkMesh = new THREE.Mesh(barkGeo, barkMat);
    barkMesh.castShadow = false;
    barkMesh.receiveShadow = true;
    group.add(barkMesh);
  }
  if (leafGeos.length > 0) {
    const leafGeo = mergeSimpleGeos(leafGeos);
    const leafMat = new THREE.MeshStandardMaterial({
      color: '#467036',
      roughness: 0.86,
      metalness: 0.02,
    });
    const sunDir = sunDirUniform ?? { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() };
    leafMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDir = sunDir;
      shader.vertexShader =
        'varying vec3 vSssWP;\n' +
        shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvSssWP = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
      shader.fragmentShader =
        'uniform vec3 uSunDir;\nvarying vec3 vSssWP;\n' +
        shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          [
            '{',
            '  vec3 lV = normalize(cameraPosition - vSssWP);',
            '  float sss = pow(clamp(dot(lV, -normalize(uSunDir)), 0.0, 1.0), 2.5);',
            '  gl_FragColor.rgb += vec3(0.55, 0.78, 0.22) * sss * 0.42;',
            '}',
            '#include <dithering_fragment>',
          ].join('\n')
        );
    };
    leafMat.customProgramCacheKey = () => 'niu-sss-foliage-v18';
    const leafMesh = new THREE.Mesh(leafGeo, leafMat);
    leafMesh.castShadow = false;
    leafMesh.receiveShadow = true;
    group.add(leafMesh);
  }
  return group;
}

/**
 * Volumetric 3D SDF cave generator (mountain rock mass minus winding tunnel
 * with stalactite noise), polygonized via a fast indexed Surface-Nets / Marching-
 * Cubes-style iso-surface builder into a single rocky PBR BufferGeometry.
 */
export function generateMarchingCubesCave(
  widthM = 20,
  heightM = 12,
  depthM = 22,
  seed = 404
): THREE.Mesh {
  const rng = mulberry32(seed);
  const nx = 18;
  const ny = 12;
  const nz = 18;
  const field = new Float32Array(nx * ny * nz);
  const idx = (x: number, y: number, z: number) => (z * ny + y) * nx + x;
  const pOff = rng() * 6.28;

  for (let z = 0; z < nz; z++) {
    const nz0 = (z / (nz - 1)) * 2 - 1;
    for (let y = 0; y < ny; y++) {
      const ny0 = y / (ny - 1);
      for (let x = 0; x < nx; x++) {
        const nx0 = (x / (nx - 1)) * 2 - 1;
        // Solid rocky hill mound
        const dome = Math.sqrt(nx0 * nx0 * 1.15 + (ny0 * 1.08) * (ny0 * 1.08) + nz0 * nz0 * 0.95) - 0.88;
        const crag =
          Math.sin(nx0 * 4.5 + pOff) * Math.cos(nz0 * 4.2 - pOff) * 0.11 +
          Math.sin(ny0 * 6.3 + nx0 * 2.8) * 0.06;
        let sdf = dome + crag; // < 0 = inside solid rock

        // Carve winding cavern tunnel opening facing +Z (towards viewer/mine approach)
        const tunnelX = Math.sin((nz0 + 0.6) * 1.65) * 0.18;
        const tRad = 0.34 - Math.max(0, -nz0) * 0.08 + Math.sin(nz0 * 7.5 + nx0 * 5.2) * 0.04;
        const tDist = Math.hypot((nx0 - tunnelX) * 1.08, (ny0 - 0.24) * 1.18) - tRad;
        if (nz0 > -0.68) {
          sdf = Math.max(sdf, -tDist); // CSG subtraction of tunnel from rock
        }
        // Keep floor sealed nicely
        if (y === 0) sdf = Math.min(sdf, 0.25);
        // Keep outer boundary empty except floor
        if (x === 0 || x === nx - 1 || z === 0 || z === nz - 1 || y === ny - 1) {
          sdf = Math.max(sdf, 0.15);
        }
        field[idx(x, y, z)] = sdf;
      }
    }
  }

  // Dual Surface-Nets iso-surface extraction (manifold quads -> indexed triangles)
  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const positions: number[] = [];
  const indices: number[] = [];
  const sx = widthM / (nx - 1);
  const sy = heightM / (ny - 1);
  const sz = depthM / (nz - 1);
  const corners = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        let mask = 0;
        const vals = [0, 0, 0, 0, 0, 0, 0, 0];
        for (let c = 0; c < 8; c++) {
          const v = field[idx(x + corners[c][0], y + corners[c][1], z + corners[c][2])];
          vals[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let px = 0;
        let py = 0;
        let pz = 0;
        let hits = 0;
        for (const [a, b] of edges) {
          const va = vals[a];
          const vb = vals[b];
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb);
          px += corners[a][0] + t * (corners[b][0] - corners[a][0]);
          py += corners[a][1] + t * (corners[b][1] - corners[a][1]);
          pz += corners[a][2] + t * (corners[b][2] - corners[a][2]);
          hits++;
        }
        if (hits === 0) continue;
        const vId = positions.length / 3;
        cellVert[idx(x, y, z)] = vId;
        positions.push(
          (x + px / hits) * sx - widthM * 0.5,
          (y + py / hits) * sy - 0.6,
          (z + pz / hits) * sz - depthM * 0.5
        );
      }
    }
  }

  const pushQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indices.push(a, b, c, a, c, d);
    } else {
      indices.push(a, c, b, a, d, c);
    }
  };

  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const s0 = field[idx(x, y, z)] < 0;
        if (s0 !== (field[idx(x + 1, y, z)] < 0)) {
          pushQuad(
            cellVert[idx(x, y - 1, z - 1)],
            cellVert[idx(x, y, z - 1)],
            cellVert[idx(x, y, z)],
            cellVert[idx(x, y - 1, z)],
            !s0
          );
        }
        if (s0 !== (field[idx(x, y + 1, z)] < 0)) {
          pushQuad(
            cellVert[idx(x - 1, y, z - 1)],
            cellVert[idx(x - 1, y, z)],
            cellVert[idx(x, y, z)],
            cellVert[idx(x, y, z - 1)],
            !s0
          );
        }
        if (s0 !== (field[idx(x, y, z + 1)] < 0)) {
          pushQuad(
            cellVert[idx(x - 1, y - 1, z)],
            cellVert[idx(x, y - 1, z)],
            cellVert[idx(x, y, z)],
            cellVert[idx(x - 1, y, z)],
            !s0
          );
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  // Add craggy rocky displacement + box-projected UVs + vertex-color cavern AO
  const pAttr = geo.attributes.position as THREE.BufferAttribute;
  const vCols = new Float32Array(pAttr.count * 3);
  const vUvs = new Float32Array(pAttr.count * 2);
  const cTmp = new THREE.Color();
  for (let i = 0; i < pAttr.count; i++) {
    let x = pAttr.getX(i);
    let y = pAttr.getY(i);
    let z = pAttr.getZ(i);
    const j = Math.sin(x * 0.9 + z * 0.7) * 0.55 + Math.cos(y * 1.15 - x * 0.6) * 0.42;
    x += j * 0.45;
    y += Math.sin(z * 1.3 + x * 0.8) * 0.25;
    z += j * 0.35;
    pAttr.setXYZ(i, x, y, z);
    vUvs[i * 2 + 0] = (x + z) * 0.14;
    vUvs[i * 2 + 1] = y * 0.18;
    const hFrac = Math.max(0, Math.min(1, y / Math.max(1, heightM)));
    const innerDist = Math.hypot(x / (widthM * 0.5), (y - heightM * 0.25) / (heightM * 0.5));
    const insideDark = z > -depthM * 0.35 && innerDist < 0.58 ? 0.30 : 1.0;
    const mossMix = hFrac > 0.62 ? (hFrac - 0.62) * 1.7 : 0.0;
    cTmp.setRGB(
      (0.68 + j * 0.08) * insideDark,
      (0.69 + j * 0.08) * insideDark,
      (0.71 + j * 0.07) * insideDark
    );
    if (mossMix > 0) cTmp.lerp(new THREE.Color('#5A7848'), Math.min(0.6, mossMix));
    vCols[i * 3 + 0] = cTmp.r;
    vCols[i * 3 + 1] = cTmp.g;
    vCols[i * 3 + 2] = cTmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(vCols, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(vUvs, 2));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.03,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  // Bind real ambientCG rock PBR maps when available
  const txLoader = new THREE.TextureLoader();
  const loadRock = (url: string, isColor: boolean) => {
    const t = txLoader.load(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  };
  mat.map = loadRock('./assets/textures/rock_diff.jpg', true);
  mat.normalMap = loadRock('./assets/textures/rock_nor.jpg', false);
  mat.normalScale.set(1.4, 1.4);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'niu_mc_cave';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

/**
 * Baked village lightmap + contact AO CanvasTexture (0 dynamic point lights!).
 * RGB = warm golden light pools around lanterns/bonfires/stoves/civic buildings.
 * Alpha = soft dark contact AO under building footprints.
 */
export function bakeVillageLightAndAoMap(
  originX: number,
  originZ: number,
  worldW: number,
  worldD: number,
  entities: EntityNode[]
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  // Start with dark neutral RGB (0 light), alpha 0 (0 AO)
  ctx.clearRect(0, 0, size, size);

  const toPx = (wx: number, wz: number): [number, number] => [
    ((wx - originX) / Math.max(1, worldW)) * size,
    ((wz - originZ) / Math.max(1, worldD)) * size,
  ];

  // Store AO in dedicated offscreen buffer so alpha blends cleanly into texture alpha channel
  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = size;
  aoCanvas.height = size;
  const aoCtx = aoCanvas.getContext('2d')!;
  aoCtx.fillStyle = '#ffffff';
  aoCtx.fillRect(0, 0, size, size);

  for (const e of entities) {
    if (e.partKind !== 'structure' && e.partKind !== 'prop') continue;
    const nm = `${e.name} ${e.sourcePath}`.toLowerCase();
    const [px, pz] = toPx(e.position[0], e.position[2]);
    if (px < -16 || px > size + 16 || pz < -16 || pz > size + 16) continue;

    // Baked contact AO under buildings/stalls
    if (e.partKind === 'structure' && !/lantern|pot|chair|table|bench|fence|bonfire|boat/.test(nm)) {
      const rAo = /hall|courthouse|guild|market|school|inn|barn/.test(nm) ? 9.0 : 5.5;
      const g = aoCtx.createRadialGradient(px, pz, rAo * 0.15, px, pz, rAo);
      g.addColorStop(0, 'rgba(20, 20, 24, 0.58)');
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      aoCtx.fillStyle = g;
      aoCtx.beginPath();
      aoCtx.arc(px, pz, rAo, 0, Math.PI * 2);
      aoCtx.fill();
    }

    // Baked warm light pools around lanterns, bonfires, stoves, smithies, inns, town hall
    const isLight = /lantern|bonfire|hearth|stove|smithy|inn|hall|courthouse|market/.test(nm);
    if (isLight) {
      const rad = /bonfire|hearth/.test(nm) ? 14 : /smithy|hall|courthouse|inn|market/.test(nm) ? 12 : 8.5;
      const alpha = /bonfire|hearth|lantern/.test(nm) ? 0.65 : 0.36;
      const g = ctx.createRadialGradient(px, pz, 0.5, px, pz, rad);
      g.addColorStop(0, `rgba(255, 198, 112, ${alpha})`);
      g.addColorStop(0.55, `rgba(255, 152, 68, ${alpha * 0.42})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, pz, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Pack AO darkness into alpha channel (1.0 = unoccluded, 0.45 = strong contact AO)
  const lightImg = ctx.getImageData(0, 0, size, size);
  const aoImg = aoCtx.getImageData(0, 0, size, size);
  for (let i = 0; i < lightImg.data.length; i += 4) {
    lightImg.data[i + 3] = aoImg.data[i]; // R channel holds AO multiplier 0..255
  }
  ctx.putImageData(lightImg, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Dynamic track deformation buffer (footprints/ruts in mud & snow that refill gradually).
 */
export interface TrackDeformationBuffer {
  texture: THREE.CanvasTexture;
  centerX: number;
  centerZ: number;
  spanM: number;
  stamp: (wx: number, wz: number, radiusM?: number, strength?: number) => void;
  refill: (dtSec: number) => void;
  dispose: () => void;
}

export function createTrackDeformationBuffer(
  centerX: number,
  centerZ: number,
  spanM = 240
): TrackDeformationBuffer {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  let dirty = false;
  let refillAccum = 0;

  return {
    texture,
    centerX,
    centerZ,
    spanM,
    stamp(wx: number, wz: number, radiusM = 1.6, strength = 0.45) {
      const u = (wx - (centerX - spanM * 0.5)) / spanM;
      const v = (wz - (centerZ - spanM * 0.5)) / spanM;
      if (u < 0 || u > 1 || v < 0 || v > 1) return;
      const px = u * size;
      const py = v * size;
      const r = Math.max(1.2, (radiusM / spanM) * size);
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(255,255,255,${Math.min(1, strength)})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
      dirty = true;
    },
    refill(dtSec: number) {
      refillAccum += dtSec;
      if (refillAccum > 0.25) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgba(0,0,0,0.035)';
        ctx.fillRect(0, 0, size, size);
        refillAccum = 0;
        dirty = true;
      }
      if (dirty) {
        texture.needsUpdate = true;
        dirty = false;
      }
    },
    dispose() {
      texture.dispose();
    },
  };
}

/**
 * Voronoi Fracture + 10-frame Hit-Stop + Expanding Shockwave Ring Manager.
 */
interface FractureShard {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  groundY: number;
  age: number;
  maxAge: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

export class VoronoiFractureManager {
  public hitStopFrames = 0;
  private shards: FractureShard[] = [];
  private rings: ShockwaveRing[] = [];
  private ringGeo: THREE.RingGeometry;

  constructor() {
    this.ringGeo = new THREE.RingGeometry(0.6, 1.0, 32);
    this.ringGeo.rotateX(-Math.PI / 2);
  }

  public fractureObject(
    target: THREE.Object3D,
    scene: THREE.Scene,
    groundY: number,
    hideTarget = true
  ): number {
    target.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(target);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    if (size.lengthSq() < 0.01) size.set(1.2, 1.2, 1.2);

    // Sample primary albedo color from target
    let colorHex = 0x8d6c4d;
    target.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.material) {
        const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        if (mat?.color) colorHex = mat.color.getHex();
      }
    });

    if (hideTarget) target.visible = false;

    // 16 Voronoi-faceted shards blasted outward from centroid
    const rng = mulberry32(Math.floor((center.x * 13 + center.z * 31) * 100) + this.shards.length + 7);
    const shardCount = 16;
    const baseMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.84,
      metalness: 0.06,
    });
    for (let i = 0; i < shardCount; i++) {
      const geo = new THREE.DodecahedronGeometry(0.18 + rng() * Math.min(0.45, Math.max(size.x, size.y) * 0.22), 0);
      geo.scale(0.65 + rng() * 0.85, 0.45 + rng() * 0.75, 0.65 + rng() * 0.85);
      const mesh = new THREE.Mesh(geo, baseMat);
      const off = new THREE.Vector3(
        (rng() - 0.5) * size.x * 0.75,
        rng() * size.y * 0.65,
        (rng() - 0.5) * size.z * 0.75
      );
      mesh.position.copy(center).add(off);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      scene.add(mesh);

      const dir = off.clone().normalize();
      if (dir.lengthSq() < 0.01) dir.set(rng() - 0.5, 0.7, rng() - 0.5).normalize();
      const speed = 3.2 + rng() * 5.8;
      this.shards.push({
        mesh,
        vel: new THREE.Vector3(dir.x * speed, 3.8 + rng() * 5.5, dir.z * speed),
        angVel: new THREE.Vector3((rng() - 0.5) * 9, (rng() - 0.5) * 9, (rng() - 0.5) * 9),
        groundY: groundY + 0.14,
        age: 0,
        maxAge: 9.0,
      });
    }

    // Expanding ground shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#FFE09A',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ringMesh = new THREE.Mesh(this.ringGeo, ringMat);
    ringMesh.position.set(center.x, groundY + 0.25, center.z);
    ringMesh.scale.setScalar(0.5);
    scene.add(ringMesh);
    this.rings.push({ mesh: ringMesh, age: 0, maxAge: 0.65 });

    // Trigger 10-frame hit-stop (Ali's Martial Arts reel steps 8-10!)
    this.hitStopFrames = 10;
    return shardCount;
  }

  public update(dtSec: number, scene: THREE.Scene): boolean {
    if (this.hitStopFrames > 0) {
      this.hitStopFrames -= 1;
      // Still expand shockwave slightly during impact freeze
      for (const r of this.rings) {
        r.age += dtSec * 0.35;
        const p = Math.min(1, r.age / r.maxAge);
        r.mesh.scale.setScalar(0.6 + p * 8.5);
        (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.92;
      }
      return true; // Signals active hit-stop freeze
    }

    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.age += dtSec;
      s.vel.y -= 13.5 * dtSec;
      s.mesh.position.addScaledVector(s.vel, dtSec);
      s.mesh.rotation.x += s.angVel.x * dtSec;
      s.mesh.rotation.y += s.angVel.y * dtSec;
      s.mesh.rotation.z += s.angVel.z * dtSec;
      if (s.mesh.position.y < s.groundY) {
        s.mesh.position.y = s.groundY;
        s.vel.y *= -0.34;
        s.vel.x *= 0.68;
        s.vel.z *= 0.68;
        s.angVel.multiplyScalar(0.65);
      }
      if (s.age > s.maxAge) {
        scene.remove(s.mesh);
        s.mesh.geometry.dispose();
        this.shards.splice(i, 1);
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dtSec;
      const p = Math.min(1, r.age / r.maxAge);
      r.mesh.scale.setScalar(0.6 + p * 11.0);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.92;
      if (r.age >= r.maxAge) {
        scene.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
      }
    }
    return false;
  }

  public dispose(scene: THREE.Scene): void {
    for (const s of this.shards) {
      scene.remove(s.mesh);
      s.mesh.geometry.dispose();
    }
    this.shards = [];
    for (const r of this.rings) {
      scene.remove(r.mesh);
      (r.mesh.material as THREE.Material).dispose();
    }
    this.rings = [];
    this.ringGeo.dispose();
  }
}

/**
 * Single-draw-call GPU InstancedMesh of Interior-Mapped Windows on village buildings.
 * Fragment shader ray-intersects a virtual 3D room behind every window quad with
 * view-dependent parallax, warm ceiling lamps, and timber silhouettes.
 */
export function buildInteriorMappedWindows(
  entities: EntityNode[],
  terrain: TerrainState,
  sampleHeight: (t: TerrainState, x: number, z: number) => number,
  nightFactorUniform: { value: number }
): THREE.InstancedMesh {
  const placements: Array<{ x: number; y: number; z: number; ry: number; sx: number; sy: number }> = [];
  for (const e of entities) {
    if (e.partKind !== 'structure') continue;
    const nm = `${e.name} ${e.sourcePath}`.toLowerCase();
    // Mount interior-mapped windows tightly on flat rectangular home/cottage/school/clinic/inn walls
    // (skip `hall.glb` wide timber gables where fixed quads would float past eaves)
    const isMedium = /school|inn|clinic|treasury/.test(nm);
    const isHome = /house|cottage/.test(nm);
    if (!isMedium && !isHome) continue;
    const baseY = terrain.hasTerrain ? sampleHeight(terrain, e.position[0], e.position[2]) : e.position[1];
    const halfD = isMedium ? 3.55 : 2.35;
    const winY = baseY + (isMedium ? 2.6 : 2.05);
    const sx = isMedium ? 0.95 : 0.72;
    const sy = isMedium ? 1.15 : 0.85;
    const offsets = isMedium ? [-1.5, 1.5] : [-0.85, 0.85];
    for (const ox of offsets) {
      placements.push({ x: e.position[0] + ox, y: winY, z: e.position[2] + halfD, ry: 0, sx, sy });
      placements.push({ x: e.position[0] + ox, y: winY, z: e.position[2] - halfD, ry: Math.PI, sx, sy });
    }
  }

  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uNightFactor: nightFactorUniform,
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vViewPos;
      varying vec3 vObjRight;
      varying vec3 vObjUp;
      varying vec3 vObjFwd;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vViewPos = cameraPosition - wp.xyz;
        mat3 im = mat3(modelMatrix * instanceMatrix);
        vObjRight = normalize(im[0]);
        vObjUp = normalize(im[1]);
        vObjFwd = normalize(im[2]);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uNightFactor;
      varying vec2 vUv;
      varying vec3 vViewPos;
      varying vec3 vObjRight;
      varying vec3 vObjUp;
      varying vec3 vObjFwd;
      void main() {
        // Virtual 3D room coordinates behind window quad (-0.5..0.5 XY, depth 0..-1 Z)
        vec3 ro = vec3(vUv * 2.0 - 1.0, 0.0);
        vec3 vd = normalize(-vViewPos);
        vec3 rd = normalize(vec3(dot(vd, vObjRight), dot(vd, vObjUp), -abs(dot(vd, vObjFwd)) - 0.12));
        vec3 inv = 1.0 / (abs(rd) + 0.0001) * sign(rd);
        vec3 tMin = (-1.0 - ro) * inv;
        vec3 tMax = (1.0 - ro) * inv;
        vec3 tFar = max(tMin, tMax);
        float tHit = min(min(tFar.x, tFar.y), (-1.4 - ro.z) / min(-0.001, rd.z));
        vec3 hit = ro + rd * tHit;
        // Room colors: warm timber walls, ceiling lamp pool, darker floor
        float isBack = step(abs(hit.z + 1.4), 0.12);
        float isCeil = step(0.88, hit.y);
        float isFloor = step(hit.y, -0.88);
        vec3 wallCol = mix(vec3(0.42, 0.30, 0.21), vec3(0.56, 0.41, 0.28), isBack);
        vec3 ceilCol = vec3(0.68, 0.56, 0.38);
        vec3 floorCol = vec3(0.16, 0.11, 0.08);
        vec3 col = mix(wallCol, ceilCol, isCeil);
        col = mix(col, floorCol, isFloor);
        float lamp = smoothstep(0.65, 0.0, length(hit.xy - vec2(0.0, 0.58)));
        vec3 glow = vec3(1.0, 0.78, 0.42) * (0.45 + 1.15 * uNightFactor) * (0.35 + 0.9 * lamp);
        col = col * (0.45 + 0.55 * uNightFactor) + glow;
        // Window wooden mullions frame
        float frame = step(0.90, max(abs(ro.x), abs(ro.y))) + step(abs(ro.x), 0.045) + step(abs(ro.y), 0.045);
        col = mix(col, vec3(0.18, 0.13, 0.09), clamp(frame, 0.0, 1.0));
        // Subtle daylight sky Fresnel reflection on glass pane
        float glassRef = pow(clamp(1.0 - abs(dot(normalize(vViewPos), vObjFwd)), 0.0, 1.0), 3.0) * 0.35;
        col = mix(col, vec3(0.68, 0.80, 0.92), glassRef * (1.0 - uNightFactor * 0.5));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => 'niu-interior-windows-v18';
  const count = Math.max(1, placements.length);
  const im = new THREE.InstancedMesh(geo, mat, count);
  im.name = 'niu_interior_windows';
  im.frustumCulled = false;
  im.castShadow = false;
  im.receiveShadow = false;
  const dummy = new THREE.Object3D();
  placements.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.ry, 0);
    dummy.scale.set(p.sx, p.sy, 1);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  });
  im.count = placements.length;
  im.instanceMatrix.needsUpdate = true;
  return im;
}

/**
 * Lightweight additive volumetric Crepuscular God-Rays shafts angled from the active sun.
 */
export function buildCrepuscularGodRays(centerX: number, centerZ: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'niu_god_rays';
  const shaftGeo = new THREE.PlaneGeometry(24, 170);
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#FFE4A8') },
      uOpacity: { value: 0.085 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float side = sin(vUv.x * 3.14159265);
        float lenFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
        float edge = pow(abs(dot(vN, vV)), 0.7);
        float alpha = side * side * lenFade * edge * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  shaftMat.customProgramCacheKey = () => 'niu-god-rays-v18';
  const offsets: Array<[number, number, number]> = [
    [-42, 46, -24],
    [-12, 52, 8],
    [18, 48, -14],
    [48, 50, 12],
    [-6, 56, -42],
  ];
  for (const [ox, oy, oz] of offsets) {
    const m = new THREE.Mesh(shaftGeo, shaftMat);
    m.position.set(centerX + ox, oy, centerZ + oz);
    m.rotation.set(0.28, 0.35, 0.56);
    m.frustumCulled = false;
    group.add(m);
  }
  return group;
}

/**
 * Concentric Geometry Clipmap horizon skirt stretching from 1.2 km to 5.5 km
 * with rolling ridge silhouettes and fog blend so there is never an abrupt edge.
 */
export function buildHorizonClipmapSkirt(
  centerX: number,
  centerZ: number,
  waterLevel: number
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'niu_horizon_clipmap';
  const inner = 590;
  const outer = 2800;
  const geo = new THREE.RingGeometry(inner, outer, 64, 6);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const dist = Math.hypot(x, z);
    const t = Math.max(0, Math.min(1, (dist - inner) / (outer - inner)));
    // South harbor stays low ocean; north/west/east rise into misty foothills
    const southMask = z > 180 ? 0.0 : 1.0;
    const ridge =
      (Math.sin(x * 0.0045) * Math.cos(z * 0.0042) * 0.5 + 0.5) * 95 +
      (Math.sin((x + z) * 0.009) * 0.5 + 0.5) * 42;
    const y = southMask > 0.5 ? waterLevel - 0.8 + t * ridge : waterLevel - 1.2;
    pos.setY(i, y);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: '#5F715D',
    roughness: 0.96,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(centerX, 0, centerZ);
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  group.add(mesh);
  return group;
}
