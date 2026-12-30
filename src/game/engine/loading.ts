/**
 * Loads a match in the open. The files start downloading at once, the engine is
 * put together meanwhile, and only what the first minute needs is waited for.
 */
import { openKit } from '../renderer/scenery';
import { loadSkinnedCharacter } from '../renderer/skinned-bot';
import { roster } from '../roster';
import { looksFor } from './early';
import { GameEngine, type EngineOptions } from './game-engine';
import { breathe, type Report } from './loading-steps';
import { matchOpens, matchSettled } from './device';
import { prepareMap } from '../map/active-map';

/** Resolves to a match ready to start, or null when `stopped` says nobody is waiting any more. */
export async function loadMatch(opts: EngineOptions, report: Report, stopped: () => boolean, built: (engine: GameEngine) => void): Promise<GameEngine | null> {
  matchOpens();
  report(0.02, 'Opening the gates');
  const { map } = opts.settings;
  if (map === 'long-second') openKit('party').catch(() => undefined);
  for (const [team, i] of looksFor(roster(opts.settings))) loadSkinnedCharacter(team, i).catch(() => undefined);
  // Two turns, so the loading screen is really on the glass before the heavy work.
  await breathe();
  await new Promise((done) => setTimeout(done, 60));
  if (stopped()) return null;
  report(0.08, 'Building the mansion');
  await new Promise((done) => setTimeout(done, 30));
  // In slices: a slow phone needs seconds for this, and a page that does not answer looks dead.
  while (!prepareMap(map, 12)) {
    await breathe();
    if (stopped()) return null;
  }
  await breathe();
  if (stopped()) return null;
  const engine = new GameEngine(opts);
  built(engine);
  report(0.25, 'Setting up the party');
  await engine.prepare((k, what) => report(0.25 + 0.75 * k, what));
  return stopped() ? null : engine;
}
