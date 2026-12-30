/**
 * Gets a match's files in while the player is still in the lobby, a little at a
 * time and most important first, so that pressing play has almost nothing left
 * to wait for.
 */
import { WEAPON_ORDER } from '../weapons/weapon-specs';
import { roster } from '../roster';
import { TEAM_LOOKS } from '../renderer/character-catalog';
import { isWeak } from './device';
import { checkFiles, dropFiles, getFile } from '../renderer/files';
import { KIT_FILES } from '../renderer/kit-files';
import { resolvePerfProfile } from '../renderer/perf-config';
import { openKit } from '../renderer/scenery';
import { loadSkinnedCharacter, loadWorldWeaponGlb } from '../renderer/skinned-bot';
import { fineSheets, FIRST_SHEETS } from '../renderer/surfaces';
import type { MatchSettings, WeaponId } from '../types';

const idle = (): Promise<void> => new Promise((go) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => go(), { timeout: 1500 });
  else setTimeout(go, 200);
});

/** The outfits a match of this size puts on the field. */
export const looksFor = (counts: ReturnType<typeof roster>): ['CT' | 'T', number][] =>
  (['CT', 'T'] as const).flatMap((team) => TEAM_LOOKS[team].slice(0, counts[team] + (team === 'CT' ? 1 : 0)).map((_, i): ['CT' | 'T', number] => [team, i]));

/** Start fetching for these settings. Call the result to stop. */
export function loadEarly(settings: MatchSettings): () => void {
  const { map, graphics } = settings;
  let stopped = false;
  const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
  const outdoor = map === 'long-second';
  const jobs: (() => Promise<unknown>)[] = [];
  if (outdoor) {
    jobs.push(() => openKit('party'));
    for (const url of FIRST_SHEETS) jobs.push(() => getFile(url));
  }
  for (const [team, i] of looksFor(roster(settings))) jobs.push(() => loadSkinnedCharacter(team, i));
  for (const id of WEAPON_ORDER) jobs.push(() => loadWorldWeaponGlb(id));
  if (outdoor) {
    for (const group of ['country', 'ruin'] as const) jobs.push(() => openKit(group));
    for (const url of fineSheets(resolvePerfProfile(graphics))) jobs.push(() => getFile(url));
  }
  const tidy = [checkFiles, () => dropFiles((url) => {
    const name = url.split('/models/estate/')[1];
    return name !== undefined && !Object.values(KIT_FILES).some((list) => list.includes(name));
  })];

  /** Works through a list; several of these may share one. */
  const lane = async (list: (() => Promise<unknown>)[]): Promise<void> => {
    for (let job = list.shift(); job; job = list.shift()) {
      await idle();
      if (stopped) return;
      await job().catch(() => undefined);
    }
  };
  const run = async (): Promise<void> => {
    // Let the lobby settle first.
    await new Promise((go) => setTimeout(go, 900));
    // Unpacking models takes memory, and a small phone has little: one at a time there.
    await Promise.all(isWeak() ? [lane(jobs)] : [lane(jobs), lane(jobs), lane(jobs)]);
    await lane(tidy);
  };
  // Someone counting their megabytes only downloads what they play.
  if (!saving) void run();
  return () => {
    stopped = true;
  };
}
