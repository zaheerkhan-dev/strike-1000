/**
 * STRIKE 1000 — touch device helpers.
 * Pure detection + joystick math. No React, no three.js, no allocation in the hot path.
 */
import { TOUCH_DEADZONE } from '../constants';

/** Coarse-pointer / multi-touch detection. Safe during SSR. */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { msMaxTouchPoints?: number };
  const points = nav.maxTouchPoints ?? nav.msMaxTouchPoints ?? 0;
  if (points > 0) return true;
  // older mobile browsers expose touch only through the event hook
  if ('ontouchstart' in window) return true;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export function isPortrait(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia('(orientation: portrait)').matches) return true;
  } catch {
    /* fall through */
  }
  return window.innerHeight > window.innerWidth;
}

/** Reusable scratch result so the joystick never allocates per pointermove. */
export interface StickVector {
  x: number;
  y: number;
  mag: number;
}

export const stickVector: StickVector = { x: 0, y: 0, mag: 0 };

/**
 * Convert a screen-space offset from the stick centre into a normalised
 * (x = strafe, y = forward) vector with radial deadzone rescaling.
 * Mutates and returns the shared `stickVector`.
 */
export function readStick(dx: number, dy: number, radius: number): StickVector {
  const r = radius > 0 ? radius : 1;
  let nx = dx / r;
  let ny = dy / r;
  let mag = Math.hypot(nx, ny);
  if (mag > 1) {
    nx /= mag;
    ny /= mag;
    mag = 1;
  }
  if (mag <= TOUCH_DEADZONE) {
    stickVector.x = 0;
    stickVector.y = 0;
    stickVector.mag = 0;
    return stickVector;
  }
  // rescale so the usable range starts at the deadzone edge
  // Full speed comes a good way before the rim: a thumb should not have to stretch to run.
  const scaled = Math.min(1, (mag - TOUCH_DEADZONE) / (0.78 - TOUCH_DEADZONE));
  const inv = 1 / mag;
  stickVector.x = nx * inv * scaled;
  stickVector.y = ny * inv * scaled;
  stickVector.mag = scaled;
  return stickVector;
}

/**
 * Best-effort immersive mode. iOS Safari refuses fullscreen on iPhone and
 * orientation lock only works inside fullscreen, so both are fire-and-forget.
 */
export function requestImmersive(el: HTMLElement): void {
  const target = el as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  try {
    const p = target.requestFullscreen?.({ navigationUI: 'hide' });
    if (p && typeof p.catch === 'function') p.catch(() => undefined);
    else if (!target.requestFullscreen) target.webkitRequestFullscreen?.();
  } catch {
    /* not supported */
  }
  try {
    const orientation = window.screen?.orientation as
      | (ScreenOrientation & { lock?: (o: string) => Promise<void> })
      | undefined;
    const p = orientation?.lock?.('landscape');
    if (p && typeof p.catch === 'function') p.catch(() => undefined);
  } catch {
    /* not supported */
  }
}
