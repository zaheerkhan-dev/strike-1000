/**
 * The party balloons. Each one is a light body on a real string: the string is
 * a chain of points, the balloon pulls it up, the wind leans on both. A round
 * through the rubber bursts it; a round through the string sets it free and it
 * climbs away. In the frozen second a few hang loose in the air, going nowhere.
 */
import * as THREE from '../three';
import { SOLIDS } from '../map/active-map';
import { LIFT } from '../map/map-long-second';
import { solidsNear } from '../map/solid-grid';
import { supportTop } from '../map/walk';
import type { Host } from '../systems/host';
import type { PerfProfile } from './perf-config';

/** Where bunches are tied, from the garden: the lanterns, and both sides of the doors. */
const TIES: readonly (readonly [x: number, y: number])[] = [[-8, 2.24], [-4.6, 2.24], [4.6, 2.24], [8, 2.24], [-2.15, 1.5], [2.15, 1.5]];
const TIE_Z = -3.94;
const BUNCH = 4;
const ADRIFT = 14;
/** Points on a string, the first being the balloon itself. */
const POINTS = 7;
const RADIUS = 0.15;
/** Helium pulls up this hard, and air slows it: together about 2 m/s, like a real one. */
const LIFT_PULL = 4.4;
const AIR = 2.1;
const STEP = 1 / 60;
/** So high it is only a dot; it bursts up there. */
const GONE = LIFT + 75;
const SHREDS = 90;
const SHREDS_EACH = 9;
const COLORS = [0xf53d59, 0xffbf1f, 0x1aa6b8, 0x9e59e6, 0x59cc59, 0xfaf2e6];

interface Balloon {
  color: number;
  /** Whole, and which links of its string still hold. */
  whole: boolean;
  links: boolean[];
  tied: boolean;
  /** Hangs in the frozen second instead of at the party. */
  adrift: boolean;
  bunch: number;
  tie: THREE.Vector3;
  link: number;
  /** x, y, z of every point now and one step ago. */
  now: Float32Array;
  was: Float32Array;
  age: number;
  turn: number;
}

interface Shred { on: boolean; at: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; size: number; left: number; down: boolean }

