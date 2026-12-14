/**
 * $1000$ waypoint graph + A* (binary heap, pre-allocated scratch).
 *
 * `pruneBlockedEdges()` validates every edge against the map once at load and
 * drops any that cross a solid — while preserving full connectivity so bots
 * can never be stranded. `nearestNode()` prefers nodes reachable by a clear
 * straight walk from the caller's position so bots next to a brick barrier or
 * pillar never pick a node on the opposite side of the wall.
 */
import { BOT_EYE_CROUCH, BOT_RADIUS } from '../constants';
import { SOLIDS, WAYPOINTS } from '../map/map-1000';
import type { Waypoint } from '../types';

const N = WAYPOINTS.length;

const gScore = new Float32Array(N);
const fScore = new Float32Array(N);
const cameFrom = new Int16Array(N);
const open = new Uint8Array(N);
const closed = new Uint8Array(N);
const heap = new Int32Array(N * 4);
let heapSize = 0;

function heapPush(node: number): void {
  let i = heapSize++;
  heap[i] = node;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (fScore[heap[parent]] <= fScore[heap[i]]) break;
    const t = heap[parent];
    heap[parent] = heap[i];
    heap[i] = t;
    i = parent;
  }
}

function heapPop(): number {
  const top = heap[0];
  heapSize--;
  if (heapSize > 0) {
    heap[0] = heap[heapSize];
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let best = i;
      if (l < heapSize && fScore[heap[l]] < fScore[heap[best]]) best = l;
      if (r < heapSize && fScore[heap[r]] < fScore[heap[best]]) best = r;
      if (best === i) break;
      const t = heap[best];
      heap[best] = heap[i];
      heap[i] = t;
      i = best;
    }
  }
  return top;
}

const dist = (a: Waypoint, b: Waypoint): number => Math.hypot(a.x - b.x, a.z - b.z);

/* ------------------------------------------------------- edge validation */

/**
 * Clearance an edge needs from geometry to count as walkable.
 */
const EDGE_CLEARANCE = BOT_RADIUS * 0.65;

/**
 * Ignore a short cap on each end before testing so nodes placed cleanly near
 * cover are still reachable without rejecting grazing approach lines.
 */
const EDGE_ENDPOINT_TRIM = 0.28;

/** Solids shorter than this are curbs; a walking body is not blocked by them. */
const BLOCKING_HEIGHT = 0.5;

/**
 * 2D Liang–Barsky segment/AABB overlap. Returns true when the segment enters
 * the box.
 */
