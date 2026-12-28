/** What the mansion's own systems may ask of the engine. */
import type { Bot } from '../ai/bot-controller';
import type { SoundEngine } from '../audio/sound-engine';
import type { PlayerBody } from '../physics/player-physics';
import type { EffectsPool } from '../renderer/effects-pool';

/** Who did it: the player, a bot by its id, or nobody. */
export const BY_PLAYER = -1;
export const BY_NOBODY = -3;

/** How much of the screen a message may take; see the plan's ranking of moments. */
export type Rank = 1 | 3 | 4 | 5;

export interface Host {
  readonly time: number;
  readonly body: PlayerBody;
  readonly alive: boolean;
  readonly yaw: number;
  readonly pitch: number;
  readonly bots: Bot[];
  readonly sound: SoundEngine;
  readonly effects: EffectsPool;
  /** The match is being fought right now. */
  readonly live: boolean;
  near: (x: number, z: number) => { dist: number; pan: number };
  /** `who` is a bot, or null for the player. Respects teams. Returns true if it landed. */
  hurt: (who: Bot | null, amount: number, label: string, by: number, x: number, z: number, armorPen?: number) => boolean;
  /** A grenade-like explosion at a share of a frag's strength. */
  blast: (x: number, y: number, z: number, strength: number, by: number) => void;
  light: (x: number, y: number, z: number, color: number, peak: number, seconds: number, reach: number) => void;
  /** Bots within earshot come to look. */
  alert: (x: number, z: number, loudness: number, y: number) => void;
  say: (rank: Rank, title: string, detail: string, seconds?: number) => void;
  shake: (amount: number) => void;
  /** Get everybody out of a solid that just appeared. */
  makeRoom: () => void;
}