export class Balloons {
  readonly group = new THREE.Group();
  private list: Balloon[] = [];
  private bodies: THREE.InstancedMesh;
  private strings: THREE.LineSegments;
  private line: Float32Array;
  private rubber: THREE.InstancedMesh;
  private shreds: Shred[] = [];
  private nextShred = 0;
  private rest = 0;
  private clock = 0;
  private ruined = false;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(private host: Host, profile: PerfProfile) {
    this.group.name = 'balloons';
    const total = TIES.length * BUNCH + ADRIFT;
    // Teardrop, neck and knot in one turned shape, its middle at the origin.
    const outline = [[0, -0.205], [0.026, -0.2], [0.012, -0.178], [0.03, -0.158], [0.072, -0.118], [0.112, -0.062], [0.136, 0], [0.14, 0.05], [0.126, 0.1], [0.094, 0.142], [0.05, 0.168], [0, 0.176]];
    const shape = new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), profile.id === 'turbo' ? 12 : 22);
    this.bodies = new THREE.InstancedMesh(shape, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.16, metalness: 0.02, transparent: true, opacity: 0.93 }), total);
    this.bodies.frustumCulled = false;

    this.line = new Float32Array(total * (POINTS - 1) * 6);
    const thread = new THREE.BufferGeometry();
    const at = new THREE.BufferAttribute(this.line, 3);
    at.setUsage(THREE.DynamicDrawUsage);
    thread.setAttribute('position', at);
    this.strings = new THREE.LineSegments(thread, new THREE.LineBasicMaterial({ color: 0xf2eee4 }));
    this.strings.frustumCulled = false;

    // A torn scrap of rubber: a curled triangle.
    const scrap = new THREE.BufferGeometry();
    scrap.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.3, 0.55, 0.05, -0.15, 0, 0.22, 0.05, 0.55, 0.05, -0.15, 0.1, 0, 0.6, 0, 0.22, 0.05, 0.1, 0, 0.6, -0.5, 0, -0.3, 0, 0.22, 0.05], 3));
    scrap.computeVertexNormals();
    this.rubber = new THREE.InstancedMesh(scrap, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, side: THREE.DoubleSide }), SHREDS);
    this.rubber.frustumCulled = false;
    for (let i = 0; i < SHREDS; i++) {
      this.shreds.push({ on: false, at: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), size: 0, left: 0, down: false });
      this.rubber.setColorAt(i, this.c.setHex(0xffffff));
    }
    this.group.add(this.bodies, this.strings, this.rubber);

    for (let i = 0; i < total; i++) {
      this.list.push({
        color: COLORS[(i * 5 + (i >> 2)) % COLORS.length], whole: true, links: [], tied: true, adrift: i >= TIES.length * BUNCH, bunch: Math.floor(i / BUNCH),
        tie: new THREE.Vector3(), link: 0.1, now: new Float32Array(POINTS * 3), was: new Float32Array(POINTS * 3), age: 0, turn: i * 1.7,
      });
      this.bodies.setColorAt(i, this.c.setHex(this.list[i].color));
    }
    this.reset();
  }

  reset(): void {
    this.ruined = false;
    this.rest = 0;
    for (const s of this.shreds) s.on = false;
    this.list.forEach((b, i) => {
      b.whole = true;
      b.age = 0;
      b.tied = !b.adrift;
      b.links = new Array<boolean>(POINTS - 1).fill(true);
      const k = i % BUNCH;
      if (b.adrift) {
        const n = i - TIES.length * BUNCH;
        const share = (v: number): number => (Math.sin(n * v + v) * 43758.5) % 1;
        b.link = 0.09;
        b.tie.set(-10 + (n + 0.5) * (20 / ADRIFT), LIFT + 2.6 + Math.abs(share(12.99)) * 2.8, -2.8 + Math.abs(share(78.23)) * 6.5);
      } else {
        const [x, y] = TIES[b.bunch];
        b.link = (0.5 + k * 0.11) / (POINTS - 1);
        b.tie.set(x, LIFT + y, TIE_Z);
      }
      for (let p = 0; p < POINTS; p++) {
        // Straight up from the knot, a little apart, and let physics sort out the rest.
        const up = (POINTS - 1 - p) * b.link;
        const lean = (up / 0.7) * 0.12;
        b.now[p * 3] = b.tie.x + Math.cos(k * 1.7) * lean;
        b.now[p * 3 + 1] = b.tie.y + up * 0.97;
        b.now[p * 3 + 2] = b.tie.z + 0.1 * (up / 0.7) + Math.abs(Math.sin(k * 1.7)) * lean;
      }
      b.was.set(b.now);
    });
  }

  /* --------------------------------------------------------------- bursting */

  private shown(b: Balloon): boolean {
    return b.adrift === this.ruined;
  }

  /** Rubber under tension: it splits where it was hit and snaps back to the far side in rags. */
  private pop(b: Balloon, dx: number, dy: number, dz: number, quiet = false): void {
    b.whole = false;
    const x = b.now[0];
    const y = b.now[1];
    const z = b.now[2];
    if (quiet) return;
    for (let i = 0; i < SHREDS_EACH; i++) {
      const n = this.nextShred;
      this.nextShred = (n + 1) % SHREDS;
      const s = this.shreds[n];
      const a = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(1 - u * u);
      this.a.set(Math.cos(a) * r, u, Math.sin(a) * r);
      s.on = true;
      s.at.set(x, y, z).addScaledVector(this.a, RADIUS * 0.8);
      const fast = 2.5 + Math.random() * 4.5;
      s.v.copy(this.a).multiplyScalar(fast).add(this.b.set(dx * 2.5, dy * 2.5, dz * 2.5));
      s.r.set(a, u * 3, a * 2);
      s.w.set(Math.random() * 24 - 12, Math.random() * 24 - 12, Math.random() * 24 - 12);
      s.size = i === 0 ? 0.13 : 0.045 + Math.random() * 0.06;
      s.left = 9 + Math.random() * 5;
      s.down = false;
      this.rubber.setColorAt(n, this.c.setHex(b.color));
    }
    if (this.rubber.instanceColor) this.rubber.instanceColor.needsUpdate = true;
    // The gas let out all at once gives the neighbours a nudge.
    this.push(x, y, z, 0.9, 1.6);
    const h = this.host;
    const near = h.near(x, z);
    h.sound.balloonPop(near.dist, near.pan);
    if (y < LIFT + 9) h.alert(x, z, 0.75, y);
  }

  private push(x: number, y: number, z: number, reach: number, speed: number): void {
    for (const b of this.list) {
      if (!this.shown(b)) continue;
      for (let p = 0; p < POINTS; p++) {
        const dx = b.now[p * 3] - x;
        const dy = b.now[p * 3 + 1] - y;
        const dz = b.now[p * 3 + 2] - z;
        const d = Math.hypot(dx, dy, dz);
        if (d > reach || d < 1e-3) continue;
        const k = (speed * (1 - d / reach) * STEP) / d;
        b.was[p * 3] -= dx * k;
        b.was[p * 3 + 1] -= dy * k;
        b.was[p * 3 + 2] -= dz * k;
      }
    }
  }

  /** A round through the air here. */
  onShot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number): void {
    for (const b of this.list) {
      if (!this.shown(b) || (!b.whole && !b.tied)) continue;
      const n = b.now;
      const rx = n[0] - ox;
      const ry = n[1] - oy;
      const rz = n[2] - oz;
      const t = rx * dx + ry * dy + rz * dz;
      const gap = Math.hypot(rx - dx * t, ry - dy * t, rz - dz * t);
      if (t < -1 || t > end + 1 || gap > 1.4) continue;
      if (b.whole && t > 0 && t < end + RADIUS && gap < RADIUS) {
        this.pop(b, dx, dy, dz);
        continue;
      }
      // The wind of a near miss, then the string: which link passed closest to the round?
      if (b.whole && t > 0 && gap < 0.6) this.push(ox + dx * t, oy + dy * t, oz + dz * t, 0.6, 0.8);
      let cut = -1;
      let best = 0.045;
      for (let i = 0; i < POINTS - 1; i++) {
        if (!b.links[i]) continue;
        for (let k = 0; k <= 4; k++) {
          const f = k / 4;
          const px = n[i * 3] + (n[i * 3 + 3] - n[i * 3]) * f - ox;
          const py = n[i * 3 + 1] + (n[i * 3 + 4] - n[i * 3 + 1]) * f - oy;
          const pz = n[i * 3 + 2] + (n[i * 3 + 5] - n[i * 3 + 2]) * f - oz;
          const s = px * dx + py * dy + pz * dz;
          if (s < 0 || s > end + 0.05) continue;
          const d = Math.hypot(px - dx * s, py - dy * s, pz - dz * s);
          if (d < best) {
            best = d;
            cut = i;
          }
        }
      }
      if (cut < 0) continue;
      b.links[cut] = false;
      const s = this.host.near(n[0], n[2]);
      this.host.sound.stringSnap(s.dist, s.pan);
    }
  }

  onBlast(x: number, y: number, z: number): void {
    for (const b of this.list) {
      if (!this.shown(b) || !b.whole) continue;
      const dx = b.now[0] - x;
      const dy = b.now[1] - y;
      const dz = b.now[2] - z;
      const d = Math.hypot(dx, dy, dz) || 1;
      if (d < 5.5) this.pop(b, dx / d, dy / d, dz / d);
    }
    this.push(x, y, z, 14, 5);
  }

  /* ----------------------------------------------------------------- moving */

  /** Is any of the string still between this balloon and its knot? */
  private held(b: Balloon): boolean {
    return b.tied && b.links.every(Boolean);
  }

  private step(wind: number): void {
    this.clock += STEP;
    const t = this.clock;
    for (const b of this.list) {
      if (!this.shown(b)) continue;
      const { now, was } = b;
      const free = !this.held(b);
      if (free && b.whole) b.age += STEP;
      // The breeze blows in from the sea in slow gusts; higher up there is more of it.
      const high = 1 + Math.max(0, now[1] - LIFT - 5) * 0.06;
      const gust = wind * high * (0.9 + 0.7 * Math.sin(t * 0.7 + b.tie.x * 0.4) + 0.35 * Math.sin(t * 2.3 + b.turn));
      const ax = gust * (0.5 + 0.5 * Math.sin(t * 0.31 + b.turn * 0.2));
      const az = b.tied && !free ? gust * 0.45 : -gust * 0.8;
      for (let p = 0; p < POINTS; p++) {
        const i = p * 3;
        if (p === POINTS - 1 && b.tied) continue;
        const balloon = p === 0 && b.whole;
        const vx = (now[i] - was[i]) / STEP;
        const vy = (now[i + 1] - was[i + 1]) / STEP;
        const vz = (now[i + 2] - was[i + 2]) / STEP;
        const slow = balloon ? AIR : 3.2;
        // A balloon never climbs quite straight: it wobbles off its own wake.
        const sway = balloon && free ? 0.9 : 0;
        was[i] = now[i];
        was[i + 1] = now[i + 1];
        was[i + 2] = now[i + 2];
        now[i] += (vx + (slow * (ax - vx) + sway * Math.sin(t * 2.6 + b.turn)) * STEP) * STEP;
        now[i + 1] += (vy + (balloon ? LIFT_PULL - slow * vy : -9.8 - slow * vy) * STEP) * STEP;
        now[i + 2] += (vz + (slow * (az - vz) + sway * Math.cos(t * 2.1 + b.turn)) * STEP) * STEP;
      }
      // Links neither stretch nor push. The balloon has the string on its end, not the other way round.
      for (let pass = 0; pass < 5; pass++) {
        for (let p = 0; p < POINTS - 1; p++) {
          if (!b.links[p]) continue;
          const i = p * 3;
          const j = i + 3;
          const dx = now[j] - now[i];
          const dy = now[j + 1] - now[i + 1];
          const dz = now[j + 2] - now[i + 2];
          const d = Math.hypot(dx, dy, dz);
          if (d <= b.link || d < 1e-5) continue;
          const wi = p === 0 && b.whole ? 0.12 : 1;
          const wj = p + 1 === POINTS - 1 && b.tied ? 0 : 1;
          const k = (d - b.link) / d / (wi + wj);
          now[i] += dx * k * wi;
          now[i + 1] += dy * k * wi;
          now[i + 2] += dz * k * wi;
          now[j] -= dx * k * wj;
          now[j + 1] -= dy * k * wj;
          now[j + 2] -= dz * k * wj;
        }
      }
      if (!b.whole) {
        for (let p = 0; p < POINTS; p++) if (now[p * 3 + 1] < 0) now[p * 3 + 1] = was[p * 3 + 1] = 0;
        continue;
      }
      this.bump(b);
      if (now[1] > GONE) b.whole = false;
    }
    // Balloons lean on each other.
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      if (!p.whole || !this.shown(p)) continue;
      for (let j = i + 1; j < this.list.length; j++) {
        const q = this.list[j];
        if (!q.whole || !this.shown(q)) continue;
        const dx = q.now[0] - p.now[0];
        const dy = q.now[1] - p.now[1];
        const dz = q.now[2] - p.now[2];
        const d = Math.hypot(dx, dy, dz);
        if (d >= RADIUS * 1.9 || d < 1e-4) continue;
        const k = (RADIUS * 1.9 - d) / d / 2;
        p.now[0] -= dx * k;
        p.now[1] -= dy * k;
        p.now[2] -= dz * k;
        q.now[0] += dx * k;
        q.now[1] += dy * k;
        q.now[2] += dz * k;
      }
    }
  }

  /** Walls, ceilings, and your head. */
  private bump(b: Balloon): void {
    const n = b.now;
    const out = (x: number, y: number, z: number, room: number): void => {
      const dx = n[0] - x;
      const dy = n[1] - y;
      const dz = n[2] - z;
      const d = Math.hypot(dx, dy, dz);
      if (d >= room || d < 1e-4) return;
      const k = (room - d) / d;
      n[0] += dx * k;
      n[1] += dy * k;
      n[2] += dz * k;
    };
    if (n[1] < LIFT + 16) {
      for (const s of solidsNear(SOLIDS, n[0], n[2])) {
        if (s.unseen) continue;
        out(Math.max(s.minX, Math.min(s.maxX, n[0])), Math.max(s.minY, Math.min(s.maxY, n[1])), Math.max(s.minZ, Math.min(s.maxZ, n[2])), RADIUS);
      }
    }
    const h = this.host;
    if (h.alive) out(h.body.pos.x, Math.max(h.body.pos.y, Math.min(h.body.pos.y + h.body.height, n[1])), h.body.pos.z, RADIUS + 0.3);
  }

  private flutter(dt: number, stopped: boolean): void {
    for (const s of this.shreds) {
      if (!s.on) continue;
      s.left -= dt;
      if (s.left <= 0) s.on = false;
      // In the frozen second they fly apart, slow, and hang.
      if (s.down) continue;
      const drag = Math.exp(-(stopped ? 9 : 4.2) * dt);
      s.v.multiplyScalar(drag);
      if (!stopped) s.v.y -= 6.5 * dt;
      s.at.addScaledVector(s.v, dt);
      s.w.multiplyScalar(stopped ? drag : Math.exp(-0.6 * dt));
      s.r.x += s.w.x * dt;
      s.r.y += s.w.y * dt;
      s.r.z += s.w.z * dt;
      if (s.v.y > 0 || stopped) continue;
      const floor = supportTop(solidsNear(SOLIDS, s.at.x, s.at.z), s.at.x, s.at.z, 0.02, s.at.y + 0.12);
      if (s.at.y > floor + 0.012) continue;
      s.at.y = floor + 0.012;
      s.r.x = s.r.z = 0;
      s.down = true;
    }
  }

  /** `wind`: 0 in the frozen second, about a third at the party, more under the siren. */
  update(dt: number, stage: number, wind: number): void {
    if (stage > 0 !== this.ruined) {
      this.ruined = stage > 0;
      if (this.ruined) for (const b of this.list) if (!b.adrift) this.pop(b, 0, 0, 0, true);
    }
    const stopped = this.ruined && wind <= 0;
    this.flutter(dt, stopped);
    if (!stopped) {
      this.rest = Math.min(this.rest + dt, STEP * 4);
      while (this.rest >= STEP) {
        this.rest -= STEP;
        this.step(wind);
      }
    }
    this.draw();
  }

  private draw(): void {
    const up = this.b.set(0, 1, 0);
    let end = 0;
    this.list.forEach((b, i) => {
      const n = b.now;
      const seen = this.shown(b);
      if (seen && b.whole) {
        // Its neck follows the string; high in thin air it swells.
        this.a.set(n[0] - n[3], n[1] - n[4], n[2] - n[5]);
        if (!b.links[0] || this.a.lengthSq() < 1e-6) this.a.set((n[0] - b.was[0]) * 6, 0.3, (n[2] - b.was[2]) * 6);
        this.q.setFromUnitVectors(up, this.a.normalize());
        const swell = 1.08 + Math.max(0, n[1] - LIFT - 10) * 0.005;
        this.m.compose(this.a.set(n[0], n[1], n[2]), this.q, this.s.setScalar(swell));
      } else this.m.makeScale(0, 0, 0);
      this.bodies.setMatrixAt(i, this.m);
      // String nobody holds is swept up once it is well away.
      if (!seen || (!b.whole && !b.tied)) return;
      for (let p = 0; p < POINTS - 1; p++) {
        if (!b.links[p]) continue;
        const j = p * 3;
        for (let k = 0; k < 6; k++) this.line[end + k] = n[j + k];
        // The first link starts at the knot, not in the middle of the balloon.
        if (p === 0 && b.whole) {
          const d = Math.hypot(n[0] - n[3], n[1] - n[4], n[2] - n[5]) || 1;
          const s = Math.min(1, 0.2 / d);
          for (let k = 0; k < 3; k++) this.line[end + k] = n[k] + (n[3 + k] - n[k]) * s;
        }
        end += 6;
      }
    });
    this.bodies.instanceMatrix.needsUpdate = true;
    this.strings.geometry.setDrawRange(0, end / 3);
    this.strings.geometry.attributes.position.needsUpdate = true;
    let any = false;
    this.shreds.forEach((s, i) => {
      if (s.on) {
        any = true;
        this.m.compose(s.at, this.q.setFromEuler(s.r), this.s.setScalar(s.size * Math.min(1, s.left)));
      } else this.m.makeScale(0, 0, 0);
      this.rubber.setMatrixAt(i, this.m);
    });
    this.rubber.visible = any;
    if (any) this.rubber.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of [this.bodies, this.strings, this.rubber]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.bodies.dispose();
    this.rubber.dispose();
    this.group.removeFromParent();
  }
}
