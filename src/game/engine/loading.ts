/**
 * Loads a match in the open: files first, then the engine, then everything the
 * engine wants to have ready, reporting how far along it is the whole way.
 */
import { TEAM_LOOKS } from '../renderer/character-catalog';
import { loadKit } from '../renderer/estate-props';
import { loadSkinnedCharacter } from '../renderer/skinned-bot';
import { GameEngine, type EngineOptions } from './game-engine';
import { breathe, together, type Report } from './loading-steps';

/** Resolves to a match ready to start, or null when `stopped` says nobody is waiting any more. */
export async function loadMatch(opts: EngineOptions, report: Report, stopped: () => boolean, built: (engine: GameEngine) => void): Promise<GameEngine | null> {
  const FILES = 0.35;
  report(0.01, 'Opening the gates');
  // Two turns, so the loading screen is really on the glass before the heavy work.
  await breathe();
  await new Promise((done) => setTimeout(done, 60));
  const { map, botCount } = opts.settings;
  const looks = (['CT', 'T'] as const).flatMap((team) => TEAM_LOOKS[team].slice(0, Math.ceil(botCount / 2) + 1).map((_, i) => loadSkinnedCharacter(team, i)));
  await together([map === 'long-second' ? loadKit() : undefined, ...looks], (k) => report(k * FILES, 'Fetching the furniture'));
  if (stopped()) return null;
  report(FILES, 'Building the mansion');
  await new Promise((done) => setTimeout(done, 30));
  if (stopped()) return null;
  const engine = new GameEngine(opts);
  built(engine);
  await engine.prepare((k, what) => report(FILES + (1 - FILES) * k, what));
  if (stopped()) return null;
  report(1, 'Ready');
  return engine;
}
