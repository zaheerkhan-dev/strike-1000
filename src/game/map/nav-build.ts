/**
 * Builds a waypoint graph for maps with more than one floor.
 *
 *  1. Flood the walkable surface on a half-metre lattice from a spawn point,
 *     using the same step rules the bodies use, so stairs join the floors.
 *  2. Thin the lattice to a sparse set of nodes that between them can see
 *     every reachable spot by a straight walk, starting with spots beside
 *     crouch-height cover.
 *  3. Link nodes that have a clear straight walk, bridging any islands with
 *     the lattice route between them, so the graph is always one piece.
 */
import { BOT_EYE, BOT_EYE_CROUCH } from '../constants';
import type { AABB, Waypoint } from '../types';
import type { Region } from './map-def';
import { distToSolid } from './map-geometry';
import { solidsNear } from './solid-grid';
import { walkLine } from './walk';

const LATTICE = 0.5;
const COVER_RADIUS = 3;
const LINK_RADIUS = 7;
/** One cover spot per this many metres is plenty. */
const COVER_SPACING = 3.5;
/** Slightly wider than a bot, so routes keep off the corners. */
const CLEARANCE = 0.4;

interface Spot {
  x: number;
  y: number;
  z: number;
  next: number[];
  node: number;
}

interface Seed {
  x: number;
  y?: number;
  z: number;
}

