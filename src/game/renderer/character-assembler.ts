/**
 * STRIKE 1000 — Runtime Modular Character & Outfit Assembler (`ModularOperatorRig`).
 *
 * Binds `BaseOperator` + up to 7 independently detachable PUBG-style outfit slots
 * onto **ONE single shared 19-bone `THREE.Skeleton` per bot**:
 *   - Discards duplicate slot armatures (19 bones updated per bot, NOT 152!)
 *   - Shares all GPU geometries, materials & textures across bots while keeping
 *     per-bot `morphTargetInfluences` and sub-group visibility 100% independent
 *   - Automates all cross-slot fit rules (`Body_*` base culling, `Goggle_Band`
 *     clearance under Helmet, `CollarTuck`, `WaistTuck`, `BootTuck`, `TrouserFit`)
 *   - Drives Astra's V2 knee-flexion corrective morph targets (`LeftCap`/`RightCap`,
 *     `LeftVolume`/`RightVolume`) with zero per-frame allocations!
 */
import * as THREE from '../three';
import {
  BASE_BODY_PARTS,
  OUTFIT_SLOTS,
  type BaseBodyPart,
  type CharacterLoadout,
  type OutfitItemDef,
  type OutfitSlotId,
} from './character-catalog';
import {
  loadOutfitItemTemplate,
  type BaseOperatorTemplate,
  type LoadedLoadoutBundle,
  type SlotAssetTemplate,
} from './character-assets';
import { FP_GRIP_KEYS, FP_RIGHT_GRIP_KEYS, GRENADE_GRIP_KEYS, GRIP_KEYS } from './hand-grips';

interface EquippedSlotRuntime {
  readonly def: OutfitItemDef;
  readonly groupNodes: Map<string, THREE.Group>;
  readonly meshes: THREE.SkinnedMesh[];
  readonly extraSkeletons: THREE.Skeleton[];
}

interface KneeDriverTarget {
  readonly side: 'Left' | 'Right';
  readonly kneeBone: THREE.Bone;
  readonly restLocalQuat: THREE.Quaternion;
  readonly mesh: THREE.SkinnedMesh;
  readonly capIndex: number;
  readonly volumeIndex: number;
}

interface GripMorphTarget {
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

const SQRT2_MINUS_1 = Math.SQRT2 - 1;
const tmpM4A = new THREE.Matrix4();
const tmpM4B = new THREE.Matrix4();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();

/**
 * Clone the BaseOperator hierarchy cleanly so all 6 `Body_*` meshes share ONE
 * single 19-bone `THREE.Skeleton` instance per operator.
 */
function instantiateBaseOperator(tpl: BaseOperatorTemplate): {
  root: THREE.Group;
  skeleton: THREE.Skeleton;
  bodyParts: Map<BaseBodyPart, THREE.Object3D>;
} {
  const sourceLookup = new Map<THREE.Object3D, THREE.Object3D>();
  const clone = tpl.scene.clone(true) as THREE.Group;

  const mapNodes = (a: THREE.Object3D, b: THREE.Object3D): void => {
    sourceLookup.set(a, b);
    for (let i = 0; i < a.children.length; i++) {
      if (b.children[i]) mapNodes(a.children[i], b.children[i]);
    }
  };
  mapNodes(tpl.scene, clone);

  // Locate the single cloned 19-bone array matching `tpl.jointNames`
  const boneByName = new Map<string, THREE.Bone>();
  clone.traverse((o) => {
    const b = o as THREE.Bone;
    if (b.isBone) boneByName.set(b.name, b);
  });

  const bones = tpl.jointNames.map((name) => {
    const b = boneByName.get(name);
    if (!b) throw new Error(`Cloned BaseOperator missing bone "${name}"`);
    return b;
  });
  const boneInverses = tpl.boneInverses.map((m) => m.clone());
  const masterSkeleton = new THREE.Skeleton(bones, boneInverses);

  // Rebind every base SkinnedMesh to `masterSkeleton`
  tpl.scene.traverse((srcObj) => {
    const srcSm = srcObj as THREE.SkinnedMesh;
    if (!srcSm.isSkinnedMesh) return;
    const dstSm = sourceLookup.get(srcObj) as THREE.SkinnedMesh | undefined;
    if (!dstSm) return;
    dstSm.bind(masterSkeleton, srcSm.bindMatrix.clone());
    dstSm.frustumCulled = false;
  });

  const bodyParts = new Map<BaseBodyPart, THREE.Object3D>();
  for (const partName of BASE_BODY_PARTS) {
    const node = clone.getObjectByName(partName);
    if (node) bodyParts.set(partName, node);
  }

  return { root: clone, skeleton: masterSkeleton, bodyParts };
}

export class ModularOperatorRig {
  readonly root: THREE.Group;
  readonly skeleton: THREE.Skeleton;
  readonly hipsHeight: number;

