/**
 * First-person grenade choreography: hold, hook the ring, pull, cock, throw.
 *
 * Keys place the grenade in camera space; both hands follow from its solved grips.
 * `primeT` and `throwT` are the engine's own 0..1 clocks, so gameplay timing is untouched.
 */
import * as THREE from '../three';
import type { GrenadeKind } from '../types';
import { resolveGrip } from './hand-grips';
import { smoothstep } from './reload-timeline';

interface Key {
  readonly t: number;
  readonly p: readonly [number, number, number];
  /** Euler YXZ, radians. */
  readonly r: readonly [number, number, number];
}

/** Low, right of centre, ring turned toward the player and the free hand. */
const HOLD: Key = { t: 0, p: [0.11, -0.105, -0.34], r: [0.12, 0.5, -0.1] };
const HOOK: Key = { t: 0.34, p: [0.07, -0.085, -0.33], r: [0.1, 0.42, -0.06] };
const PULLED: Key = { t: 0.66, p: [0.09, -0.08, -0.32], r: [0.12, 0.45, -0.12] };

const PRIME: Readonly<Record<'over' | 'under', readonly Key[]>> = {
  over: [HOLD, HOOK, PULLED, { t: 1, p: [0.165, -0.01, -0.29], r: [0.55, 0.75, -0.2] }],
  under: [HOLD, HOOK, PULLED, { t: 1, p: [0.15, -0.2, -0.29], r: [0.05, 0.7, -0.45] }],
};

const THROW: Readonly<Record<'over' | 'under', readonly Key[]>> = {
  over: [
    { ...PRIME.over[3], t: 0 },
    { t: 0.14, p: [0.1, 0.0, -0.5], r: [0.12, 0.8, -0.1] },
    { t: 0.34, p: [0.0, -0.22, -0.5], r: [-0.3, 0.9, 0.05] },
    { t: 1, p: [0.02, -0.62, -0.32], r: [-0.4, 0.9, 0.1] },
  ],
  under: [
    { ...PRIME.under[3], t: 0 },
    { t: 0.14, p: [0.1, -0.15, -0.48], r: [0.35, 0.7, -0.45] },
    { t: 0.34, p: [0.06, -0.03, -0.54], r: [0.85, 0.7, -0.35] },
    { t: 1, p: [0.12, -0.62, -0.3], r: [0.3, 0.7, -0.2] },
  ],
};

/** The free hand waits, and leaves with the ring, below the frame (camera space). */
const LEFT_AWAY = new THREE.Vector3(-0.3, -0.52, -0.24);
const PULL_TRAVEL = 0.055;

export interface GrenadeSample {
  /** Grenade transform in camera space, unscaled. */
  readonly held: THREE.Matrix4;
  /** Offset once released, camera space. */
  readonly flight: THREE.Vector3;
  /** Left Hand bone in grenade space. */
  readonly leftHand: THREE.Matrix4;
  /** Ring displacement in grenade space while it hangs on the finger. */
  readonly ring: THREE.Matrix4;
  ringPulled: boolean;
  ringVisible: boolean;
  visible: boolean;
  /** 0 = palm closed on the grenade, 1 = open. */
  open: number;
  /** Safety lever pop, 0..1. */
  spoon: number;
}

export function createGrenadeSample(): GrenadeSample {
  return {
    held: new THREE.Matrix4(),
    flight: new THREE.Vector3(),
    leftHand: new THREE.Matrix4(),
    ring: new THREE.Matrix4(),
    ringPulled: false,
    ringVisible: true,
    visible: true,
    open: 0,
    spoon: 0,
  };
}

const pA = new THREE.Vector3();
const pB = new THREE.Vector3();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const sA = new THREE.Vector3();
const eA = new THREE.Euler();
const mInv = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);

function sampleKeys(keys: readonly Key[], t: number, out: THREE.Matrix4): void {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1].t) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const k = smoothstep(a.t, b.t, t);
  qA.setFromEuler(eA.set(a.r[0], a.r[1], a.r[2], 'YXZ'));
  qB.setFromEuler(eA.set(b.r[0], b.r[1], b.r[2], 'YXZ'));
  pA.set(a.p[0], a.p[1], a.p[2]).lerp(pB.set(b.p[0], b.p[1], b.p[2]), k);
  out.compose(pA, qA.slerp(qB, k), ONE);
}

export function sampleGrenade(
  kind: GrenadeKind,
  mode: 'over' | 'under',
  primeT: number,
  throwing: boolean,
  throwT: number,
  gloved: boolean,
  out: GrenadeSample,
): void {
  const p = Math.max(0, Math.min(1, primeT));
  const th = throwing ? Math.max(0, Math.min(1, throwT)) : 0;
  sampleKeys(throwing ? THROW[mode] : PRIME[mode], throwing ? th : p, out.held);

  // Release: the lever pops, the palm opens and the grenade leaves ahead of the hand.
  const launch = smoothstep(0.12, 0.28, th);
  out.flight.set(-0.03 * launch, (mode === 'under' ? 0.1 : 0.05) * launch, -0.34 * launch);
  out.open = smoothstep(0.1, 0.24, th);
  out.spoon = smoothstep(0.13, 0.27, th);
  out.visible = th < 0.28;

  // Free hand: up to the ring, straight out along the pin, then away with the ring on it.
  const pin = resolveGrip(kind, 'pin', gloved);
  const reach = smoothstep(0.04, 0.3, p);
  const pull = smoothstep(0.37, 0.56, p);
  const stow = throwing ? 1 : smoothstep(0.56, 0.84, p);
  pin.hand.decompose(pA, qA, sA);
  pA.x -= PULL_TRAVEL * pull;
  const away = Math.max(1 - reach, stow);
  if (away > 0) pA.lerp(pB.copy(LEFT_AWAY).applyMatrix4(mInv.copy(out.held).invert()), away);
  out.leftHand.compose(pA, qA, ONE);

  out.ringPulled = pull > 0;
  out.ringVisible = away < 0.98 || !out.ringPulled;
  if (out.ringPulled) out.ring.multiplyMatrices(out.leftHand, pin.object);
  else out.ring.identity();
}
