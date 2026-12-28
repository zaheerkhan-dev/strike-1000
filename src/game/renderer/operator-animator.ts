/**
 * STRIKE 1000 — Two-layer operator animation controller.
 *
 *   - Lower body: crossfaded locomotion loops, stride-calibrated so boots stay planted.
 *   - Upper body: independent idle / locomotion / reload / blinded / recoil / flinch clips.
 *   - Aim pitch: distributed over Spine, Spine2 and Head after the mixer.
 *   - Hands: the clip places the weapon; both hands are then solved onto the weapon's own
 *     grips (`hand-grips.ts`), so one clip set serves every weapon, gloved or bare.
 *   - Reload: `reload-timeline.ts` moves the support hand and the magazine together.
 */
import * as THREE from '../three';
import type { WeaponId } from '../types';
import { WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
import type { OperatorAnimationPack } from './character-assets';
import type { ModularOperatorRig } from './character-assembler';
import { resolveGrip, SHIELD_HANDS, type ResolvedGrip } from './hand-grips';
import { createReloadSample, sampleReload, smoothstep } from './reload-timeline';

/** Calibrated ground travel per full loop cycle (metres) from V9 README. */
const CYCLE_DISPLACEMENT: Readonly<Record<string, number>> = {
  Walk_Fwd: 0.81,
  Walk_Back: 0.69,
  Strafe_Left: 0.58,
  Strafe_Right: 0.58,
  Run_Fwd: 1.29,
  Run_Back: 1.08,
  Run_Left: 1.01,
  Run_Right: 1.01,
  Crouch_Walk_Fwd: 0.34,
  Crouch_Walk_Back: 0.34,
  Crouch_Strafe_Left: 0.29,
  Crouch_Strafe_Right: 0.29,
};

export interface AnimatedPoseInput {
  dt: number;
  yaw: number;
  pitch: number;
  crouch: number;
  speed: number;
  velX: number;
  velZ: number;
  weapon: WeaponId;
  reloading: boolean;
  reloadProgress: number;
  firing: number;
  hitFlinch: number;
  blinded: number;
  farDetail: boolean;
}

interface ReloadMagHandle {
  readonly weaponId: WeaponId;
  readonly seatedMag: THREE.Object3D;
  readonly mobileMag: THREE.Object3D;
  readonly originMat: THREE.Matrix4;
}

/* Scratch math objects (zero allocations in hot animation loop) */
const vCharRight = new THREE.Vector3(1, 0, 0);
const qRootWorld = new THREE.Quaternion();
const qRootInv = new THREE.Quaternion();
const qParentW = new THREE.Quaternion();
const qParentInChar = new THREE.Quaternion();
const qParentInCharInv = new THREE.Quaternion();
const qPitchDelta = new THREE.Quaternion();
const qLocalAdd = new THREE.Quaternion();
const mRootInv = new THREE.Matrix4();
const mWeapon = new THREE.Matrix4();
const mWeaponInv = new THREE.Matrix4();
const mTarget = new THREE.Matrix4();
const mClip = new THREE.Matrix4();
const vA = new THREE.Vector3();
const vB = new THREE.Vector3();
const vS = new THREE.Vector3();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const vPouch = new THREE.Vector3();
const POLE_L = new THREE.Vector3(-0.75, -1, 0.25);
const POLE_R = new THREE.Vector3(0.85, -0.8, 0.35);
/** Magazine pouch wrist position relative to the hips, character space (-Z forward). */
const POUCH_FROM_HIPS = new THREE.Vector3(-0.21, 0.12, -0.13);
/** Pull rifle buttstock neatly back toward the right shoulder pocket during 3rd-person reloads. */
const RELOAD_WEAPON_TUCK = new THREE.Vector3(0.055, -0.055, 0.08);
/** Tuck one-handed rifle closer to right ribs when left hand lifts to shield goggles from flashbang. */
const BLIND_WEAPON_TUCK = new THREE.Vector3(-0.095, 0.055, 0.135);
/** Turn open shielding palm cleanly across the goggles (+0.55 rad around bone +Y). */
const qShieldTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.55);

export class OperatorAnimator {
  readonly weaponSocket: THREE.Group;

