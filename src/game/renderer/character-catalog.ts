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

/** Cloth: one colour, or a print woven from up to three. */
export type Dye = number | {
  readonly print: 'plaid' | 'camo' | 'stripe' | 'yoke';
  readonly a: number;
  readonly b: number;
  readonly c?: number;
};

/** Headwear made in code; see `raider-gear.ts`. */
export type Headwear = 'hood' | 'cap' | 'beanie' | 'bucket' | 'bandana' | 'hair';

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
  readonly dye?: Readonly<Record<string, Dye>>;
  /** Built in code (`raider-gear.ts`) instead of loaded, in this cloth. */
  readonly built?: { readonly kind: Headwear; readonly color: number; readonly pack: number };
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

/* ------------------------------------------------------------- wardrobe */

/**
 * What one person wears. Everybody shares a body, a skeleton and the same cut
 * of clothes; cloth, headwear, face and kit are their own. A new character is
 * one more line in `WARDROBE`.
 */
interface Look {
  head: Headwear | 'helmet';
  hat?: number;
  /** Balaclava and goggles, or a bare face. */
  mask?: number;
  lens?: number;
  /** A plate carrier or chest rig in this colour; none leaves the shirt showing. */
  vest?: number;
  top: Dye;
  legs: Dye;
  /** Strapped on knee pads, and a holster on the thigh. */
  pads?: boolean;
  holster?: boolean;
  gloves?: number;
  boots: number;
  belt?: number;
  /** Rucksack and bedroll. */
  pack?: number;
}

/** Cool, dark and uniform on one side; warm, worn and their own on the other, so a glance still tells the teams apart. */
const WARDROBE: Readonly<Record<Team, readonly Look[]>> = {
  CT: [
    { head: 'helmet', mask: 0x1d232b, lens: 0x20303c, vest: 0x2b323a, top: 0x25364a, legs: 0x2a323c, pads: true, holster: true, gloves: 0x23282e, boots: 0x1a1c1f },
    { head: 'cap', hat: 0x1c2836, vest: 0x2f363e, top: { print: 'camo', a: 0x3a4a5a, b: 0x25323f, c: 0x55687a }, legs: 0x2b3440, holster: true, gloves: 0x23282e, boots: 0x1a1c1f },
    { head: 'helmet', vest: 0x39424b, top: 0x5b6b78, legs: { print: 'camo', a: 0x37434e, b: 0x232c35, c: 0x4d5c69 }, pads: true, gloves: 0x2b3036, boots: 0x2a2521 },
    { head: 'beanie', hat: 0x16202c, vest: 0x20262d, top: 0x7c8a96, legs: 0x20272f, holster: true, gloves: 0x1c2025, boots: 0x1a1c1f },
    { head: 'helmet', mask: 0x2e3a46, lens: 0x0f1a22, vest: 0x23425c, top: 0x1b2430, legs: 0x3a454f, pads: true, holster: true, gloves: 0x23282e, boots: 0x22252a },
    { head: 'hair', hat: 0x1d1511, vest: 0x2b323a, top: { print: 'yoke', a: 0x2f4d6a, b: 0x1d2a38 }, legs: 0x333c46, pads: true, gloves: 0x2b3036, boots: 0x1a1c1f },
    { head: 'cap', hat: 0x3d4b58, mask: 0x222a33, lens: 0x27455a, vest: 0x3a424a, top: 0x34424f, legs: 0x252d36, holster: true, gloves: 0x23282e, boots: 0x2a2521 },
    { head: 'bandana', hat: 0x2c4a68, vest: 0x262d34, top: { print: 'stripe', a: 0x2a3846, b: 0x465a6c }, legs: { print: 'camo', a: 0x3a4650, b: 0x28323b, c: 0x566571 }, pads: true, gloves: 0x1c2025, boots: 0x1a1c1f },
  ],
  T: [
    { head: 'hood', hat: 0x8f3f22, mask: 0x3c2a22, lens: 0xd9780f, vest: 0x8d7443, top: 0x96482a, legs: 0x5d5a45, pads: true, holster: true, gloves: 0x5b3a22, boots: 0x86633c, belt: 0x4a2f1d, pack: 0x7d6a42 },
    { head: 'cap', hat: 0xa8321c, vest: 0x3a3026, top: { print: 'plaid', a: 0xa3341f, b: 0x2a1713, c: 0xd8a35c }, legs: 0x4a5a72, gloves: 0x4a3222, boots: 0x7b5a36, belt: 0x3c2617 },
    { head: 'beanie', hat: 0xc58a2a, top: 0x3a3a38, legs: 0x8a7a58, holster: true, boots: 0x3b2c20, belt: 0x2b1d13, pack: 0x5b4327 },
    { head: 'bucket', hat: 0x8c8452, vest: 0x6b6338, top: 0xd9c9a2, legs: { print: 'camo', a: 0x7d7448, b: 0x4b4a2c, c: 0xa39561 }, gloves: 0x5b3a22, boots: 0x86633c, belt: 0x4a2f1d },
    { head: 'bandana', hat: 0xc4391f, top: { print: 'stripe', a: 0xe2d8c4, b: 0xa3341f }, legs: 0x3c4350, holster: true, boots: 0x2c211a, belt: 0x3c2617 },
    { head: 'hood', hat: 0x55603a, vest: 0x4a3b28, top: 0x55603a, legs: 0x4b4238, pads: true, gloves: 0x3c2a1e, boots: 0x5f4a30, belt: 0x3c2617 },
    { head: 'hair', hat: 0x5a3418, vest: 0x8a5a2c, top: { print: 'plaid', a: 0xd08a2c, b: 0x5a3216, c: 0xefd9a8 }, legs: 0x39404e, gloves: 0x5b3a22, boots: 0x86633c, belt: 0x4a2f1d, pack: 0x4c4a2e },
    { head: 'cap', hat: 0x2b2a26, mask: 0x6e2f1c, lens: 0xe08a18, top: { print: 'camo', a: 0x9a7a48, b: 0x5c4526, c: 0xc7ab74 }, legs: 0x6a5a40, pads: true, holster: true, gloves: 0x3c2a1e, boots: 0x7b5a36, belt: 0x2b1d13 },
    { head: 'beanie', hat: 0x7c2418, vest: 0x5b5236, top: { print: 'yoke', a: 0xc9a26a, b: 0x6a3a1c }, legs: 0x2f3138, boots: 0x3b2c20, belt: 0x4a2f1d, pack: 0x6a5a34 },
    { head: 'hood', hat: 0xb89a6a, mask: 0x2b211b, lens: 0xc7600a, vest: 0x33291f, top: 0xb89a6a, legs: 0x584a36, holster: true, gloves: 0x4a3222, boots: 0x86633c, belt: 0x3c2617, pack: 0x8f3f22 },
  ],
};

