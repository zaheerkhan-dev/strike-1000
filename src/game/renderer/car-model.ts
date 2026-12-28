/**
 * The car, built from curves: one skin from nose to tail, one glasshouse that
 * grows out of it, a cabin you can see into, and wheels. Because glass, pillars
 * and roof are cut from a single sheet, nothing can float off the body.
 *
 * Car space: x right, y up, nose to -z, wheels standing on y = 0. Returns plain
 * geometries per material; `car-fleet.ts` draws any number of cars with them.
 */
import * as THREE from '../three';
import { BODY } from '../systems/vehicle-specs';

type V = [number, number, number];
type Curve = (v: number) => number;

export interface CarModel {
  paint: THREE.BufferGeometry;
  parts: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  /** Head lamps, and everything red at the back. */
  lamps: THREE.BufferGeometry;
  tails: THREE.BufferGeometry;
  /** The driver's door, around its hinge. */
  door: { paint: THREE.BufferGeometry; parts: THREE.BufferGeometry; glass: THREE.BufferGeometry };
  wheel: THREE.BufferGeometry;
  /** Around its own middle, facing +z. */
  helm: THREE.BufferGeometry;
}

/* --------------------------------------------------------------- numbers */

const clamp = (v: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, v));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const bell = (v: number, w: number): number => Math.exp(-((v / w) ** 2));

/** A smooth line through [where, value] points. */
function curve(pts: readonly (readonly [number, number])[]): Curve {
  const slope = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    return (b[1] - a[1]) / (b[0] - a[0] || 1);
  });
  return (v) => {
    if (v <= pts[0][0]) return pts[0][1];
    let i = 1;
    while (i < pts.length - 1 && v > pts[i][0]) i++;
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const h = x1 - x0;
    const t = clamp((v - x0) / h);
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * slope[i - 1] + (3 * t2 - 2 * t3) * y1 + (t3 - t2) * h * slope[i];
  };
}

const END = BODY.length / 2;
const ARCH = 0.385;
const SILL = 0.17;
/** Outline of the car: half width, shoulder line, and height along the middle. */
const halfWidth = curve([[-END, 0.66], [-2.05, 0.8], [-1.6, 0.9], [-1.1, 0.915], [-0.3, 0.87], [0.4, 0.875], [1.25, 0.945], [1.8, 0.915], [2.1, 0.85], [END, 0.76]]);
const shoulder = curve([[-END, 0.52], [-1.95, 0.67], [-1.35, 0.79], [-0.5, 0.775], [0.4, 0.8], [1.25, 0.88], [1.85, 0.87], [END, 0.8]]);
const spine = curve([[-END, 0.56], [-1.95, 0.715], [-1.3, 0.81], [-0.7, 0.87], [0.3, 0.89], [1.2, 0.945], [1.85, 0.965], [END, 0.93]]);
const lip = curve([[-END, 0.15], [-1.8, SILL], [1.7, SILL], [2, 0.21], [END, 0.29]]);

const HUBS = [BODY.frontZ, BODY.rearZ];

/** Lower edge of the side: the sill, lifted over each wheel. */
function hem(z: number): number {
  let y = lip(z);
  for (const hub of HUBS) {
    const d = z - hub;
    if (Math.abs(d) < ARCH) y = Math.max(y, BODY.wheelR + Math.sqrt(ARCH * ARCH - d * d));
  }
  return y;
}

/** `a` runs -1 (left sill) over the top to 1 (right sill); beyond this it is the side. */
const EDGE = 0.6;

function crown(z: number, k: number): number {
  const hump = 0.035 * (bell(z - BODY.frontZ, 0.5) + bell(z - BODY.rearZ, 0.55)) * bell(k - 0.78, 0.22);
  return mix(spine(z), shoulder(z), k ** 3.4) + hump;
}

function skin(z: number, a: number): V {
  const s = a < 0 ? -1 : 1;
  const w = halfWidth(z);
  const k = Math.abs(a);
  if (k <= EDGE) return [(a / EDGE) * w * 0.955, crown(z, k / EDGE), z];
  const f = (1 - k) / (1 - EDGE);
  const y = mix(hem(z), shoulder(z), f);
  const g = clamp((y - SILL) / (shoulder(z) - SILL));
  const flare = 0.032 * (bell(z - BODY.frontZ, 0.46) + bell(z - BODY.rearZ, 0.5)) * (1 - g ** 3);
  // Tucked in at the sill, a sharp line low on the door, rounded into the shoulder.
  const x = w * (1 - 0.085 * (1 - g) ** 2.4 - 0.045 * g ** 7 - 0.02 * bell(g - 0.36, 0.09)) + flare;
  return [s * x, y, z];
}

