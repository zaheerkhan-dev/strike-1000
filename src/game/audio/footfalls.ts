import { solidUnder, STEP_HEIGHT } from '../map/walk';
import type { AABB, Vec3L } from '../types';
import type { Footing } from './foley';

export type Direction = 'up' | 'down' | 'level';

/** Accumulate actual travel. Treads are much shorter than a running stride,
 * so a change of height contributes to a step without firing on every riser. */
export class Gait {
  private progress = 0;
  private direction: Direction = 'level';
  private stride = 1;

  reset(): void {
    this.progress = 0;
    this.direction = 'level';
  }

  advance(distance: number, rise: number, speed: number): Direction | null {
    if (distance > 0.9 || Math.abs(rise) > STEP_HEIGHT + 0.01 || speed < 0.4) {
      this.reset();
      return null;
    }
    if (distance < 0.001) return null;
    if (Math.abs(rise) > 0.06) this.direction = rise > 0 ? 'up' : 'down';
    const length = Math.min(1.95, 0.76 + speed * 0.175);
    this.progress += (distance + Math.abs(rise) * 0.32) / length;
    if (this.progress < this.stride) return null;
    this.progress -= this.stride;
    this.stride = 0.965 + Math.random() * 0.07;
    const contact = this.direction;
    this.direction = 'level';
    return contact;
  }
}

/** Match the movement solver at tread edges, where the toe may be on
 * the next stair before the centre of the body crosses it. */
export function supportSound(near: readonly AABB[], pos: Vec3L, radius: number, ground: Footing): Footing {
  const { x, y, z } = pos;
  const box = solidUnder(near, x, z, 0.001, y) ?? solidUnder(near, x, z, radius, y);
  switch (box?.name) {
    case 'stair': return 'stepStair';
    case 'floor': return 'stepWood';
    case 'grate':
    case 'sports car':
    case 'time machine': return 'stepMetal';
    case 'roof walk':
    case 'balcony':
    case 'landing': return 'stepStone';
    case 'ground': return ground;
    default: return box ? 'stepStone' : ground;
  }
}

/** A clear stairwell carries the direct sound. A closed floor transmits
 * mostly the impact, especially when the listener stands underneath. */
export function stepPath(horizontal: number, pan: number, height: number, blocked: boolean) {
  const dist = Math.hypot(horizontal, height);
  const above = height > 1.4;
  const below = height < -1.4;
  return {
    dist,
    pan: pan * horizontal / Math.max(0.1, dist) * (blocked ? 0.72 : 1),
    gain: blocked ? (above ? 0.72 : below ? 0.49 : 0.61) : 1,
    far: Math.min(1, dist / 21 + (blocked ? (above ? 0.74 : 0.56) : 0)),
    overhead: above && blocked,
  };
}
