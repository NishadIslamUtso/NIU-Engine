import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Exact right-handed similarity-conjugation retargeter from Quaternius's
 * CC0 Universal Animation Library (`ual_godot_standard.glb`, 45 usable clips,
 * Y-up / +Z fwd / +X left) onto any rigged villager GLB (Z-up Quaternius or
 * Y-up Mixamo/MetaHuman), preserving height-scaled vertical Hips bounce only
 * (zero XZ root drift so Rust physics remains authoritative).
 */

const UAL_URL = './assets/3d/ual_godot_standard.glb';

const UAL_TO_KEY: Record<string, string> = {
  'DEF-hips': 'hips',
  'DEF-spine.001': 'abdomen',
  'DEF-spine.002': 'spine',
  'DEF-spine.003': 'chest',
  'DEF-neck': 'neck',
  'DEF-head': 'head',
  'DEF-shoulder.L': 'l_shoulder',
  'DEF-shoulder.R': 'r_shoulder',
  'DEF-upper_arm.L': 'l_arm',
  'DEF-upper_arm.R': 'r_arm',
  'DEF-forearm.L': 'l_fore',
  'DEF-forearm.R': 'r_fore',
  'DEF-hand.L': 'l_hand',
  'DEF-hand.R': 'r_hand',
  'DEF-thigh.L': 'l_thigh',
  'DEF-thigh.R': 'r_thigh',
  'DEF-shin.L': 'l_shin',
  'DEF-shin.R': 'r_shin',
  'DEF-foot.L': 'l_foot',
  'DEF-foot.R': 'r_foot',
};

const TARGET_PATTERNS: Record<string, string[]> = {
  hips: ['hips', 'pelvis', 'root'],
  abdomen: ['abdomen', 'spine1', 'spine.001'],
  spine: ['torso', 'spine2', 'spine.002', 'spine'],
  chest: ['chest', 'upperchest', 'spine3', 'spine.003'],
  neck: ['neck'],
  head: ['head', 'neck'],
  l_shoulder: ['shoulder.l', 'leftshoulder', 'clavicle.l'],
  r_shoulder: ['shoulder.r', 'rightshoulder', 'clavicle.r'],
  l_arm: ['upperarm.l', 'upper_arm.l', 'leftarm', 'l_upperarm', 'shoulder.l'],
  r_arm: ['upperarm.r', 'upper_arm.r', 'rightarm', 'r_upperarm', 'shoulder.r'],
  l_fore: ['lowerarm.l', 'forearm.l', 'leftforearm', 'l_forearm'],
  r_fore: ['lowerarm.r', 'forearm.r', 'rightforearm', 'r_forearm'],
  l_hand: ['hand.l', 'lefthand', 'wrist.l'],
  r_hand: ['hand.r', 'righthand', 'wrist.r'],
  l_thigh: ['upperleg.l', 'thigh.l', 'leftupleg', 'l_thigh'],
  r_thigh: ['upperleg.r', 'thigh.r', 'rightupleg', 'r_thigh'],
  l_shin: ['lowerleg.l', 'shin.l', 'calf.l', 'leftleg'],
  r_shin: ['lowerleg.r', 'shin.r', 'calf.r', 'rightleg'],
  l_foot: ['foot.l', 'leftfoot', 'ankle.l'],
  r_foot: ['foot.r', 'rightfoot', 'ankle.r'],
  l_toe: ['foot.l_end', 'toe.l', 'lefttoebase', 'toebase.l'],
  r_toe: ['foot.r_end', 'toe.r', 'righttoebase', 'toebase.r'],
};

export const UAL_ONE_SHOT_CLIPS = new Set([
  'Death01', 'Jump_Start', 'Jump_Land', 'Sitting_Enter', 'Sitting_Exit',
  'Spell_Simple_Enter', 'Spell_Simple_Exit', 'Hit_Chest', 'Hit_Head',
  'Roll', 'Roll_RM', 'Pistol_Reload', 'Pistol_Shoot', 'Punch_Enter',
]);

interface UalSource {
  restRot: Map<string, THREE.Quaternion>;
  globalRestBasis: Map<string, THREE.Matrix3>;
  hipsRestPos: THREE.Vector3;
  hipsH: number;
  bSrc: THREE.Matrix3;
  clips: THREE.AnimationClip[];
  clipNames: string[];
}

