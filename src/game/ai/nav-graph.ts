/**
 * $1000$ waypoint graph + A* (binary heap, pre-allocated scratch).
 *
 * The authored node table is only as good as its edges, and nothing ever
 * checked that an edge was walkable. Several of them ran straight through
 * solid geometry — most visibly the north cross-pass (5) → west lane (11)
 * edge, which cut through the 1.20 m red brick barrier at z ≈ -11.15. Bots
 * following it walked into the wall and never arrived.
 *
 * `pruneBlockedEdges()` validates every edge against the map once at load and
 * drops the ones that cross a solid — but only while the graph stays fully
 * connected without them, so pathfinding can never be stranded.
 */
import { BOT_RADIUS } from '../constants';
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

export function nearestNode(x: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < N; i++) {
    const d = (WAYPOINTS[i].x - x) ** 2 + (WAYPOINTS[i].z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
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

/* ------------------------------------------------------- edge validation */

/**
 * Clearance an edge needs from geometry to count as walkable.
 *
 * Deliberately *smaller* than the bot radius: a body can slide along a wall it
 * grazes, and rejecting every graze would sever the legitimate corridor edges
 * that run close to cover. What must be rejected is an edge that passes
 * through a wall.
 */
const EDGE_CLEARANCE = BOT_RADIUS * 0.55;

/**
 * Ignore this much of each end before testing. Waypoints legitimately sit
 * close to cover — the crouch nodes are 0.30 m from a brick face — so testing
 * from the exact endpoint would reject every edge touching them.
 */
const EDGE_ENDPOINT_TRIM = 0.5;

/** Solids shorter than this are curbs; a walking body is not blocked by them. */
const BLOCKING_HEIGHT = 0.5;

/**
 * 2D Liang–Barsky segment/AABB overlap. Returns true when the segment enters
 * the box, which is the exact test the edge validator needs — cheaper and
 * more precise than sampling the line.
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

/** True when walking the straight line between two nodes would cross a solid. */
function edgeBlocked(ax: number, az: number, bx: number, bz: number): boolean {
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
  const r = EDGE_CLEARANCE;

  for (let i = 0; i < SOLIDS.length; i++) {
    const s = SOLIDS[i];
    if (s.maxY - s.minY <= BLOCKING_HEIGHT) continue;
    if (segmentHitsBox(x1, z1, x2, z2, s.minX - r, s.maxX + r, s.minZ - r, s.maxZ + r)) {
      return true;
    }
  }
  return false;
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
 * into an unreachable region — the failure mode that makes bots stand still
 * for the rest of a match.
 */
function pruneBlockedEdges(): void {
  for (let i = 0; i < N; i++) {
    const a = WAYPOINTS[i];
    /* Walk backwards: `splice` shifts the tail we are iterating away from. */
    for (let e = a.edges.length - 1; e >= 0; e--) {
      const j = a.edges[e];
      /* Symmetric adjacency means each pair appears twice; handle it once. */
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
