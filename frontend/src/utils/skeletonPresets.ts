import { RigBone, RigClip, SkeletonType } from '../types/niu';

const mkBone = (
  id: string,
  name: string,
  parentId: string | null,
  lengthM: number,
  offset: [number, number, number],
  muscleGroup = 'Extensor'
): RigBone => ({
  id,
  name,
  parentId,
  muscleGroup,
  kp: 120,
  kd: 12,
  maxTorque: 40,
  rot: [0, 0, 0],
  limitLabel: '±85°',
  segmentMassKg: 1.2,
  capsuleRadiusM: 0.05,
  lengthM,
  offset,
});

export const SKELETON_LABELS: Record<SkeletonType, string> = {
  humanoid: 'Humanoid (Biped)',
  quadruped: 'Quadruped (Cow / Dog / Horse / Deer)',
  serpent: 'Serpent (Snake)',
  bird: 'Avian (Bird)',
  insect: 'Insect (Ant / Beetle · 6 legs)',
  fish: 'Aquatic (Fish)',
  plant: 'Plant / Tree (Flora)',
};

export const CREATURE_SKELETONS: Record<Exclude<SkeletonType, 'humanoid'>, { label: string; bones: RigBone[] }> = {
  quadruped: {
    label: SKELETON_LABELS.quadruped,
    bones: [
      mkBone('q_hips', 'Hips', null, 0.4, [0, 0.95, 0], 'Core'),
      mkBone('q_spine', 'Spine', 'q_hips', 0.45, [0, 0.12, -0.4], 'Axial'),
      mkBone('q_neck', 'Neck', 'q_spine', 0.3, [0, 0.14, -0.42], 'Axial'),
      mkBone('q_head', 'Head', 'q_neck', 0.3, [0, 0.16, -0.3], 'Cranial'),
      mkBone('q_legfl', 'LegFL_upper', 'q_hips', 0.45, [0.2, -0.05, 0.28]),
      mkBone('q_legfl2', 'LegFL_lower', 'q_legfl', 0.45, [0, -0.45, 0]),
      mkBone('q_legfr', 'LegFR_upper', 'q_hips', 0.45, [-0.2, -0.05, 0.28]),
      mkBone('q_legfr2', 'LegFR_lower', 'q_legfr', 0.45, [0, -0.45, 0]),
      mkBone('q_legbl', 'LegBL_upper', 'q_hips', 0.45, [0.2, -0.05, -0.3]),
      mkBone('q_legbl2', 'LegBL_lower', 'q_legbl', 0.45, [0, -0.45, 0]),
      mkBone('q_legbr', 'LegBR_upper', 'q_hips', 0.45, [-0.2, -0.05, -0.3]),
      mkBone('q_legbr2', 'LegBR_lower', 'q_legbr', 0.45, [0, -0.45, 0]),
      mkBone('q_tail1', 'Tail_01', 'q_hips', 0.3, [0, 0.1, 0.35], 'Axial'),
      mkBone('q_tail2', 'Tail_02', 'q_tail1', 0.3, [0, -0.05, 0.3], 'Axial'),
    ],
  },
  serpent: {
    label: SKELETON_LABELS.serpent,
    bones: [
      mkBone('s_00', 'Spine_00', null, 0.28, [0, 0.25, 1.0], 'Axial'),
      ...Array.from({ length: 7 }, (_, i) =>
        mkBone(`s_0${i + 1}`, `Spine_0${i + 1}`, `s_0${i}`, 0.28, [0, 0, -0.28], 'Axial')
      ),
      mkBone('s_head', 'Head', 's_07', 0.22, [0, 0.02, -0.28], 'Cranial'),
    ],
  },
  bird: {
    label: SKELETON_LABELS.bird,
    bones: [
      mkBone('b_hips', 'Hips', null, 0.3, [0, 0.55, 0], 'Core'),
      mkBone('b_spine', 'Spine', 'b_hips', 0.25, [0, 0.18, 0.12], 'Axial'),
      mkBone('b_neck', 'Neck', 'b_spine', 0.16, [0, 0.18, 0.1], 'Axial'),
      mkBone('b_head', 'Head', 'b_neck', 0.18, [0, 0.1, 0.12], 'Cranial'),
      mkBone('b_wingl', 'Wing_L', 'b_spine', 0.55, [-0.1, 0.08, 0], 'Pectoral'),
      mkBone('b_wingtip_l', 'WingTip_L', 'b_wingl', 0.45, [-0.5, 0, 0], 'Pectoral'),
      mkBone('b_wingr', 'Wing_R', 'b_spine', 0.55, [0.1, 0.08, 0], 'Pectoral'),
      mkBone('b_wingtip_r', 'WingTip_R', 'b_wingr', 0.45, [0.5, 0, 0], 'Pectoral'),
      mkBone('b_legl', 'Leg_L', 'b_hips', 0.3, [-0.08, -0.2, 0]),
      mkBone('b_legr', 'Leg_R', 'b_hips', 0.3, [0.08, -0.2, 0]),
      mkBone('b_tail', 'Tail', 'b_hips', 0.3, [0, 0.05, -0.28], 'Axial'),
    ],
  },
  insect: {
    label: SKELETON_LABELS.insect,
    bones: [
      mkBone('i_thorax', 'Thorax', null, 0.3, [0, 0.35, 0], 'Core'),
      mkBone('i_abdomen', 'Abdomen', 'i_thorax', 0.4, [0, -0.02, -0.35], 'Axial'),
      mkBone('i_head', 'Head', 'i_thorax', 0.2, [0, 0.03, 0.3], 'Cranial'),
      mkBone('i_ant_l', 'Antenna_L', 'i_head', 0.25, [-0.08, 0.08, 0.15], 'Sensory'),
      mkBone('i_ant_r', 'Antenna_R', 'i_head', 0.25, [0.08, 0.08, 0.15], 'Sensory'),
      ...([1, 2, 3] as const).flatMap((n) => [
        mkBone(`i_leg${n}l`, `Leg${n}_L`, 'i_thorax', 0.35, [-0.12, -0.1, 0.25 - (n - 1) * 0.25]),
        mkBone(`i_leg${n}r`, `Leg${n}_R`, 'i_thorax', 0.35, [0.12, -0.1, 0.25 - (n - 1) * 0.25]),
      ]),
    ],
  },
  fish: {
    label: SKELETON_LABELS.fish,
    bones: [
      mkBone('f_00', 'Spine_00', null, 0.35, [0, 0.55, 0.5], 'Axial'),
      mkBone('f_01', 'Spine_01', 'f_00', 0.35, [0, 0, -0.35], 'Axial'),
      mkBone('f_02', 'Spine_02', 'f_01', 0.3, [0, 0, -0.32], 'Axial'),
      mkBone('f_tail', 'TailFin', 'f_02', 0.3, [0, 0, -0.3], 'Fin'),
      mkBone('f_dorsal', 'DorsalFin', 'f_01', 0.2, [0, 0.15, 0], 'Fin'),
    ],
  },
  plant: {
    label: SKELETON_LABELS.plant,
    bones: [
      mkBone('p_trunk', 'Trunk', null, 1.2, [0, 0, 0], 'Support'),
      mkBone('p_br1', 'Branch_01', 'p_trunk', 0.8, [0.25, 1.0, 0], 'Support'),
      mkBone('p_br2', 'Branch_02', 'p_trunk', 0.8, [-0.25, 1.1, 0.1], 'Support'),
      mkBone('p_br3', 'Branch_03', 'p_trunk', 0.7, [0.1, 1.2, -0.2], 'Support'),
      mkBone('p_br4', 'Branch_04', 'p_trunk', 0.7, [-0.1, 1.25, 0.2], 'Support'),
      mkBone('p_crown', 'Crown', 'p_trunk', 0.9, [0, 1.35, 0], 'Canopy'),
    ],
  },
};

