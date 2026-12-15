/**
 * AAA SkinnedMesh character rig + bind-pose-agnostic bone solver for Strike 1000.
 *
 * Loads rigged PBR `.glb` combatants (`/models/ct.glb`, `/models/t.glb`) and
 * optional 3D weapon `.glb`s (`/models/m4a1.glb` + embedded AK-47 glTF) once per
 * match, clones skeletons cleanly per bot via `cloneSkinnedScene`, and drives
 * the real `THREE.Bone` hierarchy from:
 *   - Living combat pose (directional locomotion, cover-matched kneel crouch,
 *     bladed torso aim, gaze stabilisation, hit flinch, reload, and real-time
 *     2-bone A-pose-to-rifle arm IK).
 *   - Death ragdoll (drives the exact same `THREE.Bone`s from our 15-particle
 *     zero-dancing Verlet `Ragdoll` so realistic cloth-folded corpses tumble and
 *     sprawl naturally with zero rigid-segment seams).
 */
import * as THREE from '../three';
import type { Team, WeaponId } from '../types';
import { getBotWeapon } from './bot-weapons';
import { hasAuthoredWeapon, loadWeaponWorldLod } from './weapon-models';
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

/** Flip to `true` once modular CT/T character GLBs are embedded or hosted at `/models/`. */
const ENABLE_EXTERNAL_CHARACTER_GLB = false;

export const MODEL_URLS: Record<Team, string> = {
  CT: '/models/ct.glb',
  T: '/models/t.glb',
};

export const WEAPON_GLB_URLS: Partial<Record<WeaponId, string>> = {};

/* ----------------------------------------------------- skeleton cloning */

/**
 * Deep-clone a GLTF scene containing `SkinnedMesh`es while properly rebinding
 * every cloned skeleton to its cloned bones and sharing GPU geometry/materials.
 */
function cloneSkinnedScene(source: THREE.Object3D): THREE.Object3D {
  const sourceLookup = new Map<THREE.Object3D, THREE.Object3D>();
  const clone = source.clone(true);

  const mapNodes = (a: THREE.Object3D, b: THREE.Object3D): void => {
    sourceLookup.set(a, b);
    for (let i = 0; i < a.children.length; i++) {
      if (b.children[i]) mapNodes(a.children[i], b.children[i]);
    }
  };
  mapNodes(source, clone);

  source.traverse((srcObj) => {
    const srcSkinned = srcObj as THREE.SkinnedMesh;
    if (!srcSkinned.isSkinnedMesh) return;
    const dstSkinned = sourceLookup.get(srcObj) as THREE.SkinnedMesh | undefined;
    if (!dstSkinned) return;

    const srcBones = srcSkinned.skeleton.bones;
    const dstBones = srcBones.map((b) => (sourceLookup.get(b) as THREE.Bone) ?? b);
    const invs = srcSkinned.skeleton.boneInverses.map((m) => m.clone());
    dstSkinned.bind(new THREE.Skeleton(dstBones, invs), srcSkinned.bindMatrix.clone());
    dstSkinned.frustumCulled = false;
  });

  return clone;
}

/** Tune imported PBR materials for crisp readability in the torch-lit arena. */
function polishMaterials(root: THREE.Object3D): void {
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
      std.roughness = Math.max(0.28, std.roughness ?? 0.72);
      std.metalness = Math.min(0.65, std.metalness ?? 0.12);
      // Slight subtle ambient lift keeps details legible in darker arena corners
      if (!std.emissiveMap) {
        std.emissive.setHex(0x141210);
        std.emissiveIntensity = 0.24;
      }
      std.needsUpdate = true;
    }
  });
}

/* ----------------------------------------------------------- asset cache */

interface CachedCharacter {
  scene: THREE.Group;
  hipsHeight: number;
}

const charCache = new Map<Team, CachedCharacter>();
const charPromises = new Map<Team, Promise<CachedCharacter | null>>();
const weaponGlbCache = new Map<WeaponId, THREE.Group>();
const weaponGlbPromises = new Map<WeaponId, Promise<THREE.Group | null>>();

let gltfLoaderPromise: Promise<{ loadAsync: (url: string) => Promise<{ scene: THREE.Group }> }> | null = null;