  private readonly operator: ModularOperatorRig;
  private readonly pack: OperatorAnimationPack;
  private readonly mixer: THREE.AnimationMixer;
  private readonly rightHand: THREE.Bone;
  private readonly leftHand: THREE.Bone;
  private readonly hips: THREE.Bone | null;
  private readonly spineBone: THREE.Bone | null;
  private readonly spine2Bone: THREE.Bone | null;
  private readonly headBone: THREE.Bone | null;

  private readonly lowerActions = new Map<string, THREE.AnimationAction>();
  private readonly upperActions = new Map<string, THREE.AnimationAction>();

  private activeLowerName = '';
  private activeLower: THREE.AnimationAction | null = null;
  private activeUpper: THREE.AnimationAction | null = null;

  private oneShotName: 'Fire_Recoil' | 'Hit_Flinch' | null = null;
  private oneShotTime = 0;
  private oneShotDur = 0;

  private prevFiring = 0;
  private prevHitFlinch = 0;
  private suspended = false;
  /** Clip-authored weapon socket under the right hand, before the grip is applied. */
  private readonly clipSocket = new THREE.Matrix4();
  private readonly reload = createReloadSample();
  /** 1 = support hand on the weapon, 0 = following the clip (blinded). */
  private support = 1;

  private readonly reloadMags = new Map<WeaponId, ReloadMagHandle>();

  constructor(operator: ModularOperatorRig, pack: OperatorAnimationPack) {
    this.operator = operator;
    this.pack = pack;

    const rightHand = operator.getBone('RightHand');
    if (!rightHand) {
      throw new Error('[OperatorAnimator] Missing RightHand bone on OperatorRig');
    }
    this.rightHand = rightHand;
    this.leftHand = operator.handL.hand;
    this.hips = operator.getBone('Hips');
    this.spineBone = operator.getBone('Spine');
    this.spine2Bone = operator.getBone('Spine2');
    this.headBone = operator.getBone('Head');

    this.weaponSocket = new THREE.Group();
    this.weaponSocket.name = 'WeaponSocket';
    this.weaponSocket.matrixAutoUpdate = false;
    this.clipSocket.compose(pack.socketPos, pack.socketQuat, pack.socketScale);
    this.weaponSocket.matrix.copy(this.clipSocket);
    this.rightHand.add(this.weaponSocket);

    this.mixer = new THREE.AnimationMixer(operator.root);

    // Pre-cache all lower-body & upper-body actions (sharing immutable clips across all bots!)
    pack.lowerClips.forEach((clip, name) => {
      const act = this.mixer.clipAction(clip);
      act.setLoop(THREE.LoopRepeat, Infinity);
      this.lowerActions.set(name, act);
    });
    pack.upperClips.forEach((clip, name) => {
      const act = this.mixer.clipAction(clip);
      const isOnce = name === 'Fire_Recoil' || name === 'Hit_Flinch';
      act.setLoop(isOnce ? THREE.LoopOnce : THREE.LoopRepeat, isOnce ? 1 : Infinity);
      act.clampWhenFinished = isOnce;
      this.upperActions.set(name, act);
    });
    // Initialize immediately at Idle_Rifle so first frame never flashes A-pose
    this.switchLower('Idle_Rifle', 0, 1);
    this.switchUpper('Idle_Rifle', 0, 1, false);
    this.mixer.update(0);
    this.operator.handL.saveClipPose();
    this.operator.handR.saveClipPose();
    this.operator.root.updateMatrixWorld(true);
    this.operator.updateKneeCorrectives();
    this.solveHands(2, -1, 1);
  }

