/**
 * One articulated arm: shoulder -> elbow -> forearm twist -> wrist -> 15 finger joints.
 *
 * Shared by the first-person arms, the bots and the lobby operator. Targets are given as a
 * Hand bone transform in the space of `root`; every limb bone points down its local +Y.
 * No allocations after construction.
 */
import * as THREE from '../three';
import { RELAXED_HANDS } from './hand-grips';

export type HandSide = 'Left' | 'Right';
/**
 * `clamp` keeps the shoulder and stops at arm's length. `extend` always reaches: the shoulder is
 * off screen, so it slides to wherever keeps the wrist within a comfortable bend.
 */
export type ReachMode = 'clamp' | 'extend';

export const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const;
export const FINGER_JOINTS = 15;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
/** Share of the wrist's axial rotation taken at the elbow and by the forearm twist bone. */
const ELBOW_TWIST = 0.2;
const FOREARM_TWIST = 0.62;
/** Default elbow swing weight toward straightening the wrist, against the resting pole. */
const DEFAULT_WRIST_BIAS = 1.6;
/** Default largest angle between forearm and hand when the shoulder is free to move (radians). */
const DEFAULT_MAX_WRIST_BEND = 0.56;

const mRootInv = new THREE.Matrix4();
const mParent = new THREE.Matrix4();
const mBasis = new THREE.Matrix4();
const qParent = new THREE.Quaternion();
const qUpper = new THREE.Quaternion();
const qFore = new THREE.Quaternion();
const qHand = new THREE.Quaternion();
const qTmp = new THREE.Quaternion();
const vWrist = new THREE.Vector3();
const vShoulder = new THREE.Vector3();
const vTo = new THREE.Vector3();
const vPole = new THREE.Vector3();
const vOut = new THREE.Vector3();
const vUpper = new THREE.Vector3();
const vFore = new THREE.Vector3();
const vHand = new THREE.Vector3();
const vThird = new THREE.Vector3();
const vScale = new THREE.Vector3();

interface Segment {
  readonly bone: THREE.Bone;
  readonly restPos: THREE.Vector3;
  readonly restQuat: THREE.Quaternion;
  readonly frameInv: THREE.Matrix4;
  readonly len: number;
}

function segment(bone: THREE.Bone, child: THREE.Bone, rootInv: THREE.Matrix4): Segment {
  const q = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().extractRotation(new THREE.Matrix4().multiplyMatrices(rootInv, bone.matrixWorld)),
  );
  const back = new THREE.Vector3(0, 0, 1).applyQuaternion(q.invert());
  back.y = 0;
  back.normalize();
  const third = new THREE.Vector3().crossVectors(Y_AXIS, back);
  return {
    bone,
    restPos: bone.position.clone(),
    restQuat: bone.quaternion.clone(),
    frameInv: new THREE.Matrix4().makeBasis(Y_AXIS, back, third).transpose(),
    len: child.position.length(),
  };
}

export class HandRig {
  readonly hand: THREE.Bone;

