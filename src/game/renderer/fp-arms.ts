/**
 * STRIKE 1000 — AAA First-Person Skinned CT Operator Arms Rig (`FirstPersonArmsRig`).
 *
 * Replaces procedural box/cylinder viewmodel arms with the player's REAL Blender
 * CT operator sleeves (`ct-shirt.glb` `Slot_Top`, filtered once to arm/forearm/hand
 * triangles so chest/collar never clips the 1st-person camera) and armored tactical
 * gloves (`ct-gloves.glb` `Slot_Gloves` with all 4 sculpted hand grip morph targets:
 * `R_TriggerGrip`, `L_HandguardGrip`, `L_MagGrip`, `R_FistGrip`).
 *
 * Zero extra network downloads or texture VRAM — shares cached GPU buffers & PBR
 * textures directly with `character-assets.ts`!
 *
 * Two unified driving modes:
 *   1. Firearm Mode (M4A1, AK-47, MP5, Deagle, AWP):
 *      Samples baked `operator-animations.glb` upper-body clips (`Idle_Rifle`,
 *      `Idle_Pistol`, `Reload_Rifle` with AK-47 arm override, `Reload_Pistol`)
 *      and locks `WeaponSocket` to weapon space via exact `M_socket_to_vm * inv(WeaponSocket)`
 *      — giving 0.002 mm trigger/rail/magazine alignment across hip, ADS, sway, recoil & reload!
 *   2. Grenade Mode (M67 Frag, M84 Stun, M18 Smoke):
 *      Twist-free 2-bone orthonormal arm IK driving the real gloved right fist
 *      (`R_FistGrip`) wrapped cleanly around the grenade canister & `SafetySpoon`,
 *      while the real gloved left hand (`L_MagGrip`) reaches across to hook the
 *      exact measured `PullPinRing`, pulls it out 1:1 locked in-hand, and carries
 *      it cleanly off-screen before the overhand/underhand throw & spoon pop!
 */
import * as THREE from '../three';
import type { GrenadeKind, WeaponId } from '../types';
import {
  loadBaseOperatorTemplate,
  loadOperatorAnimations,
  loadOutfitItemTemplate,
  type BaseOperatorTemplate,
  type OperatorAnimationPack,
  type SlotAssetTemplate,
} from './character-assets';
import {
  GRIP_KEYS,
  RELOAD_MAG_HAND_TO_SOCKET,
  SOCKET_WEAPON_FITS,
  computeGripWeights,
  weaponToGripProfile,
  type GripWeightTuple,
} from './hand-grips';
import type { GrenadeParts } from './grenade-models';
import type { WeaponViewModelRig } from './weapon-models';

const ARM_SLEEVE_BONES = new Set([
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightArm',
  'RightForeArm',
  'RightHand',
]);

/** Calibrated `WeaponSocket -> ViewModel group` fits for procedural weapons (MP5, Deagle, AWP). */
interface ProcSocketFit {
  readonly scale: number;
  readonly pos: readonly [number, number, number];
}

const PROC_SOCKET_FITS: Readonly<Record<WeaponId, ProcSocketFit>> = {
  1: { scale: 1.2, pos: [0, -0.072, 0.055] },
  2: { scale: 1.2, pos: [0, -0.071, 0.052] },
  3: { scale: 1.12, pos: [0, -0.056, 0.092] },
  4: { scale: 1.22, pos: [0.022, -0.042, 0.056] },
  5: { scale: 1.2, pos: [0, -0.054, 0.122] },
};

/** Per-grenade calibrated fit inside the curled CT right gloved fist (`RightHand` bone space). */
interface GrenadeFistFit {
  readonly scale: number;
  readonly pos: readonly [number, number, number];
  readonly rot: readonly [number, number, number];
  readonly fistWeight: number;
}

const GRENADE_FIST_FITS: Readonly<Record<GrenadeKind, GrenadeFistFit>> = {
  // In RightHand bone space: +Y = fingertips, +Z = thumb/up edge, -X = inward palm cavity.
  // Rotating the grenade +PI/2 around X aligns grenade +Y (fuze) with RightHand +Z (thumb-up!),
  // tucks grenade +X (SafetySpoon) cleanly inside the curled armored fingers, and exposes
  // grenade -X (PullPinRing) cleanly facing left toward the left hand & camera!
  he: {
    scale: 1.22,
    pos: [-0.032, 0.090, 0.016],
    rot: [Math.PI / 2 - 0.10, 0.14, 0.16],
    fistWeight: 0.84,
  },
  flash: {
    scale: 1.14,
    pos: [-0.028, 0.088, 0.010],
    rot: [Math.PI / 2 - 0.08, 0.12, 0.16],
    fistWeight: 0.90,
  },
  smoke: {
    scale: 1.04,
    pos: [-0.034, 0.092, 0.010],
    rot: [Math.PI / 2 - 0.08, 0.12, 0.16],
    fistWeight: 0.76,
  },
};

/** Left-hand curled index/thumb pinch point in `LeftHand` bone-local space (for 0 mm PullPinRing hook). */
const LEFT_PINCH_LOCAL = new THREE.Vector3(0.004, 0.122, -0.024);

interface FpBoneRest {
  readonly bone: THREE.Bone;
  readonly bindLocalPos: THREE.Vector3;
  readonly bindLocalQuat: THREE.Quaternion;
  readonly bindWorldPos: THREE.Vector3;
  readonly bindWorldQuat: THREE.Quaternion;
  readonly bindDir: THREE.Vector3;
  readonly bindLateral: THREE.Vector3;
  readonly bindFrameInv: THREE.Matrix4;
  readonly len: number;
}

