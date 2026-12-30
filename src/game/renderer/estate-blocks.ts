/**
 * Turns the outdoor map's collision boxes into drawn surfaces: which texture
 * each face wears, what tint, and which of its edges are real corners.
 */
import * as THREE from '../three';
import { solidsNear } from '../map/solid-grid';
import { OUT_NORTH } from '../map/spread';
import type { AABB } from '../types';
import { SURF, TURNED } from './surfaces';

/** surface number and tint */
type Coat = [surf: number, tint: number];

const WHITE = 0xffffff;
const CREAM = 0xf3e6cd;

/* ------------------------------------------------------------ the ground */

const EAST_CUTS = [8, 11, 13, 17, 19.5, 23.5, 24, 34, 36, 51];
const GROUND_CUTS_X = [...EAST_CUTS.map((x) => -x).reverse(), ...EAST_CUTS];
/** Middle of the wall between the forecourt and the coast road. */
const ROAD_EDGE = -26.25 - OUT_NORTH;
/** The forecourt is paved from here to the road, right across the map. */
const DRIVE_EDGE = -42;
const GROUND_CUTS_Z = [ROAD_EDGE, DRIVE_EDGE, -41, -32, -22, -14, -11.5, -4.25, -2, 2, 6, 13, 15.5, 29.5];

export function groundKind(x: number, z: number): 'lawn' | 'wild' | 'none' {
  const c = groundCoat(x, z)[0];
  return c === SURF.lawn ? 'lawn' : c === SURF.path ? 'wild' : 'none';
}

export function groundFooting(x: number, z: number) {
  const coat = groundCoat(x, z)[0];
  if (coat === SURF.decking) return 'stepWood';
  if (coat === SURF.lawn) return 'stepGrass';
  if (coat === SURF.path) return 'stepGravel';
  return 'stepStone';
}

function groundCoat(x: number, z: number): Coat {
  const ax = Math.abs(x);
  if (z < ROAD_EDGE) return [SURF.asphalt, WHITE];
  if (z > 29.5) return [SURF.path, WHITE];
  if (z < DRIVE_EDGE) return [SURF.paving, 0xe2d5bd];
  if (ax > 51 && z > -11.5 && z < 2) return [SURF.decking, WHITE];
  // Coach houses and guest cottages; the avenues that link the lanes; the drive; the bandstand.
  if (ax > 24 && ((ax < 36 && z > -14 && z < -2) || (ax < 34 && z > -41 && z < -32))) return [SURF.decking, 0xf0e2cc];
  if (ax > 19.5 && ax < 23.5) return [SURF.paving, 0xeadfcb];
  if (ax < 19.5 && z < -22) return [SURF.paving, 0xe2d5bd];
  if (ax < 8 && z > 15.5) return [SURF.paving, WHITE];
  if (ax > 11 && ax < 17 && z > 6 && z < 13) return [SURF.paving, 0xe8dfd0];
  if (ax < 13 && z < -4.25) return [SURF.marble, 0xf4ecdd];
  return ax < 13 && z < 15.5 ? [SURF.paving, WHITE] : [SURF.lawn, WHITE];
}

export function splitGround(b: AABB): AABB[] {
  const cuts = (lo: number, hi: number, at: number[]): number[] => [lo, ...at.filter((v) => v > lo && v < hi), hi];
  const xs = cuts(b.minX, b.maxX, GROUND_CUTS_X);
  const zs = cuts(b.minZ, b.maxZ, GROUND_CUTS_Z);
  const out: AABB[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) out.push({ ...b, minX: xs[i], maxX: xs[i + 1], minZ: zs[j], maxZ: zs[j + 1] });
  }
  return out;
}

/* ---------------------------------------------------------- built things */

/** top, sides */
const BUILT: Record<string, [Coat, Coat]> = {
  rock: [[SURF.rock, WHITE], [SURF.rock, WHITE]],
  edge: [[SURF.ashlar, 0xe9dcc4], [SURF.ashlar, 0xe9dcc4]],
  landing: [[SURF.paving, WHITE], [SURF.rock, WHITE]],
  stair: [[SURF.marble, 0xeadcc2], [SURF.marble, 0xdccdb0]],
  'garage door': [[SURF.timber, 0x8fa3ad], [SURF.timber, 0x8fa3ad]],
  floor: [[SURF.decking, 0xffe9cf], [SURF.marble, CREAM]],
  balcony: [[SURF.paving, WHITE], [SURF.marble, CREAM]],
  'roof walk': [[SURF.paving, 0xe4ddd2], [SURF.marble, CREAM]],
  'high roof': [[SURF.rooftile, WHITE], [SURF.ashlar, 0xf0e4cc]],
  'lodge roof': [[SURF.rooftile, WHITE], [SURF.marble, CREAM]],
  parapet: [[SURF.marble, CREAM], [SURF.ashlar, WHITE]],
  'clock tower': [[SURF.rooftile, WHITE], [SURF.ashlar, 0xf0e4cc]],
  'dome rim': [[SURF.marble, CREAM], [SURF.marble, CREAM]],
  'garden wall': [[SURF.marble, CREAM], [SURF.ashlar, 0xf6ead4]],
  'screen wall': [[SURF.marble, CREAM], [SURF.ashlar, 0xf6ead4]],
  'cliff buttress': [[SURF.rock, WHITE], [SURF.rock, WHITE]],
  grate: [[SURF.paint, 0x4a4f55], [SURF.paint, 0x4a4f55]],
  sill: [[SURF.marble, CREAM], [SURF.ashlar, WHITE]],
  'hanging slab': [[SURF.paving, WHITE], [SURF.concrete, 0xe0d4c0]],
  'time machine': [[SURF.paint, 0x37c2b4], [SURF.paint, 0x37c2b4]],
  'sports car': [[SURF.paint, 0xb8301f], [SURF.paint, 0xb8301f]],
};
const CEILING: Coat = [SURF.stucco, 0xf2ead9];

