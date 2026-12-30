/**
 * Magazine-change choreography, shared by first person and bots.
 *
 * `u` is normalised reload time. The support hand leaves the fore-end, takes the magazine,
 * draws it along the weapon's own magazine axis, swaps at the pouch and seats the new one.
 * While the magazine is out it is carried by the hand, so the two can never drift apart.
 */
import * as THREE from '../three';
import type { WeaponId } from '../types';
import { WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
import type { ResolvedGrip } from './hand-grips';

export const PULL_START = 0.17;
export const SWAP_OUT = 0.345;
const SWAP_IN = 0.375;
export const SEATED = 0.62;

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export interface ReloadSample {
  /** Support hand (Hand bone) in WeaponSocket space. */
  readonly hand: THREE.Matrix4;
  /** Magazine displacement from its seated place, WeaponSocket space. */
  readonly magazine: THREE.Matrix4;
  /** 0 = fore-end finger pose, 1 = magazine finger pose. */
  hold: number;
  detached: boolean;
  /** False only while the hand is at the pouch. */
  magazineVisible: boolean;
}

export function createReloadSample(): ReloadSample {
  return { hand: new THREE.Matrix4(), magazine: new THREE.Matrix4(), hold: 0, detached: false, magazineVisible: true };
}

const pA = new THREE.Vector3();
const pB = new THREE.Vector3();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const sA = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const vPivot = new THREE.Vector3();
const vShift = new THREE.Vector3();

/** `pouch` is the wrist position at the ammo pouch, in WeaponSocket space. */
export function sampleReload(
  id: WeaponId,
  u: number,
  support: ResolvedGrip,
  mag: ResolvedGrip,
  pouch: THREE.Vector3,
  out: ReloadSample,
): void {
  const { axis, travel, rock, pivot } = WEAPON_3D_CONFIGS[id].reload;
  const outgoing = u < (SWAP_OUT + SWAP_IN) * 0.5;

  // 1. Magazine path: rock free, slide along the well axis, and the reverse for the new one.
  const slide = outgoing ? smoothstep(PULL_START + 0.03, 0.29, u) : 1 - smoothstep(0.49, SEATED - 0.01, u);
  const tilt = outgoing ? smoothstep(PULL_START, 0.23, u) : 1 - smoothstep(0.55, SEATED, u);
  qA.setFromAxisAngle(X_AXIS, rock * tilt);
  vPivot.set(pivot[0], pivot[1], pivot[2]);
  vShift.copy(vPivot).applyQuaternion(qA).negate().add(vPivot);
  vShift.x += axis[0] * travel * slide;
  vShift.y += axis[1] * travel * slide;
  vShift.z += axis[2] * travel * slide;
  out.magazine.compose(vShift, qA, ONE);

  // 2. Hand on the magazine, travelling to and from the pouch with it.
  out.hand.multiplyMatrices(out.magazine, mag.hand).decompose(pA, qA, sA);
  const carry = outgoing ? smoothstep(0.25, SWAP_OUT, u) : 1 - smoothstep(SWAP_IN, 0.51, u);
  pA.lerp(pouch, carry);

  // 3. Between the fore-end and the magazine the hand swings clear of the weapon.
  const hold = smoothstep(0.03, 0.14, u) * (1 - smoothstep(0.68, 0.87, u));
  if (hold < 1) {
    support.hand.decompose(pB, qB, sA);
    const clear = Math.sin(hold * Math.PI);
    pA.lerp(pB, 1 - hold);
    pA.x -= 0.045 * clear;
    pA.y -= 0.035 * clear;
    qA.slerp(qB, 1 - hold);
  }
  out.hand.compose(pA, qA, ONE);
  out.hold = hold;
  out.detached = u > PULL_START && u < SEATED;
  out.magazineVisible = u < SWAP_OUT || u > SWAP_IN;
  if (out.detached) out.magazine.multiplyMatrices(out.hand, mag.object);
  else out.magazine.identity();
}
