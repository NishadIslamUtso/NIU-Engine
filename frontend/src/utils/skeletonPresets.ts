import { RigBone, RigClip, SkeletonType } from '../types/niu';

export interface MuscleSpec {
  name: string;
  originBone: string;
  originT: number; // 0 = bone start (parent joint), 1 = bone end
  originLocalOffset: [number, number, number];
  insertBone: string;
  insertT: number;
  insertLocalOffset: [number, number, number];
  radiusM: number;
  group: string;
}

const mkBone = (
  id: string,
  name: string,
  parentId: string | null,
  lengthM: number,
  offset: [number, number, number],
  muscleGroup = 'Extensor',
  capsuleRadiusM = 0.055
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
  capsuleRadiusM,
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

// Anatomically grounded skeletons — every limb reaches y = 0.0 and parents to the
// correct girdle (forelimbs -> Thorax/Sternum, hindlimbs -> Pelvis/Hips).
export const CREATURE_SKELETONS: Record<Exclude<SkeletonType, 'humanoid'>, { label: string; bones: RigBone[] }> = {
  quadruped: {
    label: SKELETON_LABELS.quadruped,
    bones: [
      // Facing +Z; Pelvis at rear (-Z), Thorax forward (+Z), Tail trailing (-Z)
      mkBone('q_hips', 'Hips', null, 0.28, [0, 0.90, -0.42], 'Pelvic Core', 0.14),
      mkBone('q_lumbar', 'Lumbar', 'q_hips', 0.30, [0, 0.02, 0.30], 'Axial Core', 0.13),
      mkBone('q_thorax', 'Thorax', 'q_lumbar', 0.36, [0, 0.03, 0.36], 'Thoracic Core', 0.16),
      mkBone('q_neck', 'Neck', 'q_thorax', 0.30, [0, 0.18, 0.24], 'Cervical', 0.10),
      mkBone('q_head', 'Head', 'q_neck', 0.26, [0, 0.06, 0.25], 'Cranial', 0.10),
      mkBone('q_jaw', 'Jaw', 'q_head', 0.14, [0, -0.07, 0.14], 'Mandibular', 0.05),

      // Forelimbs attached to THORAX (shoulder girdle) -> reaching y = 0.0
      mkBone('q_scap_l', 'Scapula_L', 'q_thorax', 0.22, [0.18, -0.06, 0.08], 'Shoulder Girdle', 0.06),
      mkBone('q_fore_u_l', 'ForeUpper_L', 'q_scap_l', 0.34, [0.02, -0.34, -0.06], 'Forelimb Flex/Ext', 0.06),
      mkBone('q_fore_l_l', 'ForeLower_L', 'q_fore_u_l', 0.36, [0, -0.36, 0.04], 'Carpal Ext', 0.045),
      mkBone('q_fore_h_l', 'ForeHoof_L', 'q_fore_l_l', 0.19, [0, -0.19, 0.03], 'Distal Fore', 0.04),

      mkBone('q_scap_r', 'Scapula_R', 'q_thorax', 0.22, [-0.18, -0.06, 0.08], 'Shoulder Girdle', 0.06),
      mkBone('q_fore_u_r', 'ForeUpper_R', 'q_scap_r', 0.34, [-0.02, -0.34, -0.06], 'Forelimb Flex/Ext', 0.06),
      mkBone('q_fore_l_r', 'ForeLower_R', 'q_fore_u_r', 0.36, [0, -0.36, 0.04], 'Carpal Ext', 0.045),
      mkBone('q_fore_h_r', 'ForeHoof_R', 'q_fore_l_r', 0.19, [0, -0.19, 0.03], 'Distal Fore', 0.04),

      // Hindlimbs attached to HIPS/PELVIS -> reaching y = 0.0
      mkBone('q_hind_u_l', 'HindUpper_L', 'q_hips', 0.36, [0.18, -0.32, 0.06], 'Femoral', 0.08),
      mkBone('q_hind_l_l', 'HindLower_L', 'q_hind_u_l', 0.36, [0, -0.34, -0.12], 'Crural', 0.055),
      mkBone('q_hind_c_l', 'HindCannon_L', 'q_hind_l_l', 0.25, [0, -0.24, 0.05], 'Hock/Metatarsal', 0.04),

      mkBone('q_hind_u_r', 'HindUpper_R', 'q_hips', 0.36, [-0.18, -0.32, 0.06], 'Femoral', 0.08),
      mkBone('q_hind_l_r', 'HindLower_R', 'q_hind_u_r', 0.36, [0, -0.34, -0.12], 'Crural', 0.055),
      mkBone('q_hind_c_r', 'HindCannon_R', 'q_hind_l_r', 0.25, [0, -0.24, 0.05], 'Hock/Metatarsal', 0.04),

      // Tail trailing behind pelvis (-Z)
      mkBone('q_tail1', 'Tail_01', 'q_hips', 0.28, [0, 0.04, -0.28], 'Caudal', 0.035),
      mkBone('q_tail2', 'Tail_02', 'q_tail1', 0.28, [0, -0.12, -0.24], 'Caudal', 0.025),
    ],
  },
  serpent: {
    label: SKELETON_LABELS.serpent,
    bones: [
      // 11 grounded vertebrae lying horizontally at y = 0.07m along Z axis
      mkBone('s_head', 'Head', null, 0.18, [0, 0.08, 0.95], 'Cranial', 0.06),
      mkBone('s_jaw', 'Jaw', 's_head', 0.12, [0, -0.03, 0.12], 'Mandibular', 0.03),
      mkBone('s_00', 'Spine_00', 's_head', 0.20, [0, -0.01, -0.20], 'Cervical Axial', 0.055),
      ...Array.from({ length: 9 }, (_, i) =>
        mkBone(`s_0${i + 1}`, `Spine_0${i + 1}`, `s_0${i}`, 0.20, [0, 0, -0.20], 'Costocutaneous', Math.max(0.02, 0.055 - i * 0.0038))
      ),
      mkBone('s_tail', 'TailTip', 's_09', 0.18, [0, 0, -0.18], 'Caudal', 0.018),
    ],
  },
  bird: {
    label: SKELETON_LABELS.bird,
    bones: [
      mkBone('b_pelvis', 'Pelvis', null, 0.20, [0, 0.44, -0.04], 'Pelvic Core', 0.08),
      mkBone('b_sternum', 'Sternum', 'b_pelvis', 0.22, [0, 0.10, 0.16], 'Pectoral Core', 0.11),
      mkBone('b_neck', 'Neck', 'b_sternum', 0.14, [0, 0.14, 0.08], 'Cervical', 0.045),
      mkBone('b_head', 'Head', 'b_neck', 0.12, [0, 0.06, 0.10], 'Cranial', 0.055),
      mkBone('b_beak', 'Beak', 'b_head', 0.10, [0, -0.01, 0.10], 'Beak', 0.02),
      // 3-segment folding wings on Sternum
      mkBone('b_hum_l', 'Humerus_L', 'b_sternum', 0.24, [-0.22, 0.04, -0.02], 'Wing Base', 0.035),
      mkBone('b_ulna_l', 'Ulna_L', 'b_hum_l', 0.26, [-0.25, 0.02, -0.06], 'Wing Mid', 0.028),
      mkBone('b_carp_l', 'Carpus_L', 'b_ulna_l', 0.24, [-0.23, -0.01, -0.05], 'Primary Tip', 0.02),
      mkBone('b_hum_r', 'Humerus_R', 'b_sternum', 0.24, [0.22, 0.04, -0.02], 'Wing Base', 0.035),
      mkBone('b_ulna_r', 'Ulna_R', 'b_hum_r', 0.26, [0.25, 0.02, -0.06], 'Wing Mid', 0.028),
      mkBone('b_carp_r', 'Carpus_R', 'b_ulna_r', 0.24, [0.23, -0.01, -0.05], 'Primary Tip', 0.02),
      // 3-segment avian legs reaching y = 0.0
      mkBone('b_fem_l', 'Femur_L', 'b_pelvis', 0.16, [-0.08, -0.14, 0.04], 'Hind', 0.03),
      mkBone('b_tib_l', 'Tibiotarsus_L', 'b_fem_l', 0.18, [0, -0.17, -0.05], 'Hind', 0.022),
      mkBone('b_tar_l', 'Tarsus_L', 'b_tib_l', 0.14, [0, -0.13, 0.04], 'Foot', 0.018),
      mkBone('b_fem_r', 'Femur_R', 'b_pelvis', 0.16, [0.08, -0.14, 0.04], 'Hind', 0.03),
      mkBone('b_tib_r', 'Tibiotarsus_R', 'b_fem_r', 0.18, [0, -0.17, -0.05], 'Hind', 0.022),
      mkBone('b_tar_r', 'Tarsus_R', 'b_tib_r', 0.14, [0, -0.13, 0.04], 'Foot', 0.018),
      mkBone('b_tail', 'TailFan', 'b_pelvis', 0.26, [0, 0.03, -0.25], 'Caudal', 0.04),
    ],
  },
  insect: {
    label: SKELETON_LABELS.insect,
    bones: [
      mkBone('i_thorax', 'Thorax', null, 0.24, [0, 0.24, 0], 'Thoracic', 0.09),
      mkBone('i_head', 'Head', 'i_thorax', 0.16, [0, 0.02, 0.22], 'Cranial', 0.075),
      mkBone('i_ant1_l', 'Antenna1_L', 'i_head', 0.14, [-0.06, 0.06, 0.10], 'Sensory', 0.012),
      mkBone('i_ant2_l', 'Antenna2_L', 'i_ant1_l', 0.14, [-0.04, 0.01, 0.12], 'Sensory', 0.008),
      mkBone('i_ant1_r', 'Antenna1_R', 'i_head', 0.14, [0.06, 0.06, 0.10], 'Sensory', 0.012),
      mkBone('i_ant2_r', 'Antenna2_R', 'i_ant1_r', 0.14, [0.04, 0.01, 0.12], 'Sensory', 0.008),
      mkBone('i_abd1', 'Abdomen_01', 'i_thorax', 0.24, [0, -0.02, -0.26], 'Abdominal', 0.11),
      mkBone('i_abd2', 'Abdomen_02', 'i_abd1', 0.24, [0, -0.02, -0.22], 'Abdominal', 0.08),
      // 6 three-segment arched arthropod legs planted cleanly on y = 0.0
      ...([1, 2, 3] as const).flatMap((n) => {
        const zOff = n === 1 ? 0.12 : n === 2 ? 0.0 : -0.12;
        const zReach = n === 1 ? 0.14 : n === 2 ? 0.0 : -0.14;
        return [
          mkBone(`i_fem${n}l`, `Femur${n}_L`, 'i_thorax', 0.24, [-0.20, 0.10, zOff + zReach * 0.3], 'Arthropod Leg', 0.022),
          mkBone(`i_tib${n}l`, `Tibia${n}_L`, `i_fem${n}l`, 0.28, [-0.14, -0.24, zReach * 0.45], 'Arthropod Leg', 0.016),
          mkBone(`i_tar${n}l`, `Tarsus${n}_L`, `i_tib${n}l`, 0.12, [-0.06, -0.10, zReach * 0.25], 'Arthropod Foot', 0.012),

          mkBone(`i_fem${n}r`, `Femur${n}_R`, 'i_thorax', 0.24, [0.20, 0.10, zOff + zReach * 0.3], 'Arthropod Leg', 0.022),
          mkBone(`i_tib${n}r`, `Tibia${n}_R`, `i_fem${n}r`, 0.28, [0.14, -0.24, zReach * 0.45], 'Arthropod Leg', 0.016),
          mkBone(`i_tar${n}r`, `Tarsus${n}_R`, `i_tib${n}r`, 0.12, [0.06, -0.10, zReach * 0.25], 'Arthropod Foot', 0.012),
        ];
      }),
    ],
  },
  fish: {
    label: SKELETON_LABELS.fish,
    bones: [
      mkBone('f_head', 'Head', null, 0.24, [0, 0.45, 0.52], 'Cranial', 0.11),
      mkBone('f_jaw', 'Jaw', 'f_head', 0.14, [0, -0.06, 0.14], 'Mandibular', 0.04),
      mkBone('f_01', 'Spine_01', 'f_head', 0.28, [0, 0, -0.28], 'Myomere Trunk', 0.12),
      mkBone('f_02', 'Spine_02', 'f_01', 0.26, [0, 0, -0.26], 'Myomere Mid', 0.095),
      mkBone('f_03', 'Spine_03', 'f_02', 0.24, [0, 0, -0.24], 'Peduncle', 0.06),
      mkBone('f_tail_u', 'CaudalUpper', 'f_03', 0.26, [0, 0.16, -0.22], 'Fin', 0.02),
      mkBone('f_tail_l', 'CaudalLower', 'f_03', 0.26, [0, -0.16, -0.22], 'Fin', 0.02),
      mkBone('f_dorsal', 'DorsalFin', 'f_01', 0.20, [0, 0.20, -0.06], 'Fin', 0.02),
      mkBone('f_pec_l', 'Pectoral_L', 'f_01', 0.18, [-0.16, -0.06, 0.04], 'Fin', 0.018),
      mkBone('f_pec_r', 'Pectoral_R', 'f_01', 0.18, [0.16, -0.06, 0.04], 'Fin', 0.018),
    ],
  },
  plant: {
    label: SKELETON_LABELS.plant,
    bones: [
      mkBone('p_root', 'RootCrown', null, 0.55, [0, 0.0, 0], 'Anchor', 0.12),
      mkBone('p_trunk1', 'TrunkLower', 'p_root', 0.65, [0, 0.65, 0], 'Cambium', 0.11),
      mkBone('p_trunk2', 'TrunkUpper', 'p_trunk1', 0.60, [0, 0.60, 0], 'Cambium', 0.085),
      mkBone('p_br1', 'Branch_01', 'p_trunk2', 0.55, [0.38, 0.32, 0.18], 'Reaction Wood', 0.045),
      mkBone('p_br2', 'Branch_02', 'p_trunk2', 0.55, [-0.40, 0.30, -0.14], 'Reaction Wood', 0.045),
      mkBone('p_br3', 'Branch_03', 'p_trunk2', 0.50, [0.12, 0.36, -0.36], 'Reaction Wood', 0.04),
      mkBone('p_br4', 'Branch_04', 'p_trunk2', 0.50, [-0.18, 0.38, 0.34], 'Reaction Wood', 0.04),
      mkBone('p_crown', 'Canopy', 'p_trunk2', 0.52, [0, 0.52, 0], 'Crown', 0.07),
    ],
  },
};

// Anatomical Hill-type agonist/antagonist muscle bundles per skeleton type
export const SKELETON_MUSCLES: Record<SkeletonType, MuscleSpec[]> = {
  humanoid: [
    // Torso & Core
    { name: 'Rectus Abdominis', originBone: 'Pelvis', originT: 0.5, originLocalOffset: [0, 0.02, 0.10], insertBone: 'Chest', insertT: 0.5, insertLocalOffset: [0, 0.0, 0.11], radiusM: 0.048, group: 'Core' },
    { name: 'Erector Spinae L', originBone: 'Pelvis', originT: 0.4, originLocalOffset: [-0.055, 0.02, -0.09], insertBone: 'Chest', insertT: 0.6, insertLocalOffset: [-0.055, 0.02, -0.09], radiusM: 0.038, group: 'Back' },
    { name: 'Erector Spinae R', originBone: 'Pelvis', originT: 0.4, originLocalOffset: [0.055, 0.02, -0.09], insertBone: 'Chest', insertT: 0.6, insertLocalOffset: [0.055, 0.02, -0.09], radiusM: 0.038, group: 'Back' },
    { name: 'Pectoralis Major L', originBone: 'Chest', originT: 0.5, originLocalOffset: [-0.04, 0.03, 0.10], insertBone: 'UpperArm_L', insertT: 0.35, insertLocalOffset: [0, 0, 0.04], radiusM: 0.042, group: 'Chest' },
    { name: 'Pectoralis Major R', originBone: 'Chest', originT: 0.5, originLocalOffset: [0.04, 0.03, 0.10], insertBone: 'UpperArm_R', insertT: 0.35, insertLocalOffset: [0, 0, 0.04], radiusM: 0.042, group: 'Chest' },
    { name: 'Latissimus Dorsi L', originBone: 'Spine_01', originT: 0.5, originLocalOffset: [-0.07, 0, -0.08], insertBone: 'UpperArm_L', insertT: 0.35, insertLocalOffset: [0, 0, -0.04], radiusM: 0.04, group: 'Back' },
    { name: 'Latissimus Dorsi R', originBone: 'Spine_01', originT: 0.5, originLocalOffset: [0.07, 0, -0.08], insertBone: 'UpperArm_R', insertT: 0.35, insertLocalOffset: [0, 0, -0.04], radiusM: 0.04, group: 'Back' },
    // Arms (Biceps / Triceps / Deltoid)
    { name: 'Deltoid L', originBone: 'Clavicle_L', originT: 0.85, originLocalOffset: [-0.02, 0.03, 0], insertBone: 'UpperArm_L', insertT: 0.45, insertLocalOffset: [-0.03, 0, 0], radiusM: 0.036, group: 'Shoulder' },
    { name: 'Deltoid R', originBone: 'Clavicle_R', originT: 0.85, originLocalOffset: [0.02, 0.03, 0], insertBone: 'UpperArm_R', insertT: 0.45, insertLocalOffset: [0.03, 0, 0], radiusM: 0.036, group: 'Shoulder' },
    { name: 'Biceps Brachii L', originBone: 'UpperArm_L', originT: 0.12, originLocalOffset: [0, 0, 0.035], insertBone: 'ForeArm_L', insertT: 0.25, insertLocalOffset: [0, 0, 0.03], radiusM: 0.031, group: 'Arm' },
    { name: 'Triceps Brachii L', originBone: 'UpperArm_L', originT: 0.12, originLocalOffset: [0, 0, -0.038], insertBone: 'ForeArm_L', insertT: 0.08, insertLocalOffset: [0, 0, -0.03], radiusM: 0.032, group: 'Arm' },
    { name: 'Biceps Brachii R', originBone: 'UpperArm_R', originT: 0.12, originLocalOffset: [0, 0, 0.035], insertBone: 'ForeArm_R', insertT: 0.25, insertLocalOffset: [0, 0, 0.03], radiusM: 0.031, group: 'Arm' },
    { name: 'Triceps Brachii R', originBone: 'UpperArm_R', originT: 0.12, originLocalOffset: [0, 0, -0.038], insertBone: 'ForeArm_R', insertT: 0.08, insertLocalOffset: [0, 0, -0.03], radiusM: 0.032, group: 'Arm' },
    // Legs (Glutes / Quads / Hamstrings / Calves)
    { name: 'Gluteus Max L', originBone: 'Pelvis', originT: 0.3, originLocalOffset: [-0.09, 0.02, -0.09], insertBone: 'Thigh_L', insertT: 0.32, insertLocalOffset: [-0.02, 0, -0.07], radiusM: 0.056, group: 'Hip' },
    { name: 'Gluteus Max R', originBone: 'Pelvis', originT: 0.3, originLocalOffset: [0.09, 0.02, -0.09], insertBone: 'Thigh_R', insertT: 0.32, insertLocalOffset: [0.02, 0, -0.07], radiusM: 0.056, group: 'Hip' },
    { name: 'Quadriceps L', originBone: 'Thigh_L', originT: 0.10, originLocalOffset: [0, 0, 0.065], insertBone: 'Knee_L', insertT: 0.12, insertLocalOffset: [0, 0, 0.055], radiusM: 0.052, group: 'Leg' },
    { name: 'Hamstring L', originBone: 'Thigh_L', originT: 0.08, originLocalOffset: [0, 0, -0.065], insertBone: 'Knee_L', insertT: 0.22, insertLocalOffset: [0, 0, -0.05], radiusM: 0.044, group: 'Leg' },
    { name: 'Quadriceps R', originBone: 'Thigh_R', originT: 0.10, originLocalOffset: [0, 0, 0.065], insertBone: 'Knee_R', insertT: 0.12, insertLocalOffset: [0, 0, 0.055], radiusM: 0.052, group: 'Leg' },
    { name: 'Hamstring R', originBone: 'Thigh_R', originT: 0.08, originLocalOffset: [0, 0, -0.065], insertBone: 'Knee_R', insertT: 0.22, insertLocalOffset: [0, 0, -0.05], radiusM: 0.044, group: 'Leg' },
    { name: 'Gastrocnemius L', originBone: 'Knee_L', originT: 0.05, originLocalOffset: [0, 0, -0.05], insertBone: 'Foot_L', insertT: 0.15, insertLocalOffset: [0, 0.01, -0.06], radiusM: 0.038, group: 'Calf' },
    { name: 'Gastrocnemius R', originBone: 'Knee_R', originT: 0.05, originLocalOffset: [0, 0, -0.05], insertBone: 'Foot_R', insertT: 0.15, insertLocalOffset: [0, 0.01, -0.06], radiusM: 0.038, group: 'Calf' },
    { name: 'Tibialis Ant L', originBone: 'Knee_L', originT: 0.12, originLocalOffset: [0, 0, 0.04], insertBone: 'Foot_L', insertT: 0.45, insertLocalOffset: [0, 0.02, 0.04], radiusM: 0.026, group: 'Shin' },
    { name: 'Tibialis Ant R', originBone: 'Knee_R', originT: 0.12, originLocalOffset: [0, 0, 0.04], insertBone: 'Foot_R', insertT: 0.45, insertLocalOffset: [0, 0.02, 0.04], radiusM: 0.026, group: 'Shin' },
  ],
  quadruped: [
    { name: 'Longissimus L', originBone: 'Hips', originT: 0.5, originLocalOffset: [0.09, 0.08, 0], insertBone: 'Thorax', insertT: 0.6, insertLocalOffset: [0.09, 0.09, 0], radiusM: 0.055, group: 'Axial' },
    { name: 'Longissimus R', originBone: 'Hips', originT: 0.5, originLocalOffset: [-0.09, 0.08, 0], insertBone: 'Thorax', insertT: 0.6, insertLocalOffset: [-0.09, 0.09, 0], radiusM: 0.055, group: 'Axial' },
    { name: 'Brachiocephalicus L', originBone: 'Neck', originT: 0.5, originLocalOffset: [0.07, -0.02, 0], insertBone: 'ForeUpper_L', insertT: 0.45, insertLocalOffset: [0.04, 0, 0.05], radiusM: 0.042, group: 'Shoulder' },
    { name: 'Brachiocephalicus R', originBone: 'Neck', originT: 0.5, originLocalOffset: [-0.07, -0.02, 0], insertBone: 'ForeUpper_R', insertT: 0.45, insertLocalOffset: [-0.04, 0, 0.05], radiusM: 0.042, group: 'Shoulder' },
    { name: 'Triceps L', originBone: 'Scapula_L', originT: 0.2, originLocalOffset: [0.03, 0, -0.06], insertBone: 'ForeLower_L', insertT: 0.15, insertLocalOffset: [0, 0, -0.045], radiusM: 0.042, group: 'Forelimb' },
    { name: 'Triceps R', originBone: 'Scapula_R', originT: 0.2, originLocalOffset: [-0.03, 0, -0.06], insertBone: 'ForeLower_R', insertT: 0.15, insertLocalOffset: [0, 0, -0.045], radiusM: 0.042, group: 'Forelimb' },
    { name: 'Biceps Brachii L', originBone: 'Scapula_L', originT: 0.7, originLocalOffset: [0, 0, 0.045], insertBone: 'ForeLower_L', insertT: 0.25, insertLocalOffset: [0, 0, 0.04], radiusM: 0.032, group: 'Forelimb' },
    { name: 'Biceps Brachii R', originBone: 'Scapula_R', originT: 0.7, originLocalOffset: [0, 0, 0.045], insertBone: 'ForeLower_R', insertT: 0.25, insertLocalOffset: [0, 0, 0.04], radiusM: 0.032, group: 'Forelimb' },
    { name: 'Gluteal L', originBone: 'Hips', originT: 0.4, originLocalOffset: [0.14, 0.05, 0.04], insertBone: 'HindUpper_L', insertT: 0.35, insertLocalOffset: [0.04, 0, -0.07], radiusM: 0.062, group: 'Hindlimb' },
    { name: 'Gluteal R', originBone: 'Hips', originT: 0.4, originLocalOffset: [-0.14, 0.05, 0.04], insertBone: 'HindUpper_R', insertT: 0.35, insertLocalOffset: [-0.04, 0, -0.07], radiusM: 0.062, group: 'Hindlimb' },
    { name: 'Quadriceps L', originBone: 'HindUpper_L', originT: 0.15, originLocalOffset: [0, 0, 0.06], insertBone: 'HindLower_L', insertT: 0.12, insertLocalOffset: [0, 0, 0.05], radiusM: 0.048, group: 'Hindlimb' },
    { name: 'Quadriceps R', originBone: 'HindUpper_R', originT: 0.15, originLocalOffset: [0, 0, 0.06], insertBone: 'HindLower_R', insertT: 0.12, insertLocalOffset: [0, 0, 0.05], radiusM: 0.048, group: 'Hindlimb' },
    { name: 'Gastrocnemius L', originBone: 'HindLower_L', originT: 0.1, originLocalOffset: [0, 0, -0.05], insertBone: 'HindCannon_L', insertT: 0.15, insertLocalOffset: [0, 0, -0.04], radiusM: 0.036, group: 'Hock' },
    { name: 'Gastrocnemius R', originBone: 'HindLower_R', originT: 0.1, originLocalOffset: [0, 0, -0.05], insertBone: 'HindCannon_R', insertT: 0.15, insertLocalOffset: [0, 0, -0.04], radiusM: 0.036, group: 'Hock' },
  ],
  serpent: Array.from({ length: 8 }, (_, i): MuscleSpec[] => [
    { name: `Epaxial L ${i}`, originBone: `Spine_0${i}`, originT: 0.1, originLocalOffset: [-0.052, 0.01, 0], insertBone: `Spine_0${i + 1}`, insertT: 0.9, insertLocalOffset: [-0.048, 0.01, 0], radiusM: Math.max(0.018, 0.036 - i * 0.0022), group: 'Costocutaneous' },
    { name: `Epaxial R ${i}`, originBone: `Spine_0${i}`, originT: 0.1, originLocalOffset: [0.052, 0.01, 0], insertBone: `Spine_0${i + 1}`, insertT: 0.9, insertLocalOffset: [0.048, 0.01, 0], radiusM: Math.max(0.018, 0.036 - i * 0.0022), group: 'Costocutaneous' },
  ]).flat(),
  bird: [
    { name: 'Pectoralis Major L', originBone: 'Sternum', originT: 0.5, originLocalOffset: [-0.04, -0.06, 0.04], insertBone: 'Humerus_L', insertT: 0.55, insertLocalOffset: [0, -0.03, 0], radiusM: 0.042, group: 'Flight' },
    { name: 'Pectoralis Major R', originBone: 'Sternum', originT: 0.5, originLocalOffset: [0.04, -0.06, 0.04], insertBone: 'Humerus_R', insertT: 0.55, insertLocalOffset: [0, -0.03, 0], radiusM: 0.042, group: 'Flight' },
    { name: 'Supracoracoideus L', originBone: 'Sternum', originT: 0.5, originLocalOffset: [-0.04, 0.06, 0.02], insertBone: 'Humerus_L', insertT: 0.45, insertLocalOffset: [0, 0.03, 0], radiusM: 0.026, group: 'Upstroke' },
    { name: 'Supracoracoideus R', originBone: 'Sternum', originT: 0.5, originLocalOffset: [0.04, 0.06, 0.02], insertBone: 'Humerus_R', insertT: 0.45, insertLocalOffset: [0, 0.03, 0], radiusM: 0.026, group: 'Upstroke' },
    { name: 'Wing Flexor L', originBone: 'Humerus_L', originT: 0.2, originLocalOffset: [0, 0, -0.03], insertBone: 'Ulna_L', insertT: 0.5, insertLocalOffset: [0, 0, -0.02], radiusM: 0.02, group: 'Wing' },
    { name: 'Wing Flexor R', originBone: 'Humerus_R', originT: 0.2, originLocalOffset: [0, 0, -0.03], insertBone: 'Ulna_R', insertT: 0.5, insertLocalOffset: [0, 0, -0.02], radiusM: 0.02, group: 'Wing' },
    { name: 'Tibiotarsus L', originBone: 'Femur_L', originT: 0.2, originLocalOffset: [0, 0, -0.025], insertBone: 'Tibiotarsus_L', insertT: 0.6, insertLocalOffset: [0, 0, -0.02], radiusM: 0.018, group: 'Leg' },
    { name: 'Tibiotarsus R', originBone: 'Femur_R', originT: 0.2, originLocalOffset: [0, 0, -0.025], insertBone: 'Tibiotarsus_R', insertT: 0.6, insertLocalOffset: [0, 0, -0.02], radiusM: 0.018, group: 'Leg' },
  ],
  insect: [1, 2, 3].flatMap((n) => [
    { name: `Levator${n}_L`, originBone: 'Thorax', originT: 0.5, originLocalOffset: [-0.07, 0.03, 0.08 - (n - 1) * 0.08] as [number, number, number], insertBone: `Femur${n}_L`, insertT: 0.45, insertLocalOffset: [0, 0.02, 0] as [number, number, number], radiusM: 0.014, group: 'Arthropod' },
    { name: `Depressor${n}_L`, originBone: `Femur${n}_L`, originT: 0.3, originLocalOffset: [0, -0.02, 0] as [number, number, number], insertBone: `Tibia${n}_L`, insertT: 0.45, insertLocalOffset: [0, -0.015, 0] as [number, number, number], radiusM: 0.012, group: 'Arthropod' },
    { name: `Levator${n}_R`, originBone: 'Thorax', originT: 0.5, originLocalOffset: [0.07, 0.03, 0.08 - (n - 1) * 0.08] as [number, number, number], insertBone: `Femur${n}_R`, insertT: 0.45, insertLocalOffset: [0, 0.02, 0] as [number, number, number], radiusM: 0.014, group: 'Arthropod' },
    { name: `Depressor${n}_R`, originBone: `Femur${n}_R`, originT: 0.3, originLocalOffset: [0, -0.02, 0] as [number, number, number], insertBone: `Tibia${n}_R`, insertT: 0.45, insertLocalOffset: [0, -0.015, 0] as [number, number, number], radiusM: 0.012, group: 'Arthropod' },
  ]),
  fish: [
    { name: 'Myomere L1', originBone: 'Head', originT: 0.8, originLocalOffset: [-0.09, 0.0, 0], insertBone: 'Spine_01', insertT: 0.9, insertLocalOffset: [-0.085, 0, 0], radiusM: 0.048, group: 'Myomere' },
    { name: 'Myomere R1', originBone: 'Head', originT: 0.8, originLocalOffset: [0.09, 0.0, 0], insertBone: 'Spine_01', insertT: 0.9, insertLocalOffset: [0.085, 0, 0], radiusM: 0.048, group: 'Myomere' },
    { name: 'Myomere L2', originBone: 'Spine_01', originT: 0.2, originLocalOffset: [-0.085, 0, 0], insertBone: 'Spine_02', insertT: 0.9, insertLocalOffset: [-0.068, 0, 0], radiusM: 0.042, group: 'Myomere' },
    { name: 'Myomere R2', originBone: 'Spine_01', originT: 0.2, originLocalOffset: [0.085, 0, 0], insertBone: 'Spine_02', insertT: 0.9, insertLocalOffset: [0.068, 0, 0], radiusM: 0.042, group: 'Myomere' },
    { name: 'Myomere L3', originBone: 'Spine_02', originT: 0.2, originLocalOffset: [-0.062, 0, 0], insertBone: 'Spine_03', insertT: 0.9, insertLocalOffset: [-0.04, 0, 0], radiusM: 0.03, group: 'Myomere' },
    { name: 'Myomere R3', originBone: 'Spine_02', originT: 0.2, originLocalOffset: [0.062, 0, 0], insertBone: 'Spine_03', insertT: 0.9, insertLocalOffset: [0.04, 0, 0], radiusM: 0.03, group: 'Myomere' },
  ],
  plant: [
    { name: 'Tension Fiber 1', originBone: 'TrunkLower', originT: 0.4, originLocalOffset: [0.08, 0, 0.04], insertBone: 'Branch_01', insertT: 0.5, insertLocalOffset: [0, 0, 0], radiusM: 0.025, group: 'Vascular' },
    { name: 'Tension Fiber 2', originBone: 'TrunkLower', originT: 0.4, originLocalOffset: [-0.08, 0, -0.04], insertBone: 'Branch_02', insertT: 0.5, insertLocalOffset: [0, 0, 0], radiusM: 0.025, group: 'Vascular' },
    { name: 'Tension Fiber 3', originBone: 'TrunkLower', originT: 0.4, originLocalOffset: [0.02, 0, -0.08], insertBone: 'Branch_03', insertT: 0.5, insertLocalOffset: [0, 0, 0], radiusM: 0.025, group: 'Vascular' },
    { name: 'Tension Fiber 4', originBone: 'TrunkLower', originT: 0.4, originLocalOffset: [-0.04, 0, 0.08], insertBone: 'Branch_04', insertT: 0.5, insertLocalOffset: [0, 0, 0], radiusM: 0.025, group: 'Vascular' },
  ],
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
  if (ids.some((id) => id.startsWith('s_0') || id === 's_head')) return 'serpent';
  if (ids.some((id) => id.startsWith('q_'))) return 'quadruped';
  if (ids.some((id) => id.startsWith('b_'))) return 'bird';
  if (ids.some((id) => id.startsWith('i_'))) return 'insect';
  if (ids.some((id) => id.startsWith('f_'))) return 'fish';
  if (ids.some((id) => id.startsWith('p_'))) return 'plant';
  return 'humanoid';
}