/** Height of the skin over a point of the plan. */
const skinY = (z: number, x: number): number => crown(z, clamp(Math.abs(x) / (halfWidth(z) * 0.955)));

/* ------------------------------------------------------------- glasshouse */

const GLASS_FRONT = -0.86;
const GLASS_REAR = 1.36;
const ROOF = 0.425;
const rise = curve([[0, 0], [0.08, 0.24], [0.17, 0.56], [0.26, 0.83], [0.35, 0.97], [0.46, 1], [0.58, 0.95], [0.7, 0.8], [0.84, 0.48], [0.94, 0.17], [1, 0]]);
const railW = curve([[0, 0.66], [0.25, 0.59], [0.5, 0.575], [0.75, 0.55], [1, 0.52]]);
/** Beyond this share of the way across, it is a side window. */
const RAIL = 0.7;

function house(u: number, q: number): V {
  const s = q < 0 ? -1 : 1;
  const k = Math.abs(q);
  const z = mix(GLASS_FRONT + 0.17 * q * q, GLASS_REAR - 0.2 * q * q, u);
  const up = ROOF * rise(u);
  const wr = railW(u);
  if (k <= RAIL) {
    const x = (q / RAIL) * wr;
    return [x, skinY(z, x) + up * (1 - 0.1 * (k / RAIL) ** 2.6) - 0.004, z];
  }
  const t = (1 - k) / (1 - RAIL);
  const wb = halfWidth(z) * 0.83;
  const top = skinY(z, wr) + up * 0.9 - 0.004;
  return [s * mix(wb, wr, t), mix(skinY(z, wb) - 0.012, top, t ** 0.93), z];
}

/* ----------------------------------------------------------------- sheets */

/** A grid of points with smooth normals, cut up by material afterwards. Faces out of `di x dj`. */
class Sheet {
  private p: Float32Array;
  private n: Float32Array;

