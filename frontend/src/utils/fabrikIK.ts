// @ts-nocheck
import * as THREE from 'three';
import { RigBone } from '../types/niu';

export interface IKTarget {
  boneId: string;
  target: THREE.Vector3;
  weight: number; // 0-1
}

/** FABRIK (Forward And Backward Reaching Inverse Kinematics)
 *  Iterative solver for multi-joint chains.
 *  Returns bone rotations to reach targets.
 */
export function solveFABRIK(
  bones: RigBone[],
  targets: IKTarget[],
  iterations = 10,
  tolerance = 0.001
): Map<string, THREE.Euler> {
  if (bones.length === 0 || targets.length === 0) return new Map();

  // Build bone index map
  const boneMap = new Map<string, RigBone>();
  const childMap = new Map<string, string[]>();
  
  for (const bone of bones) {
    boneMap.set(bone.id, bone);
    if (bone.parentId) {
      if (!childMap.has(bone.parentId)) childMap.set(bone.parentId, []);
      childMap.get(bone.parentId)!.push(bone.id);
    }
  }

  // Find root bone
  const rootBone = bones.find(b => b.parentId === null);
  if (!rootBone) return new Map();

  // Build chain for each target (from target bone up to root)
  const chains = new Map<string, RigBone[]>();
  for (const target of targets) {
    const chain: RigBone[] = [];
    let current = boneMap.get(target.boneId);
    while (current) {
      chain.unshift(current);
      current = current.parentId ? boneMap.get(current.parentId) : null;
    }
    if (chain.length > 1) {
      chains.set(target.boneId, chain);
    }
  }

  // Store original positions
  const originalPositions = new Map<string, THREE.Vector3>();
  const originalRotations = new Map<string, THREE.Euler>();
  
  for (const bone of bones) {
    // Compute world position from hierarchy
    let pos = new THREE.Vector3(bone.offset[0], bone.offset[1], bone.offset[2]);
    let rot = new THREE.Euler().setFromVector3(new THREE.Vector3(bone.rot[0], bone.rot[1], bone.rot[2]));
    let parent = bone.parentId ? boneMap.get(bone.parentId) : null;
    
    while (parent) {
      // Apply parent rotation to offset
      const parentRot = new THREE.Euler().setFromVector3(
        new THREE.Vector3(parent.rot[0], parent.rot[1], parent.rot[2])
      );
      const parentQuat = new THREE.Quaternion().setFromEuler(parentRot);
      pos.applyQuaternion(parentQuat);
      pos.add(new THREE.Vector3(parent.offset[0], parent.offset[1], parent.offset[2]));
      parent = parent.parentId ? boneMap.get(parent.parentId) : null;
    }
    
    originalPositions.set(bone.id, pos.clone());
    originalRotations.set(bone.id, rot.clone());
  }

  // Iterative FABRIK
  const results = new Map<string, THREE.Euler>();
  
  for (let iter = 0; iter < iterations; iter++) {
    let maxError = 0;

    for (const target of targets) {
      const chain = chains.get(target.boneId);
      if (!chain || chain.length < 2) continue;

      const targetPos = target.target.clone();
      const effector = chain[chain.length - 1];
      const effectorPos = originalPositions.get(effector.id)!.clone();
      
      const distance = effectorPos.distanceTo(targetPos);
      if (distance < tolerance) continue;
      
      maxError = Math.max(maxError, distance);

      // Forward reaching: from effector to root
      // Set effector to target
      const effectorTarget = targetPos.clone().multiplyScalar(target.weight);
      
      // Backward reaching: from root to effector
      // Root stays fixed
      const root = chain[0];
      const rootPos = originalPositions.get(root.id)!.clone();
      
      // Forward pass
      for (let i = chain.length - 1; i > 0; i--) {
        const current = chain[i];
        const parent = chain[i - 1];
        
        const currentPos = originalPositions.get(current.id)!.clone();
        const parentPos = originalPositions.get(parent.id)!.clone();
        
        // Direction from parent to current
        const dir = currentPos.clone().sub(parentPos).normalize();
        const length = current.lengthM || parentPos.distanceTo(currentPos);
        
        // New position
        const newPos = parentPos.clone().add(dir.multiplyScalar(length));
        originalPositions.set(current.id, newPos);
      }
      
      // Backward pass (root stays fixed)
      originalPositions.set(root.id, rootPos);
      
      for (let i = 1; i < chain.length; i++) {
        const current = chain[i];
        const parent = chain[i - 1];
        
        const currentPos = originalPositions.get(current.id)!.clone();
        const parentPos = originalPositions.get(parent.id)!.clone();
        
        const dir = currentPos.clone().sub(parentPos).normalize();
        const length = current.lengthM || parentPos.distanceTo(currentPos);
        
        const newPos = parentPos.clone().add(dir.multiplyScalar(length));
        originalPositions.set(current.id, newPos);
      }
    }

    if (maxError < tolerance) break;
  }

  // Convert positions back to rotations
  for (const bone of bones) {
    const pos = originalPositions.get(bone.id);
    if (!pos) continue;
    
    // Compute rotation from parent
    let parent = bone.parentId ? boneMap.get(bone.parentId) : null;
    if (!parent) {
      // Root bone - absolute rotation
      const rot = new THREE.Euler();
      rot.setFromVector3(new THREE.Vector3(bone.rot[0], bone.rot[1], bone.rot[2]));
      results.set(bone.id, rot);
      continue;
    }
    
    const parentPos = originalPositions.get(parent.id);
    const bonePos = pos;
    if (!parentPos || !bonePos) continue;
    
    const dir = bonePos.clone().sub(parentPos).normalize();
    const targetDir = new THREE.Vector3(0, 1, 0); // Bones point along +Y in local space
    
    const quat = new THREE.Quaternion().setFromUnitVectors(targetDir, dir);
    const rot = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
    results.set(bone.id, rot);
  }

  return results;
}

