/**
 * What this device can take, remembered between matches.
 *
 * Phones say little about themselves, so three things are looked at: the few hints
 * they give, how matches really ran here, and whether one ever died. A tab that
 * runs out of memory gets no chance to say so; it leaves the mark set at the start
 * of loading behind, and the next match finds it.
 */
interface Memo {
  /** Too slow for the usual low setting. */
  weak?: boolean;
  /** How many steps below the chosen graphics it had to go to stay smooth. */
  eased?: number;
  /** A match was lost here: whatever the settings say, go easy. */
  crashed?: boolean;
  /** Set while a match loads and settles, gone once it runs. */
  opening?: boolean;
  /** What the first look said. */
  hint?: boolean;
}

const KEY = 'strike1000.device.v1';

const read = (): Memo => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Memo | null) ?? {};
  } catch {
    return {};
  }
};

const write = (part: Memo): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), ...part }));
  } catch {
    /* storage may be unavailable */
  }
};

/** Graphics chips of cheap and old phones, and drawing done without one. */
const SLOW = /Mali-(T|4\d\d|G3\d|G5[0-7]|G6[01]\b)|Adreno \(TM\) ([2-5]\d\d|6[01]\d)\b|PowerVR|Vivante|SwiftShader|llvmpipe|Apple A([7-9]|1[01]) /i;

function looksWeak(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  if ((nav.deviceMemory ?? 8) <= 2 || (nav.hardwareConcurrency || 8) <= 3) return true;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const chip = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return SLOW.test(chip);
  } catch {
    return false;
  }
}

/** Should the low setting be lighter still? */
export function isWeak(): boolean {
  const memo = read();
  if (memo.weak || memo.crashed) return true;
  if (memo.hint === undefined) {
    memo.hint = looksWeak();
    write({ hint: memo.hint });
  }
  return memo.hint;
}

export const hasCrashed = (): boolean => read().crashed === true;

/** The match ran badly even on the least there is to lower. */
export const noteSlow = (): void => write({ weak: true });
/** It took this many steps down from the chosen graphics. */
export const noteEased = (eased: number): void => write({ eased });
export const easedBefore = (): number => Math.max(0, Math.min(4, read().eased ?? 0));
/** The match was lost: the graphics card gave up, or the page went down. */
export const noteCrash = (): void => write({ crashed: true, opening: false });
/** The player picked other graphics: they want to see for themselves. */
export const forgetTrouble = (): void => write({ weak: false, crashed: false, hint: false, eased: 0 });

/** A match starts loading. Finds out whether the one before it took the page down. */
export function matchOpens(): void {
  if (read().opening) write({ crashed: true });
  write({ opening: true });
}
/** It runs, or the player left of their own accord. */
export const matchSettled = (): void => {
  if (read().opening) write({ opening: false });
};
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', matchSettled);
  // A page put away may be thrown out later through no fault of the game.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) matchSettled();
  });
}
