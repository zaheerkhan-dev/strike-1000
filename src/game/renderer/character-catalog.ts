/**
 * STRIKE 1000 — Declarative Modular Character & Outfit Slot Catalog.
 *
 * Pure data-driven registry for the 19-bone `OperatorRig` base body and all
 * 7 detachable PUBG-style outfit slots. Adding Terrorist outfits or future
 * customizable skins requires ONLY registering new `OutfitItemDef` entries here
 * and placing binary `.glb` files under `public/models/characters/` — zero
 * renderer or rigging changes needed.
 */
import type { Team } from '../types';

export type OutfitSlotId =
  | 'helmet'
  | 'mask'
  | 'vest'
  | 'shirt'
  | 'pants'
  | 'gloves'
  | 'boots';

export type BaseBodyPart =
  | 'Body_Head'
  | 'Body_Torso'
  | 'Body_Legs'
  | 'Body_Forearms'
  | 'Body_Hands'
  | 'Body_Feet';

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
}

export interface CharacterLoadout {
  readonly baseId: 'operator_v9';
  readonly slots: Partial<Record<OutfitSlotId, string | null>>;
  /** Optional per-subgroup toggles (e.g. `{ Headset: false, Slot_Holster: false }`). */
  readonly subToggles?: Partial<Record<string, boolean>>;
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
 * Team default modular loadouts.
 * Terrorist (`T`) stays `null` (using the procedural T soldier) until Astra's
 * modular Terrorist outfit assets are registered in `OUTFIT_ITEMS`.
 */
export const DEFAULT_TEAM_LOADOUTS: Readonly<Record<Team, CharacterLoadout | null>> = {
  CT: DEFAULT_CT_LOADOUT,
  T: null,
};

export function getOutfitItem(id: string): OutfitItemDef | undefined {
  return OUTFIT_ITEMS[id];
}

export function getDefaultTeamLoadout(team: Team): CharacterLoadout | null {
  return DEFAULT_TEAM_LOADOUTS[team];
}
