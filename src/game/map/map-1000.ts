/**
 * BP-01 → world translation. All numbers traceable to
 * `strike-1000-math-and-balance.md` (§2 solids, §3 torches, §4 spawns).
 *
 * Axes: +X east, -Z north (CT), +Z south (T), +Y up. Origin = arena centre.
 */
import { BRICK_HEIGHT, CEILING_Y } from '../constants';
import type { AABB, TorchMount, Waypoint, WeaponPickupDef } from '../types';

const stone = (
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  minY = 0,
  maxY = CEILING_Y,
): AABB => ({ minX, maxX, minY, maxY, minZ, maxZ, kind: 'stone' });

const brick = (minX: number, maxX: number, minZ: number, maxZ: number): AABB => ({
  minX,
  maxX,
  minY: 0,
  maxY: BRICK_HEIGHT,
  minZ,
  maxZ,
  kind: 'brick',
});

/* ------------------------------------------------------------------ shell */
const SHELL: AABB[] = [
  /* --- north spawn bay ------------------------------------------------ */
  stone(-9.0, 9.0, -18.2, -17.3),
  stone(-9.0, -8.1, -18.2, -12.0),
  stone(8.1, 9.0, -18.2, -12.0),
  /* --- north cross-pass ---------------------------------------------- */
  stone(-14.2, -13.3, -12.0, -8.4),
  stone(13.3, 14.2, -12.0, -8.4),
  stone(-13.3, -9.0, -12.0, -11.1),
  stone(9.0, 13.3, -12.0, -11.1),
  /* --- mid hall (west/east), split for the sniper alcove recess ------- */
  stone(-16.2, -15.3, -8.4, -4.1),
  stone(-16.2, -15.3, 4.1, 8.4),
  stone(15.3, 16.2, -8.4, -4.1),
  stone(15.3, 16.2, 4.1, 8.4),
  /* --- west alcove (bulges out, stepped) ------------------------------ */
  stone(-18.0, -17.1, -4.9, 4.9),
  stone(-17.1, -15.3, -4.9, -4.1),
  stone(-17.1, -15.3, 4.1, 4.9),
  /* --- east alcove ---------------------------------------------------- */
  stone(17.1, 18.0, -4.9, 4.9),
  stone(15.3, 17.1, -4.9, -4.1),
  stone(15.3, 17.1, 4.1, 4.9),
  /* --- mid → cross-pass step returns ---------------------------------- */
  stone(-15.3, -14.2, -8.4, -7.5),
  stone(14.2, 15.3, -8.4, -7.5),
  stone(-15.3, -14.2, 7.5, 8.4),
  stone(14.2, 15.3, 7.5, 8.4),
  /* --- south cross-pass ----------------------------------------------- */
  stone(-14.2, -13.3, 8.4, 12.0),
  stone(13.3, 14.2, 8.4, 12.0),
  stone(-13.3, -9.0, 11.1, 12.0),
  stone(9.0, 13.3, 11.1, 12.0),
  /* --- south spawn bay ------------------------------------------------- */
  stone(-9.0, -8.1, 12.0, 18.2),
  stone(8.1, 9.0, 12.0, 18.2),
  stone(-9.0, 9.0, 17.3, 18.2),
];

/* ------------------------------------------- 4 central + 2 flank pillars */
const PILLARS: AABB[] = [
  stone(-4.0, -1.2, -4.0, -1.2), // P1 NW
  stone(1.2, 4.0, -4.0, -1.2), //   P2 NE
  stone(-4.0, -1.2, 1.2, 4.0), //   P3 SW
  stone(1.2, 4.0, 1.2, 4.0), //     P4 SE
  stone(-11.8, -9.4, -1.2, 1.2), // P5 west
  stone(9.4, 11.8, -1.2, 1.2), //   P6 east
];

/* ----------------------------------- 4 low 1.20 m red-brick cover walls */
const BRICKS: AABB[] = [
  brick(-7.4, -1.0, -11.4, -10.9), // B1 north barrier
  brick(8.4, 8.9, -10.4, -6.8), //    B2 north-east cover
  brick(-8.9, -8.4, 6.8, 10.4), //    B3 south-west cover
  brick(1.0, 7.4, 10.9, 11.4), //     B4 south barrier
];

export const SOLIDS: AABB[] = [...SHELL, ...PILLARS, ...BRICKS];
export const STONE_SOLIDS: AABB[] = [...SHELL, ...PILLARS];
export const BRICK_SOLIDS: AABB[] = BRICKS;

