/**
 * Breaking glass. A pane cracks outward from where it was struck: spokes and
 * rings, like the real thing. The middle is knocked out along the shot, the
 * rest lets go piece by piece and falls, and a few teeth stay in the frame.
 * Pieces lie on the floor until newer ones need the room.
 */
import * as THREE from '../three';
import { ACTIVE_MAP, SOLIDS } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { supportTop } from '../map/walk';
import type { AABB } from '../types';

/** Where a pane was struck, and which way and how hard, in m/s. */
export interface GlassHit {
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  force: number;
}

/** Broken panes that keep their pieces. */
const KEEP = 12;
const CHIPS = 420;
const G = 9.8;
const UP = new THREE.Vector3(0, 1, 0);

interface Shard {
  /** Outline round its own middle, in the plane of the pane. */
  pts: number[];
  /** First vertex in the pane's buffer. */
  at: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  /** Seconds until it lets go; Infinity for a tooth in the frame. */
  wait: number;
  floor: number;
  size: number;
  /** Lying down: how it will lie, and for how long it has been settling. */
  flat: THREE.Quaternion | null;
  settle: number;
  done: boolean;
}

interface Broken {
  mesh: THREE.Mesh;
  shards: Shard[];
  /** Plane of the pane: 0 seen along x, 1 along y, 2 along z. */
  axis: number;
  thick: number;
  t: number;
  frame: number;
  live: boolean;
}

const rnd = (a: number, b: number): number => a + (b - a) * Math.random();

/** Cut a polygon to one side of a line: keep where `s * p[k] <= s * at`. */
function cut(poly: number[], k: 0 | 1, at: number, s: 1 | -1): number[] {
  const out: number[] = [];
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = [poly[i * 2], poly[i * 2 + 1]];
    const b = [poly[j * 2], poly[j * 2 + 1]];
    const inA = s * (at - a[k]) >= 0;
    const inB = s * (at - b[k]) >= 0;
    if (inA) out.push(a[0], a[1]);
    if (inA !== inB) {
      const t = (at - a[k]) / (b[k] - a[k]);
      out.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    }
  }
  return out;
}

/** Pieces of a `w` by `h` pane struck at (cx, cy); corner at 0,0. */
function fracture(w: number, h: number, cx: number, cy: number, few: boolean): number[][] {
  const spokes = few ? 9 : 13;
  const far = Math.hypot(w, h);
  const radii = [0, rnd(0.035, 0.06)];
  while (radii[radii.length - 1] < far) radii.push(radii[radii.length - 1] * rnd(1.75, few ? 2.8 : 2.3) + 0.03);
  const turn = Math.random() * 6.28;
  const angle = Array.from({ length: spokes }, (_, i) => turn + ((i + rnd(-0.32, 0.32)) / spokes) * Math.PI * 2);
  // Neighbouring pieces share their corners, so the cracked pane has no gaps.
  const at = radii.map((r, ring) => angle.map((a) => {
    const rr = ring === 0 ? 0 : r * rnd(0.84, 1.16);
    const aa = a + rnd(-0.06, 0.06);
    return [cx + Math.cos(aa) * rr, cy + Math.sin(aa) * rr] as const;
  }));
  const out: number[][] = [];
  const add = (...c: (readonly [number, number])[]): void => {
    let poly = c.flat();
    poly = cut(poly, 0, 0, -1);
    poly = cut(poly, 0, w, 1);
    poly = cut(poly, 1, 0, -1);
    poly = cut(poly, 1, h, 1);
    if (poly.length < 6) return;
    let area = 0;
    for (let i = 0; i < poly.length; i += 2) {
      const j = (i + 2) % poly.length;
      area += poly[i] * poly[j + 1] - poly[j] * poly[i + 1];
    }
    if (Math.abs(area) > 0.00012) out.push(area < 0 ? flip(poly) : poly);
  };
  for (let r = 0; r + 1 < at.length; r++) {
    for (let i = 0; i < spokes; i++) {
      const j = (i + 1) % spokes;
      const [a, b, c, d] = [at[r][i], at[r + 1][i], at[r + 1][j], at[r][j]];
      if (r === 0) add(a, b, c);
      else if (Math.random() < 0.55) {
        add(a, b, c);
        add(a, c, d);
      } else add(a, b, c, d);
    }
  }
  return out;
}

const flip = (poly: number[]): number[] => {
  const out: number[] = [];
  for (let i = poly.length - 2; i >= 0; i -= 2) out.push(poly[i], poly[i + 1]);
  return out;
};