let ualPromise: Promise<UalSource | null> | null = null;
let ualCached: UalSource | null = null;
const retargetedCache = new Map<string, THREE.AnimationClip[]>();

function basisFromAxes(left: THREE.Vector3, up: THREE.Vector3, fwd: THREE.Vector3): THREE.Matrix3 {
  const m = new THREE.Matrix3();
  // Column-major in set(): columns are (left, up, fwd)
  m.set(
    left.x, up.x, fwd.x,
    left.y, up.y, fwd.y,
    left.z, up.z, fwd.z
  );
  return m;
}

function mat4ToMat3(m4: THREE.Matrix4): THREE.Matrix3 {
  const e = m4.elements;
  const x = new THREE.Vector3(e[0], e[1], e[2]).normalize();
  const y = new THREE.Vector3(e[4], e[5], e[6]).normalize();
  const z = new THREE.Vector3(e[8], e[9], e[10]).normalize();
  return basisFromAxes(x, y, z);
}

function mat3Mul(a: THREE.Matrix3, b: THREE.Matrix3): THREE.Matrix3 {
  return new THREE.Matrix3().multiplyMatrices(a, b);
}

function mat3FromQuat(q: THREE.Quaternion): THREE.Matrix3 {
  const m4 = new THREE.Matrix4().makeRotationFromQuaternion(q);
  return mat4ToMat3(m4);
}

function quatFromMat3(m3: THREE.Matrix3): THREE.Quaternion {
  const e = m3.elements;
  const x = new THREE.Vector3(e[0], e[1], e[2]).normalize();
  const y = new THREE.Vector3(e[3], e[4], e[5]).normalize();
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  y.crossVectors(z, x).normalize();
  const m4 = new THREE.Matrix4().makeBasis(x, y, z);
  return new THREE.Quaternion().setFromRotationMatrix(m4).normalize();
}

function findSkeletonBones(root: THREE.Object3D): { skel: THREE.Skeleton | null; bones: THREE.Bone[]; skelRoot: THREE.Object3D } {
  let skel: THREE.Skeleton | null = null;
  let skelRoot: THREE.Object3D = root;
  const boneSet = new Set<THREE.Bone>();
  root.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh && sm.skeleton && !skel) {
      skel = sm.skeleton;
      for (const b of sm.skeleton.bones) boneSet.add(b);
    }
    if ((obj as THREE.Bone).isBone) boneSet.add(obj as THREE.Bone);
  });
  const bones = Array.from(boneSet);
  if (bones.length > 0 && bones[0].parent) {
    let p: THREE.Object3D | null = bones[0];
    while (p && p.parent && (p.parent as THREE.Bone).isBone) p = p.parent;
    skelRoot = p.parent ?? root;
  }
  return { skel, bones, skelRoot };
}

function computeLocalRestMatrices(root: THREE.Object3D, bones: THREE.Bone[]): Map<THREE.Bone, THREE.Matrix4> {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const out = new Map<THREE.Bone, THREE.Matrix4>();
  for (const b of bones) {
    out.set(b, new THREE.Matrix4().multiplyMatrices(invRoot, b.matrixWorld));
  }
  return out;
}

function cleanKey(name: string): string {
  return name.replace(/\./g, '');
}

function normBoneName(raw: string): string {
  return raw.toLowerCase().replace(/^.*[:|]/, '').replace(/\./g, '');
}

function sanitizeTrackBone(trackName: string): string {
  const dot = trackName.lastIndexOf('.');
  const bonePart = dot >= 0 ? trackName.slice(0, dot) : trackName;
  const tail = bonePart.includes('/') ? bonePart.slice(bonePart.lastIndexOf('/') + 1) : bonePart;
  return tail.replace(/^.*[:|]/, '');
}

export function getUalCached(): UalSource | null {
  return ualCached;
}

