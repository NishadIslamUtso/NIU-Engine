/** Animation Retargeting System
 *  Maps animations between different skeleton hierarchies using a standard humanoid rig map.
 *  Supports cross-skeleton animation transfer with automatic bone name matching.
 */

import { RigBone, RigClip, RigTrack, RigState } from '../types/niu';

export interface RetargetMap {
  sourceBone: string;      // Source skeleton bone name
  targetBone: string;      // Target skeleton bone name
  positionOffset?: [number, number, number]; // Optional position adjustment
  rotationOffset?: [number, number, number]; // Optional rotation adjustment (degrees)
  scale?: number;          // Scale factor for position channels
}

export interface RetargetProfile {
  id: string;
  name: string;
  description: string;
  maps: RetargetMap[];
  /** Source skeleton bone names (for validation) */
  sourceBones: string[];
  /** Target skeleton bone names (for validation) */
  targetBones: string[];
}

/** Standard humanoid bone mapping (SOMA/Unity-like naming) */
export const HUMANOID_RETARGET_MAP: RetargetMap[] = [
  // Spine chain
  { sourceBone: 'Hips', targetBone: 'Pelvis' },
  { sourceBone: 'Spine', targetBone: 'Spine_01' },
  { sourceBone: 'Spine1', targetBone: 'Spine_01' },
  { sourceBone: 'Spine2', targetBone: 'Spine_02' },
  { sourceBone: 'Spine3', targetBone: 'Chest' },
  { sourceBone: 'Neck', targetBone: 'Neck' },
  { sourceBone: 'Head', targetBone: 'Head' },

  // Left arm
  { sourceBone: 'LeftShoulder', targetBone: 'Clavicle_L' },
  { sourceBone: 'LeftArm', targetBone: 'UpperArm_L' },
  { sourceBone: 'LeftForeArm', targetBone: 'ForeArm_L' },
  { sourceBone: 'LeftHand', targetBone: 'Hand_L' },

  // Right arm
  { sourceBone: 'RightShoulder', targetBone: 'Clavicle_R' },
  { sourceBone: 'RightArm', targetBone: 'UpperArm_R' },
  { sourceBone: 'RightForeArm', targetBone: 'ForeArm_R' },
  { sourceBone: 'RightHand', targetBone: 'Hand_R' },

  // Left leg
  { sourceBone: 'LeftUpLeg', targetBone: 'Thigh_L' },
  { sourceBone: 'LeftLeg', targetBone: 'Shin_L' },
  { sourceBone: 'LeftFoot', targetBone: 'Foot_L' },
  { sourceBone: 'LeftToeBase', targetBone: 'Toe_L' },

  // Right leg
  { sourceBone: 'RightUpLeg', targetBone: 'Thigh_R' },
  { sourceBone: 'RightLeg', targetBone: 'Shin_R' },
  { sourceBone: 'RightFoot', targetBone: 'Foot_R' },
  { sourceBone: 'RightToeBase', targetBone: 'Toe_R' },

  // Fingers (optional - collapse to hand if not present)
  { sourceBone: 'LeftHandThumb1', targetBone: 'Thumb_01_L' },
  { sourceBone: 'LeftHandThumb2', targetBone: 'Thumb_02_L' },
  { sourceBone: 'LeftHandThumb3', targetBone: 'Thumb_03_L' },
  { sourceBone: 'LeftHandIndex1', targetBone: 'Index_01_L' },
  { sourceBone: 'LeftHandIndex2', targetBone: 'Index_02_L' },
  { sourceBone: 'LeftHandIndex3', targetBone: 'Index_03_L' },
  { sourceBone: 'RightHandThumb1', targetBone: 'Thumb_01_R' },
  { sourceBone: 'RightHandThumb2', targetBone: 'Thumb_02_R' },
  { sourceBone: 'RightHandThumb3', targetBone: 'Thumb_03_R' },
  { sourceBone: 'RightHandIndex1', targetBone: 'Index_01_R' },
  { sourceBone: 'RightHandIndex2', targetBone: 'Index_02_R' },
  { sourceBone: 'RightHandIndex3', targetBone: 'Index_03_R' },
];

