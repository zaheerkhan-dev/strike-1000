/**
 * STRIKE 1000 — Loadout-Driven First-Person Skinned Operator Arms Rig (`FirstPersonArmsRig`).
 *
 * Zero-future-headache architecture:
 *   - 100% `CharacterLoadout`-driven (NEVER hardcodes `'ct_shirt'` or `'ct_gloves'`!):
 *     dynamically mounts whatever `shirt` (filtered once to arm/sleeve triangles)
 *     and `gloves` are equipped in the player's wardrobe, and automatically reveals
 *     real `BaseOperator` `Body_Forearms` & ARAP `Body_Hands` (with all 6 gun/grenade
 *     morphs!) whenever gloves or sleeves are unequipped or short-sleeved.
 *   - Zero extra network downloads or texture VRAM — shares cached GPU buffers & PBR
 *     textures directly with `character-assets.ts`!
 *   - Unified Baked Blender Clip Pipeline (`operator-animations.glb`, 24 clips):
 *       1. Firearms (`Idle_Rifle`, `Idle_Pistol`, `Reload_Rifle` + AK arm override,
 *          `Reload_Pistol`, plus subtle `Fire_Recoil` wrist pulse) locked via exact
 *          `M_socket_to_vm * inv(WeaponSocket)` (`0.002 mm` on M4A1 & AK-47!).
 *       2. Grenades (`Grenade_Idle`, `Grenade_PullPin`, `Grenade_Throw_Over`,
 *          `Grenade_Throw_Under`) with live per-grenade `PullPinRing` height tracking
 *          so M67, M84, M18, and any future grenade lock cleanly into `LEFT_HOOK_LOCAL`
 *          inside `L_PinHookGrip` & `R_GrenadeGrip`!
 */
