/**
 * The knife: always on your belt, silent, and deadly from behind.
 *
 * Left button slashes, right button stabs. A swing lands a moment after it starts,
 * along a small fan of rays, so what counts is where you look when the blade arrives.
 */
import type { AABB } from '../types';
import { raycastHitboxes } from './ballistics';
import { traceShot, type ShotPath } from './shot-path';
import { KNIFE } from './weapon-specs';

export { KNIFE };

export type KnifeMove = 'slashA' | 'slashB' | 'stab';

interface Blow {
  /** Metres from the eye. */
  reach: number;
  /** Seconds from the click to the blade arriving. */
  windup: number;
  /** Seconds until the next swing. */
  every: number;
  /** Yaw and pitch of the rays, straight ahead first: a near miss still lands. */
  fan: readonly (readonly [number, number])[];
}

const SLASH: Blow = {
  reach: 1.9,
  windup: 0.1,
  every: 0.45,
  fan: [[0, 0], [0.12, 0], [-0.12, 0], [0, -0.18], [0.26, 0], [-0.26, 0], [0, 0.14], [0.4, -0.05], [-0.4, -0.05]],
};
const STAB: Blow = {
  reach: 1.6,
  windup: 0.24,
  every: 1,
  fan: [[0, 0], [0.09, 0], [-0.09, 0], [0, -0.13], [0, 0.1]],
};

export const blowOf = (m: KnifeMove): Blow => (m === 'stab' ? STAB : SLASH);

const FIRST_SLASH = 40;
const NEXT_SLASH = 25;
const BACK_SLASH = 95;
const STAB_FRONT = 65;
/** Enough for anybody, armour and all. */
const STAB_BACK = 400;
/** A slash this soon after the last one is a follow-up. */
const COMBO = 0.85;
/** How squarely you must be behind them: the cosine of about 60 degrees. */
const BEHIND = 0.5;

/** Counts from the click to the blade landing, and from one slash to the next. */
export class KnifeSwing {
  move: KnifeMove | null = null;
  /** The slash about to land follows another. */
  followUp = false;
  private left = 0;
  private sinceSlash = 9;
  private other = false;

  start(stab: boolean): KnifeMove {
    const linked = this.sinceSlash < COMBO;
    this.other = linked && !this.other;
    this.followUp = linked;
    this.move = stab ? 'stab' : this.other ? 'slashB' : 'slashA';
    this.sinceSlash = stab ? 9 : 0;
    this.left = blowOf(this.move).windup;
    return this.move;
  }

  cancel(): void {
    this.move = null;
  }

  /** Returns the move on the one step it lands. */
  step(dt: number): KnifeMove | null {
    this.sinceSlash += dt;
    if (!this.move || (this.left -= dt) > 0) return null;
    const m = this.move;
    this.move = null;
    return m;
  }
}

export interface Victim {
  alive: boolean;
  pos: { x: number; y: number; z: number };
  height: number;
  yaw: number;
}

export interface KnifeHit<T> {
  who: T | null;
  t: number;
  dx: number;
  dy: number;
  dz: number;
}

/**
 * Who the blade reaches. The ray nearest to where you look wins; walls and cover stop each
 * one. `path` and `normal` are left as the winning ray had them, or the middle one's on a miss.
 */
export function reachFor<T extends Victim>(
  move: KnifeMove, ox: number, oy: number, oz: number, yaw: number, pitch: number,
  solids: AABB[], people: readonly T[], spare: (p: T) => boolean,
  normal: { x: number; y: number; z: number }, path: ShotPath,
): KnifeHit<T> {
  const { reach, fan } = blowOf(move);
  const zone = { zone: -1 };
  const ray = (dyaw: number, dpitch: number): KnifeHit<T> => {
    const y = yaw + dyaw;
    const p = Math.max(-1.55, Math.min(1.55, pitch + dpitch));
    const hit: KnifeHit<T> = { who: null, t: 0, dx: -Math.sin(y) * Math.cos(p), dy: Math.sin(p), dz: -Math.cos(y) * Math.cos(p) };
    hit.t = traceShot(ox, oy, oz, hit.dx, hit.dy, hit.dz, reach, solids, KNIFE, normal, path).t;
    for (const b of people) {
      if (!b.alive || spare(b)) continue;
      const t = raycastHitboxes(ox, oy, oz, hit.dx, hit.dy, hit.dz, hit.t, b.pos.x, b.pos.y, b.pos.z, b.height, b.yaw, zone);
      if (t < 0 || t >= hit.t) continue;
      hit.t = t;
      hit.who = b;
    }
    return hit;
  };
  for (const [a, b] of fan) {
    const hit = ray(a, b);
    if (hit.who) return hit;
  }
  return ray(0, 0);
}

/** Are they looking away from whoever stands at (x, z)? */
export function fromBehind(v: Victim, x: number, z: number): boolean {
  const dx = v.pos.x - x;
  const dz = v.pos.z - z;
  const d = Math.hypot(dx, dz);
  return d > 0.01 && (-Math.sin(v.yaw) * dx - Math.cos(v.yaw) * dz) / d > BEHIND;
}

export function knifeDamage(move: KnifeMove, behind: boolean, followUp: boolean): number {
  if (move === 'stab') return behind ? STAB_BACK : STAB_FRONT;
  return behind ? BACK_SLASH : followUp ? NEXT_SLASH : FIRST_SLASH;
}
