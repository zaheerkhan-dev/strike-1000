/**
 * Broadphase over the static solids: a uniform grid of small per-cell lists.
 *
 * The vault has a few dozen boxes, so scanning all of them is already the
 * fastest option and small maps get their own array straight back. The mansion
 * has ~480, where every footstep, shell and ragdoll limb would pay for all of
 * them. Built once per solids array and cached; nothing here allocates later.
 */
import type { AABB } from '../types';

const CELL = 2;
/** Reach of a lookup: anything within this distance of the point is included. */
const PAD = 0.8;
const MIN_SOLIDS = 96;

interface Grid {
  minX: number;
  minZ: number;
  nx: number;
  nz: number;
  cells: AABB[][];
}

const EMPTY: AABB[] = [];
const grids = new WeakMap<readonly AABB[], Grid>();
let lastSolids: readonly AABB[] | null = null;
let lastGrid: Grid | null = null;

function build(solids: readonly AABB[]): Grid {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const b of solids) {
    minX = Math.min(minX, b.minX);
    minZ = Math.min(minZ, b.minZ);
    maxX = Math.max(maxX, b.maxX);
    maxZ = Math.max(maxZ, b.maxZ);
  }
  minX -= PAD;
  minZ -= PAD;
  const nx = Math.ceil((maxX + PAD - minX) / CELL);
  const nz = Math.ceil((maxZ + PAD - minZ) / CELL);
  const cells: AABB[][] = Array.from({ length: nx * nz }, () => []);
  for (const b of solids) {
    const x0 = Math.max(0, Math.floor((b.minX - PAD - minX) / CELL));
    const x1 = Math.min(nx - 1, Math.floor((b.maxX + PAD - minX) / CELL));
    const z0 = Math.max(0, Math.floor((b.minZ - PAD - minZ) / CELL));
    const z1 = Math.min(nz - 1, Math.floor((b.maxZ + PAD - minZ) / CELL));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) cells[z * nx + x].push(b);
  }
  return { minX, minZ, nx, nz, cells };
}

/** Every solid within `PAD` metres of (x, z), at any height. */
export function solidsNear(solids: AABB[], x: number, z: number): AABB[] {
  if (solids.length < MIN_SOLIDS) return solids;
  let g = lastSolids === solids ? lastGrid : null;
  if (!g) {
    g = grids.get(solids) ?? null;
    if (!g) {
      g = build(solids);
      grids.set(solids, g);
    }
    lastSolids = solids;
    lastGrid = g;
  }
  const cx = Math.floor((x - g.minX) / CELL);
  const cz = Math.floor((z - g.minZ) / CELL);
  if (cx < 0 || cz < 0 || cx >= g.nx || cz >= g.nz) return EMPTY;
  return g.cells[cz * g.nx + cx];
}