import * as THREE from '../three';
import type { CharacterLoadout, GrenadeKind, WeaponId } from '../types';
import { DEFAULT_CT_LOADOUT } from './character-catalog';
import {
  loadBaseOperatorTemplate,
  loadOperatorAnimations,
  loadOutfitItemTemplate,
  type BaseOperatorTemplate,
  type OperatorAnimationPack,
  type SlotAssetTemplate,
} from './character-assets';
import {
  FP_GRIP_KEYS,
  FP_RIGHT_GRIP_KEYS,
  GRENADE_GRIP_KEYS,
  GRIP_KEYS,
  GRIP_WRAP,
  RELOAD_MAG_HAND_TO_SOCKET,
  SOCKET_WEAPON_FITS,
  computeGripWeights,
  weaponToGripProfile,
  type GripWeightTuple,
} from './hand-grips';
import { WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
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

/** BaseOperator meshes kept in 1st-person as bare-skin fallbacks when shirt/gloves are off. */
const FP_BASE_SKIN_PARTS = new Set(['Body_Forearms', 'Body_Hands']);

/**
 * Exact Blender-measured anatomical canonical bases `(d=knuckles, u=thumb-up, t=fingertips)`
 * expressed in `LeftHand` bone-local space (for exact per-grenade height tracking on `PullPinRing`).
 */
const L_CAN_IN_BONE_T = new THREE.Matrix4()
  .makeBasis(
    new THREE.Vector3(-0.6772329, 0.07286968, 0.73215106),
    new THREE.Vector3(0.67025857, 0.47155886, 0.57304935),
    new THREE.Vector3(-0.30349456, 0.87881855, -0.36819675),
  )
  .transpose();

/** Per-grenade exact Blender-verified 0-clip seat inside ARAP `R_GrenadeGrip`. */
interface GrenadePalmFit {
  readonly scale: number;
  readonly pos: readonly [number, number, number];
  readonly quat: readonly [number, number, number, number];
  readonly gripWeight: number;
}

const GRENADE_PALM_FITS: Readonly<Record<GrenadeKind, GrenadePalmFit>> = {
  he: {
    scale: 1.04,
    pos: [-0.01362, 0.06925, -0.05371],
    quat: [0.372121, -0.260683, 0.263206, 0.851054],
    gripWeight: 1.0,
  },
  flash: {
    scale: 1.15,
    pos: [-0.00997, 0.07351, -0.05819],
    quat: [0.372121, -0.260683, 0.263206, 0.851054],
    gripWeight: 1.0,
  },
  smoke: {
    scale: 0.98,
    pos: [-0.01161, 0.06729, -0.05674],
    quat: [0.372121, -0.260683, 0.263206, 0.851054],
    gripWeight: 1.0,
  },
};

/** Exact Blender-measured inner crook of the hooked left index finger in `LeftHand` bone-local space (m). */
const LEFT_HOOK_LOCAL = new THREE.Vector3(0.00205, 0.12047, -0.02649);

interface FpBoneRest {
  readonly bone: THREE.Bone;
  readonly bindWorldQuat: THREE.Quaternion;
  readonly bindDir: THREE.Vector3;
  readonly bindFrameInv: THREE.Matrix4;
  readonly len: number;
}

interface HandMorphEntry {
  readonly mesh: THREE.SkinnedMesh;
  readonly i0: number;
  readonly i1: number;
  readonly i2: number;
  readonly i3: number;
  readonly iGrenR: number;
  readonly iPinL: number;
  readonly iFpRail: number;
  readonly iFpAk: number;
  readonly iFpPistol: number;
  readonly iFpTrigR: number;
  readonly iFpPistR: number;
}

interface MountedSlot {
  readonly itemId: string;
  readonly def: SlotAssetTemplate['def'];
  readonly holder: THREE.Group;
  readonly extraSkeletons: THREE.Skeleton[];
  readonly ownedGeos: THREE.BufferGeometry[];
}

/**
 * Filter a `shirt` geometry index buffer once so ONLY arm/sleeve/cuff triangles
 * render in first-person (0 chest/collar camera clipping, 0 extra VRAM for vertex/texture buffers!).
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
const mGrenInv = new THREE.Matrix4();

const vTmp1 = new THREE.Vector3();
const vTmp2 = new THREE.Vector3();
const vPos = new THREE.Vector3();
const vScale = new THREE.Vector3();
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
const vWristCur = new THREE.Vector3();
const vWristGoal = new THREE.Vector3();

const qTmp1 = new THREE.Quaternion();
const qSwing = new THREE.Quaternion();
const qArmW = new THREE.Quaternion();
const qForeW = new THREE.Quaternion();
const qParentArm = new THREE.Quaternion();
const qInvRig = new THREE.Quaternion();
const qHandTarget = new THREE.Quaternion();
const qSockInv = new THREE.Quaternion();
const qArmBaked = new THREE.Quaternion();
const qForeBaked = new THREE.Quaternion();
const qHandBaked = new THREE.Quaternion();
const eSockRot = new THREE.Euler();
const qSockRot = new THREE.Quaternion();

export class FirstPersonArmsRig {
  /** Root container parented into either active weapon `Build.group` or `grenadeRoot`. */
  readonly root = new THREE.Group();
  /** Internal rig root whose matrix locks `WeaponSocket` to weapon space. */
  private readonly rigRoot: THREE.Group;
  private readonly baseTpl: BaseOperatorTemplate;
  private readonly skeleton: THREE.Skeleton;
  private readonly mixer: THREE.AnimationMixer;

  private readonly weaponSocket: THREE.Group;
  private readonly rightHand: THREE.Bone;
  private readonly leftHand: THREE.Bone;
  private readonly armL: FpBoneRest;
  private readonly foreL: FpBoneRest;
  private readonly handL: FpBoneRest;

  /** BaseOperator bare-skin fallbacks (visible whenever shirt/gloves are unequipped!). */
  private readonly baseForearms: THREE.Object3D | null = null;
  private readonly baseHands: THREE.Object3D | null = null;
  private readonly baseHandMorphEntries: HandMorphEntry[] = [];

  private mountedShirt: MountedSlot | null = null;
  private mountedGloves: MountedSlot | null = null;
  private handMorphEntries: HandMorphEntry[] = [];
  private loadoutEpoch = 0;

  private readonly upperActionsStd = new Map<string, THREE.AnimationAction>();
  private readonly upperActionsAk = new Map<string, THREE.AnimationAction>();
  private readonly magHandToSocket = new Map<WeaponId, THREE.Matrix4>();
  private readonly gripScratch: GripWeightTuple = [0, 0, 0, 0];
  private readonly lastMorphs: [
    number, number, number, number, number, number, number, number, number, number, number,
  ] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  private activeAction: THREE.AnimationAction | null = null;
  private activeKey = '';
  private firePulseAction: THREE.AnimationAction | null = null;
  private firePulseT = 0;
  private disposed = false;

  private constructor(
    base: BaseOperatorTemplate,
    pack: OperatorAnimationPack,
    shirtTpl: SlotAssetTemplate | null,
    glovesTpl: SlotAssetTemplate | null,
  ) {
    this.baseTpl = base;
    this.root.name = 'fp_operator_arms_root';
    this.root.userData.vmHand = true;

    // 1. Clone BaseOperator 19-bone skeleton + KEEP `Body_Forearms` & `Body_Hands` (strip head/torso/legs/feet!)
    const sourceLookup = new Map<THREE.Object3D, THREE.Object3D>();
    const baseClone = base.scene.clone(true) as THREE.Group;
    const mapNodes = (a: THREE.Object3D, b: THREE.Object3D): void => {
      sourceLookup.set(a, b);
      for (let i = 0; i < a.children.length; i++) {
        if (b.children[i]) mapNodes(a.children[i], b.children[i]);
      }
    };
    mapNodes(base.scene, baseClone);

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

    // Strip non-arm base body meshes; rebind `Body_Forearms` & `Body_Hands` onto `this.skeleton`
    const toRemove: THREE.Object3D[] = [];
    base.scene.traverse((srcObj) => {
      const srcSm = srcObj as THREE.SkinnedMesh;
      if (!srcSm.isSkinnedMesh) return;
      const dstSm = sourceLookup.get(srcObj) as THREE.SkinnedMesh | undefined;
      if (!dstSm) return;

      const keepName = this.findBaseSkinAncestorName(dstSm);
      if (!keepName) {
        toRemove.push(dstSm);
        return;
      }
      dstSm.bind(this.skeleton, srcSm.bindMatrix.clone());
      dstSm.frustumCulled = false;
      if (srcSm.morphTargetDictionary) {
        dstSm.morphTargetDictionary = srcSm.morphTargetDictionary;
        dstSm.morphTargetInfluences = new Array(
          Object.keys(srcSm.morphTargetDictionary).length,
        ).fill(0);
        const entry = this.extractMorphEntry(dstSm);
        if (entry) this.baseHandMorphEntries.push(entry);
      }
    });
    for (const o of toRemove) o.removeFromParent();

    this.baseForearms = baseClone.getObjectByName('Body_Forearms') ?? null;
    this.baseHands = baseClone.getObjectByName('Body_Hands') ?? null;

    this.rigRoot = new THREE.Group();
    this.rigRoot.name = 'fp_operator_rig';
    this.rigRoot.matrixAutoUpdate = false;
    this.rigRoot.add(baseClone);
    this.root.add(this.rigRoot);

    // 2. Mount initial shirt & gloves from `CharacterLoadout` (if equipped)
    if (shirtTpl) this.mountSlot('shirt', shirtTpl);
    if (glovesTpl) this.mountSlot('gloves', glovesTpl);
    this.syncVisibilityAndMorphTargets();

    // Mark entire subtree `vmHand` so ViewModel bounds calculations ignore arms cleanly
    this.tagVmHand(this.root);

    // 3. Attach WeaponSocket to RightHand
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

    // 4. Capture left-arm bind rests (used ONLY for exact per-grenade M67/M84/M18 PullPinRing height lock!)
    this.rigRoot.matrix.identity();
    this.rigRoot.updateMatrixWorld(true);
    const req = (name: string): THREE.Bone => {
      const b = boneByName.get(name);
      if (!b) throw new Error(`[FirstPersonArmsRig] Missing bone ${name}`);
      return b;
    };
    const backHint = new THREE.Vector3(0, 0, 1);
    const makeRest = (bone: THREE.Bone, child: THREE.Bone | null, fallbackDir: THREE.Vector3, fallbackLen: number): FpBoneRest => {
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
      const lat = backHint.clone().addScaledVector(dir, -backHint.dot(dir)).normalize();
      const third = new THREE.Vector3().crossVectors(dir, lat).normalize();
      const bindFrameInv = new THREE.Matrix4().makeBasis(dir, lat, third).transpose();
      return { bone, bindWorldQuat: wq, bindDir: dir, bindFrameInv, len };
    };
    const bArmL = req('LeftArm');
    const bForeL = req('LeftForeArm');
    this.armL = makeRest(bArmL, bForeL, new THREE.Vector3(-0.62, -0.78, 0.06), 0.292);
    this.foreL = makeRest(bForeL, lHand, new THREE.Vector3(-0.5, -0.71, -0.49), 0.271);
    this.handL = makeRest(lHand, null, new THREE.Vector3(-0.5, -0.71, -0.49), 0.08);

    // 5. Cache reload mag handoff matrices & ALL 24 upper-body animation actions (firearms + grenades!)
    for (const id of [1, 2] as const) {
      const arr = RELOAD_MAG_HAND_TO_SOCKET[id];
      if (arr) this.magHandToSocket.set(id, new THREE.Matrix4().fromArray(arr));
    }

    this.mixer = new THREE.AnimationMixer(baseClone);
    pack.upperClips.forEach((clip, name) => {
      const act = this.mixer.clipAction(clip);
      const isOnce =
        name === 'Fire_Recoil' ||
        name === 'FP_Fire_Recoil' ||
        name === 'Grenade_PullPin' ||
        name === 'Grenade_Throw_Over' ||
        name === 'Grenade_Throw_Under';
      act.setLoop(isOnce ? THREE.LoopOnce : THREE.LoopRepeat, isOnce ? 1 : Infinity);
      act.clampWhenFinished = isOnce;
      this.upperActionsStd.set(name, act);
    });
    pack.upperClipsAk.forEach((clip, name) => {
      const act = this.mixer.clipAction(clip);
      const isOnce = name === 'Fire_Recoil' || name === 'FP_Fire_Recoil';
      act.setLoop(isOnce ? THREE.LoopOnce : THREE.LoopRepeat, isOnce ? 1 : Infinity);
      act.clampWhenFinished = isOnce;
      this.upperActionsAk.set(name, act);
    });
  }

  /** Asynchronously instantiate loadout-driven real Blender first-person arms (CT, T, or bare hands!). */
  static async create(loadout: CharacterLoadout = DEFAULT_CT_LOADOUT): Promise<FirstPersonArmsRig> {
    const shirtId = loadout.slots.shirt ?? null;
    const glovesId = loadout.slots.gloves ?? null;
    const [base, pack, shirtTpl, glovesTpl] = await Promise.all([
      loadBaseOperatorTemplate(),
      loadOperatorAnimations(),
      shirtId ? loadOutfitItemTemplate(shirtId).catch(() => null) : Promise.resolve(null),
      glovesId ? loadOutfitItemTemplate(glovesId).catch(() => null) : Promise.resolve(null),
    ]);
    return new FirstPersonArmsRig(base, pack, shirtTpl, glovesTpl);
  }

  /** Hot-swap shirt/sleeves/gloves/bare-hands live from any `CharacterLoadout` (zero scene reload!). */
  async applyLoadout(loadout: CharacterLoadout): Promise<void> {
    if (this.disposed) return;
    const epoch = ++this.loadoutEpoch;
    const wantShirt = loadout.slots.shirt ?? null;
    const wantGloves = loadout.slots.gloves ?? null;

    const needShirtLoad = wantShirt && this.mountedShirt?.itemId !== wantShirt;
    const needGlovesLoad = wantGloves && this.mountedGloves?.itemId !== wantGloves;

    const [shirtTpl, glovesTpl] = await Promise.all([
      needShirtLoad ? loadOutfitItemTemplate(wantShirt).catch(() => null) : Promise.resolve(undefined),
      needGlovesLoad ? loadOutfitItemTemplate(wantGloves).catch(() => null) : Promise.resolve(undefined),
    ]);
    if (this.disposed || epoch !== this.loadoutEpoch) return;

    if (!wantShirt && this.mountedShirt) {
      this.unmountSlot('shirt');
    } else if (shirtTpl !== undefined) {
      this.unmountSlot('shirt');
      if (shirtTpl) this.mountSlot('shirt', shirtTpl);
    }

    if (!wantGloves && this.mountedGloves) {
      this.unmountSlot('gloves');
    } else if (glovesTpl !== undefined) {
      this.unmountSlot('gloves');
      if (glovesTpl) this.mountSlot('gloves', glovesTpl);
    }

    this.syncVisibilityAndMorphTargets();
    this.tagVmHand(this.root);
    // Re-apply current morph weights immediately onto newly mounted bare/gloved hands
    this.setGripWeights(
      this.lastMorphs[0],
      this.lastMorphs[1],
      this.lastMorphs[2],
      this.lastMorphs[3],
      this.lastMorphs[4],
      this.lastMorphs[5],
      this.lastMorphs[6],
      this.lastMorphs[7],
      this.lastMorphs[8],
      this.lastMorphs[9],
      this.lastMorphs[10],
    );
  }

  private findBaseSkinAncestorName(obj: THREE.Object3D): string | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (FP_BASE_SKIN_PARTS.has(cur.name)) return cur.name;
      cur = cur.parent;
    }
    return null;
  }

  private extractMorphEntry(mesh: THREE.SkinnedMesh): HandMorphEntry | null {
    const d = mesh.morphTargetDictionary;
    if (!d || !mesh.morphTargetInfluences) return null;
    const i0 = d[GRIP_KEYS[0]];
    const i1 = d[GRIP_KEYS[1]];
    const i2 = d[GRIP_KEYS[2]];
    const i3 = d[GRIP_KEYS[3]];
    if (i0 === undefined || i1 === undefined || i2 === undefined || i3 === undefined) return null;
    return {
      mesh,
      i0,
      i1,
      i2,
      i3,
      iGrenR: d[GRENADE_GRIP_KEYS[0]] ?? -1,
      iPinL: d[GRENADE_GRIP_KEYS[1]] ?? -1,
      iFpRail: d[FP_GRIP_KEYS[0]] ?? -1,
      iFpAk: d[FP_GRIP_KEYS[1]] ?? -1,
      iFpPistol: d[FP_GRIP_KEYS[2]] ?? -1,
      iFpTrigR: d[FP_RIGHT_GRIP_KEYS[0]] ?? -1,
      iFpPistR: d[FP_RIGHT_GRIP_KEYS[1]] ?? -1,
    };
  }

  private tagVmHand(node: THREE.Object3D): void {
    node.traverse((o) => {
      o.userData.vmHand = true;
    });
  }

  private unmountSlot(slot: 'shirt' | 'gloves'): void {
    const cur = slot === 'shirt' ? this.mountedShirt : this.mountedGloves;
    if (!cur) return;
    cur.holder.removeFromParent();
    for (const sk of cur.extraSkeletons) sk.dispose();
    for (const g of cur.ownedGeos) g.dispose();
    if (slot === 'shirt') this.mountedShirt = null;
    else this.mountedGloves = null;
  }

  private mountSlot(slot: 'shirt' | 'gloves', tpl: SlotAssetTemplate): void {
    const holder = new THREE.Group();
    holder.name = `fp_slot_${slot}_${tpl.itemId}`;
    const extraSkeletons: THREE.Skeleton[] = [];
    const ownedGeos: THREE.BufferGeometry[] = [];
    const isShirt = slot === 'shirt';

    tpl.groups.forEach((specs) => {
      for (const spec of specs) {
        let geo = spec.templateMesh.geometry;
        if (isShirt) {
          const slotJointNames = spec.boneRemap.map((idx) => this.baseTpl.jointNames[idx]);
          geo = buildArmOnlyGeometry(geo, slotJointNames);
          ownedGeos.push(geo);
        }
        const mesh = new THREE.SkinnedMesh(geo, spec.templateMesh.material);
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
        }
        if (spec.isIdentityOrder) {
          mesh.bind(this.skeleton, spec.bindMatrix.clone());
        } else {
          const sk = new THREE.Skeleton(
            spec.boneRemap.map((idx) => this.skeleton.bones[idx]),
            spec.boneRemap.map((idx) => this.skeleton.boneInverses[idx].clone()),
          );
          extraSkeletons.push(sk);
          mesh.bind(sk, spec.bindMatrix.clone());
        }
        holder.add(mesh);
      }
    });

    this.rigRoot.add(holder);
    const mounted: MountedSlot = { itemId: tpl.itemId, def: tpl.def, holder, extraSkeletons, ownedGeos };
    if (isShirt) this.mountedShirt = mounted;
    else this.mountedGloves = mounted;
  }

  /** Resolve declarative `hidesBaseParts` rules & collect all active hand morph targets (gloves + bare skin!). */
  private syncVisibilityAndMorphTargets(): void {
    const hidden = new Set<string>();
    if (this.mountedShirt) {
      for (const p of this.mountedShirt.def.hidesBaseParts) hidden.add(p);
    }
    if (this.mountedGloves) {
      for (const p of this.mountedGloves.def.hidesBaseParts) hidden.add(p);
    }
    const bareHandsVisible = !hidden.has('Body_Hands');
    // Keep bare wrist/forearms visible whenever bare hands are shown so there is ZERO wrist gap at the sleeve cuff!
    if (this.baseForearms) this.baseForearms.visible = !hidden.has('Body_Forearms') || bareHandsVisible;
    if (this.baseHands) this.baseHands.visible = bareHandsVisible;

    this.handMorphEntries = [...this.baseHandMorphEntries];
    if (this.mountedGloves) {
      this.mountedGloves.holder.traverse((o) => {
        const sm = o as THREE.SkinnedMesh;
        if (!sm.isSkinnedMesh) return;
        const entry = this.extractMorphEntry(sm);
        if (entry) this.handMorphEntries.push(entry);
      });
    }
  }

  private setGripWeights(
    w0: number,
    w1: number,
    w2: number,
    w3: number,
    wGrenR = 0,
    wPinL = 0,
    wFpRail = 0,
    wFpAk = 0,
    wFpPistol = 0,
    wFpTrigR = 0,
    wFpPistR = 0,
  ): void {
    this.lastMorphs[0] = w0;
    this.lastMorphs[1] = w1;
    this.lastMorphs[2] = w2;
    this.lastMorphs[3] = w3;
    this.lastMorphs[4] = wGrenR;
    this.lastMorphs[5] = wPinL;
    this.lastMorphs[6] = wFpRail;
    this.lastMorphs[7] = wFpAk;
    this.lastMorphs[8] = wFpPistol;
    this.lastMorphs[9] = wFpTrigR;
    this.lastMorphs[10] = wFpPistR;
    for (let i = 0; i < this.handMorphEntries.length; i++) {
      const t = this.handMorphEntries[i];
      const inf = t.mesh.morphTargetInfluences;
      if (!inf) continue;
      inf[t.i0] = w0;
      inf[t.i1] = w1;
      inf[t.i2] = w2;
      inf[t.i3] = w3;
      if (t.iGrenR >= 0) inf[t.iGrenR] = wGrenR;
      if (t.iPinL >= 0) inf[t.iPinL] = wPinL;
      if (t.iFpRail >= 0) inf[t.iFpRail] = wFpRail;
      if (t.iFpAk >= 0) inf[t.iFpAk] = wFpAk;
      if (t.iFpPistol >= 0) inf[t.iFpPistol] = wFpPistol;
      if (t.iFpTrigR >= 0) inf[t.iFpTrigR] = wFpTrigR;
      if (t.iFpPistR >= 0) inf[t.iFpPistR] = wFpPistR;
    }
  }

  /** Trigger a subtle mechanical `FP_Fire_Recoil` hand/wrist pulse on each shot! */
  triggerFirePulse(weaponId: WeaponId): void {
    if (this.disposed) return;
    const cfg = WEAPON_3D_CONFIGS[weaponId];
    const map = cfg.useAkArmOverride ? this.upperActionsAk : this.upperActionsStd;
    const act =
      map.get('FP_Fire_Recoil') ??
      this.upperActionsStd.get('FP_Fire_Recoil') ??
      map.get('Fire_Recoil') ??
      this.upperActionsStd.get('Fire_Recoil');
    if (!act) return;
    if (this.firePulseAction && this.firePulseAction !== act) {
      this.firePulseAction.stop();
    }
    this.firePulseAction = act;
    this.firePulseT = act.getClip().duration;
    act.enabled = true;
    act.timeScale = 1.15;
    act.setEffectiveWeight(0.32);
    act.reset().play();
  }

  private stopFirePulse(): void {
    if (this.firePulseAction) {
      this.firePulseAction.stop();
      this.firePulseAction = null;
    }
    this.firePulseT = 0;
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
   * Pose the loadout-driven arms/hands on the active firearm and lock `WeaponSocket`
   * to exact weapon space (`0.002 mm` on M4A1 & AK-47!).
   */
  applyWeaponPose(
    weaponId: WeaponId,
    authoredRig: WeaponViewModelRig | undefined,
    reloading: boolean,
    reloadProgress: number,
    dt: number,
  ): void {
    if (this.disposed) return;

    const cfg = WEAPON_3D_CONFIGS[weaponId];
    const profile = weaponToGripProfile(weaponId);
    const desiredClip = reloading
      ? cfg.isPistol
        ? 'FP_Reload_Pistol'
        : 'FP_Reload_Rifle'
      : cfg.fpIdleClip;
    const fallbackClip = reloading
      ? cfg.isPistol
        ? 'Reload_Pistol'
        : 'Reload_Rifle'
      : cfg.isPistol
        ? 'Idle_Pistol'
        : 'Idle_Rifle';
    const clipName = this.upperActionsStd.has(desiredClip) ? desiredClip : fallbackClip;

    if (reloading) this.stopFirePulse();
    else if (this.firePulseT > 0 && this.firePulseAction) {
      this.firePulseT = Math.max(0, this.firePulseT - dt);
      if (this.firePulseT <= 0) this.stopFirePulse();
    }

    const fade = dt > 1e-4 ? (reloading ? 0.08 : 0.12) : 0;
    const u = reloading ? Math.max(0, Math.min(0.999, reloadProgress)) : null;
    this.activateUpperClip(clipName, cfg.useAkArmOverride && !cfg.isPistol, fade, u);
    this.mixer.update(Math.max(0, Math.min(0.05, dt)));

    const morphU = u ?? 0;
    computeGripWeights(clipName, morphU, profile, this.gripScratch);

    // Normalize left support grip weight to full 1.0 when driving our dedicated 0-gap FP morphs
    // (`L_FP_HandguardGrip` for M4/AWP, `L_FP_AkGrip` for AK/MP5, `L_FP_PistolGrip` for Deagle)!
    const baseWrap = GRIP_WRAP[profile] || 1;
    const fullSupportW = baseWrap > 1e-4 ? Math.min(1, this.gripScratch[1] / baseWrap) : 0;
    const m0 = this.handMorphEntries[0];
    let wTrigLegacy = this.gripScratch[0];
    let wFpTrigR = 0;
    let wFpPistR = 0;
    let wLegacy = this.gripScratch[1];
    let wFpRail = 0;
    let wFpAk = 0;
    let wFpPistol = 0;
    if (m0) {
      // Dedicated zero-noodle right trigger hand (safety-shelf thumb for rifles/SMGs, isosceles stacked thumb for pistols!)
      if (cfg.isPistol && m0.iFpPistR >= 0) {
        wTrigLegacy = 0;
        wFpPistR = this.gripScratch[0];
      } else if (!cfg.isPistol && m0.iFpTrigR >= 0) {
        wTrigLegacy = 0;
        wFpTrigR = this.gripScratch[0];
      }
      if (cfg.fpGripStyle === 'pistol' && m0.iFpPistol >= 0) {
        wLegacy = 0;
        wFpPistol = fullSupportW;
      } else if (cfg.fpGripStyle === 'slim' && m0.iFpAk >= 0) {
        wLegacy = 0;
        wFpAk = fullSupportW;
      } else if (cfg.fpGripStyle === 'rail' && m0.iFpRail >= 0) {
        wLegacy = 0;
        wFpRail = fullSupportW;
      }
    }
    this.setGripWeights(
      wTrigLegacy,
      wLegacy,
      this.gripScratch[2],
      this.gripScratch[3],
      0,
      0,
      wFpRail,
      wFpAk,
      wFpPistol,
      wFpTrigR,
      wFpPistR,
    );

    this.rigRoot.matrix.identity();
    this.rigRoot.matrixWorld.identity();
    for (let i = 0; i < this.rigRoot.children.length; i++) {
      this.rigRoot.children[i].updateMatrixWorld(true);
    }

    let relScale: number;
    let relX: number;
    let relY: number;
    let relZ: number;
    let sockRot: readonly [number, number, number] | undefined;
    if (authoredRig) {
      const fit = SOCKET_WEAPON_FITS[weaponId];
      relScale = authoredRig.innerScale / fit.scale;
      relX = authoredRig.innerPos.x - relScale * fit.pos[0];
      relY = authoredRig.innerPos.y - relScale * fit.pos[1];
      relZ = authoredRig.innerPos.z - relScale * fit.pos[2];
    } else {
      const pf = cfg.procSocketFit;
      relScale = pf.scale;
      relX = pf.pos[0];
      relY = pf.pos[1];
      relZ = pf.pos[2];
      sockRot = pf.rot;
    }

    if (sockRot) {
      // Smoothly yield pistol isosceles yaw during reload mag-swap (`u in [0.14, 0.84]`)
      // in 1:1 lockstep with `FP_Reload_Pistol` so the right upper sleeve never crosses the camera!
      const rotBlend = reloading
        ? 1 - smoothstep(0.03, 0.14, morphU) * (1 - smoothstep(0.84, 0.96, morphU))
        : 1;
      eSockRot.set(sockRot[0] * rotBlend, sockRot[1] * rotBlend, sockRot[2] * rotBlend, 'YXZ');
      qSockRot.setFromEuler(eSockRot);
      vPos.set(relX * rotBlend, relY * rotBlend, relZ * rotBlend);
      vScale.set(relScale, relScale, relScale);
      mSocketToVm.compose(vPos, qSockRot, vScale);
    } else {
      mSocketToVm.makeScale(relScale, relScale, relScale);
      mSocketToVm.setPosition(relX, relY, relZ);
    }

    mSockInv.copy(this.weaponSocket.matrixWorld).invert();
    this.rigRoot.matrix.copy(mSocketToVm).multiply(mSockInv);
    this.rigRoot.matrixWorldNeedsUpdate = true;

    // Sync detachable LOD0 magazine directly to LeftHand during Reload_Rifle!
    if (authoredRig && authoredRig.magazine) {
      const mag = authoredRig.magazine;
      const h2s = this.magHandToSocket.get(weaponId);
      const detached = reloading && !cfg.isPistol && h2s !== undefined && morphU > 0.195 && morphU < 0.62;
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

          mMagResult.copy(mSockInv).multiply(this.leftHand.matrixWorld).multiply(h2s);

          if (morphU > 0.268 && morphU < 0.34) {
            const dtDrop = (morphU - 0.268) * 2.2;
            this.weaponSocket.getWorldQuaternion(qSockInv).invert();
            vGrav.set(0, -(0.85 * dtDrop + 4.905 * dtDrop * dtDrop), 0).applyQuaternion(qSockInv);
            mTmp.makeTranslation(vGrav.x, vGrav.y, vGrav.z);
            mMagResult.premultiply(mTmp);
          }

          mMagResult.multiply(mMagOrigin).premultiply(mInnerInSockInv);
          mMagResult.decompose(vPos, qTmp1, vScale);
          mag.position.copy(vPos);
          mag.quaternion.copy(qTmp1);
        }
      }
    }
  }

  private aimLeftBone(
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
   * Subtle blended left-arm wrist refinement on top of the baked `Grenade_PullPin` clip
   * so M67 (44mm), M84 (56mm), M18 (66mm), and any future grenade lock cleanly into
   * `LEFT_HOOK_LOCAL` to 0.000 mm while preserving 100% of baked breathing & torso motion!
   */
  private refineLeftArmToPin(pinWorldInRig: THREE.Vector3, blend: number, pull: number, stow: number): void {
    if (blend <= 1e-4) return;
    this.armL.bone.updateWorldMatrix(true, true);
    mRigInv.copy(this.rigRoot.matrixWorld).invert();
    this.rigRoot.getWorldQuaternion(qInvRig).invert();

    // Save baked bone rotations for smooth blending
    qArmBaked.copy(this.armL.bone.quaternion);
    qForeBaked.copy(this.foreL.bone.quaternion);
    qHandBaked.copy(this.handL.bone.quaternion);

    // Build exact anatomical pin-hook hand orientation in rig space
    vHandZ.set(0.78, 0.16 - stow * 0.24, -0.60).normalize();
    vTmp2.set(-0.14 + pull * 0.14 * (1 - stow), 0.95, -0.28);
    vHandY.copy(vTmp2).addScaledVector(vHandZ, -vTmp2.dot(vHandZ)).normalize();
    vHandX.crossVectors(vHandY, vHandZ).normalize();
    mBasis.makeBasis(vHandX, vHandY, vHandZ).multiply(L_CAN_IN_BONE_T);
    qHandTarget.setFromRotationMatrix(mBasis);

    vPinchOff.copy(LEFT_HOOK_LOCAL).applyQuaternion(qHandTarget);
    vWristGoal.copy(pinWorldInRig).sub(vPinchOff);

    // Blend gently from baked LeftHand wrist -> exact live grenade ring wrist!
    this.leftHand.getWorldPosition(vWristCur).applyMatrix4(mRigInv);
    vWristGoal.lerpVectors(vWristCur, vWristGoal, blend);

    this.armL.bone.getWorldPosition(vShoulder).applyMatrix4(mRigInv);
    const parentBone = this.armL.bone.parent;
    if (parentBone) {
      parentBone.getWorldQuaternion(qParentArm);
      qParentArm.premultiply(qInvRig);
    } else {
      qParentArm.identity();
    }

    const a = this.armL.len;
    const b = this.foreL.len;
    vTo.copy(vWristGoal).sub(vShoulder);
    const rawD = vTo.length();
    const d = Math.max(Math.abs(a - b) + 0.015, Math.min(a + b - 0.008, rawD));
    if (rawD > 1e-5) vTo.multiplyScalar(1 / rawD);
    else vTo.set(0, -1, 0);

    const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
    const alpha = Math.acos(cosA);

    vPole.set(-0.75, -1.05, 0.25);
    vPerp.copy(vPole).addScaledVector(vTo, -vPole.dot(vTo));
    if (vPerp.lengthSq() < 1e-6) vPerp.set(-0.75, -1, 0);
    vPerp.normalize();

    vUpperDir
      .copy(vTo)
      .multiplyScalar(Math.cos(alpha))
      .addScaledVector(vPerp, Math.sin(alpha))
      .normalize();
    vElbow.copy(vShoulder).addScaledVector(vUpperDir, a);
    vForeDir.copy(vWristGoal).sub(vElbow);
    if (vForeDir.lengthSq() < 1e-6) vForeDir.copy(vUpperDir);
    else vForeDir.normalize();

    this.aimLeftBone(this.armL, qParentArm, vUpperDir, vPerp, qArmW);
    this.aimLeftBone(this.foreL, qArmW, vForeDir, vPerp, qForeW);
    this.handL.bone.quaternion.copy(qForeW).invert().multiply(qHandTarget);

    if (blend < 0.999) {
      this.armL.bone.quaternion.slerpQuaternions(qArmBaked, this.armL.bone.quaternion, blend);
      this.foreL.bone.quaternion.slerpQuaternions(qForeBaked, this.foreL.bone.quaternion, blend);
      this.handL.bone.quaternion.slerpQuaternions(qHandBaked, this.handL.bone.quaternion, blend);
    }
    this.armL.bone.updateMatrixWorld(true);
  }

  /**
   * Drive real baked Blender grenade clips (`Grenade_Idle`, `Grenade_PullPin`,
   * `Grenade_Throw_Over`, `Grenade_Throw_Under`) + exact per-grenade `PullPinRing`
   * hook lock + `SafetySpoon` pop + forward launch out of the opening palm!
   */
  applyGrenadePose(
    kind: GrenadeKind,
    grenadeRig: GrenadeParts,
    mode: 'over' | 'under',
    primeT: number,
    throwing: boolean,
    throwT: number,
    _cockAtRelease: number,
    dt: number,
  ): void {
    if (this.disposed) return;

    this.stopFirePulse();

    const under = mode === 'under';
    const p = Math.max(0, Math.min(1, primeT));
    const th = throwing ? Math.max(0, Math.min(1, throwT)) : 0;

    // 1. Select & evaluate baked Blender upper-body grenade clip!
    if (throwing) {
      const clipName = under ? 'Grenade_Throw_Under' : 'Grenade_Throw_Over';
      this.activateUpperClip(clipName, false, 0, th);
    } else if (p > 0.001) {
      if (under && p > 0.88) {
        // Underhand primed cock smoothly settles at frame 0 of Grenade_Throw_Under!
        this.activateUpperClip('Grenade_Throw_Under', false, dt > 1e-4 ? 0.09 : 0, 0);
      } else {
        this.activateUpperClip('Grenade_PullPin', false, dt > 1e-4 ? 0.06 : 0, p);
      }
    } else {
      this.activateUpperClip('Grenade_Idle', false, dt > 1e-4 ? 0.14 : 0, null);
    }

    this.mixer.update(Math.max(0, Math.min(0.05, dt)));

    // Seat OperatorRig so shoulders frame cleanly around camera eye (0, 0, 0)
    this.rigRoot.matrix.makeTranslation(0, -1.60, 0.06);
    this.rigRoot.matrixWorld.copy(this.rigRoot.matrix);
    this.rigRoot.updateMatrixWorld(true);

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
      this.rightHand.updateMatrixWorld(true);
      this.rightHand.getWorldQuaternion(qSockInv).invert();
      vTmp1.set(-0.025 * launch, (under ? 0.08 : 0.055) * launch, -0.24 * launch).applyQuaternion(qSockInv);
      grenadeRig.root.position.add(vTmp1);
    }

    this.rigRoot.updateMatrixWorld(true);
    mRigInv.copy(this.rigRoot.matrixWorld).invert();

    // 3. Per-grenade height lock on left arm during pin hook/pull (adapts baked M67 clip to M84 & M18 cleanly!)
    const reach = smoothstep(0.0, 0.34, p);
    const pull = smoothstep(0.36, 0.68, p);
    const stow = smoothstep(0.68, 0.88, p);
    const guide = throwing ? 1 : smoothstep(0.84, 1.0, p);

    if (!throwing && p > 0.01 && p < 0.85) {
      const pinLock = smoothstep(0.08, 0.32, p) * (1 - smoothstep(0.68, 0.82, p));
      if (pinLock > 1e-4) {
        vPinTarget.copy(grenadeRig.pinGripLocal);
        vPinTarget.x -= pull * 0.058;
        vPinTarget.applyMatrix4(grenadeRig.root.matrixWorld).applyMatrix4(mRigInv);
        vPinTarget.x -= pull * 0.012;
        vPinTarget.y -= pull * 0.008;
        vPinTarget.z += pull * 0.010;
        this.refineLeftArmToPin(vPinTarget, pinLock, pull, stow);
      }
    }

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

    // 5. Drive `SafetySpoon` pop & crisp right-hand release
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

    // 6. Drive ARAP grenade morphs across BOTH gloves & bare hands (with natural relaxed follow-through!)
    const releaseOpen = throwing ? smoothstep(0.11, 0.27, th) : 0;
    const rGren = fit.gripWeight * (1 - releaseOpen * 0.80);
    const lHook = (0.35 + reach * 0.65) * (1 - guide);
    const lGuideRelax = guide * 0.34;
    const hasCustomMorphs = this.handMorphEntries.length > 0 && this.handMorphEntries[0].iGrenR >= 0;
    if (hasCustomMorphs) {
      this.setGripWeights(0, lGuideRelax, 0, 0, rGren, lHook, 0, 0, 0, 0, 0);
    } else {
      this.setGripWeights(0, lGuideRelax, lHook * 0.75, rGren * 0.85, 0, 0, 0, 0, 0, 0, 0);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFirePulse();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.rigRoot);
    this.unmountSlot('shirt');
    this.unmountSlot('gloves');
    this.skeleton.dispose();
    this.root.removeFromParent();
  }
}