  constructor(private nu: number, private nv: number, at: (i: number, j: number) => V) {
    this.p = new Float32Array(nu * nv * 3);
    this.n = new Float32Array(nu * nv * 3);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) this.p.set(at(i, j), (i * nv + j) * 3);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const get = (i: number, j: number, out: THREE.Vector3): THREE.Vector3 => out.fromArray(this.p, (clamp(i, 0, nu - 1) * nv + clamp(j, 0, nv - 1)) * 3);
    const c = new THREE.Vector3();
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        get(i + 1, j, a).sub(get(i - 1, j, c));
        get(i, j + 1, b).sub(get(i, j - 1, c));
        a.cross(b).normalize().toArray(this.n, (i * nv + j) * 3);
      }
    }
  }

  /** The quads `pick` accepts, given the middle of each as fractions 0..1. `lift` moves them out along their normals. */
  cut(pick: (u: number, v: number) => boolean, lift = 0, inside = false): THREE.BufferGeometry {
    const { nu, nv } = this;
    const index: number[] = [];
    const seen = new Map<number, number>();
    const pos: number[] = [];
    const nor: number[] = [];
    const side = inside ? -1 : 1;
    const use = (i: number, j: number): number => {
      const at = i * nv + j;
      let k = seen.get(at);
      if (k === undefined) {
        k = seen.size;
        seen.set(at, k);
        for (let c = 0; c < 3; c++) {
          pos.push(this.p[at * 3 + c] + this.n[at * 3 + c] * lift);
          nor.push(this.n[at * 3 + c] * side);
        }
      }
      return k;
    };
    for (let i = 0; i < nu - 1; i++) {
      for (let j = 0; j < nv - 1; j++) {
        if (!pick((i + 0.5) / (nu - 1), (j + 0.5) / (nv - 1))) continue;
        const a = use(i, j);
        const b = use(i + 1, j);
        const c = use(i, j + 1);
        const d = use(i + 1, j + 1);
        if (inside) index.push(a, c, b, b, c, d);
        else index.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(index);
    return g;
  }
}

/* ------------------------------------------------------------------ parts */

/** colour, roughness, metalness */
type Finish = [number, number, number];
const RUBBER: Finish = [0x0c0c0d, 0.88, 0];
const BLACK: Finish = [0x08090a, 0.16, 0.1];
const SATIN: Finish = [0x14161a, 0.55, 0.1];
const DARK: Finish = [0x050506, 0.95, 0];
const CHROME: Finish = [0xe4e8ec, 0.1, 1];
const ALLOY: Finish = [0xaab0b8, 0.24, 0.95];
const STEEL: Finish = [0x6d7278, 0.38, 0.9];
const LEATHER: Finish = [0x6e2f1c, 0.52, 0];
const CARPET: Finish = [0x101114, 0.96, 0];
const STITCH: Finish = [0xc9a27a, 0.7, 0];
const CALIPER: Finish = [0xb3140e, 0.4, 0.1];
const SCREEN: Finish = [0x2f7fb0, 0.3, 0];

/** Collects pieces of one material into one geometry. `aFinish` carries roughness and metalness. */
class Bag {
  private list: [THREE.BufferGeometry, Finish][] = [];

  add(g: THREE.BufferGeometry, f: Finish = BLACK): this {
    this.list.push([g, f]);
    return this;
  }

  done(finish = true, shift?: V): THREE.BufferGeometry {
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const fin: number[] = [];
    const index: number[] = [];
    const c = new THREE.Color();
    for (const [g, f] of this.list) {
      const base = pos.length / 3;
      const p = g.attributes.position;
      const n = g.attributes.normal;
      c.setHex(f[0]);
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        if (!finish) continue;
        col.push(c.r, c.g, c.b);
        fin.push(f[1], f[2]);
      }
      if (g.index) for (let i = 0; i < g.index.count; i++) index.push(g.index.getX(i) + base);
      else for (let i = 0; i < p.count; i++) index.push(i + base);
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    if (finish) {
      out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      out.setAttribute('aFinish', new THREE.Float32BufferAttribute(fin, 2));
    }
    out.setIndex(index);
    if (shift) out.translate(...shift);
    return out;
  }
}

/** A box with rounded edges. */
function soft(w: number, h: number, d: number, r: number, x: number, y: number, z: number, seg = 6): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const v = new THREE.Vector3();
  const q = new THREE.Vector3();
  const half = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    q.set(clamp(v.x, -half.x, half.x), clamp(v.y, -half.y, half.y), clamp(v.z, -half.z, half.z));
    v.sub(q);
    if (v.lengthSq() < 1e-9) v.fromBufferAttribute(n, i);
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
    p.setXYZ(i, q.x + v.x * r + x, q.y + v.y * r + y, q.z + v.z * r + z);
  }
  return g;
}

function tube(points: V[], r: number, sides = 6, closed = false): THREE.BufferGeometry {
  const line = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed);
  return new THREE.TubeGeometry(line, points.length * 2, r, sides, closed);
}

/* ------------------------------------------------------------------ wheel */