export function ensureUalLoaded(): Promise<UalSource | null> {
  if (ualPromise) return ualPromise;
  const loader = new GLTFLoader();
  ualPromise = new Promise<UalSource | null>((resolve) => {
    loader.load(
      UAL_URL,
      (gltf) => {
        try {
          const root = gltf.scene;
          const { bones, skelRoot } = findSkeletonBones(root);
          const restMats = computeLocalRestMatrices(skelRoot, bones);
          const restRot = new Map<string, THREE.Quaternion>();
          const globalRestBasis = new Map<string, THREE.Matrix3>();
          let hipsRestPos = new THREE.Vector3();
          let hipsH = 0.85;
          let hipsY = 0;
          let footY = 0;
          let hasHips = false;
          let hasFoot = false;

          for (const b of bones) {
            const ck = cleanKey(b.name);
            restRot.set(ck, b.quaternion.clone().normalize());
            const rm = restMats.get(b);
            if (rm) {
              globalRestBasis.set(ck, mat4ToMat3(rm));
              if (ck === 'DEF-hips') {
                hipsRestPos = b.position.clone();
                hipsY = rm.elements[13];
                hasHips = true;
              } else if (ck === 'DEF-footL') {
                footY = rm.elements[13];
                hasFoot = true;
              }
            }
          }
          if (hasHips && hasFoot) {
            hipsH = Math.max(0.1, hipsY - footY);
          }

          const clips = (gltf.animations ?? [])
            .filter((c) => c.name !== 'RESET' && c.name !== 'A_TPose')
            .map((c) => {
              const cleanName = c.name.replace(/_Loop$/i, '');
              if (cleanName === c.name) return c;
              const clone = c.clone();
              clone.name = cleanName;
              return clone;
            });
          const bSrc = basisFromAxes(
            new THREE.Vector3(1, 0, 0),
            new THREE.Vector3(0, 1, 0),
            new THREE.Vector3(0, 0, 1)
          );
          ualCached = {
            restRot,
            globalRestBasis,
            hipsRestPos,
            hipsH,
            bSrc,
            clips,
            clipNames: clips.map((c) => c.name).sort(),
          };
          resolve(ualCached);
        } catch (err) {
          console.warn('[ualRetargeter] Failed to parse UAL GLB:', err);
          resolve(null);
        }
      },
      undefined,
      (err) => {
        console.warn('[ualRetargeter] Failed to load UAL GLB:', err);
        resolve(null);
      }
    );
  });
  return ualPromise;
}

export function getUalClipNames(): string[] {
  return ualCached ? ualCached.clipNames : [];
}

