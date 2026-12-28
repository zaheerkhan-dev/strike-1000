/**
 * Headwear and rucksacks made in code: hoods, caps, beanies, bucket hats,
 * bandanas and plain hair, so people differ in outline as well as colour.
 *
 * Built in the operator's bind pose (metres, facing -z) and skinned to the same
 * skeleton as every other outfit piece.
 */
import * as THREE from '../three';
import type { Headwear } from './character-catalog';

type Weights = [bone: string, share: number][];
type Shape = { pos: number[]; uv: number[]; idx: number[]; bones: Weights[] };

const empty = (): Shape => ({ pos: [], uv: [], idx: [], bones: [] });

/** A sheet of points, `cols` by `rows`, joined into quads. */
function sheet(s: Shape, cols: number, rows: number, at: (u: number, v: number) => [number, number, number], weigh: (u: number, v: number) => Weights, wrap = false): void {
  const base = s.pos.length / 3;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const v = j / rows;
      s.pos.push(...at(u, v));
      s.uv.push(u * 6, v * 4);
      s.bones.push(weigh(u, v));
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = base + j * (cols + 1) + i;
      const b = wrap && i === cols - 1 ? base + j * (cols + 1) : a + 1;
      const c = a + cols + 1;
      const d = b + cols + 1;
      s.idx.push(a, b, c, b, d, c);
    }
  }
}

const HEAD: Weights = [['Head', 1]];
const BACK: Weights = [['Spine2', 1]];
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function hood(): Shape {
  const s = empty();
  const cz = -0.05;
  /** Angle runs round the back from one side of the face to the other; 0 is straight ahead. */
  const point = (u: number, v: number, grow: number): [number, number, number] => {
    const y = 1.435 + v * 0.375;
    // Open at the face, closing over the brow.
    const gap = 0.98 * (1 - smooth(0.74, 0.93, v)) + 0.02;
    const a = gap + u * (Math.PI * 2 - gap * 2);
    const crown = Math.sqrt(Math.max(0, 1 - Math.max(0, (v - 0.55) / 0.45) ** 2.6));
    const flare = 1 + 0.42 * (1 - smooth(0, 0.3, v));
    const folds = 1 + 0.025 * Math.sin(a * 7 + v * 9) * (1 - v) + 0.012 * Math.sin(a * 13 - v * 17);
    const rx = (0.121 + grow) * crown * flare * folds;
    const rz = (0.142 + grow) * crown * flare * folds;
    // A soft point at the back of the crown.
    const tail = 0.03 * smooth(0.5, 0.85, v) * Math.max(0, -Math.cos(a));
    return [Math.sin(a) * rx, y, cz - Math.cos(a) * rz + tail];
  };
  const weigh = (_u: number, v: number): Weights => {
    const k = smooth(0.05, 0.42, v);
    return [['Head', k], ['Neck', (1 - k) * 0.6], ['Spine2', (1 - k) * 0.4]];
  };
  sheet(s, 44, 22, (u, v) => point(u, v, 0), weigh);
  sheet(s, 44, 22, (u, v) => point(1 - u, v, -0.007), weigh);
  // The stitched hem round the face.
  for (const side of [0, 1]) {
    sheet(s, 7, 20, (u, v) => {
      const p = point(side, v * 0.97, 0);
      const a = u * Math.PI * 2;
      return [p[0] + Math.cos(a) * 0.008, p[1], p[2] + Math.sin(a) * 0.008];
    }, (_u, v) => weigh(0, v));
  }
  // The collar it is sewn to, rucked up round the neck.
  sheet(s, 36, 8, (u, v) => {
    const a = u * Math.PI * 2;
    const b = v * Math.PI * 2;
    const r = 0.034 + 0.007 * Math.sin(a * 5 + 1);
    const R = 1 + (Math.cos(b) * r) / 0.15;
    return [Math.sin(a) * 0.148 * R, 1.452 + Math.sin(b) * r * 0.85 + 0.012 * Math.cos(a), cz - Math.cos(a) * 0.15 * R];
  }, () => [['Neck', 0.45], ['Spine2', 0.55]]);
  return s;
}

/** Middle of the skull, and how far cloth sits off it. */
const SKULL = { z: -0.055, x: 0.098, d: 0.114 };

/** A dome over the head. `low` is how far down it comes at each angle; 0 is the forehead. */
function dome(s: Shape, low: (a: number) => number, top: number, grow: number, lump: (a: number, v: number) => number = () => 0): void {
  const point = (u: number, v: number, inset: number): [number, number, number] => {
    const a = u * Math.PI * 2;
    const lift = (v * Math.PI) / 2;
    const y0 = low(a);
    const r = Math.cos(lift) ** 0.62;
    const k = grow - inset + lump(a, v);
    return [Math.sin(a) * (SKULL.x + k) * r, y0 + (top - y0) * Math.sin(lift) + k * 0.3, SKULL.z - Math.cos(a) * (SKULL.d + k) * r];
  };
  sheet(s, 40, 14, (u, v) => point(u, v, 0), () => HEAD);
  sheet(s, 40, 3, (u, v) => point(1 - u, v * 0.3, 0.006), () => HEAD);
}