/** Create a retarget profile from two rig states */
export function createRetargetProfile(
  sourceRig: RigState,
  targetRig: RigState,
  customMaps?: RetargetMap[]
): RetargetProfile {
  const sourceBones = sourceRig.bones.map(b => b.name);
  const targetBones = targetRig.bones.map(b => b.name);

  // Build automatic maps based on name matching
  const autoMaps: RetargetMap[] = [];
  
  for (const sourceBone of sourceRig.bones) {
    // Try exact name match first
    const exactMatch = targetRig.bones.find(b => b.name === sourceBone.name);
    if (exactMatch) {
      autoMaps.push({
        sourceBone: sourceBone.name,
        targetBone: exactMatch.name
      });
      continue;
    }

    // Try standard humanoid mapping
    const standardMap = HUMANOID_RETARGET_MAP.find(m => m.sourceBone === sourceBone.name);
    if (standardMap) {
      const target = targetRig.bones.find(b => b.name === standardMap.targetBone);
      if (target) {
        autoMaps.push({
          sourceBone: sourceBone.name,
          targetBone: target.name
        });
      }
    }
  }

  const allMaps = [...autoMaps, ...(customMaps || [])];
  
  // Deduplicate by source bone
  const uniqueMaps = new Map<string, RetargetMap>();
  for (const map of allMaps) {
    if (!uniqueMaps.has(map.sourceBone)) {
      uniqueMaps.set(map.sourceBone, map);
    }
  }

  return {
    id: `retarget_${Date.now()}`,
    name: `${sourceRig.bones[0]?.name || 'Unknown'} → ${targetRig.bones[0]?.name || 'Unknown'}`,
    description: `Auto-generated retarget from ${sourceBones.length} source bones to ${targetBones.length} target bones`,
    maps: Array.from(uniqueMaps.values()),
    sourceBones,
    targetBones
  };
}

