/**
 * BP-01 → world translation. All numbers traceable to
 * `strike-1000-math-and-balance.md` (§2 solids, §3 torches, §4 spawns).
 *
 * Axes: +X east, -Z north (CT), +Z south (T), +Y up. Origin = arena centre.
 */
import { BRICK_HEIGHT, CEILING_Y } from '../constants';
import type { AABB, GrenadePickupDef, TorchMount, Waypoint, WeaponPickupDef } from '../types';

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
/* Local bracket extends +Z (wall plate @ +0.03, bowl/flame @ +0.40).
 * Rotation Y(yaw) maps +Z -> (sin(yaw), 0, cos(yaw)):
 *   yaw = 0       -> +Z (south)   yaw = PI      -> -Z (north)
 *   yaw = +PI / 2 -> +X (east)    yaw = -PI / 2 -> -X (west)
 */
export const TORCHES: TorchMount[] = [
  // central pillar complex — N/S corridor faces
  { x: -1.2, y: 2.05, z: -2.6, yaw: Math.PI / 2, scale: 1 },
  { x: -1.2, y: 2.05, z: 2.6, yaw: Math.PI / 2, scale: 1 },
  { x: 1.2, y: 2.05, z: -2.6, yaw: -Math.PI / 2, scale: 1 },
  { x: 1.2, y: 2.05, z: 2.6, yaw: -Math.PI / 2, scale: 1 },
  // central pillar complex — E/W corridor faces
  { x: -2.6, y: 2.05, z: -1.2, yaw: 0, scale: 1 },
  { x: 2.6, y: 2.05, z: -1.2, yaw: 0, scale: 1 },
  { x: -2.6, y: 2.05, z: 1.2, yaw: Math.PI, scale: 1 },
  { x: 2.6, y: 2.05, z: 1.2, yaw: Math.PI, scale: 1 },
  // flank pillars (inner corridor + outer sniper-alcove lane)
  { x: -9.4, y: 2.05, z: 0, yaw: Math.PI / 2, scale: 1 },
  { x: 9.4, y: 2.05, z: 0, yaw: -Math.PI / 2, scale: 1 },
  { x: -11.8, y: 2.05, z: 0, yaw: -Math.PI / 2, scale: 0.92 },
  { x: 11.8, y: 2.05, z: 0, yaw: Math.PI / 2, scale: 0.92 },
  // perimeter / spawn bays (balanced symmetrically)
  { x: -6.0, y: 2.05, z: -17.3, yaw: 0, scale: 1 },
  { x: 6.0, y: 2.05, z: -17.3, yaw: 0, scale: 1 },
  { x: -6.0, y: 2.05, z: 17.3, yaw: Math.PI, scale: 1 },
  { x: 6.0, y: 2.05, z: 17.3, yaw: Math.PI, scale: 1 },
  // cross-pass walls & sniper alcoves
  { x: -13.3, y: 2.05, z: -9.6, yaw: Math.PI / 2, scale: 0.9 },
  { x: 13.3, y: 2.05, z: 9.6, yaw: -Math.PI / 2, scale: 0.9 },
  { x: -17.1, y: 2.05, z: 0, yaw: Math.PI / 2, scale: 0.85 },
  { x: 17.1, y: 2.05, z: 0, yaw: -Math.PI / 2, scale: 0.85 },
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
    out.push({
      x,
      z: zBase,
      weapon: rowWeapons[i % 2 === 0 ? 0 : 1].weapon,
      label: i % 2 === 0 ? 'AK-47' : 'M4A1',
    });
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

/* ---------------------------------------- respawning grenade floor pads */
/* 12 perfectly symmetric tactical pads across spawns, central lanes & flanks.
 * Every coordinate is verified clear of SHELL, PILLARS, BRICKS and PICKUPS. */
export const GRENADE_PICKUPS: GrenadePickupDef[] = [
  // North (CT) spawn utility rack (behind B1 brick cover — tight readable trio!)
  { x: -2.2, z: -13.0, kind: 'he' },
  { x: 0.0, z: -13.0, kind: 'flash' },
  { x: 2.2, z: -13.0, kind: 'smoke' },
  // South (T) spawn utility rack (exact mirror behind B4 brick cover)
  { x: 2.2, z: 13.0, kind: 'he' },
  { x: 0.0, z: 13.0, kind: 'flash' },
  { x: -2.2, z: 13.0, kind: 'smoke' },
  // Central mid-corridor contested HE restocks (between P1/P2 and P3/P4)
  { x: 0.0, z: -2.6, kind: 'he' },
  { x: 0.0, z: 2.6, kind: 'he' },
  // West & East inner flank lanes (pop-flash & sightline smoke pads)
  { x: -6.7, z: -2.4, kind: 'flash' },
  { x: -6.7, z: 2.4, kind: 'smoke' },
  { x: 6.7, z: -2.4, kind: 'smoke' },
  { x: 6.7, z: 2.4, kind: 'flash' },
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
  { x: -6.5, z: -15.5, e: [1, 5] }, // 0
  { x: -3.0, z: -14.6, e: [0, 2, 5] }, // 1
  { x: 0, z: -15.6, e: [1, 3, 6] }, // 2
  { x: 3.0, z: -14.6, e: [2, 4, 7] }, // 3
  { x: 6.5, z: -15.5, e: [3, 7] }, // 4
  /* 5-12 north cross-pass */
  { x: -6.5, z: -12.8, e: [0, 1, 6, 51] }, // 5
  { x: 0, z: -12.8, e: [2, 5, 7, 9, 51] }, // 6
  { x: 6.5, z: -12.8, e: [3, 4, 6, 12] }, // 7
  { x: -11.5, z: -9.8, e: [11, 13] }, // 8
  { x: 0, z: -9.8, e: [6, 11, 12, 21, 52] }, // 9
  { x: 11.5, z: -9.8, e: [28, 54] }, // 10
  { x: -6.0, z: -9.6, e: [8, 9, 17, 52] }, // 11
  { x: 6.0, z: -9.6, e: [7, 9, 32, 53] }, // 12
  /* 13-20 west side */
  { x: -13.5, z: -5.8, e: [8, 14, 17] }, // 13
  { x: -13.5, z: 0, e: [13, 15, 16] }, // 14
  { x: -13.5, z: 5.8, e: [14, 20, 36, 56] }, // 15
  { x: -16.2, z: 0, e: [14], alcove: true }, // 16
  { x: -6.7, z: -5.8, e: [11, 13, 18, 21] }, // 17
  { x: -6.7, z: -2.2, e: [17, 49] }, // 18
  { x: -6.7, z: 2.2, e: [49, 20] }, // 19
  { x: -6.7, z: 5.8, e: [15, 19, 25, 39, 55] }, // 20
  /* 21-27 central core lanes */
  { x: 0, z: -5.8, e: [9, 17, 22, 32] }, // 21
  { x: 0, z: -2.6, e: [21, 23] }, // 22
  { x: 0, z: 0, e: [22, 24, 26, 27] }, // 23
  { x: 0, z: 2.6, e: [23, 25] }, // 24
  { x: 0, z: 5.8, e: [20, 24, 35, 37] }, // 25
  { x: -2.6, z: 0, e: [23, 49] }, // 26
  { x: 2.6, z: 0, e: [23, 50] }, // 27
  /* 28-35 east side */
  { x: 13.5, z: -5.8, e: [10, 29, 32, 54] }, // 28
  { x: 13.5, z: 0, e: [28, 30, 31] }, // 29
  { x: 13.5, z: 5.8, e: [29, 35, 38] }, // 30
  { x: 16.2, z: 0, e: [29], alcove: true }, // 31
  { x: 6.7, z: -5.8, e: [12, 21, 28, 33, 53] }, // 32
  { x: 6.7, z: -2.2, e: [32, 50] }, // 33
  { x: 6.7, z: 2.2, e: [50, 35] }, // 34
  { x: 6.7, z: 5.8, e: [25, 30, 34, 40] }, // 35
  /* 36-40 south cross-pass */
  { x: -11.5, z: 9.8, e: [15, 56] }, // 36
  { x: 0, z: 9.8, e: [25, 39, 40, 47, 57] }, // 37
  { x: 11.5, z: 9.8, e: [30, 40] }, // 38
  { x: -6.0, z: 9.6, e: [20, 37, 46, 55] }, // 39
  { x: 6.0, z: 9.6, e: [35, 37, 38, 57] }, // 40
  /* 41-48 south spawn bay */
  { x: -6.5, z: 15.5, e: [42, 46] }, // 41
  { x: -3.0, z: 14.6, e: [41, 43, 46] }, // 42
  { x: 0, z: 15.6, e: [42, 44, 47] }, // 43
  { x: 3.0, z: 14.6, e: [43, 45, 48] }, // 44
  { x: 6.5, z: 15.5, e: [44, 48] }, // 45
  { x: -6.5, z: 12.8, e: [39, 41, 42, 47] }, // 46
  { x: 0, z: 12.8, e: [37, 43, 46, 48, 58] }, // 47
  { x: 6.5, z: 12.8, e: [44, 45, 47, 58] }, // 48
  /* 49-50 mid-flank junctions into the central E/W corridor (zero pillar clip) */
  { x: -6.7, z: 0, e: [18, 19, 26] }, // 49
  { x: 6.7, z: 0, e: [33, 34, 27] }, // 50
  /* 51-58 symmetric crouch-cover nodes on BOTH sides of all 4 brick walls (>= 0.65 m clearance) */
  { x: -4.2, z: -12.05, e: [5, 6], cover: true }, // 51 B1 north (CT cover)
  { x: -4.2, z: -10.25, e: [9, 11], cover: true }, // 52 B1 south (T cover)
  { x: 7.75, z: -8.6, e: [12, 32], cover: true }, // 53 B2 west (inner cover)
  { x: 9.55, z: -8.6, e: [10, 28], cover: true }, // 54 B2 east (flank cover)
  { x: -7.75, z: 8.6, e: [20, 39], cover: true }, // 55 B3 east (inner cover)
  { x: -9.55, z: 8.6, e: [15, 36], cover: true }, // 56 B3 west (flank cover)
  { x: 4.2, z: 10.25, e: [37, 40], cover: true }, // 57 B4 north (CT cover)
  { x: 4.2, z: 12.05, e: [47, 48], cover: true }, // 58 B4 south (T cover)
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
