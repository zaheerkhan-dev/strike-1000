/** Small helpers for doing heavy work without freezing the page. */
import { downloads, lastStir } from '../renderer/files';

/** `share` 0..1, and what is going on in a few plain words. */
export type Report = (share: number, what: string) => void;

/** Give up on the rest once nothing has come in for this long, and in any case after so long, in seconds. */
const PATIENCE = 14;
const LIMIT = 75;

/** Hand the page a moment to paint and answer the user. */
export const breathe = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/**
 * All of these, whatever becomes of each: a missing file must not keep anyone from
 * playing. A slow line is waited for as long as it brings something; a dead one is not.
 */
export async function together(jobs: (Promise<unknown> | undefined)[], report: (share: number) => void, patience = PATIENCE, limit = LIMIT): Promise<void> {
  const real = jobs.filter((j) => j !== undefined);
  const from = performance.now();
  let last = from;
  let done = 0;
  const all = Promise.all(real.map((j) => j.catch((err: unknown) => console.warn('[loading]', err)).then(() => {
    done++;
    last = performance.now();
  })));
  while (done < real.length) {
    report(done / real.length);
    await Promise.race([all, new Promise((on) => setTimeout(on, 250))]);
    const now = performance.now();
    if (now - Math.max(last, lastStir()) < patience * 1000 && now - from < limit * 1000) continue;
    if (done < real.length) console.warn(`[loading] starting with ${real.length - done} of ${real.length} parts still on their way`);
    break;
  }
  report(done / Math.max(1, real.length));
}

/** What to say while files come in: how much is left, once that is worth saying. */
export function stillToCome(what: string): string {
  const { left } = downloads();
  return left > 2e5 ? `Downloading the party: ${(left / 1e6).toFixed(1)} MB to go` : what;
}

/** Notes how long each part of loading took, for the browser's console. */
export class LoadClock {
  private readonly from = performance.now();
  private readonly parts: string[] = [];

  /** Note a part that started at `since`. */
  note(part: string, since: number): void {
    this.parts.push(`${part} ${((performance.now() - since) / 1000).toFixed(2)}s`);
  }

  /** Pass a job through, noting when it ends. */
  time<T>(part: string, job: Promise<T> | undefined): Promise<T> | undefined {
    const since = performance.now();
    job?.then(() => this.note(part, since), () => this.note(`${part} (failed)`, since));
    return job;
  }

  done(): void {
    const { got, left } = downloads();
    console.info(`[loading] ready in ${((performance.now() - this.from) / 1000).toFixed(2)}s: ${this.parts.join(', ')}. Downloaded ${(got / 1e6).toFixed(1)} MB, ${(left / 1e6).toFixed(1)} MB still coming`);
  }
}
