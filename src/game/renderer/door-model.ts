/**
 * One leaf of a panelled mansion door: stiles and rails, raised panels with
 * mouldings, grain, and its brass (levers, keyholes, hinges, kick plate).
 * Built along +x from the hinge, standing on y = 0, thickness across z.
 */
import * as THREE from '../three';
import { merged } from './bomb-visuals';

type Part = [THREE.BufferGeometry, number];

const WOOD = 0x6b3f22;
const RAIL = 0x74472a;
const FIELD = 0x5a321b;
const PANEL = 0x7d4c2b;
const MOULD = 0x472611;
const GRAIN = 0x4c2914;
const BRASS = 0xc99a3f;
const BRIGHT = 0xe6bc62;
const SHADOW = 0x241609;

const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

/** A box whose face at `front` is drawn in by `bevel`, so its sides catch the light. */
function raised(x0: number, x1: number, y0: number, y1: number, back: number, front: number, bevel: number): THREE.BufferGeometry {
  const g = box(x0, x1, y0, y1, Math.min(back, front), Math.max(back, front));
  const p = g.attributes.position;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(p.getZ(i) - front) > 1e-5) continue;
    const x = p.getX(i);
    const y = p.getY(i);
    p.setXY(i, x - Math.sign(x - cx) * bevel, y - Math.sign(y - cy) * bevel);
  }
  g.computeVertexNormals();
  return g;
}

const disc = (r: number, deep: number, x: number, y: number, z: number, segs = 16): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(r, r, deep, segs).rotateX(Math.PI / 2).translate(x, y, z);

export function doorLeaf(w: number, h: number): { wood: THREE.BufferGeometry; brass: THREE.BufferGeometry } {
  const wood: Part[] = [[box(0.005, w - 0.005, 0.015, h - 0.015, -0.022, 0.022), FIELD]];
  const brass: Part[] = [];
  const stile = Math.min(0.12, w * 0.14);
  const openings: [number, number][] = [[0.24, 0.9], [1.1, h * 0.69], [h * 0.69 + 0.11, h - 0.14]];
  for (const [x0, x1] of [[0, stile], [w - stile, w]] as const) wood.push([box(x0, x1, 0.01, h - 0.01, -0.035, 0.035), WOOD]);
  for (const [y0, y1] of [[0.01, 0.24], [0.9, 1.1], [h * 0.69, h * 0.69 + 0.11], [h - 0.14, h - 0.01]] as const) {
    wood.push([box(stile, w - stile, y0, y1, -0.035, 0.035), RAIL]);
  }
  for (const side of [-1, 1]) {
    for (const [y0, y1] of openings) {
      const x0 = stile;
      const x1 = w - stile;
      // The moulding round the opening, then the raised panel inside it.
      for (const [a, b, c, d] of [[x0, x1, y0, y0 + 0.032], [x0, x1, y1 - 0.032, y1], [x0, x0 + 0.032, y0 + 0.032, y1 - 0.032], [x1 - 0.032, x1, y0 + 0.032, y1 - 0.032]] as const) {
        wood.push([raised(a, b, c, d, side * 0.022, side * 0.042, 0.009), MOULD]);
      }
      wood.push([raised(x0 + 0.065, x1 - 0.065, y0 + 0.065, y1 - 0.065, side * 0.022, side * 0.036, 0.024), PANEL]);
      // Grain: long thin streaks down the panel.
      const span = x1 - x0 - 0.2;
      for (let i = 0; i < 9; i++) {
        const x = x0 + 0.1 + span * ((i * 0.618) % 1);
        const from = y0 + 0.1 + (y1 - y0 - 0.2) * ((i * 0.37) % 0.5);
        const to = from + (y1 - y0 - 0.2) * (0.25 + ((i * 0.23) % 0.25));
        wood.push([box(x, x + 0.004 + (i % 3) * 0.002, from, to, side * 0.036 - 0.0006, side * 0.036 + 0.0006), GRAIN]);
      }
    }
    // Lever on a long back plate, with its keyhole.
    const lx = w - 0.075;
    const face = side * 0.035;
    brass.push([raised(lx - 0.033, lx + 0.033, 0.88, 1.13, face, face + side * 0.012, 0.007), BRASS]);
    brass.push([disc(0.024, 0.02, lx, 1.05, face + side * 0.016), BRIGHT]);
    brass.push([disc(0.01, 0.05, lx, 1.05, face + side * 0.035, 10), BRASS]);
    brass.push([new THREE.CylinderGeometry(0.009, 0.012, 0.11, 10).rotateZ(Math.PI / 2).translate(lx - 0.05, 1.05, face + side * 0.058), BRIGHT]);
    brass.push([new THREE.SphereGeometry(0.014, 10, 8).translate(lx - 0.108, 1.05, face + side * 0.058), BRIGHT]);
    brass.push([new THREE.SphereGeometry(0.012, 10, 8).translate(lx + 0.004, 1.05, face + side * 0.058), BRASS]);
    brass.push([disc(0.0075, 0.003, lx, 0.945, face + side * 0.0135, 10), SHADOW]);
    brass.push([box(lx - 0.0035, lx + 0.0035, 0.915, 0.943, face + side * 0.012, face + side * 0.015), SHADOW]);
    // Kick plate and its screws; a finger plate above the handle.
    brass.push([raised(0.06, w - 0.06, 0.045, 0.2, face, face + side * 0.008, 0.008), BRASS]);
    for (const x of [0.085, w - 0.085]) for (const y of [0.07, 0.175]) brass.push([disc(0.007, 0.004, x, y, face + side * 0.01, 8), BRIGHT]);
    brass.push([raised(lx - 0.028, lx + 0.028, 1.19, 1.46, face, face + side * 0.008, 0.006), BRASS]);
    for (const y of [1.21, 1.44]) brass.push([disc(0.006, 0.004, lx, y, face + side * 0.01, 8), BRIGHT]);
    // A small crest on the middle rail of the upper part.
    brass.push([new THREE.CylinderGeometry(0.038, 0.038, 0.008, 4).rotateX(Math.PI / 2).translate(w / 2, h * 0.69 + 0.055, face + side * 0.004), BRIGHT]);
  }
  for (const y of [h * 0.14, h * 0.5, h * 0.86]) {
    brass.push([new THREE.CylinderGeometry(0.024, 0.024, 0.12, 12).translate(0.012, y, 0), BRASS]);
    for (const dy of [-0.04, 0.04]) brass.push([new THREE.CylinderGeometry(0.027, 0.027, 0.008, 12).translate(0.012, y + dy, 0), SHADOW]);
    for (const dy of [-0.072, 0.072]) brass.push([new THREE.SphereGeometry(0.018, 8, 6).translate(0.012, y + dy, 0), BRIGHT]);
  }
  return { wood: merged(wood), brass: merged(brass) };
}