export const CREATURE_CLIPS: Record<Exclude<SkeletonType, 'humanoid'>, RigClip[]> = {
  quadruped: [
    { id: 'quad_walk', name: 'Walk (diagonal)', tag: 'FK', durationSec: 2.0 },
    { id: 'quad_trot', name: 'Trot', tag: 'FK', durationSec: 1.4 },
    { id: 'quad_gallop', name: 'Gallop', tag: 'FK', durationSec: 1.0 },
    { id: 'quad_graze', name: 'Graze', tag: 'FK', durationSec: 3.5 },
    { id: 'quad_idle', name: 'Idle (breathe)', tag: 'FK', durationSec: 4.0 },
    { id: 'quad_sit', name: 'Sit / Rest', tag: 'FK', durationSec: 3.0 },
  ],
  serpent: [
    { id: 'serpent_slither', name: 'Slither', tag: 'FK', durationSec: 2.0 },
    { id: 'serpent_coil', name: 'Coil (defensive)', tag: 'FK', durationSec: 2.8 },
    { id: 'serpent_strike', name: 'Strike (lunge)', tag: 'FK', durationSec: 1.2 },
    { id: 'serpent_swim', name: 'Swim (wave)', tag: 'FK', durationSec: 2.2 },
    { id: 'serpent_idle_sway', name: 'Idle Sway', tag: 'FK', durationSec: 4.0 },
  ],
  bird: [
    { id: 'bird_flap_fly', name: 'Flap & Fly', tag: 'FK', durationSec: 1.2 },
    { id: 'bird_glide', name: 'Glide', tag: 'FK', durationSec: 3.0 },
    { id: 'bird_hop', name: 'Hop', tag: 'FK', durationSec: 1.4 },
    { id: 'bird_peck', name: 'Peck', tag: 'FK', durationSec: 2.0 },
    { id: 'bird_idle', name: 'Idle (perch)', tag: 'FK', durationSec: 4.0 },
  ],
  insect: [
    { id: 'insect_scurry', name: 'Scurry (tripod)', tag: 'FK', durationSec: 1.0 },
    { id: 'insect_antennae_probe', name: 'Antennae Probe', tag: 'FK', durationSec: 2.4 },
    { id: 'insect_idle', name: 'Idle', tag: 'FK', durationSec: 3.5 },
  ],
  fish: [
    { id: 'fish_swim', name: 'Swim', tag: 'FK', durationSec: 1.8 },
    { id: 'fish_dart', name: 'Dart (burst)', tag: 'FK', durationSec: 0.9 },
    { id: 'fish_idle_hover', name: 'Idle Hover', tag: 'FK', durationSec: 3.5 },
  ],
  plant: [
    { id: 'plant_wind_sway', name: 'Wind Sway', tag: 'FK', durationSec: 3.6 },
    { id: 'plant_gust_bend', name: 'Gust Bend', tag: 'FK', durationSec: 2.4 },
    { id: 'plant_idle', name: 'Idle (calm)', tag: 'FK', durationSec: 5.0 },
  ],
};

export function detectSkeletonType(bones: RigBone[]): SkeletonType {
  if (!bones.length) return 'humanoid';
  const ids = bones.map((b) => b.id);
  if (ids.some((id) => id.startsWith('s_0'))) return 'serpent';
  if (ids.some((id) => id.startsWith('q_'))) return 'quadruped';
  if (ids.some((id) => id.startsWith('b_'))) return 'bird';
  if (ids.some((id) => id.startsWith('i_'))) return 'insect';
  if (ids.some((id) => id.startsWith('f_'))) return 'fish';
  if (ids.some((id) => id.startsWith('p_'))) return 'plant';
  return 'humanoid';
}
