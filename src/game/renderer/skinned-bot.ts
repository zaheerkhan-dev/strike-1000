/**
 * AAA Modular SkinnedMesh character rig + bind-pose-agnostic bone solver for Strike 1000.
 *
 * Loads modular PUBG-style character outfits (`BaseOperator` + 7 detachable slots
 * bound to ONE shared 19-bone `OperatorRig` skeleton via `ModularOperatorRig`) and
 * drives the real `THREE.Bone` hierarchy from:
 *   - Living combat pose (directional locomotion, cover-matched kneel crouch,
 *     bladed torso aim, gaze stabilisation, hit flinch, reload, clavicle follow,
 *     twist-free orthonormal 2-bone arm IK, gloved wrist alignment, and live
 *     V2 knee-pad corrective morphs).
 *   - Death ragdoll (drives all 19 bones + knee morphs directly from our
 *     15-particle zero-dancing Verlet `Ragdoll` with twist-free bend planes and
 *     exact anatomical floor clearance).
 */
import * as THREE from '../three';
import type { Team, WeaponId } from '../types';
import { getBotWeapon } from './bot-weapons';
import { hasAuthoredWeapon, loadWeaponWorldLod } from './weapon-models';
import {
  getDefaultTeamLoadout,
  type CharacterLoadout,
} from './character-catalog';
import {
  disposeCharacterAssets,
  loadOperatorAnimations,
  preloadLoadoutAssets,
  type LoadedLoadoutBundle,
  type OperatorAnimationPack,
} from './character-assets';
import { ModularOperatorRig } from './character-assembler';
import { OperatorAnimator, type AnimatedPoseInput } from './operator-animator';
import {
  Ragdoll,
  RG_CHEST,
  RG_ELBOW_L,
  RG_ELBOW_R,
  RG_FOOT_L,
  RG_FOOT_R,
  RG_HAND_L,
  RG_HAND_R,
  RG_HEAD,
  RG_HIP_L,
  RG_HIP_R,
  RG_KNEE_L,
  RG_KNEE_R,
  RG_PELVIS,
  RG_SHOULDER_L,
  RG_SHOULDER_R,
} from './ragdoll';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.171.0/examples/jsm/loaders/GLTFLoader.js';

export const WEAPON_GLB_URLS: Partial<Record<WeaponId, string>> = {};

/* ----------------------------------------------------------- asset cache */

export interface CachedCharacter {
  readonly loadout: CharacterLoadout;
  readonly bundle: LoadedLoadoutBundle;
  readonly animations: OperatorAnimationPack | null;
  readonly hipsHeight: number;
}

const charCache = new Map<Team, CachedCharacter>();
const charPromises = new Map<Team, Promise<CachedCharacter | null>>();
const weaponGlbCache = new Map<WeaponId, THREE.Group>();
const weaponGlbPromises = new Map<WeaponId, Promise<THREE.Group | null>>();
let botAssetGen = 0;

let gltfLoaderPromise: Promise<{ loadAsync: (url: string) => Promise<{ scene: THREE.Group }> }> | null = null;

async function getLoader(): Promise<{ loadAsync: (url: string) => Promise<{ scene: THREE.Group }> }> {
  if (!gltfLoaderPromise) {
    gltfLoaderPromise = import(GLTF_LOADER_URL)
      .then((mod) => new mod.GLTFLoader())
      .catch((err) => {
        gltfLoaderPromise = null;
        throw err;
      });
  }
  return gltfLoaderPromise;
}

/** Tune imported legacy weapon GLB materials when falling back to external URLs. */
function polishWeaponMaterials(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) continue;
      if (std.map) {
        std.map.colorSpace = THREE.SRGBColorSpace;
        std.map.anisotropy = 4;
      }
      std.envMapIntensity = 0.85;
      std.needsUpdate = true;
    }
  });
}

/** Preload modular team character assets once per match; returns null cleanly if a team has no modular kit yet. */
export function loadSkinnedCharacter(team: Team): Promise<CachedCharacter | null> {
  const loadout = getDefaultTeamLoadout(team);
  if (!loadout) return Promise.resolve(null);

  const existing = charCache.get(team);
  if (existing) return Promise.resolve(existing);

  let p = charPromises.get(team);
  if (!p) {
    const gen = botAssetGen;
    p = (async () => {
      try {
        const [bundle, animations] = await Promise.all([
          preloadLoadoutAssets(loadout),
          loadOperatorAnimations().catch((err) => {
            console.warn('[skinned-bot] V9 animation pack failed to load, falling back to procedural IK:', err);
            return null;
          }),
        ]);
        if (gen !== botAssetGen) return null;
        const entry: CachedCharacter = {
          loadout,
          bundle,
          animations,
          hipsHeight: bundle.base.hipsHeight,
        };
        charCache.set(team, entry);
        return entry;
      } catch (err) {
        if (gen === botAssetGen) charPromises.delete(team);
        console.warn(`[skinned-bot] Failed to load modular ${team} character:`, err);
        return null;
      }
    })();
    charPromises.set(team, p);
  }
  return p;
}