/** Wrecks wear one bold colour each, so players can call them out. */
const PAINTED: [RegExp, number][] = [
  [/fireworks truck/i, 0xc23b2a], [/tour bus/i, 0x2f6fae], [/saloon/i, 0x3a3632], [/taxi/i, 0xe0a91f],
  [/pickup/i, 0x5f7f4a], [/cement mixer/i, 0xd77a2c], [/catering van/i, 0xe9e2d2], [/golf buggy/i, 0xdfe7ea],
  [/generator/i, 0xd0a02c], [/horse trailer/i, 0x8a4038], [/vintage car/i, 0x2c5d54], [/tractor/i, 0x3c7a3a],
  [/ice-cream/i, 0xf0b8c0], [/flatbed/i, 0x3f6f8f], [/speedboat/i, 0xe8e6e0], [/bins/i, 0x3d5446],
  [/billboards/i, 0xb59a62], [/lamp post/i, 0x3d4043],
];
/** The body colour of a named wreck. */
export const paintOf = (name: string): number => PAINTED.find(([re]) => re.test(name))?.[1] ?? WHITE;
const STONEY = /barrier|rockslide|boulder|plinth|planter|stone|rubble|lions|columns|piers|chimney|roof/i;

/** Stable small brightness shift so neighbouring props do not blend together. */
function shade(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return 0.84 + ((h % 100) / 100) * 0.2;
}

