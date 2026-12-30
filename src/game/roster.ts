import { MAX_BOTS } from './constants';
import type { BotDifficulty, MatchSettings } from './types';

const count = (value: number | undefined, min: number, max: number, fallback: number) =>
  Math.max(min, Math.min(max, typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback));

function level(value: unknown, fallback: BotDifficulty): BotDifficulty {
  return value === 'low' || value === 'medium' || value === 'high' || value === 'expert' ? value : fallback;
}

/** Import old shared settings using the same split as the original match. */
export function botSettings(s: Partial<MatchSettings>, defaultCount = 7) {
  const botCount = count(s.botCount, 1, MAX_BOTS, defaultCount);
  const difficulty = level(s.difficulty, 'medium');
  const allyBots = count(s.allyBots, 0, MAX_BOTS - 1, Math.floor(botCount / 2));
  return {
    botCount, difficulty, allyBots,
    enemyBots: count(s.enemyBots, 1, MAX_BOTS - allyBots, Math.ceil(botCount / 2)),
    allyDifficulty: level(s.allyDifficulty, difficulty),
    enemyDifficulty: level(s.enemyDifficulty, difficulty),
  };
}

export function roster(s: Pick<MatchSettings, 'mode' | 'botCount' | 'allyBots' | 'enemyBots'>) {
  // In FFA these teams only determine character models and names.
  return s.mode === 'FFA'
    ? { CT: Math.floor(s.botCount / 2), T: Math.ceil(s.botCount / 2) }
    : { CT: s.allyBots, T: s.enemyBots };
}