function segmentHitsBox(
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

/** True when walking the straight line between two points would cross a solid. */
export function edgeBlocked(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  clearance = EDGE_CLEARANCE,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return false;

  const trim = Math.min(EDGE_ENDPOINT_TRIM, len * 0.45);
  const ux = dx / len;
  const uz = dz / len;
  const x1 = ax + ux * trim;
  const z1 = az + uz * trim;
  const x2 = bx - ux * trim;
  const z2 = bz - uz * trim;

  for (let i = 0; i < SOLIDS.length; i++) {
    const s = SOLIDS[i];
    if (s.maxY - s.minY <= BLOCKING_HEIGHT) continue;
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

/** True when a straight walk between two points is unobstructed. */
export function lineWalkable(ax: number, az: number, bx: number, bz: number): boolean {
  return !edgeBlocked(ax, az, bx, bz, BOT_RADIUS * 0.6);
}

/** True when a solid of at least crouch eye height stands between (ax, az) and (bx, bz). */
export function isShieldedAtCrouch(ax: number, az: number, bx: number, bz: number): boolean {
  for (let i = 0; i < SOLIDS.length; i++) {
    const s = SOLIDS[i];
    if (s.maxY < BOT_EYE_CROUCH) continue;
    if (segmentHitsBox(ax, az, bx, bz, s.minX, s.maxX, s.minZ, s.maxZ)) {
      return true;
    }
  }
  return false;
}

/**
 * Closest waypoint to (x, z), preferring nodes that have an unobstructed
 * straight-line approach so bots next to cover never pick a node across a wall.
 */
export function nearestNode(x: number, z: number): number {
  let bestClear = -1;
  let bestClearD = Infinity;
  let bestAny = 0;
  let bestAnyD = Infinity;
  for (let i = 0; i < N; i++) {
    const wp = WAYPOINTS[i];
    const d = (wp.x - x) ** 2 + (wp.z - z) ** 2;
    if (d < bestAnyD) {
      bestAnyD = d;
      bestAny = i;
    }
    if (d < bestClearD && !edgeBlocked(x, z, wp.x, wp.z, BOT_RADIUS * 0.5)) {
      bestClearD = d;
      bestClear = i;
    }
  }
  return bestClear >= 0 ? bestClear : bestAny;
}

/**
 * Choose the best tactical cover node relative to the bot's position and a
 * threat position. Strongly prefers nodes shielded at crouch height by a solid
 * (typically a 1.20 m brick wall) and close enough to reach quickly.
 */
export function bestCoverNode(
  x: number,
  z: number,
  threatX: number,
  threatZ: number,
  hasThreat: boolean,
): number {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < N; i++) {
    const wp = WAYPOINTS[i];
    if (!wp.cover) continue;
    const dSelf = Math.hypot(wp.x - x, wp.z - z);
    let score = dSelf + Math.random() * 1.4;
    if (hasThreat) {
      const shielded = isShieldedAtCrouch(wp.x, wp.z, threatX, threatZ);
      const dThreat = Math.hypot(wp.x - threatX, wp.z - threatZ);
      if (shielded) score -= 9.5;
      if (dThreat < 3.5) score += 6.0;
    }
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best >= 0 ? best : nearestNode(x, z);
}

/** A* — fills `out` with the node chain (start … goal). Returns false if unreachable. */
export function findPath(start: number, goal: number, out: number[]): boolean {
  out.length = 0;
  if (start === goal) {
    out.push(goal);
    return true;
  }
  gScore.fill(Infinity);
  fScore.fill(Infinity);
  cameFrom.fill(-1);
  open.fill(0);
  closed.fill(0);
  heapSize = 0;

  gScore[start] = 0;
  fScore[start] = dist(WAYPOINTS[start], WAYPOINTS[goal]);
  heapPush(start);
  open[start] = 1;

  let guard = 0;
  while (heapSize > 0 && guard++ < 512) {
    const current = heapPop();
    if (current === goal) {
      let node = goal;
      while (node !== -1) {
        out.push(node);
        node = cameFrom[node];
      }
      out.reverse();
      return true;
    }
    open[current] = 0;
    closed[current] = 1;
    const wps = WAYPOINTS[current].edges;
    for (let e = 0; e < wps.length; e++) {
      const nb = wps[e];
      if (closed[nb]) continue;
      const tentative = gScore[current] + dist(WAYPOINTS[current], WAYPOINTS[nb]);
      if (tentative >= gScore[nb]) continue;
      cameFrom[nb] = current;
      gScore[nb] = tentative;
      fScore[nb] = tentative + dist(WAYPOINTS[nb], WAYPOINTS[goal]);
      if (!open[nb]) {
        open[nb] = 1;
        heapPush(nb);
      }
    }
  }
  return false;
}

export function randomNode(filter?: (w: Waypoint) => boolean): number {
  for (let attempt = 0; attempt < 40; attempt++) {
    const i = Math.floor(Math.random() * N);
    if (!filter || filter(WAYPOINTS[i])) return i;
  }
  return Math.floor(Math.random() * N);
}

/* scratch for the connectivity guard */
const seen = new Uint8Array(N);
const bfsQueue = new Int32Array(N);

/** Number of nodes reachable from `from` over the current adjacency. */
function componentSize(from: number): number {
  seen.fill(0);
  let head = 0;
  let tail = 0;
  bfsQueue[tail++] = from;
  seen[from] = 1;
  while (head < tail) {
    const node = bfsQueue[head++];
    const edges = WAYPOINTS[node].edges;
    for (let i = 0; i < edges.length; i++) {
      const nb = edges[i];
      if (seen[nb]) continue;
      seen[nb] = 1;
      bfsQueue[tail++] = nb;
    }
  }
  return tail;
}

/**
 * Drop every edge that crosses geometry. Each candidate is unlinked first and
 * restored if that would disconnect the graph, so a bad edge can never turn
 * into an unreachable region.
 */
function pruneBlockedEdges(): void {
  for (let i = 0; i < N; i++) {
    const a = WAYPOINTS[i];
    for (let e = a.edges.length - 1; e >= 0; e--) {
      const j = a.edges[e];
      if (j <= i) continue;
      const b = WAYPOINTS[j];
      if (!edgeBlocked(a.x, a.z, b.x, b.z)) continue;

      const ai = a.edges.indexOf(j);
      const bi = b.edges.indexOf(i);
      if (ai >= 0) a.edges.splice(ai, 1);
      if (bi >= 0) b.edges.splice(bi, 1);

      if (componentSize(i) !== N) {
        a.edges.push(j);
        b.edges.push(i);
      }
    }
  }
}

pruneBlockedEdges();

export const NODE_COUNT = N;