/** A band round the head, rounded at top and bottom. */
function headband(s: Shape, y: number, h: number, grow: number, thick: number, dip: (a: number) => number = () => 0): void {
  sheet(s, 40, 10, (u, v) => {
    const a = u * Math.PI * 2;
    const b = v * Math.PI * 2;
    const k = grow + Math.cos(b) * thick;
    return [Math.sin(a) * (SKULL.x + k), y + dip(a) + (Math.sin(b) * h) / 2, SKULL.z - Math.cos(a) * (SKULL.d + k)];
  }, () => HEAD);
}

function cap(): Shape {
  const s = empty();
  // Six panels, a button on top, and a peak bent over the brow.
  dome(s, (a) => 1.712 - 0.012 * (1 - Math.cos(a)) * 0.5, 1.806, 0.004, (a, v) => 0.0018 * Math.abs(Math.sin(a * 3)) * (1 - v));
  headband(s, 1.712, 0.022, 0.005, 0.0025, (a) => -0.006 * (1 - Math.cos(a)));
  pillow(s, 0, 1.81, SKULL.z, 0.014, 0.008, 0.014, HEAD, 0.8);
  for (const under of [0, 1]) {
    sheet(s, 22, 8, (u, v) => {
      const a = (under ? 0.5 - u : u - 0.5) * 2.1;
      const out = v * 0.076 * Math.cos(a * 0.78);
      const x = Math.sin(a) * (SKULL.x + 0.004) + Math.sin(a) * out * 0.25;
      return [x, 1.714 - 0.022 * v - 0.034 * (x / 0.1) ** 2 * (0.4 + v * 0.6) - under * 0.004, SKULL.z - Math.cos(a) * (SKULL.d + 0.004) - out];
    }, () => HEAD);
  }
  return s;
}

function beanie(): Shape {
  const s = empty();
  // Ribbed knit, slouching a little at the back, with a turned up cuff.
  dome(s, () => 1.71, 1.822, 0.006, (a, v) => 0.0016 * Math.sin(a * 44) + 0.012 * Math.max(0, -Math.cos(a)) * Math.sin(v * Math.PI));
  headband(s, 1.712, 0.044, 0.01, 0.0055, (a) => -0.012 * (1 - Math.cos(a)));
  return s;
}

function bucket(): Shape {
  const s = empty();
  dome(s, () => 1.715, 1.812, 0.006);
  for (const under of [0, 1]) {
    sheet(s, 44, 6, (u, v) => {
      const a = (under ? 1 - u : u) * Math.PI * 2;
      const k = 0.006 + v * 0.052 + 0.003 * Math.sin(a * 5 + 1) * v;
      return [Math.sin(a) * (SKULL.x + k), 1.722 - 0.034 * v - under * 0.003 + 0.004 * Math.sin(a * 3) * v, SKULL.z - Math.cos(a) * (SKULL.d + k)];
    }, () => HEAD);
  }
  headband(s, 1.724, 0.014, 0.007, 0.0025);
  return s;
}

/** Tied over the nose and mouth, a point hanging down the chest, knotted behind; and one round the head. */
function bandana(): Shape {
  const s = empty();
  for (const inside of [0, 1]) {
    sheet(s, 40, 10, (u, v) => {
      const a = (inside ? 0.5 - u : u - 0.5) * Math.PI * 2;
      const front = Math.max(0, Math.cos(a));
      const y0 = 1.592 - 0.125 * front ** 5;
      const y1 = 1.612 + 0.034 * front ** 1.5;
      const y = y0 + (y1 - y0) * v;
      // Out over the nose, in under the chin.
      const nose = 0.012 * front ** 8 * smooth(0.6, 1, v);
      const chin = 0.03 * front * smooth(0.55, 0, v);
      const fold = 0.003 * Math.sin(v * 22 + a * 3);
      const k = nose - chin + fold - inside * 0.004 - 0.006;
      return [Math.sin(a) * (SKULL.x + k), y, SKULL.z - Math.cos(a) * (SKULL.d + k)];
    }, () => HEAD);
  }
  pillow(s, 0, 1.6, SKULL.z + SKULL.d + 0.008, 0.036, 0.024, 0.02, HEAD, 0.6);
  dome(s, (a) => 1.728 - 0.022 * (1 - Math.cos(a)), 1.796, 0.001);
  pillow(s, 0, 1.688, SKULL.z + SKULL.d + 0.004, 0.032, 0.022, 0.02, HEAD, 0.6);
  for (const side of [-1, 1]) pillow(s, side * 0.014, 1.65, SKULL.z + SKULL.d + 0.012, 0.016, 0.062, 0.006, HEAD, 0.6);
  return s;
}