  /**
   * Register a socket-mounted weapon so its `Magazine` can leave with the support hand.
   */
  registerSocketWeapon(weaponId: WeaponId, weaponClone: THREE.Object3D): void {
    const seatedMag = weaponClone.getObjectByName('Magazine') as THREE.Mesh | undefined;
    if (!seatedMag || !seatedMag.isMesh) return;

    // Remove previous handle for this weapon if re-registered
    const old = this.reloadMags.get(weaponId);
    if (old) {
      old.mobileMag.removeFromParent();
      this.reloadMags.delete(weaponId);
    }

    // Compute seatedMag transform relative to weaponClone (which mounts at identity inside weaponSocket)
    weaponClone.updateWorldMatrix(true, true);
    const originMat = new THREE.Matrix4()
      .copy(weaponClone.matrixWorld)
      .invert()
      .multiply(seatedMag.matrixWorld);

    const mobileMag = new THREE.Mesh(seatedMag.geometry, seatedMag.material);
    mobileMag.name = `MobileMag_${weaponId}`;
    mobileMag.matrixAutoUpdate = false;
    mobileMag.visible = false;
    mobileMag.frustumCulled = false;
    this.weaponSocket.add(mobileMag);

    this.reloadMags.set(weaponId, {
      weaponId,
      seatedMag,
      mobileMag,
      originMat,
    });
  }

  /** Hide all mobile magazines and restore seated magazines (used on weapon swap, death, respawn). */
  resetReloadMagazines(): void {
    this.reloadMags.forEach((h) => {
      h.seatedMag.visible = true;
      h.mobileMag.visible = false;
    });
  }

  /** Stop the mixer and relax the hands so the ragdoll owns the skeleton. */
  suspendForRagdoll(): void {
    if (this.suspended) return;
    this.suspended = true;
    this.mixer.stopAllAction();
    this.activeLower = null;
    this.activeLowerName = '';
    this.activeUpper = null;
    this.oneShotName = null;
    this.resetReloadMagazines();
    this.operator.releaseHands();
  }

  /** Reset cleanly on respawn. */
  reset(): void {
    this.suspended = false;
    this.mixer.stopAllAction();
    this.activeLower = null;
    this.activeLowerName = '';
    this.activeUpper = null;
    this.oneShotName = null;
    this.oneShotTime = 0;
    this.prevFiring = 0;
    this.prevHitFlinch = 0;
    this.resetReloadMagazines();
    this.switchLower('Idle_Rifle', 0, 1);
    this.switchUpper('Idle_Rifle', 0, 1, false);
    this.mixer.update(0);
    this.operator.handL.saveClipPose();
    this.operator.handR.saveClipPose();
    this.operator.root.updateMatrixWorld(true);
    this.operator.updateKneeCorrectives();
    this.solveHands(2, -1, 1);
  }

