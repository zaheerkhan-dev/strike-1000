/**
 * Hitscan ballistics: slab ray-vs-AABB, articulated hitboxes, Box–Muller
 * polar cone spread, distance falloff. Zero allocation on the hot path.
 */
import { BRICK_HEIGHT, CEILING_Y } from '../constants';
import type { AABB } from '../types';
import { gaussian, tmpDir, type V3 } from '../math/pool';

export const NO_HIT = -1;
export const HIT_FLOOR = -2;
export const HIT_CEILING = -3;

export type SurfaceKind = 'none' | 'solid' | 'floor' | 'ceiling';

/**
 * Ray vs AABB (slab method). Returns entry distance `t` (>=0) or NO_HIT.
 * Handles rays starting inside the box (returns 0).
 */
export function rayAABB(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  b: AABB,
): number {
  let tmin = 0;
  let tmax = Infinity;

  // X
  if (Math.abs(dx) < 1e-8) {
    if (ox < b.minX || ox > b.maxX) return NO_HIT;
  } else {
    const inv = 1 / dx;
    let t1 = (b.minX - ox) * inv;
    let t2 = (b.maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return NO_HIT;
  }
  // Y
  if (Math.abs(dy) < 1e-8) {
    if (oy < b.minY || oy > b.maxY) return NO_HIT;
  } else {
    const inv = 1 / dy;
    let t1 = (b.minY - oy) * inv;
    let t2 = (b.maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return NO_HIT;
  }
  // Z
  if (Math.abs(dz) < 1e-8) {
    if (oz < b.minZ || oz > b.maxZ) return NO_HIT;
  } else {
    const inv = 1 / dz;
    let t1 = (b.minZ - oz) * inv;
    let t2 = (b.maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return NO_HIT;
  }
  return tmin;
}

export interface RaycastHit {
  t: number;
  index: number;
  surface: SurfaceKind;
}

const defaultRayHit: RaycastHit = { t: 0, index: -1, surface: 'none' };

/** Nearest world hit along a ray (solids + floor y=0 + ceiling y=CEILING_Y). Writes surface normal into `normalOut`. */
export function raycastSolids(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  solids: AABB[],
  normalOut: V3,
  out: RaycastHit = defaultRayHit,
): RaycastHit {
  let best = maxDist;
  let bestIdx = -1;
  let surface: SurfaceKind = 'none';

  for (let i = 0; i < solids.length; i++) {
    if (solids[i].unseen) continue;
    const t = rayAABB(ox, oy, oz, dx, dy, dz, solids[i]);
    if (t >= 0 && t < best) {
      best = t;
      bestIdx = i;
      surface = 'solid';
    }
  }

  // Floor plane (y = 0)
  if (dy < -1e-7 && oy > 0) {
    const tf = -oy / dy;
    if (tf >= 0 && tf < best) {
      best = tf;
      bestIdx = HIT_FLOOR;
      surface = 'floor';
    }
  }

  // Ceiling slab (y = CEILING_Y)
  if (dy > 1e-7 && oy < CEILING_Y) {
    const tc = (CEILING_Y - oy) / dy;
    if (tc >= 0 && tc < best) {
      best = tc;
      bestIdx = HIT_CEILING;
      surface = 'ceiling';
    }
  }

  if (surface === 'solid' && bestIdx >= 0) {
    const b = solids[bestIdx];
    const hx = ox + dx * best;
    const hy = oy + dy * best;
    const hz = oz + dz * best;
    const ex = Math.min(Math.abs(hx - b.minX), Math.abs(hx - b.maxX));
    const ey = Math.min(Math.abs(hy - b.minY), Math.abs(hy - b.maxY));
    const ez = Math.min(Math.abs(hz - b.minZ), Math.abs(hz - b.maxZ));
    normalOut.x = 0;
    normalOut.y = 0;
    normalOut.z = 0;
    if (ex <= ey && ex <= ez) normalOut.x = hx - b.minX < b.maxX - hx ? -1 : 1;
    else if (ey <= ez) normalOut.y = hy - b.minY < b.maxY - hy ? -1 : 1;
    else normalOut.z = hz - b.minZ < b.maxZ - hz ? -1 : 1;
  } else if (surface === 'floor') {
    normalOut.x = 0;
    normalOut.y = 1;
    normalOut.z = 0;
  } else if (surface === 'ceiling') {
    normalOut.x = 0;
    normalOut.y = -1;
    normalOut.z = 0;
  }
  out.t = best;
  out.index = bestIdx;
  out.surface = surface;
  return out;
}

/* ------------------------------------------------------------ hitboxes */

export const ZONE_HEAD = 0;
export const ZONE_TORSO = 1;
export const ZONE_LEGS = 2;

/** Reusable hitbox triple — filled per bot, per shot. */
export interface HitBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  zone: number;
}

export const hitboxes: HitBox[] = [
  { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, zone: ZONE_HEAD },
  { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, zone: ZONE_TORSO },
  { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, zone: ZONE_LEGS },
];

/** Writes 3 world-space hitboxes for a standing/crouching combatant. */
export function writeHitboxes(
  x: number,
  y: number,
  z: number,
  height: number,
  yaw: number,
): void {
  const hw = height >= BRICK_HEIGHT ? 0.28 : 0.26;
  const headHalf = 0.135;
  // When crouched, the torso leans forward along facing (-sin(yaw), -cos(yaw))
  const lean = height < BRICK_HEIGHT + 0.2 ? 0.09 : 0;
  const fwdX = -Math.sin(yaw) * lean;
  const fwdZ = -Math.cos(yaw) * lean;
  const headTop = y + height;
  const headBot = y + height * 0.86;
  const torsoTop = headBot;
  const torsoBot = y + height * 0.5;

  const h = hitboxes[0];
  h.minX = x + fwdX - headHalf;
  h.maxX = x + fwdX + headHalf;
  h.minY = headBot;
  h.maxY = headTop;
  h.minZ = z + fwdZ - headHalf;
  h.maxZ = z + fwdZ + headHalf;

  const t = hitboxes[1];
  t.minX = x - hw;
  t.maxX = x + hw;
  t.minY = torsoBot;
  t.maxY = torsoTop;
  t.minZ = z - hw;
  t.maxZ = z + hw;

  const l = hitboxes[2];
  l.minX = x - hw * 0.85;
  l.maxX = x + hw * 0.85;
  l.minY = y;
  l.maxY = torsoBot;
  l.minZ = z - hw * 0.85;
  l.maxZ = z + hw * 0.85;
}

const tmpBox: AABB = {
  minX: 0,
  maxX: 0,
  minY: 0,
  maxY: 0,
  minZ: 0,
  maxZ: 0,
  kind: 'stone',
};

/** Ray vs a combatant's three hitboxes. Returns t and zone via out params. */
export function raycastHitboxes(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  x: number,
  y: number,
  z: number,
  height: number,
  yaw: number,
  zoneOut: { zone: number },
): number {
  writeHitboxes(x, y, z, height, yaw);
  let best = maxDist;
  let bestZone = -1;
  for (let i = 0; i < 3; i++) {
    const hb = hitboxes[i];
    tmpBox.minX = hb.minX;
    tmpBox.maxX = hb.maxX;
    tmpBox.minY = hb.minY;
    tmpBox.maxY = hb.maxY;
    tmpBox.minZ = hb.minZ;
    tmpBox.maxZ = hb.maxZ;
    const t = rayAABB(ox, oy, oz, dx, dy, dz, tmpBox);
    if (t >= 0 && t < best) {
      best = t;
      bestZone = hb.zone;
    }
  }
  zoneOut.zone = bestZone;
  return bestZone < 0 ? NO_HIT : best;
}

/* ---------------------------------------------------------------- spread */

/** Box–Muller polar cone perturbation around a unit direction. */
export function applySpread(
  dx: number,
  dy: number,
  dz: number,
  spread: number,
  out: V3,
): V3 {
  // orthonormal basis
  let ux: number;
  let uy: number;
  let uz: number;
  if (Math.abs(dy) < 0.99) {
    ux = -dz;
    uy = 0;
    uz = dx;
  } else {
    ux = 1;
    uy = 0;
    uz = 0;
  }
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  // v = d × u
  const vx = dy * uz - dz * uy;
  const vy = dz * ux - dx * uz;
  const vz = dx * uy - dy * ux;

  const a = gaussian() * spread * 0.5;
  const b = gaussian() * spread * 0.5;

  out.x = dx + ux * a + vx * b;
  out.y = dy + uy * a + vy * b;
  out.z = dz + uz * a + vz * b;
  const l = Math.hypot(out.x, out.y, out.z) || 1;
  out.x /= l;
  out.y /= l;
  out.z /= l;
  return out;
}

export function falloff(baseDamage: number, rangeMod: number, distance: number): number {
  return baseDamage * Math.pow(rangeMod, distance / 12.5);
}

export const tmpSpreadDir = tmpDir;