function hair(): Shape {
  const s = empty();
  const line = (a: number): number => {
    const c = Math.cos(a);
    // High over the brow, round the ears, down to the collar behind.
    return c > 0 ? 1.742 - 0.05 * (1 - c) : 1.692 - 0.085 * smooth(0, 0.9, -c);
  };
  for (let layer = 0; layer < 3; layer++) {
    dome(s, (a) => line(a) + layer * 0.006, 1.783 + layer * 0.005, -0.003 + layer * 0.0035, (a, v) => 0.004 * Math.sin(a * 31 + layer * 2 + v * 9) * Math.sin(v * 17 + a * 5) + 0.006 * Math.max(0, Math.cos(a)) * v);
  }
  return s;
}

const HEADWEAR: Record<Headwear, () => Shape> = { hood, cap, beanie, bucket, bandana, hair };

/** A box with rounded corners, squashed out of a sphere. */
function pillow(s: Shape, x: number, y: number, z: number, w: number, h: number, d: number, bones: Weights, square = 0.32): void {
  const pull = (v: number): number => Math.sign(v) * Math.abs(v) ** square;
  sheet(s, 28, 16, (u, v) => {
    const a = u * Math.PI * 2;
    const b = (v - 0.5) * Math.PI;
    return [x + (pull(Math.cos(b)) * pull(Math.sin(a)) * w) / 2, y + (pull(Math.sin(b)) * h) / 2, z + (pull(Math.cos(b)) * pull(Math.cos(a)) * d) / 2];
  }, () => bones);
}

function rucksack(): Shape {
  const s = empty();
  pillow(s, 0, 1.265, 0.262, 0.29, 0.39, 0.14, BACK);
  pillow(s, 0, 1.455, 0.262, 0.3, 0.07, 0.16, BACK);
  pillow(s, 0, 1.19, 0.342, 0.2, 0.18, 0.055, BACK);
  for (const side of [-1, 1]) pillow(s, side * 0.158, 1.2, 0.262, 0.05, 0.19, 0.1, BACK);
  // Bedroll on top.
  sheet(s, 14, 20, (u, v) => {
    const a = u * Math.PI * 2;
    const r = 0.052 * (v < 0.03 || v > 0.97 ? 0.05 : 1) * (1 + 0.05 * Math.sin(v * 40));
    return [(v - 0.5) * 0.36, 1.535 + Math.sin(a) * r, 0.262 + Math.cos(a) * r];
  }, () => BACK);
  return s;
}

function strapsAndBuckles(): Shape {
  const s = empty();
  for (const x of [-0.08, 0.08]) {
    pillow(s, x, 1.31, 0.338, 0.022, 0.29, 0.012, BACK);
    pillow(s, x, 1.535, 0.262, 0.024, 0.118, 0.118, BACK, 0.8);
    pillow(s, x, 1.36, 0.348, 0.034, 0.026, 0.012, BACK);
  }
  return s;
}

function weave(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const img = g.createImageData(128, 128);
  for (let i = 0; i < 128 * 128; i++) {
    const x = i % 128;
    const y = i >> 7;
    const thread = ((x >> 1) + (y >> 1)) % 2 ? 10 : -10;
    const v = 208 + thread + Math.sin(x * 0.21 + Math.sin(y * 0.13) * 2) * 9 + (Math.random() - 0.5) * 26;
    img.data.set([v, v, v, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function skinned(s: Shape, joints: readonly string[], material: THREE.Material, name: string): THREE.SkinnedMesh {
  const n = s.pos.length / 3;
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  s.bones.forEach((list, i) => list.forEach(([bone, share], k) => {
    skinIndex[i * 4 + k] = Math.max(0, joints.indexOf(bone));
    skinWeight[i * 4 + k] = share;
  }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uv, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  g.setIndex(s.idx);
  g.computeVertexNormals();
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.name = name;
  return mesh;
}

let cloth: THREE.CanvasTexture | null = null;

/** Mesh groups by name, skinned to the base operator's joints in their own order. */
export function buildRaiderGear(joints: readonly string[], { kind, color, pack }: { kind: Headwear; color: number; pack: number }): Map<string, THREE.SkinnedMesh[]> {
  cloth ??= weave();
  const map = cloth;
  const woven = (hex: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: hex, map, roughness: kind === 'hair' ? 0.62 : 0.93, metalness: 0, side: THREE.DoubleSide });
  const gear = new Map([['Raider_Hood', [skinned(HEADWEAR[kind](), joints, woven(color), 'Raider_Hood')]]]);
  if (pack) {
    const strap = new THREE.MeshStandardMaterial({ color: 0x1c1712, roughness: 0.6, metalness: 0.15, side: THREE.DoubleSide });
    const canvas = new THREE.MeshStandardMaterial({ color: pack, map, roughness: 0.93, side: THREE.DoubleSide });
    gear.set('Raider_Pack', [skinned(rucksack(), joints, canvas, 'Raider_Pack'), skinned(strapsAndBuckles(), joints, strap, 'Raider_Straps')]);
  }
  return gear;
}
