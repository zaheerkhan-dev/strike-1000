/**
 * BP-02 "Arena v2" — fy_$1000$ world translation.
 *
 * Every solid, torch mount, spawn slot, pickup pad and waypoint below derives
 * from the `ARENA` parameter block, so re-proportioning the floorplan is a
 * one-place edit and `map-validate.ts` can prove the result is still walkable.
 *
 * Axes: +X east, -Z north (CT), +Z south (T), +Y up. Origin = arena centre.
 * Symmetry: the floorplan is invariant under a 180° rotation about +Y, so each
 * north-half solid/spawn/pickup is paired with its exact twin.
 */
import { BRICK_HEIGHT, CEILING_Y, TORCH_Y } from '../constants';
import type {
  AABB,
  GrenadePickupDef,
  TorchMount,
  Waypoint,
  WeaponId,
  WeaponPickupDef,
} from '../types';
import { segmentBlocked } from './map-geometry';

/* ------------------------------------------------------------------ params */

/**
 * The arena's shape in one object. Change a number here and the shell, the
 * pillars, the beams, the torches, the nav graph and the radar all follow.
 */
export const ARENA = {
  /** Outer face of the central pillar block. */
  coreHalf: 6.2,
  /**
   * Square edge of one core pillar → central corridor = 2 × (coreHalf − corePillar).
   * 4.8 m blocks around a 2.8 m cross: the four centre masses read as four heavy
   * blocks instead of four columns with a plaza between them.
   */
  corePillar: 4.8,
  /** Inner face of the two flank piers. */
  flankInner: 9.8,
  /** Flank pier thickness along X. */
  flankX: 2.2,
  /** Flank pier length along Z — deliberately not square, so it never reads as a core pillar. */
  flankZ: 4.0,
  /** Inner face of the mid-hall wall. */
  hallHalf: 17.0,
  /** Sniper-alcove recess depth behind the mid-hall wall. */
  alcoveDepth: 2.0,
  /** Half-width of the sniper-alcove opening. */
  alcoveHalfZ: 4.6,
  /** Inner face of the cross-pass side walls. */
  crossHalfX: 14.6,
  /** Boundary between the cross-pass and the mid-hall. */
  crossZ: 10.0,
  /** Inner face of the spawn-bay side walls. */
  bayHalfX: 9.6,
  /** Inner face of the spawn-bay back wall. */
  bayZ: 20.0,
  /** Outer shell thickness. */
  wallT: 0.9,
} as const;

/** Cross-pass depth: mid-hall boundary → spawn-bay mouth. */
const CROSS_DEPTH = 3.6;

/* --------------------------------------------------------------- derived */

const coreInner = ARENA.coreHalf - ARENA.corePillar; // 1.4 — central corridor half-width (2.8 m cross)
const flankOuter = ARENA.flankInner + ARENA.flankX; // 12.0
const flankHalfZ = ARENA.flankZ / 2; // 2.0
const hallOuter = ARENA.hallHalf + ARENA.wallT; // 17.9
const alcoveBack = ARENA.hallHalf + ARENA.alcoveDepth; // 19.0 — alcove back wall, inner face
const alcoveBackOuter = alcoveBack + ARENA.wallT; // 19.9
const alcoveMid = (ARENA.hallHalf + alcoveBack) / 2; // 18.0 — alcove centre line
const alcoveReturnZ = ARENA.alcoveHalfZ + ARENA.wallT; // 5.5
const crossOuter = ARENA.crossHalfX + ARENA.wallT; // 15.5
const stepZ = ARENA.crossZ - ARENA.wallT; // 9.1 — inner edge of the step return
const bayOuter = ARENA.bayHalfX + ARENA.wallT; // 10.5
const bayFront = ARENA.crossZ + CROSS_DEPTH; // 13.6 — spawn-bay mouth
const bayBackOuter = ARENA.bayZ + ARENA.wallT; // 20.9

/* -------------------------------------------------------------- builders */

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

/** 180° twin about the arena centre. */
const mirror = (s: AABB): AABB => ({
  ...s,
  minX: -s.maxX,
  maxX: -s.minX,
  minZ: -s.maxZ,
  maxZ: -s.minZ,
});

