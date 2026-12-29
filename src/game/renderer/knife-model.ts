/**
 * The combat knife, built from sections: a clip-point blade with a fuller, a ground edge and
 * saw teeth on the spine, a steel guard with swept quillons, a chequered handle, and a pommel
 * with a lanyard hole. Nothing is downloaded for it.
 *
 * Metres, guard at the origin, blade along -Z, edge down. The handle must match `RINGS` in
 * scripts/handrig/knife_grip.py, which the hand was closed on.
 */
import * as THREE from '../three';
import type { SkinId } from '../types';
import { VM_SCALE } from '../weapons/weapon-3d-config';
import { KNIFE } from '../weapons/weapon-specs';
import { SKINS } from './skins';
import type { WeaponViewModelRig } from './weapon-models';

type P3 = readonly [number, number, number];

export const KNIFE_TIP: P3 = [0, -0.003, -0.185];
const BUTT = 0.132;

/** Joins matching rings of points. Flat facets unless `smooth`; `close` caps both ends. */
function loft(rings: readonly (readonly P3[])[], { smooth = false, close = true, sides }: { smooth?: boolean; close?: boolean; sides?: readonly number[] } = {}): THREE.BufferGeometry {
  const n = rings[0].length;
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const cross = (p: P3, q: P3, r: P3, out: THREE.Vector3): THREE.Vector3 => {
    a.set(...p);
    b.set(...q).sub(a);
    c.set(...r).sub(a);
    return out.crossVectors(b, c);
  };
  // One normal per point, from the facets around it.
  const around = rings.map((ring, i) =>
    ring.map((_, k) => {
      const up = rings[Math.min(rings.length - 1, i + 1)][k];
      const down = rings[Math.max(0, i - 1)][k];
      const next = ring[(k + 1) % n];
      const last = ring[(k + n - 1) % n];
      const along = new THREE.Vector3(up[0] - down[0], up[1] - down[1], up[2] - down[2]);
      return new THREE.Vector3(next[0] - last[0], next[1] - last[1], next[2] - last[2]).cross(along).normalize();
    }),
  );
  const flat = new THREE.Vector3();
  const put = (p: P3, nn: THREE.Vector3, u: number, v: number): void => {
    pos.push(...p);
    nor.push(nn.x, nn.y, nn.z);
    uv.push(u, v);
  };
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < n; k++) {
      if (sides && !sides.includes(k)) continue;
      const m = (k + 1) % n;
      const p = [rings[i][k], rings[i][m], rings[i + 1][m], rings[i + 1][k]] as const;
      const nn = smooth ? [around[i][k], around[i][m], around[i + 1][m], around[i + 1][k]] : null;
      const uvs = [[k / n, p[0][2]], [(k + 1) / n, p[1][2]], [(k + 1) / n, p[2][2]], [k / n, p[3][2]]] as const;
      for (const tri of [[0, 1, 2], [0, 2, 3]] as const) {
        cross(p[tri[0]], p[tri[1]], p[tri[2]], flat);
        if (flat.lengthSq() < 1e-18) continue;
        flat.normalize();
        for (const q of tri) put(p[q], nn ? nn[q] : flat, uvs[q][0], uvs[q][1]);
      }
    }
  }
  if (close) {
    for (const [ring, turn] of [[rings[0], 1], [rings[rings.length - 1], 0]] as const) {
      const mid: P3 = [0, 1, 2].map((x) => ring.reduce((s, p) => s + p[x], 0) / n) as unknown as P3;
      for (let k = 0; k < n; k++) {
        const m = (k + 1) % n;
        const [p, q] = turn ? [ring[m], ring[k]] : [ring[k], ring[m]];
        cross(mid, p, q, flat);
        if (flat.lengthSq() < 1e-18) continue;
        flat.normalize();
        put(mid, flat, 0, 0);
        put(p, flat, 0, 0);
        put(q, flat, 0, 0);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/* ---------------------------------------------------------------- blade */

const SPINE = 0.0135;
const EDGE = -0.0145;
const CLIP_FROM = -0.112;
const BELLY_FROM = -0.13;
const TIP = KNIFE_TIP[2];
/** Teeth along the spine, between the guard and the clip. */
const SAW = { from: -0.024, pitch: 0.0056, count: 8, depth: 0.0021 };

const spineAt = (z: number): number => {
  const t = Math.max(0, Math.min(1, (CLIP_FROM - z) / (CLIP_FROM - TIP)));
  return SPINE + (KNIFE_TIP[1] - SPINE) * (1 - (1 - t) ** 1.45);
};
const edgeAt = (z: number): number => {
  const t = Math.max(0, Math.min(1, (BELLY_FROM - z) / (BELLY_FROM - TIP)));
  return EDGE + (KNIFE_TIP[1] - 0.0004 - EDGE) * t ** 2.1;
};
const ramp = (from: number, to: number, x: number): number => Math.max(0, Math.min(1, (x - from) / (to - from)));

/** Corners of the blade at `z`, right side from spine to edge, then back up the left. */
function section(z: number, notch: number): P3[] {
  const top = spineAt(z);
  const low = edgeAt(z);
  const h = top - low;
  const thick = 0.0024 - 0.0017 * ramp(-0.1, TIP, z) ** 1.3;
  const groove = 0.0012 * ramp(-0.018, -0.026, z) * (1 - ramp(-0.104, -0.116, z));
  // Unsharpened for a finger's width in front of the guard.
  const edge = z > -0.0135 ? thick : 0.00012;
  const grind = z > -0.0135 ? low + h * 0.1 : low + h * 0.36;
  const right: P3[] = [
    [thick * 0.72, top - notch, z],
    [thick, top - 0.0024 * Math.min(1, h / 0.02) - notch * 0.4, z],
    [thick, top - h * 0.24, z],
    [thick - groove, top - h * 0.29, z],
    [thick - groove, top - h * 0.42, z],
    [thick, top - h * 0.47, z],
    [thick, grind, z],
    [edge, low, z],
  ];
  return [...right, ...right.map(([x, y]): P3 => [-x, y, z]).reverse()];
}

function bladeRings(): P3[][] {
  const at: [z: number, notch: number][] = [[-0.002, 0], [-0.0134, 0], [-0.0136, 0], [-0.018, 0], [-0.0235, 0]];
  for (let i = 0; i < SAW.count; i++) {
    const z = SAW.from - i * SAW.pitch;
    at.push([z, 0], [z - 0.0003, SAW.depth], [z - SAW.pitch + 0.0012, 0]);
  }
  for (const z of [-0.074, -0.09, -0.104, -0.11, -0.116]) at.push([z, 0]);
  for (let i = 1; i <= 13; i++) at.push([-0.116 + (TIP + 0.116) * (i / 13) ** 0.85, 0]);
  return at.map(([z, notch]) => section(z, notch));
}

/* ------------------------------------------------- guard, handle, pommel */

/** z, half width, half height, centre height. */
const HANDLE: readonly (readonly [number, number, number, number])[] = [
  [0, 0.0105, 0.015, 0], [0.012, 0.0112, 0.0142, 0.0004], [0.03, 0.0122, 0.0158, -0.0002], [0.05, 0.0126, 0.0166, -0.0006],
  [0.07, 0.0124, 0.016, -0.0002], [0.088, 0.0118, 0.015, 0.0002], [0.104, 0.0122, 0.0162, -0.0008], [0.116, 0.012, 0.0165, -0.001],
];

function oval(z: number, w: number, h: number, y: number, n: number, power = 0.8): P3[] {
  return Array.from({ length: n }, (_, k): P3 => {
    const a = (k / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [w * Math.sign(c) * Math.abs(c) ** power, y + h * Math.sign(s) * Math.abs(s) ** power, z];
  });
}

function handleRings(): P3[][] {
  const rings: P3[][] = [];
  for (let i = 0; i < HANDLE.length - 1; i++) {
    const a = HANDLE[i];
    const b = HANDLE[i + 1];
    for (let k = 0; k < 4; k++) {
      const f = k / 4;
      const s = f * f * (3 - 2 * f);
      rings.push(oval(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, a[3] + (b[3] - a[3]) * s, 28));
    }
  }
  const [z, w, h, y] = HANDLE[HANDLE.length - 1];
  rings.push(oval(z, w, h, y, 28));
  return rings;
}

/** A bar across the blade, its ends swept towards the point. */
function guardRings(): P3[][] {
  const rings: P3[][] = [];
  for (let i = 0; i <= 14; i++) {
    const y = -0.031 + (0.056 * i) / 14;
    const end = Math.abs(y + 0.003) / 0.028;
    const round = Math.sqrt(Math.max(0.12, 1 - Math.max(0, end - 0.86) ** 2 * 40));
    const w = (0.0098 - 0.0026 * end * end) * round;
    const d = (0.0044 - 0.0008 * end) * round;
    const z = -0.0044 - 0.0055 * end ** 3;
    const bevel = 0.0012;
    rings.push([
      [w, y, z - d + bevel], [w, y, z + d - bevel], [w - bevel, y, z + d], [-w + bevel, y, z + d],
      [-w, y, z + d - bevel], [-w, y, z - d + bevel], [-w + bevel, y, z - d], [w - bevel, y, z - d],
    ].reverse() as unknown as P3[]);
  }
  return rings;
}

function pommel(): THREE.BufferGeometry[] {
  const rings = [
    oval(0.1155, 0.0122, 0.0168, -0.001, 24), oval(0.117, 0.013, 0.0176, -0.001, 24), oval(0.1245, 0.0126, 0.0172, -0.001, 24),
    oval(0.129, 0.0104, 0.0148, -0.001, 24), oval(BUTT, 0.006, 0.01, -0.001, 24),
  ];
  // The lanyard hole: a bright eyelet each side.
  const eye = new THREE.TorusGeometry(0.0036, 0.0009, 6, 18);
  eye.rotateY(Math.PI / 2);
  const left = eye.clone();
  eye.translate(0.0126, -0.001, 0.1215);
  left.translate(-0.0126, -0.001, 0.1215);
  return [loft(rings, { smooth: true }), eye, left];
}

function collars(): THREE.BufferGeometry[] {
  return [0.0155, 0.101].map((z) => {
    const near = HANDLE.reduce((a, b) => (Math.abs(b[0] - z) < Math.abs(a[0] - z) ? b : a));
    const [, w, h, y] = near;
    return loft([oval(z - 0.0012, w + 0.0001, h + 0.0001, y, 24), oval(z, w + 0.0008, h + 0.0008, y, 24), oval(z + 0.0012, w + 0.0001, h + 0.0001, y, 24)], { smooth: true, close: false });
  });
}

type Finish = 'blade' | 'edge' | 'dark' | 'grip';

/** Every piece and what it is made of. New geometry each time: the caller owns it. */
export function knifePieces(): { geo: THREE.BufferGeometry; finish: Finish }[] {
  const rings = bladeRings();
  const n = rings[0].length;
  // Facet `k` joins corner k to k + 1: the ground bevels run down to the edge on both sides.
  const ground = [6, 7, 8];
  const rest = Array.from({ length: n }, (_, k) => k).filter((k) => !ground.includes(k));
  return [
    { geo: loft(rings, { sides: rest }), finish: 'blade' },
    { geo: loft(rings, { sides: ground, close: false }), finish: 'edge' },
    { geo: loft(guardRings()), finish: 'dark' },
    { geo: loft(handleRings(), { smooth: true }), finish: 'grip' },
    ...pommel().map((geo) => ({ geo, finish: 'dark' as const })),
    ...collars().map((geo) => ({ geo, finish: 'dark' as const })),
  ];
}

const COLORS: Readonly<Record<Finish, number>> = { blade: 0x9aa2aa, edge: 0xe9eef3, dark: 0x2b2e33, grip: 0x1d1f21 };

export const knifeColor = (f: Finish): number => COLORS[f];

/* ------------------------------------------------------------ materials */

/** Chequering cut into the handle, as heights. */
function chequer(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const ridge = (q: number): number => 1 - Math.abs((((q % 1) + 1) % 1) * 2 - 1);
      const h = Math.min(1, Math.min(ridge(u + v), ridge(u - v)) * 2.2);
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(h * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  // Once around is 28 diamonds; along, UVs are metres.
  t.repeat.set(28, 330);
  t.anisotropy = 4;
  return t;
}

interface Kit {
  mats: Record<Finish, THREE.MeshStandardMaterial>;
  dispose: () => void;
}

function makeKit(): Kit {
  const bump = chequer();
  const mats: Kit['mats'] = {
    blade: new THREE.MeshStandardMaterial({ color: COLORS.blade, metalness: 0.92, roughness: 0.34 }),
    edge: new THREE.MeshStandardMaterial({ color: COLORS.edge, metalness: 0.95, roughness: 0.15 }),
    dark: new THREE.MeshStandardMaterial({ color: COLORS.dark, metalness: 0.75, roughness: 0.42 }),
    grip: new THREE.MeshStandardMaterial({ color: COLORS.grip, metalness: 0.02, roughness: 0.82, bumpMap: bump, bumpScale: 1.4 }),
  };
  return {
    mats,
    dispose: () => {
      bump.dispose();
      for (const m of Object.values(mats)) m.dispose();
    },
  };
}

/** One mesh per finish. */
function assemble(kit: Kit): { body: THREE.Group; geos: THREE.BufferGeometry[] } {
  const body = new THREE.Group();
  body.name = 'Body';
  const geos: THREE.BufferGeometry[] = [];
  const pieces = knifePieces();
  for (const finish of ['blade', 'edge', 'dark', 'grip'] as const) {
    const geo = join(pieces.filter((p) => p.finish === finish).map((p) => p.geo));
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, kit.mats[finish]);
    mesh.name = `Knife_${finish}`;
    body.add(mesh);
  }
  return { body, geos };
}

function join(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 1) return parts[0];
  const out = new THREE.BufferGeometry();
  const whole = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
    const all: number[] = [];
    for (const p of whole) for (const v of p.getAttribute(name).array) all.push(v);
    out.setAttribute(name, new THREE.Float32BufferAttribute(all, size));
  }
  for (const p of [...parts, ...whole]) p.dispose();
  return out;
}

/* ----------------------------------------------------- what others mount */

const v3 = (p: P3): THREE.Vector3 => new THREE.Vector3(p[0], p[1], p[2]).multiplyScalar(VM_SCALE);

/** First person and the armoury. Same shape of rig as the guns have, without their parts. */
export function buildKnifeRig(): WeaponViewModelRig {
  const kit = makeKit();
  const { body, geos } = assemble(kit);
  body.scale.setScalar(VM_SCALE);
  const group = new THREE.Group();
  group.name = `vm_weapon_${KNIFE}`;
  group.add(body);
  const tip = v3(KNIFE_TIP);
  return {
    weaponId: KNIFE,
    group,
    body,
    magazine: null,
    magazineRestPos: new THREE.Vector3(),
    magazineRestRot: new THREE.Euler(),
    optic: null,
    opticReticle: null,
    suppressor: null,
    unsuppressedTip: tip,
    suppressedTip: tip.clone(),
    ironSightLocal: new THREE.Vector3(),
    opticSightLocal: new THREE.Vector3(),
    rearZ: BUTT * VM_SCALE,
    opticVisible: false,
    applySkin(id: SkinId) {
      const { proc } = SKINS[id] ?? SKINS.factory;
      const own = id === 'factory' || !SKINS[id];
      kit.mats.blade.color.setHex(own ? COLORS.blade : proc.steel);
      kit.mats.dark.color.setHex(own ? COLORS.dark : proc.metal);
      kit.mats.grip.color.setHex(own ? COLORS.grip : proc.wood);
    },
    setOpticVisible: () => undefined,
    setSilenced: () => tip,
    dispose() {
      for (const g of geos) g.dispose();
      kit.dispose();
      group.clear();
    },
  };
}

let shared: { model: THREE.Group; free: () => void } | null = null;

/** In somebody's fist, WeaponSocket metres. Clone it: geometry and materials are shared. */
export function knifeWorldModel(): THREE.Group {
  if (!shared) {
    const kit = makeKit();
    const { body, geos } = assemble(kit);
    const model = new THREE.Group();
    model.name = `socket_weapon_${KNIFE}`;
    model.add(body);
    shared = {
      model,
      free: () => {
        for (const g of geos) g.dispose();
        kit.dispose();
      },
    };
  }
  return shared.model;
}

export function disposeKnifeModel(): void {
  shared?.free();
  shared = null;
}
