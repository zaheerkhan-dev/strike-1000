/**
 * "The Long Second": a cliffside mansion party, moments before the bomb.
 *
 * Plan coordinates: metres, x east, z south, y up with the garden at 0, the
 * beach and cellar at -2.6, the upper floor at 3.6 and the roof walk at 7.4.
 * The engine expects the lowest floor at y = 0, so everything is raised by
 * `LIFT` on the way out. The west and east halves mirror each other: CT spawn
 * west, T spawn east.
 *
 * The house and the edges of the grounds are written here as they were first
 * drawn, close together. `spread.ts` then moves the edges out, and
 * `map-grounds.ts` adds the three lanes that fill the space.
 *
 * Stage 0 is the party. Stage 1 is the frozen explosion, and stages 2-4 follow
 * its three time slips: a car drops on the terrace, the wave falls back into
 * the pool, a slab of roof crashes into the crater. `BombEvent` plays them.
 */
import type { AABB, GrenadeKind, GrenadePickupDef, WeaponId, WeaponPickupDef } from '../types';
import { setSunk, type MapDef, type Region, type SpawnPoint, type Water } from './map-def';
import { groundsObstacles, groundsStructure, LANE_GRENADES, LANE_PICKUPS, LANE_SPAWNS, RAIL_GAPS } from './map-grounds';
import { hangsByHouse, OUT_NORTH, OUT_SOUTH, OUT_X, spreadX, spreadZ } from './spread';

export const LIFT = 2.6;
type Stage = 0 | 1 | 2 | 3 | 4;
type Mat = 'stone' | 'plaster' | 'hard' | 'thin' | 'soft' | 'glass';
/** x0, x1, z0, z1 */
type Rect = readonly number[];
/** x0, x1, z0, z1, y0, y1, material, name */
export type Box = [number, number, number, number, number, number, Mat, string];
/** from, to, kind: `d` door (2.4 m), `w` window (1 m sill), `g` half-shut garage door, `o` full gap */
type Opening = [number, number, 'd' | 'w' | 'g' | 'o'];
/** Under this you have to slide. */
const SLIDE_GAP = 1.2;

const LOW = -2.6;
const UP = 3.6;
const TOP = 7.1;
const ROOF = TOP + 0.3;
const W = 28;
const N = -38;
const S = 22;
const SEA = 34;
/** The edges once the grounds are spread out. */
const EAST = W + OUT_X;
const NORTH = N - OUT_NORTH;
const SHORE = SEA - 2 + OUT_SOUTH;

const B = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, m: Mat, n = ''): Box =>
  [x0, x1, z0, z1, y0, y1, m, n];
const mx = <T extends readonly unknown[]>(r: T): T => {
  const [x0, x1, ...rest] = r as unknown as [number, number, ...unknown[]];
  return [-x1, -x0, ...rest] as unknown as T;
};
const both = <T extends readonly unknown[]>(a: T[]): T[] => [...a, ...a.map((r) => mx(r))];

/** Rectangle minus holes, as merged rectangles. */
function minus(r: Rect, holes: Rect[]): Rect[] {
  const cut = (a: number, b: number, i: number): number[] =>
    [...new Set([a, b, ...holes.flatMap((h) => [h[i], h[i + 1]]).filter((v) => v > a && v < b)])].sort((p, q) => p - q);
  const xs = cut(r[0], r[1], 0);
  const zs = cut(r[2], r[3], 2);
  const out: number[][] = [];
  let run: number[][] = [];
  for (let j = 0; j < zs.length - 1; j++) {
    const row: number[][] = [];
    for (let i = 0; i < xs.length - 1; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2;
      const cz = (zs[j] + zs[j + 1]) / 2;
      if (holes.some((h) => cx > h[0] && cx < h[1] && cz > h[2] && cz < h[3])) continue;
      const last = row[row.length - 1];
      if (last && last[1] === xs[i]) last[1] = xs[i + 1];
      else row.push([xs[i], xs[i + 1], zs[j], zs[j + 1]]);
    }
    run = row.map((q) => {
      const above = run.find((p) => p[0] === q[0] && p[1] === q[1]);
      if (above) {
        above[3] = q[3];
        return above;
      }
      out.push(q);
      return q;
    });
  }
  return out;
}

/** Straight wall with doors, windows and gaps cut into it. */
function wall(
  ax: 'x' | 'z', at: number, a: number, b: number, y0: number, y1: number,
  ops: Opening[] = [], m: Mat = 'plaster', t = 0.5,
): Box[] {
  const o: Box[] = [];
  const put = (p: number, q: number, l: number, h: number, n = 'wall'): void => {
    if (q > p && h > l) o.push(ax === 'z' ? B(p, q, at, at + t, l, h, m, n) : B(at, at + t, p, q, l, h, m, n));
  };
  let c = a;
  for (const [p, q, k] of [...ops].sort((u, v) => u[0] - v[0])) {
    put(c, p, y0, y1);
    if (k === 'd') put(p, q, y0 + 2.4, y1);
    if (k === 'g') put(p, q, y0 + SLIDE_GAP, y1, 'garage door');
    if (k === 'w') {
      put(p, q, y0, y0 + 1, 'sill');
      put(p, q, y0 + 2.3, y1);
    }
    c = q;
  }
  put(c, b, y0, y1);
  if (y1 - y0 <= 1) for (const w of o) w[7] = 'sill';
  return o;
}