/** Clothing by slot, and which of its mesh groups takes which part of a look. */
function wear(team: Team, look: Look, n: number): CharacterLoadout {
  const items = OUTFIT_ITEMS as Record<string, OutfitItemDef>;
  const tag = `${team.toLowerCase()}${n}`;
  const cut = (source: string, dye: Record<string, Dye>): string => {
    const id = source.replace(/^ct_/, `${tag}_`);
    items[id] = { ...OUTFIT_ITEMS[source], id, team, label: `${OUTFIT_ITEMS[source].label}, look ${n + 1}`, variantOf: source, dye };
    return id;
  };
  const strap = look.belt ?? 0x1d2126;
  let helmet: string = cut('ct_helmet', {});
  if (look.head !== 'helmet') {
    helmet = `${tag}_head`;
    items[helmet] = {
      id: helmet, slot: 'helmet', team, label: `Look ${n + 1} headwear`, glbUrl: '', meshGroups: ['Raider_Hood', 'Raider_Pack'], hidesBaseParts: [],
      farCullGroups: look.pack ? undefined : ['Raider_Pack'],
      built: { kind: look.head, color: look.hat ?? 0x3a3a3a, pack: look.pack ?? 0 },
    };
  }
  return {
    baseId: 'operator_v9',
    slots: {
      helmet,
      mask: look.mask === undefined ? null : cut('ct_mask_goggles', { Slot_Mask: look.mask, Slot_Goggles: look.lens ?? 0x20303c, Goggle_Band: look.mask }),
      vest: look.vest === undefined ? null : cut('ct_vest', { Slot_Vest: look.vest }),
      shirt: cut('ct_shirt', { Slot_Top: look.top }),
      pants: cut('ct_pants_v2', { Slot_Pants: look.legs, Slot_Belt: strap, Slot_KneePads: 0x2a2724, Slot_Holster: strap }),
      gloves: look.gloves === undefined ? null : cut('ct_gloves', { Slot_Gloves: look.gloves }),
      boots: cut('ct_boots_v2', { Slot_Boots: look.boots }),
    },
    subToggles: { Slot_KneePads: look.pads ?? false, Slot_Holster: look.holster ?? false, Raider_Pack: look.pack !== undefined },
  };
}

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

/** Every look, by team. The player keeps the plain operator kit. */
export const TEAM_LOOKS: Readonly<Record<Team, readonly CharacterLoadout[]>> = {
  CT: [DEFAULT_CT_LOADOUT, ...WARDROBE.CT.map((l, i) => wear('CT', l, i))],
  T: WARDROBE.T.map((l, i) => wear('T', l, i)),
};

export function getOutfitItem(id: string): OutfitItemDef | undefined {
  return OUTFIT_ITEMS[id];
}

/** What the `look`th member of a team wears. They repeat once everyone is dressed. */
export function getTeamLook(team: Team, look = 0): CharacterLoadout {
  const list = TEAM_LOOKS[team];
  return list[look % list.length];
}