/** Apply FABRIK results to rig state */
export function applyFABRIKToRigState(
  rigState: { bones: RigBone[] },
  results: Map<string, THREE.Euler>
): { bones: RigBone[] } {
  return {
    bones: rigState.bones.map(bone => {
      const result = results.get(bone.id);
      if (!result) return bone;
      return {
        ...bone,
        rot: [
          THREE.MathUtils.radToDeg(result.x),
          THREE.MathUtils.radToDeg(result.y),
          THREE.MathUtils.radToDeg(result.z)
        ]
      };
    })
  };
}

/** Create IK targets from viewport raycast or procedural goals */
export function createIKTargetsFromGoals(
  bones: RigBone[],
  goals: { boneName: string; position: THREE.Vector3; weight: number }[]
): IKTarget[] {
  const boneMap = new Map(bones.map(b => [b.name, b]));
  
  return goals
    .map(g => {
      const bone = boneMap.get(g.boneName);
      if (!bone) return null;
      return {
        boneId: bone.id,
        target: g.position,
        weight: g.weight
      };
    })
    .filter((t): t is IKTarget => t !== null);
}

/** Procedural foot placement for uneven terrain */
export function computeFootIKTargets(
  bones: RigBone[],
  leftFootName: string,
  rightFootName: string,
  raycastFn: (pos: THREE.Vector3, dir: THREE.Vector3) => THREE.Vector3 | null,
  pelvisHeight: number,
  stepHeight = 0.3
): IKTarget[] {
  const targets: IKTarget[] = [];
  const boneMap = new Map(bones.map(b => [b.name, b]));
  
  const leftFoot = boneMap.get(leftFootName);
  const rightFoot = boneMap.get(rightFootName);
  
  if (leftFoot) {
    // Raycast down from foot position
    const footPos = new THREE.Vector3(leftFoot.offset[0], leftFoot.offset[1], leftFoot.offset[2]);
    const hit = raycastFn(footPos, new THREE.Vector3(0, -1, 0));
    if (hit) {
      const target = hit.clone();
      target.y = Math.max(target.y, pelvisHeight - stepHeight);
      targets.push({
        boneId: leftFoot.id,
        target,
        weight: 1.0
      });
    }
  }
  
  if (rightFoot) {
    const footPos = new THREE.Vector3(rightFoot.offset[0], rightFoot.offset[1], rightFoot.offset[2]);
    const hit = raycastFn(footPos, new THREE.Vector3(0, -1, 0));
    if (hit) {
      const target = hit.clone();
      target.y = Math.max(target.y, pelvisHeight - stepHeight);
      targets.push({
        boneId: rightFoot.id,
        target,
        weight: 1.0
      });
    }
  }
  
  return targets;
}