/** Load high-detail embedded `LOD2` world weapon fitted to `BotWeaponSpec` bounds. */
export function loadWorldWeaponGlb(id: WeaponId): Promise<THREE.Group | null> {
  const existing = weaponGlbCache.get(id);
  if (existing) return Promise.resolve(existing);

  const authored = hasAuthoredWeapon(id);
  const url = WEAPON_GLB_URLS[id];
  if (!authored && !url) return Promise.resolve(null);

  let p = weaponGlbPromises.get(id);
  if (!p) {
    const gen = botAssetGen;
    p = (async () => {
      try {
        const targetSpec = getBotWeapon(id);
        targetSpec.geo.computeBoundingBox();
        const targetBox = targetSpec.geo.boundingBox!;

        if (authored) {
          const worldLod = await loadWeaponWorldLod(id, targetBox);
          if (gen !== botAssetGen) return null;
          if (worldLod) weaponGlbCache.set(id, worldLod);
          return worldLod;
        }

        const loader = await getLoader();
        const gltf = await loader.loadAsync(url!);
        if (gen !== botAssetGen) return null;
        const root = gltf.scene;
        polishWeaponMaterials(root);
        root.updateMatrixWorld(true);

        const rawBox = new THREE.Box3().setFromObject(root);
        const rawSize = rawBox.getSize(new THREE.Vector3());
        const holder = new THREE.Group();
        if (rawSize.x >= rawSize.z && rawSize.x >= rawSize.y) {
          root.rotation.y = Math.PI / 2;
        }
        holder.add(root);
        holder.updateMatrixWorld(true);

        const targetSize = targetBox.getSize(new THREE.Vector3());
        const curBox = new THREE.Box3().setFromObject(holder);
        const curSize = curBox.getSize(new THREE.Vector3());
        const s = targetSize.z / Math.max(1e-4, curSize.z);
        holder.scale.setScalar(s);
        holder.updateMatrixWorld(true);

        const fitBox = new THREE.Box3().setFromObject(holder);
        const fitCenter = fitBox.getCenter(new THREE.Vector3());
        const tgtCenter = targetBox.getCenter(new THREE.Vector3());
        holder.position.set(
          tgtCenter.x - fitCenter.x,
          tgtCenter.y - fitCenter.y,
          tgtCenter.z - fitCenter.z,
        );

        const wrap = new THREE.Group();
        wrap.add(holder);
        if (gen !== botAssetGen) return null;
        weaponGlbCache.set(id, wrap);
        return wrap;
      } catch {
        if (gen === botAssetGen) weaponGlbPromises.delete(id);
        return null;
      }
    })();
    weaponGlbPromises.set(id, p);
  }
  return p;
}

/* ----------------------------------------------------------- bone utils */

function findBone(root: THREE.Object3D, names: readonly string[]): THREE.Bone | null {
  let found: THREE.Bone | null = null;
  const lower = names.map((n) => n.toLowerCase());
  root.traverse((o) => {
    if (found) return;
    const b = o as THREE.Bone;
    if (b.isBone && lower.includes(b.name.toLowerCase())) found = b;
  });
  return found;
}

interface BoneRest {
  bone: THREE.Bone;
  bindLocalPos: THREE.Vector3;
  bindLocalQuat: THREE.Quaternion;
  bindWorldPos: THREE.Vector3;
  bindWorldQuat: THREE.Quaternion;
  /** Unit vector from this bone to its primary child in bind pose (model space). */
  bindDir: THREE.Vector3;
  /** Orthonormal bind-pose lateral reference axis (model space) for twist-free aiming. */
  bindLateral: THREE.Vector3;
  /** Inverse of the bind-pose orthonormal basis `(bindDir, bindLateral, bindDir × bindLateral)`. */
  bindFrameInv: THREE.Matrix4;
  /** Length from this bone to its primary child in bind pose. */
  len: number;
}

/** Anatomical clearance radius (m) per bone for accurate skinned corpse floor contact. */
interface FloorProbe {
  bone: THREE.Bone;
  radius: number;
}

export interface SkinnedPoseInput {
  yaw: number;
  pitch: number;
  crouch: number;
  move: number;
  hipY: number;
  hipX: number;
  hipZ: number;
  pelvisYaw: number;
  pelvisList: number;
  spinePitch: number;
  spineYaw: number;
  spineRoll: number;
  torsoPitch: number;
  torsoYaw: number;
  torsoRoll: number;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  legLHip: number;
  legLKnee: number;
  legLAnkle: number;
  legLSpread: number;
  legRHip: number;
  legRKnee: number;
  legRAnkle: number;
  legRSpread: number;
  /** Right & left weapon hand targets in world space. */
  gripRWorld: THREE.Vector3;
  gripLWorld: THREE.Vector3;
  /** M84 flashbang blinded ease (0..1) — lifts left elbow & opens palm over goggles. */
  blinded?: number;
  /** Far-distance LOD throttle: skips non-essential knee morph updates on distant bots. */
  farDetail?: boolean;
}

export class SkinnedBotRig {
  readonly root = new THREE.Group();
  readonly operator: ModularOperatorRig;
  readonly animator: OperatorAnimator | null;
  readonly weaponSocket: THREE.Group | null;
  readonly hipsHeight: number;

  private hips: BoneRest;
  private hipsParentBindQ = new THREE.Quaternion();
  private hipsParentInvM = new THREE.Matrix4();
  private spine: BoneRest;
  private chest: BoneRest;
  private neck: BoneRest | null;
  private head: BoneRest;

  private clavicleL: BoneRest | null;
  private armL: BoneRest;
  private foreL: BoneRest;
  private handL: BoneRest | null;
  private clavicleR: BoneRest | null;
  private armR: BoneRest;
  private foreR: BoneRest;
  private handR: BoneRest | null;

  private thighL: BoneRest;
  private shinL: BoneRest;
  private footL: BoneRest;
  private thighR: BoneRest;
  private shinR: BoneRest;
  private footR: BoneRest;

  private allBones: BoneRest[] = [];
  private floorProbes: FloorProbe[] = [];