function coatOf(b: AABB, top: boolean): Coat {
  const name = b.name ?? '';
  if (name === 'ground') return top ? groundCoat((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2) : [SURF.marble, CREAM];
  const built = BUILT[name];
  if (built) return built[top ? 0 : 1];
  if (b.kind === 'stone') return b.mat === 'plaster' ? [SURF.stucco, WHITE] : [SURF.ashlar, WHITE];
  if (b.mat === 'soft') return [SURF.leaves, WHITE];
  for (const [re, hex] of PAINTED) if (re.test(name)) return [SURF.paint, hex];
  if (/pergola/i.test(name)) return [top ? SURF.marble : SURF.ashlar, CREAM];
  if (/palm/i.test(name)) return [SURF.timber + TURNED, 0xc0a080];
  if (/boulder|rockslide|rubble/i.test(name)) return [SURF.rock, WHITE];
  if (STONEY.test(name)) return [SURF.concrete, 0xffefd6];
  const g = Math.round(255 * shade(name));
  if (b.mat === 'hard') return [SURF.concrete, (g << 16) | (g << 8) | g];
  return [SURF.timber, (g << 16) | (Math.round(g * 0.78) << 8) | Math.round(g * 0.55)];
}

const AVERAGE = [
  0xcbb795, 0xe6dbc7, 0xc3ae8b, 0x4fb0bd, 0x557f2f, 0x8d6c49, 0xa85d3e, 0xa59478, 0x4a4c51,
  0xd4bd8a, 0xe8e3da, 0xae9669, 0xf2f2f2, 0xe2e2e2, 0xb5a190, 0x35521f, 0x96928a,
].map((h) => new THREE.Color(h));

/** Average colour of a box, for the light it bounces. */
export function boxAlbedo(b: AABB): THREE.Color {
  const [surf, tint] = coatOf(b, (b.maxY - b.minY) < Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5);
  return new THREE.Color(tint).multiply(AVERAGE[surf % 32]);
}

/* -------------------------------------------------------------- geometry */

/** Far from any edge: no wear and no rounding. */
export const FLAT = 9;

interface Side {
  /** axis of the normal, then the two axes the texture runs along */
  n: 0 | 1 | 2;
  s: 1 | -1;
  u: 0 | 1 | 2;
  v: 0 | 1 | 2;
}
const SIDES: Side[] = [
  { n: 0, s: 1, u: 2, v: 1 }, { n: 0, s: -1, u: 2, v: 1 },
  { n: 1, s: 1, u: 0, v: 2 }, { n: 1, s: -1, u: 0, v: 2 },
  { n: 2, s: 1, u: 0, v: 1 }, { n: 2, s: -1, u: 0, v: 1 },
];

/** The boxes as one mesh. */
export function blocksGeometry(boxes: AABB[], solids: AABB[], glass = false): THREE.BufferGeometry {
  const steps = blocksSteps(boxes, solids, glass);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** The same, a few boxes at a time, for building while somebody is playing. */
export function* blocksSteps(boxes: AABB[], solids: AABB[], glass = false): Generator<undefined, THREE.BufferGeometry> {
  const vertsIn = boxes.length * 24;
  const position = new Float32Array(vertsIn * 3);
  const normal = new Float32Array(vertsIn * 3);
  const color = new Float32Array(vertsIn * 3);
  const surf = new Float32Array(vertsIn);
  const edge = new Float32Array(vertsIn * 4);
  const index: number[] = [];
  const c = new THREE.Color();
  let k = 0;
  const lo = [0, 0, 0];
  const hi = [0, 0, 0];
  const p = [0, 0, 0];
  const filled = (skip: AABB): boolean => {
    for (const o of solidsNear(solids, p[0], p[2])) {
      if (o === skip || o.mat === 'glass') continue;
      if (p[0] > o.minX && p[0] < o.maxX && p[1] > o.minY && p[1] < o.maxY && p[2] > o.minZ && p[2] < o.maxZ) return true;
    }
    return false;
  };
  let made = 0;
  for (const b of boxes) {
    if (++made % 12 === 0) yield;
    lo[0] = b.minX; lo[1] = b.minY; lo[2] = b.minZ;
    hi[0] = b.maxX; hi[1] = b.maxY; hi[2] = b.maxZ;
    for (const f of SIDES) {
      const face = f.s > 0 ? hi[f.n] : lo[f.n];
      const du = hi[f.u] - lo[f.u];
      const dv = hi[f.v] - lo[f.v];
      // Under the ground or tight against a neighbour: nobody will ever see it.
      let hidden = true;
      for (let t = 0; t < 9 && hidden; t++) {
        p[f.n] = face + f.s * 0.02;
        p[f.u] = lo[f.u] + du * [0.02, 0.5, 0.98][t % 3];
        p[f.v] = lo[f.v] + dv * [0.02, 0.5, 0.98][Math.floor(t / 3)];
        hidden = p[1] < 0 || filled(b);
      }
      if (hidden) continue;
      // A corner is real only if the surface does not simply carry on next door.
      const real = (axis: number, at: number, out: number, along: number): boolean => {
        for (const t of [0.15, 0.5, 0.85]) {
          p[axis] = at + out * 0.02;
          p[along] = lo[along] + (hi[along] - lo[along]) * t;
          p[f.n] = face - f.s * 0.03;
          const flush = filled(b);
          p[f.n] = face + f.s * 0.03;
          if (!flush && !filled(b)) return true;
        }
        return false;
      };
      const open = [real(f.u, lo[f.u], -1, f.v), real(f.v, lo[f.v], -1, f.u), real(f.u, hi[f.u], 1, f.v), real(f.v, hi[f.v], 1, f.u)];
      // The shader's texture runs down walls, so top and bottom swap there.
      const flip = f.v === 1;
      const [coat, tint] = glass ? [SURF.paint, 0xa9d8e8] : f.n === 1 && f.s < 0 ? CEILING : coatOf(b, f.n === 1);
      c.setHex(tint);
      const first = k;
      for (let q = 0; q < 4; q++) {
        const a = q & 1;
        const d = q >> 1;
        p[f.n] = face;
        p[f.u] = a ? hi[f.u] : lo[f.u];
        p[f.v] = d ? hi[f.v] : lo[f.v];
        position.set(p, k * 3);
        normal[k * 3 + f.n] = f.s;
        c.toArray(color, k * 3);
        surf[k] = coat;
        const left = open[0] ? (a ? du : 0) : FLAT;
        const right = open[2] ? (a ? 0 : du) : FLAT;
        const low = open[1] ? (d ? dv : 0) : FLAT;
        const high = open[3] ? (d ? 0 : dv) : FLAT;
        edge.set(flip ? [left, high, right, low] : [left, low, right, high], k * 4);
        k++;
      }
      // Winding depends on which way u, v and the normal turn.
      const right = (f.u + 1) % 3 === f.v ? f.s > 0 : f.s < 0;
      if (right) index.push(first, first + 1, first + 3, first, first + 3, first + 2);
      else index.push(first, first + 3, first + 1, first, first + 2, first + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position.subarray(0, k * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal.subarray(0, k * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(color.subarray(0, k * 3), 3));
  g.setAttribute('aSurf', new THREE.BufferAttribute(surf.subarray(0, k), 1));
  g.setAttribute('aEdge', new THREE.BufferAttribute(edge.subarray(0, k * 4), 4));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}
