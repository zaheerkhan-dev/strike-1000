/**
 * $1000$ waypoint graph + A* (binary heap, pre-allocated scratch).
 *
 * `pruneBlockedEdges()` validates every edge against the map once at load and
 * drops any that cross a solid — while preserving full connectivity so bots
 * can never be stranded. `nearestNode()` prefers nodes reachable by a clear
 * straight walk from the caller's position so bots next to a brick barrier or
 * pillar never pick a node on the opposite side of the wall.
 */
import { BOT_EYE, BOT_EYE_CROUCH, BOT_RADIUS } from '../constants';
import { onMapChange, SOLIDS, WAYPOINTS } from '../map/active-map';
import { segmentBlocked, segmentHitsBox } from '../map/map-geometry';
import { walkLine } from '../map/walk';
import type { Waypoint } from '../types';

/** Everything below is sized to the active map's graph by `rebuild()`. */
let N = 0;
/** True on maps whose nodes carry a height (more than one floor). */
let floors = false;

let gScore = new Float32Array(0);
let fScore = new Float32Array(0);
let cameFrom = new Int16Array(0);
let open = new Uint8Array(0);
let closed = new Uint8Array(0);
let heap = new Int32Array(0);
let heapPos = new Int16Array(0);
let heapSize = 0;

function siftUp(i: number): void {
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (fScore[heap[parent]] <= fScore[heap[i]]) break;
    const t = heap[parent];
    heap[parent] = heap[i];
    heap[i] = t;
    heapPos[heap[parent]] = parent;
    heapPos[heap[i]] = i;
    i = parent;
  }
}

function heapPush(node: number): void {
  const i = heapSize++;
  heap[i] = node;
  heapPos[node] = i;
  siftUp(i);
}

function heapPop(): number {
  const top = heap[0];
  heapPos[top] = -1;
  heapSize--;
  if (heapSize > 0) {
    heap[0] = heap[heapSize];
    heapPos[heap[0]] = 0;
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
      heapPos[heap[best]] = best;
      heapPos[heap[i]] = i;
      i = best;
    }
  }
  return top;
}

const heightOf = (w: Waypoint): number => w.y ?? 0;
const dist = (a: Waypoint, b: Waypoint): number =>
  Math.hypot(a.x - b.x, a.z - b.z, heightOf(a) - heightOf(b));

/* ------------------------------------------------------- edge validation */

/**
 * Clearance an edge needs from geometry to count as walkable: 0.85 × bot
 * radius. Tight enough to thread a 1.6 m cover gap, wide enough that a bot
 * never clips a corner while following the line.
 */
const EDGE_CLEARANCE = BOT_RADIUS * 0.85;

/**
 * Ignore a short cap on each end before testing so nodes placed cleanly near
 * cover are still reachable without rejecting grazing approach lines.
 */
const EDGE_ENDPOINT_TRIM = 0.28;

/** True when walking the straight line between two points would cross a solid. */
export function edgeBlocked(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  clearance = EDGE_CLEARANCE,
  ay = 0,
): boolean {
  if (floors) return Number.isNaN(walkLine(SOLIDS, ax, ay, az, bx, bz, clearance));
  return segmentBlocked(SOLIDS, ax, az, bx, bz, clearance, EDGE_ENDPOINT_TRIM);
}

/** True when a straight walk ends on the wanted floor, not above or below it. */
function walksTo(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): boolean {
  return Math.abs(walkLine(SOLIDS, ax, ay, az, bx, bz, r) - by) < 0.5;
}

/** True when a straight walk between two points is unobstructed. */
export function lineWalkable(ax: number, az: number, bx: number, bz: number, ay = 0, by = 0): boolean {
  if (floors) return walksTo(ax, ay, az, bx, by, bz, BOT_RADIUS * 0.9);
  return !edgeBlocked(ax, az, bx, bz, BOT_RADIUS * 0.6);
}

/**
 * True when a *low* solid — brick cover, never a full-height pillar — stands
 * between (ax, az) and (bx, bz) at crouch eye height. Full-height solids are
 * blockers, not cover: a bot that hugs one is simply exposed from the side.
 */
export function isShieldedAtCrouch(ax: number, az: number, bx: number, bz: number, y = 0): boolean {
  for (let i = 0; i < SOLIDS.length; i++) {
    const s = SOLIDS[i];
    const h = s.maxY - y;
    if (h < BOT_EYE_CROUCH || h >= BOT_EYE || s.minY > y + 0.5) continue;
    if (segmentHitsBox(ax, az, bx, bz, s.minX, s.maxX, s.minZ, s.maxZ)) {
      return true;
    }
  }
  return false;
}

/** How many of the closest nodes get a walk test before settling for the closest. */
const NEAR_TRIES = 6;
const nearIds = new Int32Array(NEAR_TRIES);
const nearD = new Float32Array(NEAR_TRIES);

/** `nearestNode` for maps with floors: a node overhead is not close. */
function nearestNodeOnFloors(x: number, y: number, z: number): number {
  nearD.fill(Infinity);
  for (let i = 0; i < N; i++) {
    const wp = WAYPOINTS[i];
    const dy = (heightOf(wp) - y) * 3;
    const d = (wp.x - x) ** 2 + (wp.z - z) ** 2 + dy * dy;
    if (d >= nearD[NEAR_TRIES - 1]) continue;
    let k = NEAR_TRIES - 1;
    while (k > 0 && nearD[k - 1] > d) {
      nearD[k] = nearD[k - 1];
      nearIds[k] = nearIds[k - 1];
      k--;
    }
    nearD[k] = d;
    nearIds[k] = i;
  }
  for (let k = 0; k < NEAR_TRIES && nearD[k] < Infinity; k++) {
    const wp = WAYPOINTS[nearIds[k]];
    if (walksTo(x, y, z, wp.x, heightOf(wp), wp.z, BOT_RADIUS * 0.9)) return nearIds[k];
  }
  return nearIds[0];
}