/** Solid stair with 0.3 m treads; `dir` is the way you walk up. */
function stair(r: Rect, y0: number, y1: number, dir: '+x' | '-x' | '+z' | '-z', name = 'stair'): Box[] {
  const [x0, x1, z0, z1] = r;
  const n = Math.ceil((y1 - y0) / 0.3 - 1e-6);
  const h = (y1 - y0) / n;
  const along = dir[1] === 'x';
  const len = along ? x1 - x0 : z1 - z0;
  const o: Box[] = [];
  for (let i = 0; i < n; i++) {
    const f = dir[0] === '+' ? i : n - 1 - i;
    const p = (along ? x0 : z0) + (len * f) / n;
    const q = p + len / n;
    o.push(along ? B(p, q, z0, z1, y0, y0 + h * (i + 1), 'stone', name) : B(x0, x1, p, q, y0, y0 + h * (i + 1), 'stone', name));
  }
  return o;
}

/** Boot, cabin, bonnet. The bonnet hides the engine, so it is the hard part. */
function car(x: number, z: number, flip = false, h = 1.45): Box[] {
  const parts: [number, number, number, Mat][] = flip
    ? [[0, 1.3, 1, 'hard'], [1.3, 3.3, h, 'thin'], [3.3, 4.5, 1.05, 'thin']]
    : [[0, 1.2, 1.05, 'thin'], [1.2, 3.2, h, 'thin'], [3.2, 4.5, 1, 'hard']];
  return parts.map(([a, b, y, m]) => B(x + a, x + b, z, z + 1.85, 0, y, m));
}

const TOOLS = { B, wall, stair, car, both, mx, minus };
export type Kit = typeof TOOLS;

/** Boxes that touch or nearly touch are one thing, and move as one. */
function spreadThing(boxes: Box[]): Box[] {
  const group = boxes.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  const near = (a: Box, b: Box): boolean => a[0] < b[1] + 1 && b[0] < a[1] + 1 && a[2] < b[3] + 1 && b[2] < a[3] + 1;
  for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) if (near(boxes[i], boxes[j])) group[root(i)] = root(j);
  return boxes.map((b, i) => {
    const mates = boxes.filter((_, j) => root(j) === root(i));
    const mid = (k: number): number => (Math.min(...mates.map((m) => m[k])) + Math.max(...mates.map((m) => m[k + 1]))) / 2;
    const dx = spreadX(mid(0)) - mid(0);
    const dz = spreadZ(mid(2)) - mid(2);
    return [b[0] + dx, b[1] + dx, b[2] + dz, b[3] + dz, b[4], b[5], b[6], b[7]];
  });
}

/** Walls and ground stretch where the map was pulled apart. */
const spreadBuilt = (b: Box): Box =>
  hangsByHouse((b[0] + b[1]) / 2, b[4], (b[2] + b[3]) / 2) ? b : [spreadX(b[0]), spreadX(b[1]), spreadZ(b[2]), spreadZ(b[3]), b[4], b[5], b[6], b[7]];

/* ------------------------------------------------------------ floor plan */

const POOL: Rect = [-8, 8, 4, 14];
const TUNNEL: Rect = [4, 6.2, -4.5, 4];
const CELLAR: Rect = [-7.85, 7.85, -17, -4.5];
const CRATER: Rect = [-4.7, 4.7, -17, -5];
const BALCONY: Rect = [-7, 7, -4, -0.5];
const CELLAR_STAIR: Rect = [-11, -7.85, -6.9, -4.9];
const PUMP_STAIR: Rect = [-16.4, -14.4, 7.5, 10.65];
const PUMP_ROOM: Rect[] = [[-14.4, -9, 7, 13], [-16.4, -14.4, 10.65, 13]];
const DRAIN: Rect = [-13.5, -11, 13, 22];
const GRATE: Rect = [-9, -8, 8, 10];
const SERVICE_STAIR: Rect = [-12.5, -10.3, -19.9, -15.7];
const GARDEN_STAIR: Rect = [-11.2, -7, -4, -1.6];
const HALL_STAIR: Rect = [-4.5, -2.3, -15, -10.8];
/** Double-height hall under the glass dome. */
const VOID: Rect = [-4.75, 4.75, -15, -6.5];
const BEACH_LANDING: Rect = [-24, -21.65, 22, 24.5];
const BEACH_STAIR: Rect = [-21.65, -18.5, 22.5, 24.5];
const ATTIC_STAIR: Rect = [-7.25, -5.25, -11.6, -7.2];
/** The hatch over the attic stair, long enough to clear your head. */
const ATTIC_HATCH: Rect = [-7.25, -5.25, -11.6, -7.5];
const SLABS: Rect[] = [[-4.7, -1.8, -9.5, -6.5, 3.6, 3.9], [-1.4, 1.4, -10, -7, 3.9, 4.2], [1.8, 4.7, -9.5, -6.5, 3.6, 3.9]];

/* ------------------------------------------------------------- obstacles */

