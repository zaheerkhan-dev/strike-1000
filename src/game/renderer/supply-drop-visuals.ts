/**
 * The supply drop as you see it: the cargo plane, the crate with its lid, the
 * parachute that swings above it and then sinks over the grass, the flare that
 * shows where it is, and the boards when it bursts.
 *
 * Everything is drawn from the numbers in `SupplyDrop`; only what has no part
 * in the rules (cloth lying down, boards, smoke) lives here.
 */
import * as THREE from '../three';
import { SOLIDS } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { supportTop } from '../map/walk';
import { CHUTE, FADE, LID_AT, type Crate, type SupplyDrop } from '../systems/supply-drop';
import { merged } from './bomb-visuals';
import type { PerfProfile } from './perf-config';
import { Puffs } from './puffs';
import { glowDisc } from './spark-cloud';

type Part = [THREE.BufferGeometry, number];

const box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/* ------------------------------------------------------------------- plane */

const OLIVE = 0x77806a;
const BELLY = 0x9aa294;
const DARK = 0x2c3134;
const MARK = 0xe0892a;
/** Where the propellers turn. */
const PROPS = [-3.1, 3.1];
const PROP_AT = { y: 1.25, z: -3.35 };

/** A tube along the flight line. */
const tube = (front: number, back: number, len: number, x: number, y: number, z: number, seg = 14): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(back, front, len, seg).rotateX(Math.PI / 2).translate(x, y, z);

/** A stubby twin with a high wing and its ramp down, nose towards -z. */
function cargoPlane(): THREE.BufferGeometry {
  const parts: Part[] = [
    [new THREE.SphereGeometry(1.25, 14, 10).scale(1, 1, 1.35).translate(0, 0, -4.4), OLIVE],
    [tube(1.25, 1.25, 7.2, 0, 0, -0.8), OLIVE],
    // The tail sweeps up over the open ramp.
    [tube(1.25, 0.42, 5.4, 0, 0, 0).rotateX(-0.17).translate(0, 0.46, 5.4), OLIVE],
    [box(1.7, 0.08, 2.6, 0, 0, 0).rotateX(0.42).translate(0, -1.35, 4.2), DARK],
    [box(1.75, 1.3, 0.1, 0, -0.35, 3.0), 0x0c0e0f],
    [box(2, 0.12, 7, 0, -1.2, -1), BELLY],
    // Wing with raked tips, tail with two fins.
    [box(14.6, 0.24, 1.9, 0, 1.3, -1.5), OLIVE],
    [box(1.2, 0.18, 1.4, 7.8, 1.32, -1.35), MARK],
    [box(1.2, 0.18, 1.4, -7.8, 1.32, -1.35), MARK],
    [box(5.4, 0.14, 1.1, 0, 1.05, 7.6), OLIVE],
    [box(0.14, 1.9, 1.3, 2.7, 1.5, 7.7), OLIVE],
    [box(0.14, 1.9, 1.3, -2.7, 1.5, 7.7), OLIVE],
    [box(0.16, 0.5, 1.32, 2.7, 2.1, 7.7), MARK],
    [box(0.16, 0.5, 1.32, -2.7, 2.1, 7.7), MARK],
    // Cockpit glass, and the wheels it never puts away.
    [box(1.7, 0.55, 0.9, 0, 0.72, -5), 0x22343d],
    [box(0.12, 0.8, 0.12, 1.2, -1.4, -0.6), DARK],
    [box(0.12, 0.8, 0.12, -1.2, -1.4, -0.6), DARK],
    [new THREE.CylinderGeometry(0.42, 0.42, 0.26, 12).rotateZ(Math.PI / 2).translate(1.35, -1.8, -0.6), 0x141617],
    [new THREE.CylinderGeometry(0.42, 0.42, 0.26, 12).rotateZ(Math.PI / 2).translate(-1.35, -1.8, -0.6), 0x141617],
    [new THREE.SphereGeometry(0.13, 8, 6).translate(-8.4, 1.32, -1.6), 0xff3a2a],
    [new THREE.SphereGeometry(0.13, 8, 6).translate(8.4, 1.32, -1.6), 0x35e05a],
  ];
  for (const x of PROPS) {
    parts.push([tube(0.46, 0.34, 2.6, x, PROP_AT.y - 0.05, -1.9, 12), DARK]);
    parts.push([tube(0.5, 0.5, 0.3, x, PROP_AT.y, -3.1, 14), BELLY]);
    parts.push([new THREE.ConeGeometry(0.2, 0.45, 10).rotateX(-Math.PI / 2).translate(x, PROP_AT.y, -3.5), MARK]);
  }
  return merged(parts);
}