export function buildWaypoints(solids: AABB[], seed: Seed, noGo: Region[] = []): Waypoint[] {
  const steps = waypointSteps(solids, seed, noGo);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

/** The same build in small slices, so it can run between frames of a match. */
export function* waypointSteps(solids: AABB[], seed: Seed, noGo: Region[] = []): Generator<void, Waypoint[]> {
  const shut = (x: number, y: number, z: number): boolean =>
    noGo.some((r) => x > r.minX && x < r.maxX && y > r.minY && y < r.maxY && z > r.minZ && z < r.maxZ);
  /** Does the straight walk between two spots cut through somewhere off limits? */
  const crosses = (a: Spot, b: Spot): boolean => {
    if (noGo.length === 0) return false;
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.25);
    for (let i = 1; i < n; i++) {
      const k = i / n;
      if (shut(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k)) return true;
    }
    return false;
  };
  /* 1 — flood */
  const spots: Spot[] = [];
  const columns = new Map<number, number[]>();
  const at = (ix: number, iz: number, y: number): number => {
    const key = ix * 4096 + iz;
    let col = columns.get(key);
    if (!col) columns.set(key, (col = []));
    for (const s of col) if (Math.abs(spots[s].y - y) < 0.9) return s;
    col.push(spots.length);
    spots.push({ x: ix * LATTICE, y, z: iz * LATTICE, next: [], node: -1 });
    return spots.length - 1;
  };
  at(Math.round(seed.x / LATTICE), Math.round(seed.z / LATTICE), seed.y ?? 0);
  for (let i = 0; i < spots.length; i++) {
    if (i % 8 === 0) yield;
    const s = spots[i];
    const ix = Math.round(s.x / LATTICE);
    const iz = Math.round(s.z / LATTICE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dz === 0) continue;
        const x = (ix + dx) * LATTICE;
        const z = (iz + dz) * LATTICE;
        const y = walkLine(solids, s.x, s.y, s.z, x, z, CLEARANCE);
        if (!Number.isNaN(y) && !shut(x, y, z)) s.next.push(at(ix + dx, iz + dz, y));
      }
    }
  }

  /* 2 — sparse nodes, open ground first so few of them hug a wall */
  const order = spots.map((_, i) => i).sort((a, b) =>
    spots[b].next.length - spots[a].next.length || ((a * 2654435761) >>> 0) - ((b * 2654435761) >>> 0));
  const chosen: number[] = [];
  /** Chosen nodes by 7 m square, so a big map does not compare every pair. */
  const squares = new Map<number, number[]>();
  const squareOf = (x: number, z: number): number => Math.floor(x / LINK_RADIUS) * 512 + Math.floor(z / LINK_RADIUS);
  const nearby = function* (s: Spot): Generator<number, void> {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) yield* squares.get(squareOf(s.x + dx * LINK_RADIUS, s.z + dz * LINK_RADIUS)) ?? [];
    }
  };
  const anyNear = (s: Spot, test: (n: Spot) => boolean): boolean => {
    for (const n of nearby(s)) if (test(spots[chosen[n]])) return true;
    return false;
  };
  const clear = (a: Spot, b: Spot): boolean =>
    Math.abs(walkLine(solids, a.x, a.y, a.z, b.x, b.z, CLEARANCE) - b.y) < 0.3 && !crosses(a, b);
  const pick = (i: number): void => {
    if (spots[i].node >= 0) return;
    const key = squareOf(spots[i].x, spots[i].z);
    const square = squares.get(key);
    if (square) square.push(chosen.length);
    else squares.set(key, [chosen.length]);
    spots[i].node = chosen.length;
    chosen.push(i);
  };
  const covered = (s: Spot): boolean =>
    solidsNear(solids, s.x, s.z).some((b) => {
      const h = b.maxY - s.y;
      return h >= BOT_EYE_CROUCH && h < BOT_EYE && b.minY <= s.y + 0.3 && distToSolid(s.x, s.z, b) < 0.75;
    });
  yield;
  const isCover: boolean[] = [];
  for (const s of spots) {
    if (isCover.length % 64 === 0) yield;
    isCover.push(covered(s));
  }
  for (const i of order) {
    const s = spots[i];
    if (isCover[i] && !anyNear(s, (n) => Math.hypot(n.x - s.x, n.z - s.z, n.y - s.y) < COVER_SPACING)) pick(i);
  }
  let done = 0;
  for (const i of order) {
    if (done++ % 16 === 0) yield;
    const s = spots[i];
    if (!anyNear(s, (n) => Math.hypot(n.x - s.x, n.z - s.z) < COVER_RADIUS && Math.abs(n.y - s.y) < 3 && clear(s, n))) pick(i);
  }

  /* 3 — links */
  const links: Set<number>[] = chosen.map(() => new Set());
  const link = (a: number, b: number): void => {
    links[a].add(b);
    links[b].add(a);
  };
  const linkPairs = function* (from: number): Generator<void, void> {
    for (let a = from; a < chosen.length; a++) {
      if (a % 8 === 0) yield;
      for (const b of nearby(spots[chosen[a]])) {
        if (b >= a) continue;
        const p = spots[chosen[a]];
        const q = spots[chosen[b]];
        if (Math.hypot(p.x - q.x, p.z - q.z) < LINK_RADIUS && Math.abs(p.y - q.y) < 4 && clear(p, q) && clear(q, p)) link(a, b);
      }
    }
  };
  yield* linkPairs(0);
  for (;;) {
    const seen = new Set([0]);
    for (const n of seen) for (const m of links[n]) seen.add(m);
    if (seen.size === chosen.length) break;
    const from = new Map<number, number>();
    const queue = [...seen].map((n) => chosen[n]);
    for (const s of queue) from.set(s, -1);
    let hit = -1;
    for (let i = 0; i < queue.length && hit < 0; i++) {
      for (const s of spots[queue[i]].next) {
        if (from.has(s)) continue;
        from.set(s, queue[i]);
        queue.push(s);
        if (spots[s].node >= 0) {
          hit = s;
          break;
        }
      }
    }
    if (hit < 0) break;
    const known = chosen.length;
    for (let s = hit, prev = -1; s >= 0; prev = s, s = from.get(s) ?? -1) {
      if (spots[s].node < 0) {
        pick(s);
        links.push(new Set());
      }
      if (prev >= 0) link(spots[s].node, spots[prev].node);
    }
    yield* linkPairs(known);
  }

  return chosen.map((c, id) => {
    const { x, y, z } = spots[c];
    return { id, x, y, z, edges: [...links[id]], cover: isCover[c], alcove: false };
  });
}
