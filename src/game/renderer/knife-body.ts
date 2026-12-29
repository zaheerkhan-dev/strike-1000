/**
 * The knife on somebody else's body, or your own seen from outside: held low beside the ribs
 * with the free hand up, and swung from the shoulder.
 *
 * Starts from where the pistol clips put the gun, so walking, aiming and crouching carry over.
 * Character space: -Z forward, +X right.
 */
import * as THREE from '../three';
import type { ResolvedGrip } from './hand-grips';

/** Firing hand on the pistol the clips were made for, WeaponSocket metres. */
const PISTOL_FIST = new THREE.Vector3(0.034, -0.065, 0.082);
/** From there to the ready: back to the ribs, a little out and down. */
const READY = new THREE.Vector3(0.07, -0.07, 0.13);
const READY_TURN = new THREE.Euler(0.95, 0.35, 0.45);
/** The free hand leaves the pistol and stays up in front of the chest. */
const GUARD_SHIFT = new THREE.Vector3(-0.13, -0.02, 0.1);
const SWING_TIME = 0.42;

interface Beat {
  u: number;
  p: readonly [number, number, number];
  r: readonly [number, number, number];
}

/** Shares of the swing, hand offsets from the ready, and turns replacing the ready's own. */
const CUTS: readonly (readonly Beat[])[] = [
  [
    { u: 0.14, p: [0.12, 0.2, 0.04], r: [1.15, -0.34, 0.12] },
    { u: 0.34, p: [-0.12, 0.14, -0.3], r: [0.44, 0.11, -0.55] },
    { u: 0.55, p: [-0.32, -0.02, -0.12], r: [0.92, 0.62, -0.2] },
  ],
  [
    { u: 0.14, p: [-0.3, 0.16, -0.06], r: [1.71, 0.86, 0.35] },
    { u: 0.34, p: [-0.08, 0.14, -0.3], r: [0.55, 0.7, 1.4] },
    { u: 0.55, p: [0.12, 0.02, -0.14], r: [0.85, -0.12, 0.85] },
  ],
];

const qReady = new THREE.Quaternion().setFromEuler(READY_TURN);
const REST: Beat = { u: 0, p: [0, 0, 0], r: [READY_TURN.x, READY_TURN.y, READY_TURN.z] };

const DONE: Beat = { ...REST, u: 1 };

const vPos = new THREE.Vector3();
const vOff = new THREE.Vector3();
const vTo = new THREE.Vector3();
const vOne = new THREE.Vector3(1, 1, 1);
const vScale = new THREE.Vector3();
const qAim = new THREE.Quaternion();
const qTurn = new THREE.Quaternion();
const qTo = new THREE.Quaternion();
const eTurn = new THREE.Euler();

export class KnifeBody {
  private t = SWING_TIME;
  private cut = 1;

  /** `began`: a swing starts on this very frame. */
  step(dt: number, began: boolean): void {
    this.t = Math.min(SWING_TIME, this.t + dt);
    if (!began) return;
    this.t = 0;
    this.cut = 1 - this.cut;
  }

  /** Turns the pistol's place into the knife's, in place. */
  hold(weapon: THREE.Matrix4, grip: ResolvedGrip): void {
    weapon.decompose(vPos, qAim, vScale);
    vPos.add(vOff.copy(PISTOL_FIST).applyQuaternion(qAim));

    const u = this.t / SWING_TIME;
    const beats = CUTS[this.cut];
    let from = REST;
    let to = DONE;
    for (const b of beats) {
      if (u < b.u) {
        to = b;
        break;
      }
      from = b;
    }
    const k = Math.max(0, Math.min(1, (u - from.u) / (to.u - from.u)));
    const s = k * k * (3 - 2 * k);
    vOff.set(...from.p).lerp(vTo.set(...to.p), s);
    qTurn.setFromEuler(eTurn.set(...from.r)).slerp(qTo.setFromEuler(eTurn.set(...to.r)), s);
    if (u >= 1) qTurn.copy(qReady);

    vPos.add(vOff.add(READY));
    qAim.multiply(qTurn);
    vPos.sub(vTo.setFromMatrixPosition(grip.hand).applyQuaternion(qAim));
    weapon.compose(vPos, qAim, vOne);
  }

  /** The free hand, from where the clip has it: goes into `out`. */
  guard(clip: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
    out.copy(clip);
    out.elements[12] += GUARD_SHIFT.x;
    out.elements[13] += GUARD_SHIFT.y;
    out.elements[14] += GUARD_SHIFT.z;
    return out;
  }
}