const propeller = (): THREE.BufferGeometry =>
  merged([0, 1, 2].map((i): Part => [box(0.16, 1.25, 0.05, 0, 0.66, 0).rotateZ((i / 3) * Math.PI * 2), DARK]));

/* ------------------------------------------------------------------- crate */

const W = 1;
const H = 0.78;
const D = 0.8;
const BOARDS = [0x9c7444, 0x8f6a3c, 0xa67d4b, 0x876338];
const POST = 0x6b4d29;
const STEEL = 0x8d959b;

/** Skids and floor, and what is packed on it. */
function crateBase(): THREE.BufferGeometry {
  return merged([
    [box(0.1, 0.09, D, -0.34, 0.045, 0), POST],
    [box(0.1, 0.09, D, 0.34, 0.045, 0), POST],
    [box(W, 0.04, D, 0, 0.11, 0), BOARDS[1]],
  ]);
}

function crateGoods(): THREE.BufferGeometry {
  const parts: Part[] = [
    [box(0.4, 0.3, 0.62, -0.23, 0.29, 0), 0x55603d],
    [box(0.42, 0.03, 0.64, -0.23, 0.45, 0), 0x3f482d],
    [box(0.08, 0.03, 0.2, -0.23, 0.48, 0), DARK],
    [box(0.36, 0.22, 0.3, 0.24, 0.25, -0.17), 0xe9e6dc],
    [box(0.2, 0.012, 0.06, 0.24, 0.366, -0.17), 0x2f9a58],
    [box(0.06, 0.012, 0.2, 0.24, 0.367, -0.17), 0x2f9a58],
    [box(0.38, 0.16, 0.26, 0.24, 0.22, 0.18), 0x2f3a44],
  ];
  for (const x of [0.14, 0.24, 0.34]) parts.push([new THREE.CylinderGeometry(0.035, 0.035, 0.15, 8).translate(x, 0.37, 0.18), 0x66704a]);
  return merged(parts);
}

function crateWalls(): THREE.BufferGeometry {
  const parts: Part[] = [];
  const rows = 4;
  const tall = (H - 0.13) / rows;
  for (const s of [-1, 1]) {
    // Dark behind, so the gaps between boards read as gaps.
    parts.push([box(W - 0.04, H - 0.14, 0.02, 0, 0.13 + (H - 0.14) / 2, s * (D / 2 - 0.05)), 0x2a1f13]);
    parts.push([box(0.02, H - 0.14, D - 0.04, s * (W / 2 - 0.05), 0.13 + (H - 0.14) / 2, 0), 0x2a1f13]);
    for (let i = 0; i < rows; i++) {
      const y = 0.13 + tall * (i + 0.5);
      parts.push([box(W - 0.02, tall - 0.016, 0.03, 0, y, s * (D / 2 - 0.025)), BOARDS[(i + (s > 0 ? 0 : 2)) % 4]]);
      parts.push([box(0.03, tall - 0.016, D - 0.08, s * (W / 2 - 0.025), y, 0), BOARDS[(i + (s > 0 ? 1 : 3)) % 4]]);
    }
    for (const t of [-1, 1]) parts.push([box(0.09, H - 0.1, 0.09, s * (W / 2 - 0.035), 0.1 + (H - 0.1) / 2, t * (D / 2 - 0.035)), POST]);
    for (const x of [-0.27, 0.27]) {
      parts.push([box(0.055, H - 0.1, 0.012, x, 0.1 + (H - 0.1) / 2, s * (D / 2 - 0.004)), STEEL]);
      parts.push([box(0.03, 0.03, 0.02, x, H - 0.1, s * (D / 2 + 0.004)), 0x4d5459]);
    }
    // An orange plate with a white arrow: this way up.
    parts.push([box(0.3, 0.26, 0.01, 0, 0.44, s * (D / 2 - 0.004)), MARK]);
    parts.push([box(0.05, 0.13, 0.01, 0, 0.41, s * (D / 2 + 0.002)), 0xf6f1e4]);
    for (const t of [-1, 1]) parts.push([box(0.12, 0.04, 0.01, 0, 0, 0).rotateZ(-t * 0.8).translate(t * 0.04, 0.485, s * (D / 2 + 0.002)), 0xf6f1e4]);
  }
  return merged(parts);
}

