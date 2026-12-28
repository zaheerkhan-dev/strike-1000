/** What a map has to provide. Data only: no three.js, no engine imports. */
import type { AABB, GrenadePickupDef, MapId, TorchMount, Waypoint, WeaponPickupDef } from '../types';

export interface SpawnPoint {
  x: number;
  z: number;
  yaw: number;
  /** Floor height; 0 when left out. */
  y?: number;
}

export interface MapMeta {
  name: string;
  designation: string;
  width: number;
  depth: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** An axis-aligned region of the map, in engine coordinates. */
export interface Region {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Water to wade through, or, when `deep`, to swim in. `maxY` is the surface. */
export interface Water extends Region {
  deep?: boolean;
}

/** Solids that move are pushed far underground when they are out of the way. */
const SUNK = 100;
export const isSunk = (b: AABB): boolean => b.maxY < -20;
export function setSunk(b: AABB, down: boolean): void {
  if (isSunk(b) === down) return;
  b.minY += down ? -SUNK : SUNK;
  b.maxY += down ? -SUNK : SUNK;
}

export interface Spot3 {
  x: number;
  y: number;
  z: number;
}

export interface MapDef {
  id: MapId;
  /** 0 is how a match starts; later stages replace the layout mid-match. */
  stage: number;
  lastStage: number;
  /** Up to 12 fighters: the road and the beach are shut. */
  small?: boolean;
  /** Pools and flooded rooms: slow and loud. */
  wet: Water[];
  /** Climbing, sliding, doors, dares and the other rules only the mansion has. */
  lively: boolean;
  /** Spots bot routes keep out of although a body fits there. */
  noGo: Region[];
  /** Where the fight is meant to gather in this stage. */
  hotspot: (Spot3 & { name: string }) | null;
  /** Patches of burning ground. */
  fires: Spot3[];
  /** Where the bomb kills. Empty once it has gone off. */
  danger: Region[];
  /** Open sky and daylight instead of the vault's slab and torches. */
  outdoor: boolean;
  solids: AABB[];
  stoneSolids: AABB[];
  brickSolids: AABB[];
  ctSpawns: SpawnPoint[];
  tSpawns: SpawnPoint[];
  /** Extra free-for-all spawns on top of both teams'. */
  openSpawns: SpawnPoint[];
  pickups: WeaponPickupDef[];
  grenadePickups: GrenadePickupDef[];
  torches: TorchMount[];
  /** Hand-placed graph, or null to generate one from the solids. */
  waypoints: Waypoint[] | null;
  ceiling: number;
  /** Last-resort position clamp for bodies. */
  clamp: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Storeys, lowest first: walking height, and the feet height where each begins. */
  levels: { from: number; floor: number; name: string }[];
  meta: MapMeta;
}
