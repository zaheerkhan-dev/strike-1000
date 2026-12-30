/**
 * The Stopwatch: a gun whose bolts stop dead in the air a few metres out and
 * wait. The second trigger lets every one of them go at once.
 *
 * There is only ever one on the map. It lies on the balcony during the party,
 * in the hall safe once the siren starts, and by the time machine after that.
 * Whoever dies holding it drops it with the bolts it has left.
 */
import * as THREE from '../three';
import { NO_HIT, raycastHitboxes, raycastSolids, ZONE_HEAD } from '../weapons/ballistics';
import { ACTIVE_MAP, inDanger, SOLIDS } from '../map/active-map';
import { LIFT } from '../map/map-long-second';
import type { Bot } from '../ai/bot-controller';
import { clockModel } from '../renderer/clock-model';
import { glowDisc } from '../renderer/spark-cloud';
import { BY_PLAYER, type Host } from './host';

const BOLTS = 6;
const DAMAGE = 60;
const HANG_AT = 3;
const HANG_SECONDS = 8;
const FLY_OUT = 40;
const FLY_ON = 70;
const RANGE = 60;
const FIRST_AT = 45;
const EVERY = 60;
const NOBODY = -9;
const MAX_LIVE = 12;
/** Stopwatch party: everyone has one, all refilled together. */
const PARTY_LIVE = 120;
const REFILL = 10;

type Phase = 'party' | 'siren' | 'after';
const HOMES: Record<Phase, [number, number, number]> = {
  party: [0, 3.6 + LIFT, -2],
  siren: [3.6, LIFT, -20.9],
  after: [0, 0, -12.7],
};

interface Bolt {
  on: boolean;
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  /** Metres flown in this stretch. */
  run: number;
  state: 'out' | 'hang' | 'go';
  t: number;
  by: number;
}

export class Stopwatch {
  readonly group = new THREE.Group();
  bolts = 0;
  /** BY_PLAYER, a bot's id, or NOBODY. */
  holder = NOBODY;
  /** Lying somewhere, waiting to be picked up. */
  lying = false;
  /** Seconds until the next one appears. */
  nextIn = FIRST_AT;
  private x = 0;
  private y = 0;
  private z = 0;
  private live: Bolt[];
  private phase: Phase = 'party';
  /** Seconds before each bot acts again. */
  private botWait = new Map<number, number>();
  /** Stopwatch party: what each bot has left. */
  private botBolts = new Map<number, number>();
  private refillIn = REFILL;
  private readonly max: number;
  private hum = 0;
  private clock: THREE.Group;
  private hand: THREE.Object3D;
  private beam: THREE.Mesh;
  private meshes: THREE.Group[] = [];
  private normal = { x: 0, y: 0, z: 0 };
  private zone = { zone: NO_HIT };