export class GlassShards {
  readonly group = new THREE.Group();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 0.05, metalness: 0, envMapIntensity: 1.9, side: THREE.DoubleSide, depthWrite: false });
  private chipMat = new THREE.MeshStandardMaterial({ color: 0xd4ebee, transparent: true, opacity: 0.62, roughness: 0.08, metalness: 0, envMapIntensity: 2.2, flatShading: true });
  private broken: Broken[] = [];
  private chips: THREE.InstancedMesh;
  private chip: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; spin: number; s: number; floor: number; rest: boolean; live: boolean }[] = [];
  private nextChip = 0;
  private moving = 0;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private n = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private m = new THREE.Matrix4();
  private s = new THREE.Vector3();

  constructor(private few: boolean) {
    this.group.name = 'glass';
    this.chips = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), this.chipMat, CHIPS);
    this.chips.frustumCulled = false;
    this.chips.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < CHIPS; i++) {
      this.chips.setMatrixAt(i, this.m);
      this.chip.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), spin: 0, s: 0, floor: 0, rest: true, live: false });
    }
    // One speck of the real material, so that the first broken pane has nothing left to load.
    const speck = new THREE.BufferGeometry();
    speck.setAttribute('position', new THREE.Float32BufferAttribute([0, -50, 0, 0, -50, 0.001, 0.001, -50, 0], 3));
    speck.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    speck.setAttribute('color', new THREE.Float32BufferAttribute(new Array(12).fill(1), 4));
    const mesh = new THREE.Mesh(speck, this.mat);
    mesh.frustumCulled = false;
    this.group.add(this.chips, mesh);
  }

  /** Small crumbs thrown from a point: what car windows turn into, and the dust of any pane. */
  crumbs(n: number, x: number, y: number, z: number, spread: number, vx: number, vy: number, vz: number, speed: number, size = 0.011): void {
    for (let i = 0; i < n; i++) {
      const c = this.chip[this.nextChip];
      this.nextChip = (this.nextChip + 1) % CHIPS;
      c.p.set(x + rnd(-spread, spread), y + rnd(-spread, spread) * 0.6, z + rnd(-spread, spread));
      c.v.set(vx + rnd(-speed, speed), vy + rnd(-0.3, 1) * speed, vz + rnd(-speed, speed));
      c.r.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
      c.spin = rnd(-22, 22);
      c.s = size * rnd(0.6, 1.7);
      c.floor = supportTop(solidsNear(SOLIDS, c.p.x + c.v.x * 0.3, c.p.z + c.v.z * 0.3), c.p.x + c.v.x * 0.3, c.p.z + c.v.z * 0.3, 0.01, c.p.y + 0.1);
      c.rest = false;
      c.live = true;
    }
    this.moving = 5;
  }

  shatter(pane: AABB, hit: GlassHit): void {
    const lo = [pane.minX, pane.minY, pane.minZ];
    const hi = [pane.maxX, pane.maxY, pane.maxZ];
    const size = lo.map((v, i) => hi[i] - v);
    const axis = size[0] <= size[1] && size[0] <= size[2] ? 0 : size[2] <= size[1] ? 2 : 1;
    // u and v run across the pane, in an order that keeps u × v = +axis.
    const [ui, vi] = axis === 0 ? [1, 2] : axis === 1 ? [2, 0] : [0, 1];
    const at = [hit.x, hit.y, hit.z];
    const w = size[ui];
    const h = size[vi];
    if (w < 0.05 || h < 0.05) return;
    const cx = Math.max(w * 0.06, Math.min(w * 0.94, at[ui] - lo[ui]));
    const cy = Math.max(h * 0.06, Math.min(h * 0.94, at[vi] - lo[vi]));
    const polys = fracture(w, h, cx, cy, this.few);
    const thick = Math.min(0.009, size[axis] * 0.5);
    const mid = (lo[axis] + hi[axis]) / 2;
    const frozen = ACTIVE_MAP.stage > 0 && ACTIVE_MAP.stage < 3;

    let verts = 0;
    for (const p of polys) verts += (p.length / 2 - 2) * 6 + (p.length / 2) * 6;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const col = new Float32Array(verts * 4);
    const shards: Shard[] = [];
    let first = 0;
    for (const poly of polys) {
      const n = poly.length / 2;
      let mx = 0;
      let my = 0;
      for (let i = 0; i < n; i++) {
        mx += poly[i * 2] / n;
        my += poly[i * 2 + 1] / n;
      }
      let reach = 0;
      let edge = false;
      for (let i = 0; i < n; i++) {
        const [x, y] = [poly[i * 2], poly[i * 2 + 1]];
        if (x < 1e-4 || y < 1e-4 || x > w - 1e-4 || y > h - 1e-4) edge = true;
        poly[i * 2] = x - mx;
        poly[i * 2 + 1] = y - my;
        reach = Math.max(reach, Math.hypot(poly[i * 2], poly[i * 2 + 1]));
      }
      // Faces are nearly clear; the broken edges are what the eye catches.
      const faces = (n - 2) * 6;
      const shade = rnd(0.85, 1);
      for (let i = 0; i < faces + n * 6; i++) col.set(i < faces ? [0.8 * shade, 0.92 * shade, 0.94 * shade, 0.2] : [0.6, 0.86, 0.82, 0.8], (first + i) * 4);
      const p = new THREE.Vector3();
      p.setComponent(ui, lo[ui] + mx);
      p.setComponent(vi, lo[vi] + my);
      p.setComponent(axis, mid);
      const away = Math.hypot(mx - cx, my - cy);
      const struck = Math.exp(-away * (hit.force > 5 ? 0.7 : 2.6));
      const kick = hit.force * struck * rnd(0.55, 1.15);
      const v = new THREE.Vector3(hit.dx * kick, hit.dy * kick, hit.dz * kick);
      // Thrown outward from the blow too, and a little either way out of the frame.
      v.setComponent(ui, v.getComponent(ui) + ((mx - cx) / (away + 0.05)) * struck * hit.force * 0.3 + rnd(-0.2, 0.2));
      v.setComponent(vi, v.getComponent(vi) + ((my - cy) / (away + 0.05)) * struck * hit.force * 0.3);
      v.setComponent(axis, v.getComponent(axis) + rnd(-0.35, 0.35));
      const tooth = edge && reach < 0.42 && axis !== 1 && Math.random() < 0.4;
      shards.push({
        pts: poly, at: first, p, v, q: new THREE.Quaternion(), axis: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(),
        spin: rnd(-1, 1) * (1.5 + kick * 2.2), wait: tooth ? Infinity : struck > 0.55 ? rnd(0, 0.02) : 0.03 + away * rnd(0.05, 0.16) + (Math.random() < 0.2 ? rnd(0.1, 0.45) : 0),
        floor: 0, size: reach, flat: null, settle: 0, done: false,
      });
      first += faces + n * 6;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    const b: Broken = { mesh, shards, axis, thick, t: 0, frame: 0, live: true };
    for (const s of shards) {
      s.floor = this.under(s.p.x + s.v.x * 0.25, s.p.y, s.p.z + s.v.z * 0.25);
      if (frozen) s.v.multiplyScalar(0.35);
      this.write(b, s);
    }
    this.group.add(mesh);
    this.broken.push(b);
    if (this.broken.length > KEEP) this.drop(this.broken.shift());
    this.crumbs(this.few ? 14 : 34, hit.x, hit.y, hit.z, 0.09, hit.dx * hit.force * 0.8, hit.dy * hit.force * 0.8 + 0.4, hit.dz * hit.force * 0.8, 1.3, 0.008);
  }

  private under(x: number, y: number, z: number): number {
    return supportTop(solidsNear(SOLIDS, x, z), x, z, 0.02, y + 0.05);
  }

  /** Put one piece's corners where the piece is now. */
  private write(b: Broken, s: Shard): void {
    const pos = b.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const nor = b.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const n = s.pts.length / 2;
    let i = s.at;
    const [ui, vi] = b.axis === 0 ? [1, 2] : b.axis === 1 ? [2, 0] : [0, 1];
    const corner = (k: number, side: number, out: THREE.Vector3): THREE.Vector3 => {
      out.setComponent(ui, s.pts[k * 2]);
      out.setComponent(vi, s.pts[k * 2 + 1]);
      out.setComponent(b.axis, side * b.thick * 0.5);
      return out.applyQuaternion(s.q).add(s.p);
    };
    const put = (k: number, side: number): void => {
      corner(k, side, this.a);
      pos.setXYZ(i, this.a.x, this.a.y, this.a.z);
      nor.setXYZ(i++, this.n.x, this.n.y, this.n.z);
    };
    for (const side of [1, -1]) {
      this.n.set(0, 0, 0).setComponent(b.axis, side).applyQuaternion(s.q);
      for (let k = 1; k + 1 < n; k++) {
        put(0, side);
        put(side > 0 ? k : k + 1, side);
        put(side > 0 ? k + 1 : k, side);
      }
    }
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      this.n.set(0, 0, 0);
      this.n.setComponent(ui, s.pts[j * 2 + 1] - s.pts[k * 2 + 1]);
      this.n.setComponent(vi, s.pts[k * 2] - s.pts[j * 2]);
      this.n.normalize().applyQuaternion(s.q);
      put(k, 1);
      put(k, -1);
      put(j, -1);
      put(k, 1);
      put(j, -1);
      put(j, 1);
    }
  }

  update(dt: number): void {
    dt = Math.min(dt, 0.05);
    // In the frozen second everything loose slows down in the air and stays there.
    const frozen = ACTIVE_MAP.stage > 0 && ACTIVE_MAP.stage < 3;
    const drag = Math.exp(-(frozen ? 3.2 : 0.25) * dt);
    const fall = frozen ? 0 : G * dt;
    for (const b of this.broken) {
      if (!b.live) continue;
      b.t += dt;
      b.frame++;
      let busy = false;
      let k = 0;
      for (const s of b.shards) {
        k++;
        if (s.done || s.wait === Infinity) continue;
        busy = true;
        if (b.t < s.wait) continue;
        if (s.flat) {
          s.settle += dt;
          s.q.slerp(s.flat, 1 - Math.exp(-16 * dt));
          s.p.x += s.v.x * dt;
          s.p.z += s.v.z * dt;
          s.v.multiplyScalar(Math.exp(-7 * dt));
          const rest = s.floor + 0.006 + (k % 5) * 0.0016;
          s.p.y += (rest - s.p.y) * (1 - Math.exp(-14 * dt));
          if (s.settle > 0.7) {
            s.q.copy(s.flat);
            s.p.y = rest;
            s.done = true;
          }
          this.write(b, s);
          continue;
        }
        s.v.y -= fall;
        s.v.multiplyScalar(drag);
        if (frozen) s.spin *= drag;
        s.p.addScaledVector(s.v, dt);
        s.q.premultiply(this.q.setFromAxisAngle(s.axis, s.spin * dt));
        if ((b.frame + k) % 6 === 0) s.floor = this.under(s.p.x, s.p.y, s.p.z);
        if (s.p.y < s.floor + Math.min(0.12, s.size * 0.35) && s.v.y < 0) this.land(b, s);
        this.write(b, s);
      }
      // Hanging in the air for good counts as finished.
      if (frozen && b.t > 4) busy = false;
      b.live = busy;
      b.mesh.geometry.getAttribute('position').needsUpdate = true;
      b.mesh.geometry.getAttribute('normal').needsUpdate = true;
    }
    this.stepChips(dt, fall, drag);
  }

  /** It hits the floor: big pieces break again, and what is left tips over flat. */
  private land(b: Broken, s: Shard): void {
    const hard = -s.v.y;
    if (hard > 2.2 && s.size > 0.1) {
      this.crumbs(this.few ? 2 : 5, s.p.x, s.floor + 0.03, s.p.z, s.size * 0.4, s.v.x * 0.4, hard * 0.18, s.v.z * 0.4, 0.9, 0.012);
      const k = rnd(0.45, 0.8);
      for (let i = 0; i < s.pts.length; i++) s.pts[i] *= k;
      s.size *= k;
    }
    this.n.set(0, 0, 0).setComponent(b.axis, 1);
    const face = this.b.copy(this.n).applyQuaternion(s.q).y >= 0 ? 1 : -1;
    s.flat = new THREE.Quaternion().setFromUnitVectors(this.n.multiplyScalar(face), UP).premultiply(this.q.setFromAxisAngle(UP, rnd(0, 6.28)));
    s.v.multiplyScalar(0.45);
    s.v.y = 0;
  }

  private stepChips(dt: number, fall: number, drag: number): void {
    if (this.moving <= 0) return;
    this.moving -= dt;
    this.chip.forEach((c, i) => {
      if (!c.live) return;
      if (!c.rest) {
        c.v.y -= fall;
        c.v.multiplyScalar(drag);
        c.p.addScaledVector(c.v, dt);
        c.r.x += c.spin * dt;
        c.r.z += c.spin * 0.7 * dt;
        if (c.p.y < c.floor + c.s * 0.5 && c.v.y < 0) {
          c.p.y = c.floor + c.s * 0.5;
          if (c.v.y > -0.7) c.rest = true;
          c.v.set(c.v.x * 0.55, -c.v.y * 0.3, c.v.z * 0.55);
          c.spin *= 0.5;
        }
      }
      this.chips.setMatrixAt(i, this.m.compose(c.p, this.q.setFromEuler(c.r), this.s.set(c.s, c.s * 0.7, c.s)));
    });
    this.chips.instanceMatrix.needsUpdate = true;
  }

  private drop(b: Broken | undefined): void {
    if (!b) return;
    this.group.remove(b.mesh);
    b.mesh.geometry.dispose();
  }

  clear(): void {
    for (const b of this.broken) this.drop(b);
    this.broken.length = 0;
    this.m.makeScale(0, 0, 0);
    this.chip.forEach((c, i) => {
      c.live = false;
      this.chips.setMatrixAt(i, this.m);
    });
    this.chips.instanceMatrix.needsUpdate = true;
    this.moving = 0;
  }

  dispose(): void {
    this.clear();
    this.chips.dispose();
    this.mat.dispose();
    this.chipMat.dispose();
  }
}
