// @ts-nocheck
import { BlendTreeNode, RigTrack, RigClip, RigBone, RigState, AnimParams } from '../types/niu';

/** Evaluate a blend tree node and return the resulting tracks for the current parameter values. */
export function evaluateBlendTree(
  node: BlendTreeNode,
  params: AnimParams,
  clips: RigClip[],
  bones: RigBone[]
): RigTrack[] {
  switch (node.type) {
    case 'clip':
      return evaluateClipNode(node, clips);
    case 'blend1d':
      return evaluateBlend1D(node, params, clips, bones);
    case 'blend2d':
      return evaluateBlend2D(node, params, clips, bones);
    case 'additive':
      return evaluateAdditive(node, params, clips, bones);
    case 'override':
      return evaluateOverride(node, params, clips, bones);
    default:
      return [];
  }
}

function evaluateClipNode(node: BlendTreeNode, clips: RigClip[]): RigTrack[] {
  if (!node.clipId) return [];
  const clip = clips.find(c => c.id === node.clipId);
  if (!clip) return [];
  return clip.sceneTracks ?? [];
}

function evaluateBlend1D(
  node: BlendTreeNode,
  params: AnimParams,
  clips: RigClip[],
  bones: RigBone[]
): RigTrack[] {
  if (!node.parameter || !node.thresholds || !node.children || node.children.length === 0) {
    return [];
  }

  const paramValue = params[node.parameter] ?? 0;
  const thresholds = node.thresholds;
  const children = node.children;

  // Find the two children to blend between
  let lowerIndex = 0;
  for (let i = 0; i < thresholds.length - 1; i++) {
    if (paramValue >= thresholds[i] && paramValue <= thresholds[i + 1]) {
      lowerIndex = i;
      break;
    }
    if (paramValue > thresholds[i + 1]) {
      lowerIndex = i + 1;
    }
  }

  const upperIndex = Math.min(lowerIndex + 1, children.length - 1);
  const lowerChild = children[lowerIndex];
  const upperChild = children[upperIndex];

  // Calculate blend weight (0-1)
  const t = thresholds[upperIndex] !== thresholds[lowerIndex]
    ? (paramValue - thresholds[lowerIndex]) / (thresholds[upperIndex] - thresholds[lowerIndex])
    : 0;

  const lowerTracks = evaluateBlendTree(lowerChild, params, clips, []);
  const upperTracks = evaluateBlendTree(upperChild, params, clips, []);

  return blendTracks(lowerTracks, upperTracks, t);
}

function evaluateBlend2D(
  node: BlendTreeNode,
  params: AnimParams,
  clips: RigClip[],
  bones: RigBone[]
): RigTrack[] {
  if (!node.parameters2d || !node.positions2d || !node.children || node.children.length === 0) {
    return [];
  }

  const [xParam, yParam] = node.parameters2d;
  const x = params[xParam] ?? 0;
  const y = params[yParam] ?? 0;
  const positions = node.positions2d;
  const children = node.children;

  // Simple barycentric interpolation: find 3 nearest points and blend
  // For simplicity, use inverse distance weighting
  const weights: number[] = [];
  let totalWeight = 0;

  for (let i = 0; i < children.length; i++) {
    const [px, py] = positions[i] ?? [0, 0];
    const dx = x - px;
    const dy = y - py;
    const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
    const weight = 1 / (dist * dist); // inverse square distance
    weights.push(weight);
    totalWeight += weight;
  }

  // Normalize weights
  const normalizedWeights = weights.map(w => w / totalWeight);

  // Evaluate all children and blend
  let resultTracks: RigTrack[] = [];
  for (let i = 0; i < children.length; i++) {
    const childTracks = evaluateBlendTree(children[i], params, clips, []);
    const weight = normalizedWeights[i];
    resultTracks = addWeightedTracks(resultTracks, childTracks, weight);
  }

  return resultTracks;
}

function evaluateAdditive(
  node: BlendTreeNode,
  params: AnimParams,
  clips: RigClip[],
  bones: RigBone[]
): RigTrack[] {
  if (!node.child) return [];

  const baseTracks = evaluateBlendTree(node.child, params, clips, bones);
  const weight = node.weight ?? 1.0;
  const mask = node.layerMask ?? [];

  // Additive: apply on top of base (will be combined with base layer later)
  // For now, just return the weighted tracks
  return baseTracks.map(t => ({
    ...t,
    keys: t.keys.map(k => ({ t: k.t, v: k.v * weight }))
  }));
}