/**
 * Closest waypoint to (x, z), preferring nodes that have an unobstructed
 * straight-line approach so bots next to cover never pick a node across a wall.
 */
export function nearestNode(x: number, z: number, y = 0): number {
  if (floors) return nearestNodeOnFloors(x, y, z);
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
 * threat position. Strongly prefers nodes shielded at crouch height by low
 * brick cover and close enough to reach quickly.
 */
export function bestCoverNode(
  x: number,
  z: number,
  threatX: number,
  threatZ: number,
  hasThreat: boolean,
  y = 0,
): number {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < N; i++) {
    const wp = WAYPOINTS[i];
    if (!wp.cover) continue;
    const dSelf = Math.hypot(wp.x - x, wp.z - z, (heightOf(wp) - y) * 3);
    let score = dSelf + Math.random() * 1.4;
    if (hasThreat) {
      const shielded = isShieldedAtCrouch(wp.x, wp.z, threatX, threatZ, heightOf(wp));
      const dThreat = Math.hypot(wp.x - threatX, wp.z - threatZ);
      if (shielded) score -= 9.5;
      if (dThreat < 4.2) score += 6.0;
    }
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best >= 0 ? best : nearestNode(x, z, y);
}

/** Extra metres a route pays to enter a node to be avoided from a safe one. */
const AVOID_COST = 60;
let avoided: Uint8Array | null = null;

/** Mark the nodes routes should keep out of, or null to clear. Lasts until the map changes. */
export function setAvoided(test: ((w: Waypoint) => boolean) | null): void {
  avoided = test ? Uint8Array.from(WAYPOINTS, (w) => (test(w) ? 1 : 0)) : null;
}

export const isAvoided = (node: number): boolean => avoided !== null && avoided[node] === 1;

type Burns = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean;
let burns: Burns | null = null;

/** Tell routes where the ground is on fire, or null when none of it is. */
export function setBurning(test: Burns | null): void {
  burns = test;
}

/** Does the walk from one node to the next cross a fire? The same node twice asks about that spot. */
export const edgeBurns = (a: number, b: number): boolean => {
  if (!burns) return false;
  const p = WAYPOINTS[a];
  const q = WAYPOINTS[b];
  return burns(p.x, p.y ?? 0, p.z, q.x, q.y ?? 0, q.z);
};

/** Goal for `findPath` that means "the closest node that is not avoided". */
export const NEAREST_SAFE = -1;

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
  heapPos.fill(-1);
  heapSize = 0;

  gScore[start] = 0;
  const target = goal === NEAREST_SAFE ? null : WAYPOINTS[goal];
  fScore[start] = target ? dist(WAYPOINTS[start], target) : 0;
  heapPush(start);
  open[start] = 1;

  let guard = 0;
  const guardMax = Math.max(512, N);
  while (heapSize > 0 && guard++ < guardMax) {
    const current = heapPop();
    if (current === goal || (!target && !isAvoided(current))) {
      let node = current;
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
      const entering = target && isAvoided(nb) && !isAvoided(current) ? AVOID_COST : 0;
      const tentative = gScore[current] + dist(WAYPOINTS[current], WAYPOINTS[nb]) + entering + (edgeBurns(current, nb) ? AVOID_COST : 0);
      if (tentative >= gScore[nb]) continue;
      cameFrom[nb] = current;
      gScore[nb] = tentative;
      fScore[nb] = tentative + (target ? dist(WAYPOINTS[nb], target) : 0);
      if (!open[nb]) {
        open[nb] = 1;
        heapPush(nb);
      } else if (heapPos[nb] >= 0) {
        siftUp(heapPos[nb]);
      }
    }
  }
  return false;
}

/* Scratch for the filtered pick — zero allocation after warm-up. */
let pickScratch = new Int32Array(0);

/**
 * Uniformly random node. With a filter this collects the matching set first
 * instead of rejection-sampling, so a narrow filter (cover / alcove nodes)
 * still resolves in one pass on a 75-node graph.
 */
export function randomNode(filter?: (w: Waypoint) => boolean): number {
  if (!filter) return Math.floor(Math.random() * N);
  let n = 0;
  for (let i = 0; i < N; i++) {
    if (filter(WAYPOINTS[i])) pickScratch[n++] = i;
  }
  if (n === 0) return Math.floor(Math.random() * N);
  return pickScratch[Math.floor(Math.random() * n)];
}

/* scratch for the connectivity guard */
let seen = new Uint8Array(0);
let bfsQueue = new Int32Array(0);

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

function rebuild(): void {
  N = WAYPOINTS.length;
  avoided = null;
  burns = null;
  floors = WAYPOINTS.some((w) => w.y !== undefined);
  gScore = new Float32Array(N);
  fScore = new Float32Array(N);
  cameFrom = new Int16Array(N);
  open = new Uint8Array(N);
  closed = new Uint8Array(N);
  heap = new Int32Array(N * 4);
  heapPos = new Int16Array(N);
  heapSize = 0;
  pickScratch = new Int32Array(N);
  seen = new Uint8Array(N);
  bfsQueue = new Int32Array(N);
  // Generated graphs only contain links that were already walked.
  if (!floors) pruneBlockedEdges();
}

rebuild();
onMapChange(rebuild);
