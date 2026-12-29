/**
 * The mansion coming down. Broken masonry starts out exactly where the walls
 * that are about to go missing stood, holds until the shock front reaches it,
 * then is thrown, tumbles, hits the ground, bounces once or twice and lies
 * there. Big lumps break up when they land. Dust comes off the walls first,
 * then rolls out along the ground, and hangs about long after.
 */
import * as THREE from '../three';
import { ACTIVE_MAP, SOLIDS } from '../map/active-map';
import { LIFT } from '../map/map-long-second';
import { solidsNear } from '../map/solid-grid';
import { supportTop } from '../map/walk';
import type { AABB } from '../types';
import type { PerfProfile } from './perf-config';
import type { Puffs } from './puffs';

const COUNT: Record<PerfProfile['id'], number> = { ultra: 520, high: 400, balanced: 240, turbo: 120 };
/** Footprint of the house on the plan. */
const HOUSE = { x: 14.2, north: -24.5, south: -3.4 };
const CENTRE = { x: 0, z: -11 };
/** The shock front: when it leaves the fire, and how fast it goes. */
const FRONT_AT = 0.16;
const FRONT_SPEED = 48;
/** Anything left on the ground is no bigger than this: it is not cover, so it must not look like it. */
const LEFT_OVER = 0.42;
const FALL = 9.8;

const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

/**
 * One lump of broken wall about a metre across: a block with its corners
 * knocked in, pale where it was painted and dark where it tore. `rods` of
 * reinforcing steel stick out of the torn edges.
 */
export function brokenLump(seed: number, w: number, h: number, d: number, rods: number): THREE.BufferGeometry {
  const noise = (x: number, y: number, z: number): number => {
    const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
    return s - Math.floor(s);
  };
  const pos: number[] = [];
  const col: number[] = [];
  const block = new THREE.BoxGeometry(1, 1, 1, 3, 2, 3).toNonIndexed();
  const p = block.attributes.position;
  const face = block.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    // The same corner is moved the same way on every face it belongs to.
    const edge = Math.max(Math.abs(x), Math.abs(z)) > 0.4 ? 1 : 0.25;
    const bite = 1 - noise(x, y * 0.4, z) * 0.42 * edge;
    pos.push((x * bite + (noise(z, x, y) - 0.5) * 0.16) * w, (y + (noise(y, z, x) - 0.5) * 0.2) * h, (z * bite + (noise(x + 3, z, y) - 0.5) * 0.16) * d);
    const painted = Math.abs(face.getY(i)) > 0.5;
    const shade = (painted ? 1 : 0.62) * (0.86 + noise(x * 2, y * 2, z * 2) * 0.2);
    col.push(shade, shade * (painted ? 0.98 : 0.93), shade * (painted ? 0.95 : 0.85));
  }
  block.dispose();
  for (let r = 0; r < rods; r++) {
    const side = r % 2 ? 1 : -1;
    const rod = new THREE.CylinderGeometry(0.014, 0.014, 0.42, 4, 1, true).rotateZ(Math.PI / 2 + (noise(r, 1, 2) - 0.5) * 0.9).rotateY((noise(r, 3, 4) - 0.5) * 0.7);
    rod.translate(side * w * 0.5, (noise(r, 5, 6) - 0.5) * h * 0.5, (r / rods - 0.4) * d * 0.8);
    const steel = rod.toNonIndexed();
    const q = steel.attributes.position;
    for (let i = 0; i < q.count; i++) {
      pos.push(q.getX(i), q.getY(i), q.getZ(i));
      col.push(0.3, 0.17, 0.11);
    }
    rod.dispose();
    steel.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.computeVertexNormals();
  return out;
}

/** Shapes of rubble, all about one across at scale 1. */
export const lumps = (): THREE.BufferGeometry[] => [
  brokenLump(1, 1, 0.3, 0.8, 5),
  brokenLump(2, 0.9, 0.62, 0.75, 0),
  brokenLump(3, 1, 0.42, 0.45, 2),
];

interface Lump {
  mesh: number;
  slot: number;
  on: boolean;
  /** Seconds until the front reaches it. */
  wait: number;
  at: THREE.Vector3;
  from: THREE.Vector3;
  rest: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  size: number;
  lying: boolean;
  landed: boolean;
}

/** A face of a wall that will be gone, and how much of it there is. */
interface Source { box: AABB; share: number }

