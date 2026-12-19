/**
 * 2D floor-plan geometry helpers shared by the map, the nav graph and the
 * validator. Pure functions over `AABB[]` — no three.js and no import from
 * `map-1000.ts`, so the floorplan can call them without a circular import.
 */
import type { AABB } from '../types';

/** Solids shorter than this are curbs: a walking body steps over them. */
export const CURB_HEIGHT = 0.5;

/** 2D Liang–Barsky segment vs AABB. True when the segment enters the box. */
export function segmentHitsBox(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  let t0 = 0;
  let t1 = 1;

  if (Math.abs(dx) < 1e-9) {
    if (x1 < minX || x1 > maxX) return false;
  } else {
    let a = (minX - x1) / dx;
    let b = (maxX - x1) / dx;
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  if (Math.abs(dz) < 1e-9) {
    if (z1 < minZ || z1 > maxZ) return false;
  } else {
    let a = (minZ - z1) / dz;
    let b = (maxZ - z1) / dz;
    if (a > b) {
      const t = a;
      a = b;
      b = t;
    }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }

  return true;
}

/**
 * True when the straight line a→b passes closer than `clearance` to any
 * blocking solid. `trim` shaves both ends so a node placed beside cover stays
 * reachable without accepting grazing approach lines.
 */
export function segmentBlocked(
  solids: AABB[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
  clearance: number,
  trim = 0.28,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return false;

  const t = Math.min(trim, len * 0.45);
  const ux = dx / len;
  const uz = dz / len;
  const x1 = ax + ux * t;
  const z1 = az + uz * t;
  const x2 = bx - ux * t;
  const z2 = bz - uz * t;

  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s.maxY - s.minY <= CURB_HEIGHT) continue;
    if (
      segmentHitsBox(
        x1,
        z1,
        x2,
        z2,
        s.minX - clearance,
        s.maxX + clearance,
        s.minZ - clearance,
        s.maxZ + clearance,
      )
    ) {
      return true;
    }
  }
  return false;
}

/** Shortest distance from a point to a solid's footprint (0 when inside). */
export function distToSolid(x: number, z: number, s: AABB): number {
  const dx = Math.max(s.minX - x, 0, x - s.maxX);
  const dz = Math.max(s.minZ - z, 0, z - s.maxZ);
  return Math.hypot(dx, dz);
}

/** True when (x, z) lies inside the solid's footprint (2D only). */
export function pointInSolid(x: number, z: number, s: AABB): boolean {
  return x > s.minX && x < s.maxX && z > s.minZ && z < s.maxZ;
}

/** True when (x, z) lies inside any blocking solid. */
export function insideAnySolid(solids: AABB[], x: number, z: number): boolean {
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s.maxY - s.minY <= CURB_HEIGHT) continue;
    if (pointInSolid(x, z, s)) return true;
  }
  return false;
}