/** Its middle at the origin. */
function crateLid(): THREE.BufferGeometry {
  const parts: Part[] = [];
  for (let i = 0; i < 4; i++) parts.push([box(W + 0.04, 0.035, (D + 0.04) / 4 - 0.014, 0, 0, -D / 2 + ((i + 0.5) * (D + 0.04)) / 4 - 0.02), BOARDS[i]]);
  for (const x of [-0.42, 0.42]) parts.push([box(0.08, 0.03, D, x, 0.03, 0), POST]);
  for (const x of [-0.27, 0.27]) {
    parts.push([box(0.055, 0.012, D + 0.05, x, 0.024, 0), STEEL]);
    for (const s of [-1, 1]) parts.push([box(0.055, 0.1, 0.012, x, -0.03, s * (D / 2 + 0.022)), STEEL]);
  }
  // The rings the parachute is hooked to.
  for (const x of [-0.42, 0.42]) for (const z of [-0.3, 0.3]) parts.push([new THREE.TorusGeometry(0.04, 0.01, 5, 10).translate(x, 0.075, z), STEEL]);
  return merged(parts);
}

/* --------------------------------------------------------------- parachute */

const GORES = 16;
const ROWS = 6;
/** Points of one gore: both seams and the bulge between them, from the vent down to the skirt. */
const ACROSS = 3;
const POINTS = GORES * ACROSS * (ROWS + 1);
const SKIRT = Math.PI * 0.47;

/** Seconds the cloth takes to lie down, how long it lies there, and how long it takes to go. */
const SINK = 2.4;
const LIES = 13;
const CLOTH_FADE = 2;

const smooth = (v: number): number => {
  const k = Math.max(0, Math.min(1, v));
  return k * k * (3 - 2 * k);
};

function clothGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const at = new THREE.BufferAttribute(new Float32Array(POINTS * 3), 3);
  at.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', at);
  const color = new Float32Array(POINTS * 3);
  const c = new THREE.Color();
  const index: number[] = [];
  for (let gore = 0; gore < GORES; gore++) {
    for (let u = 0; u < ACROSS; u++) {
      for (let r = 0; r <= ROWS; r++) {
        const n = (gore * ACROSS + u) * (ROWS + 1) + r;
        c.setHex(gore % 2 ? 0xe8762c : 0xf3ecdc);
        // The vent and the hem are sewn in the other colour.
        if (r === 0) c.setHex(0xb8551c);
        color.set([c.r, c.g, c.b], n * 3);
        if (u === ACROSS - 1 || r === ROWS) continue;
        const next = n + ROWS + 1;
        index.push(n, next, n + 1, next, next + 1, n + 1);
      }
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(POINTS * 3), 3));
  g.setIndex(index);
  return g;
}

/* ------------------------------------------------------------------ system */

/** A board or the lid, thrown about and coming to rest. */
interface Loose { on: boolean; at: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; size: THREE.Vector3; down: boolean; flat: number }

const LOOSE = 14;
const loose = (): Loose => ({ on: false, at: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), size: new THREE.Vector3(1, 1, 1), down: false, flat: 0.02 });
/** Lines from the canopy to the knot, then four straps from the knot to the crate. */
const LINES = CHUTE.lines + 4;

