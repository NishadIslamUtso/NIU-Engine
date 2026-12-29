import * as THREE from 'three';

export type ClothPinMode = 'topEdge' | 'topCorners' | 'leftEdge' | 'center';

export interface ClothConfig {
  cols: number;
  rows: number;
  widthM: number;
  heightM: number;
  stiffness: number;
  bendStiffness: number;
  damping: number;
  gravity: number;
  windScale: number;
  pinMode: ClothPinMode;
  iterations?: number;
  collider?: { center: [number, number, number]; radius: number } | null;
}

export interface ClothRuntimeParams {
  stiffness: number;
  damping: number;
  windScale: number;
  gravity: number;
  preset: string;
}

const DEFAULT_RUNTIME: ClothRuntimeParams = {
  stiffness: 0.78,
  damping: 0.035,
  windScale: 1.0,
  gravity: -9.81,
  preset: 'banner',
};

let sharedClothParams: ClothRuntimeParams = { ...DEFAULT_RUNTIME };

export function getSharedClothParams(): ClothRuntimeParams {
  return sharedClothParams;
}

export function setSharedClothParams(patch: Partial<ClothRuntimeParams>): ClothRuntimeParams {
  sharedClothParams = { ...sharedClothParams, ...patch };
  window.dispatchEvent(new CustomEvent('niu-cloth-params', { detail: { ...sharedClothParams } }));
  return sharedClothParams;
}

interface Constraint {
  a: number;
  b: number;
  rest: number;
  stiffMul: number;
}

/**
 * Allocation-free 3D Position-Based Dynamics (PBD) Verlet cloth solver.
 * Includes structural, shear, and 2-hop bending constraints, per-triangle
 * aerodynamic wind pressure, spatial turbulence gusts, and sphere/floor collisions.
 */
export class ClothPatchSim {
  readonly cols: number;
  readonly rows: number;
  readonly count: number;
  readonly pos: Float32Array;
  readonly prevPos: Float32Array;
  readonly invMass: Float32Array;
  readonly normalAccum: Float32Array;
  readonly constraints: Constraint[] = [];
  config: ClothConfig;
  private seed: number;

  constructor(config: ClothConfig, seed = 1) {
    this.config = { ...config };
    this.cols = Math.max(3, Math.floor(config.cols));
    this.rows = Math.max(3, Math.floor(config.rows));
    this.count = this.cols * this.rows;
    this.pos = new Float32Array(this.count * 3);
    this.prevPos = new Float32Array(this.count * 3);
    this.invMass = new Float32Array(this.count);
    this.normalAccum = new Float32Array(this.count * 3);
    this.seed = seed;
    this.reset();
  }

  private idx(c: number, r: number): number {
    return r * this.cols + c;
  }

