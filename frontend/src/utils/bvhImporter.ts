// @ts-nocheck
/** BVH (Biovision Hierarchy) Importer
 *  Parses BVH motion capture files into RigClip format.
 *  Supports standard BVH format with HIERARCHY and MOTION sections.
 */

import * as THREE from 'three';
import { RigClip, RigTrack } from '../types/niu';

export interface BVHJoint {
  name: string;
  offset: [number, number, number];
  channels: string[]; // e.g., ['Xposition', 'Yposition', 'Zposition', 'Zrotation', 'Xrotation', 'Yrotation']
  children: BVHJoint[];
  parent: BVHJoint | null;
  index: number; // index in motion data
}

export interface BVHData {
  root: BVHJoint;
  joints: BVHJoint[];
  frameTime: number;
  frames: number;
  motionData: number[][]; // [frame][channel]
  jointMap: Map<string, BVHJoint>;
}

/** Parse BVH text into structured data */
export function parseBVH(bvhText: string): BVHData {
  const lines = bvhText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  let lineIndex = 0;

  const joints: BVHJoint[] = [];
  const jointMap = new Map<string, BVHJoint>();

  function parseHierarchy(): BVHJoint {
    // ROOT or JOINT
    const token = lines[lineIndex++];
    if (!token.startsWith('ROOT') && !token.startsWith('JOINT') && !token.startsWith('End')) {
      throw new Error(`Expected ROOT/JOINT/End Site at line ${lineIndex}: ${token}`);
    }

    const isEnd = token === 'End Site';
    const name = isEnd ? 'EndSite' : token.split(' ')[1];

    const joint: BVHJoint = {
      name,
      offset: [0, 0, 0],
      channels: [],
      children: [],
      parent: null,
      index: joints.length
    };

    if (!isEnd) {
      joints.push(joint);
      jointMap.set(name, joint);
    }

    // Expect {
    if (lines[lineIndex++] !== '{') {
      throw new Error(`Expected { at line ${lineIndex}`);
    }

    while (lineIndex < lines.length) {
      const line = lines[lineIndex++];
      
      if (line === '}') break;

      if (line.startsWith('OFFSET')) {
        const parts = line.split(' ');
        joint.offset = [
          parseFloat(parts[1]),
          parseFloat(parts[2]),
          parseFloat(parts[3])
        ];
      } else if (line.startsWith('CHANNELS')) {
        const parts = line.split(' ');
        const count = parseInt(parts[1]);
        joint.channels = parts.slice(2, 2 + count);
      } else if (line.startsWith('JOINT') || line.startsWith('End Site')) {
        lineIndex--; // Step back to let recursive call handle it
        const child = parseHierarchy();
        child.parent = joint;
        joint.children.push(child);
      }
    }

    return joint;
  }

  // Parse HIERARCHY
  if (lines[lineIndex++] !== 'HIERARCHY') {
    throw new Error('Expected HIERARCHY at start');
  }

  const root = parseHierarchy();

  // Parse MOTION
  if (lines[lineIndex++] !== 'MOTION') {
    throw new Error('Expected MOTION after HIERARCHY');
  }

  if (!lines[lineIndex].startsWith('Frames:')) {
    throw new Error('Expected Frames:');
  }
  const frames = parseInt(lines[lineIndex++].split(':')[1].trim());

  if (!lines[lineIndex].startsWith('Frame Time:')) {
    throw new Error('Expected Frame Time:');
  }
  const frameTime = parseFloat(lines[lineIndex++].split(':')[1].trim());

  const motionData: number[][] = [];
  for (let i = 0; i < frames; i++) {
    if (lineIndex >= lines.length) break;
    const values = lines[lineIndex++].split(/\s+/).map(v => parseFloat(v));
    if (values.length > 0) motionData.push(values);
  }

  return {
    root,
    joints,
    frameTime,
    frames: motionData.length,
    motionData,
    jointMap
  };
}