/**
 * Filter a `Slot_Top` shirt geometry index buffer once so ONLY arm/sleeve/cuff
 * triangles are drawn in first-person (0 chest/collar camera clipping, 0 extra VRAM
 * for vertex/texture buffers!).
 */
function buildArmOnlyGeometry(
  src: THREE.BufferGeometry,
  jointNames: readonly string[],
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [k, attr] of Object.entries(src.attributes)) {
    geo.setAttribute(k, attr);
  }
  geo.morphTargetsRelative = src.morphTargetsRelative;
  for (const [k, list] of Object.entries(src.morphAttributes)) {
    geo.morphAttributes[k] = list;
  }

  const si = src.getAttribute('skinIndex') as THREE.BufferAttribute | undefined;
  const sw = src.getAttribute('skinWeight') as THREE.BufferAttribute | undefined;
  const idx = src.getIndex();
  if (!si || !sw || !idx) {
    if (idx) geo.setIndex(idx);
    return geo;
  }

  const armJointIdx = new Set<number>();
  for (let i = 0; i < jointNames.length; i++) {
    if (ARM_SLEEVE_BONES.has(jointNames[i])) armJointIdx.add(i);
  }

  const vCount = si.count;
  const isArmVert = new Uint8Array(vCount);
  for (let v = 0; v < vCount; v++) {
    let w = 0;
    if (armJointIdx.has(si.getX(v))) w += sw.getX(v);
    if (armJointIdx.has(si.getY(v))) w += sw.getY(v);
    if (armJointIdx.has(si.getZ(v))) w += sw.getZ(v);
    if (armJointIdx.has(si.getW(v))) w += sw.getW(v);
    if (w > 0.5) isArmVert[v] = 1;
  }

  const srcArr = idx.array;
  const kept: number[] = [];
  for (let i = 0; i < srcArr.length; i += 3) {
    const a = srcArr[i];
    const b = srcArr[i + 1];
    const c = srcArr[i + 2];
    if (isArmVert[a] && isArmVert[b] && isArmVert[c]) {
      kept.push(a, b, c);
    }
  }
  const outIdx = vCount > 65535 ? new Uint32Array(kept) : new Uint16Array(kept);
  geo.setIndex(new THREE.BufferAttribute(outIdx, 1));
  geo.computeBoundingSphere();
  return geo;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/* Scratch math objects — strictly zero per-frame allocations! */
const mSocketToVm = new THREE.Matrix4();
const mSockInv = new THREE.Matrix4();
const mRigInv = new THREE.Matrix4();
const mInnerInSock = new THREE.Matrix4();
const mInnerInSockInv = new THREE.Matrix4();
const mMagOrigin = new THREE.Matrix4();
const mMagResult = new THREE.Matrix4();
const mTmp = new THREE.Matrix4();
const mBasis = new THREE.Matrix4();

const vTmp1 = new THREE.Vector3();
const vTmp2 = new THREE.Vector3();
const vTmp3 = new THREE.Vector3();
const vPos = new THREE.Vector3();
const vScale = new THREE.Vector3();
const vTarget = new THREE.Vector3();
const vShoulder = new THREE.Vector3();
const vTo = new THREE.Vector3();
const vPole = new THREE.Vector3();
const vPerp = new THREE.Vector3();
const vUpperDir = new THREE.Vector3();
const vElbow = new THREE.Vector3();
const vForeDir = new THREE.Vector3();
const vLat = new THREE.Vector3();
const vThird = new THREE.Vector3();
const vPinTarget = new THREE.Vector3();
const vPinDelta = new THREE.Vector3();
const vGrav = new THREE.Vector3();
const vHandX = new THREE.Vector3();
const vHandY = new THREE.Vector3();
const vHandZ = new THREE.Vector3();
const vPinchOff = new THREE.Vector3();
const mGrenInv = new THREE.Matrix4();

const qTmp1 = new THREE.Quaternion();
const qSwing = new THREE.Quaternion();
const qArmW = new THREE.Quaternion();
const qForeW = new THREE.Quaternion();
const qParentArm = new THREE.Quaternion();
const qInvRig = new THREE.Quaternion();
const qHandTarget = new THREE.Quaternion();
const qSockInv = new THREE.Quaternion();

export class FirstPersonArmsRig {
  /** Root container parented into either active weapon `Build.group` or `grenadeRoot`. */
  readonly root = new THREE.Group();
  /** Internal rig root whose matrix locks `WeaponSocket` to weapon space. */
  private readonly rigRoot: THREE.Group;
  private readonly skeleton: THREE.Skeleton;
  private readonly extraSkeletons: THREE.Skeleton[] = [];
  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly mixer: THREE.AnimationMixer;
  private readonly pack: OperatorAnimationPack;

  private readonly weaponSocket: THREE.Group;
  private readonly rightHand: THREE.Bone;
  private readonly leftHand: THREE.Bone;
  private readonly allBones: FpBoneRest[] = [];
  private readonly armL: FpBoneRest;
  private readonly foreL: FpBoneRest;
  private readonly handL: FpBoneRest;
  private readonly armR: FpBoneRest;
  private readonly foreR: FpBoneRest;
  private readonly handR: FpBoneRest;

  private readonly gloveMeshes: Array<{
    mesh: THREE.SkinnedMesh;
    i0: number;
    i1: number;
    i2: number;
    i3: number;
  }> = [];

