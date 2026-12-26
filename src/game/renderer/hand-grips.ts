/**
 * STRIKE 1000 — V9 Hand Grip Morph Weights & Unified Weapon Socket Re-Exports.
 *
 * Zero-allocation hand morph solver shared across BOTH bare hands (`Body_Hands`)
 * and tactical gloves (`Slot_Gloves`), with all per-weapon socket fits & reload
 * magazine handoff matrices sourced from the single `WEAPON_3D_CONFIGS` contract.
 *
 * Morph target order on both `Body_Hands` and `Slot_Gloves`:
 *   0: `R_TriggerGrip`   — Right hand trigger & pistol-grip wrap
 *   1: `L_HandguardGrip` — Left hand quad-rail / wood handguard cradle
 *   2: `L_MagGrip`       — Left hand magazine wrap during reloads
 *   3: `R_FistGrip`      — Right hand closed fist (melee)
 *   4: `R_GrenadeGrip`      — Right hand sculpted tactical palm-wrap around M67/M84/M18 & spoon
 *   5: `L_PinHookGrip`      — Left hand curled lower fingers + hooked index finger through PullPinRing
 *   6: `L_FP_HandguardGrip` — First-person CS2 0-gap wide-rail grip (M4A1 quad rail + AWP chassis)
 *   7: `L_FP_AkGrip`           — First-person CS2 0-gap slim-handguard grip (AK-47 wood + MP5 slim forearm)
 *   8: `L_FP_PistolGrip`       — First-person thumbs-forward two-handed pistol wrap (Desert Eagle & pistols)
 *   9: `R_FP_TriggerGrip`      — First-person full-volume rifle/SMG/sniper right hand (safety-shelf thumb, 0 noodle!)
 *  10: `R_FP_PistolTriggerGrip`— First-person isosceles deep-seated pistol right hand (0 canyon gap, 0 noodle!)
 */
import type { WeaponId } from '../types';
import {
  WEAPON_3D_CONFIGS,
  type GripProfileId,
  type SocketWeaponFit,
} from '../weapons/weapon-3d-config';

export type { GripProfileId, SocketWeaponFit };

export const GRIP_KEYS = [
  'R_TriggerGrip',
  'L_HandguardGrip',
  'L_MagGrip',
  'R_FistGrip',
] as const;

export const GRENADE_GRIP_KEYS = ['R_GrenadeGrip', 'L_PinHookGrip'] as const;

export const FP_GRIP_KEYS = [
  'L_FP_HandguardGrip',
  'L_FP_AkGrip',
  'L_FP_PistolGrip',
] as const;

export const FP_RIGHT_GRIP_KEYS = [
  'R_FP_TriggerGrip',
  'R_FP_PistolTriggerGrip',
] as const;

export const FP_HANDGUARD_GRIP_KEY = FP_GRIP_KEYS[0];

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

/** Map Strike 1000 WeaponId (1..5) to its declarative V9 grip profile. */
export function weaponToGripProfile(id: WeaponId): GripProfileId {
  return WEAPON_3D_CONFIGS[id].gripProfile;
}

/**
 * Compute all 4 firearm hand morph weights for a clip at normalized time `u ∈ [0, 1]`.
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
  if (clipName.startsWith('Reload') || clipName.startsWith('FP_Reload')) {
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
 * Exact `LeftHand`-local -> `WeaponSocket`-local handoff matrices derived directly
 * from `WEAPON_3D_CONFIGS` (zero duplicated magic arrays!).
 */
export const RELOAD_MAG_HAND_TO_SOCKET: Readonly<Partial<Record<WeaponId, readonly number[]>>> = {
  1: WEAPON_3D_CONFIGS[1].reloadMagHandToSocket,
  2: WEAPON_3D_CONFIGS[2].reloadMagHandToSocket,
};

/** Exact WeaponSocket-local transforms & muzzle positions derived from `WEAPON_3D_CONFIGS`. */
export const SOCKET_WEAPON_FITS: Readonly<Record<WeaponId, SocketWeaponFit>> = {
  1: WEAPON_3D_CONFIGS[1].socketFit,
  2: WEAPON_3D_CONFIGS[2].socketFit,
  3: WEAPON_3D_CONFIGS[3].socketFit,
  4: WEAPON_3D_CONFIGS[4].socketFit,
  5: WEAPON_3D_CONFIGS[5].socketFit,
};
