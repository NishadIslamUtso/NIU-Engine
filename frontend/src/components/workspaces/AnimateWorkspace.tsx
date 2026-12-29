// @ts-nocheck
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { AnimTransition, RigBone, RigState, RigTrack, AnimLayer, BlendTreeNode } from '../../types/niu';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { unzipSync } from 'fflate';
import { evaluateBlendTree, composeLayers, BUILTIN_PARAMS } from '../../utils/blendTree';
import { solveFABRIK, createIKTargetsFromGoals } from '../../utils/fabrikIK';
import { parseBVH, loadBVHClip } from '../../utils/bvhImporter';
import { retargetClip, createRetargetProfile } from '../../utils/retargeting';
import { createTimelineState, addAnimationClip, getActiveClips, getBlendedTracks, TimelineState, TimelineClip } from '../../utils/timeline';
import { PanelResizeRail } from '../ui/PanelResizeRail';
import {
  CREATURE_CLIPS,
  CREATURE_SKELETONS,
  SKELETON_LABELS,
  SKELETON_MUSCLES,
  detectSkeletonType,
} from '../../utils/skeletonPresets';
import { SkeletonType } from '../../types/niu';
import { ensureUalLoaded, getUalClipNames } from '../../utils/ualRetargeter';

const TISSUE_OPTIONS: Array<{
  id: RigState['softTissuePreset'];
  label: string;
  rigidity: number;
  damping: number;
  mass: number;
  squash: number;
}> = [
  { id: 'adipose', label: 'Adipose / Fat (Soft)', rigidity: 0.22, damping: 0.25, mass: 2.1, squash: 0.8 },
  { id: 'muscle', label: 'Muscle Belly (Medium)', rigidity: 0.55, damping: 0.35, mass: 3.4, squash: 0.45 },
  { id: 'tendon', label: 'Tendon / Cartilage (Firm)', rigidity: 0.85, damping: 0.65, mass: 1.1, squash: 0.15 },
  { id: 'pouch', label: 'Leather Pouch (Pendulum)', rigidity: 0.12, damping: 0.15, mass: 1.8, squash: 0.65 },
  { id: 'cloth', label: 'Woven Cloak / Cloth', rigidity: 0.3, damping: 0.4, mass: 0.6, squash: 0.72 },
  { id: 'rigid', label: 'Disabled (Rigid)', rigidity: 1.0, damping: 1.0, mass: 0.2, squash: 0.0 },
];

/** Kimodo SOMA77 skeleton order (kimodo.skeleton.definitions.SOMASkeleton77, via AF kimodo_retarget.py). */
const SOMA77 = [
  'Hips', 'Spine1', 'Spine2', 'Chest', 'Neck1', 'Neck2', 'Head', 'HeadEnd', 'Jaw',
  'LeftEye', 'RightEye', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'LeftHandThumb1', 'LeftHandThumb2', 'LeftHandThumb3', 'LeftHandThumbEnd',
  'LeftHandIndex1', 'LeftHandIndex2', 'LeftHandIndex3', 'LeftHandIndex4', 'LeftHandIndexEnd',
  'LeftHandMiddle1', 'LeftHandMiddle2', 'LeftHandMiddle3', 'LeftHandMiddle4', 'LeftHandMiddleEnd',
  'LeftHandRing1', 'LeftHandRing2', 'LeftHandRing3', 'LeftHandRing4', 'LeftHandRingEnd',
  'LeftHandPinky1', 'LeftHandPinky2', 'LeftHandPinky3', 'LeftHandPinky4', 'LeftHandPinkyEnd',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'RightHandThumb1', 'RightHandThumb2', 'RightHandThumb3', 'RightHandThumbEnd',
  'RightHandIndex1', 'RightHandIndex2', 'RightHandIndex3', 'RightHandIndex4', 'RightHandIndexEnd',
  'RightHandMiddle1', 'RightHandMiddle2', 'RightHandMiddle3', 'RightHandMiddle4', 'RightHandMiddleEnd',
  'RightHandRing1', 'RightHandRing2', 'RightHandRing3', 'RightHandRing4', 'RightHandRingEnd',
  'RightHandPinky1', 'RightHandPinky2', 'RightHandPinky3', 'RightHandPinky4', 'RightHandPinkyEnd',
  'LeftLeg', 'LeftShin', 'LeftFoot', 'LeftToeBase', 'LeftToeEnd',
  'RightLeg', 'RightShin', 'RightFoot', 'RightToeBase', 'RightToeEnd',
];
const SOMA_PARENTS = [
  -1, 0, 1, 2, 3, 4, 5, 6, 6, 6, 6, 3, 11, 12, 13, 14, 15, 16, 17, 14, 19, 20, 21, 22, 14, 24, 25, 26,
  27, 14, 29, 30, 31, 32, 14, 34, 35, 36, 37, 3, 39, 40, 41, 42, 43, 44, 45, 42, 47, 48, 49, 50, 42,
  52, 53, 54, 55, 42, 57, 58, 59, 60, 42, 62, 63, 64, 65, 0, 67, 68, 69, 70, 0, 72, 73, 74, 75,
];
/** SOMA joint name -> NIU rig bone name (body chain; fingers collapse to one chain). */
const SOMA_TO_OURS: Record<string, string> = {
  Hips: 'Pelvis', Spine1: 'Spine_01', Spine2: 'Spine_02', Chest: 'Chest', Neck1: 'Neck', Head: 'Head',
  LeftShoulder: 'Clavicle_L', LeftArm: 'UpperArm_L', LeftForeArm: 'ForeArm_L', LeftHand: 'Hand_L',
  LeftHandIndex2: 'Finger_L', LeftHandIndex3: 'FingerMid_L', LeftHandIndex4: 'FingerTip_L',
  RightShoulder: 'Clavicle_R', RightArm: 'UpperArm_R', RightForeArm: 'ForeArm_R', RightHand: 'Hand_R',
  RightHandIndex2: 'Finger_R', RightHandIndex3: 'FingerMid_R', RightHandIndex4: 'FingerTip_R',
  LeftLeg: 'Thigh_L', LeftShin: 'Knee_L', LeftFoot: 'Foot_L', LeftToeBase: 'Toe_L',
  RightLeg: 'Thigh_R', RightShin: 'Knee_R', RightFoot: 'Foot_R', RightToeBase: 'Toe_R',
};

interface NpzMotion {
  fps: number;
  frames: number;
  /** All SOMA local quats xyzw: frames * 77 * 4. */
  allQuats: Float32Array;
  /** Our bone name -> SOMA index. */
  byBone: Map<string, number>;
  /** Lazily computed SOMA world quats (77*4) at frame 0 — the turn reference. */
  refWorld: Float32Array | null;
  /** Hips trajectory (frames*3, meters) + scale mapping SOMA meters to rig meters. */
  hips?: Float32Array;
  hipsScale?: number;
}

function halfToFloat(h: number): number {
  const sign = (h >> 15) & 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  let val: number;
  if (exp === 0) val = (frac / 1024) * Math.pow(2, -14);
  else if (exp === 31) val = frac ? NaN : Infinity;
  else val = (1 + frac / 1024) * Math.pow(2, exp - 15);
  return sign ? -val : val;
}

function parseNpy(buf: Uint8Array): { descr: string; shape: number[]; data: Uint8Array } {
  const major = buf[6];
  let headerLen: number;
  let dataStart: number;
  if (major === 1) {
    headerLen = buf[8] | (buf[9] << 8);
    dataStart = 10 + headerLen;
  } else {
    headerLen = buf[8] | (buf[9] << 8) | (buf[10] << 16) | (buf[11] << 24);
    dataStart = 12 + headerLen;
  }
  const header = new TextDecoder().decode(buf.subarray(major === 1 ? 10 : 12, dataStart));
  const descr = /descr':\s*'([^']+)'/.exec(header)?.[1] ?? '';
  const shapeStr = /shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? '';
  const shape = shapeStr.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n));
  return { descr, shape, data: buf.subarray(dataStart) };
}

function npyToFloat32(buf: Uint8Array, descr: string, count: number): Float32Array {
  const out = new Float32Array(count);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (descr.includes('f2')) {
    for (let i = 0; i < count; i++) out[i] = halfToFloat(dv.getUint16(i * 2, true));
  } else if (descr.includes('f4')) {
    for (let i = 0; i < count; i++) out[i] = dv.getFloat32(i * 4, true);
  } else if (descr.includes('f8')) {
    for (let i = 0; i < count; i++) out[i] = dv.getFloat64(i * 8, true);
  } else {
    throw new Error(`Unsupported npy dtype ${descr}`);
  }
  return out;
}

/** Number field with local text state: typing (incl. "-" and clearing) never commits NaN,
 *  and the skeleton only moves for finite values. Commits live while typing digits. */
function RotNumberInput({ value, onCommit, className }: { value: number; onCommit: (v: number) => void; className?: string }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => { setTxt(String(value)); }, [value]);
  return (
    <input
      type="text"
      inputMode="numeric"
      value={txt}
      onChange={(e) => {
        setTxt(e.target.value);
        const v = Number(e.target.value);
        if (Number.isFinite(v)) onCommit(v);
      }}
      onBlur={() => setTxt(String(value))}
      className={className}
    />
  );
}