  private readonly bodyParts: Map<BaseBodyPart, THREE.Object3D>;
  private readonly equipped = new Map<OutfitSlotId, EquippedSlotRuntime>();
  private readonly subToggles = new Map<string, boolean>();
  private readonly kneeRestQuats = new Map<'Left' | 'Right', { bone: THREE.Bone; restQ: THREE.Quaternion }>();
  private readonly boneByName = new Map<string, THREE.Bone>();
  private kneeDrivers: KneeDriverTarget[] = [];
  private gripTargets: GripMorphTarget[] = [];
  private lastGripWeights: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  private farDetail = false;
  private disposed = false;

  constructor(baseTpl: BaseOperatorTemplate) {
    const inst = instantiateBaseOperator(baseTpl);
    this.root = inst.root;
    this.skeleton = inst.skeleton;
    this.hipsHeight = baseTpl.hipsHeight;
    this.bodyParts = inst.bodyParts;
    for (let i = 0; i < this.skeleton.bones.length; i++) {
      const b = this.skeleton.bones[i];
      this.boneByName.set(b.name, b);
    }
    this.rebuildGripTargets();

    // Recover exact rest local knee rotations from inverse bind matrices (Astra V2 equipPants formula)
    for (const side of ['Left', 'Right'] as const) {
      const kneeIdx = this.skeleton.bones.findIndex((b) => b.name === `${side}Leg`);
      const thighIdx = this.skeleton.bones.findIndex((b) => b.name === `${side}UpLeg`);
      if (kneeIdx >= 0 && thighIdx >= 0) {
        tmpM4B.copy(this.skeleton.boneInverses[kneeIdx]).invert();
        tmpM4A.copy(this.skeleton.boneInverses[thighIdx]).multiply(tmpM4B);
        const restQ = new THREE.Quaternion();
        tmpM4A.decompose(tmpPos, restQ, tmpScale);
        restQ.normalize();
        this.kneeRestQuats.set(side, { bone: this.skeleton.bones[kneeIdx], restQ });
      }
    }
  }

  /** Build a fully dressed operator synchronously from an already-preloaded bundle. */
  static fromPreloaded(bundle: LoadedLoadoutBundle, loadout: CharacterLoadout): ModularOperatorRig {
    const rig = new ModularOperatorRig(bundle.base);
    if (loadout.subToggles) {
      for (const [k, v] of Object.entries(loadout.subToggles)) {
        if (v !== undefined) rig.subToggles.set(k, v);
      }
    }
    for (const slot of OUTFIT_SLOTS) {
      const itemId = loadout.slots[slot];
      if (!itemId) continue;
      const tpl = bundle.slots.get(itemId);
      if (tpl) rig.attachTemplate(tpl);
    }
    rig.syncCouplings();
    return rig;
  }

