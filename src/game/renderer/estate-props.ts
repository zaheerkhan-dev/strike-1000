/**
 * Puts the modelled props where the map has plain boxes.
 *
 * The kit (`scripts/map/build-props.py` and `obstacles.py`) is one file. A prop replaces the
 * box, or group of boxes, that shares its name, so the thing you see is always
 * the thing that stops you. Until the file arrives the boxes are drawn instead.
 */
import * as THREE from '../three';
import { FALLING_CAR, LIFT } from '../map/map-long-second';
import type { MapDef } from '../map/map-def';
import type { AABB } from '../types';
import { paintOf, type PropMesh } from './estate-blocks';
import { groundsLamps, groundsProp } from './grounds-props';
import type { PerfProfile } from './perf-config';

type Kit = Map<string, PropMesh & { tint: Uint8Array; origin?: number[]; base: number }>;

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

let kit: Promise<Kit> | undefined;

async function readKit(file: string): Promise<Kit> {
  const res = await fetch(`${import.meta.env.BASE_URL}models/estate/${file}`);
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  if (!res.body) throw new Error(`${file}: empty`);
  const buf = await new Response(res.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  const headLen = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headLen))) as {
    corners: number;
    indices: number;
    /** `base` indices come before the small detail; the last three are where an obstacle's model stands, garden at 0. */
    props: Record<string, [v0: number, verts: number, i0: number, indices: number, base: number, x?: number, y?: number, z?: number]>;
    /** Each model's vertices are counted in `unit` millimetres from its own middle. */
    at: Record<string, [unit: number, x: number, y: number, z: number]>;
  };
  const n = head.corners;
  let at = 4 + headLen;
  const pos = new Int16Array(buf, at, n * 3);
  at += n * 6;
  const idx = new Uint16Array(buf, at, head.indices);
  at += head.indices * 2;
  const nor = new Int8Array(buf, at, n * 3);
  at += n * 3;
  const col = new Uint8Array(buf, at, n * 4);
  at += n * 4;
  const surf = new Uint8Array(buf, at, n);
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
  const out: Kit = new Map();
  for (const [name, [v0, verts, i0, count, base, ...origin]] of Object.entries(head.props)) {
    const color = new Float32Array(verts * 3);
    const tint = new Uint8Array(verts);
    for (let i = 0; i < verts; i++) {
      for (let c = 0; c < 3; c++) color[i * 3 + c] = linear[col[(v0 + i) * 4 + c]];
      tint[i] = col[(v0 + i) * 4 + 3];
    }
    out.set(name, {
      position: Float32Array.from(pos.subarray(v0 * 3, (v0 + verts) * 3), (v, i) => (v * head.at[name][0]) / 1000 + head.at[name][1 + (i % 3)]),
      normal: Float32Array.from(nor.subarray(v0 * 3, (v0 + verts) * 3), (v) => v / 127),
      color,
      tint,
      origin: origin.length ? (origin as number[]) : undefined,
      surf: Float32Array.from(surf.subarray(v0, v0 + verts)),
      index: Uint32Array.from(idx.subarray(i0, i0 + count)),
      base,
    });
  }
  return out;
}

/** The kit, if it has already arrived. */
let loaded: Kit | null = null;
export const kitNow = (): Kit | null => loaded;

export function loadKit(): Promise<Kit> {
  // several files, so that each stays under the host's size limit
  kit ??= Promise.all(['props.bin', 'obstacles.bin', 'vehicles.bin', 'indoors.bin', 'arch.bin', 'scatter.bin'].map(readKit)).then((parts) => (loaded = new Map(parts.flatMap((p) => [...p]))));
  kit.catch(() => {
    kit = undefined;
  });
  return kit;
}

interface Spot {
  x?: number;
  y?: number;
  z?: number;
  /** Quarter turns are exact; anything else is for loose items. */
  yaw?: number;
  scale?: [number, number, number];
  tint?: number;
}