  private readonly upper: Segment;
  private readonly fore: Segment;
  private readonly twist: THREE.Bone;
  private readonly twistRest: THREE.Quaternion;
  private readonly handRest: THREE.Quaternion;
  private readonly handRestInv: THREE.Quaternion;
  /** Bind-pose forearm axis expressed in Hand local space (compensates non-identity Hand bind rest). */
  private readonly handAxis: THREE.Vector3;
  private readonly fingers: THREE.Bone[] = [];
  private readonly relaxed: readonly number[];
  private readonly clipPose = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()] as const;

  /** `root` must be in bind pose with up-to-date world matrices. */
  constructor(
    side: HandSide,
    private readonly root: THREE.Object3D,
    getBone: (name: string) => THREE.Bone | null | undefined,
  ) {
    const req = (name: string): THREE.Bone => {
      const b = getBone(name);
      if (!b) throw new Error(`[HandRig] Missing bone "${name}"`);
      return b;
    };
    const upper = req(`${side}Arm`);
    const fore = req(`${side}ForeArm`);
    this.hand = req(`${side}Hand`);
    this.twist = req(`${side}ForeArmTwist`);
    for (const f of FINGERS) for (let k = 1; k <= 3; k++) this.fingers.push(req(`${side}Hand${f}${k}`));

    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    this.upper = segment(upper, fore, rootInv);
    this.fore = segment(fore, this.hand, rootInv);
    this.twistRest = this.twist.quaternion.clone();
    this.handRest = this.hand.quaternion.clone();
    this.handRestInv = this.handRest.clone().invert();
    this.handAxis = Y_AXIS.clone().applyQuaternion(this.handRestInv);
    this.relaxed = side === 'Left' ? RELAXED_HANDS.left : RELAXED_HANDS.right;
    this.saveClipPose();
  }

  /**
   * Remember the arm as the animation mixer left it. The mixer skips bones whose clip value
   * did not change, so without a restore the solved pose would feed back in as clip input.
   */
  saveClipPose(): void {
    this.clipPose[0].copy(this.upper.bone.quaternion);
    this.clipPose[1].copy(this.fore.bone.quaternion);
    this.clipPose[2].copy(this.hand.quaternion);
  }

  /** Put the clip's arm back; call before every mixer update. */
  restoreClipPose(): void {
    this.upper.bone.quaternion.copy(this.clipPose[0]);
    this.fore.bone.quaternion.copy(this.clipPose[1]);
    this.hand.quaternion.copy(this.clipPose[2]);
  }

  /**
   * Place the Hand bone at `target` (root space). `pole` is the direction the elbow rests in.
   * The parent chain's world matrices must be current.
   */
  solve(
    target: THREE.Matrix4,
    pole: THREE.Vector3,
    reach: ReachMode,
    maxWristBend = DEFAULT_MAX_WRIST_BEND,
    wristBias = DEFAULT_WRIST_BIAS,
  ): void {
    const { upper, fore } = this;
    const parent = upper.bone.parent;
    if (!parent) return;
    target.decompose(vWrist, qHand, vScale);
    mRootInv.copy(this.root.matrixWorld).invert();
    mParent.multiplyMatrices(mRootInv, parent.matrixWorld);
    mParent.decompose(vShoulder, qParent, vScale);
    vShoulder.copy(upper.restPos).applyMatrix4(mParent);

    const a = upper.len;
    const b = fore.len;
    const maxReach = (a + b) * 0.985;
    vTo.subVectors(vWrist, vShoulder);
    let d = vTo.length();
    vTo.multiplyScalar(1 / Math.max(d, 1e-5));
    d = Math.max(Math.min(d, maxReach), Math.abs(a - b) + 0.04);

    // The elbow leaves the shoulder-wrist line toward the pole, swung so the wrist stays straight.
    vHand.copy(this.handAxis).applyQuaternion(qHand);
    vPole.copy(pole).normalize().addScaledVector(vHand, -wristBias);
    vOut.copy(vPole).addScaledVector(vTo, -vPole.dot(vTo));
    if (vOut.lengthSq() < 1e-4) vOut.copy(pole).addScaledVector(vTo, -pole.dot(vTo));
    vOut.normalize();

    const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
    const sinA = Math.sqrt(1 - cosA * cosA);
    vUpper.copy(vTo).multiplyScalar(cosA).addScaledVector(vOut, sinA);
    vFore.copy(vTo).multiplyScalar(d).addScaledVector(vUpper, -a).normalize();

    if (reach === 'extend') {
      const bend = vFore.angleTo(vHand);
      if (bend > maxWristBend) {
        // Slerp the forearm toward the hand's axis until the bend is comfortable.
        const s = Math.sin(bend);
        vFore
          .multiplyScalar(Math.sin(maxWristBend) / s)
          .addScaledVector(vHand, Math.sin(bend - maxWristBend) / s);
      }
      vThird.copy(vWrist).addScaledVector(vFore, -b);
      vUpper.subVectors(vThird, vShoulder).normalize();
      vShoulder.copy(vThird).addScaledVector(vUpper, -a);
    }

    this.aim(upper, vUpper, qUpper);
    this.aim(fore, vFore, qFore);

    // Axial part of the wrist rotation, shared out along the forearm like radius over ulna.
    qTmp.copy(qFore).invert().multiply(qHand).multiply(this.handRestInv);
    let ang = 2 * Math.atan2(qTmp.y, qTmp.w);
    if (ang > Math.PI) ang -= 2 * Math.PI;
    else if (ang < -Math.PI) ang += 2 * Math.PI;
    qFore.multiply(qTmp.setFromAxisAngle(Y_AXIS, ang * ELBOW_TWIST));
    this.twist.quaternion.setFromAxisAngle(Y_AXIS, ang * FOREARM_TWIST).multiply(this.twistRest);

    if (reach === 'extend') upper.bone.position.copy(vShoulder).applyMatrix4(mParent.invert());
    upper.bone.quaternion.copy(qParent.invert()).multiply(qUpper);
    fore.bone.quaternion.copy(qUpper.invert()).multiply(qFore);
    this.hand.quaternion.copy(qFore.invert()).multiply(qHand);
    upper.bone.updateMatrixWorld(true);
  }

  private aim(s: Segment, dir: THREE.Vector3, out: THREE.Quaternion): void {
    // dir and vOut span the bend plane; the bone's back faces the elbow side.
    vPole.copy(vOut).addScaledVector(dir, -vOut.dot(dir)).normalize();
    vThird.crossVectors(dir, vPole);
    out.setFromRotationMatrix(mBasis.makeBasis(dir, vPole, vThird).multiply(s.frameInv));
  }

  /** Finger pose `a -> b` at `t`; both are 15 packed xyzw quaternions. */
  poseFingers(a: readonly number[], b: readonly number[] = a, t = 0): void {
    for (let i = 0; i < FINGER_JOINTS; i++) {
      const o = i * 4;
      const q = this.fingers[i].quaternion;
      q.set(a[o], a[o + 1], a[o + 2], a[o + 3]);
      if (t > 0) q.slerp(qTmp.set(b[o], b[o + 1], b[o + 2], b[o + 3]), t);
      q.normalize();
    }
  }

  /** Extra flexion (radians) on the index finger's two outer joints: the trigger press. */
  squeezeIndex(rad: number): void {
    qTmp.setFromAxisAngle(X_AXIS, rad);
    this.fingers[4].quaternion.multiply(qTmp);
    this.fingers[5].quaternion.multiply(qTmp);
  }

  /** Undo runtime-only offsets so another system (ragdoll, bind reset) can own the arm. */
  release(): void {
    this.upper.bone.position.copy(this.upper.restPos);
    this.hand.quaternion.copy(this.handRest);
    this.twist.quaternion.copy(this.twistRest);
    this.poseFingers(this.relaxed);
  }
}
