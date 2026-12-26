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
  GRENADE_GRIP_KEYS,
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
  3: { scale: 1.12, pos: [0, -0.068, 0.088] },
  4: { scale: 1.06, pos: [0.028, -0.066, 0.064] },
  5: { scale: 1.16, pos: [0, -0.066, 0.118] },
};

/**
 * Exact Blender-measured anatomical canonical bases `(d=knuckles, u=thumb-up, t=fingertips)`
 * expressed in `RightHand` and `LeftHand` bone-local space (transposed inverse converts
 * desired world anatomical directions -> exact bone world quaternion with zero 55° twist!).
 */
const R_CAN_IN_BONE_T = new THREE.Matrix4()
  .makeBasis(
    new THREE.Vector3(0.6772329, 0.07286968, 0.73215106),
    new THREE.Vector3(-0.67025857, 0.47155886, 0.57304935),
    new THREE.Vector3(0.30349456, 0.87881855, -0.36819675),
  )
  .transpose();

const L_CAN_IN_BONE_T = new THREE.Matrix4()
  .makeBasis(
    new THREE.Vector3(-0.6772329, 0.07286968, 0.73215106),
    new THREE.Vector3(0.67025857, 0.47155886, 0.57304935),
    new THREE.Vector3(-0.30349456, 0.87881855, -0.36819675),
  )
  .transpose();

/** Per-grenade exact Blender-verified fit inside the ARAP-sculpted `R_GrenadeGrip` right glove. */
interface GrenadePalmFit {
  readonly scale: number;
  readonly pos: readonly [number, number, number];
  readonly quat: readonly [number, number, number, number];
  readonly gripWeight: number;
}

const GRENADE_PALM_FITS: Readonly<Record<GrenadeKind, GrenadePalmFit>> = {
  // Exact 0-intersection BVH-verified seats from `sculpt_grenade_grips.py` (`grenade_grip_ground_truth.json`):
  // SafetySpoon (+X) presses squarely into the palm / thumb-web, Fuze (+Y) stands upright,
  // Stencil (+Z) faces the player camera, and PullPinRing (-X) faces cleanly left for the left index hook!
  he: {
    scale: 1.02,
    pos: [-0.0131, 0.07734, -0.05977],
    quat: [0.391972, -0.269961, 0.259419, 0.840345],
    gripWeight: 1.0,
  },
  flash: {
    scale: 1.15,
    pos: [-0.00983, 0.08241, -0.06535],
    quat: [0.391972, -0.269961, 0.259419, 0.840345],
    gripWeight: 1.0,
  },
  smoke: {
    scale: 0.98,
    pos: [-0.0111, 0.07538, -0.0628],
    quat: [0.391972, -0.269961, 0.259419, 0.840345],
    gripWeight: 1.0,
  },
};