  /** Advance 2-layer V9 clips, aim pitch, knee morphs, grip morphs & reload magazine. */
  update(p: AnimatedPoseInput): void {
    if (this.suspended) {
      this.suspended = false;
    }
    const dt = Math.max(0, Math.min(0.08, p.dt));
    // Snap immediately instead of stalling mid-crossfade when invoked with dt === 0 (e.g. spawn/static frame)
    const fadeScale = dt > 1e-4 ? 1 : 0;
    const isPistol = WEAPON_3D_CONFIGS[p.weapon].isPistol;

    // 1. Decompose world velocity into character-local forward & lateral components (-Z forward, +X right)
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const fwdSpd = p.velX * fx + p.velZ * fz;
    const latSpd = p.velX * rx + p.velZ * rz;
    const horizSpd = p.speed;
    const crouched = p.crouch > 0.45;
    const blinded = p.blinded > 0.22;

    // 2. Select lower-body locomotion clip & calibrated playback rate (zero foot skate!)
    let locoClip: string;
    if (crouched) {
      if (horizSpd > 0.28) {
        if (Math.abs(latSpd) > Math.abs(fwdSpd) * 1.08) {
          locoClip = latSpd >= 0 ? 'Crouch_Strafe_Right' : 'Crouch_Strafe_Left';
        } else {
          locoClip = fwdSpd >= -0.15 ? 'Crouch_Walk_Fwd' : 'Crouch_Walk_Back';
        }
      } else {
        locoClip = 'Crouch_Idle';
      }
    } else if (horizSpd > 0.32) {
      const running = horizSpd > 3.55;
      if (Math.abs(latSpd) > Math.abs(fwdSpd) * 1.12) {
        if (running) locoClip = latSpd >= 0 ? 'Run_Right' : 'Run_Left';
        else locoClip = latSpd >= 0 ? 'Strafe_Right' : 'Strafe_Left';
      } else if (fwdSpd >= -0.2) {
        locoClip = running ? 'Run_Fwd' : 'Walk_Fwd';
      } else {
        locoClip = running ? 'Run_Back' : 'Walk_Back';
      }
    } else if (blinded) {
      locoClip = 'Blinded_Loop';
    } else {
      locoClip = isPistol ? 'Idle_Pistol' : 'Idle_Rifle';
    }

    let locoScale = 1.0;
    const cycleDist = CYCLE_DISPLACEMENT[locoClip];
    if (cycleDist && horizSpd > 0.1) {
      const clip = this.pack.lowerClips.get(locoClip);
      if (clip && clip.duration > 0.05) {
        const naturalSpd = cycleDist / clip.duration;
        locoScale = Math.max(0.55, Math.min(1.85, horizSpd / naturalSpd));
      }
    }
    this.switchLower(locoClip, 0.15 * fadeScale, locoScale);

    // 3. Detect rising-edge one-shot impulses (Hit_Flinch & Fire_Recoil)
    if (p.hitFlinch > 0.35 && p.hitFlinch > this.prevHitFlinch + 0.15 && !p.reloading && !blinded) {
      const flinchClip = this.pack.upperClips.get('Hit_Flinch');
      if (flinchClip) {
        this.oneShotName = 'Hit_Flinch';
        this.oneShotTime = 0;
        this.oneShotDur = flinchClip.duration;
        this.switchUpper('Hit_Flinch', 0.035 * fadeScale, 1, true);
      }
    } else if (p.firing > 0.55 && p.firing > this.prevFiring + 0.15 && !p.reloading && !blinded) {
      if (this.oneShotName !== 'Hit_Flinch') {
        const recoilClip = this.pack.upperClips.get('Fire_Recoil');
        if (recoilClip) {
          this.oneShotName = 'Fire_Recoil';
          this.oneShotTime = 0;
          this.oneShotDur = recoilClip.duration;
          this.switchUpper('Fire_Recoil', 0.025 * fadeScale, 1, true);
        }
      }
    }
    this.prevFiring = p.firing;
    this.prevHitFlinch = p.hitFlinch;

    // 4. Resolve active upper-body layer clip
    let upperClipName = locoClip;
    let upperNormT = 0;
    let manualReloadTime = false;

    if (p.reloading) {
      this.oneShotName = null;
      upperClipName = isPistol ? 'Reload_Pistol' : 'Reload_Rifle';
      upperNormT = Math.max(0, Math.min(0.999, p.reloadProgress));
      manualReloadTime = true;
      this.switchUpper(upperClipName, 0.1 * fadeScale, 0, false);
      if (this.activeUpper) {
        this.activeUpper.timeScale = 0;
        this.activeUpper.time = upperNormT * this.activeUpper.getClip().duration;
      }
    } else if (blinded) {
      this.oneShotName = null;
      upperClipName = 'Blinded_Loop';
      this.switchUpper('Blinded_Loop', 0.14 * fadeScale, 1, false);
    } else if (this.oneShotName) {
      this.oneShotTime += dt;
      if (this.oneShotTime >= this.oneShotDur) {
        this.oneShotName = null;
        upperClipName = locoClip;
        this.switchUpper(upperClipName, 0.1 * fadeScale, locoScale, false);
      } else {
        upperClipName = this.oneShotName;
        upperNormT = Math.min(1, this.oneShotTime / Math.max(0.01, this.oneShotDur));
      }
    } else {
      upperClipName = locoClip;
      this.switchUpper(upperClipName, 0.14 * fadeScale, locoScale, false);
    }

    // 5. Step AnimationMixer once (zero alloc!)
    this.operator.handL.restoreClipPose();
    this.operator.handR.restoreClipPose();
    this.mixer.update(dt);
    this.operator.handL.saveClipPose();
    this.operator.handR.saveClipPose();

    // Keep phase-matched locomotion upper synced to lower when running the same loop
    if (!manualReloadTime && this.activeUpper) {
      const uDur = this.activeUpper.getClip().duration;
      upperNormT = uDur > 1e-4 ? (this.activeUpper.time % uDur) / uDur : 0;
    }

    // 6. Apply live vertical aim pitch across Spine / Spine2 / Head (rifle + both hands move rigidly!)
    const pitch = Math.max(-0.78, Math.min(0.78, p.pitch));
    if (Math.abs(pitch) > 0.005) {
      this.applyAdditivePitch(pitch);
    }

    // 7. Refresh world matrices once, then knees, hands and magazine
    this.operator.root.updateMatrixWorld(true);
    if (!p.farDetail) this.operator.updateKneeCorrectives();
    const supportGoal = upperClipName === 'Blinded_Loop' ? 0 : 1;
    this.support += (supportGoal - this.support) * (dt > 1e-4 ? 1 - Math.exp(-14 * dt) : 1);
    this.solveHands(p.weapon, p.reloading ? upperNormT : -1, this.support);
  }

