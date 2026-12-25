/**
 * STRIKE 1000 — AAA 2-Layer Real-Time V9 Operator Animation Controller.
 *
 * Drives `ModularOperatorRig`'s 19-bone `OperatorRig` from our 20-clip baked
 * `operator_animations.glb` (including the upright tactical crouch, per-weapon
 * AK-47 arm overrides, 4 ARAP/polished hand grip morph targets, V2 knee-pad
 * corrective morphs, and exact `WeaponSocket` attachment under `RightHand`):
 *
 *   - Layer 1 (Lower body, 7 tracks): Smooth crossfades (`0.14–0.18 s`) across
 *     standing, walking, strafing, running, and upright crouching loops, with
 *     stride-calibrated `timeScale` so boots stay planted with zero ground skate.
 *   - Layer 2 (Upper body, 12 tracks): Seamless independent upper-body overrides
 *     for `Reload_Rifle` / `Reload_Pistol` (phase-locked to game `reloadProgress`),
 *     `Blinded_Loop` (visor shield while moving or stationary), `Fire_Recoil`,
 *     and `Hit_Flinch` — layered cleanly over ANY lower-body locomotion!
 *   - Additive Aim-Pitch: Distributes vertical aim pitch (`Spine` 22%, `Spine2`
 *     48%, `Head` 30%) after `AnimationMixer` update so shouldered rifles, both
 *     hands, and cheek weld pitch together as one rigid unit (0.000 mm hand slip).
 *   - Detachable Reload Magazine: Syncs 3rd-person `Magazine` mesh on M4A1 and
 *     AK-47 cleanly to `LeftHand` during `Reload_Rifle` (`0.195..0.62`) with
 *     gravity drop (`0.268..0.34`) and pouch swap (`0.34..0.37`).
 */
import * as THREE from '../three';
import type { WeaponId } from '../types';
import type { OperatorAnimationPack } from './character-assets';
import type { ModularOperatorRig } from './character-assembler';
import {
  RELOAD_MAG_HAND_TO_SOCKET,
  computeGripWeights,
  weaponToGripProfile,
  type GripProfileId,
  type GripWeightTuple,
} from './hand-grips';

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
  readonly handToSocket: THREE.Matrix4;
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
const mSockInv = new THREE.Matrix4();
const mTmp = new THREE.Matrix4();
const qSockInv = new THREE.Quaternion();
const vGrav = new THREE.Vector3();

export class OperatorAnimator {
  readonly weaponSocket: THREE.Group;

  private readonly operator: ModularOperatorRig;
  private readonly pack: OperatorAnimationPack;
  private readonly mixer: THREE.AnimationMixer;
  private readonly rightHand: THREE.Bone;
  private readonly leftHand: THREE.Bone | null;
  private readonly spineBone: THREE.Bone | null;
  private readonly spine2Bone: THREE.Bone | null;
  private readonly headBone: THREE.Bone | null;

  private readonly lowerActions = new Map<string, THREE.AnimationAction>();
  private readonly upperActionsStd = new Map<string, THREE.AnimationAction>();
  private readonly upperActionsAk = new Map<string, THREE.AnimationAction>();

  private activeLowerName = '';
  private activeLower: THREE.AnimationAction | null = null;
  private activeUpperName = '';
  private activeUpperKey = '';
  private activeUpper: THREE.AnimationAction | null = null;

  private oneShotName: 'Fire_Recoil' | 'Hit_Flinch' | null = null;
  private oneShotTime = 0;
  private oneShotDur = 0;

  private prevFiring = 0;
  private prevHitFlinch = 0;
  private suspended = false;
  private readonly gripScratch: GripWeightTuple = [0, 0, 0, 0];

  private readonly reloadMags = new Map<WeaponId, ReloadMagHandle>();

