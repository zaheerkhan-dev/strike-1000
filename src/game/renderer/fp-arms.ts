/**
 * STRIKE 1000 — First-person arms.
 *
 * The player's own modular operator (sleeves, gloves, or bare forearms and hands from
 * `CharacterLoadout`) with the shoulders fixed just behind the camera. The weapon or grenade
 * is posed first; the arms are then solved onto its grips. There are no arm clips and no
 * per-weapon hand offsets: a new weapon only needs a solved grip.
 */
import * as THREE from '../three';
import { BOTTLE_RAG_LIT } from '../constants';
import type { GrenadeKind } from '../types';
import { VM_SCALE, WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
import {
  loadBaseOperatorTemplate,
  loadOutfitItemTemplate,
  type BaseOperatorTemplate,
  type SlotAssetTemplate,
} from './character-assets';
import { DEFAULT_CT_LOADOUT, type CharacterLoadout } from './character-catalog';
import { sampleGrenade, createGrenadeSample } from './grenade-timeline';
import type { GrenadeParts } from './grenade-models';
import { lightRag } from './fire-bottle';
import type { Reach } from './body-acts';
import { GUARD, GUIDE, RELEASE, resolveGrip } from './hand-grips';
import { HandRig } from './hand-rig';
import { createReloadSample, sampleReload } from './reload-timeline';
import { sampleShotgun } from './shotgun-hands';
import { PUMP_TRAVEL } from './shotgun-model';
import type { ShotgunPose } from '../weapons/shotgun';
import type { WeaponViewModelRig } from './weapon-models';

/** Everything from the upper arm down, including twist and finger joints. */
const ARM_BONE_RE = /^(Left|Right)(Arm|ForeArm|Hand)/;

/** BaseOperator meshes kept in first person; shown wherever shirt or gloves are off. */
const FP_BASE_SKIN_PARTS = new Set(['Body_Forearms', 'Body_Hands']);

/** Midpoint between the shoulders in camera space (m). */
const SHOULDER_ANCHOR = new THREE.Vector3(0, -0.27, 0.06);
/** Share of the weapon's own bob, sway and draw motion the shoulders follow. */
const SHOULDER_FOLLOW = 0.7;
const POLE_L = new THREE.Vector3(-0.32, -1, 0.16);
const POLE_R = new THREE.Vector3(0.75, -1, 0.2);
const WEAPON_MAX_WRIST_BEND = 0.42;
const WEAPON_WRIST_BIAS = 0.85;
const GRENADE_MAX_WRIST_BEND = 0.26;
const GRENADE_WRIST_BIAS = 1.6;
/** Where the support hand goes for a fresh magazine, camera space: below the frame. */
const POUCH = new THREE.Vector3(-0.13, -0.62, -0.16);
const TRIGGER_PULSE_SEC = 0.11;

interface MountedSlot {
  readonly itemId: string;
  readonly def: SlotAssetTemplate['def'];
  readonly holder: THREE.Group;
  readonly extraSkeletons: THREE.Skeleton[];
  readonly ownedGeos: THREE.BufferGeometry[];
}

/** Share the slot's vertex buffers but index only triangles that belong to the arms. */
function buildArmOnlyGeometry(
  src: THREE.BufferGeometry,
  jointNames: readonly string[],
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [k, attr] of Object.entries(src.attributes)) {
    geo.setAttribute(k, attr);
  }
  geo.morphTargetsRelative = src.morphTargetsRelative;
  Object.assign(geo.morphAttributes, src.morphAttributes);

  const si = src.getAttribute('skinIndex') as THREE.BufferAttribute | undefined;
  const sw = src.getAttribute('skinWeight') as THREE.BufferAttribute | undefined;
  const idx = src.getIndex();
  if (!si || !sw || !idx) {
    if (idx) geo.setIndex(idx);
    return geo;
  }

  const armJointIdx = new Set<number>();
  for (let i = 0; i < jointNames.length; i++) {
    if (ARM_BONE_RE.test(jointNames[i])) armJointIdx.add(i);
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

/* Scratch (no per-frame allocations) */
const mRootInv = new THREE.Matrix4();
const mObject = new THREE.Matrix4();
const mObjectInv = new THREE.Matrix4();
const mSlide = new THREE.Matrix4();
const mTarget = new THREE.Matrix4();
const vPouch = new THREE.Vector3();
const vMag = new THREE.Vector3();
const vScale = new THREE.Vector3();
const vFit = new THREE.Vector3();
const vShift = new THREE.Vector3();
const mReach = new THREE.Matrix4();
const vReach = new THREE.Vector3();
const vHold = new THREE.Vector3();
const qHold = new THREE.Quaternion();
const qReach = new THREE.Quaternion();

/** Grenades are held out to the sides: both forearms come in from the lower corners. */
const GRENADE_POLE_L = new THREE.Vector3(-0.75, -0.75, 0.12);
const GRENADE_POLE_R = new THREE.Vector3(0.9, -0.55, 0.12);

/** Move a detachable part by `offset` (parent space) from its rest position. */
function seatPart(part: THREE.Object3D, rest: THREE.Vector3, offset: THREE.Matrix4): void {
  offset.decompose(vShift, part.quaternion, vScale);
  part.position.copy(rest).applyQuaternion(part.quaternion).add(vShift);
}

export class FirstPersonArmsRig {
  /** Parent must share the held object's parent space: the scene for weapons, `grenadeRoot` for grenades. */
  readonly root = new THREE.Group();

  private readonly baseTpl: BaseOperatorTemplate;
  private readonly skeleton: THREE.Skeleton;
  private readonly handL: HandRig;
  private readonly handR: HandRig;
  private readonly shoulderMid = new THREE.Vector3();
  private readonly baseForearms: THREE.Object3D | null;
  private readonly baseHands: THREE.Object3D | null;
  private readonly reload = createReloadSample();
  private readonly grenade = createGrenadeSample();

  private mountedShirt: MountedSlot | null = null;
  private mountedGloves: MountedSlot | null = null;
  private loadoutEpoch = 0;
  private triggerT = 0;
  /** Hands wanted elsewhere: a door handle, a ledge. Set by whoever runs the acts. */
  reach: { left: Reach; right: Reach } | null = null;
  private disposed = false;

  private constructor(
    base: BaseOperatorTemplate,
    shirtTpl: SlotAssetTemplate | null,
    glovesTpl: SlotAssetTemplate | null,
  ) {
    this.baseTpl = base;
    this.root.name = 'fp_operator_arms_root';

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
    this.skeleton = new THREE.Skeleton(bones, base.boneInverses.map((m) => m.clone()));

    // Keep only the bare forearms and hands from the body
    const toRemove: THREE.Object3D[] = [];
    base.scene.traverse((srcObj) => {
      const srcSm = srcObj as THREE.SkinnedMesh;
      if (!srcSm.isSkinnedMesh) return;
      const dstSm = sourceLookup.get(srcObj) as THREE.SkinnedMesh | undefined;
      if (!dstSm) return;
      if (!this.findBaseSkinAncestorName(dstSm)) {
        toRemove.push(dstSm);
        return;
      }
      dstSm.bind(this.skeleton, srcSm.bindMatrix.clone());
      dstSm.frustumCulled = false;
    });
    for (const o of toRemove) o.removeFromParent();
    this.baseForearms = baseClone.getObjectByName('Body_Forearms') ?? null;
    this.baseHands = baseClone.getObjectByName('Body_Hands') ?? null;

    this.root.add(baseClone);
    this.root.updateMatrixWorld(true);
    const bone = (name: string): THREE.Bone | undefined => boneByName.get(name);
    this.handL = new HandRig('Left', this.root, bone);
    this.handR = new HandRig('Right', this.root, bone);
    this.shoulderMid
      .setFromMatrixPosition(bones[base.jointNames.indexOf('LeftArm')].matrixWorld)
      .add(vShift.setFromMatrixPosition(bones[base.jointNames.indexOf('RightArm')].matrixWorld))
      .multiplyScalar(0.5);
    this.placeShoulders(0, 0, 0);

    if (shirtTpl) this.mountSlot('shirt', shirtTpl);
    if (glovesTpl) this.mountSlot('gloves', glovesTpl);
    this.syncVisibility();
  }

  /** Load the arms for a loadout; empty slots show bare skin. */
  static async create(loadout: CharacterLoadout = DEFAULT_CT_LOADOUT): Promise<FirstPersonArmsRig> {
    const shirtId = loadout.slots.shirt ?? null;
    const glovesId = loadout.slots.gloves ?? null;
    const [base, shirtTpl, glovesTpl] = await Promise.all([
      loadBaseOperatorTemplate(),
      shirtId ? loadOutfitItemTemplate(shirtId).catch(() => null) : Promise.resolve(null),
      glovesId ? loadOutfitItemTemplate(glovesId).catch(() => null) : Promise.resolve(null),
    ]);
    return new FirstPersonArmsRig(base, shirtTpl, glovesTpl);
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

    this.syncVisibility();
  }

  private findBaseSkinAncestorName(obj: THREE.Object3D): string | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (FP_BASE_SKIN_PARTS.has(cur.name)) return cur.name;
      cur = cur.parent;
    }
    return null;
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

    this.root.add(holder);
    const mounted: MountedSlot = { itemId: tpl.itemId, def: tpl.def, holder, extraSkeletons, ownedGeos };
    if (isShirt) this.mountedShirt = mounted;
    else this.mountedGloves = mounted;
  }

  /** Resolve each slot's `hidesBaseParts`; forearm skin stays under the cuff of bare hands. */
  private syncVisibility(): void {
    const hides = (part: 'Body_Forearms' | 'Body_Hands'): boolean =>
      Boolean(
        this.mountedShirt?.def.hidesBaseParts.includes(part) ||
          this.mountedGloves?.def.hidesBaseParts.includes(part),
      );
    const bareHands = !hides('Body_Hands');
    if (this.baseForearms) this.baseForearms.visible = !hides('Body_Forearms') || bareHands;
    if (this.baseHands) this.baseHands.visible = bareHands;
  }

  private get gloved(): boolean {
    return this.mountedGloves !== null;
  }

  private placeShoulders(dx: number, dy: number, dz: number): void {
    this.root.scale.setScalar(VM_SCALE);
    this.root.position
      .copy(this.shoulderMid)
      .multiplyScalar(-VM_SCALE)
      .add(SHOULDER_ANCHOR)
      .add(vShift.set(dx, dy, dz).multiplyScalar(SHOULDER_FOLLOW));
    this.root.updateMatrixWorld(true);
    mRootInv.copy(this.root.matrix).invert();
  }

  /** Bend `mTarget` (arm space) from what the hand holds toward where it is wanted. */
  private toward(r: Reach | undefined): THREE.Matrix4 {
    if (!r || r.k <= 0) return mTarget;
    mTarget.decompose(vHold, qHold, vScale);
    mReach.multiplyMatrices(mRootInv, r.hand).decompose(vReach, qReach, vShift);
    return mTarget.compose(vHold.lerp(vReach, r.k), qHold.slerp(qReach, r.k), vScale);
  }

  /** Open the fingers of a hand that has left its grip. */
  private loosen(hand: HandRig, held: readonly number[], r: Reach | undefined): void {
    if (r && r.k > 0) hand.poseFingers(held, RELEASE.fingers, r.k * (0.35 + 0.65 * r.open));
  }

  /** Press the trigger once. */
  triggerFirePulse(): void {
    this.triggerT = TRIGGER_PULSE_SEC;
  }

  /**
   * Wrap both arms around a posed weapon. `rig.group` must already hold this frame's
   * transform; `restPos` is its undisturbed hip/ADS position, so bob and draw carry over.
   * `pump` is for the shotgun, whose left hand never rests.
   */
  applyWeaponPose(rig: WeaponViewModelRig, restPos: THREE.Vector3, reloadU: number, dt: number, pump: ShotgunPose | null = null): void {
    if (this.disposed) return;
    const { group, weaponId } = rig;
    this.placeShoulders(
      group.position.x - restPos.x,
      group.position.y - restPos.y,
      group.position.z - restPos.z,
    );
    // WeaponSocket metres -> arm space. `group` carries VM_SCALE in its content, not its matrix.
    group.updateMatrix();
    mObject.makeScale(VM_SCALE, VM_SCALE, VM_SCALE).premultiply(group.matrix).premultiply(mRootInv);

    const right = resolveGrip(weaponId, 'right', this.gloved);
    mTarget.multiplyMatrices(mObject, right.hand);
    this.handR.solve(this.toward(this.reach?.right), POLE_R, 'extend', WEAPON_MAX_WRIST_BEND, WEAPON_WRIST_BIAS);
    this.handR.poseFingers(right.fingers);
    this.loosen(this.handR, right.fingers, this.reach?.right);
    if (this.triggerT > 0) {
      this.triggerT = Math.max(0, this.triggerT - dt);
      this.handR.squeezeIndex(0.16 * Math.sin((this.triggerT / TRIGGER_PULSE_SEC) * Math.PI));
    }

    const fore = resolveGrip(weaponId, 'support', this.gloved);
    if (pump && rig.pump) rig.pump.position.z = PUMP_TRAVEL * pump.slide;
    if (reloadU < 0) {
      mTarget.multiplyMatrices(mObject, mSlide.makeTranslation(0, 0, pump ? PUMP_TRAVEL * pump.slide : 0)).multiply(fore.hand);
      this.handL.solve(this.toward(this.reach?.left), POLE_L, 'extend', WEAPON_MAX_WRIST_BEND, WEAPON_WRIST_BIAS);
      this.handL.poseFingers(fore.fingers);
      this.loosen(this.handL, fore.fingers, this.reach?.left);
      this.seatMagazine(rig);
      return;
    }

    const mag = resolveGrip(weaponId, 'mag', this.gloved);
    vPouch.copy(POUCH).applyMatrix4(mRootInv).applyMatrix4(mObjectInv.copy(mObject).invert());
    if (pump) sampleShotgun(pump, fore, mag, vPouch, this.reload);
    else sampleReload(weaponId, reloadU, fore, mag, vPouch, this.reload);
    this.handL.solve(mTarget.multiplyMatrices(mObject, this.reload.hand), POLE_L, 'extend', WEAPON_MAX_WRIST_BEND, WEAPON_WRIST_BIAS);
    this.handL.poseFingers(fore.fingers, mag.fingers, this.reload.hold);
    this.carryMagazine(rig);
  }

  /**
   * One hand on the knife, the other kept up as a guard. `lift` raises the guard hand (m);
   * the shoulders go only part of the way with a swing, the arm does the rest.
   */
  applyKnifePose(rig: WeaponViewModelRig, restPos: THREE.Vector3, lift: number): void {
    if (this.disposed) return;
    const { group, weaponId } = rig;
    const dx = group.position.x - restPos.x;
    const dy = group.position.y - restPos.y;
    this.placeShoulders(dx * 0.35, dy * 0.6, (group.position.z - restPos.z) * 0.5);
    group.updateMatrix();
    mObject.makeScale(VM_SCALE, VM_SCALE, VM_SCALE).premultiply(group.matrix).premultiply(mRootInv);

    const right = resolveGrip(weaponId, 'right', this.gloved);
    mTarget.multiplyMatrices(mObject, right.hand);
    this.handR.solve(this.toward(this.reach?.right), POLE_R, 'extend', WEAPON_MAX_WRIST_BEND, WEAPON_WRIST_BIAS);
    this.handR.poseFingers(right.fingers);
    this.loosen(this.handR, right.fingers, this.reach?.right);

    // Camera space, before the arms' own scale.
    GUARD.hand.decompose(vHold, qHold, vScale);
    vHold.multiplyScalar(VM_SCALE);
    vHold.x -= dx * 0.12;
    vHold.y += lift + dy * 0.5;
    mTarget.compose(vHold, qHold, vScale.setScalar(VM_SCALE)).premultiply(mRootInv);
    this.handL.solve(this.toward(this.reach?.left), POLE_L, 'extend', WEAPON_MAX_WRIST_BEND, WEAPON_WRIST_BIAS);
    this.handL.poseFingers(GUARD.fingers);
    this.loosen(this.handL, GUARD.fingers, this.reach?.left);
  }

  private seatMagazine(rig: WeaponViewModelRig): void {
    if (!rig.magazine) return;
    rig.magazine.visible = true;
    rig.magazine.position.copy(rig.magazineRestPos);
    rig.magazine.rotation.copy(rig.magazineRestRot);
  }

  /** Apply the socket-space magazine displacement inside the GLB's own (fitted) space. */
  private carryMagazine(rig: WeaponViewModelRig): void {
    const mag = rig.magazine;
    if (!mag) return;
    if (!this.reload.detached) {
      this.seatMagazine(rig);
      return;
    }
    const { scale, pos } = WEAPON_3D_CONFIGS[rig.weaponId].socketFit;
    vFit.set(pos[0], pos[1], pos[2]);
    this.reload.magazine.decompose(vMag, mag.quaternion, vScale);
    vMag.add(vShift.copy(vFit).applyQuaternion(mag.quaternion)).sub(vFit).multiplyScalar(1 / scale);
    mag.position.copy(rig.magazineRestPos).applyQuaternion(mag.quaternion).add(vMag);
    mag.visible = this.reload.magazineVisible;
  }

  /**
   * Hold, prime and throw. The grenade follows an authored camera-space path; the right palm
   * stays closed on it until release while the left hand draws the pin, then balances the throw.
   */
  applyGrenadePose(
    kind: GrenadeKind,
    parts: GrenadeParts,
    mode: 'over' | 'under',
    primeT: number,
    throwing: boolean,
    throwT: number,
  ): void {
    if (this.disposed) return;
    const s = this.grenade;
    sampleGrenade(kind, mode, primeT, throwing, throwT, this.gloved, s);
    this.placeShoulders(0, 0, 0);

    const { root, pullPinRing, safetySpoon } = parts;
    s.body.decompose(root.position, root.quaternion, root.scale);
    root.visible = s.visible;

    const right = resolveGrip(kind, 'right', this.gloved);
    mTarget.multiplyMatrices(mRootInv, s.rightHand);
    this.handR.solve(this.toward(this.reach?.right), GRENADE_POLE_R, 'extend', GRENADE_MAX_WRIST_BEND, GRENADE_WRIST_BIAS);
    this.handR.poseFingers(right.fingers, RELEASE.fingers, s.open);

    const hook = resolveGrip(kind, 'pin', this.gloved);
    const pinch = resolveGrip(kind, 'pull', this.gloved);
    mTarget.multiplyMatrices(mRootInv, s.leftHand);
    this.handL.solve(this.toward(this.reach?.left), GRENADE_POLE_L, 'extend', GRENADE_MAX_WRIST_BEND, GRENADE_WRIST_BIAS);
    if (s.guide > 0) this.handL.poseFingers(pinch.fingers, GUIDE.fingers, s.guide);
    else this.handL.poseFingers(hook.fingers, pinch.fingers, s.pinch);
    this.loosen(this.handL, hook.fingers, this.reach?.left);

    pullPinRing.visible = s.ringVisible;
    seatPart(pullPinRing, parts.pinRestPos, s.ring);
    if (parts.pullRingLoop) parts.pullRingLoop.quaternion.copy(s.ringLoop);
    seatPart(safetySpoon, parts.spoonRestPos, s.spoon);
    if (kind === 'fire') lightRag(root, throwing || primeT >= BOTTLE_RAG_LIT);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unmountSlot('shirt');
    this.unmountSlot('gloves');
    this.skeleton.dispose();
    this.root.removeFromParent();
  }
}