  /** Attach a preloaded outfit slot template onto this operator's single shared skeleton. */
  attachTemplate(tpl: SlotAssetTemplate): void {
    if (this.disposed) return;
    const { def } = tpl;
    this.unequipSlot(def.slot, false);

    const groupNodes = new Map<string, THREE.Group>();
    const meshes: THREE.SkinnedMesh[] = [];
    const extraSkeletons: THREE.Skeleton[] = [];

    tpl.groups.forEach((specs, groupName) => {
      const holder = new THREE.Group();
      holder.name = groupName;

      for (const spec of specs) {
        // Clone SkinnedMesh node sharing GPU BufferGeometry & Material, with independent morphTargetInfluences
        const mesh = new THREE.SkinnedMesh(spec.templateMesh.geometry, spec.templateMesh.material);
        mesh.name = spec.templateMesh.name;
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
          const remapped = new THREE.Skeleton(
            spec.boneRemap.map((idx) => this.skeleton.bones[idx]),
            spec.boneRemap.map((idx) => this.skeleton.boneInverses[idx].clone()),
          );
          extraSkeletons.push(remapped);
          mesh.bind(remapped, spec.bindMatrix.clone());
        }

        holder.add(mesh);
        meshes.push(mesh);
      }

      this.root.add(holder);
      groupNodes.set(groupName, holder);
    });

    this.equipped.set(def.slot, { def, groupNodes, meshes, extraSkeletons });
    this.rebuildKneeDrivers();
    this.rebuildGripTargets();
    this.syncCouplings();
  }

  /** Dynamically load and equip any catalog outfit item at runtime (PUBG-style hot swap). */
  async equipItem(itemId: string): Promise<void> {
    const tpl = await loadOutfitItemTemplate(itemId);
    if (this.disposed) return;
    this.attachTemplate(tpl);
  }

  /** Unequip an outfit slot cleanly, restoring covered BaseOperator skin & sibling tuck morphs. */
  unequipSlot(slot: OutfitSlotId, resync = true): void {
    const prev = this.equipped.get(slot);
    if (!prev) return;
    prev.groupNodes.forEach((node) => node.removeFromParent());
    for (const sk of prev.extraSkeletons) sk.dispose();
    this.equipped.delete(slot);
    if (resync) {
      this.rebuildKneeDrivers();
      this.rebuildGripTargets();
      this.syncCouplings();
    }
  }

  /** Toggle an individual sub-group (e.g. `Headset`, `Microphone`, `Slot_Holster`, `Slot_KneePads`). */
  setSubGroupVisible(groupName: string, visible: boolean): void {
    this.subToggles.set(groupName, visible);
    this.syncCouplings();
  }

  /** Toggle far-distance accessory culling (hides sub-pixel Microphone / Holster on distant bots). */
  setFarDetail(far: boolean): void {
    if (this.farDetail === far) return;
    this.farDetail = far;
    this.syncCouplings();
  }

  getEquippedItemId(slot: OutfitSlotId): string | null {
    return this.equipped.get(slot)?.def.id ?? null;
  }

  /**
   * Deterministically resolve all cross-slot visibility & static morph couplings:
   *  - `Body_*` base culling (all 6 hidden when full CT kit is worn -> 0 base DCs!)
   *  - `Goggle_Band` auto-hidden whenever Helmet is equipped
   *  - `CollarTuck`, `WaistTuck`, `BootTuck`, `TrouserFit`
   *  - User `subToggles` + parent subgroup dependencies (`Headset` -> `Microphone`) + `farDetail`
   */
  syncCouplings(): void {
    const hiddenBase = new Set<BaseBodyPart>();
    this.equipped.forEach(({ def }) => {
      for (const part of def.hidesBaseParts) hiddenBase.add(part);
    });
    // Keep bare wrist/forearms visible whenever bare hands are exposed so shirt cuffs never leave a wrist gap!
    if (!hiddenBase.has('Body_Hands')) {
      hiddenBase.delete('Body_Forearms');
    }
    this.bodyParts.forEach((node, part) => {
      node.visible = !hiddenBase.has(part);
    });

    this.equipped.forEach(({ def, groupNodes, meshes }) => {
      const coupling = def.coupling;

      // 1. Resolve per-group visibility
      groupNodes.forEach((node, groupName) => {
        let vis = this.subToggles.get(groupName) ?? true;
        if (vis && def.parentSubGroup?.[groupName]) {
          const parentName = def.parentSubGroup[groupName];
          if ((this.subToggles.get(parentName) ?? true) === false) vis = false;
        }
        if (vis && coupling?.hideGroupsWhenEquipped) {
          for (const rule of coupling.hideGroupsWhenEquipped) {
            if (rule.group === groupName && this.equipped.has(rule.slot)) {
              vis = false;
              break;
            }
          }
        }
        if (vis && this.farDetail && def.farCullGroups?.includes(groupName)) {
          vis = false;
        }
        node.visible = vis;
      });

      // 2. Resolve static fit morph targets (CollarTuck, WaistTuck, BootTuck, TrouserFit)
      if (coupling?.morphsWhenEquipped) {
        for (const rule of coupling.morphsWhenEquipped) {
          const val = this.equipped.has(rule.slot) ? 1 : 0;
          for (let i = 0; i < meshes.length; i++) {
            const m = meshes[i];
            const idx = m.morphTargetDictionary?.[rule.morph];
            if (idx !== undefined && m.morphTargetInfluences) {
              m.morphTargetInfluences[idx] = val;
            }
          }
        }
      }
    });
  }

