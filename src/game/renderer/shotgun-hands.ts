/**
 * The left hand on the shotgun: working the pump, and feeding shells into the
 * port under the receiver one after another. Shared by first person and bots.
 */
import * as THREE from '../three';
import { SHELL_IN, type ShotgunPose } from '../weapons/shotgun';
import { SHELL_REST } from '../weapons/shotgun-grips';
import type { ResolvedGrip } from './hand-grips';
import { smoothstep, type ReloadSample } from './reload-timeline';
import { PUMP_TRAVEL } from './shotgun-model';

/** The shell under the port, nose up, and pushed home into the tube. */
const BELOW = new THREE.Vector3(-0.006, -0.03, -0.06);
const HOME = new THREE.Vector3(0, 0.05, -0.15);
/** The spare shells are on the belt, but the hand need not go all the way for one. */
const REACH = 0.55;

const ONE = new THREE.Vector3(1, 1, 1);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const pA = new THREE.Vector3();
const pB = new THREE.Vector3();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const sA = new THREE.Vector3();
const vRest = new THREE.Vector3(...SHELL_REST);

/** `pouch` is the wrist position at the ammo pouch, in WeaponSocket space. */
export function sampleShotgun(pose: ShotgunPose, support: ResolvedGrip, mag: ResolvedGrip, pouch: THREE.Vector3, out: ReloadSample): void {
  const u = Math.max(0, pose.shell);

  // The shell on its way in, then the hand on the shell.
  const push = smoothstep(0.44, SHELL_IN, u);
  pA.lerpVectors(BELOW, HOME, push);
  qA.setFromAxisAngle(X_AXIS, 0.42 * (1 - push));
  pA.sub(pB.copy(vRest).applyQuaternion(qA));
  out.magazine.compose(pA, qA, ONE);
  out.hand.multiplyMatrices(out.magazine, mag.hand).decompose(pA, qA, sA);
  const away = u < SHELL_IN ? 1 - smoothstep(0, 0.4, u) : smoothstep(SHELL_IN + 0.02, 1, u);
  pB.lerpVectors(pA, pouch, REACH);
  pA.lerp(pB, away);

  // Between the belt and the pump it swings clear of the gun.
  const hold = pose.raise;
  if (hold < 1) {
    support.hand.decompose(pB, qB, sA);
    pB.z += PUMP_TRAVEL * pose.slide;
    const clear = Math.sin(hold * Math.PI);
    pA.lerp(pB, 1 - hold);
    pA.x -= 0.04 * clear;
    pA.y -= 0.03 * clear;
    qA.slerp(qB, 1 - hold);
  }
  out.hand.compose(pA, qA, ONE);
  out.hold = hold;
  // Until it is in the tube the shell goes where the fingers go.
  out.detached = pose.shell >= 0 && pose.shell < SHELL_IN && hold > 0.4;
  out.magazineVisible = out.detached;
  if (out.detached) out.magazine.multiplyMatrices(out.hand, mag.object);
  else out.magazine.identity();
}
