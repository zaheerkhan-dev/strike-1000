/**
 * Pigeons that live round the estate: they peck about, take off when somebody
 * comes near or a gun goes off, circle, and settle again. Shoot one and it
 * tumbles down in a puff of feathers and lies where it lands.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';
import { SOLIDS } from '../map/active-map';
import { isSunk } from '../map/map-def';
import { solidsNear } from '../map/solid-grid';
import type { Host } from '../systems/host';

export interface Bird {
  g: THREE.Group;
  wings: THREE.Mesh[];
  home: THREE.Vector3;
  v: THREE.Vector3;
  /** What it is doing, and for how long. */
  state: 'sitting' | 'flying' | 'falling' | 'dead';
  t: number;
  /** Where its circle is centred, how wide and which way round. */
  ring: number;
  turn: number;
  spin: THREE.Vector3;
}

const FEATHERS = 90;
/** Every pigeon is this easy to hit: a little more than its size, so it feels fair. */
const HIT = 0.26;
const BACK_AFTER = 40;

export class Flock {
  readonly birds: Bird[] = [];
  private feathers: { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; p: number }[] = [];
  private down: THREE.InstancedMesh;
  private at = new THREE.Object3D();
  private nextFeather = 0;

  constructor(private host: Host, private parent: THREE.Object3D) {
    const vane = new THREE.PlaneGeometry(0.035, 0.1);
    this.down = new THREE.InstancedMesh(vane, new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.9, side: THREE.DoubleSide }), FEATHERS);
    this.down.frustumCulled = false;
    this.at.scale.setScalar(0);
    this.at.updateMatrix();
    for (let i = 0; i < FEATHERS; i++) {
      this.feathers.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: -1, p: 0 });
      this.down.setMatrixAt(i, this.at.matrix);
    }
    parent.add(this.down);
  }

  add(g: THREE.Group, wings: THREE.Mesh[], home: THREE.Vector3): void {
    g.position.copy(home);
    this.parent.add(g);
    this.birds.push({ g, wings, home, v: new THREE.Vector3(), state: 'sitting', t: Math.random() * 9, ring: 9 + Math.random() * 11, turn: Math.random() < 0.5 ? -1 : 1, spin: new THREE.Vector3() });
  }

  private fold(b: Bird, spread: number): void {
    b.wings[0].rotation.z = 1.35 * (1 - spread);
    b.wings[1].rotation.z = -1.35 * (1 - spread);
  }

  private takeOff(b: Bird, fromX: number, fromZ: number): void {
    b.state = 'flying';
    b.t = 0;
    const away = Math.atan2(b.home.x - fromX, b.home.z - fromZ) + (Math.random() - 0.5) * 1.2;
    b.v.set(Math.sin(away) * 4, 3 + Math.random() * 1.6, Math.cos(away) * 4);
  }

  /** A gun or a blast: everything sitting within reach goes up. */
  scare(x: number, y: number, z: number, reach: number): void {
    let first = true;
    for (const b of this.birds) {
      if (b.state !== 'sitting' || b.g.position.distanceTo(this.at.position.set(x, y, z)) > reach) continue;
      this.takeOff(b, x, z);
      if (first) {
        first = false;
        const s = this.host.near(b.home.x, b.home.z);
        this.host.sound.flutter(s.dist, s.pan);
      }
    }
  }

  /** Did the bullet meet a bird? Returns true if one was hit. */
  shot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number): boolean {
    let hit = false;
    for (const b of this.birds) {
      if (b.state === 'dead' || b.state === 'falling') continue;
      const p = b.g.position;
      const t = (p.x - ox) * dx + (p.y - oy) * dy + (p.z - oz) * dz;
      if (t < 0.5 || t > end + 0.2) continue;
      if (Math.hypot(ox + dx * t - p.x, oy + dy * t - p.y, oz + dz * t - p.z) > HIT + t * 0.0035) continue;
      this.drop(b, dx * 3.4, 1.6, dz * 3.4);
      hit = true;
    }
    this.scare(ox, oy, oz, 17);
    return hit;
  }

  blast(x: number, y: number, z: number): void {
    for (const b of this.birds) {
      if (b.state === 'dead' || b.state === 'falling') continue;
      const p = b.g.position;
      const d = Math.hypot(p.x - x, p.y - y, p.z - z);
      if (d < 6) this.drop(b, ((p.x - x) / (d + 0.3)) * 8, 5, ((p.z - z) / (d + 0.3)) * 8);
    }
    this.scare(x, y, z, 45);
  }

  private drop(b: Bird, vx: number, vy: number, vz: number): void {
    const moving = b.state === 'flying' ? 0.6 : 0;
    b.v.set(b.v.x * moving + vx, Math.max(0, b.v.y * moving) + vy, b.v.z * moving + vz);
    b.state = 'falling';
    b.t = 0;
    b.spin.set((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 16);
    const p = b.g.position;
    this.puff(p.x, p.y, p.z, 15);
    const s = this.host.near(p.x, p.z);
    this.host.sound.birdHit(s.dist, s.pan);
  }

  private puff(x: number, y: number, z: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.5 + Math.random() * 1.7;
      Object.assign(this.feathers[this.nextFeather], { x, y, z, vx: Math.cos(a) * r, vy: 0.6 + Math.random() * 1.6, vz: Math.sin(a) * r, t: 3 + Math.random() * 2.4, p: Math.random() * 7 });
      this.nextFeather = (this.nextFeather + 1) % FEATHERS;
    }
  }

  private floorBelow(p: THREE.Vector3): number {
    let top = 0;
    for (const s of solidsNear(SOLIDS, p.x, p.z)) {
      if (p.x < s.minX || p.x > s.maxX || p.z < s.minZ || p.z > s.maxZ || s.maxY > p.y + 0.35 || isSunk(s)) continue;
      top = Math.max(top, s.maxY);
    }
    return top;
  }

  update(dt: number, time: number): void {
    const h = this.host;
    let flew = false;
    for (const b of this.birds) {
      b.t += dt;
      const p = b.g.position;
      if (b.state === 'sitting') {
        // Peck, look round, shuffle.
        const beat = (b.t + b.home.x) % 5;
        b.g.rotation.x = beat < 0.9 ? Math.sin((beat / 0.9) * Math.PI * 3) ** 2 * 0.75 : 0;
        if (beat > 3 && beat < 3.2) b.g.rotation.y += dt * 5 * b.turn;
        const near = (q: { x: number; y: number; z: number }): boolean => Math.abs(q.y - b.home.y) < 2.4 && Math.hypot(q.x - b.home.x, q.z - b.home.z) < 4.5;
        const who = h.alive && near(h.body.pos) ? h.body.pos : h.bots.find((q) => q.alive && near(q.pos))?.pos;
        if (!who) continue;
        this.takeOff(b, who.x, who.z);
        if (flew) continue;
        flew = true;
        const s = h.near(b.home.x, b.home.z);
        h.sound.flutter(s.dist, s.pan);
        h.alert(who.x, who.z, 0.9, who.y);
      } else if (b.state === 'flying') {
        // Up, round over the house a few times, then home.
        const landing = b.t > 15;
        const a = b.t * 0.55 * b.turn + b.home.z;
        const goal = this.at.position.set(b.home.x + (landing ? 0 : Math.cos(a) * b.ring), landing ? b.home.y : b.home.y + 6 + Math.sin(b.t * 0.7 + b.home.x) * 1.4, b.home.z + (landing ? 0 : Math.sin(a) * b.ring));
        const far = goal.distanceTo(p);
        if (landing && far < 0.35) {
          b.state = 'sitting';
          b.t = 0;
          p.copy(b.home);
          b.g.rotation.set(0, b.g.rotation.y, 0);
          this.fold(b, 0);
          continue;
        }
        const speed = landing ? Math.min(7, 1.2 + far * 1.5) : 7.5;
        const k = 1 - Math.exp(-(landing ? 4 : 1.7) * dt);
        b.v.x += (((goal.x - p.x) / (far || 1)) * speed - b.v.x) * k;
        b.v.y += (((goal.y - p.y) / (far || 1)) * speed - b.v.y) * k;
        b.v.z += (((goal.z - p.z) / (far || 1)) * speed - b.v.z) * k;
        p.addScaledVector(b.v, dt);
        b.g.rotation.set(-Math.atan2(b.v.y, 8) * 0.8, Math.atan2(b.v.x, b.v.z), -0.35 * b.turn);
        // Beat hard going up, glide now and then going round.
        const glide = b.v.y < 0.4 && Math.sin(b.t * 1.3 + b.home.z) > 0.35;
        const flap = glide ? 0.12 : Math.sin(time * 27 + b.home.x) * 0.95;
        b.wings[0].rotation.z = flap;
        b.wings[1].rotation.z = -flap;
      } else if (b.state === 'falling') {
        b.v.y -= 11 * dt;
        b.v.multiplyScalar(Math.exp(-0.45 * dt));
        p.addScaledVector(b.v, dt);
        b.g.rotation.x += b.spin.x * dt;
        b.g.rotation.y += b.spin.y * dt;
        b.g.rotation.z += b.spin.z * dt;
        b.wings[0].rotation.z = Math.sin(time * 31) * 0.5 + 0.3;
        b.wings[1].rotation.z = Math.cos(time * 27) * 0.5 - 0.3;
        if (Math.random() < dt * 5) this.puff(p.x, p.y, p.z, 1);
        const floor = this.floorBelow(p);
        if (p.y > floor + 0.09 || b.v.y > 0) continue;
        p.y = floor + 0.09;
        if (b.v.y < -3.2) {
          // One small bounce.
          b.v.set(b.v.x * 0.35, -b.v.y * 0.22, b.v.z * 0.35);
          b.spin.multiplyScalar(0.4);
          this.puff(p.x, p.y, p.z, 5);
          const s = h.near(p.x, p.z);
          h.sound.birdLands(s.dist, s.pan);
          continue;
        }
        b.state = 'dead';
        b.t = 0;
        b.g.rotation.set(0.15, b.g.rotation.y, Math.PI * 0.94);
        b.wings[0].rotation.z = 0.35;
        b.wings[1].rotation.z = -0.1;
      } else if (b.t > BACK_AFTER) {
        // Another pigeon takes the empty place, flying in from outside.
        p.set(b.home.x + Math.cos(b.t) * 40, b.home.y + 16, b.home.z + Math.sin(b.t) * 40);
        b.state = 'flying';
        b.t = 6;
      }
    }
    this.stepFeathers(dt, time);
  }

  private stepFeathers(dt: number, time: number): void {
    let any = false;
    this.feathers.forEach((f, i) => {
      if (f.t <= 0) return;
      any = true;
      f.t -= dt;
      const slow = Math.exp(-2.6 * dt);
      f.vx = f.vx * slow + Math.sin(time * 3 + f.p) * 0.9 * dt;
      f.vz = f.vz * slow + Math.cos(time * 2.6 + f.p) * 0.9 * dt;
      f.vy = Math.max(-0.55, f.vy - 3.4 * dt);
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      this.at.position.set(f.x, f.y, f.z);
      this.at.rotation.set(Math.sin(time * 4 + f.p) * 1.1, f.p, Math.cos(time * 3.1 + f.p) * 1.1);
      this.at.scale.setScalar(f.t <= 0 ? 0 : Math.min(1, f.t * 2));
      this.at.updateMatrix();
      this.down.setMatrixAt(i, this.at.matrix);
    });
    if (any) this.down.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (const b of this.birds) {
      b.state = 'sitting';
      b.t = Math.random() * 9;
      b.g.position.copy(b.home);
      b.g.rotation.set(0, b.home.x * 2.3, 0);
      this.fold(b, 0);
    }
    for (const f of this.feathers) if (f.t > 0) f.t = 0.0001;
  }
}

/** Where pigeons sit beyond the roof: x, height above the garden, z. */
export const PERCHES: [number, number, number][] = [
  // Round the fountain and across the north forecourt.
  [-3.6, 0, -36.6], [-3.4, 0, -35], [3.5, 0, -31], [3.6, 0, -34.2], [0.6, 0, -29.6], [-14, 0, -40], [-13.2, 0, -39.2], [17, 0, -43],
  // The lanes, the vineyard and the lawn by the bandstand.
  [-21.8, 0, -8], [-21.2, 0, -7.4], [21.5, 0, -9], [22.1, 0, -8.2], [-20.5, 0, 14], [-19.7, 0, 14.7], [-21.1, 0, 15.4], [19.6, 0, 15], [20.4, 0, 15.9], [7, 0, 21], [-7, 0, 24],
].map(([x, y, z]) => [x, y + LIFT + 0.125, z]);