/** zone, when (a always, p party only, f frozen only), name, boxes */
const OBSTACLES: [string, 'a' | 'p' | 'f', string, Box[]][] = [
  ['road','a','Fireworks truck, jackknifed',[B(-1.5,-.1,-31.5,-29,0,3.2,'thin'),B(-.1,4.1,-31.5,-29,SLIDE_GAP,3.2,'thin'),B(4.1,5.6,-31.5,-29,0,3.2,'thin'),B(5.6,8.3,-29.2,-26.5,0,2.7,'hard')]],
  ['road','a','Tour bus on its side',[B(-17,-7,-32.9,-30.3,0,2.5,'thin')]],
  ['road','a','Burnt-out saloon',car(-23.2,-30.2)],
  ['road','a','Taxi against the wall',car(12.6,-28.6,false,1)],
  ['road','a','Pickup in the ditch',[B(18.5,20.6,-33.4,-31.4,0,1.3,'thin'),B(20.6,22.3,-33.4,-31.4,0,1.95,'thin'),B(22.3,23.7,-33.4,-31.4,0,1.05,'hard')]],
  ['road','a','Cement mixer, overturned',[B(-5,1.4,-36,-33,0,2.7,'hard')]],
  ['road','a','Concrete barriers',[B(8.6,11.6,-35,-34.4,0,.95,'hard'),B(-9,-6,-28.6,-28,0,.95,'hard')]],
  ['road','a','Collapsed billboards',[B(-27.5,-24.4,-35.4,-34.2,0,2.4,'thin'),B(24.4,27.5,-31,-29.4,0,2.4,'thin')]],
  ['road','a','Rockslide',[B(13.4,15.8,-37.5,-35.2,0,2.2,'hard'),B(15.8,17,-37.5,-36,0,1.05,'hard'),B(-12.4,-10.2,-37.5,-35.8,0,2,'hard'),B(-10.2,-9,-37.5,-36.4,0,1,'hard')]],
  ['road','a','Fallen lamp post',[B(-22,-14.5,-34.9,-34.65,0,.3,'hard')]],
  ['alley','a','Catering van',[B(-2.6,2.6,-25.95,-23.9,0,2.2,'thin')]],
  ['alley','a','Bins and crate stacks',[B(-6.6,-5.2,-23.2,-22,0,1.35,'thin'),B(5.2,6.6,-26,-24.6,0,1.35,'thin')]],
  ['alley','a','Gas bottles',both([B(-12.7,-11.9,-22.75,-22.05,0,1.3,'hard')])],
  ['alley','a','Overturned golf buggy',[B(-16.9,-14.5,-25.95,-24.5,0,1.35,'thin')]],
  ['alley','a','Broken generator',[B(14.5,16.9,-25.95,-24.5,0,1.35,'hard')]],
  ['garden','a','Clipped hedges',[B(-19.4,-15,-19.4,-18.6,0,2.1,'soft'),B(-18.4,-13,-15,-14.2,0,2.1,'soft')]],
  ['garden','a','Rose trellis',[B(15,19.4,-19.4,-18.6,0,2.1,'soft'),B(13,18.4,-15,-14.2,0,2.1,'soft')]],
  ['garden','a','Statue plinth',[B(-18.4,-17,3.4,4.8,0,1.4,'hard')]],
  ['garden','a','Garden boulder',[B(17,18.4,3.4,4.8,0,1.4,'hard')]],
  ['garden','a','Horse trailer, axle snapped',[B(-25,-20.2,3.5,6.4,0,2.4,'thin')]],
  ['garden','a','Collapsed potting shed',[B(20.2,25,3.5,6.4,0,2.4,'thin')]],
  ['garden','a','Log stack and stone pile',both([B(-25,-20.2,-15.8,-14.8,0,2.2,'hard')])],
  ['garden','a','Broken-down vintage car',car(-27.2,9.4)],
  ['garden','a','Lawn tractor and trailer',[B(22.7,25,9.4,11.25,0,1.4,'hard'),B(25,27.2,9.4,11.25,0,1,'thin')]],
  ['terrace','a','Stone planters',both([B(-12.4,-9.8,.8,1.8,0,1.35,'hard')])],
  ['terrace','p','DJ booth',[B(-1.6,1.6,1.6,2.5,0,1.1,'thin')]],
  ['terrace','p','Banquet tables',both([B(-7.2,-4.8,.6,1.5,0,.8,'thin')])],
  ['terrace','p','Sun loungers',both([B(-13.4,-12.65,3,4.9,0,.34,'soft'),B(-12.3,-11.55,3,4.9,0,.34,'soft')])],
  ['terrace','a','Palm trunks',both([B(-10.4,-10,14.8,15.2,0,5,'hard'),B(-18.2,-17.8,14.3,14.7,0,5,'hard')])],
  ['terrace','f','Slab of mansion roof',[B(-6.6,-3,.2,1.7,0,1.35,'hard')]],
  ['cliff','a','Garden bar',[B(-4,4,17.6,18.6,0,1.35,'thin'),B(-3,3,15.6,16.1,0,2.4,'thin')]],
  ['cliff','a','Pergola piers',both([B(-16,-14,16.9,22,0,2.6,'hard')])],
  ['cliff','a','Ice-cream truck, flat tyres',[B(20.8,23,12.8,17.2,0,2.5,'thin')]],
  ['cliff','a','Crashed flatbed',[B(-23,-20.8,12.8,17.2,0,2.4,'thin')]],
  ['cliff','a','Boulders on the path',[B(-9.6,-8,20.1,21.5,0,1.4,'hard'),B(8,9.6,20.1,21.5,0,1.4,'hard')]],
  ['beach','a','Beached speedboat',[B(3,9.6,26.4,28.8,LOW,LOW+1.95,'thin')]],
  ['beach','a','Upturned rowing boats',[B(-9.4,-6,25,26.4,LOW,LOW+1,'thin'),B(-9.6,-6.2,28.4,29.8,LOW,LOW+1,'thin')]],
  ['beach','a','Cliff-fall boulders',[B(-3.4,-1,22,25.4,LOW,LOW+2.2,'hard'),B(-1,.6,22,24.6,LOW,LOW+1.35,'hard'),B(15.4,17.6,25.6,28,LOW,LOW+2,'hard'),B(-17.6,-15.4,25.6,28,LOW,LOW+2,'hard')]],
  ['beach','a','Stilt boathouse',[B(-3,1,28.6,31.5,LOW,LOW+2.7,'thin')]],
  ['beach','a','Driftwood',[B(-13.4,-10,29.6,29.9,LOW,LOW+.3,'thin'),B(10.6,14,24.9,25.2,LOW,LOW+.3,'thin')]],
  ['beach','a',"Smugglers' crates",[B(11.2,12.6,28.4,29.8,LOW,LOW+1.35,'thin'),B(-22.6,-21.2,27.6,29,LOW,LOW+1.35,'thin')]],
  ['terrace','p','Entrance columns',both([B(-6.9,-6.4,-1.5,-1,0,3.3,'hard'),B(-2.9,-2.4,-1.5,-1,0,3.3,'hard')])],
  ['terrace','p','Stone lions',both([B(-4.3,-3.3,-3.9,-2.9,0,1.35,'hard')])],
  ['house','p','Garden room palms',both([B(-13.9,-13,-12.4,-11.5,0,1.35,'thin')])],
  ['house','p','Dining table laid for fifty',[B(-12.4,-9.8,-12.6,-11.5,0,.8,'thin')]],
  ['house','p','Suits of armour',both([B(-4.5,-4,-21.4,-20.9,UP,UP+2,'thin')])],
  ['house','p','Four-poster bed',[B(-7.5,-5.3,-16.6,-14.2,UP,UP+.8,'thin')]],
  ['house','p','Billiard table',[B(8.6,10.6,-17.5,-16.1,UP,UP+.9,'thin')]],
  ['house','a','Kitchen island',[B(-8.8,-6.8,-18.8,-17.7,0,1,'thin')]],
  ['house','a','Grand piano',[B(7.6,9.4,-19.4,-17.7,0,1.35,'thin')]],
  ['house','p','Bookcases',[B(8.9,9.4,-12.6,-9.4,0,2.2,'thin')]],
  ['house','p','Wardrobe and desk',[B(-9.6,-7.8,-11.2,-10.4,UP,UP+2.1,'thin'),B(7.8,9.6,-11.4,-10.4,UP,UP+1,'thin')]],
  ['below','p','Wine racks',both([B(-4.8,-4,-14.6,-9,LOW,LOW+2.1,'thin')])],
  ['below','a','Wine barrels',[B(-7.4,-6.1,-16.6,-15.3,LOW,LOW+1.35,'thin'),B(6.1,7.4,-16.6,-15.3,LOW,LOW+1.35,'thin')]],
  ['below','f','Crater rubble',[B(-3.6,-2,-8.4,-7,LOW,LOW+1.35,'hard'),B(1.9,3.5,-15,-13.4,LOW,LOW+1.35,'hard')]],
  ['garden','f','Fallen chimney',[B(-18.8,-15.4,-12.2,-11,0,1.35,'hard')]],
  ['garden','f','Torn roof truss',[B(15.4,15.8,-12.2,-11,0,2.4,'thin'),B(15.8,18.4,-12.2,-11,SLIDE_GAP,2.4,'thin'),B(18.4,18.8,-12.2,-11,0,2.4,'thin')]],
];

