/**
 * Weapon finishes (7 tactical & designer skins).
 *
 * Resolves cleanly against both material systems:
 *   - `proc`  -> procedural weapons (MP5 / Deagle / AWP until authored GLBs ship)
 *   - `zones` -> 3-channel RGB recoloring palettes applied via Astra's luminance-
 *                preserving `Zones` mask on authored PBR rifles (AK-47, M4A1,
 *                and future AWM), preserving 100% of baked wood grain, brushed
 *                steel striations, AO, and Normal bump maps at 0% runtime GPU cost.
 *
 * Purely cosmetic — no gameplay or ballistics path reads this module, and it
 * imports no three.js so the Lobby UI stays lightweight.
 */
import type { SkinId } from '../types';

/** Procedural viewmodel slots — mirrors the `mats` keys in `viewmodel.ts`. */
export type ProcSlot = 'metal' | 'dark' | 'wood' | 'steel' | 'olive' | 'glass';

export type RGB = readonly [number, number, number];

export interface SkinDef {
  id: SkinId;
  name: string;
  /** Loadout swatch hex for the Settings UI picker. */
  swatch: number;
  proc: Record<ProcSlot, number>;
  /**
   * 3-zone sRGB target palette `[Primary Metal (R), Secondary Furniture (G), Trim (B)]`
   * matching Astra's `Zones.png` mask. Omitted on `'factory'` so the authored
   * BaseColor WebP binds directly with zero synthesis.
   */
  zones?: readonly [RGB, RGB, RGB];
}

export const SKINS: Record<SkinId, SkinDef> = {
  factory: {
    id: 'factory',
    name: 'FACTORY',
    swatch: 0x7c4f2b,
    proc: {
      metal: 0x4a4642,
      dark: 0x2e2e34,
      wood: 0x7c4f2b,
      steel: 0xb6bcc4,
      olive: 0x535d3a,
      glass: 0x22343e,
    },
  },
  desert: {
    id: 'desert',
    name: 'DESERT',
    swatch: 0x9a8a62,
    proc: {
      metal: 0x8a7a5c,
      dark: 0x5c5340,
      wood: 0x9a6b3f,
      steel: 0xb9ae94,
      olive: 0x6e6a45,
      glass: 0x2a3a40,
    },
    zones: [
      [148, 132, 98],
      [106, 90, 64],
      [190, 158, 102],
    ],
  },
  winter: {
    id: 'winter',
    name: 'WINTER',
    swatch: 0xb6bcc4,
    proc: {
      metal: 0xa8b0b8,
      dark: 0x4a5259,
      wood: 0x8a8f96,
      steel: 0xd8dee6,
      olive: 0x9aa4ac,
      glass: 0x2c3c48,
    },
    zones: [
      [188, 196, 206],
      [74, 84, 96],
      [220, 228, 238],
    ],
  },
  night: {
    id: 'night',
    name: 'NIGHT',
    swatch: 0x2a2c30,
    proc: {
      metal: 0x1e2024,
      dark: 0x141518,
      wood: 0x2a2118,
      steel: 0x3a3f45,
      olive: 0x22261f,
      glass: 0x16242c,
    },
    zones: [
      [42, 46, 54],
      [26, 28, 32],
      [82, 90, 104],
    ],
  },
  blaze: {
    id: 'blaze',
    name: 'BLAZE',
    swatch: 0xb4551f,
    proc: {
      metal: 0x3a3330,
      dark: 0x241f1c,
      wood: 0xb4551f,
      steel: 0xd8a05a,
      olive: 0x5a3320,
      glass: 0x2a2420,
    },
    zones: [
      [54, 50, 48],
      [176, 66, 24],
      [234, 128, 34],
    ],
  },
  porcelain: {
    id: 'porcelain',
    name: 'PORCELAIN',
    swatch: 0xe16024,
    proc: {
      metal: 0xd5d3c6,
      dark: 0x303b44,
      wood: 0x303b44,
      steel: 0xe16024,
      olive: 0xd5d3c6,
      glass: 0x1f3640,
    },
    /* Exact Astra Porcelain (Asiimov-inspired) 3-zone palette */
    zones: [
      [213, 211, 198],
      [48, 59, 68],
      [225, 96, 36],
    ],
  },
  tidal: {
    id: 'tidal',
    name: 'TIDAL',
    swatch: 0x1a6b77,
    proc: {
      metal: 0x1a6b77,
      dark: 0x1c283b,
      wood: 0x1c283b,
      steel: 0xd5a555,
      olive: 0x1a6b77,
      glass: 0x244a56,
    },
    /* Exact Astra Tidal (deep teal & brushed gold) 3-zone palette */
    zones: [
      [26, 107, 119],
      [28, 40, 59],
      [213, 165, 85],
    ],
  },
};

export const SKIN_ORDER: SkinId[] = [
  'factory',
  'desert',
  'winter',
  'night',
  'blaze',
  'porcelain',
  'tidal',
];