/* ------------------------------------------------------- torch sconces */
export const TORCHES: TorchMount[] = [
  // central pillar complex — corridor faces
  { x: -1.2, y: 2.05, z: -2.6, yaw: Math.PI / 2, scale: 1 },
  { x: -1.2, y: 2.05, z: 2.6, yaw: Math.PI / 2, scale: 1 },
  { x: 1.2, y: 2.05, z: -2.6, yaw: -Math.PI / 2, scale: 1 },
  { x: 1.2, y: 2.05, z: 2.6, yaw: -Math.PI / 2, scale: 1 },
  { x: -2.6, y: 2.05, z: -1.2, yaw: Math.PI, scale: 1 },
  { x: 2.6, y: 2.05, z: -1.2, yaw: Math.PI, scale: 1 },
  { x: -2.6, y: 2.05, z: 1.2, yaw: 0, scale: 1 },
  { x: 2.6, y: 2.05, z: 1.2, yaw: 0, scale: 1 },
  // flank pillars
  { x: -9.4, y: 2.05, z: 0, yaw: -Math.PI / 2, scale: 1 },
  { x: 9.4, y: 2.05, z: 0, yaw: Math.PI / 2, scale: 1 },
  // perimeter / spawn bays
  { x: -6.0, y: 2.05, z: -17.3, yaw: 0, scale: 1 },
  { x: 6.0, y: 2.05, z: 17.3, yaw: Math.PI, scale: 1 },
  { x: -13.3, y: 2.05, z: -9.6, yaw: -Math.PI / 2, scale: 0.9 },
  { x: 13.3, y: 2.05, z: 9.6, yaw: Math.PI / 2, scale: 0.9 },
  { x: -17.1, y: 2.05, z: 0, yaw: -Math.PI / 2, scale: 0.85 },
  { x: 17.1, y: 2.05, z: 0, yaw: Math.PI / 2, scale: 0.85 },
];

/* --------------------------------------------------------------- spawns */
export const CT_SPAWNS: { x: number; z: number; yaw: number }[] = [
  { x: 0, z: -16.2, yaw: Math.PI },
  { x: -2.2, z: -16.2, yaw: Math.PI },
  { x: 2.2, z: -16.2, yaw: Math.PI },
  { x: -4.4, z: -16.2, yaw: Math.PI },
  { x: 4.4, z: -16.2, yaw: Math.PI },
  { x: -6.6, z: -16.2, yaw: Math.PI },
  { x: 6.6, z: -16.2, yaw: Math.PI },
  { x: -3.3, z: -14.9, yaw: Math.PI },
  { x: 3.3, z: -14.9, yaw: Math.PI },
  { x: -5.5, z: -14.9, yaw: Math.PI },
  { x: 5.5, z: -14.9, yaw: Math.PI },
  { x: 0, z: -14.9, yaw: Math.PI },
];

export const T_SPAWNS: { x: number; z: number; yaw: number }[] = CT_SPAWNS.map((s) => ({
  x: -s.x,
  z: -s.z,
  yaw: 0,
}));

/* ------------------------------------------------------- floor pickups */
const rowWeapons: { weapon: 1 | 2 | 3 | 4 | 5; label: string }[] = [
  { weapon: 1, label: 'AK-47' },
  { weapon: 2, label: 'M4A1' },
  { weapon: 3, label: 'MP5' },
  { weapon: 4, label: 'DEAGLE' },
  { weapon: 5, label: 'AWP' },
];

function buildPickups(zBase: number, sign: number): WeaponPickupDef[] {
  const out: WeaponPickupDef[] = [];
  // row 1 : rifles
  [-4.6, -2.3, 0, 2.3, 4.6].forEach((x, i) => {
    out.push({ x, z: zBase, weapon: rowWeapons[i % 2 === 0 ? 0 : 1].weapon, label: i % 2 === 0 ? 'AK-47' : 'M4A1' });
  });
  // row 2 : smg
  [-4.0, 0, 4.0].forEach((x) => out.push({ x, z: zBase + sign * 0.85, weapon: 3, label: 'MP5' }));
  // row 3 : awp
  [-3.0, 3.0].forEach((x) => out.push({ x, z: zBase + sign * 1.7, weapon: 5, label: 'AWP' }));
  // row 4 : pistol
  [-1.6, 1.6].forEach((x) => out.push({ x, z: zBase + sign * 2.45, weapon: 4, label: 'DEAGLE' }));
  return out;
}

export const PICKUPS: WeaponPickupDef[] = [
  ...buildPickups(-14.2, -1),
  ...buildPickups(14.2, 1),
  // central core pistol spawns
  { x: -0.9, z: 0, weapon: 4, label: 'DEAGLE' },
  { x: 0.9, z: 0, weapon: 4, label: 'DEAGLE' },
  // West / East AWP alcove spawns
  { x: -16.2, z: 0, weapon: 5, label: 'AWP' },
  { x: 16.2, z: 0, weapon: 5, label: 'AWP' },
];

/* ------------------------------------------------------- nav waypoints */
interface RawNode {
  x: number;
  z: number;
  e: number[];
  cover?: boolean;
  alcove?: boolean;
}