export function retargetUalClipsForRoot(root: THREE.Object3D, cacheKey: string): THREE.AnimationClip[] {
  if (!ualCached) return [];
  const cached = retargetedCache.get(cacheKey);
  if (cached) return cached;

  const { bones, skelRoot } = findSkeletonBones(root);
  if (bones.length < 8) return [];
  const restMats = computeLocalRestMatrices(skelRoot, bones);

  // Exact match pass first, then substring pass (so "foot.l" never grabs "foot.l_end")
  const matchedBone = new Map<string, THREE.Bone>();
  const lowerNames = bones.map((b) => normBoneName(b.name));
  for (const [key, pats] of Object.entries(TARGET_PATTERNS)) {
    let found: THREE.Bone | null = null;
    for (const pat of pats) {
      const pClean = pat.replace(/\./g, '');
      const pFlat = pClean.replace(/_/g, '');
      for (let i = 0; i < bones.length; i++) {
        if (lowerNames[i] === pClean || lowerNames[i].replace(/_/g, '') === pFlat) {
          found = bones[i];
          break;
        }
      }
      if (found) break;
    }
    if (!found) {
      for (const pat of pats) {
        const pClean = pat.replace(/\./g, '');
        for (let i = 0; i < bones.length; i++) {
          if (lowerNames[i].includes(pClean)) {
            found = bones[i];
            break;
          }
        }
        if (found) break;
      }
    }
    if (found) matchedBone.set(key, found);
  }

  const hipsBone = matchedBone.get('hips');
  const headBone = matchedBone.get('head');
  const lArmBone = matchedBone.get('l_arm');
  const rArmBone = matchedBone.get('r_arm');
  const lThighBone = matchedBone.get('l_thigh');
  if (!hipsBone || !lArmBone || !lThighBone) return [];

  const getOrig = (b: THREE.Bone): THREE.Vector3 => {
    const m = restMats.get(b);
    return m ? new THREE.Vector3(m.elements[12], m.elements[13], m.elements[14]) : new THREE.Vector3();
  };

  let rigUp = new THREE.Vector3(0, 1, 0);
  if (headBone) {
    const u = getOrig(headBone).sub(getOrig(hipsBone));
    if (u.lengthSq() > 1e-10) rigUp = u.normalize();
  }
  let rigLeft = new THREE.Vector3(1, 0, 0);
  if (lArmBone && rArmBone) {
    const l = getOrig(lArmBone).sub(getOrig(rArmBone));
    if (l.lengthSq() > 1e-10) rigLeft = l.normalize();
  }
  let rigFwd = new THREE.Vector3(0, 0, 0);
  const lFoot = matchedBone.get('l_foot');
  const lToe = matchedBone.get('l_toe');
  const rFoot = matchedBone.get('r_foot');
  const rToe = matchedBone.get('r_toe');
  if (lFoot && lToe) {
    const f = getOrig(lToe).sub(getOrig(lFoot));
    f.addScaledVector(rigUp, -f.dot(rigUp));
    if (f.lengthSq() > 1e-10) rigFwd = f.normalize();
  } else if (rFoot && rToe) {
    const f = getOrig(rToe).sub(getOrig(rFoot));
    f.addScaledVector(rigUp, -f.dot(rigUp));
    if (f.lengthSq() > 1e-10) rigFwd = f.normalize();
  }
  if (rigFwd.lengthSq() < 0.25) {
    rigFwd = new THREE.Vector3().crossVectors(rigLeft, rigUp).normalize();
    if (rigFwd.lengthSq() < 0.25) rigFwd.set(0, 0, 1);
  }
  const orthLeft = new THREE.Vector3().crossVectors(rigUp, rigFwd).normalize();
  if (orthLeft.dot(rigLeft) < 0) orthLeft.negate();
  rigLeft = orthLeft;

  let bDst = basisFromAxes(rigLeft, rigUp, rigFwd);
  if (bDst.determinant() < 0) {
    rigLeft.negate();
    bDst = basisFromAxes(rigLeft, rigUp, rigFwd);
  }
  const bSrcInv = new THREE.Matrix3().copy(ualCached.bSrc).invert();
  const cMat = mat3Mul(bDst, bSrcInv);
  const cInv = new THREE.Matrix3().copy(cMat).invert();

  // Precompute per-bone conjugation matrices once for all 45 clips
  interface BoneMapEntry {
    targetName: string;
    mLeft: THREE.Matrix3;
    mRight: THREE.Matrix3;
    quRestInv: THREE.Quaternion;
    qtRest: THREE.Quaternion;
  }
  const boneMaps = new Map<string, BoneMapEntry>();
  for (const [uName, tKey] of Object.entries(UAL_TO_KEY)) {
    const uClean = cleanKey(uName);
    const tb = matchedBone.get(tKey);
    const gu = ualCached.globalRestBasis.get(uClean);
    const quRest = ualCached.restRot.get(uClean);
    const tRm = tb ? restMats.get(tb) : undefined;
    if (!tb || !gu || !quRest || !tRm) continue;
    const gt = mat4ToMat3(tRm);
    const gtInv = new THREE.Matrix3().copy(gt).invert();
    const guInv = new THREE.Matrix3().copy(gu).invert();
    boneMaps.set(uClean, {
      targetName: tb.name,
      mLeft: mat3Mul(mat3Mul(gtInv, cMat), gu),
      mRight: mat3Mul(mat3Mul(guInv, cInv), gt),
      quRestInv: quRest.clone().invert(),
      qtRest: tb.quaternion.clone().normalize(),
    });
  }

  // Hips vertical scale ratio (zero XZ root drift)
  const tHipsRestPos = hipsBone.position.clone();
  const hipsParent = hipsBone.parent;
  const parentMat = hipsParent && restMats.has(hipsParent as THREE.Bone)
    ? mat4ToMat3(restMats.get(hipsParent as THREE.Bone)!)
    : new THREE.Matrix3().identity();
  const parentInv = new THREE.Matrix3().copy(parentMat).invert();
  const footRef = lFoot ?? rFoot;
  const tHipsH = footRef
    ? Math.max(0.001, getOrig(hipsBone).sub(getOrig(footRef)).dot(rigUp))
    : 0.85;
  const hRatio = tHipsH / Math.max(ualCached.hipsH, 0.1);

  const outClips: THREE.AnimationClip[] = [];
  const tmpQ = new THREE.Quaternion();
  const tmpDq = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();

  for (const srcClip of ualCached.clips) {
    const tracks: THREE.KeyframeTrack[] = [];
    for (const tr of srcClip.tracks) {
      const bClean = cleanKey(sanitizeTrackBone(tr.name));
      if (tr instanceof THREE.QuaternionKeyframeTrack) {
        const bm = boneMaps.get(bClean);
        if (!bm) continue;
        const times = Float32Array.from(tr.times);
        const vals = new Float32Array(tr.values.length);
        const nKeys = times.length;
        for (let k = 0; k < nKeys; k++) {
          const i4 = k * 4;
          tmpQ.set(tr.values[i4], tr.values[i4 + 1], tr.values[i4 + 2], tr.values[i4 + 3]).normalize();
          tmpDq.copy(bm.quRestInv).multiply(tmpQ).normalize();
          const rDst = mat3Mul(mat3Mul(bm.mLeft, mat3FromQuat(tmpDq)), bm.mRight);
          const qDst = bm.qtRest.clone().multiply(quatFromMat3(rDst)).normalize();
          vals[i4] = qDst.x;
          vals[i4 + 1] = qDst.y;
          vals[i4 + 2] = qDst.z;
          vals[i4 + 3] = qDst.w;
        }
        tracks.push(new THREE.QuaternionKeyframeTrack(`${bm.targetName}.quaternion`, times, vals));
      } else if (tr instanceof THREE.VectorKeyframeTrack && bClean === 'DEF-hips' && tr.name.endsWith('.position')) {
        const times = Float32Array.from(tr.times);
        const vals = new Float32Array(tr.values.length);
        const nKeys = times.length;
        for (let k = 0; k < nKeys; k++) {
          const i3 = k * 3;
          const dy = tr.values[i3 + 1] - ualCached.hipsRestPos.y;
          tmpV.copy(rigUp).multiplyScalar(dy * hRatio).applyMatrix3(parentInv).add(tHipsRestPos);
          vals[i3] = tmpV.x;
          vals[i3 + 1] = tmpV.y;
          vals[i3 + 2] = tmpV.z;
        }
        tracks.push(new THREE.VectorKeyframeTrack(`${hipsBone.name}.position`, times, vals));
      }
    }
    if (tracks.length > 0) {
      outClips.push(new THREE.AnimationClip(srcClip.name, Math.max(0.05, srcClip.duration), tracks));
    }
  }

  retargetedCache.set(cacheKey, outClips);
  return outClips;
}