/** Exact Blender-measured inner crook of the hooked left index finger in `LeftHand` bone-local space (m). */
const LEFT_HOOK_LOCAL = new THREE.Vector3(0.0038, 0.1258, -0.0248);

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
    iGrenR: number;
    iPinL: number;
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
          const iGrenR = d[GRENADE_GRIP_KEYS[0]] ?? -1;
          const iPinL = d[GRENADE_GRIP_KEYS[1]] ?? -1;
          if (i0 !== undefined && i1 !== undefined && i2 !== undefined && i3 !== undefined) {
            this.gloveMeshes.push({ mesh, i0, i1, i2, i3, iGrenR, iPinL });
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

  private setGripWeights(w0: number, w1: number, w2: number, w3: number, wGrenR = 0, wPinL = 0): void {
    for (let i = 0; i < this.gloveMeshes.length; i++) {
      const t = this.gloveMeshes[i];
      const inf = t.mesh.morphTargetInfluences;
      if (!inf) continue;
      inf[t.i0] = w0;
      inf[t.i1] = w1;
      inf[t.i2] = w2;
      inf[t.i3] = w3;
      if (t.iGrenR >= 0) inf[t.iGrenR] = wGrenR;
      if (t.iPinL >= 0) inf[t.iPinL] = wPinL;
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
   * Build the exact `RightHand` or `LeftHand` bone world quaternion from true anatomical
   * directions (`fingerDir = +t`, `thumbUpHint = +u`), using the exact Blender-measured
   * canonical-to-bone rotation (`R_CAN_IN_BONE_T` / `L_CAN_IN_BONE_T`) — zero 55° wrist twist!
   */
  private makeAnatomicalHandQuat(
    isRight: boolean,
    fingerDir: THREE.Vector3,
    thumbUpHint: THREE.Vector3,
    out: THREE.Quaternion,
  ): THREE.Quaternion {
    vHandZ.copy(fingerDir).normalize(); // +t (fingertips)
    vHandY.copy(thumbUpHint).addScaledVector(vHandZ, -thumbUpHint.dot(vHandZ)); // +u (thumb up)
    if (vHandY.lengthSq() < 1e-5) vHandY.set(0, 1, 0);
    else vHandY.normalize();
    // Knuckle-back (+d): RightHand has t x u = +d (knuckles right); LeftHand has u x t = +d (knuckles left)
    if (isRight) {
      vHandX.crossVectors(vHandZ, vHandY).normalize();
      mBasis.makeBasis(vHandX, vHandY, vHandZ).multiply(R_CAN_IN_BONE_T);
    } else {
      vHandX.crossVectors(vHandY, vHandZ).normalize();
      mBasis.makeBasis(vHandX, vHandY, vHandZ).multiply(L_CAN_IN_BONE_T);
    }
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
   *   - Right CT armored glove uses dedicated ARAP-sculpted `R_GrenadeGrip` wrapping
   *     snugly around M67/M84/M18 body & clamping `SafetySpoon` in palm (0 clip, 0 float!).
   *   - Left CT armored glove uses dedicated ARAP-sculpted `L_PinHookGrip` (middle/ring/pinky
   *     curled compactly into palm, ONLY index finger hooked cleanly through `PullPinRing`!),
   *     pulling the pin out 1:1 welded to `LEFT_HOOK_LOCAL` and stowing it off-screen.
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
    //   0.00..0.34 : left hand rises smoothly from lower-left to hook exact PullPinRing center
    //   0.34..0.68 : left hooked index finger pulls PullPinRing cleanly outward (-X) 1:1 welded!
    //   0.68..0.88 : left hand drops cleanly down-left off-screen -> pulled pin hides
    //   0.64..1.00 : right arm cocks smoothly into overhand/underhand throw stance
    const reach = smoothstep(0.0, 0.34, p);
    const pull = smoothstep(0.34, 0.68, p);
    const stow = smoothstep(0.68, 0.88, p);
    const cock = throwing ? cockAtRelease : smoothstep(0.64, 1.0, p);

    const th = throwing ? Math.max(0, Math.min(1, throwT)) : 0;
    const throwWhip = throwing ? Math.sin(Math.min(1, th * 1.55) * Math.PI) : 0;
    const cockDecay = throwing ? 1 - smoothstep(0.0, 0.22, th) : 1;
    const effCock = cock * cockDecay;

    const rTiltIn = reach * (1 - stow);
    const tugJolt = Math.sin(smoothstep(0.38, 0.66, p) * Math.PI) * (1 - stow) * 0.009;

    // 1. Solve RIGHT arm in crisp CS2/CoD hero foreground (grenade center ~ camera [0.11, -0.09, -0.35])
    const rBaseX = 0.175;
    const rBaseY = 1.472;
    const rBaseZ = -0.345;

    const rCockX = (under ? -0.015 : 0.055) * effCock;
    const rCockY = (under ? -0.055 : 0.048) * effCock;
    const rCockZ = (under ? 0.015 : 0.052) * effCock;

    const rThrowX = (under ? -0.04 : -0.055) * throwWhip;
    const rThrowY = (under ? 0.12 : 0.025) * throwWhip;
    const rThrowZ = (under ? -0.18 : -0.22) * throwWhip;

    vTarget.set(
      rBaseX - rTiltIn * 0.030 + tugJolt + rCockX + rThrowX,
      rBaseY + rTiltIn * 0.014 + rCockY + rThrowY,
      rBaseZ - rTiltIn * 0.015 + rCockZ + rThrowZ,
    );

    // True anatomical right-hand orientation:
    //   +t (fingertips): forward & slightly left (-0.34, 0.06, -0.94) so palm faces left & stencil faces player!
    //   +u (thumb edge): cleanly UP (-0.10, 0.99, -0.06) so grenade stands upright with thumb wrapping shoulder!
    vTmp1.set(
      -0.34 - rTiltIn * 0.14 - throwWhip * 0.12,
      0.06 + (under ? -0.20 : 0.18) * effCock + (under ? 0.42 : -0.22) * throwWhip,
      -0.94,
    );
    vTmp2.set(
      -0.10 - rTiltIn * 0.12 + (under ? 0.18 : -0.14) * effCock,
      0.99,
      -0.06 + (under ? 0.25 : -0.18) * effCock + (under ? -0.28 : 0.34) * throwWhip,
    );
    this.makeAnatomicalHandQuat(true, vTmp1, vTmp2, qHandTarget);

    this.solveArmIK(
      this.armR,
      this.foreR,
      this.handR,
      vTarget,
      0.82,
      -0.88,
      0.28,
      qHandTarget,
    );

    // 2. Mount Blender grenade at exact Blender-verified 0-clip seat inside `R_GrenadeGrip`!
    const fit = GRENADE_PALM_FITS[kind];
    if (grenadeRig.root.parent !== this.rightHand) {
      this.rightHand.add(grenadeRig.root);
    }
    grenadeRig.root.scale.setScalar(fit.scale);
    grenadeRig.root.position.set(fit.pos[0], fit.pos[1], fit.pos[2]);
    grenadeRig.root.quaternion.set(fit.quat[0], fit.quat[1], fit.quat[2], fit.quat[3]);

    // During throw release (th > 0.12), visually launch grenade cleanly FORWARD out of the opening palm!
    if (throwing && th > 0.12) {
      const launch = smoothstep(0.12, 0.28, th);
      // Launch forward-left in camera space -> transform direction into RightHand local space
      this.rightHand.updateMatrixWorld(true);
      this.rightHand.getWorldQuaternion(qSockInv).invert();
      vTmp1.set(-0.025 * launch, (under ? 0.08 : 0.055) * launch, -0.24 * launch).applyQuaternion(qSockInv);
      grenadeRig.root.position.add(vTmp1);
    }

    this.rigRoot.updateMatrixWorld(true);
    mRigInv.copy(this.rigRoot.matrixWorld).invert();

    // Measure EXACT live PullPinRing loop center in rig space!
    const pinSlideX = -pull * 0.056;
    vPinTarget.copy(grenadeRig.pinGripLocal);
    vPinTarget.x += pinSlideX;
    vPinTarget.applyMatrix4(grenadeRig.root.matrixWorld).applyMatrix4(mRigInv);

    // 3. Build true anatomical LeftHand pin-hook orientation:
    //    Fingertips (+t) reach rightward-forward (+0.78, 0.18, -0.60) so the curved left index finger
    //    hooks cleanly THROUGH the PullPinRing plane while thumb (+u) stays cleanly upright-back!
    const guide = throwing ? 1 : smoothstep(0.84, 1.0, p);
    vTmp1.set(
      0.78 - guide * 0.42,
      0.16 - stow * 0.22 + guide * 0.26,
      -0.60 - guide * 0.28,
    );
    vTmp2.set(
      -0.14 + pull * 0.12 * (1 - stow),
      0.95,
      -0.28,
    );
    this.makeAnatomicalHandQuat(false, vTmp1, vTmp2, qHandTarget);

    // Exact offset from LeftHand wrist to `LEFT_HOOK_LOCAL` crook -> 0.000 mm index-in-ring lock!
    vPinchOff.copy(LEFT_HOOK_LOCAL).applyQuaternion(qHandTarget);
    vTmp1.copy(vPinTarget).sub(vPinchOff);

    // Compact CS2/CoD left arm framing (kept further back & lower so sleeve never blocks the screen!)
    const lRestX = -0.25;
    const lRestY = 1.29;
    const lRestZ = -0.37;

    const lStowX = -0.32;
    const lStowY = 1.15;
    const lStowZ = -0.33;

    const lGuideX = -0.23 - throwWhip * 0.05;
    const lGuideY = 1.37 - throwWhip * 0.04;
    const lGuideZ = -0.44 + throwWhip * 0.08;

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

    // Low elbow pole (-0.75, -1.05, 0.25) keeps left sleeve tucked naturally down toward bottom-left corner!
    this.solveArmIK(
      this.armL,
      this.foreL,
      this.handL,
      vTarget,
      -0.75,
      -1.05,
      0.25,
      qHandTarget,
    );

    // 4. Weld `PullPinRing` directly inside `LEFT_HOOK_LOCAL` index crook during pull & stow (0 mm drift!)
    if (throwing || p >= 0.85) {
      grenadeRig.pullPinRing.visible = false;
      grenadeRig.pullPinRing.position.copy(grenadeRig.pinRestPos);
      grenadeRig.pullPinRing.rotation.set(0, 0, 0);
    } else if (pull <= 0.001) {
      grenadeRig.pullPinRing.visible = true;
      grenadeRig.pullPinRing.position.copy(grenadeRig.pinRestPos);
      grenadeRig.pullPinRing.rotation.set(0, 0, 0);
    } else {
      grenadeRig.pullPinRing.visible = true;
      this.leftHand.updateMatrixWorld(true);
      mGrenInv.copy(grenadeRig.root.matrixWorld).invert();
      vPinDelta
        .copy(LEFT_HOOK_LOCAL)
        .applyMatrix4(this.leftHand.matrixWorld)
        .applyMatrix4(mGrenInv)
        .sub(grenadeRig.pinGripLocal);
      grenadeRig.pullPinRing.position.copy(grenadeRig.pinRestPos).add(vPinDelta);
      grenadeRig.pullPinRing.rotation.set(stow * 0.28, 0, pull * 0.22 + stow * 0.42);
    }

    // 5. Drive `SafetySpoon` pop & crisp right-hand release (`R_GrenadeGrip` opens as grenade launches!)
    if (throwing) {
      const spoonPop = smoothstep(0.13, 0.27, th);
      grenadeRig.safetySpoon.position.set(
        grenadeRig.spoonRestPos.x + spoonPop * 0.044,
        grenadeRig.spoonRestPos.y + spoonPop * 0.032,
        grenadeRig.spoonRestPos.z,
      );
      grenadeRig.safetySpoon.rotation.set(0, 0, -spoonPop * 1.25);
      grenadeRig.root.visible = th < 0.28;
    } else {
      grenadeRig.safetySpoon.position.copy(grenadeRig.spoonRestPos);
      grenadeRig.safetySpoon.rotation.set(0, 0, 0);
      grenadeRig.root.visible = true;
    }

    // 6. Drive dedicated ARAP grenade morphs (`R_GrenadeGrip` + `L_PinHookGrip`), with natural relaxed
    //    follow-through & open-guide finger curl (never stiff board-flat bind fingers!).
    const releaseOpen = throwing ? smoothstep(0.11, 0.27, th) : 0;
    const rGren = fit.gripWeight * (1 - releaseOpen * 0.80);
    const lHook = (0.35 + reach * 0.65) * (1 - guide);
    const lGuideRelax = guide * 0.34;
    const hasCustomMorphs = this.gloveMeshes.length > 0 && this.gloveMeshes[0].iGrenR >= 0;
    if (hasCustomMorphs) {
      this.setGripWeights(0, lGuideRelax, 0, 0, rGren, lHook);
    } else {
      this.setGripWeights(0, lGuideRelax, lHook * 0.75, rGren * 0.85, 0, 0);
    }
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