export class SupplyVisuals {
  readonly group = new THREE.Group();
  private wood: THREE.MeshStandardMaterial;
  private plane = new THREE.Group();
  private props: THREE.Mesh[] = [];
  private crate = new THREE.Group();
  private walls: THREE.Mesh;
  private goods: THREE.Mesh;
  private lid: THREE.Mesh;
  private boards: THREE.InstancedMesh;
  private pieces: Loose[] = [];
  private top = loose();
  private cloth: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private spots: Float32Array;
  /** Where each point of the cloth was at touchdown, and where it comes to lie. */
  private hung = new Float32Array(POINTS * 3);
  private laid = new Float32Array(POINTS * 3);
  /** Seconds since touchdown, or -1 when there is no cloth on the ground. */
  private clothT = -1;
  private cords: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private cord = new Float32Array(LINES * 6);
  private flare = new THREE.Group();
  private glow: THREE.Sprite;
  private smoke: Puffs;
  private smokeWait = 0;
  private shadow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private clock = 0;
  private fine: boolean;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();

  constructor(private drop: SupplyDrop, profile: PerfProfile, private reducedFx: () => boolean) {
    this.group.name = 'supply drop';
    this.fine = profile.id !== 'turbo';
    const painted = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x3a4248, emissiveIntensity: 0.4 });
    this.plane.add(new THREE.Mesh(cargoPlane(), painted));
    const blades = propeller();
    for (const x of PROPS) {
      const p = new THREE.Mesh(blades, painted);
      p.position.set(x, PROP_AT.y, PROP_AT.z);
      this.props.push(p);
      this.plane.add(p);
    }

    this.wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05 });
    this.walls = new THREE.Mesh(crateWalls(), this.wood);
    this.goods = new THREE.Mesh(crateGoods(), this.wood);
    this.crate.add(new THREE.Mesh(crateBase(), this.wood), this.goods, this.walls);
    this.lid = new THREE.Mesh(crateLid(), this.wood);
    this.boards = new THREE.InstancedMesh(merged([[box(1, 0.03, 0.15, 0, 0, 0), BOARDS[0]]]), this.wood, LOOSE);
    this.boards.frustumCulled = false;
    for (let i = 0; i < LOOSE; i++) this.pieces.push(loose());

    this.cloth = new THREE.Mesh(clothGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x4a3f34, emissiveIntensity: 0.5 }));
    this.cloth.frustumCulled = false;
    this.spots = this.cloth.geometry.attributes.position.array as Float32Array;
    const thread = new THREE.BufferGeometry();
    const ends = new THREE.BufferAttribute(this.cord, 3);
    ends.setUsage(THREE.DynamicDrawUsage);
    thread.setAttribute('position', ends);
    this.cords = new THREE.LineSegments(thread, new THREE.LineBasicMaterial({ color: 0xe9e2d2 }));
    this.cords.frustumCulled = false;

    const stick = new THREE.Mesh(merged([
      [new THREE.CylinderGeometry(0.022, 0.022, 0.24, 8).rotateZ(Math.PI / 2), 0xc23a26],
      [new THREE.CylinderGeometry(0.024, 0.024, 0.04, 8).rotateZ(Math.PI / 2).translate(-0.12, 0, 0), 0xf0e8d8],
    ]), painted);
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowDisc(), color: 0xff5a2e, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.glow.position.x = 0.14;
    this.flare.add(stick, this.glow);

    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowDisc(), color: 0x000000, transparent: true, depthWrite: false }));
    this.shadow.renderOrder = 1;
    this.smoke = new Puffs(this.fine ? 170 : 80);
    this.group.add(this.plane, this.crate, this.lid, this.boards, this.cloth, this.cords, this.flare, this.shadow, this.smoke.mesh);

    drop.onLand = (c, speed) => this.landed(c, speed);
    drop.onLid = (c) => this.throwLid(c, 1);
    drop.onSmash = (c) => this.burst(c);
    this.reset();
  }

  reset(): void {
    this.clothT = -1;
    this.top.on = false;
    for (const p of this.pieces) p.on = false;
    this.smoke.clear();
    for (const o of [this.plane, this.crate, this.lid, this.boards, this.cloth, this.cords, this.flare, this.shadow]) o.visible = false;
  }

  /* --------------------------------------------------------------- moments */

  private landed(c: Crate, speed: number): void {
    const n = this.fine ? 16 : 8;
    this.smoke.burst(n, 0.5, 1.6 + speed * 0.25, { x: c.x, y: c.y + 0.1, z: c.z, vy: 0.5, size: 0.4, grow: 1.7, seconds: 1.3, color: 0xa89479, alpha: 0.5, fall: 0.2, drag: 2.6 });
    // The cloth lets go of the air and settles downwind, clear of the crate.
    this.hung.set(this.spots);
    const wind = Math.atan2(-0.8, 0.6) + (c.turn % 1) - 0.5;
    const mx = c.x + Math.cos(wind) * 3;
    const mz = c.z + Math.sin(wind) * 3;
    this.eachPoint((n3, a, r) => {
      const out = r * 2.7 * (1 + 0.13 * Math.sin(a * 3 + c.turn));
      this.laid[n3] = mx + Math.cos(a) * out;
      this.laid[n3 + 1] = c.to.y + 0.035 + 0.17 * Math.abs(Math.sin(a * 4 + r * 7 + c.turn)) * (1 - 0.75 * r * r);
      this.laid[n3 + 2] = mz + Math.sin(a) * out;
    });
    this.clothT = 0;
  }

  /** `hard`: 1 for a pair of hands, more when the crate bursts. */
  private throwLid(c: Crate, hard: number): void {
    const p = this.top;
    const a = c.turn + Math.PI / 2;
    p.on = true;
    p.down = false;
    p.flat = 0.03;
    p.at.set(c.x, c.y + H + 0.02, c.z);
    p.r.set(0, -c.turn, 0);
    p.v.set(Math.cos(a) * 1.9 * hard, 3.1 + hard * 0.5, Math.sin(a) * 1.9 * hard);
    p.w.set(5.5 * hard, 1.4, 2.2 * hard);
  }

  private burst(c: Crate): void {
    if (!this.top.on) this.throwLid(c, 1.5);
    this.pieces.forEach((p, i) => {
      const a = (i / LOOSE) * Math.PI * 2 + Math.random() * 0.4;
      const fast = 1.6 + Math.random() * 2.8;
      p.on = true;
      p.down = false;
      p.flat = 0.02;
      p.size.set(0.35 + Math.random() * 0.6, 1, 0.6 + Math.random() * 0.5);
      p.at.set(c.x + Math.cos(a) * 0.4, c.y + 0.15 + Math.random() * 0.5, c.z + Math.sin(a) * 0.4);
      p.v.set(Math.cos(a) * fast, 1.5 + Math.random() * 3, Math.sin(a) * fast);
      p.r.set(Math.random() * 3, a, Math.random() * 3);
      p.w.set(Math.random() * 16 - 8, Math.random() * 10 - 5, Math.random() * 16 - 8);
    });
    this.smoke.burst(this.fine ? 12 : 6, 0.4, 2.6, { x: c.x, y: c.y + 0.3, z: c.z, vy: 0.8, size: 0.35, grow: 1.4, seconds: 1.1, color: 0x9c8462, alpha: 0.5, fall: 0.4, drag: 2.4 });
  }

  private tumble(p: Loose, dt: number): void {
    if (!p.on || p.down) return;
    p.v.y -= 9.8 * dt;
    p.at.addScaledVector(p.v, dt);
    p.r.x += p.w.x * dt;
    p.r.y += p.w.y * dt;
    p.r.z += p.w.z * dt;
    if (p.v.y > 0) return;
    const floor = supportTop(solidsNear(SOLIDS, p.at.x, p.at.z), p.at.x, p.at.z, 0.05, p.at.y + 0.2) + p.flat;
    if (p.at.y > floor) return;
    p.at.y = floor;
    if (p.v.y < -1.6) {
      // One more hop, losing most of its spin.
      p.v.multiplyScalar(0.42);
      p.v.y = -p.v.y * 0.6;
      p.w.multiplyScalar(0.4);
      return;
    }
    p.r.x = Math.round(p.r.x / Math.PI) * Math.PI;
    p.r.z = Math.round(p.r.z / Math.PI) * Math.PI;
    p.down = true;
  }

  /* ----------------------------------------------------------------- cloth */

  /** Every point: its place in the arrays, its angle, and 0 at the vent .. 1 at the skirt. */
  private eachPoint(fn: (n3: number, a: number, r: number, u: number, gore: number) => void): void {
    let n = 0;
    for (let gore = 0; gore < GORES; gore++) {
      for (let u = 0; u < ACROSS; u++) {
        const a = ((gore + u / (ACROSS - 1)) / GORES) * Math.PI * 2;
        for (let r = 0; r <= ROWS; r++, n += 3) fn(n, a, 0.07 + (0.93 * r) / ROWS, u, gore);
      }
    }
  }

  /** In the air: a half ball of cloth, or a flapping rag when it is not open. */
  private fly(c: Crate, at: THREE.Vector3): void {
    const o = c.open;
    const t = this.clock;
    const lx = -Math.sin(c.sx);
    const lz = -Math.sin(c.sz);
    const breath = 1 + 0.025 * Math.sin(t * 4.3);
    this.eachPoint((n3, a, r, u, gore) => {
      const th = r * SKIRT;
      const bulge = u === 1 ? 1.03 : 0.95;
      // Gores with a hole in them flap.
      const torn = (gore * 7) % GORES < c.holes * 2 ? 0.16 * r * Math.sin(t * 23 + gore) : 0;
      const wide = CHUTE.radius * Math.sin(th) * bulge * breath * (0.06 + 0.94 * o) + torn + (1 - o) * 0.1 * r * Math.sin(t * 19 + a * 3);
      const up = CHUTE.rim + CHUTE.height * Math.cos(th) * o + (1 - r) * 2.8 * (1 - o) + torn * 0.6;
      this.spots[n3] = at.x + lx * up + Math.cos(a) * wide;
      this.spots[n3 + 1] = at.y + up;
      this.spots[n3 + 2] = at.z + lz * up + Math.sin(a) * wide;
    });
  }

  /** On the way to the grass: the skirt touches first, the crown comes down last. */
  private sink(): void {
    const k = (this.clothT / SINK) * 1.5;
    this.eachPoint((n3, a, r) => {
      const own = k - (1 - r) * 0.42 - 0.06 * Math.sin(a * 2);
      const side = smooth(own);
      const down = Math.min(1, Math.max(0, own)) ** 1.6;
      const { spots, hung, laid } = this;
      spots[n3] = hung[n3] + (laid[n3] - hung[n3]) * side;
      spots[n3 + 1] = hung[n3 + 1] + (laid[n3 + 1] - hung[n3 + 1]) * down;
      spots[n3 + 2] = hung[n3 + 2] + (laid[n3 + 2] - hung[n3 + 2]) * side;
    });
  }

  private tie(c: Crate, at: THREE.Vector3): void {
    const lx = -Math.sin(c.sx);
    const lz = -Math.sin(c.sz);
    const down = c.phase === 'down';
    const knot = this.b.set(at.x + lx * CHUTE.knot, at.y + CHUTE.knot, at.z + lz * CHUTE.knot);
    // On the ground the lines lie from the crate's edge to the cloth.
    if (down) knot.y = at.y + H + (CHUTE.knot - H) * Math.max(0, 1 - this.clothT / 0.7) - H * smooth((this.clothT - 0.5) / 1.2) * 0.85;
    const put = (i: number, x: number, y: number, z: number, x2: number, y2: number, z2: number): void => this.cord.set([x, y, z, x2, y2, z2], i * 6);
    for (let i = 0; i < CHUTE.lines; i++) {
      // Line i is sewn to a seam of its own, right on the skirt.
      const n = (((i * GORES) / CHUTE.lines) * ACROSS * (ROWS + 1) + ROWS) * 3;
      const x = this.spots[n];
      const y = this.spots[n + 1];
      const z = this.spots[n + 2];
      if (c.lines[i]) put(i, x, y, z, knot.x, knot.y, knot.z);
      else if (down) put(i, x, y, z, x, y, z);
      else put(i, x, y, z, x + Math.sin(this.clock * 9 + i) * 0.4, y - 1.6, z + Math.cos(this.clock * 7 + i) * 0.4);
    }
    for (let i = 0; i < 4; i++) {
      this.a.set(i < 2 ? -0.42 : 0.42, H, i % 2 ? 0.3 : -0.3).applyQuaternion(this.crate.quaternion).add(at);
      if (down) put(CHUTE.lines + i, 0, 0, 0, 0, 0, 0);
      else put(CHUTE.lines + i, knot.x, knot.y, knot.z, this.a.x, this.a.y, this.a.z);
    }
    this.cords.geometry.attributes.position.needsUpdate = true;
  }

  private drawCloth(dt: number, c: Crate | null, at: THREE.Vector3): void {
    const flying = !!c && c.phase !== 'down' && c.phase !== 'free';
    if (flying && c) this.fly(c, at);
    else if (this.clothT >= 0) {
      const before = this.clothT;
      this.clothT += dt;
      if (this.clothT > LIES + CLOTH_FADE) this.clothT = -1;
      else if (before < SINK) this.sink();
    }
    const left = flying ? 1 : this.clothT < 0 ? 0 : Math.min(1, (LIES + CLOTH_FADE - this.clothT) / CLOTH_FADE);
    this.cloth.visible = left > 0;
    this.cords.visible = !!c && left > 0 && (flying || this.clothT < LIES);
    if (this.cords.visible && c) this.tie(c, at);
    if (!this.cloth.visible) return;
    this.cloth.material.opacity = left;
    this.cloth.material.transparent = left < 1;
    if (flying || this.clothT < SINK + 0.1) {
      this.cloth.geometry.attributes.position.needsUpdate = true;
      this.cloth.geometry.computeVertexNormals();
    }
  }

  /* ----------------------------------------------------------------- frame */

  /** `alpha`: how far this frame is between two steps of the rules. */
  update(dt: number, alpha: number, wind: number): void {
    const { plane, crate: c, stopped } = this.drop;
    const step = stopped ? 0 : dt;
    this.clock += step;

    this.plane.visible = !!plane;
    if (plane) {
      const along = stopped ? plane.along : plane.was + (plane.along - plane.was) * alpha;
      this.plane.position.set(plane.from.x + plane.dx * along, plane.y + Math.sin(this.clock * 0.8) * 0.3, plane.from.z + plane.dz * along);
      this.plane.rotation.set(0, Math.atan2(-plane.dx, -plane.dz), Math.sin(this.clock * 0.7) * 0.04, 'YXZ');
      for (const p of this.props) p.rotation.z += 41 * step;
    }

    this.crate.visible = !!c;
    this.shadow.visible = !!c;
    if (!c) {
      this.lid.visible = this.boards.visible = this.flare.visible = false;
      this.top.on = false;
      for (const p of this.pieces) p.on = false;
      this.drawCloth(step, null, this.a);
      this.smoke.update(step);
      return;
    }

    const at = this.crate.position;
    const k = stopped && c.phase !== 'down' ? 1 : alpha;
    at.set(c.was.x + (c.x - c.was.x) * k, c.was.y + (c.y - c.was.y) * k, c.was.z + (c.z - c.was.z) * k);
    // It leans with its lines, and turns slowly under them.
    const spin = c.phase === 'down' ? 0 : Math.min(1, (c.y - c.to.y) / 6) * Math.sin(c.t * 0.5) * 0.7;
    const rock = c.phase === 'down' ? 0 : Math.sin(c.t * 6) * 0.16 * (1 - c.open);
    this.a.set(-Math.sin(c.sx) + rock, 1, -Math.sin(c.sz)).normalize();
    this.crate.quaternion.setFromUnitVectors(this.b.set(0, 1, 0), this.a).multiply(this.q.setFromAxisAngle(this.b, -c.turn + spin));
    this.walls.visible = !c.smashed;
    this.goods.visible = c.full && (c.lidOff || c.smashed);

    const fade = Math.max(0, Math.min(1, 1 + c.left / FADE));
    this.wood.opacity = fade;
    this.wood.transparent = fade < 1;

    /* the lid: hooked down, tugged at, then gone */
    this.lid.visible = true;
    if (this.top.on) {
      this.tumble(this.top, dt);
      this.lid.position.copy(this.top.at);
      this.lid.rotation.copy(this.top.r);
    } else {
      const tug = c.openT >= 0 ? Math.min(1, c.openT / LID_AT) : 0;
      this.lid.quaternion.copy(this.crate.quaternion).multiply(this.q.setFromAxisAngle(this.b.set(1, 0, 0), tug * 0.09 * (1 + Math.sin(c.openT * 60) * 0.5)));
      this.lid.position.copy(this.a.set(0, H + 0.02 + tug * 0.03, 0).applyQuaternion(this.crate.quaternion).add(at));
    }

    this.boards.visible = c.smashed;
    if (c.smashed) {
      this.pieces.forEach((p, i) => {
        this.tumble(p, dt);
        if (p.on) this.m.compose(p.at, this.q.setFromEuler(p.r), p.size);
        else this.m.makeScale(0, 0, 0);
        this.boards.setMatrixAt(i, this.m);
      });
      this.boards.instanceMatrix.needsUpdate = true;
    }

    /* its shadow: wide and faint under the canopy, small and dark on the ground */
    const high = Math.max(0, at.y - c.to.y);
    const near = 1 - Math.min(1, high / 46);
    this.shadow.position.set(at.x, (high < 0.05 || c.phase === 'down' ? at.y : c.to.y) + 0.02, at.z);
    this.shadow.scale.setScalar(c.phase === 'down' ? 2 : 1.8 + c.open * 4.6 * (0.55 + 0.45 * near));
    this.shadow.material.opacity = (c.phase === 'down' ? 0.6 : 0.12 + 0.4 * near * near) * fade;

    this.drawCloth(step, c, at);
    this.burn(c, step, wind);
    this.smoke.update(step);
  }

  /** The flare beside it: a hard red point and a thin column of smoke that leans with the wind. */
  private burn(c: Crate, dt: number, wind: number): void {
    const lit = c.phase === 'down' && c.full && c.left > 0;
    this.flare.visible = c.phase === 'down' && c.left > -FADE * 0.5;
    if (!this.flare.visible) return;
    const x = c.x + Math.cos(c.turn + 2.4) * 0.95;
    const z = c.z + Math.sin(c.turn + 2.4) * 0.95;
    this.flare.position.set(x, c.y + 0.025, z);
    this.flare.rotation.y = c.turn;
    this.glow.visible = lit;
    if (!lit) return;
    this.glow.scale.setScalar(0.42 + Math.random() * 0.16);
    this.smokeWait -= dt;
    if (dt <= 0 || this.smokeWait > 0) return;
    this.smokeWait = this.fine && !this.reducedFx() ? 0.075 : 0.16;
    this.smoke.add({
      x: x + Math.random() * 0.06, y: c.y + 0.1, z: z + Math.random() * 0.06,
      vx: wind * 0.9 + (Math.random() - 0.5) * 0.25, vy: 2.7 + Math.random() * 0.5, vz: -wind * 1.1 + (Math.random() - 0.5) * 0.25,
      size: 0.28, grow: 2.3 + Math.random() * 0.8, seconds: 7 + Math.random() * 2, color: 0xe8502c, alpha: 0.62, fall: -0.02, drag: 0.09,
    });
  }

  dispose(): void {
    this.drop.onLand = this.drop.onLid = null;
    this.drop.onSmash = null;
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      // Sprites share one geometry between all of them.
      if (m.geometry && !(o as THREE.Sprite).isSprite) m.geometry.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
    this.boards.dispose();
    this.smoke.dispose();
    this.group.removeFromParent();
  }
}