export function pickUalClipName(speedMps: number, activity: string, availNames: Set<string>): string {
  const pickFirst = (prefs: string[]): string => {
    for (const p of prefs) if (availNames.has(p)) return p;
    return availNames.has('Idle') ? 'Idle' : Array.from(availNames)[0] ?? 'Idle';
  };
  const act = activity.toLowerCase();
  if (speedMps > 4.2) return pickFirst(['Sprint', 'Jog_Fwd', 'Walk']);
  if (speedMps > 2.4) return pickFirst(['Jog_Fwd', 'Sprint', 'Walk']);
  if (speedMps > 0.45) {
    return act.includes('carry') ? pickFirst(['Push', 'Walk']) : pickFirst(['Walk', 'Jog_Fwd']);
  }
  if (act.includes('sleep') || act.includes('rest')) return pickFirst(['Sitting_Idle', 'Idle']);
  if (act.includes('sit')) return pickFirst(['Sitting_Idle', 'Idle']);
  if (act.includes('fight') || act.includes('attack')) return pickFirst(['Sword_Attack', 'Punch_Cross', 'Idle']);
  if (act.includes('cut_wood') || act.includes('chop')) return pickFirst(['Sword_Attack', 'Interact']);
  if (act.includes('farm') || act.includes('harvest') || act.includes('herd')) return pickFirst(['Fixing_Kneeling', 'Interact']);
  if (act.includes('build') || act.includes('work') || act.includes('mine') || act.includes('craft')) return pickFirst(['Interact', 'Fixing_Kneeling']);
  if (act.includes('cook') || act.includes('eat')) return pickFirst(['PickUp_Table', 'Interact']);
  if (act.includes('social') || act.includes('sell') || act.includes('buy') || act.includes('talk') || act.includes('learn') || act.includes('heal')) {
    return pickFirst(['Idle_Talking', 'Idle']);
  }
  return pickFirst(['Idle']);
}