export const AnimateWorkspace: React.FC = () => {
  const {
    rigState,
    setRigState,
    addRigBone,
    removeRigBone,
    updateRigBone,
    addRigClip,
    resetRigToHumanoid,
    notify,
    world,
    ualPreview,
    setUalPreview,
  } = useNiuEngine();

  const [boneFilter, setBoneFilter] = useState('');
  // Resizable panels (PanelResizeRail <||> handles)
  const [rigLeftW, setRigLeftW] = useState(264);
  const [rigRightW, setRigRightW] = useState(296);
  const [skeletonHeight, setSkeletonHeight] = useState(175);
  const [dopesheetHeight, setDopesheetHeight] = useState(196);
  const [showTimelineAdvanced, setShowTimelineAdvanced] = useState(false);
  const activeSkeletonType: SkeletonType = rigState.skeletonType ?? detectSkeletonType(rigState.bones);
  const [trackTarget, setTrackTarget] = useState('agents');
  const [trackChannel, setTrackChannel] = useState<string>('pos_y');
  const [trackValue, setTrackValue] = useState('0');
  const [rigTool, setRigTool] = useState<'Select' | 'RotateFK' | 'IKTarget' | 'PDTorque'>('RotateFK');
  const [showMuscles, setShowMuscles] = useState(true);
  const [showSoftTissue, setShowSoftTissue] = useState(true);
  const [showCom, setShowCom] = useState(true);

  // Retargeting state (Step 13d)
  const [retargetProfile, setRetargetProfile] = useState<import('../../utils/retargeting').RetargetProfile | null>(null);
  const [showRetargetPanel, setShowRetargetPanel] = useState(false);
  const [retargetSourceRig, setRetargetSourceRig] = useState<import('../../types/niu').RigState | null>(null);

  // Timeline/Sequencer state (Step 13f)
  const [timeline, setTimeline] = useState<TimelineState>(createTimelineState());
  const [showTimeline, setShowTimeline] = useState(false);

  // BVH Import state
  const [showBVHImport, setShowBVHImport] = useState(false);
  const bvhFileInputRef = useRef<HTMLInputElement | null>(null);

  // Rig retargeting
  const [showRetargetResult, setShowRetargetResult] = useState<import('../../types/niu').RigState | null>(null);

  const rigRef = useRef(rigState);
  rigRef.current = rigState;
  const overlaysRef = useRef({ showMuscles, showSoftTissue, showCom });
  overlaysRef.current = { showMuscles, showSoftTissue, showCom };
  const rigToolRef = useRef(rigTool);
  rigToolRef.current = rigTool;
  const [rigScale, setRigScale] = useState(1);
  const rigScaleRef = useRef(1);
  rigScaleRef.current = rigScale;
  const [showAddBoneMenu, setShowAddBoneMenu] = useState(false);
  const rigFileInputRef = useRef<HTMLInputElement | null>(null);

  const addBoneKind = (kind: 'pd' | 'soft' | 'rigid') => {
    const selId = rigRef.current.selectedBone;
    const baseName = kind === 'pd' ? 'PD_Bone' : kind === 'soft' ? 'Jiggle_Bone' : 'Rigid_Bone';
    const created = addRigBone(selId, baseName);
    if (!created) return;
    if (kind === 'pd') {
      updateRigBone(created.id, { kp: 140, kd: 18.5, muscleGroup: 'Custom PD Actuator', shapeKind: 'capsule', jiggle: false });
    } else if (kind === 'soft') {
      updateRigBone(created.id, { kp: 60, kd: 8, muscleGroup: 'Soft Jiggle Actuator', shapeKind: 'sphere', jiggle: true, jiggleAmp: 0.6 });
    } else {
      updateRigBone(created.id, { kp: 400, kd: 60, muscleGroup: 'Rigid Connector', shapeKind: 'box', jiggle: false });
    }
  };

  const insertBoneAboveSelected = () => {
    const target = rigRef.current.bones.find((b) => b.id === rigRef.current.selectedBone);
    if (!target || target.parentId === null) {
      notify('Select a child bone first — the root cannot have a bone inserted above it', 'warn');
      return;
    }
    const created = addRigBone(target.parentId, 'Bone_Inserted');
    if (!created) return;
    const half: [number, number, number] = [target.offset[0] * 0.5, target.offset[1] * 0.5, target.offset[2] * 0.5];
    setRigState((prev) => ({
      ...prev,
      selectedBone: target.id,
      kp: target.kp,
      kd: target.kd,
      bones: prev.bones.map((b: any) => {
        if (b.id === created.id) return { ...b, offset: [...half] as [number, number, number], rot: [0, 0, 0] as [number, number, number] };
        if (b.id === target.id) return { ...b, parentId: created.id, offset: [...half] as [number, number, number] };
        return b;
      }),
    }));
    notify(`Inserted "${created.name}" above ${target.name} — rotate it to move only the upper subtree`, 'success');
  };

  const normalizeBoneName = (raw: string, index?: number, total?: number): string => {
    const n = raw.replace(/mixamorig:/i, '').replace(/.*\|/, '').trim();
    // AssetFurnace auto-rigs ship generic bone_N names on a fixed 28-bone structure:
    // map by index to semantic names (Pelvis, Spine_01, Chest, ..., Toe_R).
    if (total === 28 && /^bone_\d+$/i.test(n) && index !== undefined) {
      const AF_SEMANTIC = [
        'Pelvis', 'Spine_01', 'Spine_02', 'Chest', 'Neck', 'Head',
        'Clavicle_L', 'UpperArm_L', 'ForeArm_L', 'Hand_L', 'Finger_L', 'FingerMid_L', 'FingerTip_L',
        'Clavicle_R', 'UpperArm_R', 'ForeArm_R', 'Hand_R', 'Finger_R', 'FingerMid_R', 'FingerTip_R',
        'Thigh_L', 'Knee_L', 'Foot_L', 'Toe_L', 'Thigh_R', 'Knee_R', 'Foot_R', 'Toe_R',
      ];
      const num = Number(n.replace(/\D/g, ''));
      if (AF_SEMANTIC[num]) return AF_SEMANTIC[num];
    }
    const l = n.toLowerCase().replace(/[^a-z]/g, '');
    const map: Array<[string, string]> = [
      ['hips', 'Pelvis'], ['pelvis', 'Pelvis'],
      ['spine2', 'Spine_02'], ['spine02', 'Spine_02'], ['spine1', 'Spine_01'], ['spine01', 'Spine_01'], ['spine', 'Spine_01'], ['chest', 'Spine_02'],
      ['neck', 'Neck'], ['head', 'Head'],
      ['leftupleg', 'Thigh_L'], ['leftleg', 'Knee_L'], ['leftfoot', 'Foot_L'], ['lefttoe', 'Foot_L'],
      ['rightupleg', 'Thigh_R'], ['rightleg', 'Knee_R'], ['rightfoot', 'Foot_R'], ['righttoe', 'Foot_R'],
      ['leftarm', 'UpperArm_L'], ['leftforearm', 'ForeArm_L'], ['lefthand', 'Hand_L'],
      ['rightarm', 'UpperArm_R'], ['rightforearm', 'ForeArm_R'], ['righthand', 'Hand_R'],
      ['leftshoulder', 'Clavicle_L'], ['rightshoulder', 'Clavicle_R'],
    ];
    for (const [key, val] of map) if (l.includes(key)) return val;
    return n;
  };

  const onRigFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void (async () => {
      try {
        const buffer = await file.arrayBuffer();
        const loader = new GLTFLoader();
        const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>((resolve, reject) =>
          loader.parse(
            buffer,
            '',
            (res) => resolve({ scene: res.scene, animations: res.animations ?? [] }),
            (err) => reject(err)
          )
        );
        gltf.scene.updateMatrixWorld(true);
        const boneObjs: THREE.Bone[] = [];
        gltf.scene.traverse((o) => {
          if ((o as THREE.Bone).isBone) boneObjs.push(o as THREE.Bone);
        });
        if (boneObjs.length === 0) {
          notify(`No bones found in ${file.name} — import an AssetFurnace glTF rig with a skeleton`, 'warn');
          return;
        }
        const prevByName = new Map(rigRef.current.bones.map((b: any) => [b.name, b]));
        const idByObj = new Map<THREE.Object3D, string>();
        boneObjs.forEach((obj, i) => idByObj.set(obj, `bone_${String(i).padStart(2, '0')}`));
        const worldPos = (o: THREE.Object3D) => {
          const v = new THREE.Vector3();
          o.getWorldPosition(v);
          return v;
        };
        const out: RigBone[] = boneObjs.map((obj, i) => {
          const name = normalizeBoneName(obj.name || `Bone_${i}`, i, boneObjs.length);
          const parentBone = obj.parent && (obj.parent as THREE.Bone).isBone ? obj.parent : null;
          const parentId = parentBone ? idByObj.get(parentBone) ?? null : null;
          const p = worldPos(obj);
          const pp = parentBone ? worldPos(parentBone) : new THREE.Vector3(0, 0, 0);
          const delta = p.clone().sub(pp);
          if (parentBone) {
            // Store the offset in parent-local space so FK at rest reproduces the imported rig exactly.
            const pq = new THREE.Quaternion();
            parentBone.getWorldQuaternion(pq);
            pq.invert();
            delta.applyQuaternion(pq);
          }
          const off: [number, number, number] = [delta.x, delta.y, delta.z];
          const eul = new THREE.Euler().setFromQuaternion(obj.quaternion, 'XYZ');
          const prev = prevByName.get(name);
          return {
            id: idByObj.get(obj)!,
            name,
            parentId,
            muscleGroup: prev?.muscleGroup ?? 'Imported PD Actuator',
            kp: prev?.kp ?? 120,
            kd: prev?.kd ?? 15,
            maxTorque: prev?.maxTorque ?? 150,
            rot: [THREE.MathUtils.radToDeg(eul.x), THREE.MathUtils.radToDeg(eul.y), THREE.MathUtils.radToDeg(eul.z)],
            limitLabel: prev?.limitLabel ?? 'Ball (-45° .. 45°)',
            segmentMassKg: prev?.segmentMassKg ?? 1.8,
            capsuleRadiusM: prev?.capsuleRadiusM ?? 0.055,
            lengthM: Math.hypot(off[0], off[1], off[2]) || 0.26,
            offset: off,
            shapeKind: prev?.shapeKind ?? 'capsule',
          };
        });
        const root = out.find((b) => b.parentId === null) ?? out[0];
        const fileBase = file.name.replace(/\.[^.]+$/, '');
        const objByName = new Map<string, THREE.Object3D>();
        gltf.scene.traverse((o) => { if (o.name) objByName.set(o.name, o); });
        const clips =
          gltf.animations.length > 0
            ? gltf.animations.map((c, i) => {
                const tracks: Record<string, { times: number[]; quats: number[] }> = {};
                const posTracks: Record<string, { times: number[]; values: number[] }> = {};
                for (const track of c.tracks) {
                  const nodeName = track.name.split('.')[0];
                  const obj = objByName.get(nodeName);
                  const bid = obj ? idByObj.get(obj) : undefined;
                  if (!bid) continue;
                  if (track.name.endsWith('.quaternion')) {
                    tracks[bid] = { times: Array.from(track.times), quats: Array.from(track.values) };
                  } else if (track.name.endsWith('.position')) {
                    posTracks[bid] = { times: Array.from(track.times), values: Array.from(track.values) };
                  }
                }
                return {
                  id: `imp_${i}`,
                  name: c.name || `${fileBase} Clip ${i + 1}`,
                  tag: 'FK' as const,
                  durationSec: Math.max(0.5, c.duration || 4),
                  tracks: Object.keys(tracks).length ? tracks : undefined,
                  posTracks: Object.keys(posTracks).length ? posTracks : undefined,
                };
              })
            : rigRef.current.clips;
        setRigState((prev) => ({
          ...prev,
          bones: out,
          clips,
          selectedBone: root.id,
          activeClip: clips[0]?.id ?? prev.activeClip,
          time: 0,
          playing: true,
          kp: root.kp,
          kd: root.kd,
        }));
        setRigLabel(file.name);
        notify(
          `Imported rig from ${file.name}: ${out.length} bones${gltf.animations.length ? ` · ${gltf.animations.length} animation clip(s)` : ' (no clips in file)'}`,
          'success'
        );
      } catch (err) {
        notify(
          `Rig import failed: ${err instanceof Error ? err.message : 'glTF parse error (external .bin/texture resources are not loaded in preview)'}`,
          'warn'
        );
      }
    })();
  };

  const setLimbWeight = (limb: string, w: 0 | 1) => {
    ikWeightsRef.current.set(limb, w);
    setLimbWeights((prev) => ({ ...prev, [limb]: w }));
  };
  const snapLimb = (endName: string, dir: 'fk2ik' | 'ik2fk') => {
    const limb = endName === 'Foot_L' ? 'legL' : endName === 'Foot_R' ? 'legR' : endName === 'Hand_L' ? 'armL' : 'armR';
    const pose = poseRef.current;
    const b = rigRef.current.bones.find((x) => x.name === endName);
    const p = pose && b ? pose.get(b.id)?.pos : undefined;
    if (!p) { notify('No pose yet — press Play first', 'warn'); return; }
    ikTargetsRef.current.set(endName, [p[0], p[1], p[2]]);
    if (dir === 'fk2ik') {
      setLimbWeight(limb, 1);
      notify(`${endName}: FK pose snapped into IK target (IKsol=1)`, 'success');
    } else {
      setLimbWeight(limb, 0);
      notify(`${endName}: IK pose baked to FK (IKsol=0)`, 'success');
    }
  };

  const mirrorPose = () => {
    const cur = rigRef.current.bones;
    const byNameNow = new Map(cur.map((b: any) => [b.name, b]));
    const swapped = new Map<string, [number, number, number]>();
    for (const b of cur) {
      const m = /^(.*)_([LR])$/.exec(b.name);
      if (!m) continue;
      const other = byNameNow.get(`${m[1]}_${m[2] === 'L' ? 'R' : 'L'}`);
      if (other) swapped.set(b.id, [other.rot[0], -other.rot[1], -other.rot[2]]);
    }
    if (!swapped.size) { notify('No mirrored bone pairs found', 'warn'); return; }
    setRigState((prev) => ({ ...prev, bones: prev.bones.map((b: any) => (swapped.has(b.id) ? { ...b, rot: swapped.get(b.id)! } : b)) }));
    notify(`Pose mirrored L↔R (${swapped.size} bones)`, 'success');
  };

  // Average every mirrored _L/_R pair (length + capsule radius) so the
  // skeleton is exactly symmetric — imported rigs and muscle offsets
  // otherwise drift one side longer/heavier than the other.
  const equalizeBoneLengths = () => {
    const cur = rigRef.current.bones;
    const byNameNow = new Map(cur.map((b: any) => [b.name, b]));
    const avg = new Map<string, { lengthM: number; capsuleRadiusM: number }>();
    for (const b of cur) {
      const m = /^(.*)_([LR])$/.exec(b.name);
      if (!m || m[2] !== 'L') continue;
      const other = byNameNow.get(`${m[1]}_R`);
      if (!other) continue;
      const vals = {
        lengthM: (b.lengthM + other.lengthM) / 2,
        capsuleRadiusM: (b.capsuleRadiusM + other.capsuleRadiusM) / 2,
      };
      avg.set(b.id, vals);
      avg.set(other.id, vals);
    }
    if (!avg.size) { notify('No mirrored bone pairs found', 'warn'); return; }
    setRigState((prev) => ({
      ...prev,
      bones: prev.bones.map((b: any) => (avg.has(b.id) ? { ...b, ...avg.get(b.id)! } : b)),
    }));
    notify(`Equalized ${avg.size} mirrored bones (identical L/R lengths)`, 'success');
  };

  const mkBone = (
    id: string,
    name: string,
    parentId: string | null,
    lengthM: number,
    offset: [number, number, number],
    muscleGroup = 'Locomotion'
  ): RigBone => ({
    id, name, parentId, muscleGroup, kp: 120, kd: 12, maxTorque: 40, rot: [0, 0, 0],
    limitLabel: '±85°', segmentMassKg: 1.2, capsuleRadiusM: 0.05, lengthM, offset,
  });

  const CREATURE_PRESETS = CREATURE_SKELETONS;

  const applyCreaturePreset = (key: string) => {
    if (key === 'humanoid') {
      resetRigToHumanoid();
      return;
    }
    const skey = key as Exclude<SkeletonType, 'humanoid'>;
    const preset = CREATURE_SKELETONS[skey];
    const clips = CREATURE_CLIPS[skey];
    if (!preset || !clips) return;
    const clonedBones = preset.bones.map((b) => ({ ...b, offset: [...b.offset] as [number, number, number], rot: [...b.rot] as [number, number, number] }));
    setRigState((prev) => ({
      ...prev,
      skeletonType: skey,
      bones: clonedBones,
      selectedBone: clonedBones[0].id,
      clips: clips.map((c) => ({ ...c })),
      activeClip: clips[0].id,
      time: 0,
      playing: true,
      keyframes: [0, Number((clips[0].durationSec * 0.5).toFixed(2)), clips[0].durationSec],
      boneKeyframes: {},
    }));
    notify(`Skeleton switched: ${preset.label} (${clonedBones.length} bones, ${clips.length} clips)`, 'success');
  };

  const onBvhFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const bvh = parseBVH(text);
      const id = `bvh_${Date.now()}`;
      const durationSec = Math.max(0.5, Number((bvh.frames * bvh.frameTime).toFixed(2)));
      setRigState((r) => ({
        ...r,
        clips: [...r.clips, { id, name: file.name.replace(/\.bvh$/i, ''), tag: 'BVH', durationSec }],
        activeClip: id,
        time: 0,
        playing: true,
      }));
      notify(`Imported BVH "${file.name}": ${bvh.joints.length} joints, ${bvh.frames} frames (${durationSec}s)`, 'success');
    } catch (err) {
      notify(`BVH import failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const onNpzFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void (async () => {
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const files = unzipSync(buf);
        const qn = files['quats.npy'] ? parseNpy(files['quats.npy']) : null;
        if (!qn) throw new Error('quats.npy missing in NPZ');
        const frames = qn.shape[0] ?? 0;
        const joints = qn.shape[1] ?? 0;
        if (joints !== 77) throw new Error(`Expected 77 SOMA joints, got ${joints}`);
        const allQuats = npyToFloat32(qn.data, qn.descr, frames * 77 * 4);
        let fps = 30;
        if (files['fps.npy']) {
          const fn = parseNpy(files['fps.npy']);
          fps = npyToFloat32(fn.data, fn.descr, 1)[0] || 30;
        }
        let hips: Float32Array | undefined;
        let hipsScale: number | undefined;
        if (files['hips.npy'] && files['joints0.npy']) {
          const hn = parseNpy(files['hips.npy']);
          hips = npyToFloat32(hn.data, hn.descr, frames * 3);
          const jn = parseNpy(files['joints0.npy']);
          const joints0 = npyToFloat32(jn.data, jn.descr, 77 * 3);
          const pelvisBone = rigRef.current.bones.find((b) => b.name === 'Pelvis');
          const ourHipsY = pelvisBone ? pelvisBone.offset[1] : 0.92;
          const somaHipsY = joints0[1] || 1;
          hipsScale = ourHipsY / somaHipsY;
        }
        const byBone = new Map<string, number>();
        for (const [somaName, ourName] of Object.entries(SOMA_TO_OURS)) {
          const idx = SOMA77.indexOf(somaName);
          if (idx >= 0) byBone.set(ourName, idx);
        }
        const base = file.name.replace(/\.npz$/i, '');
        const id = `npz_${base}`;
        npzMotionsRef.current.set(id, { fps, frames, allQuats, byBone, refWorld: null, hips, hipsScale });
        setRigState((prev) => ({
          ...prev,
          clips: [...prev.clips.filter((c) => c.id !== id), { id, name: `${base} (NPZ)`, tag: 'FK' as const, durationSec: Math.max(0.5, frames / fps), npzId: id }],
          activeClip: id,
          time: 0,
          playing: true,
        }));
        notify(`Imported Kimodo NPZ "${file.name}": ${frames} frames @ ${fps}fps — world-turn retarget preview (in-place loop)`, 'success');
      } catch (err) {
        notify(`NPZ import failed: ${err instanceof Error ? err.message : 'parse error'}`, 'warn');
      }
    })();
  };

  const selectedBone = useMemo(
    () => rigState.bones.find((b) => b.id === rigState.selectedBone) ?? rigState.bones[0],
    [rigState.bones, rigState.selectedBone]
  );

  const activeClip = useMemo(
    () => rigState.clips.find((c) => c.id === rigState.activeClip) ?? rigState.clips[0],
    [rigState.clips, rigState.activeClip]
  );

  const parentBone = useMemo(
    () =>
      selectedBone?.parentId
        ? rigState.bones.find((b) => b.id === selectedBone.parentId) ?? null
        : null,
    [rigState.bones, selectedBone]
  );

  // Build ordered tree list with depth for Skeleton Hierarchy
  const orderedTreeBones = useMemo(() => {
    const byParent = new Map<string | null, RigBone[]>();
    for (const b of rigState.bones) {
      const list = byParent.get(b.parentId) ?? [];
      list.push(b);
      byParent.set(b.parentId, list);
    }
    const out: Array<{ bone: RigBone; depth: number }> = [];
    const walk = (pid: string | null, depth: number) => {
      const kids = byParent.get(pid) ?? [];
      for (const k of kids) {
        out.push({ bone: k, depth });
        walk(k.id, depth + 1);
      }
    };
    walk(null, 0);
    const q = boneFilter.trim().toLowerCase();
    if (!q) return out;
    return out.filter(
      ({ bone }) => bone.name.toLowerCase().includes(q) || bone.id.toLowerCase().includes(q)
    );
  }, [rigState.bones, boneFilter]);


  // Possible parents for reparenting (exclude self & descendants)
  const validParentOptions = useMemo(() => {
    if (!selectedBone || selectedBone.parentId === null) return [];
    const blocked = new Set<string>([selectedBone.id]);
    let added = true;
    while (added) {
      added = false;
      for (const b of rigState.bones) {
        if (b.parentId && blocked.has(b.parentId) && !blocked.has(b.id)) {
          blocked.add(b.id);
          added = true;
        }
      }
    }
    return rigState.bones.filter((b) => !blocked.has(b.id));
  }, [rigState.bones, selectedBone]);

  // 2D skeleton viewport — EXACT COPY of AssetFurnace bones.js rendering logic:
  // - Double-pyramid bone geometry (waist at 0.12, tip at 1.0) scaled by bone length
  // - Steel-blue #7FB2E5 bones, pale blue #CFE5FF joints
  // - Joint size = average bone length * 0.12 (AF line 59)
  // - Bone mesh positioned at parent, oriented along bone, scaled by length
  // Preview only: PD solving runs in Rust (Chrono muscle link), never in the renderer.
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ yaw: 0.32, pitch: 0.18, dist: 3.1 });
  const blendRef = useRef({ clip: '', prev: null as string | null, start: 0 });
  const poseRef = useRef<Map<string, { pos: [number, number, number]; rot: number[][] }> | null>(null);
  const ikTargetsRef = useRef(new Map<string, [number, number, number]>());
  const ikPolesRef = useRef(new Map<string, [number, number, number]>());
  const npzMotionsRef = useRef(new Map<string, NpzMotion>());
  const npzFileInputRef = useRef<HTMLInputElement | null>(null);
  const [blendClipId, setBlendClipId] = useState('');
  const [blendWeight, setBlendWeight] = useState(0);
  const [xfadeMs, setXfadeMs] = useState(250);
  const xfadeRef = useRef(250);
  xfadeRef.current = xfadeMs;
  const blend2Ref = useRef({ id: '', w: 0 });
  blend2Ref.current = { id: blendClipId, w: blendWeight };
  const [speedBlendOn, setSpeedBlendOn] = useState(false);
  const [speedBlendVal, setSpeedBlendVal] = useState(0.5);
  const speedRef = useRef({ on: false, v: 0.5 });
  speedRef.current = { on: speedBlendOn, v: speedBlendVal };
  const [rootTravel, setRootTravel] = useState(false);
  const rootTravelRef = useRef(false);
  rootTravelRef.current = rootTravel;
  const [rigLabel, setRigLabel] = useState('agent_rig_01.glb');
  const [limbWeights, setLimbWeights] = useState<Record<string, 0 | 1>>({ legL: 1, legR: 1, armL: 1, armR: 1 });
  const ikWeightsRef = useRef(new Map<string, 0 | 1>([['legL', 1], ['legR', 1], ['armL', 1], ['armR', 1]]));
  const [showAnimGraph, setShowAnimGraph] = useState(false);
  const [graphPos, setGraphPos] = useState<Record<string, { x: number; y: number }>>({});
  const graphDragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [graphEdges, setGraphEdges] = useState<Array<[string, string]> | null>(null);
  void graphEdges;
  void setGraphEdges;
  const [clipName, setClipName] = useState('');
  const [newParamName, setNewParamName] = useState('');
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [graphMouse, setGraphMouse] = useState({ x: 0, y: 0 });
  const graphNodePos = (id: string, i: number) => graphPos[id] ?? { x: 30 + (i % 4) * 200, y: 24 + Math.floor(i / 4) * 64 };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    type V3 = [number, number, number];
    const D2R = Math.PI / 180;
    const mul = (a: number[][], b: number[][]) =>
      a.map((r: any) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
    const rotXYZ = (rx: number, ry: number, rz: number) => {
      const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
      const X = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
      const Y = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
      const Z = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
      return mul(X, mul(Y, Z));
    };
    const applyMat = (m: number[][], v: V3): V3 => [
      m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
      m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
      m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
    ];

    const localRot = (b: RigBone, phase: number, clipName: string, impulse: number): V3 => {
      let rx = b.rot[0] * D2R, ry = b.rot[1] * D2R, rz = b.rot[2] * D2R;
      // Blend user-authored bone keyframes (Euler degrees) on top of base pose.
      const kfs = rigRef.current.boneKeyframes?.[b.id];
      if (kfs && kfs.length > 0) {
        const tCur = rigRef.current.time;
        let k0 = kfs[0];
        let k1 = kfs[kfs.length - 1];
        if (tCur <= k0.t) {
          rx = k0.rot[0] * D2R; ry = k0.rot[1] * D2R; rz = k0.rot[2] * D2R;
        } else if (tCur >= k1.t) {
          rx = k1.rot[0] * D2R; ry = k1.rot[1] * D2R; rz = k1.rot[2] * D2R;
        } else {
          for (let i = 0; i < kfs.length - 1; i++) {
            if (tCur >= kfs[i].t && tCur <= kfs[i + 1].t) {
              k0 = kfs[i]; k1 = kfs[i + 1]; break;
            }
          }
          const f = k1.t > k0.t ? (tCur - k0.t) / (k1.t - k0.t) : 0;
          rx = (k0.rot[0] + (k1.rot[0] - k0.rot[0]) * f) * D2R;
          ry = (k0.rot[1] + (k1.rot[1] - k0.rot[1]) * f) * D2R;
          rz = (k0.rot[2] + (k1.rot[2] - k0.rot[2]) * f) * D2R;
        }
      }

      const cid = clipName.toLowerCase();
      const s = Math.sin(phase);
      const c = Math.cos(phase);
      const kpFactor = Math.min(1.25, Math.max(0.65, b.kp / 140));
      const bid = b.id;

      // ---- Serpent (Snake) traveling lateral yaw wave (grounded!) ----
      if (bid.startsWith('s_')) {
        const idx =
          bid === 's_head' || bid === 's_jaw'
            ? 0
            : bid === 's_tail'
              ? 11
              : 1 + Math.max(0, parseInt(bid.slice(2), 10) || 0);
        if (bid === 's_jaw') {
          rx += cid.includes('strike') ? Math.max(0, Math.sin(phase * 1.8)) * 0.45 : 0.04;
        } else if (cid.includes('coil')) {
          ry += 0.42 + Math.sin(phase * 0.6 - idx * 0.35) * 0.07;
          if (idx <= 2) rx -= 0.14;
        } else if (cid.includes('strike')) {
          const lunge = Math.sin(phase * 1.8);
          if (idx >= 5) ry += 0.48;
          else if (idx <= 2) rx += lunge * 0.28;
          else ry += Math.sin(phase * 2.2 - idx * 0.45) * 0.18;
        } else if (cid.includes('swim')) {
          ry += Math.sin(phase * 1.9 - idx * 0.68) * (0.24 + idx * 0.02);
        } else if (cid.includes('idle')) {
          ry += Math.sin(phase * 0.55 - idx * 0.42) * 0.08;
        } else {
          ry += Math.sin(phase * 1.65 - idx * 0.62) * (0.26 + idx * 0.018);
        }
        return [rx, ry, rz];
      }

      // ---- Quadruped (anatomical forelimbs on Thorax + hindlimbs on Pelvis) ----
      if (bid.startsWith('q_')) {
        const spd = cid.includes('gallop') ? 2.2 : cid.includes('trot') ? 1.55 : cid.includes('idle') || cid.includes('graze') || cid.includes('sit') ? 0.55 : 1.05;
        const gs = Math.sin(phase * spd);
        const gc = Math.cos(phase * spd);
        const amp = cid.includes('gallop') ? 0.68 : cid.includes('trot') ? 0.48 : cid.includes('idle') || cid.includes('graze') ? 0.03 : 0.36;
        if (bid === 'q_fore_u_l') rx += cid.includes('sit') ? -0.15 : gs * amp;
        else if (bid === 'q_hind_u_r') rx += cid.includes('sit') ? -0.95 : (cid.includes('gallop') ? -gs : gs) * amp;
        else if (bid === 'q_fore_u_r') rx += cid.includes('sit') ? -0.15 : (cid.includes('gallop') ? gs : -gs) * amp;
        else if (bid === 'q_hind_u_l') rx += cid.includes('sit') ? -0.95 : -gs * amp;
        else if (bid === 'q_fore_l_l') rx += Math.max(0, -gc) * amp * 0.85;
        else if (bid === 'q_fore_l_r') rx += Math.max(0, gc) * amp * 0.85;
        else if (bid === 'q_hind_l_l') rx += cid.includes('sit') ? 1.15 : -Math.max(0, gc) * amp * 0.72;
        else if (bid === 'q_hind_l_r') rx += cid.includes('sit') ? 1.15 : -Math.max(0, -gc) * amp * 0.72;
        else if (bid === 'q_neck') rx += cid.includes('graze') ? 0.72 + Math.sin(phase * 0.8) * 0.09 : Math.sin(phase * spd) * 0.07;
        else if (bid === 'q_head') rx += cid.includes('graze') ? 0.28 + Math.sin(phase * 1.4) * 0.12 : Math.sin(phase * spd + 0.4) * 0.05;
        else if (bid === 'q_jaw') rx += cid.includes('graze') ? Math.max(0, Math.sin(phase * 2.8)) * 0.22 : 0;
        else if (bid === 'q_tail1' || bid === 'q_tail2') ry += Math.sin(phase * 2.1) * 0.30;
        else if (bid === 'q_lumbar' || bid === 'q_thorax') rx += cid.includes('gallop') ? Math.sin(phase * spd) * 0.11 : Math.sin(phase * 0.55) * 0.025;
        else if (bid === 'q_hips') rx += cid.includes('sit') ? -0.22 : cid.includes('gallop') ? Math.sin(phase * spd) * 0.12 : 0;
        return [rx, ry, rz];
      }

      // ---- Avian (Bird — 3-segment wings + 3-segment legs) ----
      if (bid.startsWith('b_')) {
        if (bid === 'b_hum_l') rz -= cid.includes('flap') ? Math.sin(phase * 2.8) * 0.92 : cid.includes('glide') ? 0.10 + Math.sin(phase * 0.5) * 0.05 : -0.62;
        else if (bid === 'b_hum_r') rz += cid.includes('flap') ? Math.sin(phase * 2.8) * 0.92 : cid.includes('glide') ? 0.10 + Math.sin(phase * 0.5) * 0.05 : -0.62;
        else if (bid === 'b_ulna_l') rz -= cid.includes('flap') ? Math.sin(phase * 2.8 - 0.55) * 0.52 : -0.45;
        else if (bid === 'b_ulna_r') rz += cid.includes('flap') ? Math.sin(phase * 2.8 - 0.55) * 0.52 : -0.45;
        else if (bid === 'b_carp_l') rz -= cid.includes('flap') ? Math.sin(phase * 2.8 - 1.0) * 0.42 : -0.35;
        else if (bid === 'b_carp_r') rz += cid.includes('flap') ? Math.sin(phase * 2.8 - 1.0) * 0.42 : -0.35;
        else if (bid === 'b_neck' || bid === 'b_head') rx += cid.includes('peck') ? Math.max(0, Math.sin(phase * 2.4)) * 0.58 : Math.sin(phase * 0.9) * 0.08;
        else if (bid === 'b_fem_l' || bid === 'b_fem_r') rx += cid.includes('flap') || cid.includes('glide') ? 0.65 : cid.includes('hop') ? Math.sin(phase * 2.4) * 0.38 : 0;
        else if (bid === 'b_tail') rx += Math.sin(phase * 1.4) * 0.12;
        return [rx, ry, rz];
      }

      // ---- Insect (6 three-segment arched legs in alternating tripod gait) ----
      if (bid.startsWith('i_')) {
        if (bid.startsWith('i_ant1_l') || bid.startsWith('i_ant2_l')) { ry += Math.sin(phase * 2.6) * (cid.includes('probe') ? 0.46 : 0.18); rx += Math.cos(phase * 2.1) * 0.12; }
        else if (bid.startsWith('i_ant1_r') || bid.startsWith('i_ant2_r')) { ry -= Math.sin(phase * 2.6 + 0.7) * (cid.includes('probe') ? 0.46 : 0.18); rx += Math.cos(phase * 2.1 + 0.5) * 0.12; }
        else if (bid.startsWith('i_fem')) {
          const isGroupA = bid === 'i_fem1l' || bid === 'i_fem2r' || bid === 'i_fem3l';
          const amp = cid.includes('scurry') ? 0.42 : cid.includes('idle') ? 0.03 : 0.14;
          ry += (isGroupA ? 1 : -1) * Math.sin(phase * 3.6) * amp;
          rz += (isGroupA ? 1 : -1) * Math.max(0, Math.cos(phase * 3.6)) * amp * 0.45;
        } else if (bid.startsWith('i_tib')) {
          const isGroupA = bid === 'i_tib1l' || bid === 'i_tib2r' || bid === 'i_tib3l';
          const amp = cid.includes('scurry') ? 0.25 : 0.04;
          rz += (isGroupA ? -1 : 1) * Math.max(0, Math.cos(phase * 3.6)) * amp;
        } else if (bid === 'i_abd1' || bid === 'i_abd2') {
          rx += Math.sin(phase * 1.4) * 0.05;
        }
        return [rx, ry, rz];
      }

      // ---- Aquatic (Fish — carangiform swimming wave) ----
      if (bid.startsWith('f_')) {
        const idx = bid === 'f_head' ? 0 : bid === 'f_01' ? 1 : bid === 'f_02' ? 2 : bid === 'f_03' ? 3 : bid.startsWith('f_tail') ? 4 : 1;
        const spd = cid.includes('dart') ? 3.5 : cid.includes('idle') ? 0.9 : 2.1;
        const amp = cid.includes('dart') ? 0.34 : cid.includes('idle') ? 0.07 : 0.20;
        if (bid === 'f_dorsal') rz += Math.sin(phase * spd) * 0.14;
        else if (bid === 'f_pec_l' || bid === 'f_pec_r') ry += Math.sin(phase * spd) * 0.26 * (bid.endsWith('l') ? 1 : -1);
        else if (bid === 'f_jaw') rx += Math.max(0, Math.sin(phase * 0.9)) * 0.12;
        else ry += Math.sin(phase * spd - idx * 0.85) * (amp + idx * 0.075);
        return [rx, ry, rz];
      }

      // ---- Plant / Tree wind sway ----
      if (bid.startsWith('p_')) {
        const gust = cid.includes('gust') ? 0.30 : cid.includes('idle') ? 0.035 : 0.12;
        const idx = bid === 'p_root' ? 0 : bid === 'p_trunk1' ? 0.4 : bid === 'p_trunk2' ? 0.8 : bid === 'p_crown' ? 1.4 : 1.1;
        rx += Math.sin(phase * 0.8 + idx * 0.6) * gust * idx;
        rz += Math.cos(phase * 0.62 + idx * 0.85) * gust * 0.72 * idx;
        return [rx, ry, rz];
      }

      // ---- Humanoid (Full biomechanical kinetic chain: pelvis -> spine -> clavicle -> arm -> elbow -> wrist -> fingers -> leg -> knee -> ankle -> toe) ----
      const isIdle = cid.includes('idle');
      const isRestless = cid.includes('restless');
      const isWalk = cid.includes('walk') && !cid.includes('zombie');
      const isFemaleWalk = cid.includes('walk_woman');
      const isSprint = cid.includes('sprint');
      const isRun = cid.includes('run') || isSprint;
      const isSneak = cid.includes('sneak') || cid.includes('crouch');
      const isSit = cid.includes('sit');
      const isJump = cid.includes('jump');
      const isWave = cid.includes('wave');
      const isCheer = cid.includes('cheer');
      const isDance = cid.includes('dance');
      const isRobot = cid.includes('robot');
      const isZombie = cid.includes('zombie');
      const isKick = cid.includes('kick');
      const isRoll = cid.includes('roll');
      const isDeath = cid.includes('death');
      const isHit = cid.includes('hit');
      const isStrafeL = cid.includes('strafe_left');
      const isStrafeR = cid.includes('strafe_right');
      const isFight = cid.includes('fight');
      const isJab = cid.includes('jab') || cid.includes('punch_b');
      const isHook = cid === 'punch' || cid.includes('hook');
      const isCombo = cid.includes('one_two') || cid.includes('punch_combo');
      const punch = isJab || isHook || isCombo || isFight;

      const sLag = Math.sin(phase - 0.65);
      const cLag = Math.cos(phase - 0.65);
      const sFast = Math.sin(phase * 2.2);
      const breath = Math.sin(phase * 0.55);
      const legSwing = isSprint ? 1.05 : isRun ? 0.82 : isIdle || isWave || isCheer ? 0.05 : isWalk ? (isFemaleWalk ? 0.48 : 0.54) : isZombie ? 0.38 : isSneak ? 0.36 : 0.34;
      const armSwing = isWave || isCheer ? 0.10 : isZombie ? 0.18 : isIdle ? 0.04 : legSwing * (isRun ? 0.92 : 0.82);

      if (!b.parentId) {
        rx += impulse * 0.28 + (isIdle ? breath * 0.018 : s * 0.03);
        if (isRoll) rx += phase * 1.4;
        else if (isDeath) rx += Math.sin(Math.min(phase * 0.35, Math.PI / 2)) * (cid.includes('death_2') ? -1.25 : 1.32);
        else if (isHit) rx -= Math.max(0, s) * 0.35;
        else if (isSit) rx -= 0.08;
        else if (isSneak) rx += 0.36;
        else if (isRun) rx += isSprint ? 0.24 : 0.15;
        else if (isJump) rx += 0.18 + s * 0.10;
        else if (isZombie) rx += 0.18 + s * 0.05;
        else if (isFight || punch) ry += 0.28 + s * 0.08;
        else if (isDance) { ry += s * 0.24; rz += c * 0.10; }
        else if (isWalk) { ry += -s * 0.10; rz += (isFemaleWalk ? 0.075 : 0.04) * s; }
        else if (isStrafeL || isStrafeR) { rz += (isStrafeL ? 0.08 : -0.08) + s * 0.04; }
        return [rx, ry, rz];
      }

      const n = b.name;
      // Legs, knees, ankles & toes
      if (n.includes('Thigh_L')) {
        if (isSit) rx -= 1.38;
        else if (isKick) rx += -Math.max(0, s) * 1.25 + 0.15;
        else if (isJump) rx += -0.42 + s * 0.25;
        else if (isSneak) rx += -0.45 + s * legSwing * kpFactor;
        else if (isStrafeL || isStrafeR) rz += (isStrafeL ? 0.22 : -0.14) * s;
        else if (isFight || punch) rx += -0.18 + s * 0.08;
        else if (isDance) { rx += -0.25 + s * 0.22; rz += c * 0.12; }
        else rx += s * legSwing * kpFactor;
      } else if (n.includes('Thigh_R')) {
        if (isSit) rx -= 1.38;
        else if (isKick) rx += 0.10;
        else if (isJump) rx += -0.42 - s * 0.25;
        else if (isSneak) rx += -0.45 - s * legSwing * kpFactor;
        else if (isStrafeL || isStrafeR) rz += (isStrafeL ? -0.14 : 0.22) * s;
        else if (isFight || punch) rx += 0.16 - s * 0.08;
        else if (isDance) { rx += -0.25 - s * 0.22; rz -= c * 0.12; }
        else rx += -s * legSwing * kpFactor;
      } else if (n.includes('Knee_L')) {
        if (isSit) rx += 1.42;
        else if (isKick) rx += Math.max(0, -s) * 0.65;
        else if (isJump) rx += 0.65 + Math.max(0, -s) * 0.25;
        else if (isSneak) rx += 0.72 + Math.max(0, -c) * 0.42;
        else if (isFight || punch) rx += 0.26;
        else if (isDance) rx += 0.28 + Math.max(0, -s) * 0.35;
        else rx += Math.max(0, -c) * legSwing * (isRun ? 1.15 : 0.95) + (isIdle ? 0.03 : 0.06);
      } else if (n.includes('Knee_R')) {
        if (isSit) rx += 1.42;
        else if (isJump) rx += 0.65 + Math.max(0, s) * 0.25;
        else if (isSneak) rx += 0.72 + Math.max(0, c) * 0.42;
        else if (isFight || punch) rx += 0.22;
        else if (isDance) rx += 0.28 + Math.max(0, s) * 0.35;
        else rx += Math.max(0, c) * legSwing * (isRun ? 1.15 : 0.95) + (isIdle ? 0.03 : 0.06);
      } else if (n.includes('Foot_L')) {
        if (isSit) rx -= 0.08;
        else if (isKick) rx += Math.max(0, s) * 0.45;
        else rx += (-s * 0.24 + Math.max(0, sLag) * 0.20) * (isIdle ? 0.15 : 1.0);
      } else if (n.includes('Foot_R')) {
        if (isSit) rx -= 0.08;
        else rx += (s * 0.24 + Math.max(0, -sLag) * 0.20) * (isIdle ? 0.15 : 1.0);
      } else if (n.includes('Toe_L')) {
        rx += Math.max(0, -cLag) * (isRun ? 0.45 : isWalk ? 0.32 : 0.05);
      } else if (n.includes('Toe_R')) {
        rx += Math.max(0, cLag) * (isRun ? 0.45 : isWalk ? 0.32 : 0.05);
      // Shoulders / Clavicles
      } else if (n.includes('Clavicle_L')) {
        rz += (isCheer || isWave ? -0.18 : 0.02 * breath - 0.04 * s * (isRun ? 1.2 : 0.6));
        ry += -s * 0.08 * (isRun || isWalk ? 1 : 0.2);
      } else if (n.includes('Clavicle_R')) {
        rz += (isCheer ? 0.18 : -0.02 * breath + 0.04 * s * (isRun ? 1.2 : 0.6));
        ry += s * 0.08 * (isRun || isWalk ? 1 : 0.2);
      // Upper Arms
      } else if (n.includes('UpperArm_L')) {
        if (isWave) { rz -= 2.25; rx += Math.sin(phase * 2.4) * 0.22 - 0.18; }
        else if (isCheer) { rz -= 2.42; rx += Math.sin(phase * 2.0) * 0.16; }
        else if (isDance) { rz -= 1.65 + s * 0.42; rx += c * 0.45; }
        else if (isRobot) { rz -= 1.55; rx += Math.round(s * 2) * 0.45; }
        else if (isZombie) { rx -= 1.38 + s * 0.14; rz -= 0.08; }
        else if (isJab || isCombo) { const ext = Math.max(0, s); rx -= 0.68 + ext * 0.85; ry += ext * 0.18; }
        else if (isHook) { rx -= 0.92; ry += Math.sin(phase * 1.4) * 0.68; rz -= 0.35; }
        else if (isFight) { rx -= 0.68 + s * 0.08; rz -= 0.18; }
        else if (isSit) { rx -= 0.42; rz -= 0.08; }
        else if (isJump) { rx += -0.65 + s * 0.35; rz -= 0.24; }
        else { rx += -s * armSwing; rz -= 0.06 + Math.abs(s) * 0.04; }
      } else if (n.includes('UpperArm_R')) {
        if (isCheer) { rz += 2.42; rx += -Math.sin(phase * 2.0) * 0.16; }
        else if (isDance) { rz += 1.65 - s * 0.42; rx += -c * 0.45; }
        else if (isRobot) { rz += 1.55; rx += -Math.round(s * 2) * 0.45; }
        else if (isZombie) { rx -= 1.32 - s * 0.14; rz += 0.08; }
        else if (isCombo) { const ext = Math.max(0, -s); rx -= 0.72 + ext * 0.95; ry -= ext * 0.22; }
        else if (punch) { rx -= 0.78 - s * 0.10; rz += 0.18; }
        else if (isSit) { rx -= 0.42; rz += 0.08; }
        else if (isJump) { rx += -0.65 - s * 0.35; rz += 0.24; }
        else { rx += s * armSwing; rz += 0.06 + Math.abs(s) * 0.04; }
      // Elbows / Forearms — dynamic flexion in EVERY clip!
      } else if (n.includes('ForeArm_L')) {
        if (isWave) { rx -= 0.55 + Math.sin(phase * 3.0) * 0.28; rz += Math.sin(phase * 3.2) * 0.42; }
        else if (isCheer) { rx -= 0.32 + Math.sin(phase * 2.4) * 0.22; }
        else if (isRobot) { rx -= 1.25 + Math.round(c * 2) * 0.22; }
        else if (isDance) { rx -= 0.75 + Math.sin(phase * 2.0) * 0.38; }
        else if (isZombie) { rx -= 0.32 + s * 0.12; }
        else if (isJab || isCombo) { const ext = Math.max(0, s); rx -= 1.48 * (1 - ext * 0.92); }
        else if (isHook) { rx -= 1.42; }
        else if (isFight) { rx -= 1.38 + s * 0.12; }
        else if (isRun) { rx -= (isSprint ? 1.38 : 1.20) + Math.max(0, s) * 0.34; }
        else if (isWalk) { rx -= 0.36 + Math.max(0, s) * 0.42; }
        else if (isSneak) { rx -= 0.85 + Math.max(0, s) * 0.25; }
        else if (isSit) { rx -= 0.92; }
        else if (isJump) { rx -= 0.55 + Math.max(0, -s) * 0.25; }
        else { rx -= 0.22 + breath * 0.04; }
      } else if (n.includes('ForeArm_R')) {
        if (isCheer) { rx -= 0.32 - Math.sin(phase * 2.4) * 0.22; }
        else if (isRobot) { rx -= 1.25 - Math.round(c * 2) * 0.22; }
        else if (isDance) { rx -= 0.75 - Math.sin(phase * 2.0) * 0.38; }
        else if (isZombie) { rx -= 0.32 - s * 0.12; }
        else if (isCombo) { const ext = Math.max(0, -s); rx -= 1.52 * (1 - ext * 0.92); }
        else if (punch) { rx -= 1.42 - s * 0.12; }
        else if (isRun) { rx -= (isSprint ? 1.38 : 1.20) + Math.max(0, -s) * 0.34; }
        else if (isWalk) { rx -= 0.36 + Math.max(0, -s) * 0.42; }
        else if (isSneak) { rx -= 0.85 + Math.max(0, -s) * 0.25; }
        else if (isSit) { rx -= 0.92; }
        else if (isJump) { rx -= 0.55 + Math.max(0, s) * 0.25; }
        else { rx -= 0.22 - breath * 0.04; }
      // Hands / Wrists — phase-lagged fluid follow-through on EVERY clip!
      } else if (n.includes('Hand_L')) {
        if (isWave) { rz += Math.sin(phase * 3.4 + 0.6) * 0.55; rx += Math.cos(phase * 3.4) * 0.22; }
        else if (isCheer) { rx += Math.sin(phase * 2.8) * 0.24; rz += c * 0.18; }
        else if (isDance) { rz += sLag * 0.42; rx += cLag * 0.28; }
        else if (isZombie) { rx += 0.48 + sLag * 0.16; }
        else if (punch) { rx += 0.08; rz += 0.04; }
        else if (isRun) { rx += -sLag * 0.30; ry += cLag * 0.16; }
        else if (isWalk) { rx += -sLag * 0.28; rz += cLag * 0.12; }
        else if (isSit) { rx += 0.22; }
        else { rx += 0.08 * breath + (isRestless ? sFast * 0.08 : 0); rz += 0.05 * Math.cos(phase * 0.55); }
      } else if (n.includes('Hand_R')) {
        if (isCheer) { rx -= Math.sin(phase * 2.8) * 0.24; rz -= c * 0.18; }
        else if (isDance) { rz -= sLag * 0.42; rx -= cLag * 0.28; }
        else if (isZombie) { rx += 0.48 - sLag * 0.16; }
        else if (punch) { rx += 0.08; rz -= 0.04; }
        else if (isRun) { rx += sLag * 0.30; ry -= cLag * 0.16; }
        else if (isWalk) { rx += sLag * 0.28; rz -= cLag * 0.12; }
        else if (isSit) { rx += 0.22; }
        else { rx -= 0.08 * breath + (isRestless ? sFast * 0.08 : 0); rz -= 0.05 * Math.cos(phase * 0.55); }
      // Articulated Fingers (curl into fist for punch/sprint, relaxed curve for walk/idle, open for wave/cheer)
      } else if (n.includes('Finger')) {
        const isTip = n.includes('Tip');
        const isMid = n.includes('Mid');
        const isL = n.includes('_L');
        const mulF = isTip ? 0.85 : isMid ? 1.05 : 0.95;
        let curl = 0.28 + (isIdle ? breath * 0.05 : Math.sin(phase - 0.9) * (isL ? 0.14 : -0.14));
        if (punch || isSprint) curl = 1.12;
        else if (isRun) curl = 0.78;
        else if (isWave || isCheer) curl = -0.06 + Math.sin(phase * 3.0) * 0.08;
        else if (isZombie) curl = 0.45 + Math.sin(phase * 1.4) * 0.18;
        rx += curl * mulF;
      // Spine & Chest counter-twist
      } else if (n.includes('Spine') || n.includes('Chest')) {
        rx += (isIdle ? breath * 0.026 : s * 0.055) + impulse * 0.14;
        if (isWalk || isRun) ry += s * (isSprint ? 0.14 : 0.09);
        if (isSneak || isSit) rx += isSneak ? 0.24 : 0.08;
        if (isDance || isRobot) { rz += s * 0.16; ry += c * 0.12; }
        if (isStrafeL) rz += 0.16;
        else if (isStrafeR) rz -= 0.16;
        if (isHit) rx -= Math.max(0, s) * 0.25;
        if (punch) ry += (isCombo ? -s : -0.22) * 0.16;
      // Neck & Head stabilization + natural look-around
      } else if (n.includes('Neck')) {
        ry += -s * (isWalk || isRun ? 0.05 : 0);
        rx += isIdle ? breath * 0.015 : 0.02;
      } else if (n.includes('Head')) {
        rx += isIdle ? breath * 0.02 : s * 0.03;
        if (isRestless) ry += Math.sin(phase * 0.7) * 0.42;
        else if (isDance || isRobot) ry += s * 0.38;
        else if (isHit) rx -= Math.max(0, s) * 0.35;
      }
      return [rx, ry, rz];
    };

    const sampleQuatTrack = (track: { times: number[]; quats: number[] }, t: number): THREE.Quaternion => {
      const { times, quats } = track;
      if (!times.length) return new THREE.Quaternion();
      let i = 0;
      while (i < times.length - 1 && times[i + 1] < t) i++;
      const t0 = times[i];
      const t1 = times[Math.min(i + 1, times.length - 1)];
      const f = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
      const at = (k: number) => new THREE.Quaternion(quats[k * 4], quats[k * 4 + 1], quats[k * 4 + 2], quats[k * 4 + 3]);
      const qa = at(i);
      const qb = at(Math.min(i + 1, times.length - 1));
      if (qa.dot(qb) < 0) qb.set(-qb.x, -qb.y, -qb.z, -qb.w);
      qa.x += (qb.x - qa.x) * f;
      qa.y += (qb.y - qa.y) * f;
      qa.z += (qb.z - qa.z) * f;
      qa.w += (qb.w - qa.w) * f;
      return qa.normalize();
    };

    const somaWorldQuats = (motion: NpzMotion, frameFloat: number): THREE.Quaternion[] => {
      const ff = ((frameFloat % motion.frames) + motion.frames) % motion.frames;
      const f0 = Math.floor(ff);
      const f1 = (f0 + 1) % motion.frames;
      const fr = ff - f0;
      const local: THREE.Quaternion[] = [];
      for (let j = 0; j < 77; j++) {
        const o0 = (f0 * 77 + j) * 4;
        const o1 = (f1 * 77 + j) * 4;
        let x = motion.allQuats[o0], y = motion.allQuats[o0 + 1], z = motion.allQuats[o0 + 2], w = motion.allQuats[o0 + 3];
        let x1 = motion.allQuats[o1], y1 = motion.allQuats[o1 + 1], z1 = motion.allQuats[o1 + 2], w1 = motion.allQuats[o1 + 3];
        if (x * x1 + y * y1 + z * z1 + w * w1 < 0) { x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; }
        x += (x1 - x) * fr; y += (y1 - y) * fr; z += (z1 - z) * fr; w += (w1 - w) * fr;
        const l = Math.hypot(x, y, z, w) || 1;
        local.push(new THREE.Quaternion(x / l, y / l, z / l, w / l));
      }
      const world: THREE.Quaternion[] = [];
      for (let j = 0; j < 77; j++) {
        const p = SOMA_PARENTS[j];
        world.push(p < 0 ? local[j] : world[p].clone().multiply(local[j]));
      }
      return world;
    };

    const npzPose = (bones: RigBone[], time: number, motion: NpzMotion): Map<string, { pos: V3; rot: number[][] }> => {
      const S = rigScaleRef.current;
      const byIdP = new Map(bones.map((b: any) => [b.id, b]));
      const worldT = somaWorldQuats(motion, time * motion.fps);
      if (!motion.refWorld) {
        const w0 = somaWorldQuats(motion, 0);
        motion.refWorld = new Float32Array(77 * 4);
        w0.forEach((q, j) => {
          motion.refWorld![j * 4] = q.x;
          motion.refWorld![j * 4 + 1] = q.y;
          motion.refWorld![j * 4 + 2] = q.z;
          motion.refWorld![j * 4 + 3] = q.w;
        });
      }
      const refWorld = motion.refWorld;
      const restWorldCache = new Map<string, number[][]>();
      const restWorldOf = (b: RigBone, seen: Set<string>): number[][] => {
        const hit = restWorldCache.get(b.id);
        if (hit) return hit;
        const local = rotXYZ(b.rot[0] * D2R, b.rot[1] * D2R, b.rot[2] * D2R);
        const parent = b.parentId ? byIdP.get(b.parentId) : undefined;
        const out = parent && !seen.has(b.id) ? mul(restWorldOf(parent, new Set([...seen, b.id])), local) : local;
        restWorldCache.set(b.id, out);
        return out;
      };
      const world = new Map<string, { pos: V3; rot: number[][] }>();
      const resolve = (b: RigBone, seen: Set<string>): { pos: V3; rot: number[][] } => {
        const hit = world.get(b.id);
        if (hit) return hit;
        const parent = b.parentId ? byIdP.get(b.parentId) : undefined;
        const parentRes = parent && !seen.has(b.id) ? resolve(parent, new Set([...seen, b.id])) : null;
        const somaIdx = motion.byBone.get(b.name);
        let Rworld: number[][];
        if (somaIdx !== undefined) {
          const refQ = new THREE.Quaternion(refWorld[somaIdx * 4], refWorld[somaIdx * 4 + 1], refWorld[somaIdx * 4 + 2], refWorld[somaIdx * 4 + 3]);
          const turn = worldT[somaIdx].clone().multiply(refQ.invert());
          const e = new THREE.Matrix4().makeRotationFromQuaternion(turn).elements;
          const turnMat = [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]];
          Rworld = mul(turnMat, restWorldOf(b, new Set()));
        } else {
          const local = rotXYZ(b.rot[0] * D2R, b.rot[1] * D2R, b.rot[2] * D2R);
          Rworld = parentRes ? mul(parentRes.rot, local) : local;
        }
        let pos: V3;
        if (parentRes) {
          const off = applyMat(parentRes.rot, [b.offset[0] * S, b.offset[1] * S, b.offset[2] * S]);
          pos = [parentRes.pos[0] + off[0], parentRes.pos[1] + off[1], parentRes.pos[2] + off[2]];
        } else {
          let hx = 0, hy = 0, hz = 0;
          if (motion.hips && motion.hipsScale) {
            const ff2 = ((time * motion.fps) % motion.frames + motion.frames) % motion.frames;
            const hf0 = Math.floor(ff2);
            const hf1 = (hf0 + 1) % motion.frames;
            const hfr = ff2 - hf0;
            const hipAt = (a: number) => motion.hips![hf0 * 3 + a] + (motion.hips![hf1 * 3 + a] - motion.hips![hf0 * 3 + a]) * hfr;
            hx = (hipAt(0) - motion.hips[0]) * motion.hipsScale;
            hy = (hipAt(1) - motion.hips[1]) * motion.hipsScale;
            hz = (hipAt(2) - motion.hips[2]) * motion.hipsScale;
          }
          pos = [b.offset[0] * S + hx * S, b.offset[1] * S + hy * S, b.offset[2] * S + hz * S];
        }
        const out = { pos, rot: Rworld };
        world.set(b.id, out);
        return out;
      };
      for (const b of bones) resolve(b, new Set());
      return world;
    };

    const sampleVec3Track = (track: { times: number[]; values: number[] }, t: number): V3 => {
      const { times, values } = track;
      if (!times.length) return [0, 0, 0];
      let i = 0;
      while (i < times.length - 1 && times[i + 1] < t) i++;
      const t0 = times[i];
      const t1 = times[Math.min(i + 1, times.length - 1)];
      const f = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
      const at = (k: number): V3 => [values[k * 3], values[k * 3 + 1], values[k * 3 + 2]];
      const a = at(i);
      const b = at(Math.min(i + 1, times.length - 1));
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    };

    const computePose = (bones: RigBone[], time: number, clipName: string, impulse: number) => {
      const phase = time * Math.PI * 1.5;
      const S = rigScaleRef.current;
      const cid = clipName.toLowerCase();
      const amp = cid.includes('idle') ? 0.08 : cid.includes('sprint') ? 0.85 : cid.includes('run') ? 0.62 : 0.48;
      const bounce = cid.includes('jump')
        ? Math.abs(Math.sin(phase)) * 0.34
        : cid.includes('death')
          ? -Math.sin(Math.min(phase * 0.35, Math.PI / 2)) * 0.52
          : cid.includes('sit')
            ? -0.36
            : cid.includes('sneak') || cid.includes('crouch')
              ? -0.20 + Math.abs(Math.sin(phase)) * 0.025
              : cid.includes('walk')
                ? Math.abs(Math.sin(phase)) * 0.048
                : Math.abs(Math.cos(phase)) * amp * 0.08;
      const clipObj = rigRef.current.clips.find((c) => c.id === clipName);
      const clipTracks = clipObj?.tracks;
      const clipPosTracks = clipObj?.posTracks;
      const npzMotion = npzMotionsRef.current.get(clipName);
      if (npzMotion) return npzPose(bones, time, npzMotion);
      const byId = new Map(bones.map((b: any) => [b.id, b]));
      const world = new Map<string, { pos: V3; rot: number[][] }>();
      const resolve = (b: RigBone, seen: Set<string>): { pos: V3; rot: number[][] } => {
        const hit = world.get(b.id);
        if (hit) return hit;
        const track = clipTracks?.[b.id];
        let lr: V3;
        if (track) {
          const eu = new THREE.Euler().setFromQuaternion(sampleQuatTrack(track, time), 'XYZ');
          lr = [eu.x, eu.y, eu.z];
        } else {
          lr = localRot(b, phase, clipName, impulse);
        }
        let lr2 = lr;
        for (const con of b.constraints ?? []) {
          if (con.type === 'copy-rotation') {
            const target = bones.find((x) => x.name === con.target);
            if (target && target.id !== b.id) lr2 = localRot(target, phase, clipName, impulse);
          } else if (con.type === 'limit-rotation') {
            lr2 = [
              Math.min(con.max[0] * D2R, Math.max(con.min[0] * D2R, lr2[0])),
              Math.min(con.max[1] * D2R, Math.max(con.min[1] * D2R, lr2[1])),
              Math.min(con.max[2] * D2R, Math.max(con.min[2] * D2R, lr2[2])),
            ];
          }
        }
        const local = rotXYZ(lr2[0], lr2[1], lr2[2]);
        let out: { pos: V3; rot: number[][] };
        if (b.parentId && byId.has(b.parentId) && !seen.has(b.id)) {
          seen.add(b.id);
          const parent = resolve(byId.get(b.parentId)!, seen);
          const offLen = Math.hypot(b.offset[0], b.offset[1], b.offset[2]);
          const lenScale = offLen > 0.01 && b.lengthM > 0.01 ? (b.lengthM / offLen) : 1;
          const off = applyMat(parent.rot, [b.offset[0] * S * lenScale, b.offset[1] * S * lenScale, b.offset[2] * S * lenScale]);
          const pos: V3 = [parent.pos[0] + off[0], parent.pos[1] + off[1], parent.pos[2] + off[2]];
          out = { pos, rot: mul(parent.rot, local) };
        } else {
          const posTrack = clipPosTracks?.[b.id];
          const sampledPos = posTrack ? sampleVec3Track(posTrack, time) : null;
          const pos: V3 = sampledPos
            ? [sampledPos[0] * S, sampledPos[1] * S + bounce, sampledPos[2] * S]
            : [b.offset[0] * S, b.offset[1] * S + bounce, b.offset[2] * S];
          out = { pos, rot: local };
        }
        world.set(b.id, out);
        return out;
      };
      for (const b of bones) resolve(b, new Set());
      return world;
    };

    const project = (pt: V3, w: number, h: number) => {
      const { yaw, pitch, dist } = camRef.current;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const camPos: V3 = [dist * cp * sy, 0.95 + dist * sp, dist * cp * cy];
      const fx = -camPos[0], fy = 0.95 - camPos[1], fz = -camPos[2];
      const fl = Math.hypot(fx, fy, fz) || 1;
      const fwd: V3 = [fx / fl, fy / fl, fz / fl];
      const rxv = -fwd[2], rzv = fwd[0], rl = Math.hypot(rxv, rzv) || 1;
      const right: V3 = [rxv / rl, 0, rzv / rl];
      const up: V3 = [
        right[1] * fwd[2] - right[2] * fwd[1],
        right[2] * fwd[0] - right[0] * fwd[2],
        right[0] * fwd[1] - right[1] * fwd[0],
      ];
      const dx = pt[0] - camPos[0], dy = pt[1] - camPos[1], dz = pt[2] - camPos[2];
      const cz = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      if (cz <= 0.2) return null;
      const cx = dx * right[0] + dy * right[1] + dz * right[2];
      const cy2 = dx * up[0] + dy * up[1] + dz * up[2];
      const fov = h * 1.15;
      return { x: w * 0.5 + (cx / cz) * fov, y: h * 0.5 - (cy2 / cz) * fov, z: cz };
    };

    const thickFor = (name: string) => {
      if (name.includes('Pelvis')) return 10;
      if (name.includes('Spine_01')) return 10;
      if (name.includes('Spine_02')) return 9;
      if (name.includes('Chest')) return 10;
      if (name.includes('Head') || name.includes('Neck')) return 7;
      if (name.includes('Thigh')) return 7;
      if (name.includes('Shin') || name.includes('Knee')) return 6;
      if (name.includes('Foot')) return 5;
      if (name.includes('Hand')) return 4;
      return 5;
    };

    const TISSUES: Array<{ match: string; rx: number; ry: number; offY: number; col: string; stroke: string }> = [
      { match: 'Pelvis', rx: 22, ry: 15, offY: 0.04, col: 'rgba(245, 158, 11, 0.24)', stroke: 'rgba(245, 158, 11, 0.72)' },
      { match: 'Spine_02', rx: 20, ry: 18, offY: -0.02, col: 'rgba(158, 202, 255, 0.16)', stroke: 'rgba(158, 202, 255, 0.52)' },
      { match: 'Thigh_L', rx: 13, ry: 22, offY: -0.18, col: 'rgba(245, 158, 11, 0.20)', stroke: 'rgba(245, 158, 11, 0.65)' },
      { match: 'Thigh_R', rx: 13, ry: 22, offY: -0.18, col: 'rgba(245, 158, 11, 0.20)', stroke: 'rgba(245, 158, 11, 0.65)' },
      { match: 'Pouch', rx: 11, ry: 13, offY: 0.0, col: 'rgba(255, 200, 117, 0.30)', stroke: '#FFC875' },
    ];
    const FIBERS: Array<[string, string, number, string]> = [
      ['Pelvis', 'Knee_L', 0.06, '#E05A5A'],
      ['Pelvis', 'Knee_R', -0.06, '#E05A5A'],
      ['Spine_01', 'Spine_02', 0.04, '#7FB2E5'],
      ['Spine_02', 'UpperArm_L', 0.03, '#7FB2E5'],
      ['Spine_02', 'UpperArm_R', -0.03, '#7FB2E5'],
      ['Chest', 'Hand_L', 0.03, '#C85A5A'],
      ['Chest', 'Hand_R', -0.03, '#C85A5A'],
      ['Knee_L', 'Toe_L', 0.02, '#E05A5A'],
      ['Knee_R', 'Toe_R', -0.02, '#E05A5A'],
    ];

    let jointCache: Array<{ id: string; x: number; y: number }> = [];
    let raf = 0;
    let orbiting = false;
    let dragId: string | null = null;
    let dragPole: string | null = null;
    let lx = 0, ly = 0;

    const drawSkeleton = (pose: Map<string, { pos: V3 }>, bones: RigBone[], w: number, h: number, alpha: number, ghost: boolean) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      const links: Array<{ fromX: number; fromY: number; toX: number; toY: number; len: number; isSel: boolean }> = [];
      for (const b of bones) {
        if (!b.parentId) continue;
        const a = pose.get(b.parentId)?.pos;
        const c = pose.get(b.id)?.pos;
        if (!a || !c) continue;
        const sa = project(a, w, h);
        const sb = project(c, w, h);
        if (!sa || !sb) continue;
        const selId = rigRef.current.selectedBone;
        const isSel = !ghost && (b.id === selId || b.parentId === selId);
        const dx = sb.x - sa.x, dy = sb.y - sa.y;
        const len = Math.hypot(dx, dy) || 1;
        links.push({ fromX: sa.x, fromY: sa.y, toX: sb.x, toY: sb.y, len, isSel });
      }
      // AF joint size: average bone length * 0.12
      const totalLen = links.reduce((s, l) => s + l.len, 0);
      const jointSize = Math.max(1.5, (totalLen / Math.max(links.length, 1)) * 0.12);
      // Draw bones (double pyramid: wide at parent, tapering to point at child)
      for (const l of links) {
        const dx = l.toX - l.fromX, dy = l.toY - l.fromY;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        const px = -uy, py = ux;
        const w0 = jointSize * 1.5;
        const wx = l.fromX + ux * len * 0.12, wy = l.fromY + uy * len * 0.12;
        ctx.fillStyle = ghost ? 'rgba(158, 202, 255, 0.6)' : l.isSel ? '#9ECAFF' : '#7FB2E5';
        ctx.beginPath();
        ctx.moveTo(l.fromX, l.fromY);
        ctx.lineTo(wx + px * w0, wy + py * w0);
        ctx.lineTo(l.toX, l.toY);
        ctx.lineTo(wx - px * w0, wy - py * w0);
        ctx.closePath();
        ctx.fill();
      }
      // Joints are drawn once in the main render loop (single pass, AF sizing).
      ctx.restore();
    };

    const render = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;
      const W = Math.floor(rect.width), H = Math.floor(rect.height);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      const st = rigRef.current;
      const ov = overlaysRef.current;
      ctx.clearRect(0, 0, W, H);
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#1B2129');
      bg.addColorStop(1, '#14181F');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(130, 152, 178, 0.16)';
      ctx.lineWidth = 1;
      for (let i = -4; i <= 4; i++) {
        const a = project([i * 0.4, 0, -1.6], W, H);
        const b = project([i * 0.4, 0, 1.6], W, H);
        if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
        const c = project([-1.6, 0, i * 0.4], W, H);
        const d = project([1.6, 0, i * 0.4], W, H);
        if (c && d) { ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke(); }
      }
      const byName = new Map(st.bones.map((b: any) => [b.name, b]));
      const findBone = (n: string) => byName.get(n) ?? st.bones.find((x) => x.name.includes(n));
      const poseAt = (t: number, clipId: string = st.activeClip) => computePose(st.bones, t, clipId, t === st.time ? st.impulseKick : 0);
      if (st.onionSkin) drawSkeleton(poseAt(Math.max(0, st.time - 0.18)), st.bones, W, H, 0.55, true);
      const mixPoseMaps = (a: Map<string, { pos: V3; rot: number[][] }>, b: Map<string, { pos: V3; rot: number[][] }>, k: number) => {
        const out = new Map<string, { pos: V3; rot: number[][] }>();
        const norm3 = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
        for (const [id, bv] of b) {
          const av = a.get(id);
          if (!av) { out.set(id, bv); continue; }
          const pos: V3 = [av.pos[0] + (bv.pos[0] - av.pos[0]) * k, av.pos[1] + (bv.pos[1] - av.pos[1]) * k, av.pos[2] + (bv.pos[2] - av.pos[2]) * k];
          const m = bv.rot.map((row, i) => row.map((val, j) => av.rot[i][j] + (val - av.rot[i][j]) * k));
          const c0 = norm3([m[0][0], m[1][0], m[2][0]]);
          let c1 = norm3([m[0][1], m[1][1], m[2][1]]);
          const dot = c0[0] * c1[0] + c0[1] * c1[1] + c0[2] * c1[2];
          c1 = norm3([c1[0] - dot * c0[0], c1[1] - dot * c0[1], c1[2] - dot * c0[2]]);
          const c2 = [c0[1] * c1[2] - c0[2] * c1[1], c0[2] * c1[0] - c0[0] * c1[2], c0[0] * c1[1] - c0[1] * c1[0]];
          out.set(id, { pos, rot: [[c0[0], c1[0], c2[0]], [c0[1], c1[1], c2[1]], [c0[2], c1[2], c2[2]]] });
        }
        return out;
      };
      let pose = (() => {
        // Godot AnimationPlayer-style clip crossfade: default blend time 0.25s on switch.
        const curId = st.activeClip;
        const b = blendRef.current;
        if (b.clip !== curId) blendRef.current = { clip: curId, prev: b.clip || null, start: performance.now() };
        const bb = blendRef.current;
        const base = poseAt(st.time, curId);
        if (!bb.prev || bb.prev === curId) return base;
        const k = Math.min(1, (performance.now() - bb.start) / Math.max(1, xfadeRef.current));
        if (k >= 1) return base;
        const prevPose = poseAt(st.time, bb.prev);
        const out = new Map<string, { pos: V3; rot: number[][] }>();
        const norm3 = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
        for (const [id, v] of base) {
          const pv = prevPose.get(id);
          if (!pv) { out.set(id, v); continue; }
          const pos: V3 = [pv.pos[0] + (v.pos[0] - pv.pos[0]) * k, pv.pos[1] + (v.pos[1] - pv.pos[1]) * k, pv.pos[2] + (v.pos[2] - pv.pos[2]) * k];
          const m = v.rot.map((row, i) => row.map((val, j) => pv.rot[i][j] + (val - pv.rot[i][j]) * k));
          const c0 = norm3([m[0][0], m[1][0], m[2][0]]);
          let c1 = norm3([m[0][1], m[1][1], m[2][1]]);
          const dot = c0[0] * c1[0] + c0[1] * c1[1] + c0[2] * c1[2];
          c1 = norm3([c1[0] - dot * c0[0], c1[1] - dot * c0[1], c1[2] - dot * c0[2]]);
          const c2 = [c0[1] * c1[2] - c0[2] * c1[1], c0[2] * c1[0] - c0[0] * c1[2], c0[0] * c1[1] - c0[1] * c1[0]];
          out.set(id, { pos, rot: [[c0[0], c1[0], c2[0]], [c0[1], c1[1], c2[1]], [c0[2], c1[2], c2[2]]] });
        }
        return out;
      })();
      const sp = speedRef.current;
      if (sp.on) {
        const v = Math.min(1, Math.max(0, sp.v));
        const wWalk = v < 0.5 ? 1 - v * 2 : 0;
        const wJog = v < 0.5 ? v * 2 : (1 - v) * 2;
        const wSprint = v >= 0.5 ? (v - 0.5) * 2 : 0;
        let acc = poseAt(st.time, 'walk');
        if (wJog > 0) acc = mixPoseMaps(acc, poseAt(st.time, 'run'), Math.min(1, wJog / Math.max(0.001, wWalk + wJog)));
        if (wSprint > 0) acc = mixPoseMaps(acc, poseAt(st.time, 'sprint'), wSprint);
        pose = acc;
      } else {
        const b2 = blend2Ref.current;
        if (b2.id && b2.w > 0 && b2.id !== st.activeClip) pose = mixPoseMaps(pose, poseAt(st.time, b2.id), b2.w);
      }
      poseRef.current = pose;
      const pelvisBone = findBone('Pelvis') ?? st.bones.find((b) => b.id === 'bone_00');
      const pelvis = pelvisBone ? pose.get(pelvisBone.id)?.pos : undefined;
      if (ov.showCom && pelvis) {
        const top = project(pelvis, W, H);
        const bot = project([pelvis[0], 0, pelvis[2]], W, H);
        if (top && bot) {
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = '#63B85A';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(bot.x, bot.y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#63B85A';
          ctx.beginPath(); ctx.arc(bot.x, bot.y, 5, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
        for (const b of st.bones) {
          if (!b.name.includes('Foot')) continue;
          const fp = pose.get(b.id)?.pos;
          if (!fp || fp[1] >= 0.14) continue;
          const sp = project([fp[0], 0.01, fp[2]], W, H);
          if (sp) {
            ctx.strokeStyle = 'rgba(99, 184, 90, 0.85)';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.ellipse(sp.x, sp.y, 16, 7, 0, 0, Math.PI * 2); ctx.stroke();
          }
        }
      }
      drawSkeleton(pose, st.bones, W, H, 1.0, false);
      const pouchBone = st.bones.find((b) => b.name.includes('Pouch')) ?? st.bones.find((b) => b.jiggle);
      if (ov.showSoftTissue && pelvis && pouchBone) {
        const pp = pose.get(pouchBone.id)?.pos;
        const a = project(pelvis, W, H);
        const b = pp ? project(pp, W, H) : null;
        if (a && b) {
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = '#A8D8A8';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          ctx.restore();
        }
      }
      if (ov.showSoftTissue) {
        // Subtle steel-tinted anatomical volume envelopes (no orange per DESIGN.md)
        for (const b of st.bones) {
          if (!b.parentId) continue;
          const isTorso = /Pelvis|Hips|Lumbar|Thorax|Sternum|Chest|Spine_01|Spine_02|Abdomen/i.test(b.name);
          if (!isTorso) continue;
          const wp = pose.get(b.id)?.pos;
          const pp = pose.get(b.parentId)?.pos;
          if (!wp || !pp) continue;
          const sp = project([(wp[0] + pp[0]) * 0.5, (wp[1] + pp[1]) * 0.5, (wp[2] + pp[2]) * 0.5], W, H);
          const sa = project(pp, W, H);
          const sb = project(wp, W, H);
          if (!sp || !sa || !sb) continue;
          const ang = Math.atan2(sb.y - sa.y, sb.x - sa.x);
          const segPx = Math.hypot(sb.x - sa.x, sb.y - sa.y);
          const squash = 1 + (st.softSquash || 0.35) * Math.sin(st.time * 3.8) * 0.08;
          ctx.fillStyle = 'rgba(130, 175, 220, 0.10)';
          ctx.strokeStyle = b.id === st.selectedBone ? '#9ECAFF' : 'rgba(158, 202, 255, 0.32)';
          ctx.lineWidth = b.id === st.selectedBone ? 1.8 : 1.0;
          ctx.beginPath();
          ctx.ellipse(sp.x, sp.y, Math.max(8, segPx * 0.65 * squash), Math.max(6, segPx * 0.48 / squash), ang, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      if (ov.showMuscles) {
        // True anatomical Hill-type contracting fusiform muscles & silver-white tendons
        // matched to the active skeleton type (depth-sorted back-to-front).
        const skType = st.skeletonType ?? detectSkeletonType(st.bones);
        const muscles = SKELETON_MUSCLES[skType] ?? [];
        const restPose = computePose(st.bones, 0, 'rest_neutral_none', 0);
        const attachWorld = (pMap: Map<string, { pos: V3; rot: number[][] }>, boneName: string, tAlong: number, localOff: V3): V3 | null => {
          const bone = findBone(boneName);
          if (!bone) return null;
          const bw = pMap.get(bone.id);
          if (!bw) return null;
          const pw = bone.parentId ? pMap.get(bone.parentId) : null;
          const basePos: V3 = pw
            ? [
                pw.pos[0] + (bw.pos[0] - pw.pos[0]) * tAlong,
                pw.pos[1] + (bw.pos[1] - pw.pos[1]) * tAlong,
                pw.pos[2] + (bw.pos[2] - pw.pos[2]) * tAlong,
              ]
            : bw.pos;
          const worldOff = applyMat(bw.rot, localOff);
          return [basePos[0] + worldOff[0], basePos[1] + worldOff[1], basePos[2] + worldOff[2]];
        };
        const drawList: Array<{ z: number; pa: { x: number; y: number; z: number }; pb: { x: number; y: number; z: number }; rPx: number; strain: number }> = [];
        for (const m of muscles) {
          const oa = attachWorld(pose, m.originBone, m.originT, m.originLocalOffset);
          const ob = attachWorld(pose, m.insertBone, m.insertT, m.insertLocalOffset);
          const ra = attachWorld(restPose, m.originBone, m.originT, m.originLocalOffset);
          const rb = attachWorld(restPose, m.insertBone, m.insertT, m.insertLocalOffset);
          if (!oa || !ob) continue;
          const pa = project(oa, W, H);
          const pb = project(ob, W, H);
          if (!pa || !pb) continue;
          const lenNow = Math.hypot(ob[0] - oa[0], ob[1] - oa[1], ob[2] - oa[2]);
          const lenRest = ra && rb ? Math.max(0.03, Math.hypot(rb[0] - ra[0], rb[1] - ra[1], rb[2] - ra[2])) : lenNow;
          const ratio = Math.max(0.55, lenNow / lenRest);
          const strain = Math.max(-0.35, Math.min(0.45, (lenRest - lenNow) / lenRest));
          const bulgeR = (m.radiusM / Math.sqrt(ratio)) * (H * 0.92) / Math.max(0.8, (pa.z + pb.z) * 0.5);
          drawList.push({ z: (pa.z + pb.z) * 0.5, pa, pb, rPx: Math.max(2.2, Math.min(18, bulgeR)), strain });
        }
        drawList.sort((a, b) => b.z - a.z);
        for (const d of drawList) {
          const dx = d.pb.x - d.pa.x;
          const dy = d.pb.y - d.pa.y;
          const lenPx = Math.hypot(dx, dy) || 1;
          const ux = dx / lenPx, uy = dy / lenPx;
          const nx = -uy, ny = ux;
          // Silver-white proximal & distal tendons (outer 18% each end)
          const t1x = d.pa.x + ux * lenPx * 0.18, t1y = d.pa.y + uy * lenPx * 0.18;
          const t2x = d.pb.x - ux * lenPx * 0.18, t2y = d.pb.y - uy * lenPx * 0.18;
          const mx = (t1x + t2x) * 0.5, my = (t1y + t2y) * 0.5;
          ctx.strokeStyle = 'rgba(204, 218, 236, 0.88)';
          ctx.lineWidth = Math.max(1.2, d.rPx * 0.28);
          ctx.beginPath();
          ctx.moveTo(d.pa.x, d.pa.y); ctx.lineTo(t1x, t1y);
          ctx.moveTo(t2x, t2y); ctx.lineTo(d.pb.x, d.pb.y);
          ctx.stroke();

          // Fusiform contracting muscle belly (maroon relaxed -> crimson contracted)
          const act = Math.max(0, Math.min(1, (d.strain + 0.15) / 0.5));
          const rCol = Math.round(108 + act * 112);
          const gCol = Math.round(38 + act * 34);
          const bCol = Math.round(52 + act * 32);
          ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, 0.82)`;
          ctx.strokeStyle = `rgba(${Math.min(255, rCol + 26)}, ${Math.min(255, gCol + 22)}, ${Math.min(255, bCol + 24)}, 0.92)`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(t1x, t1y);
          ctx.quadraticCurveTo(mx + nx * d.rPx, my + ny * d.rPx, t2x, t2y);
          ctx.quadraticCurveTo(mx - nx * d.rPx, my - ny * d.rPx, t1x, t1y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Subtle longitudinal muscle fiber striations
          ctx.strokeStyle = 'rgba(255, 220, 225, 0.22)';
          ctx.lineWidth = 0.6;
          for (const f of [-0.38, 0, 0.38]) {
            ctx.beginPath();
            ctx.moveTo(t1x, t1y);
            ctx.quadraticCurveTo(mx + nx * d.rPx * f, my + ny * d.rPx * f, t2x, t2y);
            ctx.stroke();
          }
        }
      }
      jointCache = [];
      const avgSeg = (() => {
        let tot = 0;
        let n = 0;
        for (const b of st.bones) {
          if (!b.parentId) continue;
          const pa = pose.get(b.parentId)?.pos;
          const pb = pose.get(b.id)?.pos;
          if (!pa || !pb) continue;
          const sa = project(pa, W, H);
          const sb = project(pb, W, H);
          if (!sa || !sb) continue;
          tot += Math.hypot(sb.x - sa.x, sb.y - sa.y);
          n++;
        }
        return n ? tot / n : 24;
      })();
      const jointSizePx = Math.max(2, avgSeg * 0.12);
      for (const b of st.bones) {
        const wp = pose.get(b.id)?.pos;
        if (!wp) continue;
        const sp = project(wp, W, H);
        if (!sp) continue;
        jointCache.push({ id: b.id, x: sp.x, y: sp.y });
        const isSel = b.id === st.selectedBone;
        ctx.fillStyle = isSel ? '#9ECAFF' : b.name.includes('Pouch') ? '#A8D8A8' : '#CFE5FF';
        const hasChild = st.bones.some((x) => x.parentId === b.id);
        const jr = jointSizePx * (hasChild ? 1 : 0.65) + (isSel ? 1.5 : 0);
        if (b.shapeKind === 'box') {
          ctx.fillRect(sp.x - jr, sp.y - jr, jr * 2, jr * 2);
        } else if (b.shapeKind === 'line') {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, b.shapeKind === 'sphere' ? jr + 1.5 : jr, 0, Math.PI * 2);
          ctx.fill();
        }
        if (b.jiggle && b.parentId) {
          const pp = pose.get(b.parentId)?.pos;
          const spp = pp ? project(pp, W, H) : null;
          if (spp) {
            const ampJ = Math.min(1, Math.max(0, b.jiggleAmp ?? 0.5));
            const lag = Math.sin(st.time * 7 + sp.x * 0.01) * 5 * ampJ;
            ctx.fillStyle = 'rgba(168, 216, 168, 0.30)';
            ctx.strokeStyle = 'rgba(168, 216, 168, 0.85)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.ellipse((spp.x + sp.x) / 2 + lag, (spp.y + sp.y) / 2, 13 * ampJ + 6, 9 * ampJ + 4, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
        if (isSel) {
          ctx.strokeStyle = '#E05A5A'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.ellipse(sp.x, sp.y, 18, 12, 0.25, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = '#63B85A';
          ctx.beginPath(); ctx.ellipse(sp.x, sp.y, 14, 20, -0.2, 0, Math.PI * 2); ctx.stroke();
        }
      }
      if (rigToolRef.current === 'IKTarget') {
        for (const [, tp] of ikTargetsRef.current) {
          const sp = project(tp, W, H);
          if (!sp) continue;
          ctx.strokeStyle = '#9ECAFF'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.arc(sp.x, sp.y, 9, 0, Math.PI * 2); ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(sp.x - 13, sp.y); ctx.lineTo(sp.x - 5, sp.y);
          ctx.moveTo(sp.x + 5, sp.y); ctx.lineTo(sp.x + 13, sp.y);
          ctx.moveTo(sp.x, sp.y - 13); ctx.lineTo(sp.x, sp.y - 5);
          ctx.moveTo(sp.x, sp.y + 5); ctx.lineTo(sp.x, sp.y + 13);
          ctx.stroke();
        }
        for (const [, pp] of ikPolesRef.current) {
          const sp2 = project(pp, W, H);
          if (!sp2) continue;
          ctx.strokeStyle = '#FF897D'; ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(sp2.x, sp2.y - 10);
          ctx.lineTo(sp2.x + 10, sp2.y);
          ctx.lineTo(sp2.x, sp2.y + 10);
          ctx.lineTo(sp2.x - 10, sp2.y);
          ctx.closePath();
          ctx.stroke();
        }
      }
    };

    const loop = () => { raf = requestAnimationFrame(loop); render(); };
    raf = requestAnimationFrame(loop);

    const onPointerDown = (e: PointerEvent) => {
      lx = e.clientX; ly = e.clientY;
      if (e.button === 2 || e.button === 1 || e.altKey) { orbiting = true; return; }
      if (rigToolRef.current === 'IKTarget') {
        const rect0 = canvas.getBoundingClientRect();
        const sx0 = e.clientX - rect0.left, sy0 = e.clientY - rect0.top;
        for (const [endName, tp] of ikPolesRef.current) {
          const sp = project(tp, canvas.width, canvas.height);
          if (sp && Math.hypot(sp.x - sx0, sp.y - sy0) < 16) { dragPole = endName; return; }
        }
      }
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      let best: string | null = null, bestD = 22;
      for (const j of jointCache) {
        const d = Math.hypot(j.x - sx, j.y - sy);
        if (d < bestD) { bestD = d; best = j.id; }
      }
      if (best) {
        dragId = best;
        const picked = rigRef.current.bones.find((b) => b.id === best);
        setRigState((r) => ({ ...r, selectedBone: best!, kp: picked?.kp ?? r.kp, kd: picked?.kd ?? r.kd }));
      }
    };
    const solveLimbToTarget = (endName: string, T: V3) => {
      const stNow = rigRef.current;
      const pairs: Record<string, [string, string]> = {
        Foot_L: ['Thigh_L', 'Knee_L'], Foot_R: ['Thigh_R', 'Knee_R'],
        Hand_L: ['UpperArm_L', 'ForeArm_L'], Hand_R: ['UpperArm_R', 'ForeArm_R'],
      };
      const pair = pairs[endName];
      if (!pair) return;
      const poseNow = computePose(stNow.bones, stNow.time, stNow.activeClip, stNow.impulseKick);
      const byNameNow = new Map(stNow.bones.map((b: any) => [b.name, b]));
      const rootB = byNameNow.get(pair[0]);
      const midB = byNameNow.get(pair[1]);
      const endB = byNameNow.get(endName);
      if (!rootB || !midB || !endB) return;
      const H = poseNow.get(rootB.id)?.pos;
      const M = poseNow.get(midB.id)?.pos;
      const E = poseNow.get(endB.id)?.pos;
      if (!H || !M || !E) return;
      const L1 = Math.hypot(M[0] - H[0], M[1] - H[1], M[2] - H[2]) || 0.01;
      const L2 = Math.hypot(E[0] - M[0], E[1] - M[1], E[2] - M[2]) || 0.01;
      const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const normV = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
      const addS = (a: V3, v: V3, s: number): V3 => [a[0] + v[0] * s, a[1] + v[1] * s, a[2] + v[2] * s];
      let polePos = ikPolesRef.current.get(endName);
      if (!polePos) {
        polePos = [M[0], M[1] + 0.05, M[2] + (endName.startsWith('Hand') ? -0.35 : 0.35)];
        ikPolesRef.current.set(endName, polePos);
      }
      const axis = normV(sub(T, H));
      const dFull = Math.hypot(T[0] - H[0], T[1] - H[1], T[2] - H[2]) || 0.001;
      const d = Math.min(Math.max(dFull, Math.abs(L1 - L2) + 0.001), L1 + L2 - 0.001);
      const aDist = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
      const hgt = Math.sqrt(Math.max(0, L1 * L1 - aDist * aDist));
      const poleVec = sub(polePos, H);
      const along = poleVec[0] * axis[0] + poleVec[1] * axis[1] + poleVec[2] * axis[2];
      let poleDir = normV([poleVec[0] - axis[0] * along, poleVec[1] - axis[1] * along, poleVec[2] - axis[2] * along]);
      if (!Number.isFinite(poleDir[0]) || (poleDir[0] === 0 && poleDir[1] === 0 && poleDir[2] === 0)) poleDir = normV(sub(M, H));
      const pM: V3 = addS(addS(H, axis, aDist), poleDir, hgt);
      const pE: V3 = addS(H, axis, d);
      const poseRootRot = poseNow.get(rootB.id)?.rot;
      const poseMidRot = poseNow.get(midB.id)?.rot;
      if (!poseRootRot || !poseMidRot) return;
      const qOf = (m: number[][]) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(m[0][0], m[0][1], m[0][2], 0, m[1][0], m[1][1], m[1][2], 0, m[2][0], m[2][1], m[2][2], 0, 0, 0, 0, 1));
      const deltaQuat = (from: V3, to: V3) => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(from[0], from[1], from[2]).normalize(), new THREE.Vector3(to[0], to[1], to[2]).normalize());
      const qRootWorldNew = deltaQuat(sub(M, H), sub(pM, H)).multiply(qOf(poseRootRot));
      const qMidWorldNew = deltaQuat(sub(E, M), sub(pE, pM)).multiply(qOf(poseMidRot));
      const parentRotM = rootB.parentId ? poseNow.get(rootB.parentId)?.rot : undefined;
      const parentQ = parentRotM ? qOf(parentRotM) : new THREE.Quaternion();
      const toEulerDeg = (qLocal: THREE.Quaternion): [number, number, number] => {
        const eu = new THREE.Euler().setFromQuaternion(qLocal, 'XYZ');
        return [eu.x * 180 / Math.PI, eu.y * 180 / Math.PI, eu.z * 180 / Math.PI];
      };
      const rootEuler = toEulerDeg(parentQ.clone().invert().multiply(qRootWorldNew));
      const midEuler = toEulerDeg(qRootWorldNew.clone().invert().multiply(qMidWorldNew));
      setRigState((r) => ({
        ...r,
        bones: r.bones.map((b: any) => {
          if (b.id === rootB.id) return { ...b, rot: rootEuler };
          if (b.id === midB.id) return { ...b, rot: midEuler };
          return b;
        }),
      }));
    };

    const onPointerMove = (e: PointerEvent) => {
      // Drag a joint to rotate it: vertical drag = Rot X (swing), horizontal = Rot Z (roll).
      // IK Target tool: dragging a Foot/Hand end effector runs analytic two-bone IK
      // (law of cosines, reach clamped, knee-forward / elbow-back pole) on its chain.
      if (dragPole && !orbiting) {
        const dx = e.clientX - lx, dy = e.clientY - ly;
        lx = e.clientX; ly = e.clientY;
        const cur = ikPolesRef.current.get(dragPole);
        if (cur) {
          ikPolesRef.current.set(dragPole, [cur[0] + dx * 0.004, cur[1] - dy * 0.004, cur[2] + dx * 0.002]);
          const T = ikTargetsRef.current.get(dragPole);
          if (T) solveLimbToTarget(dragPole, T);
        }
        return;
      }
      if (dragId && !orbiting) {
        const dx = e.clientX - lx, dy = e.clientY - ly;
        const id = dragId;
        lx = e.clientX; ly = e.clientY;
        const stNow = rigRef.current;
        const dragged = stNow.bones.find((b) => b.id === id);
        const ikHitRaw = rigToolRef.current === 'IKTarget' && dragged
          ? ([
              ['Thigh_L', 'Knee_L', 'Foot_L'], ['Thigh_R', 'Knee_R', 'Foot_R'],
              ['UpperArm_L', 'ForeArm_L', 'Hand_L'], ['UpperArm_R', 'ForeArm_R', 'Hand_R'],
            ] as const).find((p) => p[2] === dragged.name)
          : undefined;
        const limbKeyOf = (endName: string) => (endName === 'Foot_L' ? 'legL' : endName === 'Foot_R' ? 'legR' : endName === 'Hand_L' ? 'armL' : 'armR');
        const ikHit = ikHitRaw && (ikWeightsRef.current.get(limbKeyOf(ikHitRaw[2])) ?? 1) === 1 ? ikHitRaw : undefined;
        const fingerChain = rigToolRef.current === 'IKTarget' && dragged ? (({
          FingerTip_L: ['Hand_L', 'Finger_L', 'FingerMid_L', 'FingerTip_L'],
          FingerTip_R: ['Hand_R', 'Finger_R', 'FingerMid_R', 'FingerTip_R'],
        } as Record<string, string[]>)[dragged.name] ?? null) : null;
        if (fingerChain) {
          // CCD solver for the 3-bone finger chain (iterative aim per joint).
          const byNameNow = new Map(stNow.bones.map((b: any) => [b.name, b]));
          const chain = fingerChain.map((n) => byNameNow.get(n)).filter((b): b is RigBone => !!b);
          if (chain.length === 4) {
            const tipId = chain[3].id;
            const pose0 = computePose(stNow.bones, stNow.time, stNow.activeClip, stNow.impulseKick);
            const tipPos = pose0.get(tipId)?.pos;
            if (tipPos) {
              const target: V3 = [tipPos[0] + dx * 0.003, tipPos[1] - dy * 0.003, tipPos[2] + dx * 0.0015];
              const work = stNow.bones.map((b: any) => ({ ...b, rot: [...b.rot] as [number, number, number] }));
              const qOf2 = (m: number[][]) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(m[0][0], m[0][1], m[0][2], 0, m[1][0], m[1][1], m[1][2], 0, m[2][0], m[2][1], m[2][2], 0, 0, 0, 0, 1));
              for (let iter = 0; iter < 6; iter++) {
                for (let ci = chain.length - 2; ci >= 0; ci--) {
                  const joint = work.find((b) => b.id === chain[ci].id)!;
                  const poseI = computePose(work, stNow.time, stNow.activeClip, stNow.impulseKick);
                  const jp = poseI.get(joint.id)?.pos;
                  const ep = poseI.get(tipId)?.pos;
                  if (!jp || !ep) continue;
                  const toEnd = new THREE.Vector3(ep[0] - jp[0], ep[1] - jp[1], ep[2] - jp[2]);
                  const toTgt = new THREE.Vector3(target[0] - jp[0], target[1] - jp[1], target[2] - jp[2]);
                  if (toEnd.lengthSq() < 1e-10 || toTgt.lengthSq() < 1e-10) continue;
                  const dq = new THREE.Quaternion().setFromUnitVectors(toEnd.normalize(), toTgt.normalize());
                  const wOld = qOf2(poseI.get(joint.id)!.rot);
                  const wNew = dq.multiply(wOld);
                  const parent = joint.parentId ? work.find((b) => b.id === joint.parentId) : undefined;
                  const parentQ = parent ? qOf2(poseI.get(parent.id)!.rot) : new THREE.Quaternion();
                  const eu = new THREE.Euler().setFromQuaternion(parentQ.invert().multiply(wNew), 'XYZ');
                  joint.rot = [eu.x * 180 / Math.PI, eu.y * 180 / Math.PI, eu.z * 180 / Math.PI];
                }
              }
              setRigState((r) => ({ ...r, bones: work }));
            }
          }
          return;
        }
        if (ikHit) {
          const endB2 = stNow.bones.find((b) => b.name === ikHit[2] || b.id === ikHit[2]);
          const pose0 = computePose(stNow.bones, stNow.time, stNow.activeClip, stNow.impulseKick);
          const E0 = endB2 ? pose0.get(endB2.id)?.pos : undefined;
          if (endB2 && E0) {
            const storedT = ikTargetsRef.current.get(endB2.name);
            const baseT: V3 = storedT ?? E0;
            const T: V3 = [baseT[0] + dx * 0.004, baseT[1] - dy * 0.004, baseT[2] + dx * 0.002];
            ikTargetsRef.current.set(endB2.name, T);
            solveLimbToTarget(endB2.name, T);
          }
          return;
        }
        setRigState((r) => ({
          ...r,
          bones: r.bones.map((b: any) =>
            b.id === id ? { ...b, rot: [b.rot[0] + dy * 0.5, b.rot[1], b.rot[2] + dx * 0.5] as [number, number, number] } : b
          ),
        }));
        return;
      }
      if (!orbiting) return;
      camRef.current.yaw -= (e.clientX - lx) * 0.012;
      camRef.current.pitch = Math.max(0.05, Math.min(1.2, camRef.current.pitch + (e.clientY - ly) * 0.01));
      lx = e.clientX; ly = e.clientY;
    };
    const onPointerUp = () => { orbiting = false; dragId = null; dragPole = null; };
    const onContextMenu = (e: Event) => e.preventDefault();
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camRef.current.dist = Math.max(2.4, Math.min(8.5, camRef.current.dist + e.deltaY * 0.004));
    };
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [setRigState]);

  // Advance playback clock & decay lateral impulse
  useEffect(() => {
    if (!rigState.playing && rigState.impulseKick <= 0) return;
    const dur = activeClip?.durationSec ?? 4.0;
    const t = window.setInterval(() => {
      setRigState((r) => {
        const next: RigState = {
          ...r,
          time: r.playing
            ? rootTravelRef.current
              ? Number(Math.min(dur, r.time + 0.03).toFixed(2))
              : Number(((r.time + 0.03) % dur).toFixed(2))
            : r.time,
          playing: rootTravelRef.current && r.playing && r.time + 0.03 >= dur ? false : r.playing,
          impulseKick: r.impulseKick < 0.02 ? 0 : Number((r.impulseKick * 0.88).toFixed(3)),
        };
        // Animation state machine: conditioned clip→clip transitions,
        // evaluated every tick against animParams (+ builtins
        // speed/time). Firing applies the target clip's scene tracks +
        // keyframes and crossfades from the previous tracks.
        const transitions = next.animTransitions ?? [];
        if (transitions.length > 0) {
          const params: Record<string, number> = {
            speed: next.playing ? 1 : 0,
            time: next.time,
            ...(next.animParams ?? {}),
          };
          const tr = transitions.find((t) => {
            if (t.from !== next.activeClip) return false;
            const pv = params[t.param] ?? 0;
            switch (t.op) {
              case '>':
                return pv > t.value;
              case '<':
                return pv < t.value;
              case '>=':
                return pv >= t.value;
              case '<=':
                return pv <= t.value;
              case '==':
                return Math.abs(pv - t.value) < 1e-6;
              default:
                return false;
            }
          });
          if (tr && tr.to !== next.activeClip) {
            const clip = next.clips.find((c) => c.id === tr.to);
            if (clip) {
              return {
                ...next,
                activeClip: tr.to,
                time: 0,
                playing: true,
                xfadeFromTracks: next.tracks,
                xfadeMs: next.xfadeMs ?? 250,
                tracks: clip.sceneTracks ?? next.tracks,
                keyframes: clip.keyframes ?? next.keyframes,
              };
            }
          }
        }

        // Animation layers & blend tree evaluation (Step 13)
        // If we have a root blend tree, evaluate it and compose layers
        if (next.rootBlendTree) {
          const params: Record<string, number> = {
            speed: next.playing ? 1 : 0,
            time: next.time,
            direction: 0, // TODO: add direction from agent velocity
            slope: 0,     // TODO: add ground slope
            ...(next.animParams ?? {}),
          };
          
          // Evaluate base blend tree
          let baseTracks = evaluateBlendTree(next.rootBlendTree, params, next.clips, next.bones);
          
          // Apply layers on top
          if (next.animLayers && next.animLayers.length > 0) {
            const layerTracks = next.animLayers.map(layer => ({
              type: layer.type,
              weight: layer.weight ?? 1.0,
              mask: layer.mask,
              tracks: evaluateBlendTree(layer.blendTree, params, next.clips, next.bones)
            }));
            baseTracks = composeLayers(baseTracks, layerTracks);
          }
          
          // Update tracks if different
          if (baseTracks.length > 0) {
            next.tracks = baseTracks;
          }
        }

        return next;
      });
    }, 30);
    return () => window.clearInterval(t);
  }, [rigState.playing, rigState.impulseKick, activeClip?.durationSec, setRigState]);

  const durationSec = activeClip?.durationSec ?? 4.0;
  const simErrDeg = Number(
    (1.1 + Math.abs(Math.sin(rigState.time * 3.1)) * 0.8 + rigState.impulseKick * 6.4).toFixed(1)
  );
  const liveTorque = Number(
    (selectedBone ? (selectedBone.kp * simErrDeg * Math.PI) / 180 + 58.2 : 62.4).toFixed(1)
  );
  const jiggleDispMm = Number(
    ((1 - rigState.softRigidity * 0.5) * (12.4 + Math.abs(Math.sin(rigState.time * 4)) * 4.5 + rigState.impulseKick * 18)).toFixed(1)
  );
  const rigidityNm = Math.round(rigState.softRigidity * 400);
  const dampingNsm = Number((rigState.softDamping * 30).toFixed(1));

  const tracks = [
    { label: 'Pelvis.Position.Y', color: 'text-on-surface' },
    { label: `${selectedBone?.name ?? 'Thigh_L'}.Rotation.X`, color: 'text-primary' },
    { label: 'Knee_L.PD_Muscle.Torque', color: 'text-success' },
    { label: 'Spine_02.PD_Muscle.Kp_Kd', color: 'text-tertiary' },
    { label: 'SoftTissue.Jiggle.Disp', color: 'text-primary' },
    { label: 'Foot_L.Contact.Force', color: 'text-on-surface-variant' },
  ];

  const [ualClips, setUalClips] = useState<string[]>([]);
  const [ualCat, setUalCat] = useState<'all' | 'locomotion' | 'work' | 'combat' | 'sit'>('all');
  const [selectedUalClip, setSelectedUalClip] = useState<string>('Idle');
  useEffect(() => {
    void ensureUalLoaded().then((src) => {
      if (src) setUalClips(getUalClipNames());
    });
  }, []);
  const filteredUalClips = useMemo(() => {
    if (ualCat === 'all') return ualClips;
    if (ualCat === 'locomotion') return ualClips.filter((c) => /walk|jog|sprint|run|jump|fall|roll|swim|crouch_fwd|push/i.test(c));
    if (ualCat === 'work') return ualClips.filter((c) => /idle|talk|interact|pick|fix|dance|yes|no|wave|work/i.test(c));
    if (ualCat === 'combat') return ualClips.filter((c) => /sword|punch|hit|death|spell|attack|block|shoot/i.test(c));
    return ualClips.filter((c) => /sit|crouch|kneel|sleep/i.test(c));
  }, [ualClips, ualCat]);

  return (
    <div className="flex h-full w-full min-h-0 bg-surface-dim select-none">
      {/* LEFT DOCK: SKELETON SWITCHER + HIERARCHY + ANIMATION CLIPS */}
      <aside className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden border-r border-outline-variant bg-surface-container-low" style={{ width: rigLeftW }}>
        {/* Prominent Skeleton Switcher + Reset */}
        <div className="flex shrink-0 flex-col gap-1 border-b border-outline-variant bg-surface-container px-gutter-sm py-gutter-xs">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-on-surface-variant">Active Skeleton</span>
            <button
              type="button"
              onClick={resetRigToHumanoid}
              className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
            >
              Reset Rig
            </button>
          </div>
          <select
            aria-label="Skeleton type switcher"
            value={activeSkeletonType}
            onChange={(e) => applyCreaturePreset(e.target.value)}
            className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1 font-mono text-mono-xs text-on-surface focus:border-primary focus:outline-none"
          >
            {(Object.keys(SKELETON_LABELS) as SkeletonType[]).map((k) => (
              <option key={k} value={k}>{SKELETON_LABELS[k]}</option>
            ))}
          </select>
          {activeSkeletonType === 'humanoid' && ualClips.length > 0 && (
            <div className="flex flex-col gap-1 pt-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-mono-xs text-primary">
                  UAL Library · {ualClips.length} Clips
                </span>
                <select
                  aria-label="UAL clip category"
                  value={ualCat}
                  onChange={(e) => setUalCat(e.target.value as any)}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 font-mono text-[10px] text-on-surface-variant"
                >
                  <option value="all">All</option>
                  <option value="locomotion">Locomotion</option>
                  <option value="work">Work/Social</option>
                  <option value="combat">Combat</option>
                  <option value="sit">Sit/Crouch</option>
                </select>
              </div>
              <select
                aria-label="UAL animation clip library"
                value={selectedUalClip}
                onChange={(e) => setSelectedUalClip(e.target.value)}
                className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-mono text-mono-xs text-on-surface focus:border-primary focus:outline-none"
              >
                {filteredUalClips.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setUalPreview((p) => ({ ...p, clip: selectedUalClip, paused: false, scrub: null, targetMode: 'all' }))}
                  className={`flex-1 rounded-xs border px-1 py-0.5 font-mono text-[10px] ${
                    ualPreview.clip === selectedUalClip ? 'border-primary bg-primary/20 text-primary' : 'border-outline-variant bg-surface-container-high text-on-surface hover:border-primary'
                  }`}
                >
                  Preview Live
                </button>
                <button
                  type="button"
                  onClick={() => setUalPreview((p) => ({ ...p, paused: !p.paused }))}
                  disabled={!ualPreview.clip}
                  className="rounded-xs border border-outline-variant bg-surface-container-high px-1.5 py-0.5 font-mono text-[10px] text-on-surface hover:border-primary disabled:opacity-40"
                >
                  {ualPreview.paused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  onClick={() => setUalPreview((p) => ({ ...p, clip: null, scrub: null }))}
                  className="rounded-xs border border-outline-variant bg-surface-container px-1.5 py-0.5 font-mono text-[10px] text-on-surface-variant hover:border-primary hover:text-on-surface"
                >
                  Auto AI
                </button>
              </div>
            </div>
          )}
        </div>
        {/* Skeleton Hierarchy */}
        <section className="flex min-h-0 shrink-0 flex-col overflow-hidden" style={{ height: skeletonHeight }}>
          <div className="relative flex shrink-0 flex-col gap-gutter-xs border-b border-outline-variant bg-surface-container-lowest px-gutter-sm py-gutter-xs">
            <div className="flex min-w-0 items-baseline gap-gutter-sm">
              <span className="font-title text-title-sm leading-none text-on-surface">Skeleton</span>
              <span className="font-mono text-mono-sm leading-none text-primary">
                {rigState.bones.length} Bones
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-gutter-xs">
              <input ref={rigFileInputRef} type="file" accept=".glb,.gltf" className="hidden" onChange={onRigFilePicked} />
              <button
                type="button"
                onClick={() => rigFileInputRef.current?.click()}
                title="Import rig, bones and animation clips (.glb/.gltf — e.g. AssetFurnace exports)"
                className="flex h-5 w-5 items-center justify-center rounded-xs border border-outline-variant bg-surface-container-high text-on-surface hover:border-primary hover:text-primary"
              >
                <span className="material-symbols-outlined text-[13px] leading-none" aria-hidden="true">
                  upload
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowAddBoneMenu((v) => !v)}
                title="Add Bone to Selected (choose kind)"
                className="flex h-5 w-5 items-center justify-center rounded-xs border border-outline-variant bg-surface-container-high text-on-surface hover:border-primary hover:text-primary"
              >
                <span className="material-symbols-outlined text-[13px] leading-none" aria-hidden="true">
                  add
                </span>
              </button>
              <button
                type="button"
                disabled={!selectedBone || selectedBone.parentId === null}
                onClick={() => selectedBone && removeRigBone(selectedBone.id)}
                title="Remove Selected Bone"
                className="flex h-5 w-5 items-center justify-center rounded-xs border border-outline-variant bg-surface-container-high text-on-surface-variant hover:border-error hover:text-error disabled:opacity-35"
              >
                <span className="material-symbols-outlined text-[13px] leading-none" aria-hidden="true">
                  remove
                </span>
              </button>
            </div>
            {showAddBoneMenu ? (
              <div className="absolute right-gutter-sm top-full z-30 flex w-48 flex-col border border-outline-variant bg-surface-container-high py-1 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    addBoneKind('pd');
                    setShowAddBoneMenu(false);
                  }}
                  className="px-gutter-sm py-gutter-2xs text-left font-body text-body-sm text-on-surface hover:bg-surface-container"
                >
                  PD Muscle Bone
                </button>
                <button
                  type="button"
                  onClick={() => {
                    addBoneKind('soft');
                    setShowAddBoneMenu(false);
                  }}
                  className="px-gutter-sm py-gutter-2xs text-left font-body text-body-sm text-on-surface hover:bg-surface-container"
                >
                  Soft Jiggle Bone
                </button>
                <button
                  type="button"
                  onClick={() => {
                    addBoneKind('rigid');
                    setShowAddBoneMenu(false);
                  }}
                  className="px-gutter-sm py-gutter-2xs text-left font-body text-body-sm text-on-surface hover:bg-surface-container"
                >
                  Rigid Connector
                </button>
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-gutter-xs border-b border-outline-variant p-gutter-xs">
            <input
              type="text"
              value={boneFilter}
              onChange={(e) => setBoneFilter(e.target.value)}
              placeholder="Filter Bones..."
              className="w-full rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-body text-body-sm text-on-surface placeholder:text-on-surface-variant"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-gutter-2xs font-mono text-mono-sm">
            {orderedTreeBones.map(({ bone, depth }) => {
              const active = rigState.selectedBone === bone.id;
              return (
                <div
                  key={bone.id}
                  onClick={() =>
                    setRigState((r) => ({
                      ...r,
                      selectedBone: bone.id,
                      kp: bone.kp,
                      kd: bone.kd,
                    }))
                  }
                  style={{ paddingLeft: `${8 + depth * 10}px` }}
                  className={`group flex cursor-pointer items-center justify-between pr-gutter-xs py-gutter-2xs ${
                    active
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface hover:bg-surface-container-high'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-gutter-2xs">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        active ? 'bg-tertiary' : bone.parentId === null ? 'bg-primary' : 'bg-outline'
                      }`}
                    />
                    <span className="truncate">{bone.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-gutter-2xs">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        addRigBone(bone.id);
                      }}
                      title={`Add child bone under ${bone.name}`}
                      className="hidden text-on-surface-variant hover:text-primary group-hover:inline-flex"
                    >
                      <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                        add
                      </span>
                    </button>
                    {bone.parentId !== null && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRigBone(bone.id);
                        }}
                        title={`Remove ${bone.name}`}
                        className="hidden text-on-surface-variant hover:text-error group-hover:inline-flex"
                      >
                        <span className="material-symbols-outlined text-[12px]" aria-hidden="true">
                          close
                        </span>
                      </button>
                    )}
                    <span className="text-mono-xs text-on-surface-variant">
                      {bone.parentId ? bone.id : 'root'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <PanelResizeRail
          orientation="horizontal"
          size={skeletonHeight}
          minSize={120}
          maxSize={560}
          onResize={setSkeletonHeight}
        />

        {/* Animation Clips */}
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between border-b border-outline-variant bg-surface-container-lowest px-gutter-sm py-gutter-xs">
            <span className="font-title text-title-sm text-on-surface">Animation Clips</span>
            <div className="flex items-center gap-gutter-xs">
              <input ref={npzFileInputRef} type="file" accept=".npz" className="hidden" onChange={onNpzFilePicked} />
              <button type="button" onClick={() => npzFileInputRef.current?.click()} title="Import Kimodo motion (.npz) — real quaternion playback (world-turn retarget preview)" className="rounded-xs border border-outline-variant bg-surface-container-high px-1.5 py-0.5 font-mono text-mono-sm text-on-surface hover:border-primary">NPZ</button>
              <button
                type="button"
                onClick={() => addRigClip()}
                className="rounded-xs border border-outline-variant bg-surface-container-high px-1.5 py-0.5 font-mono text-mono-sm text-on-surface hover:border-primary"
              >
                + Clip
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-gutter-2xs overflow-y-auto p-gutter-xs font-mono text-mono-sm">
            {rigState.clips.map((clip) => {
              const active = rigState.activeClip === clip.id;
              return (
                <button
                  key={clip.id}
                  type="button"
                  onClick={() => setRigState((r) => ({ ...r, activeClip: clip.id, time: 0, playing: true }))}
                  className={`flex items-center justify-between rounded-xs px-gutter-sm py-gutter-xs text-left ${
                    active
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  <span className="truncate">{clip.name}</span>
                  <span
                    className={`shrink-0 text-mono-xs ${
                      clip.tag === 'IK+PD'
                        ? 'text-success'
                        : clip.name.includes('impulse')
                          ? 'text-tertiary'
                          : active
                            ? 'text-primary'
                            : ''
                    }`}
                  >
                    {clip.tag}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex shrink-0 flex-col gap-gutter-xs border-t border-outline-variant p-gutter-xs">
            <div className="flex items-center justify-between">
              <span className="font-title text-title-sm text-on-surface">Blend2</span>
              <span className="font-mono text-mono-sm text-primary tabular-nums">{Math.round(blendWeight * 100)}%</span>
            </div>
            <select value={blendClipId} onChange={(e) => setBlendClipId(e.target.value)} className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface">
              <option value="">(off)</option>
              {rigState.clips.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input type="range" min={0} max={100} value={Math.round(blendWeight * 100)} onChange={(e) => setBlendWeight(Number(e.target.value) / 100)} className="w-full" />
            <label className="flex items-center gap-gutter-xs font-body text-body-sm text-on-surface">
              <input type="checkbox" checked={speedBlendOn} onChange={(e) => setSpeedBlendOn(e.target.checked)} className="accent-[#7DD87D]" />
              Speed BlendSpace1D (Walk→Jog→Sprint)
            </label>
            {speedBlendOn && (
              <input type="range" min={0} max={100} value={Math.round(speedBlendVal * 100)} onChange={(e) => setSpeedBlendVal(Number(e.target.value) / 100)} className="w-full" />
            )}
            <div className="flex items-center justify-between gap-gutter-xs">
              <span className="font-mono text-mono-sm text-on-surface-variant">XFADE {xfadeMs}ms</span>
              <input type="range" min={0} max={1000} step={10} value={xfadeMs} onChange={(e) => setXfadeMs(Number(e.target.value))} className="w-28" />
            </div>
            <div className="flex items-center justify-between gap-gutter-xs">
              <span className="font-mono text-mono-sm text-on-surface-variant">ROOT MOTION</span>
              <div className="flex overflow-hidden rounded-xs border border-outline-variant">
                <button type="button" onClick={() => setRootTravel(false)} className={`px-gutter-xs py-0.5 font-label text-label-sm ${!rootTravel ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant'}`}>Loop</button>
                <button type="button" onClick={() => setRootTravel(true)} className={`px-gutter-xs py-0.5 font-label text-label-sm ${rootTravel ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant'}`}>Travel</button>
              </div>
            </div>
          </div>
        </section>
      </aside>

      <PanelResizeRail
        orientation="vertical"
        size={rigLeftW}
        minSize={180}
        maxSize={440}
        onResize={setRigLeftW}
      />

      {/* CENTER: 3D RIGGING VIEWPORT + MULTI-TRACK DOPESHEET TIMELINE */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-container-lowest">
        {/* Rig Viewport Toolbar */}
        <div className="toolbar-scroll flex h-8 shrink-0 items-center justify-between gap-gutter-sm overflow-x-auto border-b border-outline-variant bg-surface-container-low px-gutter-sm">
          <div className="flex items-center gap-gutter-xs">
            <div className="flex items-center overflow-hidden rounded-xs border border-outline-variant bg-surface-container font-label text-label-sm">
              {(
                [
                  ['Select', 'Select'],
                  ['RotateFK', 'Rotate FK'],
                  ['IKTarget', 'IK Target'],
                  ['PDTorque', 'PD Torque'],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRigTool(id)}
                  className={`whitespace-nowrap px-gutter-xs py-0.5 ${
                    rigTool === id
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setRigState((r) => ({ ...r, impulseKick: 1.0 }));
                notify(
                  `Applied +${rigState.impulseForce} N·m lateral impulse (${selectedBone?.name})`,
                  'info'
                );
              }}
              title="Apply lateral impulse to test Chrono PD-Muscle balance recovery"
              className="whitespace-nowrap rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-mono text-mono-sm text-tertiary hover:border-tertiary"
            >
              + Impulse ({rigState.impulseForce} N·m)
            </button>
          </div>

          <div className="flex items-center gap-gutter-xs font-mono text-mono-sm">
            <span className="flex shrink-0 items-center gap-1" title="Rig size scale (authoring preview)">
              <span className="font-mono text-mono-xs text-on-surface-variant">SIZE</span>
              <input
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={rigScale}
                onChange={(e) => setRigScale(Number(e.target.value))}
                className="w-20 accent-[#7DD87D]"
              />
              <span className="w-9 font-mono text-mono-xs text-on-surface">{rigScale.toFixed(2)}×</span>
            </span>
            <button
              type="button"
              onClick={() => setShowMuscles((v) => !v)}
              className={`whitespace-nowrap rounded-xs border px-gutter-xs py-0.5 ${
                showMuscles
                  ? 'border-outline-variant bg-surface-container-highest text-on-surface'
                  : 'border-outline-variant bg-surface-container text-on-surface-variant'
              }`}
            >
              Muscle Fibers
            </button>
            <button
              type="button"
              onClick={() => setShowSoftTissue((v) => !v)}
              className={`whitespace-nowrap rounded-xs border px-gutter-xs py-0.5 ${
                showSoftTissue
                  ? 'border-outline-variant bg-surface-container-highest text-on-surface'
                  : 'border-outline-variant bg-surface-container text-on-surface-variant'
              }`}
            >
              Soft Tissue
            </button>
            <button
              type="button"
              onClick={() => setShowCom((v) => !v)}
              className={`whitespace-nowrap rounded-xs border px-gutter-xs py-0.5 ${
                showCom
                  ? 'border-outline-variant bg-surface-container-highest text-on-surface'
                  : 'border-outline-variant bg-surface-container text-on-surface-variant'
              }`}
            >
              COM &amp; Contact
            </button>
            <button
              type="button"
              onClick={() => setRigState((r) => ({ ...r, onionSkin: !r.onionSkin }))}
              className={`whitespace-nowrap rounded-xs border px-gutter-xs py-0.5 ${
                rigState.onionSkin
                  ? 'border-primary/50 bg-surface-container-highest text-primary'
                  : 'border-outline-variant bg-surface-container text-on-surface-variant'
              }`}
            >
              Onion Skin
            </button>
          </div>
        </div>

        {/* Skeleton Preview Canvas */}
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-surface-container-lowest">
          <canvas ref={canvasRef} className="h-full w-full block cursor-crosshair" />
          <div className="pointer-events-none absolute left-2 top-2 rounded-xs border border-outline-variant bg-surface-dim/80 px-2 py-0.5 font-mono text-mono-xs text-on-surface-variant">
            {selectedBone?.name ?? 'Root'} · {SKELETON_LABELS[activeSkeletonType]}
          </div>
          <div className="pointer-events-none absolute bottom-2 left-2 rounded-xs border border-outline-variant bg-surface-dim/80 px-2 py-0.5 font-mono text-mono-xs text-on-surface-variant">
            Left-drag: Pose Bone · Right/Alt-drag: Orbit · Scroll: Zoom
          </div>
        </div>

        <PanelResizeRail
          orientation="horizontal"
          size={dopesheetHeight}
          minSize={132}
          maxSize={420}
          onResize={setDopesheetHeight}
          invert
        />

        {/* Clean Timeline & Dopesheet */}
        <section className="relative flex shrink-0 flex-col border-t border-outline-variant bg-surface-container-low" style={{ height: dopesheetHeight }}>
          {/* Row 1: Single clean transport & clip bar */}
          <div className="flex h-10 shrink-0 items-center justify-between gap-gutter-sm border-b border-outline-variant bg-surface-container px-gutter-sm">
            <div className="flex min-w-0 items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setRigState((r) => ({ ...r, playing: !r.playing }))}
                className="rounded-xs bg-primary-container px-2.5 py-1 font-label text-label-sm text-on-primary-container hover:brightness-110"
              >
                {rigState.playing ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                onClick={() =>
                  setRigState((r) => ({
                    ...r,
                    playing: false,
                    time: Number(Math.max(0, r.time - 1 / 60).toFixed(2)),
                  }))
                }
                title="Previous frame"
                className="rounded-xs border border-outline-variant bg-surface-container-high px-2 py-1 font-mono text-mono-xs text-on-surface hover:border-primary"
              >
                ‹
              </button>
              <button
                type="button"
                onClick={() =>
                  setRigState((r) => ({
                    ...r,
                    playing: false,
                    time: Number(Math.min(durationSec, r.time + 1 / 60).toFixed(2)),
                  }))
                }
                title="Next frame"
                className="rounded-xs border border-outline-variant bg-surface-container-high px-2 py-1 font-mono text-mono-xs text-on-surface hover:border-primary"
              >
                ›
              </button>
              <button
                type="button"
                onClick={() => setRigState((r) => ({ ...r, playing: false, time: 0 }))}
                title="Stop & rewind"
                className="rounded-xs border border-outline-variant bg-surface-container-high px-2 py-1 font-label text-label-sm text-on-surface-variant hover:text-error"
              >
                Stop
              </button>
              <span className="ml-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-1 font-mono text-mono-xs text-primary tabular-nums">
                {rigState.time.toFixed(2)}s / {durationSec.toFixed(2)}s
              </span>
              <span className="ml-1 max-w-[160px] truncate font-body text-body-sm text-on-surface-variant" title={activeClip?.name ?? 'walk'}>
                {activeClip?.name ?? 'walk'}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => {
                  const tKey = Number(rigState.time.toFixed(2));
                  setRigState((r) => {
                    const bId = r.selectedBone;
                    const bone = r.bones.find((x) => x.id === bId);
                    const nextBoneKfs = { ...(r.boneKeyframes ?? {}) };
                    if (bone) {
                      const prevList = (nextBoneKfs[bId] ?? []).filter((k) => Math.abs(k.t - tKey) > 1e-3);
                      prevList.push({ t: tKey, rot: [...bone.rot] as [number, number, number] });
                      prevList.sort((a, b) => a.t - b.t);
                      nextBoneKfs[bId] = prevList;
                    }
                    return {
                      ...r,
                      keyframes: Array.from(new Set([...r.keyframes, tKey])).sort((a, b) => a - b),
                      boneKeyframes: nextBoneKfs,
                    };
                  });
                  notify(`Keyframed ${selectedBone?.name ?? rigState.selectedBone} at ${tKey.toFixed(2)}s`, 'success');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container-high px-2.5 py-1 font-label text-label-sm text-on-surface hover:border-primary"
              >
                + Keyframe
              </button>
              <button
                type="button"
                onClick={() => {
                  setRigState((r) => ({ ...r, keyframes: [], boneKeyframes: {} }));
                  notify('Cleared keyframes', 'info');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container-high px-2 py-1 font-label text-label-sm text-on-surface-variant hover:border-error hover:text-error"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setShowTimelineAdvanced((v) => !v)}
                className={`rounded-xs border px-2.5 py-1 font-label text-label-sm ${
                  showTimelineAdvanced
                    ? 'border-primary/60 bg-secondary-container text-on-secondary-container'
                    : 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Tools {showTimelineAdvanced ? '▴' : '▾'}
              </button>
            </div>
          </div>

          {/* Collapsible Advanced Clip & Track Tools Drawer */}
          {showTimelineAdvanced && (
            <div className="flex flex-wrap items-center gap-gutter-xs border-b border-outline-variant bg-surface-container-high px-gutter-sm py-1.5 font-body text-body-xs">
              <input
                aria-label="New clip name"
                value={clipName}
                onChange={(e) => setClipName(e.target.value)}
                placeholder="Clip name…"
                className="w-32 rounded-xs border border-outline-variant bg-surface-container-lowest px-2 py-0.5 font-mono text-mono-xs text-on-surface focus:border-primary focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const name = clipName.trim() || `Clip ${rigState.clips.length + 1}`;
                  const id = `clip_${Date.now()}`;
                  setRigState((r) => ({
                    ...r,
                    clips: [
                      ...r.clips,
                      {
                        id,
                        name,
                        tag: 'PD',
                        durationSec: activeClip?.durationSec ?? Math.max(0.5, r.time),
                        sceneTracks: r.tracks,
                        keyframes: r.keyframes,
                      },
                    ],
                    activeClip: id,
                  }));
                  notify(`Saved clip "${name}"`, 'success');
                  setClipName('');
                }}
                className="rounded-xs bg-primary-container px-2 py-0.5 font-label text-label-sm text-on-primary-container"
              >
                Save Clip
              </button>
              <button
                type="button"
                onClick={() => {
                  const dur = Math.max(0.5, activeClip.durationSec);
                  const steps = Math.max(2, Math.round(dur * 10));
                  const swingKeys = Array.from({ length: steps + 1 }, (_, i) => {
                    const t = (i / steps) * dur;
                    return { t: Number(t.toFixed(2)), v: Number((Math.sin(t * 4.5) * 0.35).toFixed(3)) };
                  });
                  const bobKeys = Array.from({ length: steps + 1 }, (_, i) => {
                    const t = (i / steps) * dur;
                    return { t: Number(t.toFixed(2)), v: Number((Math.abs(Math.sin(t * 4.5)) * 0.08).toFixed(3)) };
                  });
                  const leanKeys = Array.from({ length: steps + 1 }, (_, i) => {
                    const t = (i / steps) * dur;
                    return { t: Number(t.toFixed(2)), v: Number((Math.sin(t * 4.5 - 0.6) * 0.1).toFixed(3)) };
                  });
                  setRigState((r) => ({
                    ...r,
                    keyframes: swingKeys.map((k) => k.t),
                    time: 0,
                    playing: true,
                    tracks: [
                      ...(r.tracks ?? []).filter((tr) => !['track_swing_agents', 'track_bob_agents', 'track_lean_agents'].includes(tr.id)),
                      { id: 'track_swing_agents', target: 'agents', channel: 'swing' as const, keys: swingKeys },
                      { id: 'track_bob_agents', target: 'agents', channel: 'bob' as const, keys: bobKeys },
                      { id: 'track_lean_agents', target: 'agents', channel: 'rot_x' as const, keys: leanKeys },
                    ],
                  }));
                  notify(`Baked "${activeClip.name}" to scene agents`, 'success');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-2 py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
              >
                Bake to Scene
              </button>
              <button
                type="button"
                onClick={() => setShowAnimGraph(true)}
                className="rounded-xs border border-outline-variant bg-surface-container px-2 py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
              >
                State Graph
              </button>
              <input ref={bvhFileInputRef} type="file" accept=".bvh" className="hidden" onChange={onBvhFilePicked} />
              <button
                type="button"
                onClick={() => bvhFileInputRef.current?.click()}
                className="rounded-xs border border-outline-variant bg-surface-container px-2 py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
              >
                Import BVH
              </button>
              <span className="h-4 w-px bg-outline-variant" />
              <select
                aria-label="Track target"
                value={trackTarget}
                onChange={(e) => setTrackTarget(e.target.value)}
                className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 font-mono text-mono-xs text-on-surface"
              >
                <option value="agents">All Agents</option>
                {world.entities
                  .filter((e) => e.partKind !== 'root' && e.partKind !== 'env')
                  .slice(0, 60)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
              </select>
              <select
                aria-label="Track channel"
                value={trackChannel}
                onChange={(e) => setTrackChannel(e.target.value)}
                className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 font-mono text-mono-xs text-on-surface"
              >
                {['pos_x', 'pos_y', 'pos_z', 'rot_x', 'rot_y', 'rot_z', 'scale', 'swing', 'bob'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                aria-label="Track key value"
                type="number"
                step="0.05"
                value={trackValue}
                onChange={(e) => setTrackValue(e.target.value)}
                className="w-16 rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-right font-mono text-mono-xs text-on-surface"
              />
              <button
                type="button"
                onClick={() => {
                  const v = Number(trackValue);
                  if (!Number.isFinite(v)) return;
                  const t = Number(rigState.time.toFixed(2));
                  const id = `track_${trackChannel}_${trackTarget === 'agents' ? 'agents' : trackTarget}`;
                  setRigState((r) => {
                    const existing = (r.tracks ?? []).find((x) => x.id === id);
                    const keys = existing
                      ? [...existing.keys.filter((k) => Math.abs(k.t - t) > 1e-9), { t, v }].sort((a, b) => a.t - b.t)
                      : [{ t, v }];
                    return {
                      ...r,
                      tracks: [...(r.tracks ?? []).filter((x) => x.id !== id), { id, target: trackTarget, channel: trackChannel as RigTrack['channel'], keys }],
                    };
                  });
                  notify(`Added track key ${trackChannel}=${v} at ${t}s`, 'success');
                }}
                className="rounded-xs border border-outline-variant bg-surface-container px-2 py-0.5 font-label text-label-sm text-primary hover:border-primary"
              >
                + Track Key
              </button>
              {(rigState.tracks ?? []).map((tr) => (
                <span key={tr.id} className="inline-flex items-center gap-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 font-mono text-mono-xs text-on-surface-variant">
                  {tr.channel} ({tr.keys.length})
                  <button
                    type="button"
                    title="Delete track"
                    onClick={() => setRigState((r) => ({ ...r, tracks: (r.tracks ?? []).filter((x) => x.id !== tr.id) }))}
                    className="hover:text-error"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Row 2: Scrubber Ruler */}
          <div className="grid grid-cols-[172px_1fr] items-center gap-gutter-sm border-b border-outline-variant bg-surface-container-lowest px-gutter-sm py-1.5">
            <span className="font-label text-label-sm text-on-surface-variant">Channel</span>
            <input
              type="range"
              aria-label="Timeline playhead"
              min={0}
              max={durationSec * 100}
              value={Math.round(rigState.time * 100)}
              onChange={(e) =>
                setRigState((r) => ({ ...r, playing: false, time: Number(e.target.value) / 100 }))
              }
              className="w-full accent-primary"
            />
          </div>

          {/* Row 3: Readable Bone Channel Lanes */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-gutter-sm py-1">
            {tracks.map((track) => (
              <div
                key={track.label}
                className="grid grid-cols-[172px_1fr] items-center gap-gutter-sm border-b border-outline-variant/40 py-1 last:border-b-0"
              >
                <span className={`truncate font-body text-body-xs ${track.color}`}>{track.label}</span>
                <div
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    setRigState((r) => ({
                      ...r,
                      playing: false,
                      time: Number((pct * durationSec).toFixed(2)),
                    }));
                  }}
                  className="relative h-5 cursor-pointer rounded-xs border border-outline-variant/50 bg-surface-container-lowest"
                >
                  {rigState.keyframes.map((kf, i) => (
                    <span
                      key={i}
                      title={`Keyframe at ${kf.toFixed(2)}s (click to jump)`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setRigState((r) => ({ ...r, playing: false, time: kf }));
                      }}
                      style={{ left: `${Math.min(100, (kf / Math.max(0.01, durationSec)) * 100)}%` }}
                      className="absolute top-1.5 h-2 w-2 -translate-x-1 rotate-45 cursor-pointer bg-primary hover:scale-125"
                    />
                  ))}
                  <span
                    style={{ left: `${Math.min(100, (rigState.time / Math.max(0.01, durationSec)) * 100)}%` }}
                    className="pointer-events-none absolute inset-y-0 w-0.5 bg-on-surface"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* RIGHT DOCK: BONE & PD-MUSCLE INSPECTOR */}
      <PanelResizeRail
        orientation="vertical"
        size={rigRightW}
        minSize={200}
        maxSize={460}
        onResize={setRigRightW}
        invert
      />
      <aside className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-y-auto border-l border-outline-variant bg-surface-container-low" style={{ width: rigRightW }}>
        <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container p-gutter-sm">
          <span className="truncate font-headline text-headline-sm text-on-surface">
            {selectedBone?.name ?? 'Thigh_L'}
          </span>
          <span className="shrink-0 font-mono text-mono-sm text-primary">
            {selectedBone?.id ?? 'bone_07'} · PD
          </span>
        </div>

        {/* Bone Identity & Add/Remove */}
        <div className="border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs font-title text-title-sm text-on-surface">
          Bone Identity
        </div>
        {selectedBone && (
          <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm font-mono text-mono-sm">
            <div className="grid grid-cols-[84px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Name</span>
              <input
                type="text"
                value={selectedBone.name}
                onChange={(e) => updateRigBone(selectedBone.id, { name: e.target.value })}
                className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface"
              />
            </div>
            <div className="grid grid-cols-[84px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Parent</span>
              {selectedBone.parentId === null ? (
                <span className="text-on-surface-variant">Root (None)</span>
              ) : (
                <select
                  value={selectedBone.parentId}
                  onChange={(e) => updateRigBone(selectedBone.id, { parentId: e.target.value })}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-on-surface"
                >
                  {validParentOptions.map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid grid-cols-[84px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Mirror</span>
              <span className="text-on-surface-variant">
                {selectedBone.mirror ?? (parentBone ? `Child of ${parentBone.name}` : 'None')}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-gutter-xs pt-0.5">
              <button
                type="button"
                onClick={() => addRigBone(selectedBone.id)}
                className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
              >
                + Add Child Bone
              </button>
              <button
                type="button"
                disabled={selectedBone.parentId === null}
                onClick={insertBoneAboveSelected}
                title="Insert a bone between this bone and its parent — rotating it moves only this bone's subtree"
                className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary disabled:opacity-35"
              >
                Insert Above
              </button>
              <button
                type="button"
                disabled={selectedBone.parentId === null}
                onClick={() => removeRigBone(selectedBone.id)}
                className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-error hover:border-error disabled:opacity-35"
              >
                Remove Bone
              </button>
            </div>
            <div className="flex flex-col gap-gutter-2xs">
              {([['Leg L', 'Foot_L', 'legL'], ['Leg R', 'Foot_R', 'legR'], ['Arm L', 'Hand_L', 'armL'], ['Arm R', 'Hand_R', 'armR']] as const).map(([lbl, endName, limb]) => (
                <div key={limb} className="flex items-center gap-gutter-xs">
                  <span className="w-10 shrink-0 font-body text-body-sm text-on-surface-variant">{lbl}</span>
                  <button type="button" onClick={() => snapLimb(endName, 'fk2ik')} title={`Snapshot ${endName} FK pose into its IK target, IKsol=1`} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">FK→IK</button>
                  <button type="button" onClick={() => snapLimb(endName, 'ik2fk')} title={`Bake ${endName} IK pose to FK, IKsol=0`} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">IK→FK</button>
                  <button type="button" onClick={() => setLimbWeight(limb, limbWeights[limb] === 1 ? 0 : 1)} title="IK/FK switch (Blender: use exactly 0 or 1)" className={`rounded-xs border px-gutter-xs py-0.5 font-label text-label-sm ${limbWeights[limb] === 1 ? 'border-primary/50 bg-secondary-container text-on-secondary-container' : 'border-outline-variant bg-surface-container-high text-on-surface-variant'}`}>{limbWeights[limb] === 1 ? 'IK·1' : 'FK·0'}</button>
                </div>
              ))}
            </div>
            <button type="button" onClick={mirrorPose} title="Mirror current pose left-right (swap L/R bone rotations)" className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Mirror Pose L↔R</button>
            <button type="button" onClick={equalizeBoneLengths} title="Average every mirrored _L/_R pair (length + radius) so both sides match exactly" className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Equalize L/R Lengths</button>
            <div className="flex items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Skeleton</span>
              <select
                aria-label="Creature skeleton preset"
                value={activeSkeletonType}
                onChange={(e) => applyCreaturePreset(e.target.value)}
                className="min-w-0 flex-1 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-0.5 font-label text-label-sm text-on-surface focus:border-primary focus:outline-none"
              >
                {(Object.keys(SKELETON_LABELS) as SkeletonType[]).map((k) => (
                  <option key={k} value={k}>{SKELETON_LABELS[k]}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Joint Transform (FK) */}
        <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs">
          <span className="font-title text-title-sm text-on-surface">Joint Transform (FK)</span>
          <span className="font-mono text-mono-sm text-on-surface-variant">deg / m</span>
        </div>
        {selectedBone && (
          <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm font-mono text-mono-sm">
            <div className="grid grid-cols-3 gap-gutter-2xs">
              {(
                [
                  ['Rot X', 0, 'border-l-axis-x'],
                  ['Rot Y', 1, 'border-l-axis-y'],
                  ['Rot Z', 2, 'border-l-axis-z'],
                ] as const
              ).map(([lbl, idx, borderCls]) => (
                <label key={lbl} className="flex flex-col gap-0.5 text-on-surface-variant">
                  {lbl}
                  <RotNumberInput
                    value={selectedBone.rot[idx]}
                    onCommit={(v) => {
                      const nextRot = [...selectedBone.rot] as [number, number, number];
                      nextRot[idx] = v;
                      updateRigBone(selectedBone.id, { rot: nextRot });
                    }}
                    className={`rounded-xs border border-outline-variant border-l-2 ${borderCls} bg-surface-container-lowest px-1 py-0.5 text-on-surface tabular-nums`}
                  />
                </label>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-gutter-2xs">
              {(
                [
                  ['Off X', 0, 'border-l-axis-x'],
                  ['Off Y', 1, 'border-l-axis-y'],
                  ['Off Z', 2, 'border-l-axis-z'],
                ] as const
              ).map(([lbl, idx, borderCls]) => (
                <label key={lbl} className="flex flex-col gap-0.5 text-on-surface-variant">
                  {lbl}
                  <RotNumberInput
                    value={selectedBone.offset[idx]}
                    onCommit={(v) => {
                      const nextOff = [...selectedBone.offset] as [number, number, number];
                      nextOff[idx] = v;
                      updateRigBone(selectedBone.id, { offset: nextOff });
                    }}
                    className={`rounded-xs border border-outline-variant border-l-2 ${borderCls} bg-surface-container-lowest px-1 py-0.5 text-on-surface tabular-nums`}
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1 text-mono-sm">
              <span className="text-on-surface-variant">Sim Actual / Error</span>
              <span className="text-success tabular-nums">
                {(selectedBone.rot[0] - simErrDeg).toFixed(1)}° · Δ {simErrDeg}°
              </span>
            </div>
          </div>
        )}

        {/* Bone Shape & Jiggle (customizable bone kind visuals) */}
        {selectedBone ? (
          <div className="border-b border-outline-variant px-gutter-sm py-gutter-xs">
            <div className="flex items-center justify-between">
              <span className="font-title text-title-sm text-primary">Bone Shape &amp; Jiggle</span>
              <label className="flex items-center gap-1 font-body text-body-sm text-on-surface">
                <input
                  type="checkbox"
                  checked={!!selectedBone.jiggle}
                  onChange={(e) => updateRigBone(selectedBone.id, { jiggle: e.target.checked })}
                  className="accent-[#7DD87D]"
                />
                Jiggle
              </label>
            </div>
            <div className="mt-gutter-2xs flex flex-col gap-1">
              <div className="flex items-center justify-between gap-gutter-xs">
                <span className="font-body text-body-sm text-on-surface-variant">Shape</span>
                <select
                  value={selectedBone.shapeKind ?? 'capsule'}
                  onChange={(e) => updateRigBone(selectedBone.id, { shapeKind: e.target.value as RigBone['shapeKind'] })}
                  className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                >
                  <option value="capsule">Capsule</option>
                  <option value="box">Box</option>
                  <option value="sphere">Sphere</option>
                  <option value="line">Line</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-gutter-xs">
                <span className="font-body text-body-sm text-on-surface-variant">Length (m)</span>
                <RotNumberInput
                  value={selectedBone.lengthM}
                  onCommit={(v) => updateRigBone(selectedBone.id, { lengthM: v })}
                  className="w-24 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs text-right font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between gap-gutter-xs">
                <span className="font-body text-body-sm text-on-surface-variant">Radius (m)</span>
                <RotNumberInput
                  value={selectedBone.capsuleRadiusM}
                  onCommit={(v) => updateRigBone(selectedBone.id, { capsuleRadiusM: v })}
                  className="w-24 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs text-right font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                />
              </div>
              <div className={`flex items-center justify-between gap-gutter-xs ${selectedBone.jiggle ? '' : 'opacity-40'}`}>
                <span className="font-body text-body-sm text-on-surface-variant">Jiggle Amp (0–1)</span>
                <RotNumberInput
                  value={selectedBone.jiggleAmp ?? 0.5}
                  onCommit={(v) => updateRigBone(selectedBone.id, { jiggleAmp: Math.min(1, Math.max(0, v)) })}
                  className="w-24 rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-gutter-2xs text-right font-mono text-mono-sm text-on-surface focus:border-primary focus:outline-none"
                />
              </div>
            </div>
          </div>
        ) : null}

        {/* Chrono PD-Muscle Actuator */}
        <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs">
          <span className="font-title text-title-sm text-on-surface">Chrono PD-Muscle</span>
          <span className="font-mono text-mono-sm text-success">waken-chrono</span>
        </div>
        {selectedBone && (
          <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm font-mono text-mono-sm">
            <div className="grid grid-cols-[84px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Muscle Group</span>
              <span className="truncate text-on-surface">{selectedBone.muscleGroup}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Kp (Stiffness)</span>
              <span className="text-primary tabular-nums">{selectedBone.kp} N·m/rad</span>
            </div>
            <input
              type="range"
              min={20}
              max={300}
              value={selectedBone.kp}
              onChange={(e) => updateRigBone(selectedBone.id, { kp: Number(e.target.value) })}
              className="w-full"
            />
            <div className="flex items-center justify-between">
              <span className="font-body text-body-sm text-on-surface-variant">Kd (Damping)</span>
              <span className="text-on-surface tabular-nums">{selectedBone.kd} N·m·s/rad</span>
            </div>
            <input
              type="range"
              min={2}
              max={50}
              step={0.5}
              value={selectedBone.kd}
              onChange={(e) => updateRigBone(selectedBone.id, { kd: Number(e.target.value) })}
              className="w-full"
            />
            <div className="grid grid-cols-2 gap-gutter-2xs pt-1">
              <div className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1">
                <div className="text-mono-xs text-on-surface-variant">Max Torque</div>
                <div className="text-on-surface tabular-nums">{selectedBone.maxTorque} N·m</div>
              </div>
              <div className="rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1">
                <div className="text-mono-xs text-on-surface-variant">Live Output</div>
                <div className="text-tertiary tabular-nums">{liveTorque} N·m (est.)</div>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1 text-mono-sm">
              <span className="text-on-surface-variant">Selected Agent</span>
              <span className="text-success tabular-nums">
                {(() => {
                  const ag = world.entities.find((e) => e.id === world.selectedId && e.partKind === 'agent');
                  if (!ag) return 'No agent selected';
                  return `${Math.round(ag.health ?? ag.condition ?? 100)} HP · ${(ag.disabilities?.length ?? 0)} trait(s)`;
                })()}
              </span>
            </div>
          </div>
        )}

        {/* Soft-Tissue & Secondary Jiggle Physics */}
        <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs">
          <span className="font-title text-title-sm text-on-surface">
            Soft-Tissue &amp; Jiggle
          </span>
          <span className="font-mono text-mono-sm text-primary">Spring-Damper</span>
        </div>
        <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm font-mono text-mono-sm">
          <div className="grid grid-cols-[84px_1fr] items-center gap-gutter-xs">
            <span className="font-body text-body-sm text-on-surface-variant">Tissue Type</span>
            <select
              value={rigState.softTissuePreset}
              onChange={(e) => {
                const opt = TISSUE_OPTIONS.find((t) => t.id === e.target.value);
                if (!opt) return;
                setRigState((r) => ({
                  ...r,
                  softTissuePreset: opt.id,
                  softRigidity: opt.rigidity,
                  softDamping: opt.damping,
                  softMass: opt.mass,
                  softSquash: opt.squash,
                }));
              }}
              className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-mono-sm text-on-surface"
            >
              {TISSUE_OPTIONS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">Rigidity (k)</span>
            <span className="text-primary tabular-nums">{rigidityNm} N/m</span>
          </div>
          <input
            type="range"
            min={15}
            max={400}
            value={rigidityNm}
            onChange={(e) =>
              setRigState((r) => ({ ...r, softRigidity: Number(e.target.value) / 400 }))
            }
            className="w-full"
          />
          <div className="flex items-center justify-between">
            <span className="font-body text-body-sm text-on-surface-variant">Damping (c)</span>
            <span className="text-on-surface tabular-nums">{dampingNsm} N·s/m</span>
          </div>
          <input
            type="range"
            min={1}
            max={30}
            step={0.5}
            value={dampingNsm}
            onChange={(e) =>
              setRigState((r) => ({ ...r, softDamping: Number(e.target.value) / 30 }))
            }
            className="w-full"
          />
          <div className="grid grid-cols-2 gap-gutter-2xs pt-0.5">
            <label className="flex flex-col gap-0.5 text-on-surface-variant">
              Mass (kg)
              <input
                type="number"
                step={0.1}
                min={0.1}
                max={12}
                value={rigState.softMass}
                onChange={(e) =>
                  setRigState((r) => ({ ...r, softMass: Number(e.target.value) }))
                }
                className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-on-surface tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-on-surface-variant">
              Squash
              <input
                type="number"
                step={0.05}
                min={0}
                max={1}
                value={rigState.softSquash}
                onChange={(e) =>
                  setRigState((r) => ({ ...r, softSquash: Number(e.target.value) }))
                }
                className="rounded-xs border border-outline-variant bg-surface-container-lowest px-1 py-0.5 text-on-surface tabular-nums"
              />
            </label>
          </div>
          <div className="flex items-center justify-between rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1 text-mono-sm">
            <span className="text-on-surface-variant">Live Jiggle Disp</span>
            <span className="text-tertiary tabular-nums">Δ {jiggleDispMm} mm (preview est.)</span>
          </div>
        </div>

        {/* Bone Constraints (Blender-style copy/limit, preview-enforced in FK) */}
        <div className="border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs font-title text-title-sm text-on-surface">
          Bone Constraints
        </div>
        {selectedBone && (
          <div className="flex flex-col gap-gutter-xs border-b border-outline-variant p-gutter-sm font-mono text-mono-sm">
            {(selectedBone.constraints ?? []).map((con, ci) => (
              <div key={ci} className="flex items-center justify-between gap-gutter-xs rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1">
                <span className="truncate text-on-surface">
                  {con.type === 'copy-rotation' ? `Copy Rotation ← ${con.target}` : `Limit Rot [${con.min.join(', ')}° … ${con.max.join(', ')}°]`}
                </span>
                <button type="button" onClick={() => updateRigBone(selectedBone.id, { constraints: (selectedBone.constraints ?? []).filter((_, i) => i !== ci) })} className="shrink-0 text-on-surface-variant hover:text-error" title="Remove constraint"><span className="material-symbols-outlined text-[13px] leading-none">close</span></button>
              </div>
            ))}
            <div className="flex gap-gutter-xs">
              <button type="button" onClick={() => updateRigBone(selectedBone.id, { constraints: [...(selectedBone.constraints ?? []), { type: 'limit-rotation', min: [-45, -45, -45], max: [45, 45, 45] }] })} className="flex-1 rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">+ Limit Rotation</button>
              <button type="button" onClick={() => { const other = rigState.bones.find((b) => b.id !== selectedBone.id && b.parentId === selectedBone.parentId) ?? parentBone; if (other) updateRigBone(selectedBone.id, { constraints: [...(selectedBone.constraints ?? []), { type: 'copy-rotation', target: other.name }] }); }} className="flex-1 rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">+ Copy Rotation</button>
            </div>
          </div>
        )}

        {/* Joint Limits & Physics Proxy */}
        <div className="border-b border-outline-variant bg-surface-container-high px-gutter-sm py-gutter-xs font-title text-title-sm text-on-surface">
          Joint Limits &amp; Proxy
        </div>
        {selectedBone && (
          <div className="flex flex-col gap-gutter-xs p-gutter-sm font-mono text-mono-sm">
            <div className="grid grid-cols-[84px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Constraint</span>
              <span className="text-on-surface">{selectedBone.limitLabel}</span>
            </div>
            <div className="grid grid-cols-[84px_1fr] items-center gap-gutter-xs">
              <span className="font-body text-body-sm text-on-surface-variant">Segment Mass</span>
              <span className="text-on-surface-variant">
                {selectedBone.segmentMassKg} kg · Capsule r={selectedBone.capsuleRadiusM}m
              </span>
            </div>
          </div>
        )}
      </aside>
      {showAnimGraph && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setShowAnimGraph(false)}>
          <div className="flex w-[860px] flex-col border border-outline-variant bg-surface-container-low shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container px-gutter-sm py-gutter-xs">
              <span className="font-title text-title-sm text-on-surface">AnimationTree — State Graph</span>
              <span className="font-mono text-mono-sm text-primary">click a state to transition · XFADE {xfadeMs}ms</span>
              <button type="button" onClick={() => setShowAnimGraph(false)} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Close</button>
            </div>
            <div
              className="relative overflow-auto bg-surface-container-lowest"
              style={{ backgroundImage: 'radial-gradient(#2B3139 1px, transparent 1px)', backgroundSize: '20px 20px' }}
              onPointerMove={(e) => {
                const rect0 = e.currentTarget.getBoundingClientRect();
                if (linkFrom) setGraphMouse({ x: e.clientX - rect0.left, y: e.clientY - rect0.top });
                const drag = graphDragRef.current;
                if (!drag) return;
                const rect = e.currentTarget.getBoundingClientRect();
                setGraphPos((prev) => ({ ...prev, [drag.id]: { x: Math.max(80, e.clientX - rect.left - drag.dx), y: Math.max(20, e.clientY - rect.top - drag.dy) } }));
              }}
              onPointerUp={() => { graphDragRef.current = null; }}
            >
              <div className="relative h-[460px] w-[820px]">
                <svg className="absolute inset-0 h-full w-full">
                  {((rigState.animTransitions ?? []).length > 0
                    ? (rigState.animTransitions ?? []).map((t) => [t.from, t.to] as [string, string])
                    : rigState.clips.slice(0, -1).map((c, i) => [c.id, rigState.clips[i + 1].id] as [string, string])
                  ).map(([a, b]) => {
                    const ia = rigState.clips.findIndex((c) => c.id === a);
                    const ib = rigState.clips.findIndex((c) => c.id === b);
                    if (ia < 0 || ib < 0) return null;
                    const pa = graphNodePos(a, ia);
                    const pb = graphNodePos(b, ib);
                    const active = rigState.activeClip === a;
                    return <line key={`${a}->${b}`} x1={pa.x + 160} y1={pa.y + 18} x2={pb.x} y2={pb.y + 18} stroke={active ? '#9ECAFF' : '#363C45'} strokeWidth={active ? 2.5 : 1.5} className="cursor-pointer hover:stroke-error" onClick={() => { setRigState((r) => ({ ...r, animTransitions: (r.animTransitions ?? []).filter((t) => !(t.from === a && t.to === b)) })); notify(`Transition removed ${a} → ${b}`, 'info'); }}><title>Click to delete transition</title></line>;
                  })}
                  {linkFrom && graphPos[linkFrom] && (
                    <line x1={graphPos[linkFrom].x + 160} y1={graphPos[linkFrom].y + 18} x2={graphMouse.x} y2={graphMouse.y} stroke="#7FB2E5" strokeWidth={1.5} strokeDasharray="5 3" />
                  )}
                </svg>
                {rigState.clips.map((c, i) => {
                  const p = graphNodePos(c.id, i);
                  const active = rigState.activeClip === c.id;
                  return (
                    <div
                      key={c.id}
                      title={`${c.name} (${c.durationSec.toFixed(1)}s) — click to transition · drag from right port to link`}
                      onPointerDown={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        graphDragRef.current = { id: c.id, dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                      }}
                      onClick={() => {
                        if (linkFrom && linkFrom !== c.id) {
                          const fromClip = rigState.clips.find((x) => x.id === linkFrom);
                          setRigState((r) => {
                            const existing = r.animTransitions ?? [];
                            if (existing.some((t) => t.from === linkFrom && t.to === c.id)) return r;
                            return {
                              ...r,
                              animTransitions: [
                                ...existing,
                                {
                                  id: `tr_${Date.now()}`,
                                  from: linkFrom,
                                  to: c.id,
                                  param: 'time',
                                  op: '>=' as const,
                                  value: fromClip?.durationSec ?? 1,
                                },
                              ],
                            };
                          });
                          notify(`Transition ${linkFrom} → ${c.id} linked (fires when time ≥ ${fromClip?.durationSec.toFixed(1) ?? '?'}s — edit condition below)`, 'success');
                          setLinkFrom(null);
                          return;
                        }
                        setRigState((r) => {
                          const cl = r.clips.find((x) => x.id === c.id);
                          return {
                            ...r,
                            activeClip: c.id,
                            time: 0,
                            playing: true,
                            xfadeFromTracks: r.tracks,
                            xfadeMs: xfadeMs,
                            tracks: cl?.sceneTracks ?? r.tracks,
                            keyframes: cl?.keyframes ?? r.keyframes,
                          };
                        });
                        notify(`State transition → ${c.name} (xfade ${xfadeMs}ms)`, 'info');
                      }}
                      style={{ left: p.x, top: p.y }}
                      className={`absolute flex h-9 w-40 cursor-grab items-center justify-between rounded-xs border px-gutter-xs font-mono text-mono-sm active:cursor-grabbing ${active ? 'border-primary bg-secondary-container text-on-secondary-container' : 'border-outline-variant bg-surface-container text-on-surface hover:border-primary'}`}
                    >
                      <span className="truncate">{c.name}</span>
                      <span className="shrink-0 text-mono-xs text-on-surface-variant">{c.tag}</span>
                      <span
                        title="Link from this state: click port, then click target state"
                        onPointerDown={(e) => { e.stopPropagation(); setLinkFrom(c.id); }}
                        className="absolute -right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border border-outline bg-surface-container-highest hover:border-tertiary"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="border-t border-outline-variant bg-surface-container px-gutter-sm py-gutter-xs flex flex-col gap-gutter-2xs font-mono text-mono-sm max-h-52 overflow-y-auto">
              <div className="flex items-center gap-gutter-sm">
                <span className="text-on-surface-variant">Transitions — evaluated every playback tick (builtins: speed = playing?1:0 · time = clip seconds)</span>
                <span className="text-primary">Active: {rigState.clips.find((c) => c.id === rigState.activeClip)?.name ?? rigState.activeClip}</span>
              </div>
              {(rigState.animTransitions ?? []).length === 0 && (
                <span className="text-on-surface-variant">No transitions yet — drag from a state&apos;s right port onto another state to link one (default: time ≥ source duration).</span>
              )}
              {(rigState.animTransitions ?? []).map((t) => (
                <div key={t.id} className="flex flex-wrap items-center gap-gutter-2xs">
                  <span className="text-on-surface">
                    {rigState.clips.find((c) => c.id === t.from)?.name ?? t.from} → {rigState.clips.find((c) => c.id === t.to)?.name ?? t.to}
                  </span>
                  <span className="text-on-surface-variant">when</span>
                  <input
                    aria-label={`Transition param ${t.id}`}
                    value={t.param}
                    onChange={(e) =>
                      setRigState((r) => ({
                        ...r,
                        animTransitions: (r.animTransitions ?? []).map((x) => (x.id === t.id ? { ...x, param: e.target.value } : x)),
                      }))
                    }
                    className="w-24 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                  />
                  <select
                    aria-label={`Transition op ${t.id}`}
                    value={t.op}
                    onChange={(e) =>
                      setRigState((r) => ({
                        ...r,
                        animTransitions: (r.animTransitions ?? []).map((x) =>
                          x.id === t.id ? { ...x, op: e.target.value as AnimTransition['op'] } : x
                        ),
                      }))
                    }
                    className="bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                  >
                    {(['>=', '<=', '>', '<', '=='] as const).map((op) => (
                      <option key={op} value={op}>{op}</option>
                    ))}
                  </select>
                  <input
                    aria-label={`Transition value ${t.id}`}
                    type="number"
                    step="any"
                    value={t.value}
                    onChange={(e) =>
                      setRigState((r) => ({
                        ...r,
                        animTransitions: (r.animTransitions ?? []).map((x) =>
                          x.id === t.id ? { ...x, value: Number(e.target.value) } : x
                        ),
                      }))
                    }
                    className="w-20 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    title="Delete transition"
                    onClick={() =>
                      setRigState((r) => ({
                        ...r,
                        animTransitions: (r.animTransitions ?? []).filter((x) => x.id !== t.id),
                      }))
                    }
                    className="text-on-surface-variant hover:text-error"
                  >
                    ×
                  </button>
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-gutter-2xs pt-gutter-2xs">
                <span className="text-on-surface-variant">Params:</span>
                {Object.entries(rigState.animParams ?? {}).map(([k, v]) => (
                  <label key={k} className="flex items-center gap-1">
                    <span className="text-on-surface">{k}</span>
                    <input
                      aria-label={`Anim param ${k}`}
                      type="number"
                      step="any"
                      value={v}
                      onChange={(e) =>
                        setRigState((r) => ({
                          ...r,
                          animParams: { ...(r.animParams ?? {}), [k]: Number(e.target.value) },
                        }))
                      }
                      className="w-16 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface tabular-nums focus:border-primary focus:outline-none"
                    />
                  </label>
                ))}
                <input
                  aria-label="New anim param name"
                  value={newParamName}
                  onChange={(e) => setNewParamName(e.target.value)}
                  placeholder="param name…"
                  className="w-28 bg-surface-container-lowest border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface focus:border-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const name = newParamName.trim();
                    if (!name) return;
                    setRigState((r) => ({ ...r, animParams: { ...(r.animParams ?? {}), [name]: 0 } }));
                    setNewParamName('');
                  }}
                  className="px-gutter-xs py-0.5 rounded-xs border border-outline-variant bg-surface-container-high text-on-surface hover:border-primary"
                >
                  + Param
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-gutter-2xs">
                <span className="text-on-surface-variant">Clips:</span>
                {rigState.clips.map((c) => (
                  <span key={c.id} className={`flex items-center gap-1 border rounded-xs px-gutter-xs py-0.5 ${rigState.activeClip === c.id ? 'border-primary text-primary' : 'border-outline-variant text-on-surface-variant'}`}>
                    {c.name}
                    {c.sceneTracks ? ` · ${c.sceneTracks.length}t` : ''}
                    {rigState.activeClip !== c.id && (
                      <button
                        type="button"
                        title={`Delete clip ${c.name}`}
                        onClick={() =>
                          setRigState((r) => ({
                            ...r,
                            clips: r.clips.filter((x) => x.id !== c.id),
                            animTransitions: (r.animTransitions ?? []).filter((t) => t.from !== c.id && t.to !== c.id),
                          }))
                        }
                        className="hover:text-error"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