/** Hangs over the middle of the hall. */
export const CHANDELIER = { x: 0, z: -10.7 };
/** The zip line, by the height of the hands: from behind the garden bar down to the beach. */
export const ZIP = { from: { x: 1.2, y: 4.2 + LIFT, z: 19.4 + OUT_SOUTH }, to: { x: 2.2, y: LOW + 2.4 + LIFT, z: 30.6 + OUT_SOUTH } };
/** Where the flooded tunnel and the grates end and the water stands there anyway: x0, x1, z0, z1. */
export const WATER_WALLS: Rect[] = [[4, 6.2, -4.5, -4.5], [-8, -8, 8, 10], [8, 8, 8, 10]];

/** Hangs over the terrace until the first slip. */
export const FALLING_CAR = 'sports car';

/* ------------------------------------------------------------- structure */

function mansionBoxes(stage: Stage): Box[] {
  const frozen = stage > 0;
  const o: Box[] = [];
  const add = (r: Rect, y0: number, y1: number, m: Mat, n: string): void => {
    o.push(B(r[0], r[1], r[2], r[3], y0, y1, m, n));
  };

  /* rock and ground, with the cellar, tunnel, pump rooms and pool cut out */
  const pumps = both([...PUMP_ROOM]);
  const below: Rect[] = [CELLAR, TUNNEL, POOL, ...pumps, ...both([CELLAR_STAIR, PUMP_STAIR]), ...both([DRAIN, GRATE]), [-W, W, S, SEA]];
  for (const r of minus([-W, W, N, S], below)) add(r, LOW, -0.3, 'stone', 'rock');
  const wells = both<Rect>([[-11, -6.85, -6.9, -4.9], [-16.4, -14.4, 7.5, 11.65]]);
  for (const r of minus([-W, W, N, S], [POOL, ...wells, ...(frozen ? [CRATER] : [])])) add(r, -0.3, 0, 'stone', 'ground');
  if (!frozen) for (const r of both([GRATE])) add([r[0] + 0.3, r[0] + 0.6, r[2], r[3]], LOW, -0.3, 'hard', 'grate');
  o.push(...stair(CELLAR_STAIR, LOW, 0, '-x'), ...stair(mx(CELLAR_STAIR), LOW, 0, '+x'));
  o.push(...both(stair(PUMP_STAIR, LOW, 0, '-z')), ...stair([POOL[0], POOL[1], 10, 14], LOW, 0, '+z'));
  for (const r of both([BEACH_LANDING])) add(r, LOW, 0, 'stone', 'landing');
  o.push(...stair(BEACH_STAIR, LOW, 0, '-x'), ...stair(mx(BEACH_STAIR), LOW, 0, '+x'));

  /* outer edges, estate wall, cliff rail */
  add([-W, W, N, N + 0.5], 0, 4, 'stone', 'edge');
  for (const r of both<Rect>([[-W, -W + 0.5, N + 0.5, S]])) add(r, 0, 4, 'stone', 'edge');
  for (const r of both<Rect>([[-W, -W + 0.5, S, SEA]])) add(r, LOW, 4, 'stone', 'edge');
  add([-W + 0.5, W - 0.5, SEA - 2.5, SEA - 2], LOW, 4, 'stone', 'sea edge');
  o.push(...wall('z', -26.5, -W + 0.5, W - 0.5, 0, 2.6, [[-20, -17, 'o'], [-11.2, -8.6, 'o'], [8.6, 11.2, 'o'], [17, 20, 'o']], 'stone'));

  /* spawn lodges and the garden walls that screen them */
  o.push(...both([
    ...wall('z', -11.5, -27.5, -19, 0, 2.8, [[-23.6, -21.4, 'd']], 'stone'),
    ...wall('z', 1.5, -27.5, -19, 0, 2.8, [[-23.6, -21.4, 'd']], 'stone'),
    ...wall('x', -19.5, -11, 1.5, 0, 2.8, [[-5.6, -3.6, 'd']], 'stone'),
    B(-28, -19, -11.5, 2, 2.8, 3.1, 'stone', 'lodge roof'),
    B(-17.4, -16.9, -7.4, -1.8, 0, 3.1, 'stone', 'screen wall'),
    B(-14.5, -14, -1.2, 5.4, 0, 2.4, 'stone', 'garden wall'),
    B(-16, -14, 22, 25, LOW, 2.6, 'stone', 'cliff buttress'),
  ]));

  /* pool house and boat store */
  o.push(...both([
    ...wall('z', 6, -17, -11, 0, 2.8, [[-13.6, -11.9, 'd']]),
    ...wall('z', 12.5, -17, -11, 0, 2.8, [[-13.6, -11.9, 'd']]),
    ...wall('x', -17, 6.5, 12.5, 0, 2.8),
    B(-17, -11, 6, 13, 2.8, 3.1, 'plaster', 'lodge roof'),
  ]));
  o.push(...wall('x', -11.5, 6.5, 12.5, 0, 2.8, [[8.2, 10.2, 'w']]), ...wall('x', 11, 6.5, 12.5, 0, 2.8, [[8.2, 10.2, 'g']]));

  /* mansion, ground floor */
  const northDoors: Opening[] = [[-9.8, -7.8, 'd'], [7.8, 9.8, 'd']];
  o.push(...wall('z', -22, -13, 13, 0, 3.3, frozen ? [...northDoors, [-4, 4, 'o']] : northDoors, 'stone'));
  o.push(...wall('z', -4.5, -13, 13, 0, 3.3, frozen
    ? [[-6.9, 6.9, 'o']]
    : [[-12.4, -11.3, 'w'], [-6.9, -5.3, 'd'], [-2, 2, 'd'], [5.3, 6.9, 'd'], [11.3, 12.4, 'w']], 'stone'));
  o.push(...both(wall('x', -13, -21.5, -4.5, 0, 3.3, [[-11, -9, 'd'], [-19, -17.4, 'w']], 'stone')));
  for (const x of [-5.25, 4.75]) {
    o.push(...wall('x', x, -21.5, -4.5, 0, 3.3, frozen ? [[-18, -4.5, 'o']] : [[-18, -16, 'd'], [-9, -7, 'd']]));
  }
  o.push(...both(wall('z', -13.25, -12.5, -5.25, 0, 3.3, [[-8.5, -6.5, 'd']])));
  o.push(...stair(SERVICE_STAIR, 0, UP, '-z'), ...stair(GARDEN_STAIR, 0, UP, '+x'), ...stair(mx(GARDEN_STAIR), 0, UP, '-x'));

  if (!frozen) {
    /* inner doors, and the chandelier: raised into place when it falls */
    const door = (x0: number, x1: number, z0: number, z1: number, y: number): void => {
      o.push(B(x0, x1, z0, z1, y, y + 2.4, 'thin', 'door'));
    };
    for (const x of [-5.04, 4.96]) {
      for (const z of [-18, -9]) door(x, x + 0.08, z, z + 2, 0);
      for (const z of [-19.5, -6.5]) door(x, x + 0.08, z, z + 2, UP);
    }
    for (const x of [-8.5, 6.5]) door(x, x + 2, -13.04, -12.96, 0);
    // The bookcase that hides the room; one red book opens it.
    o.push(B(10.8, 12, -19.39, -19.31, 0, 2.4, 'thin', 'secret bookcase'));
    o.push(B(CHANDELIER.x - 0.9, CHANDELIER.x + 0.9, CHANDELIER.z - 0.9, CHANDELIER.z + 0.9, 0, 1.1, 'hard', 'chandelier'));

    /* upper floor */
    o.push(...both(stair(HALL_STAIR, 0, UP, '-z')));
    for (const r of minus([-13, 13, -22, -4], [VOID, SERVICE_STAIR])) add(r, 3.3, UP, 'stone', 'floor');
    add(BALCONY, 3.3, UP, 'stone', 'balcony');
    o.push(...wall('z', -22, -13, 13, UP, TOP, [[-9, -7, 'w'], [-1.5, 1.5, 'w'], [7, 9, 'w']], 'stone'));
    o.push(...wall('z', -4.5, -13, 13, UP, TOP, [[-11.4, -9.4, 'w'], [-3.6, -1.6, 'd'], [1.6, 3.6, 'd'], [9.4, 11.4, 'w']], 'stone'));
    o.push(...both(wall('x', -13, -21.5, -4.5, UP, TOP, [[-11, -9, 'w']], 'stone')));
    for (const x of [-5.25, 4.75]) o.push(...wall('x', x, -21.5, -4.5, UP, TOP, [[-19.5, -17.5, 'd'], [-6.5, -4.5, 'd']]));

    /* roof walk round a glass dome; the high roofs hide the spawns from it */
    for (const r of minus([-13, 13, -22, -4], [VOID, ATTIC_HATCH, mx(ATTIC_HATCH)])) add(r, TOP, ROOF, 'stone', 'roof walk');
    o.push(...both(stair(ATTIC_STAIR, UP, ROOF, '-z')));
    for (const r of both<Rect>([[-13, -9.5, -22, -4]])) add(r, ROOF, ROOF + 2.4, 'stone', 'high roof');
    add([-9.5, 9.5, -22, -17.5], ROOF, ROOF + 2.4, 'stone', 'high roof');
    add([-9.5, 9.5, -4.6, -4], ROOF, ROOF + 1, 'stone', 'parapet');
    add([-2.2, 2.2, -22, -17.6], ROOF + 2.4, 17, 'stone', 'clock tower');
    for (const [lo, hi, m, n] of [[ROOF, ROOF + 1, 'stone', 'dome rim'], [ROOF + 1, 10.4, 'glass', 'dome']] as [number, number, Mat, string][]) {
      for (const r of both<Rect>([[-5.25, -4.75, -15.2, -6.3]])) add(r, lo, hi, m, n);
      add([-4.75, 4.75, -15.2, -15], lo, hi, m, n);
      add([-4.75, 4.75, -6.5, -6.3], lo, hi, m, n);
    }
    add([-5.25, 5.25, -15.2, -6.3], 10.4, 10.5, 'glass', 'dome');

    /* glass garden rooms over the side doors, and the hidden room */
    o.push(...both([
      ...wall('x', -15.4, -12.6, -8, 0, 2.8, [[-11, -9, 'o']], 'glass', 0.15),
      ...wall('z', -12.6, -15.4, -13, 0, 2.8, [], 'glass', 0.15),
      ...wall('z', -8.15, -15.4, -13, 0, 2.8, [], 'glass', 0.15),
      B(-15.4, -13, -12.6, -8, 2.8, 2.9, 'glass', 'lodge roof'),
    ]));
    o.push(...wall('x', 10, -21.5, -19.2, 0, 3.3, [], 'plaster', 0.3));
    o.push(...wall('z', -19.5, 10.3, 12.5, 0, 3.3, [[10.8, 12, 'd']], 'plaster', 0.3));
  } else {
    for (const r of minus([-13, -5, -22, -4], [SERVICE_STAIR])) add(r, 3.3, UP, 'stone', 'floor');
    add([5, 13, -22, -4], 3.3, UP, 'stone', 'floor');
    for (const r of both<Rect>([[-7, -3, -4, -0.5]])) add(r, 3.3, UP, 'stone', 'balcony');
    o.push(...both([...wall('x', -13, -21.5, -4, UP, 5.6, [[-11, -9, 'w']], 'stone'), ...wall('z', -22, -13, -6, UP, 5.6, [], 'stone')]));
    SLABS.forEach((s, i) => {
      if (!(stage === 4 && i === 1)) add(s, s[4], s[5], 'stone', 'hanging slab');
    });
    /* the grand stair hangs in pieces up to the floating path; the tower top is stuck in mid-fall */
    if (stage < 4) {
      for (let i = 0; i < 14; i++) {
        add([-1.1, 1.1, -17 + i * 0.5, -16.5 + i * 0.5], Math.max(0, 0.3 * (i + 1) - 0.25), 0.3 * (i + 1), 'stone', 'hanging slab');
      }
    }
    add([-2.2, 2.2, -29, -24.6], 6.5, 11, 'stone', 'clock tower');
    if (stage >= 2) for (const b of car(1.4, 0.5)) o.push(B(b[0], b[1], b[2], b[3], b[4], b[5], b[6], FALLING_CAR));
    if (stage === 4) o.push(...stair([-1.4, 1.4, -8.15, -5], LOW, 0, '+z', 'hanging slab'));
  }

  add([-0.8, 0.8, -11.8, -10.2], LOW, LOW + 1.35, 'hard', 'time machine');
  const out = o.map(spreadBuilt);
  // The cliff rail, once spread, has its own openings: slipways, landings and the new stairs.
  const rail: Opening[] = [[-16, -14, 'o'], [14, 16, 'o'], [-24 - OUT_X, -21.65 - OUT_X, 'o'], [21.65 + OUT_X, 24 + OUT_X, 'o'], ...RAIL_GAPS];
  out.push(...wall('z', 21.5 + OUT_SOUTH, spreadX(-W + 0.5), spreadX(W - 0.5), 0, 1, rail, 'stone'), ...groundsStructure(TOOLS));
  const named = (name: string, boxes: Box[]): void => {
    for (const b of boxes) out.push(B(b[0], b[1], b[2], b[3], b[4], b[5], b[6], name));
  };
  for (const [, when, name, boxes] of OBSTACLES) {
    if (when === 'a' || (when === 'f') === frozen) named(name, spreadThing(boxes));
  }
  for (const [name, boxes] of groundsObstacles(TOOLS)) named(name, boxes);
  return out.filter((b) => b[5] > b[4]);
}