function place(kitIn: Kit, name: string, s: Spot, share = 1, plain = false): PropMesh | null {
  const src = kitIn.get(name);
  if (!src) return null;
  const { x = 0, y = LIFT, z = 0, yaw = 0, scale = [1, 1, 1] } = s;
  const c = Math.cos(yaw);
  const n = Math.sin(yaw);
  const position = new Float32Array(src.position.length);
  const normal = new Float32Array(src.normal.length);
  const color = src.color.slice();
  const t = new THREE.Color(s.tint ?? 0xffffff);
  for (let i = 0; i < position.length; i += 3) {
    const px = src.position[i] * scale[0];
    const pz = src.position[i + 2] * scale[2];
    position[i] = x + px * c + pz * n;
    position[i + 1] = y + src.position[i + 1] * scale[1];
    position[i + 2] = z - px * n + pz * c;
    const nx = src.normal[i] / scale[0];
    const ny = src.normal[i + 1] / scale[1];
    const nz = src.normal[i + 2] / scale[2];
    const l = Math.hypot(nx, ny, nz) || 1;
    normal[i] = (nx * c + nz * n) / l;
    normal[i + 1] = ny / l;
    normal[i + 2] = (-nx * n + nz * c) / l;
    if (src.tint[i / 3]) {
      color[i] *= t.r;
      color[i + 1] *= t.g;
      color[i + 2] *= t.b;
    }
  }
  const full = plain ? src.base : src.index.length;
  const keep = Math.floor((full * share) / 3) * 3;
  return { position, normal, color, surf: src.surf, index: keep < src.index.length ? src.index.subarray(0, keep) : src.index };
}

/** The falling sports car, around the middle of its base. */
export const wreckCar = (k: Kit): PropMesh | null => place(k, 'car', { y: 0, tint: 0xc23420 });

export interface Dressing {
  /** Boxes a model stands in for. */
  replaced: Set<AABB>;
  props: PropMesh[];
}

export function dress(k: Kit, def: MapDef, profile: PerfProfile): Dressing {
  const replaced = new Set<AABB>();
  const props: PropMesh[] = [];
  // Slower machines leave off the small things: litter, grass blades, bolts.
  const plain = profile.id === 'turbo' || profile.id === 'balanced';
  const add = (name: string, s: Spot, share?: number): void => {
    const p = place(k, name, s, share, plain);
    if (p) props.push(p);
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
    const own = groundsProp(b, plain);
    if (own) {
      if (own !== 'skip') props.push(own);
    } else if (k.has(`o:${name}`)) {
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
    const [x, y, z] = k.get(`o:${name}`)!.origin!;
    add(`o:${name}`, { x, y: y + LIFT, z });
  }
  const share = profile.id === 'turbo' ? 0.25 : profile.id === 'balanced' ? 0.5 : 1;
  add('always', {}, share);
  props.push(...groundsLamps());
  // Window frames, mouldings, gutters and so on, built round this map's own walls.
  const built = def.stage === 0 ? /^arch\d+$/ : /^wreck\d+$/;
  for (const name of k.keys()) if (built.test(name) || /^(scatter|outland)\d+$/.test(name)) add(name, {});
  if (def.stage === 0) {
    add('party', {});
    for (const s of [-1, 1]) add('parasol', { x: s * 12.48, z: 2.75, yaw: s * 0.2 });
  } else {
    add('ruin', {});
  }
  return { replaced, props };
}

/** Groups props into a few regions, so whatever is behind you is not drawn. */
export function regions(props: PropMesh[]): PropMesh[][] {
  const out = new Map<string, PropMesh[]>();
  for (const p of props) {
    const key = `${Math.floor((p.position[0] + 54) / 22)},${Math.floor((p.position[2] + 60) / 21)}`;
    const list = out.get(key) ?? [];
    list.push(p);
    out.set(key, list);
  }
  return [...out.values()];
}
