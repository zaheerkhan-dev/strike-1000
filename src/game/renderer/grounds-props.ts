/**
 * Models for the lanes round the mansion, built here instead of in the prop kit:
 * the fountain, trees, lamp posts, hay, crates and beach huts. Each comes out as
 * a `PropMesh`, so it joins the same single draw as every wall and wreck.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';
import type { AABB } from '../types';
import type { PropMesh } from './estate-blocks';
import { GLOWING, SHINY, SURF, TURNED } from './surfaces';

type Part = [geo: THREE.BufferGeometry, surf: number, color: number];

const METAL = SURF.paint + SHINY + TURNED;
const cyl = (top: number, bottom: number, h: number, n = 12, open = false): THREE.BufferGeometry => new THREE.CylinderGeometry(top, bottom, h, n, 1, open).translate(0, h / 2, 0);
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
const lathe = (pts: [number, number][], n = 28): THREE.BufferGeometry => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n);

/** A repeatable random stream, so a tree looks the same every match. */
function rng(seed: number): () => number {
  let n = (Math.abs(Math.floor(seed * 7919)) % 2147483646) + 1;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
}

function fuse(parts: Part[], x: number, y: number, z: number): PropMesh {
  const verts = parts.reduce((n, [g]) => n + g.attributes.position.count, 0);
  const position = new Float32Array(verts * 3);
  const normal = new Float32Array(verts * 3);
  const color = new Float32Array(verts * 3);
  const surf = new Float32Array(verts);
  const index: number[] = [];
  const c = new THREE.Color();
  let at = 0;
  for (const [g, s, hex] of parts) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    c.setHex(hex);
    for (let i = 0; i < p.count; i++) {
      const k = (at + i) * 3;
      position[k] = p.getX(i) + x;
      position[k + 1] = p.getY(i) + y;
      position[k + 2] = p.getZ(i) + z;
      normal[k] = n.getX(i);
      normal[k + 1] = n.getY(i);
      normal[k + 2] = n.getZ(i);
      c.toArray(color, k);
      surf[at + i] = s;
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) index.push(g.index.getX(i) + at);
    else for (let i = 0; i < p.count; i++) index.push(i + at);
    at += p.count;
    g.dispose();
  }
  return { position, normal, color, surf, index: Uint32Array.from(index) };
}

function fountain(): Part[] {
  const stone = 0xefe3cd;
  const out: Part[] = [
    [lathe([[2.75, 0], [2.75, 0.12], [2.6, 0.18], [2.55, 0.52], [2.78, 0.6], [2.78, 0.72], [2.4, 0.72], [2.36, 0.3], [0, 0.3]], 40), SURF.marble, stone],
    [lathe([[0.62, 0.3], [0.62, 0.8], [0.42, 0.95], [0.26, 1.3], [0.34, 1.62], [1.3, 1.78], [1.42, 1.92], [1.3, 1.94], [0.3, 1.8], [0.2, 2.1], [0.16, 2.5], [0.68, 2.62], [0.74, 2.72], [0.62, 2.73], [0.14, 2.66], [0.1, 2.9], [0, 3.05]], 32), SURF.marble, stone],
    [new THREE.CircleGeometry(2.4, 40).rotateX(-Math.PI / 2).translate(0, 0.58, 0), SURF.paint + SHINY, 0x5fb6c4],
    [new THREE.CircleGeometry(1.3, 28).rotateX(-Math.PI / 2).translate(0, 1.9, 0), SURF.paint + SHINY, 0x7cc8d2],
  ];
  // Water falling from bowl to bowl, in thin curved ribbons.
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    out.push([new THREE.CylinderGeometry(0.018, 0.03, 1.3, 5).translate(1.44, 1.25, 0).rotateY(a), SURF.paint + SHINY, 0xc9ecf2]);
    if (i % 2) out.push([new THREE.CylinderGeometry(0.012, 0.02, 0.8, 5).translate(0.76, 2.3, 0).rotateY(a), SURF.paint + SHINY, 0xc9ecf2]);
  }
  return out;
}

