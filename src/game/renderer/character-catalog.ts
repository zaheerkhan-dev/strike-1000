/**
 * STRIKE 1000 — Declarative Modular Character & Outfit Slot Catalog.
 *
 * Pure data-driven registry for the `OperatorRig` base body and all
 * 7 detachable PUBG-style outfit slots. Adding Terrorist outfits or future
 * customizable skins requires ONLY registering new `OutfitItemDef` entries here
 * and placing binary `.glb` files under `public/models/characters/` — zero
 * renderer or rigging changes needed.
 */
import type { BaseBodyPart, CharacterLoadout, OutfitSlotId, Team } from '../types';

export type { BaseBodyPart, CharacterLoadout, OutfitSlotId };

export const OUTFIT_SLOTS: readonly OutfitSlotId[] = [
  'helmet',
  'mask',
  'vest',
  'shirt',
  'pants',
  'gloves',
  'boots',
];

export const BASE_BODY_PARTS: readonly BaseBodyPart[] = [
  'Body_Head',
  'Body_Torso',
  'Body_Legs',
  'Body_Forearms',
  'Body_Hands',
  'Body_Feet',
];

export interface SlotCouplingRules {
  /** Hide a specific mesh group whenever a sibling slot is equipped (e.g. Goggle_Band under Helmet). */
  hideGroupsWhenEquipped?: ReadonlyArray<{
    readonly group: string;
    readonly slot: OutfitSlotId;
  }>;
  /** Drive a static fit morph target (0 or 1) whenever a sibling slot is equipped. */
  morphsWhenEquipped?: ReadonlyArray<{
    readonly morph: string;
    readonly slot: OutfitSlotId;
  }>;
  /** Enable real-time knee-flexion corrective morphs (`LeftCap`/`RightCap`/`LeftVolume`/`RightVolume`). */
  hasKneeCorrectives?: boolean;
}

export interface OutfitItemDef {
  readonly id: string;
  readonly slot: OutfitSlotId;
  readonly team: Team | 'ANY';
  readonly label: string;
  /** Public URL to the binary `.glb` model served from `public/models/characters/`. */
  readonly glbUrl: string;
  /** Top-level named mesh groups extracted from the slot GLB. */
  readonly meshGroups: readonly string[];
  /** BaseOperator body meshes automatically hidden while this slot is equipped. */
  readonly hidesBaseParts: readonly BaseBodyPart[];
  /** Sub-pixel accessory groups hidden at far distance / turbo mode to shave draw calls. */
  readonly farCullGroups?: readonly string[];
  /** Sub-group visibility dependencies (e.g. hiding Headset also hides Microphone). */
  readonly parentSubGroup?: Readonly<Record<string, string>>;
  /** Cross-slot fit couplings (tucks, strap clearance, corrective knee drivers). */
  readonly coupling?: SlotCouplingRules;
  /** Same model as this item, in other cloth: only the colours below differ. */
  readonly variantOf?: string;
  /** Cloth colour by mesh group for a variant. Folds and wear keep their shading. */
  readonly dye?: Readonly<Record<string, number>>;
  /** Built in code (`raider-gear.ts`) instead of loaded. */
  readonly built?: boolean;
}

export const BASE_OPERATOR_GLB_URL = '/models/characters/base-operator.glb';
export const OPERATOR_ANIMATIONS_GLB_URL = '/models/characters/operator-animations.glb';