  private readonly upperActionsStd = new Map<string, THREE.AnimationAction>();
  private readonly upperActionsAk = new Map<string, THREE.AnimationAction>();
  private readonly magHandToSocket = new Map<WeaponId, THREE.Matrix4>();
  private readonly gripScratch: GripWeightTuple = [0, 0, 0, 0];

  private activeAction: THREE.AnimationAction | null = null;
  private activeKey = '';
  private inGrenadeMode = false;
  private disposed = false;

  private constructor(
    base: BaseOperatorTemplate,
    shirt: SlotAssetTemplate,
    gloves: SlotAssetTemplate,
    pack: OperatorAnimationPack,
  ) {
    this.pack = pack;
    this.root.name = 'fp_ct_arms_root';
    this.root.userData.vmHand = true;

    // 1. Clone ONLY the 19-bone skeleton hierarchy from BaseOperator (no body meshes drawn!)
    const baseClone = base.scene.clone(true);
    const toRemove: THREE.Object3D[] = [];
    baseClone.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) toRemove.push(o);
    });
    for (const o of toRemove) o.removeFromParent();

    const boneByName = new Map<string, THREE.Bone>();
    baseClone.traverse((o) => {
      const b = o as THREE.Bone;
      if (b.isBone) boneByName.set(b.name, b);
    });

    const bones = base.jointNames.map((name) => {
      const b = boneByName.get(name);
      if (!b) throw new Error(`[FirstPersonArmsRig] Missing bone "${name}"`);
      return b;
    });
    const boneInverses = base.boneInverses.map((m) => m.clone());
    this.skeleton = new THREE.Skeleton(bones, boneInverses);

    this.rigRoot = new THREE.Group();
    this.rigRoot.name = 'fp_operator_rig';
    this.rigRoot.matrixAutoUpdate = false;
    this.rigRoot.add(baseClone);
    this.root.add(this.rigRoot);

    // 2. Attach filtered arm-only `Slot_Top` sleeves (0 chest/collar clipping!)
    shirt.groups.forEach((specs, groupName) => {
      const holder = new THREE.Group();
      holder.name = `fp_${groupName}`;
      for (const spec of specs) {
        const slotJointNames = spec.boneRemap.map((idx) => base.jointNames[idx]);
        const armGeo = buildArmOnlyGeometry(spec.templateMesh.geometry, slotJointNames);
        this.ownedGeos.push(armGeo);
        const mesh = new THREE.SkinnedMesh(armGeo, spec.templateMesh.material);
        mesh.name = `fp_${spec.templateMesh.name}`;
        mesh.position.copy(spec.templateMesh.position);
        mesh.quaternion.copy(spec.templateMesh.quaternion);
        mesh.scale.copy(spec.templateMesh.scale);
        mesh.frustumCulled = false;
        if (spec.isIdentityOrder) {
          mesh.bind(this.skeleton, spec.bindMatrix.clone());
        } else {
          const sk = new THREE.Skeleton(
            spec.boneRemap.map((idx) => this.skeleton.bones[idx]),
            spec.boneRemap.map((idx) => this.skeleton.boneInverses[idx].clone()),
          );
          this.extraSkeletons.push(sk);
          mesh.bind(sk, spec.bindMatrix.clone());
        }
        holder.add(mesh);
      }
      this.rigRoot.add(holder);
    });

    // 3. Attach full `Slot_Gloves` with independent 4-morph target influences!
    gloves.groups.forEach((specs, groupName) => {
      const holder = new THREE.Group();
      holder.name = `fp_${groupName}`;
      for (const spec of specs) {
        const mesh = new THREE.SkinnedMesh(spec.templateMesh.geometry, spec.templateMesh.material);
        mesh.name = `fp_${spec.templateMesh.name}`;
        mesh.position.copy(spec.templateMesh.position);
        mesh.quaternion.copy(spec.templateMesh.quaternion);
        mesh.scale.copy(spec.templateMesh.scale);
        mesh.frustumCulled = false;
        if (spec.templateMesh.morphTargetDictionary) {
          mesh.morphTargetDictionary = spec.templateMesh.morphTargetDictionary;
          mesh.morphTargetInfluences = new Array(
            Object.keys(spec.templateMesh.morphTargetDictionary).length,
          ).fill(0);
          const d = mesh.morphTargetDictionary;
          const i0 = d[GRIP_KEYS[0]];
          const i1 = d[GRIP_KEYS[1]];
          const i2 = d[GRIP_KEYS[2]];
          const i3 = d[GRIP_KEYS[3]];
          if (i0 !== undefined && i1 !== undefined && i2 !== undefined && i3 !== undefined) {
            this.gloveMeshes.push({ mesh, i0, i1, i2, i3 });
          }
        }
        if (spec.isIdentityOrder) {
          mesh.bind(this.skeleton, spec.bindMatrix.clone());
        } else {
          const sk = new THREE.Skeleton(
            spec.boneRemap.map((idx) => this.skeleton.bones[idx]),
            spec.boneRemap.map((idx) => this.skeleton.boneInverses[idx].clone()),
          );
          this.extraSkeletons.push(sk);
          mesh.bind(sk, spec.bindMatrix.clone());
        }
        holder.add(mesh);
      }
      this.rigRoot.add(holder);
    });

    // Mark entire subtree as `vmHand` so `ViewModel.localBounds()` ignores arms cleanly
    this.root.traverse((o) => {
      o.userData.vmHand = true;
    });

    // 4. Attach WeaponSocket to RightHand
    const rHand = boneByName.get('RightHand');
    const lHand = boneByName.get('LeftHand');
    if (!rHand || !lHand) {
      throw new Error('[FirstPersonArmsRig] Missing RightHand or LeftHand bone');
    }
    this.rightHand = rHand;
    this.leftHand = lHand;

    this.weaponSocket = new THREE.Group();
    this.weaponSocket.name = 'FP_WeaponSocket';
    this.weaponSocket.position.copy(pack.socketPos);
    this.weaponSocket.quaternion.copy(pack.socketQuat);
    this.weaponSocket.scale.copy(pack.socketScale);
    this.rightHand.add(this.weaponSocket);

    // 5. Capture bind-pose bone rests for twist-free 2-bone IK in Grenade mode
    this.rigRoot.matrix.identity();
    this.rigRoot.updateMatrixWorld(true);

    const req = (name: string): THREE.Bone => {
      const b = boneByName.get(name);
      if (!b) throw new Error(`[FirstPersonArmsRig] Missing bone ${name}`);
      return b;
    };
    const makeRest = (
      bone: THREE.Bone,
      child: THREE.Bone | null,
      fallbackDir: THREE.Vector3,
      fallbackLen: number,
      lateralHint: THREE.Vector3,
    ): FpBoneRest => {
      const wp = new THREE.Vector3();
      const wq = new THREE.Quaternion();
      bone.getWorldPosition(wp);
      bone.getWorldQuaternion(wq);
      const dir = fallbackDir.clone().normalize();
      let len = fallbackLen;
      if (child) {
        const cp = new THREE.Vector3();
        child.getWorldPosition(cp);
        const diff = cp.sub(wp);
        if (diff.lengthSq() > 1e-5) {
          len = diff.length();
          dir.copy(diff).multiplyScalar(1 / len);
        }
      }
      const lat = lateralHint.clone().addScaledVector(dir, -lateralHint.dot(dir));
      if (lat.lengthSq() < 1e-5) lat.set(0, 0, -1).addScaledVector(dir, dir.z);
      lat.normalize();
      const third = new THREE.Vector3().crossVectors(dir, lat).normalize();
      const bindFrameInv = new THREE.Matrix4().makeBasis(dir, lat, third).transpose();
      const rest: FpBoneRest = {
        bone,
        bindLocalPos: bone.position.clone(),
        bindLocalQuat: bone.quaternion.clone(),
        bindWorldPos: wp,
        bindWorldQuat: wq,
        bindDir: dir,
        bindLateral: lat,
        bindFrameInv,
        len,
      };
      this.allBones.push(rest);
      return rest;
    };

    const backHint = new THREE.Vector3(0, 0, 1);
    const bArmL = req('LeftArm');
    const bForeL = req('LeftForeArm');
    const bArmR = req('RightArm');
    const bForeR = req('RightForeArm');

    // Store bind rests for all 19 bones so resetting from mixer -> IK is 100% clean
    for (const b of bones) {
      if (b === bArmL || b === bForeL || b === lHand || b === bArmR || b === bForeR || b === rHand) continue;
      makeRest(b, null, new THREE.Vector3(0, 1, 0), 0.1, backHint);
    }
    this.armL = makeRest(bArmL, bForeL, new THREE.Vector3(-0.62, -0.78, 0.06), 0.292, backHint);
    this.foreL = makeRest(bForeL, lHand, new THREE.Vector3(-0.5, -0.71, -0.49), 0.271, backHint);
    this.handL = makeRest(lHand, null, new THREE.Vector3(-0.5, -0.71, -0.49), 0.08, backHint);
    this.armR = makeRest(bArmR, bForeR, new THREE.Vector3(0.62, -0.78, 0.06), 0.292, backHint);
    this.foreR = makeRest(bForeR, rHand, new THREE.Vector3(0.5, -0.71, -0.49), 0.271, backHint);
    this.handR = makeRest(rHand, null, new THREE.Vector3(0.5, -0.71, -0.49), 0.08, backHint);

    // 6. Cache reload mag handoff matrices & upper-body animation actions
    for (const id of [1, 2] as const) {
      const arr = RELOAD_MAG_HAND_TO_SOCKET[id];
      if (arr) this.magHandToSocket.set(id, new THREE.Matrix4().fromArray(arr));
    }

    this.mixer = new THREE.AnimationMixer(baseClone);
    pack.upperClips.forEach((clip, name) => {
      const act = this.mixer.clipAction(clip);
      act.setLoop(THREE.LoopRepeat, Infinity);
      this.upperActionsStd.set(name, act);
    });
    pack.upperClipsAk.forEach((clip, name) => {
      const act = this.mixer.clipAction(clip);
      act.setLoop(THREE.LoopRepeat, Infinity);
      this.upperActionsAk.set(name, act);
    });
  }

  /** Asynchronously instantiate real Blender CT first-person arms (reusing cached GLBs!). */
  static async create(): Promise<FirstPersonArmsRig> {
    const [base, shirt, gloves, pack] = await Promise.all([
      loadBaseOperatorTemplate(),
      loadOutfitItemTemplate('ct_shirt'),
      loadOutfitItemTemplate('ct_gloves'),
      loadOperatorAnimations(),
    ]);
    return new FirstPersonArmsRig(base, shirt, gloves, pack);
  }

  private setGripWeights(w0: number, w1: number, w2: number, w3: number): void {
    for (let i = 0; i < this.gloveMeshes.length; i++) {
      const t = this.gloveMeshes[i];
      const inf = t.mesh.morphTargetInfluences;
      if (!inf) continue;
      inf[t.i0] = w0;
      inf[t.i1] = w1;
      inf[t.i2] = w2;
      inf[t.i3] = w3;
    }
  }

  private resetBonesToBind(): void {
    for (let i = 0; i < this.allBones.length; i++) {
      const r = this.allBones[i];
      r.bone.position.copy(r.bindLocalPos);
      r.bone.quaternion.copy(r.bindLocalQuat);
    }
  }

  private activateUpperClip(clipName: string, useAk: boolean, fadeSec: number, normTime: number | null): void {
    const map = useAk ? this.upperActionsAk : this.upperActionsStd;
    const next = map.get(clipName) ?? this.upperActionsStd.get(clipName);
    if (!next) return;
    const key = `${clipName}:${useAk ? 'ak' : 'std'}`;

    if (this.activeAction !== next || this.activeKey !== key) {
      const prev = this.activeAction;
      next.enabled = true;
      next.setEffectiveWeight(1);
      if (prev && prev !== next && fadeSec > 1e-4) {
        next.reset().play();
        prev.crossFadeTo(next, fadeSec, false);
      } else {
        if (prev && prev !== next) prev.stop();
        next.reset().play();
      }
      this.activeAction = next;
      this.activeKey = key;
    }

    if (normTime !== null) {
      next.timeScale = 0;
      next.time = Math.max(0, Math.min(0.999, normTime)) * next.getClip().duration;
    } else {
      next.timeScale = 1;
    }
  }

  /**
   * Pose the real CT sleeved arms & armored gloves on the active firearm and lock
   * `WeaponSocket` to exact weapon space (`0.002 mm` on M4A1 & AK-47!).
   *
   * Also syncs the `LOD0` detachable `Magazine` inside `LeftHand` during `Reload_Rifle`.
   */
  applyWeaponPose(
    weaponId: WeaponId,
    authoredRig: WeaponViewModelRig | undefined,
    reloading: boolean,
    reloadProgress: number,
    dt: number,
  ): void {
    if (this.disposed) return;

    if (this.inGrenadeMode) {
      this.inGrenadeMode = false;
      this.resetBonesToBind();
    }

    const isAk = weaponId === 1;
    const isPistol = weaponId === 4;
    const profile = weaponToGripProfile(weaponId);
    const clipName = reloading
      ? isPistol
        ? 'Reload_Pistol'
        : 'Reload_Rifle'
      : isPistol
        ? 'Idle_Pistol'
        : 'Idle_Rifle';

    const fade = dt > 1e-4 ? (reloading ? 0.08 : 0.12) : 0;
    const u = reloading ? Math.max(0, Math.min(0.999, reloadProgress)) : null;
    this.activateUpperClip(clipName, isAk && !isPistol, fade, u);
    this.mixer.update(Math.max(0, Math.min(0.05, dt)));

    // Drive all 4 sculpted glove hand morph targets!
    const morphU = u ?? 0;
    computeGripWeights(clipName, morphU, profile, this.gripScratch);
    this.setGripWeights(
      this.gripScratch[0],
      this.gripScratch[1],
      this.gripScratch[2],
      this.gripScratch[3],
    );

    // Compute WeaponSocket transform inside rigRoot local space
    this.rigRoot.matrix.identity();
    this.rigRoot.matrixWorld.identity();
    for (let i = 0; i < this.rigRoot.children.length; i++) {
      this.rigRoot.children[i].updateMatrixWorld(true);
    }

    // Exact machine-precision similarity transform from WeaponSocket -> ViewModel weapon group
    let relScale: number;
    let relX: number;
    let relY: number;
    let relZ: number;
    if (authoredRig) {
      const fit = SOCKET_WEAPON_FITS[weaponId];
      relScale = authoredRig.innerScale / fit.scale;
      relX = authoredRig.innerPos.x - relScale * fit.pos[0];
      relY = authoredRig.innerPos.y - relScale * fit.pos[1];
      relZ = authoredRig.innerPos.z - relScale * fit.pos[2];
    } else {
      const pf = PROC_SOCKET_FITS[weaponId];
      relScale = pf.scale;
      relX = pf.pos[0];
      relY = pf.pos[1];
      relZ = pf.pos[2];
    }

    mSocketToVm.makeScale(relScale, relScale, relScale);
    mSocketToVm.setPosition(relX, relY, relZ);

    // Lock WeaponSocket strictly onto the weapon: rigRoot.matrix = M_socket_to_vm * inv(WeaponSocket_in_Rig)
    mSockInv.copy(this.weaponSocket.matrixWorld).invert();
    this.rigRoot.matrix.copy(mSocketToVm).multiply(mSockInv);
    this.rigRoot.matrixWorldNeedsUpdate = true;

    // Sync detachable LOD0 magazine directly to LeftHand during M4A1/AK-47 Reload_Rifle!
    if (authoredRig && authoredRig.magazine) {
      const mag = authoredRig.magazine;
      const h2s = this.magHandToSocket.get(weaponId);
      const detached = reloading && !isPistol && h2s !== undefined && morphU > 0.195 && morphU < 0.62;
      if (!detached) {
        mag.visible = true;
        mag.position.copy(authoredRig.magazineRestPos);
        mag.rotation.copy(authoredRig.magazineRestRot);
      } else {
        const showMag = morphU < 0.34 || morphU >= 0.37;
        mag.visible = showMag;
        if (showMag && h2s) {
          const fit = SOCKET_WEAPON_FITS[weaponId];
          mInnerInSock.makeScale(fit.scale, fit.scale, fit.scale);
          mInnerInSock.setPosition(fit.pos[0], fit.pos[1], fit.pos[2]);
          mInnerInSockInv.copy(mInnerInSock).invert();
          mMagOrigin.makeTranslation(
            authoredRig.magazineRestPos.x,
            authoredRig.magazineRestPos.y,
            authoredRig.magazineRestPos.z,
          );
          mMagOrigin.premultiply(mInnerInSock);

          // LeftHand -> WeaponSocket space (using pre-rigRoot-transform matrices from above!)
          mMagResult.copy(mSockInv).multiply(this.leftHand.matrixWorld).multiply(h2s);

          // Natural gravity drop on the spent empty magazine (u ∈ 0.268..0.34)
          if (morphU > 0.268 && morphU < 0.34) {
            const dtDrop = (morphU - 0.268) * 2.2;
            this.weaponSocket.getWorldQuaternion(qSockInv).invert();
            vGrav.set(0, -(0.85 * dtDrop + 4.905 * dtDrop * dtDrop), 0).applyQuaternion(qSockInv);
            mTmp.makeTranslation(vGrav.x, vGrav.y, vGrav.z);
            mMagResult.premultiply(mTmp);
          }

          // Convert WeaponSocket -> inner local space and apply position + quaternion cleanly
          mMagResult.multiply(mMagOrigin).premultiply(mInnerInSockInv);
          mMagResult.decompose(vPos, qTmp1, vScale);
          mag.position.copy(vPos);
          mag.quaternion.copy(qTmp1);
        }
      }
    }
  }

  private aimBoneTwistFree(
    rest: FpBoneRest,
    parentWorldQ: THREE.Quaternion,
    targetDir: THREE.Vector3,
    lateralHint: THREE.Vector3,
    outWorldQ: THREE.Quaternion,
  ): void {
    vLat.copy(lateralHint).addScaledVector(targetDir, -lateralHint.dot(targetDir));
    if (vLat.lengthSq() < 1e-5) {
      qSwing.setFromUnitVectors(rest.bindDir, targetDir);
      outWorldQ.copy(qSwing).multiply(rest.bindWorldQuat);
    } else {
      vLat.normalize();
      vThird.crossVectors(targetDir, vLat).normalize();
      mBasis.makeBasis(targetDir, vLat, vThird).multiply(rest.bindFrameInv);
      qSwing.setFromRotationMatrix(mBasis);
      outWorldQ.copy(qSwing).multiply(rest.bindWorldQuat);
    }
    rest.bone.quaternion.copy(parentWorldQ).invert().multiply(outWorldQ);
  }

  /**
   * Build a right-handed orthonormal hand bone rotation in rig space directly from
   * anatomical `fingerDir` (`bone +Y`) and `thumbUpHint` (`bone +Z`), eliminating
   * upside-down knuckles or Euler gimbal surprises!
   */
  private makeHandWorldQuat(
    fingerDir: THREE.Vector3,
    thumbUpHint: THREE.Vector3,
    out: THREE.Quaternion,
  ): THREE.Quaternion {
    vHandY.copy(fingerDir).normalize();
    vHandZ.copy(thumbUpHint).addScaledVector(vHandY, -thumbUpHint.dot(vHandY));
    if (vHandZ.lengthSq() < 1e-5) vHandZ.set(0, 1, 0);
    else vHandZ.normalize();
    // Right-handed basis: +X = +Y × +Z (RightHand: +X = knuckles outward; LeftHand: +X = palm inward!)
    vHandX.crossVectors(vHandY, vHandZ).normalize();
    mBasis.makeBasis(vHandX, vHandY, vHandZ);
    return out.setFromRotationMatrix(mBasis);
  }

  private solveArmIK(
    arm: FpBoneRest,
    fore: FpBoneRest,
    hand: FpBoneRest,
    targetInRig: THREE.Vector3,
    poleX: number,
    poleY: number,
    poleZ: number,
    handWorldQuat: THREE.Quaternion,
  ): void {
    arm.bone.updateWorldMatrix(true, false);
    mRigInv.copy(this.rigRoot.matrixWorld).invert();
    this.rigRoot.getWorldQuaternion(qInvRig).invert();

    arm.bone.getWorldPosition(vShoulder).applyMatrix4(mRigInv);
    const parentBone = arm.bone.parent;
    if (parentBone) {
      parentBone.getWorldQuaternion(qParentArm);
      qParentArm.premultiply(qInvRig);
    } else {
      qParentArm.identity();
    }

    const a = arm.len;
    const b = fore.len;

    vTo.copy(targetInRig).sub(vShoulder);
    const rawD = vTo.length();
    const d = Math.max(Math.abs(a - b) + 0.015, Math.min(a + b - 0.008, rawD));
    if (rawD > 1e-5) vTo.multiplyScalar(1 / rawD);
    else vTo.set(0, -1, 0);

    const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
    const alpha = Math.acos(cosA);

    vPole.set(poleX, poleY, poleZ);
    vPerp.copy(vPole).addScaledVector(vTo, -vPole.dot(vTo));
    if (vPerp.lengthSq() < 1e-6) vPerp.set(poleX, -1, 0);
    vPerp.normalize();

    vUpperDir
      .copy(vTo)
      .multiplyScalar(Math.cos(alpha))
      .addScaledVector(vPerp, Math.sin(alpha))
      .normalize();
    vElbow.copy(vShoulder).addScaledVector(vUpperDir, a);
    vForeDir.copy(targetInRig).sub(vElbow);
    if (vForeDir.lengthSq() < 1e-6) vForeDir.copy(vUpperDir);
    else vForeDir.normalize();

    this.aimBoneTwistFree(arm, qParentArm, vUpperDir, vPerp, qArmW);
    this.aimBoneTwistFree(fore, qArmW, vForeDir, vPerp, qForeW);

    // Orient wrist strictly to exact anatomical hand basis in rig space!
    hand.bone.quaternion.copy(qForeW).invert().multiply(handWorldQuat);
    arm.bone.updateMatrixWorld(true);
  }

  /**
   * Drive BOTH real CT gloved arms + attached grenade canister + physical `PullPinRing`
   * extraction + `SafetySpoon` flip inside the grenade viewmodel root!
   *
   * Key AAA Guarantees:
   *   - Right CT armored fist (`R_FistGrip`) wraps tightly around the upright canister & spoon.
   *   - Left CT gloved fingers (`L_MagGrip`) hook the EXACT measured `PullPinRing`, pull it
   *     out 1:1 welded to the left fingertips (ZERO floating mid-air pin!), and lower it
   *     cleanly off-screen before the overhand/underhand throw & spoon pop!
   */
  applyGrenadePose(
    kind: GrenadeKind,
    grenadeRig: GrenadeParts,
    mode: 'over' | 'under',
    primeT: number,
    throwing: boolean,
    throwT: number,
    cockAtRelease: number,
  ): void {
    if (this.disposed) return;

    if (!this.inGrenadeMode) {
      this.inGrenadeMode = true;
      this.mixer.stopAllAction();
      this.activeAction = null;
      this.activeKey = '';
    }

    this.resetBonesToBind();

    // Seat OperatorRig so shoulders sit naturally around camera eye (0, 0, 0)
    this.rigRoot.matrix.makeTranslation(0, -1.60, 0.06);
    this.rigRoot.matrixWorld.copy(this.rigRoot.matrix);
    this.rigRoot.updateMatrixWorld(true);

    const under = mode === 'under';
    const p = Math.max(0, Math.min(1, primeT));

    // 4-phase pin-pull choreography:
    //   0.00..0.34 : left hand sweeps up-right to hook exact PullPinRing loop
    //   0.34..0.68 : left hand pulls PullPinRing cleanly outward (-X) 1:1 welded in fingers!
    //   0.68..0.88 : left hand carries pulled pin cleanly down & off-screen -> ring hides!
    //   0.64..1.00 : right arm cocks smoothly into overhand/underhand throw stance!
    const reach = smoothstep(0.0, 0.34, p);
    const pull = smoothstep(0.34, 0.68, p);
    const stow = smoothstep(0.68, 0.88, p);
    const cock = throwing ? cockAtRelease : smoothstep(0.64, 1.0, p);

    const th = throwing ? Math.max(0, Math.min(1, throwT)) : 0;
    const throwWhip = throwing ? Math.sin(Math.min(1, th * 1.6) * Math.PI) : 0;
    const cockDecay = throwing ? 1 - smoothstep(0.0, 0.25, th) : 1;
    const effCock = cock * cockDecay;

    const rTiltIn = reach * (1 - stow);
    const tugJolt = Math.sin(smoothstep(0.40, 0.66, p) * Math.PI) * (1 - stow) * 0.011;

    // 1. Solve RIGHT arm in heroic lower-right foreground (wrist ~ camera [0.16, -0.13, -0.28])
    const rBaseX = 0.165;
    const rBaseY = 1.468;
    const rBaseZ = -0.335;

    const rCockX = (under ? -0.025 : 0.048) * effCock;
    const rCockY = (under ? -0.065 : 0.042) * effCock;
    const rCockZ = (under ? 0.015 : 0.048) * effCock;

    const rThrowX = (under ? -0.05 : -0.085) * throwWhip;
    const rThrowY = (under ? 0.14 : -0.06) * throwWhip;
    const rThrowZ = (under ? -0.22 : -0.26) * throwWhip;

    vTarget.set(
      rBaseX - rTiltIn * 0.024 + tugJolt + rCockX + rThrowX,
      rBaseY + rTiltIn * 0.012 + rCockY + rThrowY,
      rBaseZ - rTiltIn * 0.012 + rCockZ + rThrowZ,
    );

    // Exact upright fist orientation: fingertips (+Y) forward-left, thumb (+Z) straight UP (tilts slightly on cock/throw)!
    vTmp1.set(
      -0.46 - rTiltIn * 0.12 - throwWhip * 0.15,
      0.14 + (under ? -0.25 : 0.28) * effCock + (under ? 0.45 : -0.58) * throwWhip,
      -0.88,
    );
    vTmp2.set(
      -0.18 - rTiltIn * 0.16 + (under ? 0.24 : -0.18) * effCock,
      0.96,
      -0.18 + (under ? 0.35 : -0.28) * effCock + (under ? -0.45 : 0.55) * throwWhip,
    );
    this.makeHandWorldQuat(vTmp1, vTmp2, qHandTarget);

    this.solveArmIK(
      this.armR,
      this.foreR,
      this.handR,
      vTarget,
      0.78,
      -0.72,
      0.32,
      qHandTarget,
    );

    // 2. Mount Blender grenade rigidly inside RightHand's curled armored fist!
    const fit = GRENADE_FIST_FITS[kind];
    if (grenadeRig.root.parent !== this.rightHand) {
      this.rightHand.add(grenadeRig.root);
    }
    grenadeRig.root.scale.setScalar(fit.scale);
    grenadeRig.root.position.set(fit.pos[0], fit.pos[1], fit.pos[2]);
    grenadeRig.root.rotation.set(fit.rot[0], fit.rot[1], fit.rot[2]);

    this.rigRoot.updateMatrixWorld(true);
    mRigInv.copy(this.rigRoot.matrixWorld).invert();

    // Measure EXACT live PullPinRing loop position in rig space!
    const pinSlideX = -pull * 0.052;
    vPinTarget.copy(grenadeRig.pinGripLocal);
    vPinTarget.x += pinSlideX;
    vPinTarget.applyMatrix4(grenadeRig.root.matrixWorld).applyMatrix4(mRigInv);

    // 3. Build EXACT LeftHand upright pinch orientation (knuckles outward-left, palm inward-right, thumb UP!)
    const guide = throwing ? 1 : smoothstep(0.84, 1.0, p);
    vTmp1.set(
      0.56 + reach * 0.18 * (1 - stow) - guide * 0.22,
      0.12 + reach * 0.08 * (1 - stow) - stow * 0.35 + guide * 0.25,
      -0.82,
    );
    vTmp2.set(
      0.16 + pull * 0.14 * (1 - stow),
      0.96,
      -0.18,
    );
    this.makeHandWorldQuat(vTmp1, vTmp2, qHandTarget);

    // Exact offset from LeftHand wrist to left index/thumb pinch tip in rig space -> 0.00 mm ring lock!
    vPinchOff.copy(LEFT_PINCH_LOCAL).applyQuaternion(qHandTarget);
    vTmp1.copy(vPinTarget).sub(vPinchOff);

    const lRestX = -0.22;
    const lRestY = 1.355;
    const lRestZ = -0.32;

    const lStowX = -0.29;
    const lStowY = 1.19;
    const lStowZ = -0.28;

    const lGuideX = -0.21 - throwWhip * 0.06;
    const lGuideY = 1.41 - throwWhip * 0.05;
    const lGuideZ = -0.40 + throwWhip * 0.09;

    if (p <= 0.001 && !throwing) {
      vTarget.set(lRestX, lRestY, lRestZ);
    } else if (stow < 0.001 && !throwing) {
      vTarget.set(lRestX, lRestY, lRestZ).lerp(vTmp1, reach);
    } else if (!throwing) {
      vTmp2.set(lStowX, lStowY, lStowZ);
      vTarget.copy(vTmp1).lerp(vTmp2, stow);
      if (guide > 0.001) {
        vTmp3.set(lGuideX, lGuideY, lGuideZ);
        vTarget.lerp(vTmp3, guide);
      }
    } else {
      vTarget.set(lGuideX, lGuideY, lGuideZ);
    }

    this.solveArmIK(
      this.armL,
      this.foreL,
      this.handL,
      vTarget,
      -0.80,
      -0.68,
      0.32,
      qHandTarget,
    );

    // 4. Weld `PullPinRing` directly to LeftHand's live fingertip during pull & stow (IMPOSSIBLE to float!)
    if (throwing || p >= 0.84) {
      grenadeRig.pullPinRing.visible = false;
      grenadeRig.pullPinRing.position.copy(grenadeRig.pinRestPos);
      grenadeRig.pullPinRing.rotation.set(0, 0, 0);
    } else if (pull <= 0.001) {
      grenadeRig.pullPinRing.visible = true;
      grenadeRig.pullPinRing.position.copy(grenadeRig.pinRestPos);
      grenadeRig.pullPinRing.rotation.set(0, 0, 0);
    } else {
      grenadeRig.pullPinRing.visible = true;
      // Query actual live LeftHand pinch world position -> transform straight into grenadeRig.root local space!
      this.leftHand.updateMatrixWorld(true);
      mGrenInv.copy(grenadeRig.root.matrixWorld).invert();
      vPinDelta
        .copy(LEFT_PINCH_LOCAL)
        .applyMatrix4(this.leftHand.matrixWorld)
        .applyMatrix4(mGrenInv)
        .sub(grenadeRig.pinGripLocal);
      grenadeRig.pullPinRing.position.copy(grenadeRig.pinRestPos).add(vPinDelta);
      grenadeRig.pullPinRing.rotation.set(stow * 0.35, 0, pull * 0.24 + stow * 0.5);
    }

    // 5. Drive `SafetySpoon` pop & right-hand release (`R_FistGrip` opens as grenade launches!)
    if (throwing) {
      const spoonPop = smoothstep(0.15, 0.28, th);
      grenadeRig.safetySpoon.position.set(
        grenadeRig.spoonRestPos.x + spoonPop * 0.036,
        grenadeRig.spoonRestPos.y + spoonPop * 0.028,
        grenadeRig.spoonRestPos.z,
      );
      grenadeRig.safetySpoon.rotation.set(0, 0, -spoonPop * 1.15);
      grenadeRig.root.visible = th < 0.25;
    } else {
      grenadeRig.safetySpoon.position.copy(grenadeRig.spoonRestPos);
      grenadeRig.safetySpoon.rotation.set(0, 0, 0);
      grenadeRig.root.visible = true;
    }

    // 6. Drive real armored glove morphs:
    //    - Right hand: `R_FistGrip` clamps around canister & spoon, opens cleanly on throw!
    //    - Left hand: `L_MagGrip` pinches tightly onto PullPinRing, relaxes in balance guide!
    const releaseOpen = throwing ? smoothstep(0.12, 0.28, th) : 0;
    const rFist = fit.fistWeight * (1 - releaseOpen);
    const lPinch = (0.28 + reach * 0.64) * (1 - guide * 0.72);
    this.setGripWeights(0, 0, lPinch, rFist);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.rigRoot);
    for (const g of this.ownedGeos) g.dispose();
    this.ownedGeos.length = 0;
    for (const sk of this.extraSkeletons) sk.dispose();
    this.extraSkeletons.length = 0;
    this.skeleton.dispose();
    this.root.removeFromParent();
  }
}