function evaluateOverride(
  node: BlendTreeNode,
  params: AnimParams,
  clips: RigClip[],
  bones: RigBone[]
): RigTrack[] {
  if (!node.child) return [];

  const childTracks = evaluateBlendTree(node.child, params, clips, bones);
  const weight = node.weight ?? 1.0;
  const mask = node.layerMask ?? [];

  // Override: only affect masked bones
  // This is handled at the layer composition level
  return childTracks.map(t => ({
    ...t,
    keys: t.keys.map(k => ({ t: k.t, v: k.v * weight }))
  }));
}

/** Blend two track arrays with weight t (0 = a, 1 = b) */
function blendTracks(a: RigTrack[], b: RigTrack[], t: number): RigTrack[] {
  const trackMap = new Map<string, RigTrack>();

  // Add tracks from a
  for (const track of a) {
    trackMap.set(track.id, { ...track, keys: track.keys.map(k => ({ t: k.t, v: k.v * (1 - t) })) });
  }

  // Blend in tracks from b
  for (const track of b) {
    const existing = trackMap.get(track.id);
    if (existing) {
      // Blend keys at same timestamps
      const blendedKeys = blendKeyArrays(existing.keys, track.keys, t);
      trackMap.set(track.id, { ...existing, keys: blendedKeys });
    } else {
      trackMap.set(track.id, { ...track, keys: track.keys.map(k => ({ t: k.t, v: k.v * t })) });
    }
  }

  return Array.from(trackMap.values());
}

/** Add weighted tracks to existing */
function addWeightedTracks(base: RigTrack[], add: RigTrack[], weight: number): RigTrack[] {
  const trackMap = new Map<string, RigTrack>();

  for (const track of base) {
    trackMap.set(track.id, { ...track });
  }

  for (const track of add) {
    const existing = trackMap.get(track.id);
    if (existing) {
      const blendedKeys = blendKeyArrays(existing.keys, track.keys, weight);
      trackMap.set(track.id, { ...existing, keys: blendedKeys });
    } else {
      trackMap.set(track.id, {
        ...track,
        keys: track.keys.map(k => ({ t: k.t, v: k.v * weight }))
      });
    }
  }

  return Array.from(trackMap.values());
}

/** Blend two key arrays at the same timestamps */
function blendKeyArray(a: { t: number; v: number }[], b: { t: number; v: number }[], t: number): { t: number; v: number }[] {
  // Create a unified timeline
  const allTimes = new Set<number>();
  for (const k of a) allTimes.add(k.t);
  for (const k of b) allTimes.add(k.t);

  const result: { t: number; v: number }[] = [];

  for (const time of allTimes) {
    const av = interpolateKey(a, time);
    const bv = interpolateKey(b, time);
    const v = av * (1 - t) + bv * t;
    result.push({ t: time, v });
  }

  result.sort((x, y) => x.t - y.t);
  return result;
}

function interpolateKey(keys: { t: number; v: number }[], time: number): number {
  if (keys.length === 0) return 0;
  if (keys.length === 1) return keys[0].v;

  // Find surrounding keys
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t <= time) i++;

  if (i === keys.length - 1) return keys[i].v;
  if (i === 0 && time <= keys[0].t) return keys[0].v;

  const k0 = keys[i];
  const k1 = keys[i + 1];
  const localT = (time - k0.t) / (k1.t - k0.t);
  return k0.v + (k1.v - k0.v) * localT;
}

/** Compose multiple layers (base + additive/override layers) */
export function composeLayers(
  baseTracks: RigTrack[],
  layers: { type: 'additive' | 'override'; weight: number; mask: string[]; tracks: RigTrack[] }[]
): RigTrack[] {
  let result = { ...baseTracks };

  for (const layer of layers) {
    const { type, weight, mask, tracks } = layer;

    for (const track of tracks) {
      // Check if track's target bone is in mask (if mask is specified)
      if (mask.length > 0) {
        // Extract bone ID from track ID (format varies)
        // For now, assume track.id contains bone ID
        if (!mask.some(m => track.id.includes(m))) continue;
      }

      const existing = result.find(t => t.id === track.id);
      if (existing) {
        if (type === 'additive') {
          // Additive: add to existing
          existing.keys = blendKeyArrays(existing.keys, track.keys, weight);
        } else {
          // Override: replace (weight = 1 means full override)
          existing.keys = blendKeyArrays(existing.keys, track.keys, weight);
        }
      } else {
        result.push({ ...track, keys: track.keys.map(k => ({ t: k.t, v: k.v * weight })) });
      }
    }
  }

  return result;
}

/** Get parameter value from AnimParams with defaults */
export function getParam(params: AnimParams, name: string, defaultValue = 0): number {
  return params[name] ?? defaultValue;
}

/** Built-in parameters for animation */
export const BUILTIN_PARAMS = {
  speed: 'speed',     // 0 = idle, 1 = walking, 2 = running
  time: 'time',       // Current clip time
  direction: 'direction', // -1 to 1 for strafe
  slope: 'slope',     // Ground slope angle
} as const;