/** `[north, south]` — a solid and its exact rotational twin. */
const pair = (s: AABB): [AABB, AABB] => [s, mirror(s)];

/* ----------------------------------------------------------------- shell */

/* --- north spawn bay (x −9.6..9.6, z −20.0..−13.6, 6.4 m deep) ---------- */
const [BAY_BACK_N, BAY_BACK_S] = pair(
  stone(-ARENA.bayHalfX, ARENA.bayHalfX, -bayBackOuter, -ARENA.bayZ),
);
const [BAY_SIDE_E_N, BAY_SIDE_W_S] = pair(
  stone(ARENA.bayHalfX, bayOuter, -bayBackOuter, -bayFront),
);
const [BAY_SIDE_W_N, BAY_SIDE_E_S] = pair(
  stone(-bayOuter, -ARENA.bayHalfX, -bayBackOuter, -bayFront),
);

/* --- north cross-pass (x −14.6..14.6, z −13.6..−10.0, 3.6 m deep) ------ */
const [CROSS_SIDE_E_N, CROSS_SIDE_W_S] = pair(
  stone(ARENA.crossHalfX, crossOuter, -bayFront, -ARENA.crossZ),
);
const [CROSS_SIDE_W_N, CROSS_SIDE_E_S] = pair(
  stone(-crossOuter, -ARENA.crossHalfX, -bayFront, -ARENA.crossZ),
);
const [CROSS_NORTH_E_N, CROSS_NORTH_W_S] = pair(
  stone(bayOuter, ARENA.crossHalfX, -bayFront, -bayFront + ARENA.wallT),
);
const [CROSS_NORTH_W_N, CROSS_NORTH_E_S] = pair(
  stone(-ARENA.crossHalfX, -bayOuter, -bayFront, -bayFront + ARENA.wallT),
);

/* --- mid-hall walls, split for the sniper-alcove recess ---------------- */
const [HALL_E_N, HALL_W_S] = pair(
  stone(ARENA.hallHalf, hallOuter, -ARENA.crossZ, -ARENA.alcoveHalfZ),
);
const [HALL_W_N, HALL_E_S] = pair(
  stone(-hallOuter, -ARENA.hallHalf, -ARENA.crossZ, -ARENA.alcoveHalfZ),
);

/* --- mid-hall → cross-pass corner returns ------------------------------ */
const [STEP_E_N, STEP_W_S] = pair(stone(crossOuter, ARENA.hallHalf, -ARENA.crossZ, -stepZ));
const [STEP_W_N, STEP_E_S] = pair(stone(-ARENA.hallHalf, -crossOuter, -ARENA.crossZ, -stepZ));

/* --- sniper alcoves: 2.0 m deep, 9.2 m wide ---------------------------- */
const [ALCOVE_BACK_W, ALCOVE_BACK_E] = pair(
  stone(-alcoveBackOuter, -alcoveBack, -alcoveReturnZ, alcoveReturnZ),
);
const [ALCOVE_RETURN_W_N, ALCOVE_RETURN_E_S] = pair(
  stone(-alcoveBack, -hallOuter, -alcoveReturnZ, -ARENA.alcoveHalfZ),
);
const [ALCOVE_RETURN_W_S, ALCOVE_RETURN_E_N] = pair(
  stone(-alcoveBack, -hallOuter, ARENA.alcoveHalfZ, alcoveReturnZ),
);

/**
 * Outer shell. Every piece abuts its neighbour on a face (never overlaps) so
 * the breakaway-veneer system never builds a double wall cell.
 */
const SHELL: AABB[] = [
  BAY_BACK_N,
  BAY_BACK_S,
  BAY_SIDE_E_N,
  BAY_SIDE_W_S,
  BAY_SIDE_W_N,
  BAY_SIDE_E_S,
  CROSS_SIDE_E_N,
  CROSS_SIDE_W_S,
  CROSS_SIDE_W_N,
  CROSS_SIDE_E_S,
  CROSS_NORTH_E_N,
  CROSS_NORTH_W_S,
  CROSS_NORTH_W_N,
  CROSS_NORTH_E_S,
  HALL_E_N,
  HALL_W_S,
  HALL_W_N,
  HALL_E_S,
  STEP_E_N,
  STEP_W_S,
  STEP_W_N,
  STEP_E_S,
  ALCOVE_BACK_W,
  ALCOVE_BACK_E,
  ALCOVE_RETURN_W_N,
  ALCOVE_RETURN_E_S,
  ALCOVE_RETURN_W_S,
  ALCOVE_RETURN_E_N,
];