function buildWheel(low: boolean): THREE.BufferGeometry {
  const R = BODY.wheelR;
  const bag = new Bag();
  const lathe = (pts: [number, number][], seg: number): THREE.BufferGeometry =>
    new THREE.LatheGeometry(pts.map(([r, x]) => new THREE.Vector2(r, x)), seg).rotateZ(-Math.PI / 2);
  const seg = low ? 18 : 40;
  // Turned round the axle; +x is the outside.
  bag.add(lathe([[0.235, -0.115], [0.3, -0.118], [0.33, -0.108], [R, -0.085], [R, 0.085], [0.33, 0.108], [0.3, 0.118], [0.235, 0.115], [0.235, -0.115]], seg), RUBBER);
  bag.add(lathe([[0.236, -0.11], [0.225, -0.1], [0.215, 0], [0.228, 0.095], [0.242, 0.118], [0.232, 0.122], [0.222, 0.1]], seg), ALLOY);
  if (low) {
    bag.add(new THREE.CircleGeometry(0.225, 18).rotateY(Math.PI / 2).translate(0.07, 0, 0), STEEL);
    return bag.done();
  }
  // Grooves in the tread.
  for (const x of [-0.045, 0, 0.045]) bag.add(new THREE.TorusGeometry(R - 0.001, 0.0045, 4, 40).rotateY(Math.PI / 2).translate(x, 0, 0), DARK);
  bag.add(new THREE.CylinderGeometry(0.165, 0.165, 0.02, 32).rotateZ(Math.PI / 2).translate(0.01, 0, 0), STEEL);
  bag.add(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 20).rotateZ(Math.PI / 2).translate(0.03, 0, 0), SATIN);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    // Each spoke is a pair, spreading towards the rim.
    for (const s of [-1, 1]) {
      const g = soft(0.024, 0.2, 0.03, 0.009, 0, 0, 0, 3);
      g.rotateZ(-0.12).rotateX(s * 0.16).translate(0.082, 0.125, s * 0.026).rotateX(a);
      bag.add(g, ALLOY);
    }
    bag.add(new THREE.CylinderGeometry(0.008, 0.008, 0.016, 6).rotateZ(Math.PI / 2).translate(0.09, 0.036, 0).rotateX(a + 0.6), CHROME);
  }
  bag.add(new THREE.CylinderGeometry(0.052, 0.06, 0.03, 24).rotateZ(-Math.PI / 2).translate(0.085, 0, 0), ALLOY);
  bag.add(new THREE.CylinderGeometry(0.026, 0.026, 0.01, 18).rotateZ(-Math.PI / 2).translate(0.104, 0, 0), CHROME);
  return bag.done();
}

function buildHelm(): THREE.BufferGeometry {
  const r = BODY.helm.r;
  const bag = new Bag();
  bag.add(new THREE.TorusGeometry(r, 0.0165, 10, 44), SATIN);
  // Leather where the hands go.
  for (const a of [0, Math.PI]) bag.add(new THREE.TorusGeometry(r, 0.0185, 10, 12, 0.9).rotateZ(a - 0.45), LEATHER);
  bag.add(new THREE.TorusGeometry(r, 0.0172, 8, 4, 0.09).rotateZ(Math.PI / 2 - 0.045), CALIPER);
  bag.add(soft(0.13, 0.1, 0.05, 0.02, 0, 0, -0.018), SATIN);
  for (const a of [0, Math.PI, -Math.PI / 2]) bag.add(soft(0.11, 0.028, 0.014, 0.006, 0.115, 0, -0.008, 3).rotateZ(a), ALLOY);
  bag.add(new THREE.CylinderGeometry(0.017, 0.017, 0.006, 16).rotateX(Math.PI / 2).translate(0, 0, 0.01), CHROME);
  bag.add(new THREE.CylinderGeometry(0.022, 0.03, 0.3, 12).rotateX(Math.PI / 2).translate(0, 0, -0.18), SATIN);
  return bag.done();
}

/* -------------------------------------------------------------- whole car */

/** The driver's side door: a stretch of the left side, and the window above it. */
const DOOR_Z: [number, number] = [BODY.hinge.z, 0.46];