async function getLoader(): Promise<{ loadAsync: (url: string) => Promise<{ scene: THREE.Group }> }> {
  if (!gltfLoaderPromise) {
    gltfLoaderPromise = import(GLTF_LOADER_URL).then((mod) => new mod.GLTFLoader());
  }
  return gltfLoaderPromise;
}

/** Preload rigged CT/T `.glb` models once; returns null cleanly if unavailable. */
export function loadSkinnedCharacter(team: Team): Promise<CachedCharacter | null> {
  if (!ENABLE_EXTERNAL_CHARACTER_GLB) return Promise.resolve(null);
  const existing = charCache.get(team);
  if (existing) return Promise.resolve(existing);

  let p = charPromises.get(team);
  if (!p) {
    p = (async () => {
      try {
        const loader = await getLoader();
        const gltf = await loader.loadAsync(MODEL_URLS[team]);
        const scene = gltf.scene;
        polishMaterials(scene);
        scene.updateMatrixWorld(true);
        const hips = findBone(scene, ['Hips', 'mixamorigHips', 'pelvis']);
        const hipsPos = new THREE.Vector3(0, 0.9, 0);
        if (hips) hips.getWorldPosition(hipsPos);
        const entry: CachedCharacter = { scene, hipsHeight: hipsPos.y || 0.9 };
        charCache.set(team, entry);
        return entry;
      } catch {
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
    p = (async () => {
      try {
        const targetSpec = getBotWeapon(id);
        targetSpec.geo.computeBoundingBox();
        const targetBox = targetSpec.geo.boundingBox!;

        if (authored) {
          const worldLod = await loadWeaponWorldLod(id, targetBox);
          if (worldLod) weaponGlbCache.set(id, worldLod);
          return worldLod;
        }

        const loader = await getLoader();
        const gltf = await loader.loadAsync(url!);
        const root = gltf.scene;
        polishMaterials(root);
        root.updateMatrixWorld(true);

        // Auto-align long axis onto −Z (muzzle forward) and scale to match BotWeaponSpec bounds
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
        weaponGlbCache.set(id, wrap);
        return wrap;
      } catch {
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
  /** Length from this bone to its primary child in bind pose. */
  len: number;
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
  /** Right & left weapon hand targets in `modelRoot` space (character facing −Z). */
  gripRWorld: THREE.Vector3;
  gripLWorld: THREE.Vector3;
}

export class SkinnedBotRig {
  readonly root = new THREE.Group();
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

  constructor(cached: CachedCharacter) {
    const cloned = cloneSkinnedScene(cached.scene);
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

    const makeRest = (b: THREE.Bone, child: THREE.Bone | null, fallbackDir: THREE.Vector3, fallbackLen: number): BoneRest => {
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
      const rest: BoneRest = {
        bone: b,
        bindLocalPos: b.position.clone(),
        bindLocalQuat: b.quaternion.clone(),
        bindWorldPos: wp,
        bindWorldQuat: wq,
        bindDir: dir,
        len,
      };
      this.allBones.push(rest);
      return rest;
    };

    this.hips = makeRest(bHips, bSpine, new THREE.Vector3(0, 1, 0), 0.14);
    this.spine = makeRest(bSpine, bChest, new THREE.Vector3(0, 1, 0), 0.22);
    this.chest = makeRest(bChest, bNeck ?? bHead, new THREE.Vector3(0, 1, 0), 0.24);
    this.neck = bNeck ? makeRest(bNeck, bHead, new THREE.Vector3(0, 1, 0), 0.1) : null;
    this.head = makeRest(bHead, null, new THREE.Vector3(0, 1, 0), 0.16);

    this.clavicleL = bClavL ? makeRest(bClavL, bArmL, new THREE.Vector3(-1, 0, 0), 0.14) : null;
    this.armL = makeRest(bArmL, bForeL, new THREE.Vector3(-0.7, -0.7, 0), 0.29);
    this.foreL = makeRest(bForeL, bHandL, new THREE.Vector3(-0.7, -0.7, 0), 0.25);
    this.handL = bHandL ? makeRest(bHandL, null, new THREE.Vector3(-0.7, -0.7, 0), 0.08) : null;

    this.clavicleR = bClavR ? makeRest(bClavR, bArmR, new THREE.Vector3(1, 0, 0), 0.14) : null;
    this.armR = makeRest(bArmR, bForeR, new THREE.Vector3(0.7, -0.7, 0), 0.29);
    this.foreR = makeRest(bForeR, bHandR, new THREE.Vector3(0.7, -0.7, 0), 0.25);
    this.handR = bHandR ? makeRest(bHandR, null, new THREE.Vector3(0.7, -0.7, 0), 0.08) : null;

    this.thighL = makeRest(bThighL, bShinL, new THREE.Vector3(0, -1, 0), 0.42);
    this.shinL = makeRest(bShinL, bFootL, new THREE.Vector3(0, -1, 0), 0.4);
    this.footL = makeRest(bFootL, null, new THREE.Vector3(0, 0, -1), 0.18);

    this.thighR = makeRest(bThighR, bShinR, new THREE.Vector3(0, -1, 0), 0.42);
    this.shinR = makeRest(bShinR, bFootR, new THREE.Vector3(0, -1, 0), 0.4);
    this.footR = makeRest(bFootR, null, new THREE.Vector3(0, 0, -1), 0.18);
  }

  /** Reset every bone back to exact imported A-pose bind transform. */
  resetToBind(): void {
    for (let i = 0; i < this.allBones.length; i++) {
      const r = this.allBones[i];
      r.bone.position.copy(r.bindLocalPos);
      r.bone.quaternion.copy(r.bindLocalQuat);
    }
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
    // Desired world orientation = deltaQ * bindWorldQuat
    outWorldQ.copy(deltaQ).multiply(rest.bindWorldQuat);
    // Convert to parent bone's local space
    rest.bone.quaternion.copy(parentWorldQ).invert().multiply(outWorldQ);
  }

  /**
   * Rotate a limb segment from its exact A-pose bind direction onto `targetDir`
   * in character-root space, respecting parent orientation cleanly.
   */
  private aimBoneSegment(
    rest: BoneRest,
    parentWorldQ: THREE.Quaternion,
    targetDir: THREE.Vector3,
    outWorldQ: THREE.Quaternion,
  ): void {
    qSwing.setFromUnitVectors(rest.bindDir, targetDir);
    outWorldQ.copy(qSwing).multiply(rest.bindWorldQuat);
    rest.bone.quaternion.copy(parentWorldQ).invert().multiply(outWorldQ);
  }

  /** Drive the skinned mesh in living combat stance (walk, crouch, aim, IK rifle hold). */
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

    // 4. Legs (hip pitch + spread, knee flexion, ankle dorsiflexion)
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

    // 5. Real-time 2-bone arm IK from A-pose shoulders straight onto the weapon grips!
    this.root.updateMatrixWorld(true);
    this.solveSkinnedArmIK(this.armL, this.foreL, qChestW, s.gripLWorld, -0.88, -0.6, 0.35);
    this.solveSkinnedArmIK(this.armR, this.foreR, qChestW, s.gripRWorld, 0.88, -0.6, 0.35);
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
    // Thigh rotates forward (+X in Three.js rotates −Y toward −Z) + outward spread
    eTmp.set(hipPitch, 0, spreadRoll, 'XYZ');
    qLeg1.copy(pelvisDeltaQ).multiply(qTmp.setFromEuler(eTmp));
    this.applyBoneWorldDelta(thigh, hipsWorldQ, qLeg1, qThighW);

    // Shin bends backward (−kneeBend) relative to thigh
    eTmp.set(-kneeBend, 0, 0, 'XYZ');
    qLeg2.copy(qLeg1).multiply(qTmp.setFromEuler(eTmp));
    this.applyBoneWorldDelta(shin, qThighW, qLeg2, qShinW);

    // Foot compensates shin pitch to stay flat on the floor
    eTmp.set(-ankleAngle, 0, 0, 'XYZ');
    qLeg3.copy(qLeg2).multiply(qTmp.setFromEuler(eTmp));
    this.applyBoneWorldDelta(foot, qShinW, qLeg3, qFootW);
  }

  /**
   * 2-bone IK directly in model-root space that folds the A-pose skinned arms
   * onto the rifle grip and foregrip seamlessly.
   */
  private solveSkinnedArmIK(
    arm: BoneRest,
    fore: BoneRest,
    chestWorldQ: THREE.Quaternion,
    targetWorld: THREE.Vector3,
    poleX: number,
    poleY: number,
    poleZ: number,
  ): void {
    // Convert target from world into model-root local space
    this.root.updateMatrixWorld(true);
    mInvRoot.copy(this.root.matrixWorld).invert();
    vTarget.copy(targetWorld).applyMatrix4(mInvRoot);

    // Shoulder joint position in model-root space
    arm.bone.getWorldPosition(vShoulder).applyMatrix4(mInvRoot);
    // Parent bone world orientation in model-root space
    const parentBone = arm.bone.parent;
    if (parentBone) {
      parentBone.getWorldQuaternion(qParentArm);
      this.root.getWorldQuaternion(qTmp).invert();
      qParentArm.premultiply(qTmp);
    } else {
      qParentArm.copy(chestWorldQ);
    }

    const a = arm.len;
    const b = fore.len + 0.055; // wrist → palm grip centre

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

    this.aimBoneSegment(arm, qParentArm, vUpperDir, qArmW);
    this.aimBoneSegment(fore, qArmW, vForeDir, qForeW);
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
   * Drive all 19 bones of the SkinnedMesh directly from our solved 15-particle
   * Verlet `Ragdoll` (seamless realistic corpses, zero rigid seams!).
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

    // Move hips to ragdoll pelvis position (converted into hips parent bone space)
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

    // Arms & Legs aim cleanly along solved ragdoll segments
    let armLParentQ = qChestW;
    if (this.clavicleL) {
      this.applyBoneWorldDelta(this.clavicleL, qChestW, qChestDelta, qShTmpW);
      armLParentQ = qShTmpW;
    }
    this.aimRagdollLimb(rag, RG_SHOULDER_L, RG_ELBOW_L, RG_HAND_L, this.armL, this.foreL, armLParentQ);

    let armRParentQ = qChestW;
    if (this.clavicleR) {
      this.applyBoneWorldDelta(this.clavicleR, qChestW, qChestDelta, qShTmpW);
      armRParentQ = qShTmpW;
    }
    this.aimRagdollLimb(rag, RG_SHOULDER_R, RG_ELBOW_R, RG_HAND_R, this.armR, this.foreR, armRParentQ);

    this.aimRagdollLimb(rag, RG_HIP_L, RG_KNEE_L, RG_FOOT_L, this.thighL, this.shinL, qHipsW);
    this.aimRagdollLimb(rag, RG_HIP_R, RG_KNEE_R, RG_FOOT_R, this.thighR, this.shinR, qHipsW);
  }

  private aimRagdollLimb(
    rag: Ragdoll,
    a: number,
    b: number,
    c: number,
    upper: BoneRest,
    lower: BoneRest,
    parentWorldQ: THREE.Quaternion,
  ): void {
    vDir1.set(rag.x[b] - rag.x[a], rag.y[b] - rag.y[a], rag.z[b] - rag.z[a]);
    if (vDir1.lengthSq() < 1e-6) vDir1.copy(upper.bindDir);
    else vDir1.normalize();

    vDir2.set(rag.x[c] - rag.x[b], rag.y[c] - rag.y[b], rag.z[c] - rag.z[b]);
    if (vDir2.lengthSq() < 1e-6) vDir2.copy(vDir1);
    else vDir2.normalize();

    this.aimBoneSegment(upper, parentWorldQ, vDir1, qArmW);
    this.aimBoneSegment(lower, qArmW, vDir2, qForeW);
  }
}

/* ----------------------------------------------------- scratch objects */

const eTmp = new THREE.Euler();
const m4 = new THREE.Matrix4();
const mInvRoot = new THREE.Matrix4();
const qTmp = new THREE.Quaternion();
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

/** Clear cached GLTF character and weapon templates. */
export function disposeSkinnedBots(): void {
  charCache.clear();
  charPromises.clear();
  weaponGlbCache.clear();
  weaponGlbPromises.clear();
}
