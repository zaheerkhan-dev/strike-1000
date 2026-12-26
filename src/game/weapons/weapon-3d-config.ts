/**
 * STRIKE 1000 — Single Declarative 3D Weapon Contract (`WEAPON_3D_CONFIGS`).
 *
 * Consolidates EVERY per-weapon 3D transform, hand grip profile, reload magazine
 * handoff matrix, recoil spring profile, ADS FOV, sprint-tuck cant, crouch roll,
 * and draw wrist-roll into ONE config table.
 *
 * Adding future authored weapons (AWM, MP5, Desert Eagle, etc.) requires adding
 * or updating ONE entry here + registering its GLB paths in `weapon-models.ts` —
 * zero scattered magic offsets across 5 renderer files!
 */
import type { WeaponId } from '../types';

export type Vec3Tuple = readonly [number, number, number];
export type GripProfileId = 'm4' | 'ak' | 'side' | 'none';
/** Dedicated 1st-person left-hand morph style covering every firearm class permanently. */
export type FpGripStyle = 'rail' | 'slim' | 'pistol';

/** Exact 3rd-person WeaponSocket mount & barrel muzzle offset (metres). */
export interface SocketWeaponFit {
  readonly scale: number;
  readonly pos: Vec3Tuple;
  readonly muzzleSocket: Vec3Tuple;
}

/** 1st-person fallback WeaponSocket mount for procedural weapons awaiting GLBs. */
export interface ProcSocketFit {
  readonly scale: number;
  readonly pos: Vec3Tuple;
  /** Optional Euler [x, y, z] (rad) aligning WeaponSocket into weapon biomechanics (e.g. -28 deg isosceles pistol). */
  readonly rot?: Vec3Tuple;
}

/**
 * Per-weapon 2nd-order Hooke's Law viewmodel recoil profile separating hip-fire
 * kick from cheek-welded ADS recoil (CoD / Battlefield / Apex standard).
 */
export interface VmRecoilProfile {
  readonly hipZVel: number;
  readonly hipZMax: number;
  readonly hipPitchVel: number;
  readonly hipPitchMax: number;
  readonly hipYawVel: number;
  readonly hipYawMax: number;
  readonly adsZVel: number;
  readonly adsZMax: number;
  readonly adsPitchVel: number;
  readonly adsPitchMax: number;
  readonly adsYawVel: number;
  readonly adsYawMax: number;
  readonly adsRollVel: number;
  readonly adsRollMax: number;
}

/** Tactical sprint-tuck pose offset (lowered & canted across chest when moving fast). */
export interface SprintPoseSpec {
  readonly pos: Vec3Tuple;
  readonly rot: Vec3Tuple;
}

export interface Weapon3DConfig {
  readonly id: WeaponId;
  readonly gripProfile: GripProfileId;
  /** First-person 0-gap left-hand morph style (`rail`=M4/AWP, `slim`=AK/MP5, `pistol`=Deagle). */
  readonly fpGripStyle: FpGripStyle;
  /** Dedicated CS2 first-person idle clip (`FP_Idle_Rifle`, `FP_Idle_SMG`, `FP_Idle_Pistol`). */
  readonly fpIdleClip: 'FP_Idle_Rifle' | 'FP_Idle_SMG' | 'FP_Idle_Pistol';
  /** True when weapon uses pistol upper-body clips (`Idle_Pistol` / `Reload_Pistol`). */
  readonly isPistol: boolean;
  /** True when weapon activates the AK-47 handguard arm override tracks. */
  readonly useAkArmOverride: boolean;
  /** First-person hip resting camera-space base position (metres). */
  readonly hipBasePos: Vec3Tuple;
  /** First-person hip resting convergence rotation [pitch, yaw, roll] (rad), blended to 0 in ADS. */
  readonly hipBaseRot: Vec3Tuple;
  /** Exact ADS camera-space Z eye-relief target (metres), invariant to hipBasePos.z tuning. */
  readonly adsTargetZ: {
    readonly optic: number;
    readonly iron: number;
  };
  /** Narrowed viewmodel FOV while aiming down sights (degrees). */
  readonly adsFov: {
    readonly optic: number;
    readonly iron: number;
    readonly proc: number;
  };
  /** 3rd-person WeaponSocket mount & muzzle tip. */
  readonly socketFit: SocketWeaponFit;
  /** 1st-person procedural fallback socket mount (ignored once authored GLB is registered). */
  readonly procSocketFit: ProcSocketFit;
  /** Exact LeftHand -> WeaponSocket column-major 4x4 matrix during `Reload_Rifle` mag detach. */
  readonly reloadMagHandToSocket?: readonly number[];
  /** Analytical Hooke's Law spring-damper recoil profile. */
  readonly recoil: VmRecoilProfile;
  /** Tactical sprint low-ready cant. */
  readonly sprintPose: SprintPoseSpec;
  /** Subtle ergonomic roll angle (rad) when crouching. */
  readonly crouchCantRoll: number;
  /** Natural wrist-roll angle (rad) blended during equip/draw lift. */
  readonly equipRoll: number;
}

