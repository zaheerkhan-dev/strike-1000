/** Small helpers for doing heavy work without freezing the page. */

/** `share` 0..1, and what is going on in a few plain words. */
export type Report = (share: number, what: string) => void;

/** Longest anything may hold up the start of a match, in seconds. */
const PATIENCE = 25;

/** Hand the page a moment to paint and answer the user. */
export const breathe = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/** All of these, whatever becomes of each: a missing file must not keep anyone from playing. */
export async function together(jobs: (Promise<unknown> | undefined)[], report: (share: number) => void, patience = PATIENCE): Promise<void> {
  const real = jobs.filter((j) => j !== undefined);
  let done = 0;
  const all = Promise.all(real.map((j) => j.catch((err: unknown) => console.warn('[loading]', err)).then(() => report(++done / real.length))));
  let timer = 0;
  await Promise.race([all, new Promise((late) => (timer = window.setTimeout(late, patience * 1000)))]);
  window.clearTimeout(timer);
}
