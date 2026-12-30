/**
 * First-person grenade choreography: cradle, hook the ring, pull, cock with the free hand
 * balancing, throw.
 *
 * Keys place the grenade in camera space; the right palm follows from its solved grip. The free
 * hand works on the ring in grenade space, then swings out to a camera-space guide pose while
 * the ring drops away. `primeT` and `throwT` run 0..1 over `GRENADE_PIN_TIME` and `GRENADE_THROW_TIME`.
 */
import * as THREE from '../three';
import { GRENADE_PIN_PULLED as PULLED_T, GRENADE_LAUNCH_TIME, GRENADE_THROW_TIME } from '../constants';
import type { GrenadeKind } from '../types';
import { VM_SCALE } from '../weapons/weapon-3d-config';
import { GUIDE, RELEASE, resolveGrip } from './hand-grips';
import { smoothstep } from './reload-timeline';

interface Key {
  readonly t: number;
  /** Grenade origin (about mid-body), camera space (m). */
  readonly p: readonly [number, number, number];
  /** Euler YXZ, radians. */
  readonly r: readonly [number, number, number];
}

/** Prime phases (share of `GRENADE_PIN_TIME`). */
const HOOKED_T = 0.34;

const HOLD: Key = { t: 0, p: [0.084, -0.098, -0.34], r: [0.1, 0.2, -0.03] };
const HOOK: Key = { t: HOOKED_T, p: [0.088, -0.104, -0.345], r: [0.08, 0.14, -0.05] };
const PULLED: Key = { t: PULLED_T, p: [0.112, -0.102, -0.345], r: [0.08, 0.16, -0.05] };

/** Taller cylindrical bodies sit slightly higher in frame so their base rim never clips the bottom edge. */
const KIND_Y_OFFSET: Readonly<Record<GrenadeKind, number>> = {
  he: 0,
  flash: 0.008,
  smoke: 0.014,
  fire: 0.014,
};

const PRIME: Readonly<Record<'over' | 'under', readonly Key[]>> = {
  over: [HOLD, HOOK, PULLED, { t: 1, p: [0.078, -0.068, -0.34], r: [0.12, 0.14, -0.24] }],
  under: [HOLD, HOOK, PULLED, { t: 1, p: [0.108, -0.142, -0.34], r: [-0.08, 0.2, -0.06] }],
};

const THROW: Readonly<Record<'over' | 'under', readonly Key[]>> = {
  over: [
    { ...PRIME.over[3], t: 0 },
    { t: 0.08, p: [0.04, -0.04, -0.41], r: [-0.05, 0.24, -0.18] },
    { t: 0.21, p: [0.04, -0.08, -0.41], r: [-0.4, 0.2, 0.05] },
    { t: 1, p: [0.04, -0.45, -0.36], r: [-0.7, 0.2, 0.2] },
  ],
  under: [
    { ...PRIME.under[3], t: 0 },
    { t: 0.08, p: [0.12, -0.12, -0.44], r: [0.15, 0.4, -0.35] },
    { t: 0.35, p: [0.1, -0.03, -0.48], r: [0.5, 0.4, -0.3] },
    { t: 1, p: [0.14, -0.45, -0.36], r: [0.2, 0.4, -0.2] },
  ],
};

/** Rest-to-horizontal hinge angle around Z at the cotter-pin eyelet (matches scripts/handrig/grips.py). */
const RING_HINGE_Z: Readonly<Record<GrenadeKind, number>> = {
  he: -1.14,
  flash: -1.0,
  smoke: -0.96,
  fire: -0.96,
};
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/** Pull ring relative to its seat, grenade space. */
/** The pin comes straight out along its own axis (grenade -X). */
const PULL_TRAVEL = 0.11;
/** Share of the throw at which the palm lets go, and the span the flight is keyed over. */
const LET_GO = 0.08;
const FLIGHT = 0.2;
/** The engine's projectile, with its own lever, takes over from the one leaving the hand. */
const HANDOVER = GRENADE_LAUNCH_TIME / GRENADE_THROW_TIME;