/* --------------------------------------------------------------- pillars */

/* 4 core pillars (4.8 × 4.8) frame a 12.4 × 12.4 block around a 2.8 m cross. */
const [P_NE, P_SW] = pair(stone(coreInner, ARENA.coreHalf, -ARENA.coreHalf, -coreInner));
const [P_NW, P_SE] = pair(stone(-ARENA.coreHalf, -coreInner, -ARENA.coreHalf, -coreInner));
/* 2 flank piers — 2.2 × 4.0, the widest mass on the flanks but not square. */
const [P_E, P_W] = pair(stone(ARENA.flankInner, flankOuter, -flankHalfZ, flankHalfZ));

const PILLARS: AABB[] = [P_NW, P_NE, P_SW, P_SE, P_W, P_E];

/* ---------------------------------------------------------- brick cover */

/* B1/B4: 5.6 m barrier in each cross-pass, 1.75 m clear on both sides. */
const [B_NORTH, B_SOUTH] = pair(brick(-7.8, -2.2, -12.0, -11.5));
/* B2/B3: 3.4 m wall in each flank lane, 1.6 m / 2.9 m lanes either side. */
const [B_NE, B_SW] = pair(brick(13.6, 14.1, -8.6, -5.2));

const BRICKS: AABB[] = [B_NORTH, B_SOUTH, B_NE, B_SW];

export const SOLIDS: AABB[] = [...SHELL, ...PILLARS, ...BRICKS];
export const STONE_SOLIDS: AABB[] = [...SHELL, ...PILLARS];
export const BRICK_SOLIDS: AABB[] = BRICKS;

/* ---------------------------------------------------------------- torches */

/* Local bracket extends +Z (wall plate @ +0.03, bowl/flame @ +0.40).
 * Rotation Y(yaw) maps +Z -> (sin(yaw), 0, cos(yaw)):
 *   yaw = 0       -> +Z (south)   yaw = PI      -> -Z (north)
 *   yaw = +PI / 2 -> +X (east)    yaw = -PI / 2 -> -X (west)
 */
type FaceSide = 'N' | 'S' | 'E' | 'W';

/**
 * Mount a sconce on a solid's face. `t` is the normalised position along that
 * face (0..1), so a sconce can never drift off its wall when the wall moves.
 */
function at(solid: AABB, side: FaceSide, t: number, scale = 1): TorchMount {
  const along =
    side === 'E' || side === 'W'
      ? solid.minZ + (solid.maxZ - solid.minZ) * t
      : solid.minX + (solid.maxX - solid.minX) * t;

  switch (side) {
    case 'E':
      return { x: solid.maxX, y: TORCH_Y, z: along, yaw: Math.PI / 2, scale };
    case 'W':
      return { x: solid.minX, y: TORCH_Y, z: along, yaw: -Math.PI / 2, scale };
    case 'S':
      return { x: along, y: TORCH_Y, z: solid.maxZ, yaw: 0, scale };
    default:
      return { x: along, y: TORCH_Y, z: solid.minZ, yaw: Math.PI, scale };
  }
}