/** Retarget a RigClip from source skeleton to target skeleton */
export function retargetClip(
  sourceClip: { tracks?: Record<string, any>; posTracks?: Record<string, any>; keyframes?: number[] },
  profile: RetargetProfile
): { tracks?: Record<string, any>; posTracks?: Record<string, any>; keyframes?: number[] } {
  const retargeted: any = {
    tracks: {},
    posTracks: {},
    keyframes: sourceClip.keyframes ? [...sourceClip.keyframes] : undefined
  };

  // Retarget rotation tracks
  if (sourceClip.tracks) {
    for (const [sourceTrackId, track] of Object.entries(sourceClip.tracks)) {
      // Extract source bone name from track ID (format: boneName_channel or similar)
      const sourceBoneName = extractBoneNameFromTrack(sourceTrackId);
      
      const map = profile.maps.find(m => m.sourceBone === sourceBoneName);
      if (map) {
        const targetTrackId = sourceTrackId.replace(sourceBoneName, map.targetBone);
        retargeted.tracks[targetTrackId] = { ...track };
        
        // Apply rotation offset if specified
        if (map.rotationOffset) {
          retargeted.tracks[targetTrackId] = applyRotationOffset(track, map.rotationOffset);
        }
      }
    }
  }

  // Retarget position tracks
  if (sourceClip.posTracks) {
    for (const [sourceTrackId, track] of Object.entries(sourceClip.posTracks)) {
      const sourceBoneName = extractBoneNameFromTrack(sourceTrackId);
      
      const map = profile.maps.find(m => m.sourceBone === sourceBoneName);
      if (map) {
        const targetTrackId = sourceTrackId.replace(sourceBoneName, map.targetBone);
        retargeted.posTracks[targetTrackId] = { ...track };
        
        // Apply position offset and scale
        if (map.positionOffset || map.scale) {
          retargeted.posTracks[targetTrackId] = applyPositionOffset(track, map);
        }
      }
    }

  return retargeted;
}

/** Extract bone name from track ID (format varies) */
function extractBoneNameFromTrack(trackId: string): string {
  // Common formats: "boneName_channel", "bvh_boneName_rot", "boneName_rot_x"
  // Remove known suffixes
  return trackId
    .replace(/_rot$/, '')
    .replace(/_pos$/, '')
    .replace(/_rot_[xyz]$/, '')
    .replace(/_pos_[xyz]$/, '')
    .replace(/^bvh_/, '')
    .replace(/_quat$/, '');
}

/** Apply rotation offset to track */
function applyRotationOffset(track: any, offset: [number, number, number]): any {
  // For quaternion tracks, this is complex - simplified for now
  // In practice, would convert to euler, add offset, convert back
  return { ...track };
}

/** Apply position offset and scale to track */
function applyPositionOffset(track: any, map: { positionOffset?: [number, number, number]; scale?: number }): any {
  const newTrack = { ...track };
  if (track.values && Array.isArray(track.values)) {
    newTrack.values = track.values.map((v: number, i: number) => {
      const comp = i % 3;
      let val = v;
      if (map.scale) val *= map.scale;
      if (map.positionOffset) val += map.positionOffset[comp];
      return val;
    });
  }
  return newTrack;
}

/** Apply retarget profile to entire rig state (for runtime) */
export function retargetRigState(
  sourceRig: { bones: any[]; clips: any[]; tracks: any[] },
  profile: RetargetProfile
): { bones: any[]; clips: any[]; tracks: any[] } {
  // Retarget bones
  const boneMap = new Map(profile.maps.map(m => [m.sourceBone, m.targetBone]));
  
  const retargetedBones = sourceRig.bones.map(bone => {
    const targetName = boneMap.get(bone.name);
    if (targetName) {
      return { ...bone, name: targetName };
    }
    return bone;
  });

  // Retarget clips
  const retargetedClips = sourceRig.clips.map(clip => retargetClip(clip, profile));

  // Retarget tracks
  const retargetedTracks = sourceRig.tracks.map(track => {
    const sourceBone = extractBoneNameFromTrack(track.id);
    const targetName = boneMap.get(sourceBone);
    if (targetName) {
      return { ...track, id: track.id.replace(sourceBone, targetName) };
    }
    return track;
  });

  return {
    bones: retargetedBones,
    clips: retargetedClips,
    tracks: retargetedTracks
  };
}

/** Validate retarget profile covers all important bones */
export function validateRetargetProfile(
  profile: RetargetProfile,
  requiredBones: string[] = ['Pelvis', 'Spine_01', 'Chest', 'Neck', 'Head', 'Thigh_L', 'Thigh_R', 'Foot_L', 'Foot_R']
): { valid: boolean; missing: string[]; warnings: string[] } {
  const targetBones = new Set(profile.maps.map(m => m.targetBone));
  const missing = requiredBones.filter(b => !targetBones.has(b));
  
  const warnings: string[] = [];
  if (missing.length > 0) {
    warnings.push(`Missing required bones: ${missing.join(', ')}`);
  }

  // Check for unmapped source bones
  const mappedSources = new Set(profile.maps.map(m => m.sourceBone));
  const allSources = new Set(profile.sourceBones);
  const unmapped = Array.from(allSources).filter(s => !mappedSources.has(s));
  if (unmapped.length > 0) {
    warnings.push(`Unmapped source bones: ${unmapped.join(', ')}`);
  }

  return {
    valid: missing.length === 0,
    missing,
    warnings
  };
}

/** Get default humanoid retarget profile */
export function getDefaultHumanoidRetargetProfile(): RetargetProfile {
  return {
    id: 'humanoid_default',
    name: 'Standard Humanoid',
    description: 'Standard humanoid bone mapping (SOMA/Unity/Unreal compatible)',
    maps: HUMANOID_RETARGET_MAP,
    sourceBones: HUMANOID_RETARGET_MAP.map(m => m.sourceBone),
    targetBones: HUMANOID_RETARGET_MAP.map(m => m.targetBone)
  };
}
}