/** Convert BVH data to RigClip format */
export function bvhToRigClip(
  bvh: BVHData,
  rigBones: { id: string; name: string }[],
  clipName = 'BVH Import'
): RigClip {
  // Map BVH joint names to rig bone IDs
  const nameToBoneId = new Map(rigBones.map(b => [b.name, b.id]));
  
  // Standard BVH to rig bone mapping (common naming conventions)
  const bvhToRigMap: Record<string, string> = {
    'Hips': 'Pelvis',
    'Spine': 'Spine_01',
    'Spine1': 'Spine_01',
    'Spine2': 'Spine_02',
    'Spine3': 'Chest',
    'Neck': 'Neck',
    'Head': 'Head',
    'LeftShoulder': 'Clavicle_L',
    'LeftArm': 'UpperArm_L',
    'LeftForeArm': 'ForeArm_L',
    'LeftHand': 'Hand_L',
    'RightShoulder': 'Clavicle_R',
    'RightArm': 'UpperArm_R',
    'RightForeArm': 'ForeArm_R',
    'RightHand': 'Hand_R',
    'LeftUpLeg': 'Thigh_L',
    'LeftLeg': 'Shin_L',
    'LeftFoot': 'Foot_L',
    'LeftToeBase': 'Toe_L',
    'RightUpLeg': 'Thigh_R',
    'RightLeg': 'Shin_R',
    'RightFoot': 'Foot_R',
    'RightToeBase': 'Toe_R',
    'LeftArm': 'UpperArm_L',
    'RightArm': 'UpperArm_R',
  };

  // Build tracks for each bone
  const tracks: Record<string, { times: number[]; quats: number[] }> = {};
  const posTracks: Record<string, { times: number[]; values: number[] }> = {};

  const frameCount = bvh.frames;
  const frameTime = bvh.frameTime;
  const durationSec = frameCount * frameTime;

  // Precompute channel indices for each joint
  let channelIndex = 0;
  const jointChannelInfo = new Map<BVHJoint, { start: number; count: number }>();
  
  for (const joint of bvh.joints) {
    jointChannelInfo.set(joint, { start: channelIndex, count: joint.channels.length });
    channelIndex += joint.channels.length;
  }

  // Process each frame
  for (let frame = 0; frame < frameCount; frame++) {
    const time = frame * frameTime;
    const frameData = bvh.motionData[frame];
    if (!frameData) continue;

    // Root position (if root has position channels)
    const rootInfo = jointChannelInfo.get(bvh.root);
    if (rootInfo && rootInfo.count >= 3) {
      const pos = [
        frameData[rootInfo.start],
        frameData[rootInfo.start + 1],
        frameData[rootInfo.start + 2]
      ];
      const rigName = bvhToRigMap[bvh.root.name] || bvh.root.name;
      const boneId = nameToBoneId.get(rigName);
      if (boneId) {
        if (!posTracks[boneId]) posTracks[boneId] = { times: [], values: [] };
        posTracks[boneId].times.push(time);
        posTracks[boneId].values.push(...pos);
      }
    }

    // Process rotations for all joints
    for (const joint of bvh.joints) {
      const info = jointChannelInfo.get(joint);
      if (!info || info.count === 0) continue;

      // Extract rotation channels (assuming ZXY or ZYX order)
      const rotations: number[] = [];
      for (let c = 0; c < info.count; c++) {
        const val = frameData[info.start + c];
        const channel = joint.channels[c];
        if (channel.endsWith('rotation')) {
          rotations.push(val);
        }
      }

      if (rotations.length >= 3) {
        // Convert Euler to quaternion (assuming ZXY order common in BVH)
        const [x, y, z] = rotations.map(v => THREE.MathUtils.degToRad(v));
        const euler = new THREE.Euler(x, y, z, 'ZXY');
        const quat = new THREE.Quaternion().setFromEuler(euler);
        
        const rigName = bvhToRigMap[joint.name] || joint.name;
        const boneId = nameToBoneId.get(rigName);
        if (boneId) {
          if (!tracks[boneId]) tracks[boneId] = { times: [], quats: [] };
          tracks[boneId].times.push(time);
          tracks[boneId].quats.push(quat.x, quat.y, quat.z, quat.w);
        }
      }
    }
  }

  // Build RigTrack array
  const rigTracks: RigTrack[] = [];
  
  for (const [boneId, track] of Object.entries(tracks)) {
    rigTracks.push({
      id: `bvh_${boneId}_rot`,
      target: boneId,
      channel: 'rot_x', // Primary channel, but contains quaternion data
      keys: track.times.map((t, i) => ({ 
        t, 
        v: track.quats[i * 4] // Store x component as representative
      }))
    });
    
    // Store full quaternion in custom property
    // We'll pack quaternions into multiple tracks
  }

  // For position tracks
  for (const [boneId, track] of Object.entries(posTracks)) {
    rigTracks.push({
      id: `bvh_${boneId}_pos`,
      target: boneId,
      channel: 'pos_x',
      keys: track.times.map((t, i) => ({ t, v: track.values[i * 3] }))
    });
  }

  return {
    id: `bvh_${Date.now()}`,
    name: clipName,
    tag: 'FK' as const,
    durationSec,
    tracks: Object.keys(tracks).length ? tracks : undefined,
    posTracks: Object.keys(posTracks).length ? posTracks : undefined,
  };
}

/** Convert BVH file to RigClip (async wrapper) */
export async function loadBVHClip(
  file: File,
  rigBones: { id: string; name: string }[],
  clipName?: string
): Promise<RigClip> {
  const text = await file.text();
  const bvh = parseBVH(text);
  return bvhToRigClip(bvh, rigBones, clipName || file.name.replace(/\.[^.]+$/, ''));
}