  private rebuildKneeDrivers(): void {
    this.kneeDrivers = [];
    this.equipped.forEach(({ def, meshes }) => {
      if (!def.coupling?.hasKneeCorrectives) return;
      for (const side of ['Left', 'Right'] as const) {
        const ref = this.kneeRestQuats.get(side);
        if (!ref) continue;
        const capName = `${side}Cap`;
        const volName = `${side}Volume`;
        for (const mesh of meshes) {
          const dict = mesh.morphTargetDictionary;
          if (!dict || !mesh.morphTargetInfluences) continue;
          const capIndex = dict[capName] ?? -1;
          const volumeIndex = dict[volName] ?? -1;
          if (capIndex < 0 && volumeIndex < 0) continue;
          this.kneeDrivers.push({
            side,
            kneeBone: ref.bone,
            restLocalQuat: ref.restQ,
            mesh,
            capIndex,
            volumeIndex,
          });
        }
      }
    });
  }

  /**
   * Drive Astra's V2 knee-flexion corrective morph targets (`Left/RightCap` &
   * `Left/RightVolume`) right after leg bones pose. Zero allocations per frame.
   */
  updateKneeCorrectives(): void {
    for (let i = 0; i < this.kneeDrivers.length; i++) {
      const d = this.kneeDrivers[i];
      const inf = d.mesh.morphTargetInfluences;
      if (!inf) continue;
      const dot = Math.abs(d.restLocalQuat.dot(d.kneeBone.quaternion));
      const cosHalf = dot < 0.44 ? 0.44 : dot > 1 ? 1 : dot;
      const bend = (1 / cosHalf - 1) / SQRT2_MINUS_1;
      if (d.capIndex >= 0) inf[d.capIndex] = bend > 3 ? 3 : bend;
      if (d.volumeIndex >= 0) inf[d.volumeIndex] = bend > 1 ? 1 : bend;
    }
  }

  getBone(name: string): THREE.Bone | null {
    return this.boneByName.get(name) ?? null;
  }

