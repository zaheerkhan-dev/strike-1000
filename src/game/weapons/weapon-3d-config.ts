/**
 * STRIKE 1000 — Single Declarative 3D Weapon Contract (`WEAPON_3D_CONFIGS`).
 *
 * Every per-weapon 3D transform, magazine motion, recoil spring profile, ADS FOV, sprint
 * cant, crouch roll and draw roll in one table. A new weapon needs one entry here, its GLB
 * paths in `weapon-models.ts`, and a solved grip from `scripts/handrig/grips.py`; hand
 * offsets are never written by hand.
 */
import type { WeaponId } from '../types';

export type Vec3Tuple = readonly [number, number, number];

/** Exact 3rd-person WeaponSocket mount & barrel muzzle offset (metres). */
export interface SocketWeaponFit {
  readonly scale: number;
  readonly pos: Vec3Tuple;
  readonly muzzleSocket: Vec3Tuple;
}

/** How the magazine leaves the weapon (WeaponSocket space). */
export interface MagazineMotion {
  /** Unit direction the magazine is drawn along. */
  readonly axis: Vec3Tuple;
  /** Distance (m) drawn along `axis` before the hand leaves for the pouch. */
  readonly travel: number;
  /** Rotation (rad about +X) that unlatches it, e.g. rocking an AK magazine forward. */
  readonly rock: number;
  /** Point the rock pivots around. */
  readonly pivot: Vec3Tuple;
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
  /** True when the weapon uses the pistol body clips (`Idle_Pistol` / `Reload_Pistol`). */
  readonly isPistol: boolean;
  /** First-person hip position of the WeaponSocket origin (top of the pistol grip), camera space (m). */
  readonly hipBasePos: Vec3Tuple;
  /** First-person hip resting convergence rotation [pitch, yaw, roll] (rad), blended to 0 in ADS. */
  readonly hipBaseRot: Vec3Tuple;
  /** Distance (m) from the eye to the active sight in ADS. */
  readonly adsEyeRelief: {
    readonly optic: number;
    readonly iron: number;
  };
  /** Narrowed viewmodel FOV while aiming down sights (degrees). */
  readonly adsFov: {
    readonly optic: number;
    readonly iron: number;
  };
  /** 3rd-person WeaponSocket mount & muzzle tip. */
  readonly socketFit: SocketWeaponFit;
  /** Magazine removal path used by both first- and third-person reloads. */
  readonly reload: MagazineMotion;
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
/** One view scale for every weapon, so hands keep their size when switching. */
export const VM_SCALE = 1.12;

export const WEAPON_3D_CONFIGS: Readonly<Record<WeaponId, Weapon3DConfig>> = {
  1: {
    id: 1,
    isPistol: false,
    hipBasePos: [0.195, -0.172, -0.335],
    hipBaseRot: [0.015, 0.082, -0.025],
    adsEyeRelief: { optic: 0.4, iron: 0.6 },
    adsFov: { optic: 44, iron: 46 },
    socketFit: {
      scale: 0.855,
      pos: [0, -0.151335, -0.176129],
      muzzleSocket: [0, 0.0514, -0.6031],
    },
    reload: { axis: [0, -0.985, -0.174], travel: 0.13, rock: -0.42, pivot: [0, -0.005, -0.12] },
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
    isPistol: false,
    hipBasePos: [0.195, -0.17, -0.335],
    hipBaseRot: [0.015, 0.082, -0.025],
    adsEyeRelief: { optic: 0.36, iron: 0.36 },
    adsFov: { optic: 44, iron: 46 },
    socketFit: {
      scale: 0.85,
      pos: [0, -0.1224, -0.153],
      muzzleSocket: [0, 0.0642, -0.5769],
    },
    reload: { axis: [0, -0.995, -0.1], travel: 0.15, rock: 0, pivot: [0, 0, 0] },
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
    isPistol: false,
    hipBasePos: [0.185, -0.162, -0.355],
    hipBaseRot: [0.014, 0.072, -0.022],
    adsEyeRelief: { optic: 0.36, iron: 0.36 },
    adsFov: { optic: 46, iron: 47 },
    socketFit: {
      scale: 1.0,
      pos: [0, 0, 0],
      muzzleSocket: [0, 0.052, -0.4045],
    },
    reload: { axis: [0, -0.995, -0.1], travel: 0.15, rock: -0.12, pivot: [0, 0.006, -0.1168] },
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
    isPistol: true,
    hipBasePos: [0.145, -0.132, -0.415],
    hipBaseRot: [0.012, 0.055, -0.015],
    adsEyeRelief: { optic: 0.5, iron: 0.5 },
    adsFov: { optic: 48, iron: 48 },
    socketFit: {
      scale: 1.0,
      pos: [0, 0, 0],
      muzzleSocket: [0, 0.046, -0.212],
    },
    reload: { axis: [0, -0.963, 0.27], travel: 0.13, rock: 0, pivot: [0, 0, 0] },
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
    isPistol: false,
    hipBasePos: [0.2, -0.176, -0.345],
    hipBaseRot: [0.015, 0.075, -0.022],
    adsEyeRelief: { optic: 0.4, iron: 0.4 },
    adsFov: { optic: 44, iron: 46 },
    socketFit: {
      scale: 1.0,
      pos: [0, 0, 0],
      muzzleSocket: [0, 0.092, -0.848],
    },
    reload: { axis: [0, -1, 0], travel: 0.12, rock: 0, pivot: [0, 0, 0] },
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

  6: {
    id: 6,
    isPistol: false,
    hipBasePos: [0.19, -0.18, -0.335],
    hipBaseRot: [0.015, 0.08, -0.024],
    adsEyeRelief: { optic: 0.42, iron: 0.42 },
    adsFov: { optic: 46, iron: 46 },
    socketFit: {
      scale: 1.0,
      pos: [0, 0, 0],
      muzzleSocket: [0, 0.088, -0.66],
    },
    // Loaded shell by shell: see `shotgun-hands.ts`.
    reload: { axis: [0, -1, 0], travel: 0, rock: 0, pivot: [0, 0, 0] },
    recoil: {
      hipZVel: 3.1,
      hipZMax: 0.09,
      hipPitchVel: 5.4,
      hipPitchMax: 0.155,
      hipYawVel: 1.0,
      hipYawMax: 0.03,
      adsZVel: 1.9,
      adsZMax: 0.04,
      adsPitchVel: 1.7,
      adsPitchMax: 0.034,
      adsYawVel: 0.34,
      adsYawMax: 0.008,
      adsRollVel: 1.0,
      adsRollMax: 0.022,
    },
    sprintPose: { pos: [-0.034, -0.046, 0.03], rot: [-0.15, 0.27, 0.17] },
    crouchCantRoll: -0.07,
    equipRoll: -0.33,
  },

  // The knife: only the socket and the pistol clips are used, `knife-timeline.ts` moves it in first person.
  7: {
    id: 7,
    isPistol: true,
    hipBasePos: [0.14, -0.14, -0.45],
    hipBaseRot: [1.07, 0.34, 0.6],
    adsEyeRelief: { optic: 0.5, iron: 0.5 },
    adsFov: { optic: 63, iron: 63 },
    socketFit: {
      scale: 1.0,
      pos: [0, 0, 0],
      muzzleSocket: [0, -0.003, -0.185],
    },
    reload: { axis: [0, -1, 0], travel: 0, rock: 0, pivot: [0, 0, 0] },
    recoil: {
      hipZVel: 0,
      hipZMax: 0.001,
      hipPitchVel: 0,
      hipPitchMax: 0.001,
      hipYawVel: 0,
      hipYawMax: 0.001,
      adsZVel: 0,
      adsZMax: 0.001,
      adsPitchVel: 0,
      adsPitchMax: 0.001,
      adsYawVel: 0,
      adsYawMax: 0.001,
      adsRollVel: 0,
      adsRollMax: 0.001,
    },
    sprintPose: { pos: [0.01, -0.02, 0.03], rot: [-0.12, 0.1, 0.05] },
    crouchCantRoll: -0.05,
    equipRoll: 0,
  },
};
