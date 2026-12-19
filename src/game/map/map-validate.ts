/**
 * BP-02 floorplan invariant gate.
 *
 * `validateMap()` re-derives every promise the map makes — no overlapping
 * solids, no impassable-but-open-looking gaps, every spawn and pickup clear,
 * every torch bolted to a real stone face, every nav node and edge walkable,
 * the graph in one piece, everything inside the shell — and returns a list of
 * issues (empty = pass). `assertMapValid()` throws on the first run so a bad
 * edit fails loudly instead of quietly shipping an unplayable arena.
 *
 * It also owns the floor reachability grid used by `destructible-walls.ts` to
 * decide whether a wall face actually faces playable space.
 */
import { BOT_RADIUS, CEILING_Y, PLAYER_RADIUS, TORCH_Y } from '../constants';
import {
  CT_SPAWNS,
  GRENADE_PICKUPS,
  MAP_META,
  PICKUPS,
  SOLIDS,
  STONE_SOLIDS,
  T_SPAWNS,
  TORCHES,
  WAYPOINTS,
} from './map-1000';
import { distToSolid, segmentBlocked } from './map-geometry';

export type MapIssueCode =
  | 'OVERLAP'
  | 'LANE'
  | 'SPAWN_CLEARANCE'
  | 'PICKUP_OVERLAP'
  | 'TORCH_MOUNT'
  | 'NAV_NODE'
  | 'NAV_EDGE'
  | 'NAV_DISCONNECTED'
  | 'BOUNDS';

export interface MapIssue {
  code: MapIssueCode;
  detail: string;
}

/* ------------------------------------------------- floor reachability grid */

const CELL = 0.2;
const B = MAP_META.bounds;
const GX = Math.ceil((B.maxX - B.minX) / CELL);
const GZ = Math.ceil((B.maxZ - B.minZ) / CELL);

/** 0 = blocked, 1 = open, 2 = open and reachable from the arena centre. */
const grid = new Uint8Array(GX * GZ);

function cellIndex(x: number, z: number): number {
  const ix = Math.floor((x - B.minX) / CELL);
  const iz = Math.floor((z - B.minZ) / CELL);
  if (ix < 0 || iz < 0 || ix >= GX || iz >= GZ) return -1;
  return iz * GX + ix;
}

function buildReachability(): void {
  for (let iz = 0; iz < GZ; iz++) {
    const z = B.minZ + (iz + 0.5) * CELL;
    for (let ix = 0; ix < GX; ix++) {
      const x = B.minX + (ix + 0.5) * CELL;
      let blocked = false;
      for (let s = 0; s < SOLIDS.length; s++) {
        const b = SOLIDS[s];
        if (b.maxY - b.minY <= 0.5) continue;
        if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) {
          blocked = true;
          break;
        }
      }
      grid[iz * GX + ix] = blocked ? 0 : 1;
    }
  }

  const start = cellIndex(0, 0);
  if (start < 0 || grid[start] !== 1) return;

  const queue = new Int32Array(GX * GZ);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  grid[start] = 2;

  while (head < tail) {
    const c = queue[head++];
    const cx = c % GX;
    const cz = (c / GX) | 0;
    if (cx > 0 && grid[c - 1] === 1) {
      grid[c - 1] = 2;
      queue[tail++] = c - 1;
    }
    if (cx < GX - 1 && grid[c + 1] === 1) {
      grid[c + 1] = 2;
      queue[tail++] = c + 1;
    }
    if (cz > 0 && grid[c - GX] === 1) {
      grid[c - GX] = 2;
      queue[tail++] = c - GX;
    }
    if (cz < GZ - 1 && grid[c + GX] === 1) {
      grid[c + GX] = 2;
      queue[tail++] = c + GX;
    }
  }
}

buildReachability();

/** True when (x, z) is open floor connected to the arena centre. */
export function isReachableFloor(x: number, z: number): boolean {
  const i = cellIndex(x, z);
  return i >= 0 && grid[i] === 2;
}

/* ------------------------------------------------------------- validation */

/** Gaps narrower than a body (0.68 m) or wide enough to fight in (1.4 m). */
const GAP_DEAD_MIN = 0.68;
const GAP_DEAD_MAX = 1.4;
/** A bot's radius plus a comfortable margin. */
const NODE_CLEARANCE = BOT_RADIUS + 0.15;
/** Same clearance `nav-graph.ts` prunes edges with. */
const EDGE_CLEARANCE = BOT_RADIUS * 0.85;

function gapIsOpen(x0: number, x1: number, z0: number, z1: number): boolean {
  for (let k = 1; k <= 5; k++) {
    const t = k / 6;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    let covered = false;
    for (let s = 0; s < SOLIDS.length; s++) {
      const b = SOLIDS[s];
      if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) {
        covered = true;
        break;
      }
    }
    if (!covered) return true;
  }
  return false;
}