  private rebuildGripTargets(): void {
    this.gripTargets = [];
    this.root.traverse((obj) => {
      const sm = obj as THREE.SkinnedMesh;
      if (!sm.isSkinnedMesh || !sm.morphTargetDictionary || !sm.morphTargetInfluences) return;
      const d = sm.morphTargetDictionary;
      const i0 = d[GRIP_KEYS[0]];
      const i1 = d[GRIP_KEYS[1]];
      const i2 = d[GRIP_KEYS[2]];
      const i3 = d[GRIP_KEYS[3]];
      const iGrenR = d[GRENADE_GRIP_KEYS[0]] ?? -1;
      const iPinL = d[GRENADE_GRIP_KEYS[1]] ?? -1;
      const iFpRail = d[FP_GRIP_KEYS[0]] ?? -1;
      const iFpAk = d[FP_GRIP_KEYS[1]] ?? -1;
      const iFpPistol = d[FP_GRIP_KEYS[2]] ?? -1;
      const iFpTrigR = d[FP_RIGHT_GRIP_KEYS[0]] ?? -1;
      const iFpPistR = d[FP_RIGHT_GRIP_KEYS[1]] ?? -1;
      if (i0 === undefined || i1 === undefined || i2 === undefined || i3 === undefined) return;
      this.gripTargets.push({ mesh: sm, i0, i1, i2, i3, iGrenR, iPinL, iFpRail, iFpAk, iFpPistol, iFpTrigR, iFpPistR });
      // Sync newly attached gloves/hands immediately to current grip state
      sm.morphTargetInfluences[i0] = this.lastGripWeights[0];
      sm.morphTargetInfluences[i1] = this.lastGripWeights[1];
      sm.morphTargetInfluences[i2] = this.lastGripWeights[2];
      sm.morphTargetInfluences[i3] = this.lastGripWeights[3];
      if (iGrenR >= 0) sm.morphTargetInfluences[iGrenR] = this.lastGripWeights[4];
      if (iPinL >= 0) sm.morphTargetInfluences[iPinL] = this.lastGripWeights[5];
      if (iFpRail >= 0) sm.morphTargetInfluences[iFpRail] = 0;
      if (iFpAk >= 0) sm.morphTargetInfluences[iFpAk] = 0;
      if (iFpPistol >= 0) sm.morphTargetInfluences[iFpPistol] = 0;
      if (iFpTrigR >= 0) sm.morphTargetInfluences[iFpTrigR] = 0;
      if (iFpPistR >= 0) sm.morphTargetInfluences[iFpPistR] = 0;
    });
  }

  /** Apply all 6 V9 hand grip morph targets onto both `Body_Hands` and `Slot_Gloves`. */
  setGripWeights(w0: number, w1: number, w2: number, w3: number, wGrenR = 0, wPinL = 0): void {
    this.lastGripWeights[0] = w0;
    this.lastGripWeights[1] = w1;
    this.lastGripWeights[2] = w2;
    this.lastGripWeights[3] = w3;
    this.lastGripWeights[4] = wGrenR;
    this.lastGripWeights[5] = wPinL;
    for (let i = 0; i < this.gripTargets.length; i++) {
      const t = this.gripTargets[i];
      const inf = t.mesh.morphTargetInfluences;
      if (!inf) continue;
      inf[t.i0] = w0;
      inf[t.i1] = w1;
      inf[t.i2] = w2;
      inf[t.i3] = w3;
      if (t.iGrenR >= 0) inf[t.iGrenR] = wGrenR;
      if (t.iPinL >= 0) inf[t.iPinL] = wPinL;
      if (t.iFpRail >= 0) inf[t.iFpRail] = 0;
      if (t.iFpAk >= 0) inf[t.iFpAk] = 0;
      if (t.iFpPistol >= 0) inf[t.iFpPistol] = 0;
      if (t.iFpTrigR >= 0) inf[t.iFpTrigR] = 0;
      if (t.iFpPistR >= 0) inf[t.iFpPistR] = 0;
    }
  }

  /** Relax all 6 hand grip morph targets back to neutral open Basis (0). */
  resetGripWeights(): void {
    this.setGripWeights(0, 0, 0, 0, 0, 0);
  }

  /** Reset corrective knee morphs to neutral bind pose (0). */
  resetKneeCorrectives(): void {
    for (let i = 0; i < this.kneeDrivers.length; i++) {
      const d = this.kneeDrivers[i];
      const inf = d.mesh.morphTargetInfluences;
      if (!inf) continue;
      if (d.capIndex >= 0) inf[d.capIndex] = 0;
      if (d.volumeIndex >= 0) inf[d.volumeIndex] = 0;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.equipped.forEach((slot) => {
      slot.groupNodes.forEach((n) => n.removeFromParent());
      for (const sk of slot.extraSkeletons) sk.dispose();
    });
    this.equipped.clear();
    this.kneeDrivers = [];
    this.gripTargets = [];
    this.skeleton.dispose();
    this.root.removeFromParent();
  }
}