/** 26 sconces: 8 core + 4 flank + 4 bay + 4 cross-pass + 4 hall + 2 alcove. */
export const TORCHES: TorchMount[] = [
  /* core pillars — the two corridor-facing faces of each pillar */
  at(P_NW, 'E', 0.5),
  at(P_NW, 'S', 0.5),
  at(P_NE, 'W', 0.5),
  at(P_NE, 'S', 0.5),
  at(P_SW, 'E', 0.5),
  at(P_SW, 'N', 0.5),
  at(P_SE, 'W', 0.5),
  at(P_SE, 'N', 0.5),
  /* flank piers — inner lane + outer hall lane */
  at(P_W, 'E', 0.5),
  at(P_W, 'W', 0.5, 0.92),
  at(P_E, 'W', 0.5),
  at(P_E, 'E', 0.5, 0.92),
  /* spawn bays — a pair either side of each bay mouth */
  at(BAY_BACK_N, 'S', 0.1875),
  at(BAY_BACK_N, 'S', 0.8125),
  at(BAY_BACK_S, 'N', 0.1875),
  at(BAY_BACK_S, 'N', 0.8125),
  /* cross-pass side walls */
  at(CROSS_SIDE_W_N, 'E', 0.5, 0.9),
  at(CROSS_SIDE_E_N, 'W', 0.5, 0.9),
  at(CROSS_SIDE_W_S, 'E', 0.5, 0.9),
  at(CROSS_SIDE_E_S, 'W', 0.5, 0.9),
  /* mid-hall walls — one per 5.4 m segment */
  at(HALL_W_N, 'E', 0.5, 0.9),
  at(HALL_E_N, 'W', 0.5, 0.9),
  at(HALL_W_S, 'E', 0.5, 0.9),
  at(HALL_E_S, 'W', 0.5, 0.9),
  /* sniper alcoves */
  at(ALCOVE_BACK_W, 'E', 0.5, 0.85),
  at(ALCOVE_BACK_E, 'W', 0.5, 0.85),
];

/* ----------------------------------------------------------------- spawns */

/* 20 slots per team, three staggered rows inside the 19.2 × 6.4 m bay.
 * Minimum slot-to-slot distance 1.80 m; every slot is ≥ 0.88 m off a wall. */
const SPAWN_ROWS: { z: number; xs: number[] }[] = [
  { z: -18.8, xs: [0, -2.4, 2.4, -4.8, 4.8, -7.2, 7.2] }, // back row — 7
  { z: -17.0, xs: [-1.2, 1.2, -3.6, 3.6, -6.0, 6.0, -8.4, 8.4] }, // mid row — 8
  { z: -15.2, xs: [0, -2.4, 2.4, -6.0, 6.0] }, // launch row — 5
];

/** Slot 0 is the player's fixed start; bots shuffle the remaining 19. */
export const CT_SPAWNS: { x: number; z: number; yaw: number }[] = SPAWN_ROWS.flatMap((row) =>
  row.xs.map((x) => ({ x, z: row.z, yaw: Math.PI })),
);

export const T_SPAWNS: { x: number; z: number; yaw: number }[] = CT_SPAWNS.map((s) => ({
  x: -s.x,
  z: -s.z,
  yaw: 0,
}));

/* ---------------------------------------------------------------- pickups */

type WeaponSlot = { weapon: WeaponId; label: string };
const AK: WeaponSlot = { weapon: 1, label: 'AK-47' };
const M4: WeaponSlot = { weapon: 2, label: 'M4A1' };
const MP5: WeaponSlot = { weapon: 3, label: 'MP5' };
const DEAGLE: WeaponSlot = { weapon: 4, label: 'DEAGLE' };
const AWP: WeaponSlot = { weapon: 5, label: 'AWP' };
const SHOTGUN: WeaponSlot = { weapon: 6, label: 'SHOTGUN' };

/* Each cross-pass wing is an armoury nook: 2 rows × 3 weapons, 0.9 m off the
 * walls, 5.9 m from the nearest spawn slot. All four wings are identical. */
const RACK_X = [11.4, 12.55, 13.7];
const RACK_ROWS: { z: number; slots: WeaponSlot[] }[] = [
  { z: -11.8, slots: [AK, M4, AK] },
  { z: -10.8, slots: [MP5, SHOTGUN, M4] },
];

const ARMORY_NE: WeaponPickupDef[] = [];
for (const rowDef of RACK_ROWS) {
  rowDef.slots.forEach((slot, i) => {
    ARMORY_NE.push({ x: RACK_X[i], z: rowDef.z, weapon: slot.weapon, label: slot.label });
  });
}