  constructor(cached: CachedCharacter) {
    this.operator = ModularOperatorRig.fromPreloaded(cached.bundle, cached.loadout);
    const cloned = this.operator.root;
    this.root.add(cloned);
    this.hipsHeight = cached.hipsHeight;
    this.root.updateMatrixWorld(true);

    const req = (names: readonly string[]): THREE.Bone => {
      const b = findBone(cloned, names);
      if (!b) throw new Error(`Missing required bone: ${names[0]}`);
      return b;
    };
    const opt = (names: readonly string[]): THREE.Bone | null => findBone(cloned, names);

    const bHips = req(['Hips', 'mixamorigHips', 'pelvis']);
    if (bHips.parent) {
      bHips.parent.getWorldQuaternion(this.hipsParentBindQ);
      this.hipsParentInvM.copy(bHips.parent.matrixWorld).invert();
    }
    const bSpine = req(['Spine', 'mixamorigSpine']);
    const bChest = req(['Spine2', 'Spine1', 'Chest', 'mixamorigSpine2']);
    const bNeck = opt(['Neck', 'mixamorigNeck']);
    const bHead = req(['Head', 'mixamorigHead']);

    const bClavL = opt(['LeftShoulder', 'mixamorigLeftShoulder', 'Clavicle_L']);
    const bArmL = req(['LeftArm', 'mixamorigLeftArm', 'UpperArm_L']);
    const bForeL = req(['LeftForeArm', 'mixamorigLeftForeArm', 'ForeArm_L']);
    const bHandL = opt(['LeftHand', 'mixamorigLeftHand', 'Hand_L']);

    const bClavR = opt(['RightShoulder', 'mixamorigRightShoulder', 'Clavicle_R']);
    const bArmR = req(['RightArm', 'mixamorigRightArm', 'UpperArm_R']);
    const bForeR = req(['RightForeArm', 'mixamorigRightForeArm', 'ForeArm_R']);
    const bHandR = opt(['RightHand', 'mixamorigRightHand', 'Hand_R']);

    const bThighL = req(['LeftUpLeg', 'mixamorigLeftUpLeg', 'Thigh_L']);
    const bShinL = req(['LeftLeg', 'mixamorigLeftLeg', 'Shin_L']);
    const bFootL = req(['LeftFoot', 'mixamorigLeftFoot', 'Foot_L']);

    const bThighR = req(['RightUpLeg', 'mixamorigRightUpLeg', 'Thigh_R']);
    const bShinR = req(['RightLeg', 'mixamorigRightLeg', 'Shin_R']);
    const bFootR = req(['RightFoot', 'mixamorigRightFoot', 'Foot_R']);

    const makeRest = (
      b: THREE.Bone,
      child: THREE.Bone | null,
      fallbackDir: THREE.Vector3,
      fallbackLen: number,
      lateralHint: THREE.Vector3,
    ): BoneRest => {
      const wp = new THREE.Vector3();
      const wq = new THREE.Quaternion();
      b.getWorldPosition(wp);
      b.getWorldQuaternion(wq);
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

      // Build orthonormal bind-pose frame (dir, lat, third) so limbs rotate cleanly without axial twist
      const lat = lateralHint.clone().addScaledVector(dir, -lateralHint.dot(dir));
      if (lat.lengthSq() < 1e-5) {
        lat.set(0, 0, -1).addScaledVector(dir, dir.z);
      }
      lat.normalize();
      const third = new THREE.Vector3().crossVectors(dir, lat).normalize();
      const bindFrameInv = new THREE.Matrix4().makeBasis(dir, lat, third).transpose();

      const rest: BoneRest = {
        bone: b,
        bindLocalPos: b.position.clone(),
        bindLocalQuat: b.quaternion.clone(),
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

    const rightHint = new THREE.Vector3(1, 0, 0);
    const backHint = new THREE.Vector3(0, 0, 1);

    this.hips = makeRest(bHips, bSpine, new THREE.Vector3(0, 1, 0), 0.14, rightHint);
    this.spine = makeRest(bSpine, bChest, new THREE.Vector3(0, 1, 0), 0.22, rightHint);
    this.chest = makeRest(bChest, bNeck ?? bHead, new THREE.Vector3(0, 1, 0), 0.24, rightHint);
    this.neck = bNeck ? makeRest(bNeck, bHead, new THREE.Vector3(0, 1, 0), 0.1, rightHint) : null;
    this.head = makeRest(bHead, null, new THREE.Vector3(0, 1, 0), 0.16, rightHint);

    // Arms: elbow bends toward +Z (back) in bind A-pose -> backHint defines consistent elbow plane!
    this.clavicleL = bClavL ? makeRest(bClavL, bArmL, new THREE.Vector3(-1, 0, 0), 0.18, backHint) : null;
    this.armL = makeRest(bArmL, bForeL, new THREE.Vector3(-0.62, -0.78, 0.06), 0.292, backHint);
    this.foreL = makeRest(bForeL, bHandL, new THREE.Vector3(-0.5, -0.71, -0.49), 0.271, backHint);
    this.handL = bHandL ? makeRest(bHandL, null, new THREE.Vector3(-0.5, -0.71, -0.49), 0.08, backHint) : null;

    this.clavicleR = bClavR ? makeRest(bClavR, bArmR, new THREE.Vector3(1, 0, 0), 0.18, backHint) : null;
    this.armR = makeRest(bArmR, bForeR, new THREE.Vector3(0.62, -0.78, 0.06), 0.292, backHint);
    this.foreR = makeRest(bForeR, bHandR, new THREE.Vector3(0.5, -0.71, -0.49), 0.271, backHint);
    this.handR = bHandR ? makeRest(bHandR, null, new THREE.Vector3(0.5, -0.71, -0.49), 0.08, backHint) : null;

    // Legs: knee hinge axis points along +X (rightHint)
    this.thighL = makeRest(bThighL, bShinL, new THREE.Vector3(0, -1, 0), 0.421, rightHint);
    this.shinL = makeRest(bShinL, bFootL, new THREE.Vector3(0, -1, 0), 0.435, rightHint);
    this.footL = makeRest(bFootL, null, new THREE.Vector3(0, 0, -1), 0.18, rightHint);

    this.thighR = makeRest(bThighR, bShinR, new THREE.Vector3(0, -1, 0), 0.421, rightHint);
    this.shinR = makeRest(bShinR, bFootR, new THREE.Vector3(0, -1, 0), 0.435, rightHint);
    this.footR = makeRest(bFootR, null, new THREE.Vector3(0, 0, -1), 0.18, rightHint);

    this.floorProbes = [
      { bone: bHips, radius: 0.11 },
      { bone: bChest, radius: 0.145 },
      { bone: bHead, radius: 0.13 },
      { bone: bArmL, radius: 0.075 },
      { bone: bForeL, radius: 0.06 },
      { bone: bArmR, radius: 0.075 },
      { bone: bForeR, radius: 0.06 },
      { bone: bShinL, radius: 0.075 },
      { bone: bFootL, radius: 0.078 },
      { bone: bShinR, radius: 0.075 },
      { bone: bFootR, radius: 0.078 },
    ];
    if (bHandL) this.floorProbes.push({ bone: bHandL, radius: 0.045 });
    if (bHandR) this.floorProbes.push({ bone: bHandR, radius: 0.045 });

    // Attach baked 20-clip V9 OperatorAnimator + WeaponSocket directly onto RightHand
    if (cached.animations) {
      this.animator = new OperatorAnimator(this.operator, cached.animations);
      this.weaponSocket = this.animator.weaponSocket;
    } else {
      this.animator = null;
      this.weaponSocket = null;
    }
  }

  /** Drive the skinned rig using the 20-clip baked V9 AnimationMixer + grip morphs. */
  applyAnimated(input: AnimatedPoseInput): void {
    this.animator?.update(input);
  }

  /** Pause the AnimationMixer & relax grip morphs cleanly before Verlet ragdoll takes over. */
  suspendForRagdoll(): void {
    this.animator?.suspendForRagdoll();
  }

  /** Register a socket-mounted M4A1/AK-47 clone so its magazine detaches smoothly during reload. */
  registerSocketWeapon(weaponId: WeaponId, weaponClone: THREE.Object3D): void {
    this.animator?.registerSocketWeapon(weaponId, weaponClone);
  }

  /** Reset V9 AnimationMixer cleanly on respawn. */
  resetAnimator(): void {
    this.animator?.reset();
  }

  /** Forward far-distance accessory culling to the modular outfit rig. */
  setFarDetail(far: boolean): void {
    this.operator.setFarDetail(far);
  }

  /** Reset every bone and corrective knee morph back to exact imported bind pose. */
  resetToBind(): void {
    for (let i = 0; i < this.allBones.length; i++) {
      const r = this.allBones[i];
      r.bone.position.copy(r.bindLocalPos);
      r.bone.quaternion.copy(r.bindLocalQuat);
    }
    this.operator.resetKneeCorrectives();
    this.operator.resetGripWeights();
  }

  /** Lowest skinned body Y in world space (<= 0), using 13 anatomical bone clearance spheres. */
  getFloorDepth(): number {
    // Update ancestors (BotModel.group -> BotModel.root) AND children so probe Y never uses stale previous-frame lift!
    this.root.updateWorldMatrix(true, true);
    let minY = 0;
    for (let i = 0; i < this.floorProbes.length; i++) {
      const p = this.floorProbes[i];
      p.bone.getWorldPosition(vTmp);
      const bottom = vTmp.y - p.radius;
      if (bottom < minY) minY = bottom;
    }
    return minY;
  }

  /** World-space point directly in front of the CT smoked goggles for blinded hand-shielding IK. */
  getGoggleShieldTarget(out: THREE.Vector3): THREE.Vector3 {
    this.head.bone.getWorldPosition(out);
    this.head.bone.getWorldQuaternion(qTmp);
    // Convert head bone world orientation into character-forward delta so +Z/-Z stays exact
    qHeadDelta.copy(qTmp).multiply(qTmp2.copy(this.head.bindWorldQuat).invert());
    vTmp.set(0.015, 0.035, -0.22).applyQuaternion(qHeadDelta);
    return out.add(vTmp);
  }

  /**
   * Apply a delta rotation (defined in character-root space) on top of a bone's
   * bind pose, automatically handling any Blender/glTF bone-roll convention.
   */
  private applyBoneWorldDelta(
    rest: BoneRest,
    parentWorldQ: THREE.Quaternion,
    deltaQ: THREE.Quaternion,
    outWorldQ: THREE.Quaternion,
  ): void {
    outWorldQ.copy(deltaQ).multiply(rest.bindWorldQuat);
    rest.bone.quaternion.copy(parentWorldQ).invert().multiply(outWorldQ);
  }

  /**
   * Twist-free orthonormal limb segment alignment: maps `(rest.bindDir, rest.bindLateral)`
   * cleanly onto `(targetDir, lateralHint)` in character-root space, eliminating forearm
   * pretzel twists and upside-down knee pads across every pose & ragdoll fall.
   */
  private aimBoneTwistFree(
    rest: BoneRest,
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
      m4.makeBasis(targetDir, vLat, vThird).multiply(rest.bindFrameInv);
      qSwing.setFromRotationMatrix(m4);
      outWorldQ.copy(qSwing).multiply(rest.bindWorldQuat);
    }
    rest.bone.quaternion.copy(parentWorldQ).invert().multiply(outWorldQ);
  }

  /** Drive the skinned mesh in living combat stance (walk, crouch, aim, twist-free IK rifle hold). */
  applyLiving(s: SkinnedPoseInput): void {
    this.resetToBind();

    // 1. Hips translation (relative to neutral standing 0.90 m, scaled to rig leg length) + pelvis yaw/list
    const hipDy = (s.hipY - 0.9) * (this.hipsHeight / 0.9);
    vTmp.set(
      this.hips.bindWorldPos.x + s.hipX,
      this.hips.bindWorldPos.y + hipDy,
      this.hips.bindWorldPos.z + s.hipZ,
    );
    this.hips.bone.position.copy(vTmp).applyMatrix4(this.hipsParentInvM);

    eTmp.set(0, s.pelvisYaw, s.pelvisList, 'XYZ');
    qDelta.setFromEuler(eTmp);
    this.applyBoneWorldDelta(this.hips, this.hipsParentBindQ, qDelta, qHipsW);

    // 2. Spine & upper chest (compose cumulatively on top of pelvis)
    eTmp.set(s.spinePitch, s.spineYaw, s.spineRoll, 'XYZ');
    qDelta2.setFromEuler(eTmp).premultiply(qDelta);
    this.applyBoneWorldDelta(this.spine, qHipsW, qDelta2, qSpineW);

    eTmp.set(s.torsoPitch, s.torsoYaw, s.torsoRoll, 'XYZ');
    qDelta3.setFromEuler(eTmp).premultiply(qDelta2);
    this.applyBoneWorldDelta(this.chest, qSpineW, qDelta3, qChestW);

    // 3. Neck & Head
    let headParentQ = qChestW;
    if (this.neck) {
      eTmp.set(s.headPitch * 0.35, s.headYaw * 0.35, s.headRoll * 0.35, 'XYZ');
      qDelta4.setFromEuler(eTmp).premultiply(qDelta3);
      this.applyBoneWorldDelta(this.neck, qChestW, qDelta4, qNeckW);
      headParentQ = qNeckW;
    }
    eTmp.set(s.headPitch, s.headYaw, s.headRoll, 'XYZ');
    qDelta4.setFromEuler(eTmp).premultiply(qDelta3);
    this.applyBoneWorldDelta(this.head, headParentQ, qDelta4, qHeadW);

    // 4. Gentle ergonomic clavicle roll-in toward the rifle (reduces combat-shirt armpit stretch)
    const blind = s.blinded ?? 0;
    if (this.clavicleL) {
      eTmp.set(0.05 + blind * 0.14, 0.16, 0.06 + blind * 0.12, 'XYZ');
      qDelta4.setFromEuler(eTmp).premultiply(qDelta3);
      this.applyBoneWorldDelta(this.clavicleL, qChestW, qDelta4, qClavLW);
    }
    if (this.clavicleR) {
      eTmp.set(0.05, -0.14, -0.05, 'XYZ');
      qDelta4.setFromEuler(eTmp).premultiply(qDelta3);
      this.applyBoneWorldDelta(this.clavicleR, qChestW, qDelta4, qClavRW);
    }

    // 5. Legs (hip pitch + spread, knee flexion, ankle dorsiflexion)
    this.applyLivingLeg(
      this.thighL, this.shinL, this.footL,
      qDelta, qHipsW,
      s.legLHip, s.legLKnee, s.legLAnkle, s.legLSpread,
    );
    this.applyLivingLeg(
      this.thighR, this.shinR, this.footR,
      qDelta, qHipsW,
      s.legRHip, s.legRKnee, s.legRAnkle, s.legRSpread,
    );

    // 6. Drive Astra's V2 knee-flexion corrective morph targets (skipped on far bots for extra speed)
    if (!s.farDetail) {
      this.operator.updateKneeCorrectives();
    }

    // 7. Real-time twist-free 2-bone arm IK from A-pose shoulders straight onto weapon grips / goggles!
    // Only update ancestors up to shoulder joints + hoist mInvRoot / qInvRoot once for both arms!
    this.armL.bone.updateWorldMatrix(true, false);
    this.armR.bone.updateWorldMatrix(true, false);
    mInvRoot.copy(this.root.matrixWorld).invert();
    this.root.getWorldQuaternion(qInvRoot).invert();
    this.solveSkinnedArmIK(
      this.armL,
      this.foreL,
      this.handL,
      this.clavicleL ? qClavLW : qChestW,
      s.gripLWorld,
      -0.88,
      -0.6 + blind * 0.85,
      0.35 - blind * 0.55,
      -1,
      blind,
    );
    this.solveSkinnedArmIK(
      this.armR,
      this.foreR,
      this.handR,
      this.clavicleR ? qClavRW : qChestW,
      s.gripRWorld,
      0.88,
      -0.6,
      0.35,
      1,
      0,
    );
  }

  private applyLivingLeg(
    thigh: BoneRest,
    shin: BoneRest,
    foot: BoneRest,
    pelvisDeltaQ: THREE.Quaternion,
    hipsWorldQ: THREE.Quaternion,
    hipPitch: number,
    kneeBend: number,
    ankleAngle: number,
    spreadRoll: number,
  ): void {
    eTmp.set(hipPitch, 0, spreadRoll, 'XYZ');
    qLeg1.copy(pelvisDeltaQ).multiply(qTmp.setFromEuler(eTmp));
    this.applyBoneWorldDelta(thigh, hipsWorldQ, qLeg1, qThighW);

    eTmp.set(-kneeBend, 0, 0, 'XYZ');
    qLeg2.copy(qLeg1).multiply(qTmp.setFromEuler(eTmp));
    this.applyBoneWorldDelta(shin, qThighW, qLeg2, qShinW);

    eTmp.set(-ankleAngle, 0, 0, 'XYZ');
    qLeg3.copy(qLeg2).multiply(qTmp.setFromEuler(eTmp));
    this.applyBoneWorldDelta(foot, qShinW, qLeg3, qFootW);
  }

  /**
   * Twist-free 2-bone arm IK in model-root space that folds the A-pose shoulders,
   * elbows, and gloved wrists cleanly onto the weapon grips (or goggle shield).
   */
  private solveSkinnedArmIK(
    arm: BoneRest,
    fore: BoneRest,
    hand: BoneRest | null,
    fallbackParentQ: THREE.Quaternion,
    targetWorld: THREE.Vector3,
    poleX: number,
    poleY: number,
    poleZ: number,
    side: -1 | 1,
    blinded: number,
  ): void {
    vTarget.copy(targetWorld).applyMatrix4(mInvRoot);

    arm.bone.getWorldPosition(vShoulder).applyMatrix4(mInvRoot);
    const parentBone = arm.bone.parent;
    if (parentBone) {
      parentBone.getWorldQuaternion(qParentArm);
      qParentArm.premultiply(qInvRoot);
    } else {
      qParentArm.copy(fallbackParentQ);
    }

    const a = arm.len;
    const b = fore.len + 0.055; // wrist -> gloved palm grip centre

    vTo.copy(vTarget).sub(vShoulder);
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

    vUpperDir.copy(vTo).multiplyScalar(Math.cos(alpha)).addScaledVector(vPerp, Math.sin(alpha)).normalize();
    vElbow.copy(vShoulder).addScaledVector(vUpperDir, a);
    vForeDir.copy(vTarget).sub(vElbow);
    if (vForeDir.lengthSq() < 1e-6) vForeDir.copy(vUpperDir);
    else vForeDir.normalize();

    // Elbow outward hint points from elbow away from shoulder-to-target chord (= vPerp -> matches bind +Z elbow back!)
    this.aimBoneTwistFree(arm, qParentArm, vUpperDir, vPerp, qArmW);
    if (side === -1) {
      // Natural anatomical forearm supination when cradling the rifle handguard (palm turns upward under rail),
      // smoothly blending back to pronated palm-shield orientation when blinded by an M84 flashbang!
      const supinateAngle = 1.05 * (1 - blinded);
      qSupinate.setFromAxisAngle(vForeDir, supinateAngle);
      vForeLat.copy(vPerp).applyQuaternion(qSupinate);
      this.aimBoneTwistFree(fore, qArmW, vForeDir, vForeLat, qForeW);
    } else {
      this.aimBoneTwistFree(fore, qArmW, vForeDir, vPerp, qForeW);
    }

    // Subtle anatomical wrist pose so tactical gloves wrap naturally onto pistol grip & handguard
    if (hand) {
      if (side === 1) {
        // Right trigger hand: natural inward trigger-finger alignment on pistol grip
        eTmp.set(-0.12, 0.08, -0.06, 'XYZ');
      } else {
        // Left support hand: cradled palm under handguard (or flattened shield palm when blinded)
        eTmp.set(0.06 - blinded * 0.22, 0.08 + blinded * 0.14, 0.16 - blinded * 0.28, 'XYZ');
      }
      qTmp.setFromEuler(eTmp);
      hand.bone.quaternion.copy(hand.bindLocalQuat).multiply(qTmp);
    }
  }

  /**
   * Snapshot the live SkinnedMesh bone world positions into the 15-particle
   * Verlet `Ragdoll` seed buffer so the death handover has zero visual pop.
   */
  captureRagdollSeed(flat: Float32Array): void {
    this.root.updateMatrixWorld(true);
    const put = (idx: number, b: THREE.Bone): void => {
      b.getWorldPosition(vTmp);
      flat[idx * 3] = vTmp.x;
      flat[idx * 3 + 1] = vTmp.y;
      flat[idx * 3 + 2] = vTmp.z;
    };

    put(RG_PELVIS, this.hips.bone);
    put(RG_CHEST, this.chest.bone);
    put(RG_HEAD, this.head.bone);
    put(RG_SHOULDER_L, this.armL.bone);
    put(RG_ELBOW_L, this.foreL.bone);
    if (this.handL) {
      put(RG_HAND_L, this.handL.bone);
    } else {
      this.foreL.bone.getWorldPosition(vTmp);
      flat[RG_HAND_L * 3] = vTmp.x;
      flat[RG_HAND_L * 3 + 1] = vTmp.y - 0.25;
      flat[RG_HAND_L * 3 + 2] = vTmp.z;
    }
    put(RG_SHOULDER_R, this.armR.bone);
    put(RG_ELBOW_R, this.foreR.bone);
    if (this.handR) {
      put(RG_HAND_R, this.handR.bone);
    } else {
      this.foreR.bone.getWorldPosition(vTmp);
      flat[RG_HAND_R * 3] = vTmp.x;
      flat[RG_HAND_R * 3 + 1] = vTmp.y - 0.25;
      flat[RG_HAND_R * 3 + 2] = vTmp.z;
    }
    put(RG_HIP_L, this.thighL.bone);
    put(RG_KNEE_L, this.shinL.bone);
    put(RG_FOOT_L, this.footL.bone);
    put(RG_HIP_R, this.thighR.bone);
    put(RG_KNEE_R, this.shinR.bone);
    put(RG_FOOT_R, this.footR.bone);
  }

  /**
   * Drive all 19 bones + V2 knee morphs of the SkinnedMesh directly from our
   * solved 15-particle Verlet `Ragdoll` (seamless realistic corpses, zero twists!).
   */
  applyFromRagdoll(rag: Ragdoll, groupX: number, groupZ: number): void {
    this.resetToBind();

    // 1. Torso & Pelvis orientation basis from the cross-braced ragdoll cage
    vUp.set(
      rag.x[RG_CHEST] - rag.x[RG_PELVIS],
      rag.y[RG_CHEST] - rag.y[RG_PELVIS],
      rag.z[RG_CHEST] - rag.z[RG_PELVIS],
    ).normalize();

    vShR.set(
      rag.x[RG_SHOULDER_R] - rag.x[RG_SHOULDER_L],
      rag.y[RG_SHOULDER_R] - rag.y[RG_SHOULDER_L],
      rag.z[RG_SHOULDER_R] - rag.z[RG_SHOULDER_L],
    );
    vHipR.set(
      rag.x[RG_HIP_R] - rag.x[RG_HIP_L],
      rag.y[RG_HIP_R] - rag.y[RG_HIP_L],
      rag.z[RG_HIP_R] - rag.z[RG_HIP_L],
    );

    vRight.copy(vHipR).multiplyScalar(0.65).addScaledVector(vShR, 0.35);
    vRight.addScaledVector(vUp, -vRight.dot(vUp));
    if (vRight.lengthSq() < 1e-6) vRight.set(1, 0, 0);
    vRight.normalize();
    vBack.crossVectors(vRight, vUp).normalize();
    m4.makeBasis(vRight, vUp, vBack);
    qPelvisDelta.setFromRotationMatrix(m4);

    vTmp.set(
      rag.x[RG_PELVIS] - groupX,
      rag.y[RG_PELVIS],
      rag.z[RG_PELVIS] - groupZ,
    );
    this.hips.bone.position.copy(vTmp).applyMatrix4(this.hipsParentInvM);
    this.applyBoneWorldDelta(this.hips, this.hipsParentBindQ, qPelvisDelta, qHipsW);

    // Split shoulder twist smoothly across Spine -> Spine2
    vRight2.copy(vShR).addScaledVector(vUp, -vShR.dot(vUp));
    if (vRight2.lengthSq() < 1e-6) vRight2.copy(vRight);
    vRight2.normalize();
    vBack2.crossVectors(vRight2, vUp).normalize();
    m4.makeBasis(vRight2, vUp, vBack2);
    qChestDelta.setFromRotationMatrix(m4);

    qMidDelta.copy(qPelvisDelta).slerp(qChestDelta, 0.5);
    this.applyBoneWorldDelta(this.spine, qHipsW, qMidDelta, qSpineW);
    this.applyBoneWorldDelta(this.chest, qSpineW, qChestDelta, qChestW);

    // Head follows CHEST -> HEAD neck vector
    vDir1.set(
      rag.x[RG_HEAD] - rag.x[RG_CHEST],
      rag.y[RG_HEAD] - rag.y[RG_CHEST],
      rag.z[RG_HEAD] - rag.z[RG_CHEST],
    );
    if (vDir1.lengthSq() < 1e-6) vDir1.copy(vUp);
    else vDir1.normalize();
    vRight3.copy(vRight2).addScaledVector(vDir1, -vRight2.dot(vDir1));
    if (vRight3.lengthSq() < 1e-6) vRight3.copy(vRight2);
    vRight3.normalize();
    vBack3.crossVectors(vRight3, vDir1).normalize();
    m4.makeBasis(vRight3, vDir1, vBack3);
    qHeadDelta.setFromRotationMatrix(m4);

    let headParent = qChestW;
    if (this.neck) {
      qMidDelta.copy(qChestDelta).slerp(qHeadDelta, 0.45);
      this.applyBoneWorldDelta(this.neck, qChestW, qMidDelta, qNeckW);
      headParent = qNeckW;
    }
    this.applyBoneWorldDelta(this.head, headParent, qHeadDelta, qHeadW);

    // Arms & Legs aim with twist-free bend planes (zero flipped boots or backwards knees!)
    let armLParentQ = qChestW;
    if (this.clavicleL) {
      this.applyBoneWorldDelta(this.clavicleL, qChestW, qChestDelta, qShTmpW);
      armLParentQ = qShTmpW;
    }
    this.aimRagdollLimb(rag, RG_SHOULDER_L, RG_ELBOW_L, RG_HAND_L, this.armL, this.foreL, armLParentQ, vBack2, false);

    let armRParentQ = qChestW;
    if (this.clavicleR) {
      this.applyBoneWorldDelta(this.clavicleR, qChestW, qChestDelta, qShTmpW);
      armRParentQ = qShTmpW;
    }
    this.aimRagdollLimb(rag, RG_SHOULDER_R, RG_ELBOW_R, RG_HAND_R, this.armR, this.foreR, armRParentQ, vBack2, false);

    this.aimRagdollLimb(rag, RG_HIP_L, RG_KNEE_L, RG_FOOT_L, this.thighL, this.shinL, qHipsW, vRight, true);
    this.aimRagdollLimb(rag, RG_HIP_R, RG_KNEE_R, RG_FOOT_R, this.thighR, this.shinR, qHipsW, vRight, true);

    // Relaxed natural ankle rest so boots lie cleanly with gravity
    eTmp.set(-0.22, -0.14, 0.06, 'XYZ');
    this.footL.bone.quaternion.copy(this.footL.bindLocalQuat).multiply(qTmp.setFromEuler(eTmp));
    eTmp.set(-0.22, 0.14, -0.06, 'XYZ');
    this.footR.bone.quaternion.copy(this.footR.bindLocalQuat).multiply(qTmp.setFromEuler(eTmp));

    // Keep V2 knee pads deformed cleanly on fallen corpses too
    this.operator.updateKneeCorrectives();
  }

  private aimRagdollLimb(
    rag: Ragdoll,
    a: number,
    b: number,
    c: number,
    upper: BoneRest,
    lower: BoneRest,
    parentWorldQ: THREE.Quaternion,
    fallbackLateral: THREE.Vector3,
    isLeg: boolean,
  ): void {
    vDir1.set(rag.x[b] - rag.x[a], rag.y[b] - rag.y[a], rag.z[b] - rag.z[a]);
    if (vDir1.lengthSq() < 1e-6) vDir1.copy(upper.bindDir);
    else vDir1.normalize();

    vDir2.set(rag.x[c] - rag.x[b], rag.y[c] - rag.y[b], rag.z[c] - rag.z[b]);
    if (vDir2.lengthSq() < 1e-6) vDir2.copy(vDir1);
    else vDir2.normalize();

    if (isLeg) {
      // Knee hinge axis (+Right) from thigh × shin, aligned with pelvis right
      vBend.crossVectors(vDir1, vDir2);
      const s = vBend.length();
      if (s > 0.14) {
        vBend.multiplyScalar(1 / s);
        if (vBend.dot(fallbackLateral) < 0) vBend.negate();
        const w = Math.min(1, (s - 0.14) / 0.35);
        vLimbLat.copy(fallbackLateral).lerp(vBend, w).normalize();
      } else {
        vLimbLat.copy(fallbackLateral);
      }
    } else {
      // Elbow outward axis (points behind elbow, matching bind +Z backHint)
      vBend.copy(vDir1).sub(vDir2);
      const s = vBend.length();
      if (s > 0.14) {
        vBend.multiplyScalar(1 / s);
        const w = Math.min(1, (s - 0.14) / 0.35);
        vLimbLat.copy(fallbackLateral).lerp(vBend, w).normalize();
      } else {
        vLimbLat.copy(fallbackLateral);
      }
    }

    this.aimBoneTwistFree(upper, parentWorldQ, vDir1, vLimbLat, qArmW);
    this.aimBoneTwistFree(lower, qArmW, vDir2, vLimbLat, qForeW);
  }

  dispose(): void {
    this.animator?.dispose();
    this.operator.dispose();
    this.root.removeFromParent();
  }
}

/* ----------------------------------------------------- scratch objects */

const eTmp = new THREE.Euler();
const m4 = new THREE.Matrix4();
const mInvRoot = new THREE.Matrix4();
const qTmp = new THREE.Quaternion();
const qTmp2 = new THREE.Quaternion();
const qSupinate = new THREE.Quaternion();
const qSwing = new THREE.Quaternion();
const qDelta = new THREE.Quaternion();
const qDelta2 = new THREE.Quaternion();
const qDelta3 = new THREE.Quaternion();
const qDelta4 = new THREE.Quaternion();
const qHipsW = new THREE.Quaternion();
const qSpineW = new THREE.Quaternion();
const qChestW = new THREE.Quaternion();
const qNeckW = new THREE.Quaternion();
const qHeadW = new THREE.Quaternion();
const qClavLW = new THREE.Quaternion();
const qClavRW = new THREE.Quaternion();
const qLeg1 = new THREE.Quaternion();
const qLeg2 = new THREE.Quaternion();
const qLeg3 = new THREE.Quaternion();
const qThighW = new THREE.Quaternion();
const qShinW = new THREE.Quaternion();
const qFootW = new THREE.Quaternion();
const qParentArm = new THREE.Quaternion();
const qArmW = new THREE.Quaternion();
const qForeW = new THREE.Quaternion();
const qShTmpW = new THREE.Quaternion();
const qPelvisDelta = new THREE.Quaternion();
const qChestDelta = new THREE.Quaternion();
const qHeadDelta = new THREE.Quaternion();
const qMidDelta = new THREE.Quaternion();

const vTmp = new THREE.Vector3();
const vLat = new THREE.Vector3();
const vForeLat = new THREE.Vector3();
const vThird = new THREE.Vector3();
const vBend = new THREE.Vector3();
const vLimbLat = new THREE.Vector3();
const vTarget = new THREE.Vector3();
const vShoulder = new THREE.Vector3();
const vTo = new THREE.Vector3();
const vPole = new THREE.Vector3();
const vPerp = new THREE.Vector3();
const vUpperDir = new THREE.Vector3();
const vElbow = new THREE.Vector3();
const vForeDir = new THREE.Vector3();
const vUp = new THREE.Vector3();
const vShR = new THREE.Vector3();
const vHipR = new THREE.Vector3();
const vRight = new THREE.Vector3();
const vRight2 = new THREE.Vector3();
const vRight3 = new THREE.Vector3();
const vBack = new THREE.Vector3();
const vBack2 = new THREE.Vector3();
const vBack3 = new THREE.Vector3();
const vDir1 = new THREE.Vector3();
const vDir2 = new THREE.Vector3();
const qInvRoot = new THREE.Quaternion();

/** Clear cached modular character & world weapon templates. */
export function disposeSkinnedBots(): void {
  botAssetGen++;
  charCache.clear();
  charPromises.clear();
  weaponGlbCache.clear();
  weaponGlbPromises.clear();
  disposeCharacterAssets();
}
