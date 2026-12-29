/**
 * The pump shotgun, built in code: blued steel, walnut and five red shells on
 * the side of the receiver. There is no model file for it, so every place that
 * shows a gun asks here instead.
 *
 * Authored straight in WeaponSocket space: the origin is the top of the pistol
 * grip, -Z is forward and +Y up, in metres.
 */
import * as THREE from '../three';
import type { SkinId } from '../types';
import { SHELL_REST } from '../weapons/shotgun-grips';
import { VM_SCALE, WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
import { SKINS, type ProcSlot } from './skins';
import type { WeaponViewModelRig } from './weapon-models';

/** How far the pump comes back. */
export const PUMP_TRAVEL = 0.075;

type Finish = 'metal' | 'wood' | 'plain';
type Paint = ProcSlot | 'red' | 'brass' | 'rubber' | 'black' | 'bead';

const FIXED: Partial<Record<Paint, number>> = { red: 0xb3221c, brass: 0xc79a3a, rubber: 0x1b1a1a, black: 0x050506, bead: 0xf4e9cf };

interface Part {
  geo: THREE.BufferGeometry;
  finish: Finish;
  paint: Paint;
}

const BARREL_Y = 0.088;
const TUBE_Y = 0.054;
const MUZZLE_Z = -0.655;
const RIB_Y = 0.1045;

/* --------------------------------------------------------------- shapes */

/** Smooth across gentle bends, sharp at real edges. */
function crease(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.computeVertexNormals();
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const flat = Float32Array.from(n.array);
  const at = new Map<string, number[]>();
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 2e4)},${Math.round(p.getY(i) * 2e4)},${Math.round(p.getZ(i) * 2e4)}`;
    const list = at.get(key);
    if (list) list.push(i);
    else at.set(key, [i]);
  }
  for (const list of at.values()) {
    for (const i of list) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const j of list) {
        const dot = flat[i * 3] * flat[j * 3] + flat[i * 3 + 1] * flat[j * 3 + 1] + flat[i * 3 + 2] * flat[j * 3 + 2];
        if (dot < 0.72) continue;
        x += flat[j * 3];
        y += flat[j * 3 + 1];
        z += flat[j * 3 + 2];
      }
      const l = Math.hypot(x, y, z) || 1;
      n.setXYZ(i, x / l, y / l, z / l);
    }
  }
  return g;
}

/** A side view, drawn as (z, y), given a thickness across the gun. */
function slab(shape: THREE.Shape, width: number, bevel: number, fine: boolean, x = 0): THREE.BufferGeometry {
  const depth = width - bevel * 2;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: fine ? 4 : 1,
    curveSegments: fine ? 14 : 5,
  });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  g.translate(x, 0, 0);
  return crease(g);
}

/** A rounded block seen from the front, running from `z0` back to `z1`. */
function rounded(halfW: number, y0: number, y1: number, r: number, z0: number, z1: number, bevel: number, fine: boolean): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-halfW + r, y0);
  s.lineTo(halfW - r, y0);
  s.quadraticCurveTo(halfW, y0, halfW, y0 + r);
  s.lineTo(halfW, y1 - r);
  s.quadraticCurveTo(halfW, y1, halfW - r, y1);
  s.lineTo(-halfW + r, y1);
  s.quadraticCurveTo(-halfW, y1, -halfW, y1 - r);
  s.lineTo(-halfW, y0 + r);
  s.quadraticCurveTo(-halfW, y0, -halfW + r, y0);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: z1 - z0 - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: fine ? 2 : 1,
    curveSegments: fine ? 8 : 3,
  });
  g.translate(0, 0, z0 + bevel);
  return crease(g);
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

/** Turned around the line (x, y), from `back` forward to `front`. */
function rod(rBack: number, rFront: number, back: number, front: number, x: number, y: number, sides: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rFront, rBack, back - front, sides);
  g.rotateX(-Math.PI / 2);
  g.translate(x, y, (back + front) / 2);
  return g;
}

/** A pin or screw head through the side of the gun. */
function pin(r: number, x: number, y: number, z: number, sides: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, Math.abs(x) * 2, sides);
  g.rotateZ(Math.PI / 2);
  g.translate(0, y, z);
  return g;
}

/* ---------------------------------------------------------------- parts */

function receiver(fine: boolean): Part[] {
  const sides = fine ? 14 : 6;
  const body = new THREE.Shape();
  body.moveTo(-0.195, 0.036);
  body.lineTo(0.022, 0.036);
  body.quadraticCurveTo(0.032, 0.038, 0.032, 0.048);
  body.lineTo(0.032, 0.09);
  body.quadraticCurveTo(0.02, 0.103, -0.002, 0.104);
  body.lineTo(-0.19, 0.104);
  body.quadraticCurveTo(-0.195, 0.104, -0.195, 0.098);
  body.closePath();

  const guard = new THREE.Shape();
  guard.moveTo(-0.094, 0.038);
  guard.lineTo(-0.09, 0.012);
  guard.quadraticCurveTo(-0.086, -0.012, -0.062, -0.014);
  guard.lineTo(-0.02, -0.012);
  guard.lineTo(-0.02, 0.038);
  guard.closePath();
  const inside = new THREE.Path();
  inside.moveTo(-0.088, 0.034);
  inside.lineTo(-0.085, 0.013);
  inside.quadraticCurveTo(-0.081, -0.008, -0.061, -0.01);
  inside.lineTo(-0.024, -0.008);
  inside.lineTo(-0.024, 0.034);
  inside.closePath();
  guard.holes.push(inside);

  const trigger = new THREE.Shape();
  trigger.moveTo(-0.052, 0.037);
  trigger.quadraticCurveTo(-0.045, 0.014, -0.054, -0.002);
  trigger.lineTo(-0.05, -0.003);
  trigger.quadraticCurveTo(-0.038, 0.014, -0.042, 0.037);
  trigger.closePath();

  const parts: Part[] = [
    { geo: slab(body, 0.036, 0.0045, fine), finish: 'metal', paint: 'metal' },
    { geo: slab(guard, 0.013, 0.0012, fine), finish: 'metal', paint: 'dark' },
    { geo: slab(trigger, 0.007, 0.001, fine), finish: 'metal', paint: 'steel' },
    // Ejection port on the right with the bolt behind it, loading port underneath.
    { geo: box(0.0006, 0.028, 0.074, 0.0181, 0.081, -0.116), finish: 'plain', paint: 'black' },
    { geo: box(0.0012, 0.019, 0.05, 0.0183, 0.081, -0.106), finish: 'metal', paint: 'steel' },
    { geo: box(0.0215, 0.0008, 0.082, 0, 0.0358, -0.139), finish: 'plain', paint: 'black' },
    { geo: box(0.017, 0.0012, 0.05, 0, 0.0354, -0.127), finish: 'metal', paint: 'steel' },
    // Where the barrel meets the receiver.
    { geo: rod(0.0165, 0.0145, -0.19, -0.212, 0, BARREL_Y, fine ? 24 : 8), finish: 'metal', paint: 'dark' },
  ];
  if (fine) {
    parts.push(
      { geo: pin(0.0032, 0.0186, 0.047, -0.075, sides), finish: 'metal', paint: 'steel' },
      { geo: pin(0.0032, 0.0186, 0.047, -0.012, sides), finish: 'metal', paint: 'steel' },
      { geo: pin(0.0042, 0.0095, 0.022, -0.026, sides), finish: 'metal', paint: 'dark' },
      { geo: box(0.0375, 0.0012, 0.17, 0, 0.0565, -0.1), finish: 'metal', paint: 'dark' },
    );
    // Cut lines along the top, so it does not shine.
    for (let i = -2; i <= 2; i++) parts.push({ geo: box(0.0012, 0.0008, 0.165, i * 0.0036, 0.1042, -0.105), finish: 'metal', paint: 'dark' });
  }
  return parts;
}

function barrel(fine: boolean): Part[] {
  const sides = fine ? 28 : 8;
  const front = -0.572;
  const parts: Part[] = [
    { geo: rod(0.0122, 0.0112, -0.2, MUZZLE_Z, 0, BARREL_Y, sides), finish: 'metal', paint: 'metal' },
    { geo: rod(0.0126, 0.0126, MUZZLE_Z + 0.014, MUZZLE_Z - 0.002, 0, BARREL_Y, sides), finish: 'metal', paint: 'dark' },
    { geo: rod(0.0092, 0.0092, MUZZLE_Z, MUZZLE_Z - 0.0024, 0, BARREL_Y, sides), finish: 'plain', paint: 'black' },
    // The tube the shells live in, and its cap.
    { geo: rod(0.0125, 0.0125, -0.19, front + 0.016, 0, TUBE_Y, sides), finish: 'metal', paint: 'metal' },
    { geo: rod(0.0145, 0.0145, front + 0.018, front - 0.004, 0, TUBE_Y, fine ? 16 : 8), finish: 'metal', paint: 'dark' },
    { geo: rod(0.0145, 0.0095, front - 0.004, front - 0.011, 0, TUBE_Y, fine ? 16 : 8), finish: 'metal', paint: 'dark' },
    // Clamp between the two.
    { geo: rounded(0.0065, TUBE_Y + 0.008, BARREL_Y - 0.007, 0.002, -0.546, -0.53, 0, fine), finish: 'metal', paint: 'dark' },
    { geo: rod(0.0152, 0.0152, -0.53, -0.546, 0, TUBE_Y, sides), finish: 'metal', paint: 'dark' },
    { geo: rod(0.0142, 0.0142, -0.53, -0.546, 0, BARREL_Y, sides), finish: 'metal', paint: 'dark' },
    // Sighting rib on its posts, with a bead at the end.
    { geo: box(0.0072, 0.0022, 0.452, 0, RIB_Y, -0.425), finish: 'metal', paint: 'dark' },
  ];
  const posts = fine ? 11 : 5;
  for (let i = 0; i < posts; i++) {
    parts.push({ geo: box(0.0042, 0.007, 0.0085, 0, 0.1005, -0.216 - (i * 0.42) / (posts - 1)), finish: 'metal', paint: 'dark' });
  }
  const bead = new THREE.SphereGeometry(0.0024, fine ? 12 : 5, fine ? 8 : 4);
  bead.translate(0, RIB_Y + 0.0032, MUZZLE_Z + 0.013);
  parts.push({ geo: bead, finish: 'plain', paint: 'bead' });
  return parts;
}

function furniture(fine: boolean): Part[] {
  const stock = new THREE.Shape();
  stock.moveTo(0.02, 0.096);
  stock.quadraticCurveTo(0.055, 0.086, 0.09, 0.0895);
  stock.lineTo(0.272, 0.083);
  stock.lineTo(0.268, -0.044);
  stock.quadraticCurveTo(0.19, -0.02, 0.13, 0.02);
  stock.quadraticCurveTo(0.09, 0.043, 0.02, 0.042);
  stock.closePath();

  const pad = new THREE.Shape();
  pad.moveTo(0.271, 0.0835);
  pad.quadraticCurveTo(0.285, 0.082, 0.288, 0.075);
  pad.quadraticCurveTo(0.28, 0.02, 0.287, -0.038);
  pad.quadraticCurveTo(0.283, -0.047, 0.267, -0.0445);
  pad.closePath();

  const grip = new THREE.Shape();
  grip.moveTo(-0.026, 0.04);
  grip.quadraticCurveTo(-0.021, 0.004, -0.027, -0.02);
  grip.quadraticCurveTo(-0.031, -0.04, -0.018, -0.058);
  grip.quadraticCurveTo(-0.01, -0.078, -0.009, -0.1);
  grip.quadraticCurveTo(0.012, -0.108, 0.036, -0.101);
  grip.quadraticCurveTo(0.036, -0.07, 0.025, -0.044);
  grip.quadraticCurveTo(0.008, -0.012, 0.004, 0.008);
  grip.quadraticCurveTo(0.008, 0.03, 0.028, 0.04);
  grip.closePath();

  const parts: Part[] = [
    { geo: slab(stock, 0.038, 0.0105, fine), finish: 'wood', paint: 'wood' },
    { geo: slab(pad, 0.037, 0.004, fine), finish: 'plain', paint: 'rubber' },
    { geo: slab(grip, 0.031, 0.009, fine), finish: 'wood', paint: 'wood' },
    { geo: box(0.02, 0.003, 0.034, 0, -0.1045, 0.0135), finish: 'metal', paint: 'dark' },
  ];
  if (fine) {
    // A pale line where the pad starts, and the swivel for a sling.
    parts.push({ geo: box(0.0345, 0.116, 0.0014, 0, 0.0195, 0.2685), finish: 'plain', paint: 'bead' });
    const ring = new THREE.TorusGeometry(0.0085, 0.0016, 8, 20);
    ring.rotateY(Math.PI / 2);
    ring.translate(0, -0.028, 0.222);
    parts.push({ geo: ring, finish: 'metal', paint: 'steel' });
  }
  return parts;
}

/** A shell around the origin, brass at the back. */
function shell(fine: boolean): Part[] {
  const sides = fine ? 20 : 8;
  return [
    { geo: rod(0.0098, 0.0098, 0.019, -0.027, 0, 0, sides), finish: 'plain', paint: 'red' },
    { geo: rod(0.0098, 0.0072, -0.027, -0.0305, 0, 0, sides), finish: 'plain', paint: 'red' },
    { geo: rod(0.0101, 0.0101, 0.029, 0.017, 0, 0, sides), finish: 'metal', paint: 'brass' },
    { geo: rod(0.0111, 0.0111, 0.031, 0.029, 0, 0, sides), finish: 'metal', paint: 'brass' },
    { geo: rod(0.003, 0.003, 0.0314, 0.0305, 0, 0, fine ? 10 : 5), finish: 'metal', paint: 'steel' },
  ];
}

/** Five spares on the left of the receiver, brass down. */
function carrier(fine: boolean): Part[] {
  const parts: Part[] = [
    { geo: box(0.003, 0.03, 0.124, -0.0194, 0.074, -0.118), finish: 'plain', paint: 'rubber' },
  ];
  for (let i = 0; i < 5; i++) {
    const z = -0.07 - i * 0.024;
    for (const part of shell(false)) {
      part.geo.rotateX(Math.PI / 2);
      part.geo.translate(-0.0305, 0.07, z);
      parts.push(part);
    }
    // The elastic loop that holds it.
    const loop = new THREE.CylinderGeometry(0.0112, 0.0112, 0.013, fine ? 16 : 7, 1);
    loop.translate(-0.0305, 0.076, z);
    parts.push({ geo: loop, finish: 'plain', paint: 'rubber' });
  }
  return parts;
}

function pump(fine: boolean): Part[] {
  const parts: Part[] = [
    { geo: rounded(0.0245, 0.0262, 0.0735, 0.015, -0.436, -0.276, 0.004, fine), finish: 'wood', paint: 'wood' },
    // Steel sleeve at both ends, and the bars that work the bolt.
    { geo: rod(0.0158, 0.0158, -0.27, -0.443, 0, TUBE_Y, fine ? 20 : 8), finish: 'metal', paint: 'dark' },
    { geo: box(0.0022, 0.009, 0.115, 0.0148, TUBE_Y, -0.232), finish: 'metal', paint: 'steel' },
    { geo: box(0.0022, 0.009, 0.115, -0.0148, TUBE_Y, -0.232), finish: 'metal', paint: 'steel' },
  ];
  const ribs = fine ? 11 : 4;
  const step = 0.132 / ribs;
  for (let i = 0; i < ribs; i++) {
    const z = -0.422 + i * step;
    parts.push({ geo: rounded(0.0268, 0.0238, 0.0742, 0.016, z, z + step * 0.62, fine ? 0.0016 : 0, fine), finish: 'wood', paint: 'wood' });
  }
  return parts;
}

/* -------------------------------------------------------------- merging */

interface Range {
  paint: Paint;
  start: number;
  count: number;
}

function merge(parts: Part[]): THREE.BufferGeometry {
  const flat = parts.map(({ geo }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    return g;
  });
  const total = flat.reduce((n, g) => n + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const ranges: Range[] = [];
  let at = 0;
  flat.forEach((g, i) => {
    const p = g.attributes.position as THREE.BufferAttribute;
    pos.set(p.array, at * 3);
    nor.set(g.attributes.normal.array, at * 3);
    ranges.push({ paint: parts[i].paint, start: at, count: p.count });
    // The grain runs the length of the gun.
    for (let k = 0; k < p.count; k++) {
      uv[(at + k) * 2] = p.getZ(k) * 2.6 + p.getY(k) * 0.5;
      uv[(at + k) * 2 + 1] = p.getY(k) * 9 + p.getX(k) * 7;
    }
    at += p.count;
    g.dispose();
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(new Float32Array(total * 3), 3));
  out.userData.ranges = ranges;
  paint(out, 'factory');
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

const tint = new THREE.Color();

function paint(geo: THREE.BufferGeometry, skin: SkinId): void {
  const col = geo.attributes.color as THREE.BufferAttribute;
  const { proc } = SKINS[skin] ?? SKINS.factory;
  for (const r of geo.userData.ranges as Range[]) {
    tint.setHex(FIXED[r.paint] ?? proc[r.paint as ProcSlot]);
    for (let i = r.start; i < r.start + r.count; i++) col.setXYZ(i, tint.r, tint.g, tint.b);
  }
  col.needsUpdate = true;
}

/** Walnut: long wavy streaks, light enough to be tinted. */
function grain(): THREE.DataTexture {
  const n = 128;
  const px = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = (x / n) * Math.PI * 2;
      const v = (y / n) * Math.PI * 2;
      const wave = v + 0.35 * Math.sin(u + 2 * Math.sin(v)) + 0.12 * Math.sin(3 * u + 4 * v);
      const k = 0.78 + 0.1 * Math.sin(wave * 7) + 0.07 * Math.sin(wave * 17 + 1.3) + 0.05 * Math.sin(wave * 41 + Math.sin(u));
      const c = Math.max(0, Math.min(255, Math.round(k * 255)));
      px.set([c, c, c, 255], (y * n + x) * 4);
    }
  }
  const t = new THREE.DataTexture(px, n, n);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/* ---------------------------------------------------------- first person */

const FINISHES: Finish[] = ['metal', 'wood', 'plain'];

export function shotgunViewModel(): WeaponViewModelRig {
  const map = grain();
  const mats: Record<Finish, THREE.MeshStandardMaterial> = {
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.68, roughness: 0.36 }),
    wood: new THREE.MeshStandardMaterial({ vertexColors: true, map, metalness: 0, roughness: 0.46 }),
    plain: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.55 }),
  };
  const geos: THREE.BufferGeometry[] = [];
  const build = (name: string, parts: Part[]): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    for (const f of FINISHES) {
      const own = parts.filter((p) => p.finish === f);
      if (!own.length) continue;
      const geo = merge(own);
      geos.push(geo);
      g.add(new THREE.Mesh(geo, mats[f]));
    }
    return g;
  };

  const inner = new THREE.Group();
  inner.name = 'weapon_shotgun';
  inner.scale.setScalar(VM_SCALE);
  const body = build('Body', [...receiver(true), ...barrel(true), ...furniture(true), ...carrier(true)]);
  const slide = build('Pump', pump(true));
  const loose = build('Magazine', shell(true));
  const magazineRestPos = new THREE.Vector3(...SHELL_REST);
  loose.position.copy(magazineRestPos);
  inner.add(body, slide, loose);

  const group = new THREE.Group();
  group.name = 'vm_weapon_6';
  group.add(inner);

  const tip = new THREE.Vector3(...WEAPON_3D_CONFIGS[6].socketFit.muzzleSocket).multiplyScalar(VM_SCALE);
  // Eye just over the rib, so the bead stands on the end of it.
  const sight = new THREE.Vector3(0, RIB_Y + 0.0062, 0.02).multiplyScalar(VM_SCALE);
  return {
    weaponId: 6,
    group,
    body,
    pump: slide,
    magazine: loose,
    magazineRestPos,
    magazineRestRot: new THREE.Euler(0, 0, 0),
    optic: null,
    opticReticle: null,
    suppressor: null,
    unsuppressedTip: tip,
    suppressedTip: tip.clone(),
    ironSightLocal: sight,
    opticSightLocal: sight.clone(),
    rearZ: 0.288 * VM_SCALE,
    opticVisible: false,
    applySkin: (skin) => geos.forEach((g) => paint(g, skin)),
    setOpticVisible: () => {},
    setSilenced: () => tip,
    dispose() {
      geos.forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
      map.dispose();
      group.clear();
    },
  };
}

/* ----------------------------------------------------- out in the world */

const coarseBody = (): Part[] => [...receiver(false), ...barrel(false), ...furniture(false), ...carrier(false)];

/** All of it in one piece, for pads and stand-ins. The caller owns it. */
export function shotgunGeometry(): THREE.BufferGeometry {
  return merge([...coarseBody(), ...pump(false)]);
}

let worldMat: THREE.MeshStandardMaterial | null = null;
let socketGun: THREE.Group | null = null;

function worldMaterial(): THREE.MeshStandardMaterial {
  worldMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.25, roughness: 0.5 });
  return worldMat;
}

/** For somebody's hands. Clone it: the geometry is shared. */
export function shotgunInHands(): THREE.Group {
  if (socketGun) return socketGun;
  const g = new THREE.Group();
  g.name = 'socket_weapon_6';
  const add = (name: string, parts: Part[]): THREE.Mesh => {
    const m = new THREE.Mesh(merge(parts), worldMaterial());
    m.name = name;
    g.add(m);
    return m;
  };
  add('Body', coarseBody());
  add('Pump', pump(false));
  add('Magazine', shell(false)).position.set(...SHELL_REST);
  socketGun = g;
  return g;
}

/** For the plain bots, whose guns start at the middle of the grip. */
export function shotgunForTorso(): THREE.Group {
  const g = new THREE.Group();
  const geo = shotgunGeometry();
  geo.translate(0, 0.035, 0);
  g.add(new THREE.Mesh(geo, worldMaterial()));
  return g;
}

/** Lying on its right side, middle over the origin. */
export function shotgunOnFloor(): { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } {
  const geometry = shotgunGeometry();
  const mid = geometry.boundingBox!.getCenter(new THREE.Vector3());
  geometry.translate(-mid.x, -mid.y, -mid.z);
  geometry.rotateZ(Math.PI / 2);
  geometry.computeBoundingBox();
  geometry.translate(0, -geometry.boundingBox!.min.y + 0.008, 0);
  geometry.computeBoundingSphere();
  return { geometry, material: worldMaterial() };
}

export function disposeShotgun(): void {
  socketGun?.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  socketGun = null;
  worldMat?.dispose();
  worldMat = null;
}
