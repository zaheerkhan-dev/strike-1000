/**
 * Where a bullet goes on a map whose solids say what they are made of.
 *
 * Hedges, doors, crates and glass let a round through with less punch; stone,
 * boulders and engines stop it; water swallows it. The vault's solids carry no
 * material, so there every shot stops at the first thing it meets, as before.
 */
import { CEILING_Y } from '../constants';
import { ACTIVE_MAP } from '../map/active-map';
import { LIFT } from '../map/map-long-second';
import type { AABB, WeaponId } from '../types';
import { rayAABB, type SurfaceKind } from './ballistics';

/** Share of the damage left after a door, crate, car door or thin wall. */
const THROUGH_THIN: Record<WeaponId, number> = { 1: 0.55, 2: 0.45, 3: 0.2, 4: 0.45, 5: 0.75, 6: 0.25, 7: 0 };
const THROUGH_LEAVES = 0.95;
/** A round makes it through two things at most, and nothing thicker than this. */
const MAX_PASSES = 2;
const MAX_THICKNESS = 3;
/** Metres of water that stop a bullet. */
const WATER_STOP = 2;

export interface Pass {
  index: number;
  tIn: number;
  tOut: number;
  keep: number;
}

export interface ShotPath {
  /** Where the round stops, and on what. */
  t: number;
  index: number;
  surface: SurfaceKind;
  passes: Pass[];
  /** Distance at which it enters water, or Infinity. */
  waterAt: number;
  /** Where it goes through the frozen wave, nearest first. */
  wave: number[];
}

function keepOf(b: AABB, weapon: WeaponId): number {
  if (b.mat === 'glass') return 1;
  if (b.mat === 'soft') return weapon === 7 ? 0 : THROUGH_LEAVES;
  if (b.mat === 'thin' || b.mat === 'plaster') return THROUGH_THIN[weapon];
  return 0;
}

/** Far side of a box along a ray that is known to enter it. */
function exitOf(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, b: AABB): number {
  const far = (o: number, d: number, lo: number, hi: number): number => (Math.abs(d) < 1e-8 ? Infinity : ((d > 0 ? hi : lo) - o) / d);
  return Math.min(far(ox, dx, b.minX, b.maxX), far(oy, dy, b.minY, b.maxY), far(oz, dz, b.minZ, b.maxZ));
}

/** Outward normal of the face a ray enters or leaves through at a point on the box. */
export function faceNormal(b: AABB, x: number, y: number, z: number, out: { x: number; y: number; z: number }): void {
  const d = [x - b.minX, b.maxX - x, y - b.minY, b.maxY - y, z - b.minZ, b.maxZ - z].map(Math.abs);
  const i = d.indexOf(Math.min(...d));
  out.x = i === 0 ? -1 : i === 1 ? 1 : 0;
  out.y = i === 2 ? -1 : i === 3 ? 1 : 0;
  out.z = i === 4 ? -1 : i === 5 ? 1 : 0;
}

const found: { t: number; index: number }[] = [];

/**
 * The pool stopped mid-air: an oval sheet of water above head height. A round
 * going through keeps half. The south half pours back with the second slip.
 */
const WAVE_KEEPS = 0.5;
const WAVE = { z: 9, rx: 9.4, rz: 6.2, low: LIFT + 2.6, high: LIFT + 6 };

function throughWave(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, out: ShotPath): void {
  const px = ox / WAVE.rx;
  const pz = (oz - WAVE.z) / WAVE.rz;
  const vx = dx / WAVE.rx;
  const vz = dz / WAVE.rz;
  const a = vx * vx + vz * vz;
  const b = px * vx + pz * vz;
  const root = b * b - a * (px * px + pz * pz - 1);
  if (a < 1e-9 || root <= 0) return;
  for (const t of [(-b - Math.sqrt(root)) / a, (-b + Math.sqrt(root)) / a]) {
    const y = oy + dy * t;
    if (t <= 0 || t >= out.t || y < WAVE.low || y > WAVE.high) continue;
    if (ACTIVE_MAP.stage >= 3 && oz + dz * t > WAVE.z) continue;
    out.wave.push(t);
  }
}

