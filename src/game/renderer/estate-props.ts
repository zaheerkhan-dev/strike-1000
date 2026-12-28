/**
 * Decides which models stand where, in place of the map's plain boxes.
 *
 * The kit is modelled by `scripts/map/build-props.py` and packed by
 * `pack-kit.mjs`. A model replaces the box, or group of boxes, that shares its
 * name, so the thing you see is always the thing that stops you. Nothing is
 * loaded here: `scenery.ts` turns this list into meshes.
 */
import * as THREE from '../three';
import { FALLING_CAR, LIFT } from '../map/map-long-second';
import type { MapDef } from '../map/map-def';
import type { AABB } from '../types';
import { paintOf } from './estate-blocks';
import { groundsLamps, groundsProp } from './grounds-props';
import { KIT_MODELS, type KitGroup } from './kit-files';
import type { LooseMesh, Placed } from './kit-jobs';
import type { PerfProfile } from './perf-config';

/** Wrecks only: the cars that drive are drawn by `car-fleet.ts`. */
const CARS = /saloon|taxi against|broken-down vintage car/i;
const carKind = (name: string): string => (/saloon/i.test(name) ? 'saloon' : /taxi/i.test(name) ? 'taxi' : /vintage/i.test(name) ? 'vintage' : 'car');
const ROCKS = /boulder|rockslide|rubble/i;
const HEDGES = /hedges|trellis/i;
const PLAIN: Record<string, string> = {
  'Stone planters': 'planter',
  'DJ booth': 'booth',
  'Banquet tables': 'banquet',
  'Entrance columns': 'column',
  'Bandstand columns': 'column',
  'Stone lions': 'lion',
  'Sun loungers': 'lounger',
};

/** One model to be drawn, from the kit or made by the game. */
export interface Item {
  group: KitGroup | 'own';
  /** The same thing in the same place always has the same key. */
  key: string;
  /** Its middle. */
  x: number;
  y: number;
  z: number;
  placed?: Placed;
  make?: () => LooseMesh;
}

interface Spot {
  x?: number;
  y?: number;
  z?: number;
  yaw?: number;
  scale?: [number, number, number];
  tint?: number;
}

/** A kit model in its place, or null when there is no such model. */
export function kitItem(name: string, s: Spot): Item | null {
  const model = KIT_MODELS[name];
  if (!model) return null;
  const { x = 0, y = LIFT, z = 0, yaw = 0, scale = [1, 1, 1], tint = 0xffffff } = s;
  const [group, mx, my, mz] = model;
  const c = Math.cos(yaw);
  const n = Math.sin(yaw);
  const px = mx * scale[0];
  const pz = mz * scale[2];
  return {
    group,
    key: [name, x, y, z, yaw, ...scale, tint].map((v) => (typeof v === 'number' ? Math.round(v * 1000) : v)).join(','),
    x: x + px * c + pz * n,
    y: y + my * scale[1],
    z: z - px * n + pz * c,
    placed: { name, x, y, z, yaw, scale, tint: new THREE.Color(tint).toArray() as [number, number, number] },
  };
}

/** The falling sports car, around the middle of its base. */
export const wreckCar = (): Item => kitItem('car', { y: 0, tint: 0xc23420 })!;

export interface Dressing {
  /** Boxes a model stands in for. */
  replaced: Set<AABB>;
  items: Item[];
}

export function dress(def: MapDef, profile: PerfProfile): Dressing {
  const replaced = new Set<AABB>();
  const items: Item[] = [];
  // Slower machines leave off the small things: litter, grass blades, twigs.
  const lean = profile.id === 'turbo' || profile.id === 'balanced';
  const add = (name: string, s: Spot): void => {
    const item = kitItem(name, s);
    if (item) items.push(item);
  };
  const cars = new Map<string, AABB[]>();
  // Obstacles are each one model, built around all the boxes of that name.
  const whole = new Set<string>();
  let nth = 0;
  for (const b of def.solids) {
    const name = b.name ?? '';
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const d = b.maxZ - b.minZ;
    const spot: Spot = { x: (b.minX + b.maxX) / 2, y: b.minY, z: (b.minZ + b.maxZ) / 2 };
    const own = groundsProp(b, lean);
    if (own) {
      if (own !== 'skip') items.push({ group: 'own', key: `${name},${spot.x},${spot.y},${spot.z},${h}`, x: spot.x!, y: spot.y!, z: spot.z!, make: own });
    } else if (KIT_MODELS[`o:${name}`]) {
      whole.add(name);
    } else if (PLAIN[name]) {
      add(PLAIN[name], spot);
    } else if (name === 'Garden bar') {
      add(h > 2 ? 'backbar' : 'bar', spot);
    } else if (HEDGES.test(name)) {
      // The model is a metre of hedge running along x; a hedge running along z is turned a quarter.
      const long = Math.max(w, d);
      const n = Math.max(1, Math.round(long / 1.1));
      for (let i = 0; i < n; i++) {
        const step = ((i + 0.5) / n - 0.5) * long;
        const flip = i % 2 ? Math.PI : 0;
        add(/trellis/i.test(name) ? 'trellis' : 'hedge', {
          ...spot,
          x: spot.x! + (w >= d ? step : 0),
          z: spot.z! + (w >= d ? 0 : step),
          yaw: w >= d ? flip : flip + Math.PI / 2,
          scale: [long / n / 1.1, h / 2.1, Math.min(w, d) / 0.8],
        });
      }
    } else if (ROCKS.test(name)) {
      add(`rock${nth++ % 3}`, { ...spot, y: b.minY - 0.06, scale: [w * 1.05, h + 0.08, d * 1.05] });
    } else if (CARS.test(name) || name === FALLING_CAR) {
      const parts = cars.get(name) ?? [];
      parts.push(b);
      cars.set(name, parts);
    } else continue;
    replaced.add(b);
  }
  for (const [name, parts] of cars) {
    const minX = Math.min(...parts.map((p) => p.minX));
    const maxX = Math.max(...parts.map((p) => p.maxX));
    const z = (parts[0].minZ + parts[0].maxZ) / 2;
    // The hard part is the engine, so that end is the nose.
    const nose = parts.find((p) => p.mat === 'hard');
    add(carKind(name), { x: (minX + maxX) / 2, y: parts[0].minY, z, yaw: nose && nose.minX > minX ? 0 : Math.PI, tint: name === FALLING_CAR ? 0xc23420 : paintOf(name) });
  }
  for (const name of whole) {
    const [, , , , x = 0, y = 0, z = 0] = KIT_MODELS[`o:${name}`];
    add(`o:${name}`, { x, y: y + LIFT, z });
  }
  add('always', {});
  for (const { x, z, make } of groundsLamps()) items.push({ group: 'own', key: `lamp,${x},${z}`, x, y: LIFT, z, make });
  // Window frames, mouldings, gutters and so on, built round this map's own walls.
  const built = def.stage === 0 ? /^arch\d+$/ : /^wreck\d+$/;
  const strewn = lean ? /^(scatter|outland)\d+$/ : /^(fine:)?(scatter|outland)\d+$/;
  for (const name of Object.keys(KIT_MODELS)) if (built.test(name) || strewn.test(name)) add(name, {});
  if (def.stage === 0) {
    add('party', {});
    for (const s of [-1, 1]) add('parasol', { x: s * 12.48, z: 2.75, yaw: s * 0.2 });
  } else {
    add('ruin', {});
  }
  return { replaced, items };
}