export const OUTFIT_ITEMS: Readonly<Record<string, OutfitItemDef>> = {
  ct_helmet: {
    id: 'ct_helmet',
    slot: 'helmet',
    team: 'CT',
    label: 'CT High-Cut Tactical Helmet',
    glbUrl: '/models/characters/ct-helmet.glb',
    meshGroups: ['Slot_Helmet', 'Headset', 'Microphone'],
    hidesBaseParts: [],
    farCullGroups: ['Microphone'],
    parentSubGroup: { Microphone: 'Headset' },
  },

  ct_mask_goggles: {
    id: 'ct_mask_goggles',
    slot: 'mask',
    team: 'CT',
    label: 'CT Balaclava & Smoked Goggles',
    glbUrl: '/models/characters/ct-mask-goggles.glb',
    meshGroups: ['Slot_Mask', 'Slot_Goggles', 'Goggle_Band'],
    hidesBaseParts: ['Body_Head'],
    coupling: {
      hideGroupsWhenEquipped: [{ group: 'Goggle_Band', slot: 'helmet' }],
      morphsWhenEquipped: [{ morph: 'CollarTuck', slot: 'shirt' }],
    },
  },

  ct_vest: {
    id: 'ct_vest',
    slot: 'vest',
    team: 'CT',
    label: 'CT Charcoal Plate Carrier',
    glbUrl: '/models/characters/ct-vest.glb',
    meshGroups: ['Slot_Vest'],
    hidesBaseParts: [],
  },

  ct_shirt: {
    id: 'ct_shirt',
    slot: 'shirt',
    team: 'CT',
    label: 'CT Night-Slate Field Shirt',
    glbUrl: '/models/characters/ct-shirt.glb',
    meshGroups: ['Slot_Top'],
    hidesBaseParts: ['Body_Torso', 'Body_Forearms'],
    coupling: {
      morphsWhenEquipped: [{ morph: 'WaistTuck', slot: 'pants' }],
    },
  },

  ct_pants_v2: {
    id: 'ct_pants_v2',
    slot: 'pants',
    team: 'CT',
    label: 'CT Cargo Trousers, Belt, Knee Pads & Holster (V2)',
    glbUrl: '/models/characters/ct-pants-v2.glb',
    meshGroups: ['Slot_Pants', 'Slot_Belt', 'Slot_KneePads', 'Slot_Holster'],
    hidesBaseParts: ['Body_Legs'],
    farCullGroups: ['Slot_Holster'],
    coupling: {
      morphsWhenEquipped: [{ morph: 'BootTuck', slot: 'boots' }],
      hasKneeCorrectives: true,
    },
  },

  ct_gloves: {
    id: 'ct_gloves',
    slot: 'gloves',
    team: 'CT',
    label: 'CT Graphite Tactical Gloves',
    glbUrl: '/models/characters/ct-gloves.glb',
    meshGroups: ['Slot_Gloves'],
    hidesBaseParts: ['Body_Hands'],
  },

  ct_boots_v2: {
    id: 'ct_boots_v2',
    slot: 'boots',
    team: 'CT',
    label: 'CT Obsidian Combat Boots (V2)',
    glbUrl: '/models/characters/ct-boots-v2.glb',
    meshGroups: ['Slot_Boots'],
    hidesBaseParts: ['Body_Feet'],
    coupling: {
      morphsWhenEquipped: [{ morph: 'TrouserFit', slot: 'pants' }],
    },
  },
};

/** The raiders wear the operators' cut in warm, worn colours, so a glance tells the teams apart. */
const RAIDER_CLOTH: Readonly<Record<string, [label: string, dye: Record<string, number>]>> = {
  ct_mask_goggles: ['Raider Balaclava & Amber Goggles', { Slot_Mask: 0x3c2a22, Slot_Goggles: 0xd9780f, Goggle_Band: 0x3c2a22 }],
  ct_vest: ['Raider Canvas Chest Rig', { Slot_Vest: 0x8d7443 }],
  ct_shirt: ['Raider Rust Field Jacket', { Slot_Top: 0x96482a }],
  ct_pants_v2: ['Raider Work Trousers', { Slot_Pants: 0x5d5a45, Slot_Belt: 0x4a2f1d, Slot_KneePads: 0x2e2822, Slot_Holster: 0x4a2f1d }],
  ct_gloves: ['Raider Leather Gloves', { Slot_Gloves: 0x5b3a22 }],
  ct_boots_v2: ['Raider Desert Boots', { Slot_Boots: 0x86633c }],
};
const raiderId = (id: string): string => id.replace(/^ct_/, 't_');
for (const [id, [label, dye]] of Object.entries(RAIDER_CLOTH)) {
  (OUTFIT_ITEMS as Record<string, OutfitItemDef>)[raiderId(id)] = { ...OUTFIT_ITEMS[id], id: raiderId(id), team: 'T', label, variantOf: id, dye };
}
(OUTFIT_ITEMS as Record<string, OutfitItemDef>).t_hood = {
  id: 't_hood',
  slot: 'helmet',
  team: 'T',
  label: 'Raider Hood & Rucksack',
  glbUrl: '',
  meshGroups: ['Raider_Hood', 'Raider_Pack'],
  hidesBaseParts: [],
  built: true,
};

export const DEFAULT_CT_LOADOUT: CharacterLoadout = {
  baseId: 'operator_v9',
  slots: {
    helmet: 'ct_helmet',
    mask: 'ct_mask_goggles',
    vest: 'ct_vest',
    shirt: 'ct_shirt',
    pants: 'ct_pants_v2',
    gloves: 'ct_gloves',
    boots: 'ct_boots_v2',
  },
};

/**
 * Team default modular loadouts. Both teams share one body, rig and set of
 * animations; only the clothes differ.
 */
export const DEFAULT_TEAM_LOADOUTS: Readonly<Record<Team, CharacterLoadout | null>> = {
  CT: DEFAULT_CT_LOADOUT,
  T: {
    baseId: 'operator_v9',
    slots: {
      helmet: 't_hood',
      mask: 't_mask_goggles',
      vest: 't_vest',
      shirt: 't_shirt',
      pants: 't_pants_v2',
      gloves: 't_gloves',
      boots: 't_boots_v2',
    },
  },
};

export function getOutfitItem(id: string): OutfitItemDef | undefined {
  return OUTFIT_ITEMS[id];
}

export function getDefaultTeamLoadout(team: Team): CharacterLoadout | null {
  return DEFAULT_TEAM_LOADOUTS[team];
}