/** Free (left) Hand bone in camera space while it waits below the frame. */
const LEFT_AWAY = new THREE.Vector3(-0.34, -0.46, -0.24);
const ARM_SCALE = new THREE.Matrix4().makeScale(VM_SCALE, VM_SCALE, VM_SCALE);
const GUIDE_POSE = new THREE.Matrix4().multiplyMatrices(ARM_SCALE, GUIDE.hand);
const RELEASE_POSE = new THREE.Matrix4().multiplyMatrices(ARM_SCALE, RELEASE.hand);

export interface GrenadeSample {
  /** Where the palm holds the grenade, camera space, `VM_SCALE` applied. */
  readonly held: THREE.Matrix4;
  /** Right Hand bone, camera space, `VM_SCALE` applied. */
  readonly rightHand: THREE.Matrix4;
  /** The grenade itself: `held` until release, then its own flight. */
  readonly body: THREE.Matrix4;
  /** Left Hand bone, camera space, `VM_SCALE` applied. */
  readonly leftHand: THREE.Matrix4;
  /** Pull ring relative to its seat, grenade space. */
  readonly ring: THREE.Matrix4;
  /** Hinged ring-loop local rotation around the cotter-pin eyelet (rest -> horizontal hook -> camera-facing pinch). */
  readonly ringLoop: THREE.Quaternion;
  /** Safety lever relative to its seat, grenade space. */
  readonly spoon: THREE.Matrix4;
  ringVisible: boolean;
  visible: boolean;
  /** Free hand's fingers: 0 = hooked in the ring, 1 = pinching it. */
  pinch: number;
  /** Free hand's fingers: 1 = open guide hand. */
  guide: number;
  /** Throwing hand: 0 = closed on the grenade, 1 = open. */
  open: number;
}

export function createGrenadeSample(): GrenadeSample {
  return {
    held: new THREE.Matrix4(),
    rightHand: new THREE.Matrix4(),
    body: new THREE.Matrix4(),
    leftHand: new THREE.Matrix4(),
    ring: new THREE.Matrix4(),
    ringLoop: new THREE.Quaternion(),
    spoon: new THREE.Matrix4(),
    ringVisible: true,
    visible: true,
    pinch: 0,
    guide: 0,
    open: 0,
  };
}

const pA = new THREE.Vector3();
const pB = new THREE.Vector3();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const sA = new THREE.Vector3();
const eA = new THREE.Euler();
const mA = new THREE.Matrix4();
const mB = new THREE.Matrix4();
const SCALE = new THREE.Vector3(VM_SCALE, VM_SCALE, VM_SCALE);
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
  out.compose(pA, qA.slerp(qB, k), SCALE);
}

