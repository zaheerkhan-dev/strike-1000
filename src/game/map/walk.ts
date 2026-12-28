/**
 * Height-aware walking rules shared by the player, the bots and the nav
 * builder, so a route the builder accepts is one a body can really take.
 */
import type { AABB } from '../types';
import { solidsNear } from './solid-grid';

/** Tallest ledge a grounded body walks up or down without jumping. */
export const STEP_HEIGHT = 0.35;
const BODY_HEIGHT = 1.78;
const SAMPLE = 0.12;

/** Highest solid top under a footprint that is not above `maxTop` (0 = base floor). */
export function supportTop(near: readonly AABB[], x: number, z: number, r: number, maxTop: number): number {
  let top = 0;
  for (let i = 0; i < near.length; i++) {
    const b = near[i];
    if (b.maxY <= top || b.maxY > maxTop) continue;
    if (x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ) top = b.maxY;
  }
  return top;
}

/** True when nothing solid overlaps a body standing at (x, y, z). */
export function bodyFree(near: readonly AABB[], x: number, y: number, z: number, r: number, h: number): boolean {
  for (let i = 0; i < near.length; i++) {
    const b = near[i];
    if (
      x + r > b.minX && x - r < b.maxX &&
      z + r > b.minZ && z - r < b.maxZ &&
      y + h > b.minY && y + 1e-3 < b.maxY
    ) return false;
  }
  return true;
}

/** The solid a body at height `y` is resting on, if any. */
export function solidUnder(near: readonly AABB[], x: number, z: number, r: number, y: number): AABB | null {
  for (let i = 0; i < near.length; i++) {
    const b = near[i];
    if (Math.abs(b.maxY - y) > 1e-3) continue;
    if (x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ) return b;
  }
  return null;
}

/**
 * Walk a straight line on foot: up and down steps, never over a drop.
 * Returns the height reached at the far end, or NaN when the way is blocked.
 */
export function walkLine(
  solids: AABB[],
  ax: number, ay: number, az: number,
  bx: number, bz: number,
  r: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / SAMPLE));
  let y = ay;
  for (let i = 1; i <= n; i++) {
    const x = ax + (dx * i) / n;
    const z = az + (dz * i) / n;
    const near = solidsNear(solids, x, z);
    const top = supportTop(near, x, z, r, y + STEP_HEIGHT);
    if (y - top > STEP_HEIGHT) return NaN;
    if (!bodyFree(near, x, top, z, r, BODY_HEIGHT)) return NaN;
    if (top > 0 && solidUnder(near, x, z, r, top)?.noStand) return NaN;
    y = top;
  }
  return y;
}

/**
 * Which way to push a body off a top it may not stand on: the nearest edge
 * that can be reached and leads down rather than onto another such top. Returns 0 -x, 1 +x, 2 -z, 3 +z, or -1 when boxed in.
 */
export function wayOff(solids: AABB[], b: AABB, x: number, y: number, z: number, r: number, h: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let dir = 0; dir < 4; dir++) {
    const d = dir === 0 ? x - b.minX : dir === 1 ? b.maxX - x : dir === 2 ? z - b.minZ : b.maxZ - z;
    if (d >= bestD) continue;
    const ex = dir === 0 ? b.minX - r - 0.02 : dir === 1 ? b.maxX + r + 0.02 : x;
    const ez = dir === 2 ? b.minZ - r - 0.02 : dir === 3 ? b.maxZ + r + 0.02 : z;
    if (solidUnder(solidsNear(solids, ex, ez), ex, ez, r, y)?.noStand) continue;
    let clear = true;
    const n = Math.ceil(Math.hypot(ex - x, ez - z) / 0.4);
    for (let i = 1; i <= n && clear; i++) {
      const sx = x + ((ex - x) * i) / n;
      const sz = z + ((ez - z) * i) / n;
      clear = bodyFree(solidsNear(solids, sx, sz), sx, y, sz, r, h);
    }
    if (!clear) continue;
    best = dir;
    bestD = d;
  }
  return best;
}

/**
 * Nearest spot to (x, z) where a body fits at height `y` with floor under it.
 * Used when the map changes under someone. Leaves a body that already fits.
 */
export function freeSpot(solids: AABB[], x: number, y: number, z: number, r: number, h: number): { x: number; z: number } {
  const fits = (px: number, pz: number, floor: boolean): boolean => {
    const near = solidsNear(solids, px, pz);
    return bodyFree(near, px, y + 0.02, pz, r, h) && (!floor || y - supportTop(near, px, pz, r * 0.5, y + STEP_HEIGHT) < 0.4);
  };
  if (fits(x, z, false)) return { x, z };
  for (const floor of [true, false]) {
    for (let d = 0.3; d < 8; d += 0.3) {
      const n = Math.ceil(d * 12);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const px = x + Math.cos(a) * d;
        const pz = z + Math.sin(a) * d;
        if (fits(px, pz, floor)) return { x: px, z: pz };
      }
    }
  }
  return { x, z };
}