export function buildCar(low = false): CarModel {
  const paint = new Bag();
  const parts = new Bag();
  const glass = new Bag();
  const lamps = new Bag();
  const tails = new Bag();
  const doorPaint = new Bag();
  const doorParts = new Bag();
  const doorGlass = new Bag();

  /* ---- the skin */
  const NZ = low ? 46 : 110;
  const NA = low ? 21 : 41;
  const zAt = (u: number): number => mix(-END, END, u);
  const aAt = (v: number): number => v * 2 - 1;
  const body = new Sheet(NZ, NA, (i, j) => skin(zAt(i / (NZ - 1)), aAt(j / (NA - 1))));
  // Everything under the glass is open, so you can look in.
  const open = (u: number, v: number): boolean => {
    const z = zAt(u);
    return Math.abs(aAt(v)) < EDGE * 0.84 && z > GLASS_FRONT + 0.3 && z < GLASS_REAR - 0.36;
  };
  const inDoor = (u: number, v: number): boolean => !low && aAt(v) < -EDGE * 0.84 && zAt(u) > DOOR_Z[0] && zAt(u) < DOOR_Z[1] && aAt(v) > -0.96;
  const lampPatch = (u: number, v: number): boolean => {
    const z = zAt(u);
    const a = Math.abs(aAt(v));
    return z < -1.72 && z > -2.13 && a > 0.4 && a < 0.62;
  };
  paint.add(body.cut((u, v) => !open(u, v) && !inDoor(u, v) && !lampPatch(u, v)));
  parts.add(body.cut(lampPatch), BLACK);
  parts.add(body.cut((u, v) => !open(u, v) && !inDoor(u, v), -0.022, true), CARPET);
  if (!low) {
    doorPaint.add(body.cut(inDoor));
    doorParts.add(body.cut(inDoor, -0.045, true), LEATHER);
  }

  /* ---- nose and tail */
  const puff = (t: number): number => Math.sin(Math.PI * clamp(0.12 + t * 0.88)) ** 0.7;
  const cap = (end: 1 | -1): Sheet => {
    const nt = low ? 6 : 15;
    const ns = low ? 13 : 43;
    const z = end * END;
    const w = halfWidth(z);
    return new Sheet(nt, ns, (i, j) => {
      const t = end < 0 ? i / (nt - 1) : 1 - i / (nt - 1);
      const s = (j / (ns - 1)) * 2 - 1;
      const top = crown(z, Math.abs(s));
      const y = mix(lip(z), top, t);
      const g = clamp((y - SILL) / (shoulder(z) - SILL));
      const x = s * w * mix(1 - 0.085 * (1 - g) ** 2.4 - 0.045 * g ** 7 - 0.02 * bell(g - 0.36, 0.09), 0.955, t ** 8);
      return [x, y, z + end * 0.085 * (1 - s * s) ** 0.8 * puff(t)];
    });
  };
  const nose = cap(-1);
  const across = (v: number): number => Math.abs(v * 2 - 1);
  const grille = (u: number, v: number): boolean => (across(v) < 0.56 && u > 0.14 && u < 0.6) || (across(v) > 0.68 && across(v) < 0.93 && u > 0.14 && u < 0.56);
  paint.add(nose.cut((u, v) => !grille(u, v)));
  parts.add(nose.cut(grille, -0.05), DARK);
  const tail = cap(1);
  // Counted from the top edge down.
  const band = (u: number, v: number): boolean => u > 0.14 && u < 0.36 && across(v) < 0.95;
  const diffuser = (u: number): boolean => u > 0.72;
  paint.add(tail.cut((u, v) => !band(u, v) && !diffuser(u)));
  parts.add(tail.cut(band, -0.004), BLACK).add(tail.cut((u) => diffuser(u)), SATIN);
  const onTail = (s: number, t: number, out: number): V => {
    const w = halfWidth(END) * 0.955;
    return [s * w, mix(lip(END), crown(END, Math.abs(s)), t), END + 0.085 * (1 - s * s) ** 0.8 * puff(t) + out];
  };
  tails.add(tube(Array.from({ length: 15 }, (_, i) => onTail(-0.92 + (i / 14) * 1.84, 0.75, 0.004)), 0.011, 5));
  for (const s of [-1, 1]) {
    for (const t of [0.7, 0.8]) tails.add(tube([onTail(s * 0.93, t, 0), onTail(s * 0.78, t, 0.004), onTail(s * 0.6, t, 0.004)], 0.012, 5));
  }

  /* ---- glasshouse */
  const NU = low ? 26 : 66;
  const NQ = low ? 21 : 41;
  const top = new Sheet(NU, NQ, (i, j) => house(i / (NU - 1), (j / (NQ - 1)) * 2 - 1));
  const sideWindow = (u: number, q: number): boolean => {
    const t = (1 - Math.abs(q)) / (1 - RAIL);
    return Math.abs(q) > RAIL && t > 0.07 && t < 0.9 && u > 0.09 + 0.17 * t && u < 0.72 - 0.12 * t;
  };
  const pillar = (u: number): boolean => Math.abs(u - 0.575) < 0.02;
  const kind = (u: number, v: number): 'glass' | 'doorGlass' | 'paint' | 'trim' => {
    const q = v * 2 - 1;
    const k = Math.abs(q);
    if (k > RAIL) {
      if (!sideWindow(u, q) || pillar(u)) return 'trim';
      return q < 0 && u < 0.56 && !low ? 'doorGlass' : 'glass';
    }
    if (k > RAIL - 0.05) return 'trim';
    if (u > 0.025 && u < 0.29) return 'glass';
    if (u > 0.33 && u < 0.62) return 'paint';
    return u > 0.66 && u < 0.95 ? 'glass' : 'trim';
  };
  glass.add(top.cut((u, v) => kind(u, v) === 'glass'));
  doorGlass.add(top.cut((u, v) => kind(u, v) === 'doorGlass'));
  paint.add(top.cut((u, v) => kind(u, v) === 'paint'));
  parts.add(top.cut((u, v) => kind(u, v) === 'trim'), BLACK);
  // The lining of roof and pillars, seen from the seats.
  parts.add(top.cut((u, v) => kind(u, v) === 'paint' || kind(u, v) === 'trim', -0.02, true), CARPET);

  /* ---- lights: a long eyebrow and two eyes each side */
  for (const s of [-1, 1]) {
    const brow = Array.from({ length: 9 }, (_, i) => {
      const k = i / 8;
      const p = skin(mix(-2.12, -1.74, k), s * mix(0.42, 0.585, k ** 0.7));
      return [p[0], p[1] + 0.008, p[2] - 0.006] as V;
    });
    lamps.add(tube(brow, 0.0095, 5));
    for (const [z, a] of [[-2.02, 0.5], [-1.9, 0.54]] as const) {
      const p = skin(z, s * a);
      lamps.add(new THREE.SphereGeometry(0.042, 14, 10).scale(1, 0.55, 1).translate(p[0], p[1] - 0.004, p[2]));
    }
    tails.add(soft(0.16, 0.02, 0.012, 0.005, s * 0.5, 0.37, END + 0.046, 2));
  }

  /* ---- wheel wells, sills, splitter, diffuser, exhausts */
  for (const hub of HUBS) {
    for (const s of [-1, 1]) {
      parts.add(new THREE.CylinderGeometry(ARCH, ARCH, 0.42, low ? 12 : 24, 1, true, -0.5, Math.PI + 1).rotateZ(Math.PI / 2).translate(s * 0.68, BODY.wheelR, hub), DARK);
      parts.add(new THREE.CircleGeometry(ARCH, 20).rotateY((s * Math.PI) / 2).translate(s * 0.48, BODY.wheelR, hub), DARK);
      if (low) continue;
      const rim: V[] = [];
      for (let i = 0; i <= 14; i++) {
        const z = hub + Math.cos((i / 14) * Math.PI) * (ARCH - 0.012);
        const p = skin(z, s);
        rim.push([p[0] + s * 0.002, p[1], p[2]]);
      }
      parts.add(tube(rim, 0.013, 5), SATIN);
      parts.add(soft(0.05, 0.13, 0.07, 0.015, s * (BODY.hubX - 0.02), BODY.wheelR + 0.1, hub + 0.1, 3), CALIPER);
    }
  }
  parts.add(new THREE.BoxGeometry(1.5, 0.03, 4.1).translate(0, SILL - 0.01, 0), DARK);
  for (const s of [-1, 1]) {
    parts.add(soft(0.07, 0.06, 1.78, 0.02, s * 0.83, SILL - 0.005, -0.01, 4), SATIN);
    if (!low) {
      parts.add(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 18, 1, true).rotateX(Math.PI / 2).translate(s * 0.42, 0.29, END + 0.06), CHROME);
      parts.add(new THREE.CircleGeometry(0.043, 18).translate(s * 0.42, 0.29, END + 0.02), DARK);
    }
  }
  parts.add(soft(1.36, 0.028, 0.26, 0.012, 0, 0.13, -END + 0.03, 4), SATIN);
  if (!low) {
    for (let i = 0; i < 5; i++) parts.add(new THREE.BoxGeometry(0.012, 0.13, 0.16).translate((i - 2) * 0.13, 0.3, END + 0.05), SATIN);
    for (let i = 0; i < 4; i++) parts.add(soft(0.72 - i * 0.03, 0.01, 0.014, 0.004, 0, 0.225 + i * 0.045, -END - 0.055, 2), SATIN);
    // Badge, plates.
    parts.add(new THREE.CylinderGeometry(0.03, 0.03, 0.008, 20).rotateX(1.15).translate(0, skinY(-2.1, 0) + 0.004, -2.1), CHROME);
    parts.add(soft(0.42, 0.1, 0.012, 0.004, 0, 0.46, END + 0.092, 2), [0xeef0ea, 0.5, 0]);
    // Boot lip that lifts into a small wing.
    paint.add(tube(Array.from({ length: 11 }, (_, i) => {
      const x = (i / 10 - 0.5) * 1.36;
      return [x, skinY(END - 0.1, x) + 0.018, END - 0.09] as V;
    }), 0.022, 8));
    // Shut lines: bonnet, boot and doors.
    const line = (pts: V[]): void => void parts.add(tube(pts.map(([x, y, z]) => [x, y + 0.0005, z]), 0.0035, 4), DARK);
    for (const s of [-1, 1]) line(Array.from({ length: 12 }, (_, i) => skin(mix(-2.08, -0.98, i / 11), s * mix(0.36, 0.5, (i / 11) ** 0.6))));
    line(Array.from({ length: 11 }, (_, i) => skin(1.5, mix(-0.5, 0.5, i / 10))));
    for (const s of [-1, 1]) {
      for (const z of DOOR_Z) line(Array.from({ length: 9 }, (_, i) => skin(z, s * mix(0.955, 0.56, i / 8))));
      line(Array.from({ length: 9 }, (_, i) => skin(mix(DOOR_Z[0], DOOR_Z[1], i / 8), s * 0.955)));
    }
    // Air outlet behind the front wheel.
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      const p = skin(-0.82 + i * 0.045, s * 0.76);
      parts.add(new THREE.BoxGeometry(0.012, 0.13 - i * 0.015, 0.018).rotateX(0.35).translate(p[0], p[1], p[2]), BLACK);
    }
  }

  /* ---- mirrors and handles; the left ones ride on the door */
  for (const s of [-1, 1]) {
    const own = s < 0 && !low;
    const z = -0.52;
    const at = skin(z, s * 0.56);
    (own ? doorPaint : paint).add(new THREE.SphereGeometry(0.1, 16, 12).scale(0.95, 0.62, 0.62).translate(at[0] + s * 0.13, at[1] + 0.13, z));
    (own ? doorParts : parts)
      .add(new THREE.CircleGeometry(0.075, 18).scale(1.05, 0.66, 1).translate(at[0] + s * 0.13, at[1] + 0.13, z + 0.063), CHROME)
      .add(soft(0.1, 0.02, 0.045, 0.008, at[0] + s * 0.06, at[1] + 0.075, z, 3), BLACK);
    if (low) continue;
    const h = skin(0.3, s * 0.7);
    (own ? doorParts : parts).add(soft(0.02, 0.022, 0.17, 0.008, h[0] + s * 0.008, h[1], h[2], 3), CHROME);
  }

  if (!low) cabin(parts, doorParts);

  // Doors are drawn round their hinge, so they can swing.
  const off: V = [-BODY.hinge.x, 0, -BODY.hinge.z];
  return {
    paint: paint.done(false),
    parts: parts.done(),
    glass: glass.done(false),
    lamps: lamps.done(false),
    tails: tails.done(false),
    door: { paint: doorPaint.done(false, off), parts: doorParts.done(true, off), glass: doorGlass.done(false, off) },
    wheel: buildWheel(low),
    helm: buildHelm(),
  };
}