/* ----------------------------------------------------------- engine data */

/** Built parts you can walk on at any height. Obstacles qualify when they are low. */
const WALKABLE = new Set(['rock', 'ground', 'grate', 'landing', 'stair', 'floor', 'balcony', 'roof walk', 'hanging slab', 'sill']);
/** Built parts, as opposed to things standing about in them. */
const STRUCTURE = new Set([...WALKABLE, 'wall', 'garage door', 'edge', 'sea edge', 'lodge roof', 'screen wall', 'garden wall', 'cliff buttress', 'high roof', 'parapet', 'clock tower', 'dome rim', 'dome']);
/** Above this a hedge or a bush is cover, not a perch; anything sturdy can be hauled up onto. */
const MAX_PERCH = { soft: 1.5, sturdy: 2.35 };

function toSolid([x0, x1, z0, z1, y0, y1, mat, name]: Box): AABB {
  const structure = STRUCTURE.has(name);
  return {
    minX: x0, maxX: x1, minZ: z0, maxZ: z1, minY: y0 + LIFT, maxY: y1 + LIFT,
    kind: structure ? 'stone' : 'brick',
    mat,
    name,
    noStand: structure ? !WALKABLE.has(name) : y1 - y0 > (mat === 'soft' ? MAX_PERCH.soft : MAX_PERCH.sturdy) || y0 % UP === SLIDE_GAP,
    unseen: name === 'sea edge',
  };
}

