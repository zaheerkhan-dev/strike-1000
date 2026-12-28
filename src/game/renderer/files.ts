/**
 * Fetches the game's files and keeps them on the player's own disk, so the
 * second match starts without downloading anything.
 *
 * A file whose name carries a hash never changes and is kept for good. Any other
 * is used from the disk at once, and checked for a newer one when there is time.
 */
const STORE = 'strike-1000-files';

let store: Promise<Cache | null> | undefined;
/** Files on their way, so nobody asks for the same one twice. */
const coming = new Map<string, Promise<ArrayBuffer>>();
/** Files used from the disk that may have changed since. */
const unchecked = new Set<string>();

function disk(): Promise<Cache | null> {
  store ??= (async () => {
    // While building the game, always show the newest art.
    if (import.meta.env.DEV) return null;
    try {
      return await caches.open(STORE);
    } catch {
      return null;
    }
  })();
  return store;
}

async function fetchGood(url: string, how?: RequestInit): Promise<Response> {
  const res = await fetch(url, how);
  // A host that answers everything with the home page has not got the file.
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error(`${url}: ${res.status}`);
  return res;
}

async function keep(kept: Cache | null, url: string, res: Response): Promise<void> {
  try {
    await kept?.put(url, res);
  } catch {
    /* the disk is full, or this browser will not have it */
  }
}

/** One file's bytes. `sealed` names never change what is in them. */
export function getFile(url: string, sealed = false): Promise<ArrayBuffer> {
  let job = coming.get(url);
  if (!job) {
    job = (async () => {
      const kept = await disk();
      const hit = await kept?.match(url).catch(() => undefined);
      if (hit) {
        if (!sealed) unchecked.add(url);
        return hit.arrayBuffer();
      }
      const res = await fetchGood(url);
      void keep(kept, url, res.clone());
      return res.arrayBuffer();
    })().finally(() => coming.delete(url));
    coming.set(url, job);
  }
  return job;
}

/** Look for newer versions of what was used from the disk, one at a time. The next match gets them. */
export async function checkFiles(): Promise<void> {
  const kept = await disk();
  if (!kept) return;
  for (const url of [...unchecked]) {
    unchecked.delete(url);
    try {
      const old = await kept.match(url);
      const res = await fetchGood(url, { cache: 'no-cache' });
      const mark = res.headers.get('etag') ?? res.headers.get('last-modified');
      if (mark && mark === (old?.headers.get('etag') ?? old?.headers.get('last-modified'))) void res.body?.cancel();
      else await keep(kept, url, res);
    } catch {
      return;
    }
  }
}

/** Throw away kept files nobody will ask for again. */
export async function dropFiles(old: (url: string) => boolean): Promise<void> {
  const kept = await disk();
  if (!kept) return;
  for (const req of await kept.keys()) if (old(req.url)) await kept.delete(req);
}