export function traceShot(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  range: number, solids: AABB[], weapon: WeaponId,
  normal: { x: number; y: number; z: number }, out: ShotPath,
): ShotPath {
  out.passes.length = 0;
  out.waterAt = Infinity;
  out.wave.length = 0;
  out.t = range;
  out.index = -1;
  out.surface = 'none';
  if (dy < -1e-7 && oy > 0 && -oy / dy < out.t) {
    out.t = -oy / dy;
    out.surface = 'floor';
  }
  if (dy > 1e-7 && oy < CEILING_Y && (CEILING_Y - oy) / dy < out.t) {
    out.t = (CEILING_Y - oy) / dy;
    out.surface = 'ceiling';
  }
  normal.x = 0;
  normal.y = out.surface === 'ceiling' ? -1 : 1;
  normal.z = 0;

  // First whatever stops it dead, then the things it passes on the way there.
  found.length = 0;
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (b.unseen) continue;
    const t = rayAABB(ox, oy, oz, dx, dy, dz, b);
    if (t < 0 || t >= out.t) continue;
    if (keepOf(b, weapon) > 0) {
      found.push({ t, index: i });
      continue;
    }
    out.t = t;
    out.index = i;
    out.surface = 'solid';
  }
  if (found.length > 0) {
    found.sort((a, b) => a.t - b.t);
    let used = 0;
    for (const f of found) {
      if (f.t >= out.t) break;
      const b = solids[f.index];
      const tOut = exitOf(ox, oy, oz, dx, dy, dz, b);
      const solid = b.mat !== 'glass';
      if (solid && (used >= MAX_PASSES || tOut - f.t > MAX_THICKNESS)) {
        out.t = f.t;
        out.index = f.index;
        out.surface = 'solid';
        break;
      }
      if (solid) used++;
      out.passes.push({ index: f.index, tIn: f.t, tOut, keep: keepOf(b, weapon) });
    }
  }
  if (out.surface === 'solid') {
    faceNormal(solids[out.index], ox + dx * out.t, oy + dy * out.t, oz + dz * out.t, normal);
  }

  for (const w of ACTIVE_MAP.wet) {
    if (!w.deep) continue;
    const t = rayAABB(ox, oy, oz, dx, dy, dz, w as unknown as AABB);
    if (t < 0 || t >= out.t || t >= out.waterAt) continue;
    out.waterAt = t;
  }
  if (out.waterAt + WATER_STOP < out.t) {
    out.t = out.waterAt + WATER_STOP;
    out.index = -1;
    out.surface = 'none';
  }
  if (ACTIVE_MAP.lastStage > 0 && ACTIVE_MAP.stage > 0) throughWave(ox, oy, oz, dx, dy, dz, out);
  return out;
}

export const newPath = (): ShotPath => ({ t: 0, index: -1, surface: 'none', passes: [], waterAt: Infinity, wave: [] });

/** Share of the damage a round still has at distance `t`. */
export function powerAt(path: ShotPath, t: number): number {
  let p = 1;
  for (const s of path.passes) if (s.tIn < t) p *= s.keep;
  if (t > path.waterAt) p *= Math.max(0, 1 - (t - path.waterAt) / WATER_STOP);
  for (const w of path.wave) if (w < t) p *= WAVE_KEEPS;
  return p;
}

/** Only leaves, thin cover and glass between here and there: worth shooting at blind. */
export function worthShooting(path: ShotPath, t: number): boolean {
  return path.t >= t - 0.4 && path.passes.length > 0;
}

/** Can somebody at one point see the other? Glass is no obstacle; leaves are. */
export function canSeePast(ax: number, ay: number, az: number, bx: number, by: number, bz: number, solids: AABB[]): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const d = Math.hypot(dx, dy, dz);
  if (d < 0.01) return true;
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (b.unseen || b.mat === 'glass') continue;
    const t = rayAABB(ax, ay, az, dx / d, dy / d, dz / d, b);
    if (t >= 0 && t < d - 0.12) return false;
  }
  return true;
}