  /**
   * Put both hands on the weapon where the clip carries it. The right hand's grip also
   * defines the socket, so the weapon stays welded to the palm even at full arm stretch.
   */
  private solveHands(weapon: WeaponId, reloadU: number, support: number): void {
    const { root, handL, handR, gloved } = this.operator;
    mRootInv.copy(root.matrixWorld).invert();
    mClip.multiplyMatrices(mRootInv, this.leftHand.matrixWorld);
    mWeapon.multiplyMatrices(mRootInv, this.rightHand.matrixWorld).multiply(this.clipSocket);

    if (reloadU >= 0 && !WEAPON_3D_CONFIGS[weapon].isPistol) {
      const env = smoothstep(0.0, 0.14, reloadU) * (1 - smoothstep(0.84, 1.0, reloadU));
      mWeapon.elements[12] += RELOAD_WEAPON_TUCK.x * env;
      mWeapon.elements[13] += RELOAD_WEAPON_TUCK.y * env;
      mWeapon.elements[14] += RELOAD_WEAPON_TUCK.z * env;
    } else if (support < 0.999) {
      const b = 1 - support;
      mWeapon.elements[12] += BLIND_WEAPON_TUCK.x * b;
      mWeapon.elements[13] += BLIND_WEAPON_TUCK.y * b;
      mWeapon.elements[14] += BLIND_WEAPON_TUCK.z * b;
    }

    const right = resolveGrip(weapon, 'right', gloved);
    handR.solve(mTarget.multiplyMatrices(mWeapon, right.hand), POLE_R, 'clamp');
    handR.poseFingers(right.fingers);
    this.weaponSocket.matrix.copy(right.object);
    this.weaponSocket.updateMatrixWorld(true);
    mWeapon.multiplyMatrices(mRootInv, this.weaponSocket.matrixWorld);

    const fore = resolveGrip(weapon, 'support', gloved);
    if (reloadU >= 0) {
      this.reloadHand(weapon, reloadU, fore, resolveGrip(weapon, 'mag', gloved));
      return;
    }
    this.resetReloadMagazines();
    mTarget.multiplyMatrices(mWeapon, fore.hand);
    if (support < 0.999) {
      mTarget.decompose(vA, qA, vS);
      mClip.decompose(vB, qB, vS);
      qB.multiply(qShieldTurn);
      vS.set(1, 1, 1);
      mTarget.compose(vA.lerp(vB, 1 - support), qA.slerp(qB, 1 - support), vS);
    }
    handL.solve(mTarget, POLE_L, 'clamp');
    handL.poseFingers(fore.fingers, SHIELD_HANDS.left, 1 - support);
  }

  private reloadHand(weapon: WeaponId, u: number, fore: ResolvedGrip, mag: ResolvedGrip): void {
    const { handL } = this.operator;
    if (this.hips) {
      vPouch.setFromMatrixPosition(this.hips.matrixWorld).applyMatrix4(mRootInv).add(POUCH_FROM_HIPS);
    }
    mWeaponInv.copy(mWeapon).invert();
    sampleReload(weapon, u, fore, mag, vPouch.applyMatrix4(mWeaponInv), this.reload);
    handL.solve(mTarget.multiplyMatrices(mWeapon, this.reload.hand), POLE_L, 'clamp');
    handL.poseFingers(fore.fingers, mag.fingers, this.reload.hold);

    this.reloadMags.forEach((h, id) => {
      const out = id === weapon && this.reload.detached;
      h.seatedMag.visible = !out;
      h.mobileMag.visible = out && this.reload.magazineVisible;
      if (!h.mobileMag.visible) return;
      // Read the hand back rather than its goal: at full stretch the magazine stays in the palm.
      h.mobileMag.matrix
        .copy(mWeaponInv)
        .multiply(mRootInv)
        .multiply(this.leftHand.matrixWorld)
        .multiply(mag.object)
        .multiply(h.originMat);
      h.mobileMag.matrixWorldNeedsUpdate = true;
    });
  }

