/**
 * Weapon finishes.
 *
 * A skin is a colour table, never geometry. It resolves against the two
 * independent material systems that already exist:
 *
 *   `proc` → the six shared materials in `viewmodel.ts` that every procedural
 *            weapon is built from.
 *   `gltf` → the four named primitives in the embedded AK-47 asset
 *            (Wood / DarkSteel / MatteMetal / Bakelite), which `ak47-model.ts`
 *            already caches by `src.name`.
 *
 * Two constraints hold every entry inside the safe rendering band:
 *
 *  1. The viewmodel scene has **no environment map**. `rematerialize` therefore
 *     caps metalness at 0.42 and holds roughness in [0.34, 0.88], because a
 *     surface that metallic has nothing to reflect and renders as a flat black
 *     silhouette. Every finish below is authored as *painted* or *worn* metal,
 *     never polished — a "chrome" skin would look broken, not premium.
 *  2. A skin changes no gameplay value. Nothing in this module is read by
 *     `computeSpread`, `patternAt`, `recoilComp` or any damage path, so finishes
 *     carry zero balance risk against the honest-physics bot rework.
 *
 * This module imports only a type, so it stays free of three.js and can be read
 * by the lobby UI without pulling the renderer into the main bundle.
 */
import type { SkinId } from '../types';

/** Procedural viewmodel slots — mirrors the `mats` keys in `viewmodel.ts`. */
export type ProcSlot = 'metal' | 'dark' | 'wood' | 'steel' | 'olive' | 'glass';

/** Authored glTF primitive names inside the embedded AK-47 asset. */
export type GltfSlot = 'Wood' | 'DarkSteel' | 'MatteMetal' | 'Bakelite';

export interface SkinDef {
  id: SkinId;
  name: string;
  /** Loadout swatch, so the picker needs no preview render. */
  swatch: number;
  proc: Record<ProcSlot, number>;
  /** Omitted slots keep the asset's authored colour. */
  gltf: Partial<Record<GltfSlot, number>>;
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
    gltf: {},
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
    gltf: {
      Wood: 0x9a6b3f,
      DarkSteel: 0x5c5340,
      MatteMetal: 0x8a7a5c,
      Bakelite: 0x6e5a34,
    },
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
    gltf: {
      Wood: 0x8a8f96,
      DarkSteel: 0x4a5259,
      MatteMetal: 0xa8b0b8,
      Bakelite: 0x6a7076,
    },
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
    gltf: {
      Wood: 0x2a2118,
      DarkSteel: 0x141518,
      MatteMetal: 0x1e2024,
      Bakelite: 0x2a1a12,
    },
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
    gltf: {
      Wood: 0xb4551f,
      DarkSteel: 0x241f1c,
      MatteMetal: 0x3a3330,
      Bakelite: 0x8a3c14,
    },
  },
};

export const SKIN_ORDER: SkinId[] = ['factory', 'desert', 'winter', 'night', 'blaze'];
