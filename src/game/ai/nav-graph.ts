/**
 * $1000$ waypoint graph + A* (binary heap, pre-allocated scratch).
 */
import { WAYPOINTS } from '../map/map-1000';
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

export const NODE_COUNT = N;