const flipX = (p: WeaponPickupDef): WeaponPickupDef => ({ ...p, x: -p.x });
const flipZ = (p: WeaponPickupDef): WeaponPickupDef => ({ ...p, z: -p.z });

/** 28 weapon pads: 4 × 6 armory racks + 2 alcove AWPs + 2 centre Deagles. */
export const PICKUPS: WeaponPickupDef[] = [
  ...ARMORY_NE,
  ...ARMORY_NE.map(flipX),
  ...ARMORY_NE.map(flipZ),
  ...ARMORY_NE.map((p) => flipZ(flipX(p))),
  { x: -alcoveMid, z: 0, ...AWP },
  { x: alcoveMid, z: 0, ...AWP },
  /* Centre prize: the Deagles sit at the two corridor mouths. A 2.8 m lane is
   * narrower than the 0.95 m pickup radius, so a pad inside the cross would be
   * grabbed (and auto-equipped) by anyone simply walking through it. */
  { x: 0, z: -7.4, ...DEAGLE },
  { x: 0, z: 7.4, ...DEAGLE },
];

/* ------------------------------------------------------- grenade floor pads */

/* 20 pads: 3 behind each cross-pass barrier, 1 fire bomb across from it, 2 central HE, 4 flank-lane
 * pop-pads, 2 alcove-lane smokes, 4 spawn-bay corners. 180° symmetric. */
const PADS_NORTH: GrenadePickupDef[] = [
  /* behind the B1 barrier (north cross-pass) */
  { x: -6.6, z: -12.8, kind: 'he' },
  { x: -5.0, z: -12.8, kind: 'flash' },
  { x: -3.4, z: -12.8, kind: 'smoke' },
  /* contested centre */
  { x: 0, z: -3.8, kind: 'he' },
  /* core ↔ flank lanes (centre line moved out to 8.0 with the wider core) */
  { x: -8.0, z: -3.6, kind: 'flash' },
  { x: 8.0, z: -3.6, kind: 'smoke' },
  /* flank ↔ hall lane, in front of the alcove */
  { x: -14.5, z: 0, kind: 'smoke' },
  /* open end of the cross-pass, across from the barrier */
  { x: 6.5, z: -12.8, kind: 'fire' },
  /* spawn-bay corners */
  { x: -8.6, z: -19.3, kind: 'he' },
  { x: 8.6, z: -19.3, kind: 'flash' },
];

export const GRENADE_PICKUPS: GrenadePickupDef[] = [
  ...PADS_NORTH,
  ...PADS_NORTH.map((p) => ({ ...p, x: -p.x, z: -p.z })),
];

/* ----------------------------------------------------------- nav waypoints */

interface RawNode {
  x: number;
  z: number;
  cover?: boolean;
  alcove?: boolean;
}

const RAW_NODES: RawNode[] = [];

/** Add a node and its 180° twin. */
function twin(x: number, z: number, flags?: { cover?: boolean; alcove?: boolean }): void {
  RAW_NODES.push({ x, z, ...flags });
  RAW_NODES.push({ x: -x, z: -z, ...flags });
}

/** Add a symmetric row at z (each entry mirrored into the opposite bay/hall). */
function row(z: number, xs: number[]): void {
  for (const x of xs) twin(x, z);
}

/* spawn bays — 8 nodes per side on the two free aisles */
row(-17.6, [-7.2, -3.6, 0, 3.6, 7.2]);
row(-14.8, [-4.8, 0, 4.8]);

/* cross-pass + armoury wings — 11 nodes per side */
twin(-12.5, -11.3); // west wing
twin(-8.6, -12.9);
twin(-5.0, -12.9, { cover: true }); // B1 north face
twin(0, -12.9);
twin(5.0, -12.9);
twin(8.6, -12.9);
twin(12.5, -11.3); // east wing
twin(10.0, -10.8);
twin(-5.0, -10.6, { cover: true }); // B1 south face
twin(0, -10.6);
twin(5.0, -10.6);