function tree(x: number, z: number, lean: boolean): Part[] {
  const r = rng(x * 3.1 + z * 7.7);
  const h = 3.1 + r() * 0.7;
  const bark = 0x9a8064;
  const out: Part[] = [[cyl(0.13, 0.24, h, 9), SURF.timber + TURNED, bark]];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + r();
    out.push([cyl(0.035, 0.1, 1.5, 6).rotateZ(0.75 + r() * 0.35).rotateY(a).translate(0, h - 0.6 + r() * 0.4, 0), SURF.timber + TURNED, bark]);
  }
  const greens = [0xb9d27c, 0x9cc066, 0xcddc8c, 0x86ab58];
  const n = lean ? 6 : 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 * 1.618;
    const out2 = i === 0 ? 0 : 0.7 + r() * 0.9;
    const size = 0.75 + r() * 0.55;
    const g = new THREE.IcosahedronGeometry(size, 1).scale(1, 0.72, 1);
    const p = g.attributes.position as THREE.BufferAttribute;
    // Ragged clumps, not balls.
    for (let v = 0; v < p.count; v++) {
      const k = 0.86 + 0.28 * Math.abs(Math.sin(p.getX(v) * 9.1 + p.getY(v) * 7.3 + p.getZ(v) * 11.7 + i));
      p.setXYZ(v, p.getX(v) * k, p.getY(v) * k, p.getZ(v) * k);
    }
    g.translate(Math.cos(a) * out2, h + 0.35 + r() * 1.1, Math.sin(a) * out2);
    out.push([g, SURF.leaves, greens[i % 4]]);
  }
  return out;
}

function hay(w: number, h: number, d: number): Part[] {
  const out: Part[] = [];
  const rows = Math.max(1, Math.round(h / 0.45));
  const along = Math.max(1, Math.round(w / 1.1));
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < along; i++) {
      const bw = w / along;
      const x = -w / 2 + (i + 0.5) * bw;
      const y = (j * h) / rows;
      out.push([box(bw - 0.03, h / rows - 0.02, d - (j % 2) * 0.06, x, y), SURF.fabric, j % 2 ? 0xe6c878 : 0xd8b762]);
      for (const s of [-0.25, 0.25]) out.push([box(0.02, h / rows, d + 0.01, x + s * bw, y), SURF.fabric, 0x8a5a34]);
    }
  }
  return out;
}

function crates(w: number, h: number, d: number): Part[] {
  const wood = 0xd9ae78;
  const dark = 0x9a7248;
  const out: Part[] = [[box(w - 0.08, h - 0.06, d - 0.08, 0, 0.03), SURF.timber, wood]];
  const storeys = Math.max(1, Math.round(h / 1.2));
  for (let j = 0; j < storeys; j++) {
    const y0 = (j * h) / storeys;
    const hh = h / storeys;
    for (const y of [y0, y0 + hh - 0.1]) {
      for (const s of [-1, 1]) {
        out.push([box(w, 0.1, 0.05, 0, y, (s * (d - 0.05)) / 2), SURF.timber, dark], [box(0.05, 0.1, d, (s * (w - 0.05)) / 2, y), SURF.timber, dark]);
      }
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push([box(0.09, hh, 0.09, (sx * (w - 0.09)) / 2, y0, (sz * (d - 0.09)) / 2), SURF.timber + TURNED, dark]);
    const slope = Math.atan2(hh - 0.2, w - 0.2);
    for (const s of [-1, 1]) out.push([new THREE.BoxGeometry(Math.hypot(hh - 0.2, w - 0.2), 0.09, 0.03).rotateZ(slope * s).translate(0, y0 + hh / 2, (s * (d - 0.05)) / 2), SURF.timber, dark]);
  }
  return out;
}

function hut(w: number, h: number, d: number, stripe: number): Part[] {
  const out: Part[] = [];
  const n = 8;
  const wall = h - 0.5;
  for (let i = 0; i < n; i++) {
    const c = i % 2 ? 0xf4efe2 : stripe;
    const bw = w / n;
    for (const s of [-1, 1]) {
      out.push([box(bw, wall, 0.06, -w / 2 + (i + 0.5) * bw, 0, s * (d / 2 - 0.03)), SURF.timber + TURNED, c]);
      out.push([box(0.06, wall, d / n, s * (w / 2 - 0.03), 0, -d / 2 + ((i + 0.5) * d) / n), SURF.timber + TURNED, c]);
    }
  }
  for (const s of [-1, 1]) out.push([new THREE.BoxGeometry(Math.hypot(w / 2, 0.5) + 0.16, 0.06, d + 0.24).rotateZ(-s * Math.atan2(0.5, w / 2)).translate((s * w) / 4, h - 0.26, 0), SURF.rooftile, 0xe9dccb]);
  const gable = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, 0.48)]);
  out.push([new THREE.ShapeGeometry(gable).translate(0, wall, d / 2 - 0.02), SURF.timber, stripe], [new THREE.ShapeGeometry(gable).rotateY(Math.PI).translate(0, wall, -d / 2 + 0.02), SURF.timber, stripe]);
  out.push([box(0.85, 1.85, 0.05, 0, 0.05, -d / 2 - 0.01), SURF.timber + TURNED, 0xf6f1e6], [new THREE.SphereGeometry(0.04, 8, 6).translate(0.3, 1, -d / 2 - 0.06), METAL, 0xd2a84a]);
  return out;
}