/** `out = lerp(out, b, k)` for rigid transforms sharing `scale`. */
function blend(out: THREE.Matrix4, b: THREE.Matrix4, k: number, scale: THREE.Vector3): void {
  if (k <= 0) return;
  out.decompose(pA, qA, sA);
  b.decompose(pB, qB, sA);
  out.compose(pA.lerp(pB, k), qA.slerp(qB, k), scale);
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
  const th = throwing ? Math.max(0, Math.min(1, throwT)) : 0;
  // A quick tap throws before the prime has finished: the rest of it plays during the wind-up.
  let p = Math.max(0, Math.min(1, primeT));
  p += (1 - p) * smoothstep(0, LET_GO, th);

  sampleKeys(PRIME[mode], p, out.held);
  out.held.elements[13] += KIND_Y_OFFSET[kind];
  if (throwing) {
    sampleKeys(THROW[mode], th, mA);
    blend(out.held, mA, smoothstep(0, LET_GO * 0.75, th), SCALE);
  }

  // Release: the palm opens, the grenade leaves ahead of the hand and sheds its lever.
  const fly = Math.max(0, Math.min(1, (th - LET_GO) / FLIGHT));
  out.body.copy(out.held);
  if (fly > 0) {
    sampleKeys(THROW[mode], LET_GO, out.body);
    out.body.decompose(pA, qA, sA);
    pA.x -= 0.13 * fly;
    pA.y += (mode === 'under' ? 0.11 : 0.055) * fly;
    pA.z -= 0.42 * fly;
    qA.multiply(qB.setFromEuler(eA.set(-0.7 * fly, 0, 0.6 * fly)));
    out.body.compose(pA, qA, SCALE);
  }
  out.visible = th < HANDOVER;
  out.open = smoothstep(LET_GO * 0.7, LET_GO + 0.09, th);
  // The right hand carries it, then (overhand) rolls palm-down through the follow-through.
  out.rightHand.multiplyMatrices(out.held, resolveGrip(kind, 'right', gloved).hand);
  if (mode === 'over' && th > 0) {
    mA.copy(RELEASE_POSE);
    mA.elements[13] -= 0.45 * smoothstep(0.45, 1, th);
    blend(out.rightHand, mA, smoothstep(LET_GO, LET_GO + 0.1, th), SCALE);
  }
  qA.setFromEuler(eA.set(0.7 * fly, 0.4 * fly, -2.2 * fly));
  out.spoon.compose(pA.set(0.025 * fly, -0.075 * fly - 0.07 * fly * fly, 0.015 * fly), qA, ONE);

  // Free hand on the ring, in grenade space: hinge ring horizontal to hook it, then swivel camera-facing to pinch & draw out.
  const pull = smoothstep(HOOKED_T + 0.03, PULLED_T, p);
  const reach = smoothstep(0, HOOKED_T - 0.04, p);
  const guide = smoothstep(PULLED_T + 0.02, 0.97, p);
  const hinge = smoothstep(0.12, HOOKED_T - 0.02, p);
  const swivel = smoothstep(HOOKED_T, HOOKED_T + 0.14, p);
  out.pinch = swivel;
  // PullRingLoop rotation: Rx(0.52 * hinge + 1.00 * swivel) * Rz(RING_HINGE_Z[kind] * hinge)
  qA.setFromAxisAngle(X_AXIS, 0.52 * hinge + 1.0 * swivel);
  qB.setFromAxisAngle(Z_AXIS, RING_HINGE_Z[kind] * hinge);
  out.ringLoop.copy(qA).multiply(qB);
  mB.copy(resolveGrip(kind, 'pin', gloved).hand);
  blend(mB, resolveGrip(kind, 'pull', gloved).hand, out.pinch, ONE);
  mB.elements[12] -= PULL_TRAVEL * pull;
  // Past the pull the right hand moves on; the ring hand's path stays where the pull ended.
  if (p > PULLED_T) {
    sampleKeys(PRIME[mode], PULLED_T, mA);
    mA.elements[13] += KIND_Y_OFFSET[kind];
  } else {
    mA.copy(out.held);
  }
  out.leftHand.multiplyMatrices(mA, mB);

  // Ring: along with the hand, then falling clear of the opening fingers.
  const fall = Math.max(0, (p - PULLED_T - 0.04) / (1 - PULLED_T - 0.04));
  out.ringVisible = fall < 0.98;
  out.ring.makeTranslation(-PULL_TRAVEL * pull, 0, 0);
  if (p > PULLED_T && out.ringVisible) {
    mB.multiplyMatrices(mA, out.ring);
    mB.elements[12] -= 0.05 * fall;
    mB.elements[13] -= 0.05 * fall + 0.3 * fall * fall;
    out.ring.copy(mA.copy(out.held).invert()).multiply(mB);
  }

  out.leftHand.decompose(pA, qA, sA);
  // A ring waits on the grenade; the lighter comes up in the hand that strikes it.
  if (kind === 'fire' && reach < 1) {
    out.held.decompose(pB, qB, sA);
    out.ring.setPosition(pB.copy(LEFT_AWAY).sub(pA).multiplyScalar((1 - reach) / VM_SCALE).applyQuaternion(qB.invert()));
  }
  if (reach < 1) pA.lerp(LEFT_AWAY, 1 - reach);
  if (guide > 0) {
    GUIDE_POSE.decompose(pB, qB, sA);
    pA.lerp(pB, guide);
    qA.slerp(qB, guide);
  }
  // The guide hand drops back as the shoulders turn into the throw.
  const back = smoothstep(0, 0.45, th);
  if (back > 0) pA.lerp(LEFT_AWAY, back);
  out.guide = guide;
  out.leftHand.compose(pA, qA, SCALE);
}