/* mid-hall north band — 9 nodes per side */
twin(-15.4, -7.8);
twin(-12.0, -7.8);
twin(-7.7, -7.8);
twin(-3.8, -7.8);
twin(0, -7.8);
twin(3.8, -7.8);
twin(7.7, -7.8);
twin(12.6, -6.9, { cover: true }); // B2 west face
twin(15.1, -6.9, { cover: true }); // B2 east face
twin(15.6, -7.9); // connects NE/SW brick-cover east/west pocket to outer wing lane

/* core ↔ flank lane and flank ↔ hall lane (lane centre = 8.0) */
twin(-8.0, -4.0);
twin(8.0, -4.0);
twin(-14.5, -3.6);
twin(14.5, -3.6);

/* central corridor */
twin(0, -3.8);

/* centre line (z = 0) */
twin(3.8, 0);
twin(8.0, 0);
twin(14.5, 0);
twin(18.0, 0, { alcove: true });
RAW_NODES.push({ x: 0, z: 0 });

export const WAYPOINTS: Waypoint[] = RAW_NODES.map((n, id) => ({
  id,
  x: n.x,
  z: n.z,
  edges: [] as number[],
  cover: !!n.cover,
  alcove: !!n.alcove,
}));

/**
 * Auto-wire the graph: two nodes are neighbours when they sit within
 * `NAV_EDGE_MAX` and a bot can walk the straight line between them at
 * `NAV_EDGE_CLEARANCE`. `nav-graph.ts` re-checks every edge with the same rule
 * at load, so this can never ship an edge that clips a wall.
 */
const NAV_EDGE_MAX = 5.4;
const NAV_EDGE_CLEARANCE = 0.32;

for (let i = 0; i < WAYPOINTS.length; i++) {
  const a = WAYPOINTS[i];
  for (let j = i + 1; j < WAYPOINTS.length; j++) {
    const b = WAYPOINTS[j];
    if (Math.hypot(a.x - b.x, a.z - b.z) > NAV_EDGE_MAX) continue;
    if (segmentBlocked(SOLIDS, a.x, a.z, b.x, b.z, NAV_EDGE_CLEARANCE)) continue;
    a.edges.push(j);
    b.edges.push(i);
  }
}

/* ------------------------------------------------------------------ beams */

/**
 * Overhead steel beam lines. Every line sits on a structural face line (pillar
 * face, wall face, bay boundary) so the ceiling rhythm matches the floorplan.
 */
export const BEAM_LINES = {
  /** East-west beams (span X) at these z values. */
  z: [
    -ARENA.bayZ,
    -(ARENA.bayZ + bayFront) / 2,
    -bayFront,
    -ARENA.crossZ,
    -ARENA.coreHalf,
    -coreInner,
    coreInner,
    ARENA.coreHalf,
    ARENA.crossZ,
    bayFront,
    (ARENA.bayZ + bayFront) / 2,
    ARENA.bayZ,
  ],
  /** North-south girders (span Z) at these x values. */
  x: [
    -ARENA.hallHalf,
    -flankOuter,
    -ARENA.flankInner,
    -ARENA.coreHalf,
    -coreInner,
    coreInner,
    ARENA.coreHalf,
    ARENA.flankInner,
    flankOuter,
    ARENA.hallHalf,
  ],
};

/* ------------------------------------------------------------------- meta */

export const MAP_META = {
  name: 'Sandstone Vault',
  designation: 'Sandstone Vault',
  sheet: 'BP-02',
  width: alcoveBackOuter * 2, // 39.8
  depth: bayBackOuter * 2, // 41.8
  ceiling: CEILING_Y,
  brickHeight: BRICK_HEIGHT,
  bounds: {
    minX: -alcoveBackOuter,
    maxX: alcoveBackOuter,
    minZ: -bayBackOuter,
    maxZ: bayBackOuter,
  },
};

/**
 * Outer safety clamp for physics + bots: the inner face of the outermost
 * shell. Legitimate movement never reaches it, so it only catches tunnelling.
 */
export const BOUNDS_CLAMP = { x: alcoveBack, z: ARENA.bayZ };

export const SPAWN_POINTS: Record<'CT' | 'T', { x: number; z: number; yaw: number }[]> = {
  CT: CT_SPAWNS,
  T: T_SPAWNS,
};