const face = (x: number, z: number, tx: number, tz: number): number => Math.atan2(-(tx - x), -(tz - z));
const spawn = (x: number, z: number, y = 0, tx = 0, tz = -9): SpawnPoint => ({ x: spreadX(x), z: spreadZ(z), y: y + LIFT, yaw: face(spreadX(x), spreadZ(z), tx, tz) });

const WEST: [number, number][] = [
  [-26.4, -9.6], [-26.4, -7.4], [-26.4, -5.2], [-26.4, -3], [-26.4, -0.8],
  [-24.2, -8.5], [-24.2, -6.3], [-24.2, -4.1], [-24.2, -1.9], [-24.2, 0.3],
];
const CT = WEST.map(([x, z]) => spawn(x, z, 0, 0, z));
const T = WEST.map(([x, z]) => spawn(-x, z, 0, 0, z));
/** Free-for-all adds spots out in the grounds and on the low level. */
const OPEN: SpawnPoint[] = [
  ...([[-25, -36.4], [25, -36.8], [-7, -34], [11, -32.6], [-25.4, -20], [25.4, -20], [-25.4, 12], [25.4, 12], [-6, 20], [6, 20]] as [number, number][])
    .map(([x, z]) => spawn(x, z)),
  ...([[-25.6, 29], [25.6, 29], [-12.2, 17], [12.2, 17]] as [number, number][]).map(([x, z]) => spawn(x, z, LOW)),
  ...LANE_SPAWNS.map(([x, z]) => ({ x, z, y: LIFT, yaw: face(x, z, 0, -9) })),
];