  private switchLower(name: string, fadeSec: number, timeScale: number): void {
    const next = this.lowerActions.get(name);
    if (!next) return;
    if (this.activeLower === next && this.activeLowerName === name) {
      next.timeScale = timeScale;
      return;
    }
    const prev = this.activeLower;
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.timeScale = timeScale;
    if (prev && fadeSec > 0) {
      // Phase-preserve loop transitions between walk/run/strafe/crouch walks
      const prevDur = prev.getClip().duration;
      const nextDur = next.getClip().duration;
      if (prevDur > 0.05 && nextDur > 0.05 && CYCLE_DISPLACEMENT[this.activeLowerName] && CYCLE_DISPLACEMENT[name]) {
        next.time = ((prev.time % prevDur) / prevDur) * nextDur;
      } else {
        next.time = 0;
      }
      next.play();
      prev.crossFadeTo(next, fadeSec, false);
    } else {
      prev?.stop();
      next.reset().play();
    }
    this.activeLower = next;
    this.activeLowerName = name;
  }

  private switchUpper(
    name: string,
    fadeSec: number,
    timeScale: number,
    forceRestart: boolean,
  ): void {
    const next = this.upperActions.get(name);
    if (!next) return;
    if (!forceRestart && this.activeUpper === next) {
      next.timeScale = timeScale;
      return;
    }
    const prev = this.activeUpper;
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.timeScale = timeScale;

    if (forceRestart || !prev || fadeSec <= 0) {
      if (prev && prev !== next && fadeSec > 0) {
        next.reset().play();
        prev.crossFadeTo(next, fadeSec, false);
      } else {
        if (prev && prev !== next) prev.stop();
        next.reset().play();
      }
    } else {
      // Phase-lock locomotion upper to active lower when returning from a one-shot or switching weapons
      if (name === this.activeLowerName && this.activeLower) {
        const lDur = this.activeLower.getClip().duration;
        const nDur = next.getClip().duration;
        next.time = lDur > 1e-4 ? ((this.activeLower.time % lDur) / lDur) * nDur : 0;
      } else {
        next.time = 0;
      }
      next.play();
      prev.crossFadeTo(next, fadeSec, false);
    }
    this.activeUpper = next;
  }

  /**
   * Bind-pose-agnostic additive pitch around character `+X` (right) split across
   * Spine -> Spine2 -> Head. Keeps both hands and WeaponSocket rigidly coupled!
   */
  private applyAdditivePitch(pitch: number): void {
    this.operator.root.updateWorldMatrix(true, true);
    this.operator.root.getWorldQuaternion(qRootWorld);
    qRootInv.copy(qRootWorld).invert();

    const applyTo = (bone: THREE.Bone | null, angle: number): void => {
      if (!bone || !bone.parent || Math.abs(angle) < 1e-4) return;
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(qParentW);
      qParentInChar.copy(qRootInv).multiply(qParentW);
      qParentInCharInv.copy(qParentInChar).invert();
      qPitchDelta.setFromAxisAngle(vCharRight, angle);
      qLocalAdd.copy(qParentInCharInv).multiply(qPitchDelta).multiply(qParentInChar);
      bone.quaternion.premultiply(qLocalAdd);
      bone.updateMatrixWorld(true);
    };

    applyTo(this.spineBone, pitch * 0.22);
    applyTo(this.spine2Bone, pitch * 0.48);
    applyTo(this.headBone, pitch * 0.30);
  }

  dispose(): void {
    this.operator.releaseHands();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.operator.root);
    this.reloadMags.forEach((h) => {
      h.seatedMag.visible = true;
      h.mobileMag.removeFromParent();
    });
    this.reloadMags.clear();
    this.weaponSocket.removeFromParent();
  }
}