export class Collapse {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[];
  private list: Lump[] = [];
  private sources: Source[] = [];
  private t = -1;
  private rolled = 0;
  private crumbleIn = 9;
  private next = 0;
  private dustWait = 0;
  private stage = 0;
  private undoing = false;
  private readonly rich: boolean;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();

  constructor(profile: PerfProfile, private puffs: Puffs, before: AABB[], after: AABB[]) {
    this.group.name = 'collapse';
    this.rich = profile.id !== 'turbo';
    const count = COUNT[profile.id];
    const shapes = lumps();
    const stone = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95 });
    this.meshes = shapes.map((g) => new THREE.InstancedMesh(g, stone, Math.ceil(count / shapes.length)));
    const c = new THREE.Color();
    // Plaster, limestone, brick and soot.
    const tints = [0xd9cfbc, 0xc3b69d, 0xa89c88, 0xa8604a, 0x8d4f3d, 0x6d645a];
    for (let i = 0; i < count; i++) {
      const mesh = i % shapes.length;
      const slot = Math.floor(i / shapes.length);
      this.meshes[mesh].setColorAt(slot, c.setHex(tints[(i * 7) % tints.length]));
      this.list.push({
        mesh, slot, on: false, wait: 0, at: new THREE.Vector3(), from: new THREE.Vector3(), rest: new THREE.Vector3(), v: new THREE.Vector3(),
        q: new THREE.Quaternion(), axis: new THREE.Vector3(1, 0, 0), spin: 0, size: 0, lying: false, landed: false,
      });
    }
    for (const mesh of this.meshes) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    const key = (b: AABB): string => [b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ].map((v) => v.toFixed(2)).join();
    const stays = new Set(after.map(key));
    const lost = before.filter((b) => {
      const x = (b.minX + b.maxX) / 2;
      const z = (b.minZ + b.maxZ) / 2;
      return !b.unseen && Math.abs(x) < HOUSE.x && z > HOUSE.north && z < HOUSE.south && b.maxY > LIFT + 1.5 && b.maxY - b.minY > 0.15 && !stays.has(key(b));
    });
    let total = 0;
    for (const box of lost) {
      const [w, h, d] = [box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ];
      total += Math.min(60, w * h + d * h + w * d * 0.5);
      this.sources.push({ box, share: total });
    }
    this.hide();
  }

  private hide(): void {
    for (const l of this.list) l.on = false;
    this.group.visible = false;
  }

  reset(): void {
    this.t = -1;
    this.stage = 0;
    this.undoing = false;
    this.hide();
  }

  /** A place in a wall that is about to go. */
  private spot(out: THREE.Vector3): void {
    if (this.sources.length === 0) {
      out.set(rand(-13, 13), LIFT + rand(1, 9), rand(-21, -5));
      return;
    }
    const want = Math.random() * this.sources[this.sources.length - 1].share;
    const { box: b } = this.sources.find((s) => s.share >= want) ?? this.sources[0];
    out.set(rand(b.minX, b.maxX), rand(Math.max(LIFT + 0.3, b.minY), b.maxY), rand(b.minZ, b.maxZ));
  }

  /** The bomb has gone off. */
  start(): void {
    this.t = 0;
    this.rolled = 0;
    this.crumbleIn = 7;
    this.undoing = false;
    this.group.visible = true;
    for (const l of this.list) {
      this.spot(l.from);
      const dx = l.from.x - CENTRE.x;
      const dz = l.from.z - CENTRE.z;
      const d = Math.hypot(dx, dz) || 1;
      const height = l.from.y - LIFT;
      l.at.copy(l.from);
      l.on = true;
      l.lying = l.landed = false;
      l.size = Math.random() < 0.16 ? rand(0.9, 1.7) : 0.14 + Math.random() ** 2 * 0.7;
      // The top is hit first, from above; walls lower down hold a moment longer, then go under the weight.
      l.wait = FRONT_AT + Math.hypot(d, 15 - Math.min(14, height)) / FRONT_SPEED + (Math.random() < 0.4 ? rand(0.25, 0.9) : rand(0, 0.12));
      const late = l.wait > 0.75;
      // Small pieces fly, big ones mostly topple.
      const out = (late ? rand(0.6, 3) : rand(4, 13)) / (0.55 + l.size);
      l.v.set((dx / d) * out + rand(-1.4, 1.4), late ? rand(-1.5, 0.5) : rand(-1, 5) / (0.6 + l.size), (dz / d) * out + rand(-1.4, 1.4));
      l.axis.set(dz / d + rand(-0.5, 0.5), rand(-0.4, 0.4), -dx / d + rand(-0.5, 0.5)).normalize();
      l.spin = rand(1, 7) / (0.5 + l.size);
      l.q.setFromAxisAngle(l.axis, rand(-0.25, 0.25));
    }
  }

  private dust(x: number, y: number, z: number, size: number): void {
    if (this.dustWait > 0) return;
    this.dustWait = this.rich ? 0.025 : 0.09;
    this.puffs.burst(size > 0.8 ? 3 : 1, size * 0.5, 1.5 + size * 2.2, { x, y: y + 0.1, z, vy: 0.5, size: 0.4 + size * 0.7, grow: 1.6 + size * 2.6, seconds: 1.8 + size, color: pick([0xb9ab97, 0xa3937f, 0x8c7d6c]), alpha: 0.4, fall: 0.08, drag: 2.4 });
  }

  /** What the air does: the walls smoke, the house vanishes in its own dust, and it rolls out over the lawn. */
  private clouds(dt: number): void {
    const { t } = this;
    if (t > 11) return;
    this.rolled -= dt;
    if (this.rolled > 0) return;
    const grey = (): number => pick([0xb7a994, 0xa39480, 0x8b7d6d, 0x75695d]);
    if (t > 0.18 && t < 0.62) {
      // The front strikes the outside walls, and dust jumps off every face at once.
      this.rolled = this.rich ? 0.035 : 0.09;
      for (let i = 0; i < (this.rich ? 4 : 2); i++) {
        const long = Math.random() < 0.6;
        const side = Math.random() < 0.5 ? -1 : 1;
        const x = long ? rand(-12.5, 12.5) : side * 13;
        const z = long ? (side < 0 ? -22 : -4.2) : rand(-21, -5);
        const v = rand(5, 11);
        this.puffs.add({ x, y: LIFT + rand(0.5, 8), z, vx: long ? rand(-1, 1) : side * v, vy: rand(-0.5, 1.5), vz: long ? side * v : rand(-1, 1), size: rand(0.7, 1.4), grow: rand(3, 5), seconds: rand(1.4, 2.4), color: pick([0xd8ccb8, 0xc6b8a2]), alpha: 0.42, fall: 0.1, drag: 2.6 });
      }
    } else if (t >= 0.62 && t < 2.6) {
      // Floors land on floors: air is squeezed out along the ground, heavy with dust.
      this.rolled = this.rich ? 0.05 : 0.14;
      const a = Math.random() * Math.PI * 2;
      const v = rand(5, 10) * (1.15 - t * 0.2);
      this.puffs.add({ x: CENTRE.x + Math.cos(a) * 12, y: LIFT + rand(0.4, 1.8), z: CENTRE.z + Math.sin(a) * 9, vx: Math.cos(a) * v, vy: rand(0.1, 0.8), vz: Math.sin(a) * v, size: rand(2.2, 3.4), grow: rand(6, 9), seconds: rand(4, 7), color: grey(), alpha: 0.46, fall: -0.03, drag: 0.85 });
      if (Math.random() < 0.6) this.puffs.add({ x: rand(-9, 9), y: LIFT + rand(3, 7), z: rand(-18, -6), vx: rand(-1, 1), vy: rand(1.5, 3.5), vz: rand(-1, 1), size: rand(2, 3.2), grow: rand(6, 9), seconds: rand(4, 6.5), color: grey(), alpha: 0.42, fall: -0.1, drag: 1 });
    } else if (t >= 2.6) {
      // Then smoke, above head height, from what still burns inside.
      this.rolled = this.rich ? 0.3 : 0.7;
      this.puffs.add({ x: rand(-10, 10), y: LIFT + rand(6.5, 8.5), z: rand(-20, -6), vx: rand(-0.3, 0.3), vy: rand(1, 1.8), vz: rand(-0.5, 0), size: rand(1, 1.8), grow: rand(4.5, 7), seconds: rand(4, 6), color: pick([0x2c2723, 0x3c342e, 0x51473e]), alpha: 0.4, fall: -0.12, drag: 0.5 });
    }
  }

  /** A bit more of what still stands lets go. */
  crumble(amount: number): void {
    if (this.t < 0 || this.undoing) return;
    const tall = SOLIDS.filter((b) => !b.unseen && b.maxY > LIFT + 2.8 && b.maxY < LIFT + 12 && Math.abs(b.minX + b.maxX) < HOUSE.x * 2 && b.minZ > HOUSE.north && b.maxZ < HOUSE.south && b.mat !== 'glass');
    if (tall.length === 0) return;
    const b = pick(tall);
    const x = rand(b.minX, b.maxX);
    const z = rand(b.minZ, b.maxZ);
    const side = Math.random() < 0.5 ? -1 : 1;
    const thinX = b.maxX - b.minX < b.maxZ - b.minZ;
    for (let i = 0; i < amount; i++) {
      const l = this.list[this.next];
      this.next = (this.next + 1) % this.list.length;
      l.on = true;
      l.lying = l.landed = false;
      l.wait = i * 0.05;
      l.size = rand(0.08, 0.32);
      l.at.set(thinX ? (side < 0 ? b.minX : b.maxX) + side * 0.2 : x + rand(-0.6, 0.6), b.maxY - rand(0, 0.4), thinX ? z + rand(-0.6, 0.6) : (side < 0 ? b.minZ : b.maxZ) + side * 0.2);
      l.from.copy(l.at);
      l.v.set(thinX ? side * rand(0.4, 1.3) : rand(-0.4, 0.4), rand(-0.3, 0.4), thinX ? rand(-0.4, 0.4) : side * rand(0.4, 1.3));
      l.axis.set(rand(-1, 1), rand(-0.3, 0.3), rand(-1, 1)).normalize();
      l.spin = rand(2, 7);
    }
    this.dustWait = 0;
    this.dust(x, b.maxY - 0.4, z, 0.5);
  }

  /** Time running backwards: every piece goes home. `k`: 1 where it lies .. 0 back in the wall. */
  rewind(k: number): void {
    if (this.t < 0) return;
    if (!this.undoing) {
      this.undoing = true;
      for (const l of this.list) l.rest.copy(l.at);
    }
    for (const l of this.list) {
      if (!l.on) continue;
      l.at.lerpVectors(l.from, l.rest, k * k);
      l.at.y += Math.sin(k * Math.PI) * 1.6;
      l.q.multiply(this.q.setFromAxisAngle(l.axis, -0.05));
    }
    if (k <= 0) this.reset();
    else this.draw();
  }

  update(dt: number): void {
    if (this.t < 0 || this.undoing || dt <= 0) return;
    this.t += dt;
    this.dustWait -= dt;
    // The ground under some of it may just have gone.
    if (this.stage !== ACTIVE_MAP.stage) {
      this.stage = ACTIVE_MAP.stage;
      for (const l of this.list) l.lying = false;
    }
    this.clouds(dt);
    this.crumbleIn -= dt;
    if (this.crumbleIn <= 0) {
      this.crumbleIn = rand(5, 12);
      this.crumble(Math.round(rand(3, 9)));
    }
    let moving = false;
    const h = Math.min(dt, 0.033);
    for (const l of this.list) {
      if (!l.on || l.lying) continue;
      moving = true;
      if ((l.wait -= h) > 0) continue;
      l.v.y -= FALL * h;
      const drag = Math.exp((-0.06 / (0.2 + l.size)) * h);
      l.v.x *= drag;
      l.v.z *= drag;
      l.at.addScaledVector(l.v, h);
      l.q.premultiply(this.q.setFromAxisAngle(l.axis, l.spin * h));
      if (l.v.y > 0) continue;
      const half = l.size * 0.2;
      const floor = supportTop(solidsNear(SOLIDS, l.at.x, l.at.z), l.at.x, l.at.z, 0.03, l.at.y + 0.25 - l.v.y * h);
      if (l.at.y - half > floor) continue;
      l.at.y = floor + half;
      const hit = -l.v.y;
      if (hit > 2.5) this.dust(l.at.x, floor, l.at.z, l.size);
      if (!l.landed && l.size > LEFT_OVER) {
        // Too heavy to survive the drop: it goes to pieces in its own dust.
        l.size = LEFT_OVER * rand(0.6, 1);
        l.at.y = floor + l.size * 0.2;
      }
      l.landed = true;
      l.v.y = hit > 1.2 ? hit * 0.2 : 0;
      l.v.x *= 0.55;
      l.v.z *= 0.55;
      l.spin *= 0.45;
      if (hit < 1.2 && Math.hypot(l.v.x, l.v.z) < 0.35) l.lying = true;
    }
    if (moving) this.draw();
  }

  private draw(): void {
    for (const l of this.list) {
      if (l.on) this.m.compose(l.at, l.q, this.s.setScalar(l.size));
      else this.m.makeScale(0, 0, 0);
      this.meshes[l.mesh].setMatrixAt(l.slot, this.m);
    }
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    (this.meshes[0].material as THREE.Material).dispose();
  }
}