export function validateMap(): MapIssue[] {
  const issues: MapIssue[] = [];
  const push = (code: MapIssueCode, detail: string): void => {
    if (issues.length < 40) issues.push({ code, detail });
  };

  /* 1 — no two solids may share volume */
  for (let i = 0; i < SOLIDS.length; i++) {
    for (let j = i + 1; j < SOLIDS.length; j++) {
      const a = SOLIDS[i];
      const b = SOLIDS[j];
      const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      const oz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
      if (ox > 0.01 && oz > 0.01) {
        push('OVERLAP', `solids ${i} & ${j} share ${ox.toFixed(2)} × ${oz.toFixed(2)} m`);
      }
    }
  }

  /* 2 — no gap that looks passable but is narrower than a body */
  for (let i = 0; i < SOLIDS.length; i++) {
    for (let j = i + 1; j < SOLIDS.length; j++) {
      const a = SOLIDS[i];
      const b = SOLIDS[j];
      const gapX = Math.max(a.minX - b.maxX, b.minX - a.maxX);
      const gapZ = Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ);

      if (gapX > GAP_DEAD_MIN && gapX < GAP_DEAD_MAX && gapZ <= 0) {
        const z0 = Math.max(a.minZ, b.minZ);
        const z1 = Math.min(a.maxZ, b.maxZ);
        if (z1 - z0 > 0.3) {
          const lo = a.maxX < b.minX ? a : b;
          const hi = lo === a ? b : a;
          if (gapIsOpen(lo.maxX, hi.minX, z0, z1)) {
            push(
              'LANE',
              `gap ${gapX.toFixed(2)} m in X between solids ${i} & ${j} at z ${z0.toFixed(1)}..${z1.toFixed(1)}`,
            );
          }
        }
      }

      if (gapZ > GAP_DEAD_MIN && gapZ < GAP_DEAD_MAX && gapX <= 0) {
        const x0 = Math.max(a.minX, b.minX);
        const x1 = Math.min(a.maxX, b.maxX);
        if (x1 - x0 > 0.3) {
          const lo = a.maxZ < b.minZ ? a : b;
          const hi = lo === a ? b : a;
          if (gapIsOpen(x0, x1, lo.maxZ, hi.minZ)) {
            push(
              'LANE',
              `gap ${gapZ.toFixed(2)} m in Z between solids ${i} & ${j} at x ${x0.toFixed(1)}..${x1.toFixed(1)}`,
            );
          }
        }
      }
    }
  }

  /* 3 — spawns: clear of geometry, pickups and each other */
  const allSpawns = [...CT_SPAWNS, ...T_SPAWNS];
  for (let i = 0; i < allSpawns.length; i++) {
    const s = allSpawns[i];
    for (let k = 0; k < SOLIDS.length; k++) {
      const d = distToSolid(s.x, s.z, SOLIDS[k]);
      if (d < PLAYER_RADIUS + 0.15) {
        push('SPAWN_CLEARANCE', `spawn ${i} (${s.x}, ${s.z}) is ${d.toFixed(2)} m from a solid`);
      }
    }
    for (const p of PICKUPS) {
      const d = Math.hypot(p.x - s.x, p.z - s.z);
      if (d < 1.2) push('SPAWN_CLEARANCE', `spawn ${i} is ${d.toFixed(2)} m from the ${p.label} pad`);
    }
    for (const p of GRENADE_PICKUPS) {
      const d = Math.hypot(p.x - s.x, p.z - s.z);
      if (d < 1.2) push('SPAWN_CLEARANCE', `spawn ${i} is ${d.toFixed(2)} m from a ${p.kind} pad`);
    }
    for (let j = i + 1; j < allSpawns.length; j++) {
      const d = Math.hypot(allSpawns[j].x - s.x, allSpawns[j].z - s.z);
      if (d < 1.8) push('SPAWN_CLEARANCE', `spawns ${i} & ${j} are ${d.toFixed(2)} m apart`);
    }
  }

  /* 4 — pickups and pads clear of geometry */
  const pads: { x: number; z: number; label: string }[] = [
    ...PICKUPS.map((p) => ({ x: p.x, z: p.z, label: p.label })),
    ...GRENADE_PICKUPS.map((p) => ({ x: p.x, z: p.z, label: `${p.kind} pad` })),
  ];
  for (const p of pads) {
    for (let k = 0; k < SOLIDS.length; k++) {
      const d = distToSolid(p.x, p.z, SOLIDS[k]);
      if (d < 0.6) push('PICKUP_OVERLAP', `${p.label} at (${p.x}, ${p.z}) is ${d.toFixed(2)} m from a solid`);
    }
  }

  /* 5 — every torch bolted to a stone face, facing open air */
  for (let i = 0; i < TORCHES.length; i++) {
    const t = TORCHES[i];
    if (Math.abs(t.y - TORCH_Y) > 0.01) {
      push('TORCH_MOUNT', `torch ${i} sits at y=${t.y}, expected ${TORCH_Y}`);
    }
    const nx = Math.sin(t.yaw);
    const nz = Math.cos(t.yaw);
    const backX = t.x - nx * 0.05;
    const backZ = t.z - nz * 0.05;
    const frontX = t.x + nx * 0.3;
    const frontZ = t.z + nz * 0.3;

    let anchored = false;
    for (let k = 0; k < STONE_SOLIDS.length; k++) {
      const s = STONE_SOLIDS[k];
      if (
        backX >= s.minX - 0.02 &&
        backX <= s.maxX + 0.02 &&
        backZ >= s.minZ - 0.02 &&
        backZ <= s.maxZ + 0.02 &&
        t.y < s.maxY
      ) {
        anchored = true;
        break;
      }
    }
    if (!anchored) {
      push('TORCH_MOUNT', `torch ${i} at (${t.x.toFixed(2)}, ${t.z.toFixed(2)}) is not anchored to a stone face`);
    }
    for (let k = 0; k < SOLIDS.length; k++) {
      const s = SOLIDS[k];
      if (frontX > s.minX && frontX < s.maxX && frontZ > s.minZ && frontZ < s.maxZ) {
        push('TORCH_MOUNT', `torch ${i} at (${t.x.toFixed(2)}, ${t.z.toFixed(2)}) faces into a solid`);
        break;
      }
    }
  }

  /* 6 — nav nodes clear of geometry */
  for (let i = 0; i < WAYPOINTS.length; i++) {
    const w = WAYPOINTS[i];
    for (let k = 0; k < SOLIDS.length; k++) {
      const d = distToSolid(w.x, w.z, SOLIDS[k]);
      if (d < NODE_CLEARANCE) {
        push('NAV_NODE', `node ${i} (${w.x}, ${w.z}) is ${d.toFixed(2)} m from a solid`);
      }
    }
  }

  /* 7 — nav edges walkable */
  for (const w of WAYPOINTS) {
    for (const j of w.edges) {
      if (j <= w.id) continue;
      const o = WAYPOINTS[j];
      if (segmentBlocked(SOLIDS, w.x, w.z, o.x, o.z, EDGE_CLEARANCE)) {
        push('NAV_EDGE', `edge ${w.id}→${j} crosses geometry`);
      }
    }
  }

  /* 8 — nav graph in one piece */
  if (WAYPOINTS.length > 0) {
    const seen = new Uint8Array(WAYPOINTS.length);
    const stack: number[] = [0];
    seen[0] = 1;
    let count = 1;
    while (stack.length > 0) {
      const n = stack.pop() as number;
      const edges = WAYPOINTS[n].edges;
      for (let e = 0; e < edges.length; e++) {
        const nb = edges[e];
        if (!seen[nb]) {
          seen[nb] = 1;
          count++;
          stack.push(nb);
        }
      }
    }
    if (count !== WAYPOINTS.length) {
      push('NAV_DISCONNECTED', `${WAYPOINTS.length - count} of ${WAYPOINTS.length} nodes are unreachable`);
    }
  }

  /* 9 — everything inside the shell */
  for (let i = 0; i < SOLIDS.length; i++) {
    const s = SOLIDS[i];
    if (
      s.minX < B.minX - 1e-6 ||
      s.maxX > B.maxX + 1e-6 ||
      s.minZ < B.minZ - 1e-6 ||
      s.maxZ > B.maxZ + 1e-6
    ) {
      push('BOUNDS', `solid ${i} extends outside the shell`);
    }
    if (s.maxY > CEILING_Y + 1e-6) push('BOUNDS', `solid ${i} is taller than the ceiling`);
  }
  for (const s of allSpawns) {
    if (s.x < B.minX || s.x > B.maxX || s.z < B.minZ || s.z > B.maxZ) {
      push('BOUNDS', `spawn (${s.x}, ${s.z}) is outside the shell`);
    }
  }
  for (const p of pads) {
    if (p.x < B.minX || p.x > B.maxX || p.z < B.minZ || p.z > B.maxZ) {
      push('BOUNDS', `${p.label} at (${p.x}, ${p.z}) is outside the shell`);
    }
  }

  return issues;
}

export function assertMapValid(): void {
  const issues = validateMap();
  if (issues.length === 0) return;
  const lines = issues
    .slice(0, 12)
    .map((i) => `  · [${i.code}] ${i.detail}`)
    .join('\n');
  throw new Error(
    `Arena v2 map validation failed (${issues.length} issue${issues.length === 1 ? '' : 's'}):\n${lines}`,
  );
}