function lampPost(): Part[] {
  const iron = 0x2b2f34;
  const out: Part[] = [
    [lathe([[0.17, 0], [0.17, 0.1], [0.11, 0.16], [0.09, 0.45], [0.055, 0.55], [0.045, 3], [0.09, 3.05], [0.06, 3.1], [0, 3.1]], 12), SURF.paint, iron],
    [cyl(0.17, 0.1, 0.34, 6).translate(0, 3.12, 0), SURF.paint + GLOWING, 0xffdc9a],
    [new THREE.ConeGeometry(0.24, 0.2, 6).translate(0, 3.56, 0), SURF.paint, iron],
  ];
  for (let i = 0; i < 6; i++) out.push([box(0.014, 0.36, 0.014, 0.15, 3.11).rotateY((i * Math.PI) / 3), SURF.paint, iron]);
  return out;
}

/** Lamps down both avenues, round the forecourt and through the vineyard. Slim enough to walk past. */
const LAMPS: [number, number][] = [
  [19, -21.8], [24.2, -17], [19, -8], [24.2, 2.6], [36.6, 3.8], [44.4, -21.8], [6, -28.2], [6, -38.4], [18, -26], [18, -42.8], [24.2, 7], [44.4, 7.6], [6.4, 17.4], [6.4, 27.6], [30.4, 28.6], [40, -46],
];

/** The model for a box of the outer grounds, or null when the kit or the plain box will do. */
export function groundsProp(b: AABB, lean: boolean): PropMesh | 'skip' | null {
  const name = b.name ?? '';
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const d = b.maxZ - b.minZ;
  const x = (b.minX + b.maxX) / 2;
  const z = (b.minZ + b.maxZ) / 2;
  if (name === 'Fountain') return h < 1 ? fuse(fountain(), x, b.minY, z) : 'skip';
  if (name === 'Orchard trees') return fuse(tree(x, z, lean), x, b.minY, z);
  if (name === 'Hay bales') return fuse(hay(w, h, d), x, b.minY, z);
  if (name === 'Beach huts') return fuse(hut(w, h, d, [0x3f8fa8, 0xc8483a, 0xe0a63a, 0x4b8a5a][Math.floor(Math.abs(x)) % 4]), x, b.minY, z);
  if (/^(Wine|Bandstand|Delivery|Beach) crates$|^Cottage table$/.test(name)) return fuse(crates(w, h, d), x, b.minY, z);
  return null;
}

export const groundsLamps = (): PropMesh[] => LAMPS.flatMap(([x, z]) => [fuse(lampPost(), x, LIFT, z), fuse(lampPost(), -x, LIFT, z)]);