/** The strong rifle sits where both teams must fight for it; the rest mirror. */
const PICKUPS: [number, number, number, WeaponId, string][] = [
  [0, -5.4, ROOF, 5, 'AWP'],
  [0, 20.2, 0, 5, 'AWP'],
];
const PAIRED_PICKUPS: [number, number, number, WeaponId, string][] = [
  [9, 3.2, 0, 1, 'AK-47'],
  [12.5, -33.8, 0, 1, 'AK-47'],
  [21.5, -13.2, 0, 2, 'M4A1'],
  [11, -7, UP, 2, 'M4A1'],
  [2.6, -7, LOW, 3, 'MP5'],
  [9, -8, 0, 3, 'MP5'],
  [13, 9.4, 0, 4, 'DEAGLE'],
  [12.2, 25.8, LOW, 4, 'DEAGLE'],
];
const GRENADES: [number, number, number, GrenadeKind][] = [
  [0, -20, 0, 'he'],
  [0, -19, UP, 'smoke'],
  [0, 27, LOW, 'he'],
];
const PAIRED_GRENADES: [number, number, number, GrenadeKind][] = [
  [21.5, -17.5, 0, 'he'],
  [16.5, -16.8, 0, 'smoke'],
  [18, -27.7, 0, 'smoke'],
  [11, -11, 0, 'flash'],
  [11, -14.5, UP, 'he'],
  [6, 19.6, 0, 'smoke'],
  [18, 11.5, 0, 'flash'],
  [6, 7, LOW, 'flash'],
  [19.6, 27, LOW, 'he'],
];

/** Where the roof rifle and the gallery smoke go once their floors are gone. */
const AFTER_BOMB = {
  awp: [0, -9.2, LOW] as const,
  smoke: [0, -18.6, 0] as const,
};

/** The house, its balcony, garden rooms and cellar: nobody in here survives the bomb. */
const HOUSE: Region[] = [
  { minX: -13.3, maxX: 13.3, minY: 1.4, maxY: 40, minZ: -22.3, maxZ: -4 },
  { minX: -15.4, maxX: 15.4, minY: 1.4, maxY: 6, minZ: -12.6, maxZ: -8 },
  { minX: -7.3, maxX: 7.3, minY: UP + LIFT - 1.2, maxY: 40, minZ: -4.1, maxZ: -0.4 },
  { minX: -11, maxX: 11, minY: -1, maxY: 1.4, minZ: -17.2, maxZ: -4.5 },
];