  constructor(private host: Host, readonly party = false) {
    this.max = party ? PARTY_LIVE : MAX_LIVE;
    this.live = Array.from({ length: this.max }, () => ({
      on: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, run: 0, state: 'out' as const, t: 0, by: NOBODY,
    }));
    const [clock, hand] = clockModel(1);
    this.clock = clock;
    this.hand = hand;
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.28, 3.4, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x7ff0e0, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    );
    this.group.add(this.clock, this.beam);
    const dart = new THREE.ConeGeometry(0.035, 0.34, 6).rotateX(-Math.PI / 2);
    const core = new THREE.MeshBasicMaterial({ color: 0xd8fff6, fog: false });
    const halo = new THREE.SpriteMaterial({ map: glowDisc(), color: 0x4fe6cf, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    for (let i = 0; i < this.max; i++) {
      const g = new THREE.Group();
      const s = new THREE.Sprite(halo);
      s.scale.setScalar(0.42);
      g.add(new THREE.Mesh(dart, core), s);
      g.visible = false;
      this.group.add(g);
      this.meshes.push(g);
    }
    this.clock.visible = this.beam.visible = false;
    this.reset();
  }

  get heldByPlayer(): boolean {
    return this.holder === BY_PLAYER;
  }

  private boltsOf(who: number): number {
    return who === BY_PLAYER ? this.bolts : (this.botBolts.get(who) ?? BOLTS);
  }

  get hanging(): number {
    return this.live.filter((b) => b.on && b.by === BY_PLAYER && b.state !== 'go').length;
  }

  /** Bolts stopped in the air, so whoever is walking can go round them. */
  hangingSpots(): { x: number; y: number; z: number }[] {
    return this.live.filter((b) => b.on && b.state === 'hang');
  }

  /** Where it lies, for the marker; null when somebody has it or it is not out yet. */
  spot(): { x: number; y: number; z: number } | null {
    return this.lying ? { x: this.x, y: this.y, z: this.z } : null;
  }

  private place(x: number, y: number, z: number, bolts: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.bolts = bolts;
    this.holder = NOBODY;
    this.lying = true;
  }

  private appear(): void {
    const [x, y, z] = HOMES[this.phase];
    this.place(x, y, z, BOLTS);
    const where = this.phase === 'party' ? 'On the balcony' : this.phase === 'siren' ? 'In the hall safe. Quick.' : 'By the time machine';
    this.host.say(4, 'THE STOPWATCH IS OUT', where);
  }

  /** The story moved on: the next one turns up somewhere else. */
  setPhase(phase: Phase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    if (phase === 'after') {
      for (const b of this.live) if (inDanger(b.x, b.y, b.z) || b.by === NOBODY) b.on = false;
      if (this.lying) this.lying = false;
      this.nextIn = 14;
    } else if (this.holder === NOBODY && !this.party) {
      this.appear();
    }
  }

  /** `by` pulls the first trigger: a bolt flies out and stops. */
  fire(by: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): boolean {
    if ((!this.party && this.holder !== by) || this.boltsOf(by) <= 0) return false;
    const b = this.live.find((q) => !q.on);
    if (!b) return false;
    Object.assign(b, { on: true, x: ox, y: oy, z: oz, dx, dy, dz, run: 0, state: 'out', t: 0, by });
    if (by === BY_PLAYER || !this.party) this.bolts--;
    else this.botBolts.set(by, this.boltsOf(by) - 1);
    const s = this.host.near(ox, oz);
    this.host.sound.boltFire(s.dist, s.pan);
    return true;
  }

  /** The second trigger. Returns how many were let go. */
  release(by: number): number {
    let n = 0;
    for (const b of this.live) {
      if (!b.on || b.state === 'go' || (by !== NOBODY && b.by !== by)) continue;
      b.state = 'go';
      b.run = 0;
      n++;
      if (n === 1) {
        const s = this.host.near(b.x, b.z);
        this.host.sound.boltRelease(s.dist, s.pan);
        this.host.alert(b.x, b.z, 0.8, b.y);
      }
    }
    if (n > 0 && by !== NOBODY && !this.party && this.bolts <= 0) this.spent();
    return n;
  }

  /** A time slip lets everything go. */
  releaseAll(): void {
    this.release(NOBODY);
  }

  private spent(): void {
    this.holder = NOBODY;
    this.lying = false;
    this.nextIn = Math.max(this.nextIn, 20);
  }

  /** Someone died: their bolts vanish, and the gun drops where they stood. */
  onDeath(who: number, x: number, y: number, z: number): void {
    for (const b of this.live) if (b.on && b.by === who && b.state !== 'go') b.on = false;
    if (this.party) {
      if (who === BY_PLAYER) this.bolts = BOLTS;
      else this.botBolts.delete(who);
      return;
    }
    if (this.holder !== who) return;
    if (this.bolts > 0) this.place(x, y, z, this.bolts);
    else this.spent();
  }

  /** A bullet along this ray breaks the first hanging bolt it meets. */
  shotAt(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number): void {
    for (const b of this.live) {
      if (!b.on || b.state !== 'hang') continue;
      const t = (b.x - ox) * dx + (b.y - oy) * dy + (b.z - oz) * dz;
      if (t < 0 || t > end) continue;
      if (Math.hypot(ox + dx * t - b.x, oy + dy * t - b.y, oz + dz * t - b.z) > 0.16) continue;
      b.on = false;
      this.host.effects.spawnImpact(b.x, b.y, b.z, 0, 1, 0, 'metal');
      const s = this.host.near(b.x, b.z);
      this.host.sound.metalHit(s.dist, s.pan);
      return;
    }
  }

  /** Returns true on the tick the player picks it up. */
  update(dt: number): boolean {
    const h = this.host;
    let taken = false;
    if (this.party) {
      this.refillIn -= dt;
      if (this.refillIn <= 0) {
        this.refillIn = REFILL;
        this.bolts = BOLTS;
        this.botBolts.clear();
      }
      for (const bot of h.bots) this.botUse(dt, bot);
    } else if (!this.lying && this.holder === NOBODY) {
      this.nextIn -= dt;
      if (this.nextIn <= 0 && ACTIVE_MAP.id === 'long-second') {
        this.nextIn = EVERY;
        this.appear();
      }
    }
    if (this.lying) {
      const close = (p: { x: number; y: number; z: number }): boolean => Math.hypot(p.x - this.x, p.z - this.z) < 1.1 && Math.abs(p.y - this.y) < 1.4;
      if (h.alive && close(h.body.pos)) {
        this.holder = BY_PLAYER;
        this.lying = false;
        taken = true;
      } else {
        for (const b of h.bots) {
          if (!b.alive || !close(b.pos)) continue;
          this.holder = b.id;
          this.lying = false;
          this.botWait.set(b.id, 1);
          break;
        }
      }
    }
    if (this.holder >= 0) this.botUse(dt, h.bots.find((b) => b.id === this.holder));
    for (const b of this.live) if (b.on) this.stepBolt(b, dt);

    this.hum -= dt;
    if (this.hum <= 0) {
      this.hum = 1;
      const b = this.live.find((q) => q.on && q.state === 'hang');
      const at = b ?? this.spot();
      if (at) {
        const s = h.near(at.x, at.z);
        if (s.dist < 9) h.sound.clockTick((1 - s.dist / 9) * 0.6, s.pan);
      }
    }
    return taken;
  }

  /** Bots hang two or three across the line to their target, then let go. */
  private botUse(dt: number, bot: Bot | undefined): void {
    if (!bot || !bot.alive || bot.operating) return;
    const wait = (this.botWait.get(bot.id) ?? 0) - dt;
    this.botWait.set(bot.id, wait);
    if (wait > 0) return;
    const out = this.live.filter((b) => b.on && b.by === bot.id && b.state !== 'go').length;
    if (out >= 3 || (out > 0 && (this.boltsOf(bot.id) <= 0 || !bot.hasTarget))) {
      this.release(bot.id);
      this.botWait.set(bot.id, this.party ? 0.6 : 1.4);
      return;
    }
    // With nothing but a Stopwatch, close range is no reason to hold back.
    if (!bot.hasTarget || !bot.aimReady || (!this.party && bot.targetDist < 4)) return;
    const oy = bot.pos.y + bot.eye - 0.1;
    const dx = bot.targetX - bot.pos.x + (Math.random() - 0.5) * 1.2;
    const dy = bot.targetY + bot.targetHeight * 0.6 - oy;
    const dz = bot.targetZ - bot.pos.z + (Math.random() - 0.5) * 1.2;
    const d = Math.hypot(dx, dy, dz) || 1;
    this.fire(bot.id, bot.pos.x, oy, bot.pos.z, dx / d, dy / d, dz / d);
    bot.fireCooldown = Math.max(bot.fireCooldown, 0.5);
    this.botWait.set(bot.id, 0.42);
  }

  private stepBolt(b: Bolt, dt: number): void {
    b.t += dt;
    if (b.state === 'hang') {
      // Left alone long enough, it just drops.
      if (b.t > HANG_SECONDS) {
        b.on = false;
        this.host.effects.spawnImpact(b.x, b.y, b.z, 0, -1, 0, 'metal', 0.6);
      }
      return;
    }
    const step = (b.state === 'out' ? Math.min(FLY_OUT * dt, HANG_AT - b.run) : FLY_ON * dt);
    const wall = raycastSolids(b.x, b.y, b.z, b.dx, b.dy, b.dz, step, SOLIDS, this.normal);
    let end = wall.surface === 'none' ? step : wall.t;
    let who: Bot | null | undefined;
    let head = false;
    const h = this.host;
    if (b.by !== BY_PLAYER && h.alive) {
      const p = h.body;
      const t = raycastHitboxes(b.x, b.y, b.z, b.dx, b.dy, b.dz, end, p.pos.x, p.pos.y, p.pos.z, p.height, h.yaw, this.zone);
      if (t >= 0 && t < end) {
        end = t;
        who = null;
        head = this.zone.zone === ZONE_HEAD;
      }
    }
    for (const o of h.bots) {
      if (!o.alive || o.id === b.by) continue;
      const t = raycastHitboxes(b.x, b.y, b.z, b.dx, b.dy, b.dz, end, o.pos.x, o.pos.y, o.pos.z, o.height, o.yaw, this.zone);
      if (t < 0 || t >= end) continue;
      end = t;
      who = o;
      head = this.zone.zone === ZONE_HEAD;
    }
    b.x += b.dx * end;
    b.y += b.dy * end;
    b.z += b.dz * end;
    b.run += end;
    if (who !== undefined) {
      b.on = false;
      if (h.hurt(who, DAMAGE * (head ? 1.5 : 1), 'STOPWATCH', b.by, b.x - b.dx, b.z - b.dz)) h.effects.spawnImpact(b.x, b.y, b.z, -b.dx, -b.dy, -b.dz, 'flesh', 1.4);
      return;
    }
    if (wall.surface !== 'none') {
      b.on = false;
      h.effects.spawnImpact(b.x, b.y, b.z, this.normal.x, this.normal.y, this.normal.z, 'metal', 1.3);
      return;
    }
    if (b.state === 'out' && b.run >= HANG_AT - 1e-3) {
      b.state = 'hang';
      b.t = 0;
    } else if (b.run > RANGE) {
      b.on = false;
    }
  }

  draw(time: number): void {
    this.clock.visible = this.beam.visible = this.lying;
    if (this.lying) {
      this.clock.position.set(this.x, this.y + 1 + Math.sin(time * 2) * 0.06, this.z);
      this.clock.rotation.y = time * 1.4;
      this.hand.rotation.z = -Math.floor(time * 2) * (Math.PI / 6);
      this.beam.position.set(this.x, this.y + 1.7, this.z);
    }
    for (let i = 0; i < this.max; i++) {
      const b = this.live[i];
      const m = this.meshes[i];
      m.visible = b.on;
      if (!b.on) continue;
      m.position.set(b.x, b.y, b.z);
      m.lookAt(b.x - b.dx, b.y - b.dy, b.z - b.dz);
      const s = b.state === 'hang' ? 1 + Math.sin(time * 9 + i) * 0.12 : 1.15;
      m.scale.setScalar(s);
    }
  }

  reset(): void {
    for (const b of this.live) b.on = false;
    this.phase = 'party';
    this.holder = this.party ? BY_PLAYER : NOBODY;
    this.lying = false;
    this.bolts = this.party ? BOLTS : 0;
    this.nextIn = FIRST_AT;
    this.botWait.clear();
    this.botBolts.clear();
    this.refillIn = REFILL;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
  }
}