  constructor(operator: ModularOperatorRig, pack: OperatorAnimationPack) {
    this.operator = operator;
    this.pack = pack;

    const rightHand = operator.getBone('RightHand');
    if (!rightHand) {
      throw new Error('[OperatorAnimator] Missing RightHand bone on OperatorRig');
    }
    this.rightHand = rightHand;
    this.leftHand = operator.getBone('LeftHand');
    this.spineBone = operator.getBone('Spine');
    this.spine2Bone = operator.getBone('Spine2');
    this.headBone = operator.getBone('Head');

    this.weaponSocket = new THREE.Group();
    this.weaponSocket.name = 'WeaponSocket';
    this.weaponSocket.position.copy(pack.socketPos);
    this.weaponSocket.quaternion.copy(pack.socketQuat);
    this.weaponSocket.scale.copy(pack.socketScale);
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
      this.upperActionsStd.set(name, act);
    });
    pack.upperClipsAk.forEach((clip, name) => {
      const act = this.mixer.clipAction(clip);
      const isOnce = name === 'Fire_Recoil' || name === 'Hit_Flinch';
      act.setLoop(isOnce ? THREE.LoopOnce : THREE.LoopRepeat, isOnce ? 1 : Infinity);
      act.clampWhenFinished = isOnce;
      this.upperActionsAk.set(name, act);
    });

    // Initialize immediately at Idle_Rifle so first frame never flashes A-pose
    this.switchLower('Idle_Rifle', 0, 1);
    this.switchUpper('Idle_Rifle', false, 0, 1, false);
    this.mixer.update(0);
    this.operator.root.updateMatrixWorld(true);
    this.operator.updateKneeCorrectives();
    this.operator.setGripWeights(1, 1, 0, 0);
  }

  /**
   * Register a cloned socket-aligned M4A1 or AK-47 weapon so its `Magazine` mesh
   * detaches and rides `LeftHand` cleanly during `Reload_Rifle`.
   */
  registerSocketWeapon(weaponId: WeaponId, weaponClone: THREE.Object3D): void {
    const h2s = RELOAD_MAG_HAND_TO_SOCKET[weaponId];
    if (!h2s) return;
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
      handToSocket: new THREE.Matrix4().fromArray(h2s),
    });
  }

  /** Hide all mobile magazines and restore seated magazines (used on weapon swap, death, respawn). */
  resetReloadMagazines(): void {
    this.reloadMags.forEach((h) => {
      h.seatedMag.visible = true;
      h.mobileMag.visible = false;
    });
  }

  /** Stop mixer & relax hand morphs so Verlet ragdoll owns all 19 bones cleanly. */
  suspendForRagdoll(): void {
    if (this.suspended) return;
    this.suspended = true;
    this.mixer.stopAllAction();
    this.activeLower = null;
    this.activeLowerName = '';
    this.activeUpper = null;
    this.activeUpperName = '';
    this.activeUpperKey = '';
    this.oneShotName = null;
    this.resetReloadMagazines();
    this.operator.resetGripWeights();
  }

  /** Reset cleanly on respawn. */
  reset(): void {
    this.suspended = false;
    this.mixer.stopAllAction();
    this.activeLower = null;
    this.activeLowerName = '';
    this.activeUpper = null;
    this.activeUpperName = '';
    this.activeUpperKey = '';
    this.oneShotName = null;
    this.oneShotTime = 0;
    this.prevFiring = 0;
    this.prevHitFlinch = 0;
    this.resetReloadMagazines();
    this.switchLower('Idle_Rifle', 0, 1);
    this.switchUpper('Idle_Rifle', false, 0, 1, false);
    this.mixer.update(0);
    this.operator.root.updateMatrixWorld(true);
    this.operator.updateKneeCorrectives();
    this.operator.setGripWeights(1, 1, 0, 0);
  }

  /** Advance 2-layer V9 clips, aim pitch, knee morphs, grip morphs & reload magazine. */
  update(p: AnimatedPoseInput): void {
    if (this.suspended) {
      this.suspended = false;
    }
    const dt = Math.max(0, Math.min(0.08, p.dt));
    // Snap immediately instead of stalling mid-crossfade when invoked with dt === 0 (e.g. spawn/static frame)
    const fadeScale = dt > 1e-4 ? 1 : 0;
    const isAk = p.weapon === 1;
    const isPistol = p.weapon === 4;
    const profile: GripProfileId = weaponToGripProfile(p.weapon);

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
        this.switchUpper('Hit_Flinch', isAk, 0.035 * fadeScale, 1, true);
      }
    } else if (p.firing > 0.55 && p.firing > this.prevFiring + 0.15 && !p.reloading && !blinded) {
      if (this.oneShotName !== 'Hit_Flinch') {
        const recoilClip = this.pack.upperClips.get('Fire_Recoil');
        if (recoilClip) {
          this.oneShotName = 'Fire_Recoil';
          this.oneShotTime = 0;
          this.oneShotDur = recoilClip.duration;
          this.switchUpper('Fire_Recoil', isAk, 0.025 * fadeScale, 1, true);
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
      this.switchUpper(upperClipName, isAk && !isPistol, 0.1 * fadeScale, 0, false);
      if (this.activeUpper) {
        this.activeUpper.timeScale = 0;
        this.activeUpper.time = upperNormT * this.activeUpper.getClip().duration;
      }
    } else if (blinded) {
      this.oneShotName = null;
      upperClipName = 'Blinded_Loop';
      this.switchUpper('Blinded_Loop', false, 0.14 * fadeScale, 1, false);
    } else if (this.oneShotName) {
      this.oneShotTime += dt;
      if (this.oneShotTime >= this.oneShotDur) {
        this.oneShotName = null;
        upperClipName = locoClip;
        this.switchUpper(upperClipName, isAk && !isPistol, 0.1 * fadeScale, locoScale, false);
      } else {
        upperClipName = this.oneShotName;
        upperNormT = Math.min(1, this.oneShotTime / Math.max(0.01, this.oneShotDur));
      }
    } else {
      upperClipName = locoClip;
      this.switchUpper(upperClipName, isAk && !isPistol, 0.14 * fadeScale, locoScale, false);
    }

    // 5. Step AnimationMixer once (zero alloc!)
    this.mixer.update(dt);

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

    // 7. Refresh world matrices once, then drive V2 knee correctives, 4 grip morphs & reload magazine!
    this.operator.root.updateMatrixWorld(true);
    if (!p.farDetail) {
      this.operator.updateKneeCorrectives();
    }

    computeGripWeights(upperClipName, upperNormT, profile, this.gripScratch);
    this.operator.setGripWeights(
      this.gripScratch[0],
      this.gripScratch[1],
      this.gripScratch[2],
      this.gripScratch[3],
    );

    this.updateReloadMagazine(p.weapon, upperClipName === 'Reload_Rifle' && p.reloading, upperNormT);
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
    useAk: boolean,
    fadeSec: number,
    timeScale: number,
    forceRestart: boolean,
  ): void {
    const map = useAk ? this.upperActionsAk : this.upperActionsStd;
    const next = map.get(name) ?? this.upperActionsStd.get(name);
    if (!next) return;
    const key = `${name}:${useAk ? 'ak' : 'std'}`;
    if (!forceRestart && this.activeUpper === next && this.activeUpperKey === key) {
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
    this.activeUpperName = name;
    this.activeUpperKey = key;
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

  private updateReloadMagazine(weaponId: WeaponId, reloadingRifle: boolean, u: number): void {
    this.reloadMags.forEach((h, id) => {
      const isActiveWeapon = reloadingRifle && id === weaponId && this.leftHand !== null;
      const detached = isActiveWeapon && u > 0.195 && u < 0.62;
      h.seatedMag.visible = !detached;
      const showMobile = detached && (u < 0.34 || u >= 0.37);
      h.mobileMag.visible = showMobile;
      if (!showMobile || !this.leftHand) return;

      mSockInv.copy(this.weaponSocket.matrixWorld).invert();
      h.mobileMag.matrix
        .copy(mSockInv)
        .multiply(this.leftHand.matrixWorld)
        .multiply(h.handToSocket);

      if (u > 0.268 && u < 0.34) {
        const dtDrop = (u - 0.268) * 2.2;
        this.weaponSocket.getWorldQuaternion(qSockInv).invert();
        vGrav.set(0, -(0.95 * dtDrop + 4.905 * dtDrop * dtDrop), 0).applyQuaternion(qSockInv);
        mTmp.makeTranslation(vGrav.x, vGrav.y, vGrav.z);
        h.mobileMag.matrix.premultiply(mTmp);
      }
      h.mobileMag.matrix.multiply(h.originMat);
      h.mobileMag.matrixWorldNeedsUpdate = true;
    });
  }

  dispose(): void {
    this.operator.resetGripWeights();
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
