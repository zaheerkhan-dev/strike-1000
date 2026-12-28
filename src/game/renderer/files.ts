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

/**
 * Waits before asking again for a file that did not come, in milliseconds. A host
 * that counts requests does so by the minute, so together they outlast one.
 */
const AGAIN = [700, 2500, 8000, 20000, 32000];

/** Bytes that have come in, and bytes that were announced. */
let got = 0;
let due = 0;
let moved = 0;

/** Something came in or was finished: whoever is waiting should wait on. */
export const stir = (): void => {
  moved = performance.now();
};
/** When something last came in or was finished. */
export const lastStir = (): number => moved;
/** Bytes so far, and bytes known to be still on their way. */
export const downloads = (): { got: number; left: number } => ({ got, left: Math.max(0, due - got) });

class NoSuchFile extends Error {}

async function fetchGood(url: string, how?: RequestInit): Promise<Response> {
  const res = await fetch(url, how);
  // A host that answers everything with the home page has not got the file.
  if (res.status === 404 || res.headers.get('content-type')?.includes('text/html')) throw new NoSuchFile(`${url}: ${res.status}`);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res;
}

/** A file's bytes, counted as they come. */
async function readAll(res: Response): Promise<ArrayBuffer> {
  stir();
  if (!res.body) return res.arrayBuffer();
  const said = Number(res.headers.get('content-length')) || 0;
  due += said;
  let size = 0;
  try {
    const parts: Uint8Array[] = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
      got += value.length;
      stir();
    }
    due += size - said;
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    return all.buffer;
  } catch (err) {
    due -= said;
    got -= size;
    throw err;
  }
}

/** Fetch a file, asking again when the line drops or the host is too busy. */
async function download(url: string, kept: Cache | null): Promise<ArrayBuffer> {
  for (let go = 0; ; go++) {
    try {
      const res = await fetchGood(url);
      const copy = kept ? res.clone() : null;
      const data = await readAll(res);
      if (copy) void keep(kept, url, copy);
      return data;
    } catch (err) {
      if (err instanceof NoSuchFile || go >= AGAIN.length) throw err;
      await new Promise((on) => setTimeout(on, AGAIN[go]));
    }
  }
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
      return download(url, kept);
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