  reset(): void {
    const { widthM, heightM, pinMode } = this.config;
    const dx = widthM / (this.cols - 1);
    const dy = heightM / (this.rows - 1);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = this.idx(c, r);
        const i3 = i * 3;
        let x = 0;
        let y = 0;
        let z = 0;
        if (pinMode === 'leftEdge') {
          x = c * dx;
          y = -r * dy;
          z = Math.sin(c * 0.45 + this.seed) * 0.03;
        } else if (pinMode === 'topCorners') {
          x = (c - (this.cols - 1) * 0.5) * dx;
          y = -Math.sin((c / (this.cols - 1)) * Math.PI) * 0.08;
          z = (r - (this.rows - 1) * 0.5) * dy;
        } else {
          x = (c - (this.cols - 1) * 0.5) * dx;
          y = -r * dy;
          z = Math.sin((c + r) * 0.35 + this.seed) * 0.025;
        }
        this.pos[i3] = x;
        this.pos[i3 + 1] = y;
        this.pos[i3 + 2] = z;
        this.prevPos[i3] = x;
        this.prevPos[i3 + 1] = y;
        this.prevPos[i3 + 2] = z;

        let pinned = false;
        if (pinMode === 'topEdge' && r === 0) pinned = true;
        else if (pinMode === 'leftEdge' && c === 0) pinned = true;
        else if (pinMode === 'topCorners' && (r === 0 || r === this.rows - 1) && (c === 0 || c === this.cols - 1)) pinned = true;
        else if (pinMode === 'center' && Math.abs(c - (this.cols - 1) * 0.5) < 0.8 && r === 0) pinned = true;
        this.invMass[i] = pinned ? 0 : 1;
      }
    }

    this.constraints.length = 0;
    const addC = (a: number, b: number, stiffMul: number) => {
      const a3 = a * 3;
      const b3 = b * 3;
      const rest = Math.hypot(
        this.pos[b3] - this.pos[a3],
        this.pos[b3 + 1] - this.pos[a3 + 1],
        this.pos[b3 + 2] - this.pos[a3 + 2]
      );
      if (rest > 1e-5) this.constraints.push({ a, b, rest, stiffMul });
    };

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = this.idx(c, r);
        // Structural constraints
        if (c + 1 < this.cols) addC(i, this.idx(c + 1, r), 1.0);
        if (r + 1 < this.rows) addC(i, this.idx(c, r + 1), 1.0);
        // Shear constraints
        if (c + 1 < this.cols && r + 1 < this.rows) {
          addC(i, this.idx(c + 1, r + 1), 0.72);
          addC(this.idx(c + 1, r), this.idx(c, r + 1), 0.72);
        }
        // 2-hop Bending constraints (prevents flat paper collapse, yields realistic folds)
        if (c + 2 < this.cols) addC(i, this.idx(c + 2, r), this.config.bendStiffness);
        if (r + 2 < this.rows) addC(i, this.idx(c, r + 2), this.config.bendStiffness);
      }
    }
  }

  applyImpulse(ix: number, iy: number, iz: number): void {
    for (let i = 0; i < this.count; i++) {
      if (this.invMass[i] === 0) continue;
      const i3 = i * 3;
      this.prevPos[i3] -= ix * 0.016;
      this.prevPos[i3 + 1] -= iy * 0.016;
      this.prevPos[i3 + 2] -= iz * 0.016;
    }
  }

  /** Find closest unpinned vertex to local point (for interactive 3D grabbing). */
  pickVertex(lx: number, ly: number, lz: number, maxDist = 0.65): number {
    let best = -1;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < this.count; i++) {
      if (this.invMass[i] === 0) continue;
      const i3 = i * 3;
      const dx = this.pos[i3] - lx;
      const dy = this.pos[i3 + 1] - ly;
      const dz = this.pos[i3 + 2] - lz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
    }
    return best;
  }

  step(
    dtSec: number,
    windVec: [number, number, number],
    timeSec: number,
    grabIdx = -1,
    grabPos?: [number, number, number]
  ): { maxDisp: number; maxStrain: number } {
    const dt = Math.min(0.025, Math.max(0.004, dtSec));
    const dt2 = dt * dt;
    const damp = Math.max(0.004, Math.min(0.25, this.config.damping));
    const velKeep = 1.0 - damp;
    const grav = this.config.gravity;
    const wScale = this.config.windScale;
    const baseStiff = Math.max(0.1, Math.min(1.0, this.config.stiffness));
    const iters = this.config.iterations ?? 4;

    // 1. Estimate local vertex normals for real aerodynamic billow pressure
    const na = this.normalAccum;
    na.fill(0);
    for (let r = 0; r < this.rows - 1; r++) {
      for (let c = 0; c < this.cols - 1; c++) {
        const i0 = this.idx(c, r) * 3;
        const i1 = this.idx(c + 1, r) * 3;
        const i2 = this.idx(c, r + 1) * 3;
        const ex = this.pos[i1] - this.pos[i0];
        const ey = this.pos[i1 + 1] - this.pos[i0 + 1];
        const ez = this.pos[i1 + 2] - this.pos[i0 + 2];
        const fx = this.pos[i2] - this.pos[i0];
        const fy = this.pos[i2 + 1] - this.pos[i0 + 1];
        const fz = this.pos[i2 + 2] - this.pos[i0 + 2];
        const nx = ey * fz - ez * fy;
        const ny = ez * fx - ex * fz;
        const nz = ex * fy - ey * fx;
        na[i0] += nx; na[i0 + 1] += ny; na[i0 + 2] += nz;
        na[i1] += nx; na[i1 + 1] += ny; na[i1 + 2] += nz;
        na[i2] += nx; na[i2 + 1] += ny; na[i2 + 2] += nz;
      }
    }

    // 2. Verlet integration with turbulent gusts + aerodynamic pressure
    const gust = 0.72 + 0.42 * Math.sin(timeSec * 1.35 + this.seed) + 0.24 * Math.cos(timeSec * 2.7 + this.seed * 1.9);
    const wxBase = windVec[0] * wScale * gust;
    const wyBase = windVec[1] * wScale * gust;
    const wzBase = windVec[2] * wScale * gust;
    let maxDisp = 0;

    for (let i = 0; i < this.count; i++) {
      if (this.invMass[i] === 0) continue;
      const i3 = i * 3;
      if (i === grabIdx && grabPos) {
        this.prevPos[i3] = this.pos[i3];
        this.prevPos[i3 + 1] = this.pos[i3 + 1];
        this.prevPos[i3 + 2] = this.pos[i3 + 2];
        this.pos[i3] = grabPos[0];
        this.pos[i3 + 1] = grabPos[1];
        this.pos[i3 + 2] = grabPos[2];
        continue;
      }
      const px = this.pos[i3];
      const py = this.pos[i3 + 1];
      const pz = this.pos[i3 + 2];
      const vx = (px - this.prevPos[i3]) * velKeep;
      const vy = (py - this.prevPos[i3 + 1]) * velKeep;
      const vz = (pz - this.prevPos[i3 + 2]) * velKeep;

      const nLen = Math.hypot(na[i3], na[i3 + 1], na[i3 + 2]) || 1;
      const nx = na[i3] / nLen;
      const ny = na[i3 + 1] / nLen;
      const nz = na[i3 + 2] / nLen;

      // Local fluttering eddy around cloth surface
      const eddy = Math.sin(timeSec * 5.2 + px * 2.4 + py * 1.9 + this.seed) * 0.45 * wScale;
      const lwX = wxBase + eddy * 0.4;
      const lwY = wyBase + Math.cos(timeSec * 4.1 + pz * 3.1) * 0.22 * wScale;
      const lwZ = wzBase + eddy;
      const pressure = lwX * nx + lwY * ny + lwZ * nz;

      const ax = nx * pressure * 1.6 + lwX * 0.55;
      const ay = grav + ny * pressure * 0.8 + lwY * 0.3;
      const az = nz * pressure * 1.6 + lwZ * 0.55;

      this.prevPos[i3] = px;
      this.prevPos[i3 + 1] = py;
      this.prevPos[i3 + 2] = pz;
      this.pos[i3] = px + vx + ax * dt2;
      this.pos[i3 + 1] = py + vy + ay * dt2;
      this.pos[i3 + 2] = pz + vz + az * dt2;
    }

    // 3. PBD distance + shear + bend constraint projection iterations
    let maxStrain = 0;
    const col = this.config.collider;
    const floorY = -Math.max(this.config.heightM * 1.45, 2.2);
    for (let it = 0; it < iters; it++) {
      for (let k = 0; k < this.constraints.length; k++) {
        const c = this.constraints[k];
        const w1 = this.invMass[c.a];
        const w2 = this.invMass[c.b];
        const wSum = w1 + w2;
        if (wSum === 0) continue;
        const a3 = c.a * 3;
        const b3 = c.b * 3;
        const dx = this.pos[b3] - this.pos[a3];
        const dy = this.pos[b3 + 1] - this.pos[a3 + 1];
        const dz = this.pos[b3 + 2] - this.pos[a3 + 2];
        const len = Math.hypot(dx, dy, dz) || 1e-6;
        const diff = (len - c.rest) / len;
        if (it === iters - 1) {
          const s = Math.abs(len / c.rest - 1);
          if (s > maxStrain) maxStrain = s;
        }
        const alpha = baseStiff * c.stiffMul;
        const corrX = dx * diff * alpha / wSum;
        const corrY = dy * diff * alpha / wSum;
        const corrZ = dz * diff * alpha / wSum;
        if (w1 > 0 && c.a !== grabIdx) {
          this.pos[a3] += corrX * w1;
          this.pos[a3 + 1] += corrY * w1;
          this.pos[a3 + 2] += corrZ * w1;
        }
        if (w2 > 0 && c.b !== grabIdx) {
          this.pos[b3] -= corrX * w2;
          this.pos[b3 + 1] -= corrY * w2;
          this.pos[b3 + 2] -= corrZ * w2;
        }
      }

      // Sphere collider + floor contact
      for (let i = 0; i < this.count; i++) {
        if (this.invMass[i] === 0) continue;
        const i3 = i * 3;
        if (col) {
          const cx = this.pos[i3] - col.center[0];
          const cy = this.pos[i3 + 1] - col.center[1];
          const cz = this.pos[i3 + 2] - col.center[2];
          const d = Math.hypot(cx, cy, cz) || 1e-5;
          const minR = col.radius + 0.035;
          if (d < minR) {
            const s = minR / d;
            this.pos[i3] = col.center[0] + cx * s;
            this.pos[i3 + 1] = col.center[1] + cy * s;
            this.pos[i3 + 2] = col.center[2] + cz * s;
          }
        }
        if (this.pos[i3 + 1] < floorY) {
          this.pos[i3 + 1] = floorY;
          // Mild ground friction
          this.prevPos[i3] = this.prevPos[i3] * 0.25 + this.pos[i3] * 0.75;
          this.prevPos[i3 + 2] = this.prevPos[i3 + 2] * 0.25 + this.pos[i3 + 2] * 0.75;
        }
      }
    }

    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const d = Math.abs(this.pos[i3 + 2]) + Math.abs(this.pos[i3] - (this.config.pinMode === 'leftEdge' ? (i % this.cols) * (this.config.widthM / (this.cols - 1)) : 0));
      if (d > maxDisp) maxDisp = d;
    }
    return { maxDisp, maxStrain };
  }

  buildGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    const uvs = new Float32Array(this.count * 2);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = this.idx(c, r);
        uvs[i * 2] = c / (this.cols - 1);
        uvs[i * 2 + 1] = 1 - r / (this.rows - 1);
      }
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    const indices: number[] = [];
    for (let r = 0; r < this.rows - 1; r++) {
      for (let c = 0; c < this.cols - 1; c++) {
        const a = this.idx(c, r);
        const b = this.idx(c + 1, r);
        const d = this.idx(c, r + 1);
        const e = this.idx(c + 1, r + 1);
        indices.push(a, d, b, b, d, e);
      }
    }
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  writeToGeometry(geo: THREE.BufferGeometry): void {
    const attr = geo.attributes.position as THREE.BufferAttribute;
    (attr.array as Float32Array).set(this.pos);
    attr.needsUpdate = true;
    geo.computeVertexNormals();
  }
}

/**
 * Lightweight 3D damped pendulum/jiggle solver for carried villager lanterns & pouches.
 */
export class JiggleBodySim {
  angleX = 0;
  angleZ = 0;
  velX = 0;
  velZ = 0;
  prevSpeed = 0;

  step(dtSec: number, speedMps: number, timeSec: number, seed: number, stiffness = 28, damping = 4.2): void {
    const dt = Math.min(0.04, Math.max(0.004, dtSec));
    const accel = (speedMps - this.prevSpeed) / dt;
    this.prevSpeed = speedMps;
    const driveX = Math.max(-6, Math.min(6, -accel * 0.14 + Math.sin(timeSec * 3.8 + seed) * (0.28 + speedMps * 0.18)));
    const driveZ = Math.sin(timeSec * 2.1 + seed * 1.7) * (0.16 + speedMps * 0.08);
    this.velX += (-stiffness * this.angleX - damping * this.velX + driveX) * dt;
    this.velZ += (-stiffness * this.angleZ - damping * this.velZ + driveZ) * dt;
    this.angleX = Math.max(-0.55, Math.min(0.55, this.angleX + this.velX * dt));
    this.angleZ = Math.max(-0.45, Math.min(0.45, this.angleZ + this.velZ * dt));
  }
}