const RAW_NODES: RawNode[] = [
  /* 0-4  north spawn bay */
  { x: -6.5, z: -15.5, e: [1, 5] },
  { x: -3.0, z: -14.6, e: [0, 2, 5] },
  { x: 0, z: -15.6, e: [1, 3, 6] },
  { x: 3.0, z: -14.6, e: [2, 4, 7] },
  { x: 6.5, z: -15.5, e: [3, 7] },
  /* 5-12 north cross-pass */
  { x: -6.5, z: -12.8, e: [0, 1, 6, 11] },
  { x: 0, z: -12.8, e: [2, 5, 7, 9] },
  { x: 6.5, z: -12.8, e: [3, 4, 6, 12] },
  { x: -11.5, z: -9.8, e: [11, 13] },
  { x: 0, z: -9.8, e: [6, 11, 12, 21] },
  { x: 11.5, z: -9.8, e: [12, 28] },
  { x: -6.0, z: -9.6, e: [5, 8, 9, 17, 49] },
  { x: 6.0, z: -9.6, e: [7, 9, 10, 32, 50] },
  /* 13-20 west side */
  { x: -13.5, z: -6.5, e: [8, 14, 17] },
  { x: -13.5, z: 0, e: [13, 15, 16] },
  { x: -13.5, z: 6.5, e: [14, 20, 36] },
  { x: -16.2, z: 0, e: [14], alcove: true },
  { x: -6.7, z: -6.5, e: [11, 13, 18, 21] },
  { x: -6.7, z: -2.2, e: [17, 19, 26] },
  { x: -6.7, z: 2.2, e: [18, 20, 26] },
  { x: -6.7, z: 6.5, e: [15, 19, 25, 39, 51] },
  /* 21-27 central core lanes */
  { x: 0, z: -6.0, e: [9, 17, 22, 32] },
  { x: 0, z: -2.6, e: [21, 23] },
  { x: 0, z: 0, e: [22, 24, 26, 27] },
  { x: 0, z: 2.6, e: [23, 25] },
  { x: 0, z: 6.0, e: [20, 24, 35, 37, 52] },
  { x: -2.6, z: 0, e: [18, 19, 23] },
  { x: 2.6, z: 0, e: [23, 33, 34] },
  /* 28-35 east side */
  { x: 13.5, z: -6.5, e: [10, 29, 32] },
  { x: 13.5, z: 0, e: [28, 30, 31] },
  { x: 13.5, z: 6.5, e: [29, 35, 38] },
  { x: 16.2, z: 0, e: [29], alcove: true },
  { x: 6.7, z: -6.5, e: [12, 21, 28, 33] },
  { x: 6.7, z: -2.2, e: [32, 34, 27] },
  { x: 6.7, z: 2.2, e: [33, 35, 27] },
  { x: 6.7, z: 6.5, e: [25, 30, 34, 40] },
  /* 36-40 south cross-pass */
  { x: -11.5, z: 9.8, e: [15, 39] },
  { x: 0, z: 9.8, e: [25, 39, 40, 47] },
  { x: 11.5, z: 9.8, e: [30, 40] },
  { x: -6.0, z: 9.6, e: [20, 36, 37, 46, 51] },
  { x: 6.0, z: 9.6, e: [35, 37, 38, 48, 52] },
  /* 41-48 south spawn bay */
  { x: -6.5, z: 15.5, e: [42, 46] },
  { x: -3.0, z: 14.6, e: [41, 43, 46] },
  { x: 0, z: 15.6, e: [42, 44, 47] },
  { x: 3.0, z: 14.6, e: [43, 45, 48] },
  { x: 6.5, z: 15.5, e: [44, 48] },
  { x: -6.5, z: 12.8, e: [39, 41, 42, 47] },
  { x: 0, z: 12.8, e: [37, 43, 46, 48] },
  { x: 6.5, z: 12.8, e: [40, 44, 45, 47] },
  /* 49-52 crouch-cover nodes behind the brick walls */
  { x: -4.2, z: -10.6, e: [9, 11], cover: true },
  { x: 7.9, z: -8.6, e: [12, 32], cover: true },
  { x: -7.9, z: 8.6, e: [20, 39], cover: true },
  { x: 4.2, z: 10.6, e: [25, 40], cover: true },
];

export const WAYPOINTS: Waypoint[] = RAW_NODES.map((n, id) => ({
  id,
  x: n.x,
  z: n.z,
  edges: n.e.filter((t) => t !== id && t >= 0 && t < RAW_NODES.length),
  cover: !!n.cover,
  alcove: !!n.alcove,
}));

/** symmetric adjacency (an edge declared once is walkable both ways) */
for (const wp of WAYPOINTS) {
  for (const t of wp.edges) {
    const other = WAYPOINTS[t];
    if (!other.edges.includes(wp.id)) other.edges.push(wp.id);
  }
}

/* --------------------------------------------------------------- meta */
export const MAP_META = {
  name: '$1000$',
  designation: 'fy_$1000$',
  sheet: 'BP-01',
  width: 36.0,
  depth: 36.4,
  ceiling: CEILING_Y,
  brickHeight: BRICK_HEIGHT,
  bounds: { minX: -18.0, maxX: 18.0, minZ: -18.2, maxZ: 18.2 },
};

export const SPAWN_POINTS: Record<'CT' | 'T', { x: number; z: number; yaw: number }[]> = {
  CT: CT_SPAWNS,
  T: T_SPAWNS,
};