export const VM_FOV_HIP = 63;

export const WEAPON_3D_CONFIGS: Readonly<Record<WeaponId, Weapon3DConfig>> = {
  1: {
    id: 1,
    gripProfile: 'ak',
    fpGripStyle: 'slim',
    fpIdleClip: 'FP_Idle_Rifle',
    isPistol: false,
    useAkArmOverride: true,
    hipBasePos: [0.21, -0.168, -0.385],
    hipBaseRot: [0.015, 0.082, -0.025],
    adsTargetZ: { optic: -0.455, iron: -0.495 },
    adsFov: { optic: 44, iron: 46, proc: 48 },
    socketFit: {
      scale: 0.855,
      pos: [0, -0.151335, -0.176129],
      muzzleSocket: [0, 0.0514, -0.6031],
    },
    procSocketFit: { scale: 1.2, pos: [0, -0.072, 0.055] },
    reloadMagHandToSocket: [
      0.6772329002105829, -0.07286967658718234, -0.7321510615843929, 0.0,
      0.42871367069953725, 0.8477912260240855, 0.31217691389710134, 0.0,
      0.5979632866247238, -0.5252997583070252, 0.6053924151806349, 0.0,
      0.14382725666308555, 0.03629848673618456, 0.0734267673321599, 1.0,
    ],
    recoil: {
      hipZVel: 1.65,
      hipZMax: 0.048,
      hipPitchVel: 2.9,
      hipPitchMax: 0.085,
      hipYawVel: 0.72,
      hipYawMax: 0.022,
      adsZVel: 1.06,
      adsZMax: 0.022,
      adsPitchVel: 0.65,
      adsPitchMax: 0.0125,
      adsYawVel: 0.22,
      adsYawMax: 0.0045,
      adsRollVel: 0.69,
      adsRollMax: 0.014,
    },
    sprintPose: { pos: [-0.032, -0.044, 0.028], rot: [-0.14, 0.26, 0.16] },
    crouchCantRoll: -0.068,
    equipRoll: -0.32,
  },

  2: {
    id: 2,
    gripProfile: 'm4',
    fpGripStyle: 'rail',
    fpIdleClip: 'FP_Idle_Rifle',
    isPistol: false,
    useAkArmOverride: false,
    hipBasePos: [0.21, -0.165, -0.38],
    hipBaseRot: [0.015, 0.082, -0.025],
    adsTargetZ: { optic: -0.455, iron: -0.495 },
    adsFov: { optic: 44, iron: 46, proc: 48 },
    socketFit: {
      scale: 0.85,
      pos: [0, -0.1224, -0.153],
      muzzleSocket: [0, 0.0642, -0.5769],
    },
    procSocketFit: { scale: 1.2, pos: [0, -0.071, 0.052] },
    reloadMagHandToSocket: [
      0.6772329002105828, -0.07286967658718209, -0.7321510615843929, 0.0,
      0.6073745617812709, 0.6170000604367635, 0.5004067429771774, 0.0,
      0.41527297684381226, -0.7835819832167351, 0.4621119923909499, 0.0,
      0.10583641830877788, 0.0075255515029666814, 0.041149324710863334, 1.0,
    ],
    recoil: {
      hipZVel: 1.38,
      hipZMax: 0.042,
      hipPitchVel: 2.3,
      hipPitchMax: 0.07,
      hipYawVel: 0.56,
      hipYawMax: 0.018,
      adsZVel: 0.86,
      adsZMax: 0.018,
      adsPitchVel: 0.48,
      adsPitchMax: 0.0095,
      adsYawVel: 0.16,
      adsYawMax: 0.0035,
      adsRollVel: 0.52,
      adsRollMax: 0.011,
    },
    sprintPose: { pos: [-0.03, -0.042, 0.026], rot: [-0.13, 0.25, 0.15] },
    crouchCantRoll: -0.068,
    equipRoll: -0.28,
  },

  3: {
    id: 3,
    gripProfile: 'm4',
    fpGripStyle: 'slim',
    fpIdleClip: 'FP_Idle_SMG',
    isPistol: false,
    useAkArmOverride: false,
    hipBasePos: [0.19, -0.162, -0.36],
    hipBaseRot: [0.014, 0.072, -0.022],
    adsTargetZ: { optic: -0.36, iron: -0.38 },
    adsFov: { optic: 46, iron: 47, proc: 48 },
    socketFit: {
      scale: 1.0,
      pos: [0, -0.018, 0.004],
      muzzleSocket: [0, 0.052, -0.4],
    },
    procSocketFit: { scale: 1.0, pos: [0, 0, 0] },
    recoil: {
      hipZVel: 0.98,
      hipZMax: 0.032,
      hipPitchVel: 1.6,
      hipPitchMax: 0.05,
      hipYawVel: 0.44,
      hipYawMax: 0.014,
      adsZVel: 0.64,
      adsZMax: 0.013,
      adsPitchVel: 0.36,
      adsPitchMax: 0.007,
      adsYawVel: 0.13,
      adsYawMax: 0.0028,
      adsRollVel: 0.38,
      adsRollMax: 0.0085,
    },
    sprintPose: { pos: [-0.026, -0.038, 0.024], rot: [-0.12, 0.24, 0.14] },
    crouchCantRoll: -0.06,
    equipRoll: -0.26,
  },

  4: {
    id: 4,
    gripProfile: 'side',
    fpGripStyle: 'pistol',
    fpIdleClip: 'FP_Idle_Pistol',
    isPistol: true,
    useAkArmOverride: false,
    hipBasePos: [0.148, -0.118, -0.37],
    hipBaseRot: [0.012, 0.055, -0.015],
    adsTargetZ: { optic: -0.38, iron: -0.38 },
    adsFov: { optic: 48, iron: 48, proc: 48 },
    socketFit: {
      scale: 1.0,
      pos: [0, -0.033, -0.008],
      muzzleSocket: [0, 0.046, -0.215],
    },
    procSocketFit: {
      scale: 1.0,
      pos: [-0.008, 0, -0.02],
      rot: [0, (-28 * Math.PI) / 180, 0],
    },
    recoil: {
      hipZVel: 2.25,
      hipZMax: 0.062,
      hipPitchVel: 4.9,
      hipPitchMax: 0.14,
      hipYawVel: 0.82,
      hipYawMax: 0.025,
      adsZVel: 1.32,
      adsZMax: 0.026,
      adsPitchVel: 1.18,
      adsPitchMax: 0.022,
      adsYawVel: 0.26,
      adsYawMax: 0.0055,
      adsRollVel: 0.78,
      adsRollMax: 0.017,
    },
    sprintPose: { pos: [-0.022, -0.048, 0.02], rot: [-0.22, 0.14, 0.12] },
    crouchCantRoll: -0.055,
    equipRoll: -0.36,
  },

  5: {
    id: 5,
    gripProfile: 'm4',
    fpGripStyle: 'rail',
    fpIdleClip: 'FP_Idle_Rifle',
    isPistol: false,
    useAkArmOverride: false,
    hipBasePos: [0.215, -0.185, -0.42],
    hipBaseRot: [0.015, 0.075, -0.022],
    adsTargetZ: { optic: -0.46, iron: -0.48 },
    adsFov: { optic: 44, iron: 46, proc: 48 },
    socketFit: {
      scale: 1.0,
      pos: [0, -0.022, 0.0],
      muzzleSocket: [0, 0.088, -0.84],
    },
    procSocketFit: { scale: 1.0, pos: [0, 0, 0] },
    recoil: {
      hipZVel: 2.85,
      hipZMax: 0.078,
      hipPitchVel: 5.8,
      hipPitchMax: 0.16,
      hipYawVel: 0.92,
      hipYawMax: 0.028,
      adsZVel: 1.5,
      adsZMax: 0.03,
      adsPitchVel: 1.35,
      adsPitchMax: 0.025,
      adsYawVel: 0.28,
      adsYawMax: 0.006,
      adsRollVel: 0.85,
      adsRollMax: 0.018,
    },
    sprintPose: { pos: [-0.036, -0.05, 0.032], rot: [-0.16, 0.28, 0.18] },
    crouchCantRoll: -0.072,
    equipRoll: -0.34,
  },
};