/** What you see through the glass, and all round you in the inside view. */
function cabin(parts: Bag, door: Bag): void {
  parts.add(new THREE.BoxGeometry(1.42, 0.02, 2.3).translate(0, 0.2, 0.25), CARPET);
  for (const x of [BODY.seat.x, -BODY.seat.x]) {
    parts.add(soft(0.46, 0.13, 0.5, 0.05, x, 0.27, BODY.seat.z - 0.12), LEATHER);
    const back = soft(0.46, 0.6, 0.13, 0.055, 0, 0.3, 0).rotateX(0.27).translate(x, 0.28, BODY.seat.z + 0.16);
    parts.add(back, LEATHER);
    parts.add(soft(0.26, 0.15, 0.09, 0.04, 0, 0, 0).rotateX(0.2).translate(x, 0.94, BODY.seat.z + 0.35), LEATHER);
    for (const s of [-1, 1]) {
      parts.add(soft(0.08, 0.11, 0.46, 0.035, x + s * 0.21, 0.34, BODY.seat.z - 0.12, 4), SATIN);
      parts.add(soft(0.075, 0.42, 0.11, 0.035, 0, 0.26, 0, 4).rotateX(0.27).translate(x + s * 0.21, 0.3, BODY.seat.z + 0.12), SATIN);
      parts.add(tube([[x + s * 0.1, 0.35, BODY.seat.z - 0.3], [x + s * 0.1, 0.345, BODY.seat.z - 0.05]], 0.003, 4), STITCH);
    }
  }
  // Dashboard with a hooded dial pack and a screen in the middle.
  parts.add(soft(1.5, 0.2, 0.42, 0.075, 0, 0.74, -0.42, 8), SATIN);
  parts.add(soft(1.46, 0.05, 0.3, 0.02, 0, 0.66, -0.32, 4), LEATHER);
  parts.add(soft(0.34, 0.1, 0.2, 0.04, BODY.helm.x, 0.85, -0.32), SATIN);
  for (const dx of [-0.075, 0.075]) {
    parts.add(new THREE.CylinderGeometry(0.058, 0.058, 0.012, 24).rotateX(Math.PI / 2 - 0.25).translate(BODY.helm.x + dx, 0.855, -0.212), CHROME);
    parts.add(new THREE.CircleGeometry(0.052, 24).rotateX(-0.25).translate(BODY.helm.x + dx, 0.857, -0.203), DARK);
    parts.add(new THREE.BoxGeometry(0.004, 0.044, 0.003).translate(0, 0.02, 0).rotateZ(1.9).rotateX(-0.25).translate(BODY.helm.x + dx, 0.855, -0.198), CALIPER);
  }
  parts.add(soft(0.27, 0.15, 0.016, 0.006, 0, 0, 0, 3).rotateX(-0.3).translate(0.02, 0.88, -0.24), BLACK);
  parts.add(new THREE.PlaneGeometry(0.245, 0.125).rotateX(-0.3).translate(0.02, 0.882, -0.2305), SCREEN);
  for (const x of [-0.62, 0.32, 0.62]) parts.add(new THREE.TorusGeometry(0.036, 0.008, 6, 18).translate(x, 0.76, -0.205), CHROME);
  // Tunnel, gear lever, handbrake.
  parts.add(soft(0.2, 0.22, 1.1, 0.04, 0, 0.33, 0.12), SATIN);
  parts.add(soft(0.17, 0.05, 0.34, 0.02, 0, 0.46, 0.42), LEATHER);
  parts.add(new THREE.CylinderGeometry(0.008, 0.01, 0.13, 8).rotateX(0.2).translate(0, 0.5, 0.06), CHROME).add(new THREE.SphereGeometry(0.026, 14, 10).translate(0, 0.565, 0.073), ALLOY);
  parts.add(new THREE.CylinderGeometry(0.014, 0.016, 0.22, 10).rotateX(-1.15).translate(0.07, 0.49, 0.24), LEATHER);
  for (const [x, w] of [[-0.44, 0.05], [-0.3, 0.07], [-0.2, 0.045]] as const) parts.add(soft(w, 0.09, 0.012, 0.004, 0, 0, 0, 2).rotateX(-0.5).translate(x, 0.31, -0.42), STEEL);
  // Shelf behind the seats, sun visors, mirror.
  parts.add(new THREE.BoxGeometry(1.36, 0.5, 0.02).rotateX(-0.2).translate(0, 0.5, 0.92), CARPET);
  parts.add(new THREE.BoxGeometry(1.3, 0.02, 0.5).translate(0, 0.76, 1.14), CARPET);
  parts.add(soft(0.2, 0.055, 0.02, 0.008, 0, 1.17, -0.2, 3), BLACK).add(new THREE.PlaneGeometry(0.18, 0.042).translate(0, 1.17, -0.189), CHROME);
  // Door linings: right one on the body, left one on the door.
  for (const s of [-1, 1]) {
    const bag = s < 0 ? door : parts;
    bag.add(soft(0.07, 0.05, 0.62, 0.02, s * 0.75, 0.56, 0, 4), SATIN);
    bag.add(soft(0.02, 0.02, 0.12, 0.007, s * 0.755, 0.65, -0.3, 2), CHROME);
    bag.add(new THREE.TorusGeometry(0.075, 0.007, 6, 24).rotateY(Math.PI / 2).translate(s * 0.795, 0.38, -0.4), STEEL);
  }
}
