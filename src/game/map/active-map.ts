/**
 * The map being played. Everything that needs map data imports it from here.
 *
 * These are live bindings: `setActiveMap()` reassigns them and every importer
 * sees the new map, so read them when you use them and do not copy them into
 * module-level constants. Modules that derive tables from the map rebuild them
 * in an `onMapChange()` callback.
 */
import { setCeilingY } from '../constants';
import type { AABB, GrenadePickupDef, MapId, TorchMount, Waypoint, WeaponPickupDef } from '../types';
import * as vault from './map-1000';
import type { MapDef, MapMeta, Region, SpawnPoint } from './map-def';
import { buildLongSecond } from './map-long-second';
import { buildWaypoints, waypointSteps } from './nav-build';

const VAULT: MapDef = {
  id: 'vault',
  stage: 0,
  lastStage: 0,
  wet: [],
  lively: false,
  noGo: [],
  hotspot: null,
  fires: [],
  danger: [],
  outdoor: false,
  solids: vault.SOLIDS,
  stoneSolids: vault.STONE_SOLIDS,
  brickSolids: vault.BRICK_SOLIDS,
  ctSpawns: vault.CT_SPAWNS,
  tSpawns: vault.T_SPAWNS,
  openSpawns: [],
  pickups: vault.PICKUPS,
  grenadePickups: vault.GRENADE_PICKUPS,
  torches: vault.TORCHES,
  waypoints: vault.WAYPOINTS,
  ceiling: vault.MAP_META.ceiling,
  clamp: {
    minX: -vault.BOUNDS_CLAMP.x,
    maxX: vault.BOUNDS_CLAMP.x,
    minZ: -vault.BOUNDS_CLAMP.z,
    maxZ: vault.BOUNDS_CLAMP.z,
  },
  levels: [{ from: 0, floor: 0, name: '' }],
  meta: vault.MAP_META,
};

const longSecond: MapDef[] = [];

/** Map data by id. Each stage of the mansion is built the first time it is asked for. */
export function getMapDef(id: MapId, stage = 0): MapDef {
  if (id === 'long-second') return (longSecond[stage] ??= buildLongSecond(stage));
  return VAULT;
}

export let ACTIVE_MAP: MapDef = VAULT;
export let SOLIDS: AABB[] = VAULT.solids;
export let STONE_SOLIDS: AABB[] = VAULT.stoneSolids;
export let BRICK_SOLIDS: AABB[] = VAULT.brickSolids;
export let CT_SPAWNS: SpawnPoint[] = VAULT.ctSpawns;
export let T_SPAWNS: SpawnPoint[] = VAULT.tSpawns;
export let ALL_SPAWNS: SpawnPoint[] = [...VAULT.ctSpawns, ...VAULT.tSpawns];
export let PICKUPS: WeaponPickupDef[] = VAULT.pickups;
export let GRENADE_PICKUPS: GrenadePickupDef[] = VAULT.grenadePickups;
export let TORCHES: TorchMount[] = VAULT.torches;
export let WAYPOINTS: Waypoint[] = vault.WAYPOINTS;
export let BOUNDS_CLAMP = VAULT.clamp;
export let MAP_META: MapMeta = VAULT.meta;

const listeners: (() => void)[] = [];

/** Run `fn` after every map switch. */
export function onMapChange(fn: () => void): void {
  listeners.push(fn);
}

/** Load a map as it is at the start of a match. */
export function setActiveMap(id: MapId): void {
  activate(getMapDef(id, 0));
}

/** The slow part of `setActiveMap`, the bot paths, a slice of `budgetMs` at a time. True once it is done. */
export function prepareMap(id: MapId, budgetMs: number): boolean {
  const def = getMapDef(id, 0);
  if (def.waypoints) return true;
  if (building?.def !== def) building = { def, steps: waypointSteps(navSolids(def), def.ctSpawns[0], def.noGo) };
  const until = performance.now() + budgetMs;
  do {
    const step = building.steps.next();
    if (!step.done) continue;
    def.waypoints ??= step.value;
    building = null;
    return true;
  } while (performance.now() < until);
  return false;
}

/** Swap the active map's layout for another of its stages. */
export function setMapStage(stage: number): void {
  activate(getMapDef(ACTIVE_MAP.id, Math.min(stage, ACTIVE_MAP.lastStage)));
}

/** Bots plan as if every door were open, and open them on the way. */
const navSolids = (def: MapDef): AABB[] => (def.solids.some((s) => s.name === 'door') ? def.solids.filter((s) => s.name !== 'door') : def.solids);

let building: { def: MapDef; steps: ReturnType<typeof waypointSteps> } | null = null;

/**
 * Build the bot paths of the active map's later stages a little at a time.
 * Call once a frame; returns true when every stage is ready to swap in.
 */
export function prepareStages(budgetMs: number): boolean {
  const until = performance.now() + budgetMs;
  for (;;) {
    if (!building) {
      let next: MapDef | null = null;
      for (let s = 1; s <= ACTIVE_MAP.lastStage && !next; s++) {
        const def = getMapDef(ACTIVE_MAP.id, s);
        if (!def.waypoints) next = def;
      }
      if (!next) return true;
      building = { def: next, steps: waypointSteps(navSolids(next), next.ctSpawns[0], next.noGo) };
    }
    const step = building.steps.next();
    if (step.done) {
      building.def.waypoints ??= step.value;
      building = null;
    }
    if (performance.now() >= until) return false;
  }
}

/** Height of the water surface over this spot when it is deep enough to swim in. */
export function deepSurface(x: number, y: number, z: number): number | undefined {
  for (const r of ACTIVE_MAP.wet) if (r.deep && inRegion(r, x, y, z)) return r.maxY;
  return undefined;
}

/** Standing in water of any depth? */
export function isWet(x: number, y: number, z: number): boolean {
  return ACTIVE_MAP.wet.some((r) => inRegion(r, x, y, z));
}

/** Somewhere the bomb will kill? */
export function inDanger(x: number, y: number, z: number): boolean {
  return ACTIVE_MAP.danger.some((r) => inRegion(r, x, y, z));
}

export function inRegion(r: Region, x: number, y: number, z: number): boolean {
  return x > r.minX && x < r.maxX && y > r.minY && y < r.maxY && z > r.minZ && z < r.maxZ;
}

function activate(def: MapDef): void {
  if (def === ACTIVE_MAP) return;
  def.waypoints ??= buildWaypoints(navSolids(def), def.ctSpawns[0], def.noGo);
  ACTIVE_MAP = def;
  SOLIDS = def.solids;
  STONE_SOLIDS = def.stoneSolids;
  BRICK_SOLIDS = def.brickSolids;
  CT_SPAWNS = def.ctSpawns;
  T_SPAWNS = def.tSpawns;
  ALL_SPAWNS = [...def.ctSpawns, ...def.tSpawns, ...def.openSpawns];
  PICKUPS = def.pickups;
  GRENADE_PICKUPS = def.grenadePickups;
  TORCHES = def.torches;
  WAYPOINTS = def.waypoints;
  BOUNDS_CLAMP = def.clamp;
  MAP_META = def.meta;
  setCeilingY(def.ceiling);
  for (const fn of listeners) fn();
}