/** Things still burning after the bomb: x, z, floor. */
export const FIRE_RADIUS = 0.85;
const FIRES: [number, number, number][] = [
  [-8.2, -10.9, 0], [9.6, -9.6, 0], [-1.6, 3.1, 0], [10.9, 3.6, 0],
  [-15.3, -8.6, 0], [15.6, -9.4, 0], [8.4, -24, 0], [-8.6, -24.4, 0],
];
const around = (x: number, z: number, y: number, r: number): Region =>
  ({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r, minY: y + LIFT - 0.5, maxY: y + LIFT + 1.2 });

/** Surface of the pool at the party, and of what is left of it after the wave falls back. */
const POOL_FULL = -0.3;
const POOL_LEFT = LOW + 0.55;
/** At the party something down in the cellar holds the water back at the tunnel mouth. */
const water = (r: Rect, stage: Stage): Water =>
  ({ minX: r[0], maxX: r[1], minZ: r[2], maxZ: r[3], minY: -1, maxY: LIFT + (stage === 0 ? POOL_FULL : POOL_LEFT), deep: stage === 0 });
/** Deep water, for the bots: everything but the top of the pool stair. */
const DEEP: Region[] = ([[POOL[0], POOL[1], POOL[2] - 0.5, 12.4], [TUNNEL[0] - 0.3, TUNNEL[1] + 0.3, TUNNEL[2] - 0.3, TUNNEL[3] + 1], GRATE, mx(GRATE)] as Rect[])
  .map((r) => ({ minX: r[0], maxX: r[1], minZ: r[2], maxZ: r[3], minY: -1, maxY: LIFT - 0.9 }));

export function buildLongSecond(stageNo = 0): MapDef {
  const stage = stageNo as Stage;
  const frozen = stage > 0;
  const solids = mansionBoxes(stage).map(toSolid);
  for (const s of solids) if (s.name === 'chandelier') setSunk(s, true);
  const pickups: WeaponPickupDef[] = [
    ...PICKUPS.map(([x, z, y, weapon, label], i) => {
      const [px, pz, py] = frozen && i === 0 ? AFTER_BOMB.awp : [x, z, y];
      return { x: spreadX(px), z: spreadZ(pz), y: py + LIFT, weapon, label };
    }),
    ...PAIRED_PICKUPS.flatMap(([x, z0, y, weapon, label]) => {
      // Crater rubble lands on one of the cellar guns.
      const z = frozen && y === LOW && z0 === -7 ? -6.2 : z0;
      return [-x, x].map((px) => ({ x: spreadX(px), z: spreadZ(z), y: y + LIFT, weapon, label }));
    }),
    ...LANE_PICKUPS.flatMap(([x, z, y, weapon, label]) => [-x, x].map((px) => ({ x: px, z, y: y + LIFT, weapon, label }))),
  ];
  const grenadePickups: GrenadePickupDef[] = [
    ...GRENADES.map(([x, z, y, kind]) => {
      const [px, pz, py] = frozen && kind === 'smoke' ? AFTER_BOMB.smoke : [x, z, y];
      return { x: spreadX(px), z: spreadZ(pz), y: py + LIFT, kind };
    }),
    ...PAIRED_GRENADES.flatMap(([x, z, y, kind]) => [-x, x].map((px) => ({ x: spreadX(px), z: spreadZ(z), y: y + LIFT, kind }))),
    ...LANE_GRENADES.flatMap(([x, z, y, kind]) => [-x, x].map((px) => ({ x: px, z, y: y + LIFT, kind }))),
  ];
  return {
    id: 'long-second',
    stage,
    lastStage: 4,
    danger: frozen ? [] : HOUSE,
    wet: stage === 1 || stage === 2 ? [] : [water(POOL, stage), water(TUNNEL, stage)],
    lively: true,
    noGo: stage === 0 ? [...DEEP, around(CHANDELIER.x, CHANDELIER.z, 0, 1.3)] : FIRES.map(([x, z, y]) => around(x, z, y, FIRE_RADIUS + 0.35)),
    fires: frozen ? FIRES.map(([x, z, y]) => ({ x, y: y + LIFT, z })) : [],
    hotspot: frozen ? { x: 0, y: LOW + LIFT, z: -11, name: 'Time machine' } : { x: 0, y: UP + LIFT, z: -2, name: 'Balcony' },
    outdoor: true,
    solids,
    stoneSolids: solids.filter((s) => s.kind === 'stone'),
    brickSolids: solids.filter((s) => s.kind === 'brick'),
    ctSpawns: CT,
    tSpawns: T,
    openSpawns: OPEN,
    pickups,
    grenadePickups,
    torches: [],
    waypoints: null,
    ceiling: 400,
    clamp: { minX: -EAST + 0.5, maxX: EAST - 0.5, minZ: NORTH + 0.5, maxZ: SHORE - 0.5 },
    levels: [
      { from: LOW + LIFT, floor: LOW + LIFT, name: 'BEACH' },
      { from: LIFT - 1.2, floor: LIFT, name: 'GARDEN' },
      { from: UP + LIFT - 1.2, floor: UP + LIFT, name: 'UPSTAIRS' },
      { from: ROOF + LIFT - 1.2, floor: ROOF + LIFT, name: 'ROOF' },
    ],
    meta: {
      name: 'The Long Second',
      designation: 'The Long Second',
      width: EAST * 2,
      depth: SHORE - NORTH,
      bounds: { minX: -EAST, maxX: EAST, minZ: NORTH, maxZ: SHORE },
    },
  };
}
