/**
 * STRIKE 1000 — V9 Hand Grip Morph Weights & Detachable Reload Magazine Transforms.
 *
 * Zero-allocation TypeScript port of Astra's `HandGrips.mjs` + `magparts.mjs`
 * calibrated for both bare hands (`Body_Hands`) and tactical gloves (`Slot_Gloves`).
 *
 * Morph target order on both meshes:
 *   0: `R_TriggerGrip`   — Right hand trigger & pistol-grip wrap
 *   1: `L_HandguardGrip` — Left hand quad-rail / wood handguard cradle
 *   2: `L_MagGrip`       — Left hand magazine wrap during reloads
 *   3: `R_FistGrip`      — Right hand closed fist (melee)
 *   4: `R_GrenadeGrip`   — Right hand sculpted tactical palm-wrap around M67/M84/M18 & spoon
 *   5: `L_PinHookGrip`   — Left hand curled lower fingers + hooked index finger through PullPinRing
 */
import type { WeaponId } from '../types';

export const GRIP_KEYS = [
  'R_TriggerGrip',
  'L_HandguardGrip',
  'L_MagGrip',
  'R_FistGrip',
] as const;

export const GRENADE_GRIP_KEYS = ['R_GrenadeGrip', 'L_PinHookGrip'] as const;

export type GripProfileId = 'm4' | 'ak' | 'side' | 'none';

export const GRIP_WRAP: Readonly<Record<GripProfileId, number>> = {
  m4: 1.0,
  ak: 0.85,
  side: 0.77,
  none: 0.0,
};

export type GripWeightTuple = [number, number, number, number];

function smoothRamp(t: number, a: number, b: number): number {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
}

/** Map Strike 1000 WeaponId (1..5) to the matching V9 hand/arm profile. */
export function weaponToGripProfile(id: WeaponId): GripProfileId {
  if (id === 1) return 'ak';
  if (id === 4) return 'side';
  return 'm4';
}

/**
 * Compute all 4 hand morph weights for a clip at normalized time `u ∈ [0, 1]`.
 * Writes directly into `out` to avoid per-frame allocations.
 */
export function computeGripWeights(
  clipName: string,
  u: number,
  profile: GripProfileId,
  out: GripWeightTuple,
): GripWeightTuple {
  if (!clipName || profile === 'none' || /Locker|Dead|Ragdoll/i.test(clipName)) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    return out;
  }
  if (/Grenade|Knife|Melee/i.test(clipName)) {
    out[0] = 0;
    out[1] = 0;
    out[2] = /Grenade/i.test(clipName) ? 0.85 : 0;
    out[3] = 1;
    return out;
  }
  if (clipName === 'Blinded_Loop') {
    out[0] = 1;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    return out;
  }
  const wrap = GRIP_WRAP[profile] ?? 1;
  if (clipName.startsWith('Reload')) {
    const free = smoothRamp(u, 0.04, 0.12) * (1 - smoothRamp(u, 0.86, 0.955));
    out[0] = 1;
    out[1] = wrap * (1 - free);
    out[2] = smoothRamp(u, 0.125, 0.178) * (1 - smoothRamp(u, 0.65, 0.756));
    out[3] = 0;
    return out;
  }
  out[0] = 1;
  out[1] = wrap;
  out[2] = 0;
  out[3] = 0;
  return out;
}

/**
 * Exact `LeftHand`-local -> `WeaponSocket`-local handoff matrices (column-major
 * `THREE.Matrix4` elements) for detaching & tracking the 3rd-person magazine during
 * `Reload_Rifle` (`u ∈ (0.195, 0.62)`).
 */
export const RELOAD_MAG_HAND_TO_SOCKET: Readonly<Partial<Record<WeaponId, readonly number[]>>> = {
  // M4A1 STANAG magazine
  2: [
    0.6772329002105828, -0.07286967658718209, -0.7321510615843929, 0.0,
    0.6073745617812709, 0.6170000604367635, 0.5004067429771774, 0.0,
    0.41527297684381226, -0.7835819832167351, 0.4621119923909499, 0.0,
    0.10583641830877788, 0.0075255515029666814, 0.041149324710863334, 1.0,
  ],
  // AK-47 curved Bakelite magazine
  1: [
    0.6772329002105829, -0.07286967658718234, -0.7321510615843929, 0.0,
    0.42871367069953725, 0.8477912260240855, 0.31217691389710134, 0.0,
    0.5979632866247238, -0.5252997583070252, 0.6053924151806349, 0.0,
    0.14382725666308555, 0.03629848673618456, 0.0734267673321599, 1.0,
  ],
};

/** Exact WeaponSocket-local transforms & muzzle positions for 3rd-person weapons. */
export interface SocketWeaponFit {
  /** Scale applied to strike-1000 normalized LOD2 weapon (M4A1/AK-47 only). */
  readonly scale: number;
  /** Offset in WeaponSocket space (metres). */
  readonly pos: readonly [number, number, number];
  /** Exact barrel muzzle tip in WeaponSocket space (for muzzle flash & tracers). */
  readonly muzzleSocket: readonly [number, number, number];
}

export const SOCKET_WEAPON_FITS: Readonly<Record<WeaponId, SocketWeaponFit>> = {
  // AK-47: verified 0.002 mm match to AK_Display/LOD2.glb inside WeaponSocket
  1: {
    scale: 0.855,
    pos: [0, -0.151335, -0.176129],
    muzzleSocket: [0, 0.0514, -0.6031],
  },
  // M4A1: verified 0.002 mm match to M4_Display/Production/LOD2.glb inside WeaponSocket
  2: {
    scale: 0.85,
    pos: [0, -0.1224, -0.153],
    muzzleSocket: [0, 0.0642, -0.5769],
  },
  // MP5 (procedural BotWeaponSpec centered on pistol grip)
  3: {
    scale: 1.0,
    pos: [0, -0.018, 0.004],
    muzzleSocket: [0, 0.058, -0.436],
  },
  // Desert Eagle (matches Work/view.js sidearm socket offset)
  4: {
    scale: 1.0,
    pos: [0, -0.033, -0.008],
    muzzleSocket: [0, 0.029, -0.208],
  },
  // AWP (procedural BotWeaponSpec centered on pistol grip)
  5: {
    scale: 1.0,
    pos: [0, -0.022, 0.0],
    muzzleSocket: [0, 0.068, -0.85],
  },
};
