/**
 * Cars you can get into. Rules and physics only; `car-fleet.ts` draws them and
 * `vehicle-specs.ts` says what each kind can do.
 *
 * A car is solid through the map's own boxes: four of them travel with it, so
 * bullets, bodies, bots and cameras treat a moving car like any other wall.
 */
import type { Bot } from '../ai/bot-controller';
import { ACTIVE_MAP, BOUNDS_CLAMP, deepSurface, SOLIDS } from '../map/active-map';
import { isSunk } from '../map/map-def';
import { moveSolid, solidsNear } from '../map/solid-grid';
import { bodyFree, supportTop } from '../map/walk';
import type { AABB } from '../types';
import { rayAABB } from '../weapons/ballistics';
import type { ShotPath } from '../weapons/shot-path';
import { BY_NOBODY, BY_PLAYER, type Host } from './host';
import { BODY, DRIVE_NAME, VEHICLES, type VehicleSpec } from './vehicle-specs';

export interface Pedals {
  /** -1 brake or reverse .. 1 full throttle. */
  gas: number;
  /** -1 left .. 1 right. */
  steer: number;
  hand: boolean;
}

export interface Vehicle {
  id: number;
  spec: VehicleSpec;
  paint: number;
  home: { x: number; y: number; z: number; yaw: number };
  /** Boxes on the live stage: bonnet, cabin, boot, glass over the cabin. */
  boxes: AABB[];
  x: number; y: number; z: number; yaw: number;
  /** Where it was one step ago, to draw in between. */
  was: { x: number; y: number; z: number; yaw: number };
  vx: number; vy: number; vz: number;
  spin: number;
  steer: number;
  gas: number;
  hand: boolean;
  /** Nose up and right side down, from the ground under the wheels. */
  pitch: number;
  roll: number;
  /** Body on its springs: squat, lean, bounce. */
  squat: number;
  lean: number;
  bounce: number;
  bounceV: number;
  /** Radians the wheels have turned. */
  rolled: number;
  /** Tyres sliding, 0..1. */
  slip: number;
  /** How far the back tyres have let go, 0 gripping .. 1 fully sideways. */
  drift: number;
  /** Standing with the handbrake on. A car left while moving rolls until it stops by itself. */
  parked: boolean;
  /** Whoever set it moving; what it runs over is theirs. */
  sentBy: number;
  /** Seconds a dead driver's foot stays on the pedal. */
  slump: number;
  revs: number;
  gear: number;
  health: number;
  /** Seconds until a burning car goes up; -1 when it is not about to. */
  fuse: number;
  wreck: boolean;
  drowned: boolean;
  /** Seconds since it was lost. */
  lostFor: number;
  lastHitBy: number;
  /** Driver's door, 0 shut .. 1 open. */
  door: number;
  /** 0 outside .. 1 settled in the seat. */
  seated: number;
  awake: boolean;
  /** Seconds it has stood where somebody left it. */
  idle: number;
  /** Left hard up against something. */
  jammed: boolean;
}

/** What the world does when a car drives into something that can give way. */
export type Ram = (box: AABB, x: number, z: number) => boolean;

const RIDE_STEP = 0.4;
const WHEEL_X = BODY.hubX;
const CIRCLE = 0.9;
/** Three circles along the car stand in for its outline. */
const SPREAD = 1.34;
/** The body as circles: how far along, how far to the right, how wide. The small ones are its corners. */
const OUTLINE = [
  [SPREAD, 0, CIRCLE], [0, 0, CIRCLE], [-SPREAD, 0, CIRCLE],
  [1.93, 0.62, 0.32], [1.93, -0.62, 0.32], [-1.93, 0.62, 0.32], [-1.93, -0.62, 0.32],
] as const;
/** Seconds a car stands about before it goes back to its parking place, jammed against something or not. */
const TOWED_JAMMED = 9;
const TOWED = 80;
const REACH = 1.7;
const SIT_TIME = 0.62;
const FUSE = 3.4;
const COMES_BACK = 26;
const GRAVITY = 17;
/** Hardest the tyres can pull it round a bend while they grip, m/s². */
const CORNER = 20;
/** In a drift: how fast full lock swings the nose, and how hard the car wants to straighten out again. */
const SWING = 2.4;
const STRAIGHTEN = 1.9;
/** Seconds after you get out in which your own car cannot run you over. */
const CLEAR_OF_IT = 1;
const GEARS = [0, 0.22, 0.42, 0.66, 1.02];

/** Where the map first put each box. The boxes are shared by every match, and cars leave them all over the place. */
const born = new WeakMap<AABB, AABB>();
function first(b: AABB): AABB {
  let at = born.get(b);
  if (!at) born.set(b, (at = { ...b }));
  return at;
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const IDLE: Pedals = { gas: 0, steer: 0, hand: false };

export class Vehicles {
  readonly list: Vehicle[] = [];
  driving: Vehicle | null = null;
  /** Look out through the windscreen instead of over the roof. */
  inside = false;
  private owner = new Map<AABB, Vehicle>();
  private lastRun = new Map<number, number>();
  private near: AABB[] = [];
  private crunchWait = 0;
  private noiseWait = 0;
  private leftAt = -9;
  private stage = -1;
  /** For the visuals: something hit something here, this hard. */
  onScrape: ((x: number, y: number, z: number, nx: number, nz: number, hard: number) => void) | null = null;
  onWreck: ((v: Vehicle) => void) | null = null;
  onGlass: ((v: Vehicle) => void) | null = null;

  constructor(private host: Host, private ram: Ram) {
    this.adopt();
  }

  /** Take charge of the cars' boxes on whichever stage is live, and put them where the cars are. */
  private adopt(): void {
    this.owner.clear();
    const found = new Map<number, { kind: string; boxes: AABB[] }>();
    for (const s of ACTIVE_MAP.solids) {
      const m = DRIVE_NAME.exec(s.name ?? '');
      if (!m) continue;
      const id = Number(m[2]);
      const f = found.get(id) ?? { kind: m[1], boxes: [] };
      f.boxes.push(s);
      first(s);
      found.set(id, f);
    }
    for (const [id, { kind, boxes }] of found) {
      let v = this.list.find((q) => q.id === id);
      if (!v) this.list.push((v = this.make(id, kind, boxes)));
      const bonnet = boxes.find((b) => b.mat === 'hard')!;
      const glass = boxes.find((b) => b.mat === 'glass')!;
      const middle = (b: AABB): number => (first(b).minX + first(b).maxX) / 2;
      const thin = boxes.filter((b) => b.mat === 'thin').sort((a, b) => Math.abs(middle(a) - middle(glass)) - Math.abs(middle(b) - middle(glass)));
      v.boxes = [bonnet, thin[0], thin[1], glass];
      for (const b of v.boxes) this.owner.set(b, v);
    }
    for (const v of this.list) this.place(v);
    this.stage = ACTIVE_MAP.stage;
    // A new stage can drop a wall on a parked car. It gets out of the way first.
    for (const v of this.list) {
      const home = this.clearSpot(v, v.home);
      if (home) Object.assign(v.home, home);
      if (this.fits(v, v.x, v.y, v.z, v.yaw, -0.06)) continue;
      const at = this.clearSpot(v, v) ?? home;
      if (at && v !== this.driving) this.stand(v, at);
    }
  }

  /** Is there room for the whole body here? `spare` asks for that much air around it. */
  private fits(v: Vehicle, x: number, y: number, z: number, yaw: number, spare: number): boolean {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    for (const b of SOLIDS) {
      if (b.maxX < x - 4 || b.minX > x + 4 || b.maxZ < z - 4 || b.minZ > z + 4) continue;
      if (b.maxY <= y + RIDE_STEP || b.minY >= y + 1.2 * v.spec.scale[1] || isSunk(b) || this.owner.get(b) === v) continue;
      for (const [along, right, r] of OUTLINE) {
        const cx = x + fx * along - fz * right;
        const cz = z + fz * along + fx * right;
        if (Math.hypot(cx - clamp(cx, b.minX, b.maxX), cz - clamp(cz, b.minZ, b.maxZ)) < r + spare) return false;
      }
    }
    return true;
  }

  /** The nearest place around here with room for the car and level ground under it. */
  private clearSpot(v: Vehicle, at: { x: number; y: number; z: number; yaw: number }): { x: number; y: number; z: number; yaw: number } | null {
    for (let r = 0; r <= 9; r += 0.75) {
      const turns = r === 0 ? 1 : 12;
      for (let i = 0; i < turns; i++) {
        const a = (i / turns) * Math.PI * 2;
        const x = at.x + Math.cos(a) * r;
        const z = at.z + Math.sin(a) * r;
        if (Math.abs(supportTop(SOLIDS, x, z, 0.5, at.y + RIDE_STEP) - at.y) > 0.25) continue;
        for (const yaw of r === 0 ? [at.yaw] : [at.yaw, at.yaw + Math.PI / 2]) if (this.fits(v, x, at.y, z, yaw, 0.3)) return { x, y: at.y, z, yaw };
      }
    }
    return null;
  }

  /** Put the car down somewhere, at rest. */
  private stand(v: Vehicle, at: { x: number; y: number; z: number; yaw: number }): void {
    Object.assign(v, { x: at.x, y: at.y, z: at.z, yaw: at.yaw, vx: 0, vy: 0, vz: 0, spin: 0, idle: 0, jammed: false });
    v.was = { x: at.x, y: at.y, z: at.z, yaw: at.yaw };
    this.place(v);
  }

  /** Can the player see a car standing here? */
  private inSight(v: Vehicle, x: number, y: number, z: number): boolean {
    const p = this.host.body.pos;
    const dx = x - p.x;
    const dy = y + 0.9 - (p.y + 1.6);
    const dz = z - p.z;
    const far = Math.hypot(dx, dy, dz);
    if (far < 14) return true;
    for (const b of SOLIDS) {
      if (b.unseen || b.mat === 'glass' || isSunk(b) || this.owner.has(b)) continue;
      const t = rayAABB(p.x, p.y + 1.6, p.z, dx / far, dy / far, dz / far, b);
      if (t >= 0 && t < far - 2.4) return false;
    }
    return true;
  }

  /** A car left lying about goes back to where it was parked, while nobody is looking. */
  private tow(v: Vehicle, dt: number): void {
    if (v === this.driving || v.awake || v.wreck || v.drowned || v.fuse >= 0) {
      v.idle = 0;
      return;
    }
    const before = v.idle;
    v.idle += dt;
    if (before < 1 && v.idle >= 1) v.jammed = !this.fits(v, v.x, v.y, v.z, v.yaw, 0.22);
    if (v.idle < (v.jammed ? TOWED_JAMMED : TOWED) || Math.floor(before) === Math.floor(v.idle)) return;
    const { home } = v;
    if (Math.hypot(v.x - home.x, v.z - home.z) < 2.5) return;
    if (ACTIVE_MAP.stage > 0 && Math.hypot(home.x, home.z + 11) < 21) return;
    if (this.inSight(v, v.x, v.y, v.z) || this.inSight(v, home.x, home.y, home.z)) return;
    if (this.host.bots.some((b) => b.alive && (Math.hypot(b.pos.x - home.x, b.pos.z - home.z) < 4 || Math.hypot(b.pos.x - v.x, b.pos.z - v.z) < 5))) return;
    if (this.fits(v, home.x, home.y, home.z, home.yaw, 0.1)) this.stand(v, home);
  }

  private make(id: number, kind: string, boxes: AABB[]): Vehicle {
    const spec = VEHICLES[kind] ?? VEHICLES.sports;
    const at = boxes.map(first);
    const lo = Math.min(...at.map((b) => b.minX));
    const hi = Math.max(...at.map((b) => b.maxX));
    const nose = at.find((b) => b.mat === 'hard')!;
    const home = {
      x: (lo + hi) / 2, y: Math.min(...at.map((b) => b.minY)), z: (nose.minZ + nose.maxZ) / 2,
      yaw: nose.minX > lo + 0.1 ? -Math.PI / 2 : Math.PI / 2,
    };
    const v = { id, spec, home, boxes, paint: spec.paints[Math.floor((id - 1) / 2) % spec.paints.length] } as Vehicle;
    this.fresh(v);
    return v;
  }

  private fresh(v: Vehicle): void {
    Object.assign(v, {
      ...v.home, was: { ...v.home }, vx: 0, vy: 0, vz: 0, spin: 0, steer: 0, gas: 0, hand: false, pitch: 0, roll: 0,
      squat: 0, lean: 0, bounce: 0, bounceV: 0, rolled: 0, slip: 0, revs: 0, gear: 0, health: v.spec.health, fuse: -1, wreck: false,
      drowned: false, lostFor: 0, lastHitBy: BY_NOBODY, door: 0, seated: 0, awake: false, idle: 0, jammed: false,
      drift: 0, parked: true, sentBy: BY_NOBODY, slump: 0,
    });
  }

  setStage(): void {
    const first = ACTIVE_MAP.stage === 1 && this.stage === 0;
    this.adopt();
    // Whatever stood by the house when it went up is scrap now.
    if (first) for (const v of this.list) if (!v.wreck && Math.hypot(v.x, v.z + 11) < 21) this.scrap(v);
  }

  reset(): void {
    this.leave();
    for (const v of this.list) this.fresh(v);
    this.adopt();
    this.lastRun.clear();
  }

  /* ------------------------------------------------------- the solid shape */

  private readonly spot = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };

  private place(v: Vehicle): void {
    const s = Math.sin(v.yaw);
    const c = Math.cos(v.yaw);
    const half = 0.86 * (Math.abs(s) + Math.abs(c)) * 0.94;
    const h = v.spec.scale[1];
    const put = (b: AABB, along: number, r: number, lo: number, hi: number): void => {
      const q = this.spot;
      const x = v.x - s * along;
      const z = v.z - c * along;
      q.minX = x - r;
      q.maxX = x + r;
      q.minZ = z - r;
      q.maxZ = z + r;
      q.minY = v.y + lo * h;
      q.maxY = v.y + hi * h;
      moveSolid(ACTIVE_MAP.solids, b, q);
    };
    const [bonnet, cabin, boot, glass] = v.boxes;
    put(bonnet, SPREAD, half, 0.02, 0.86);
    put(cabin, 0, half, 0.02, 0.84);
    put(boot, -SPREAD, half, 0.02, 0.94);
    put(glass, -0.12, half * 0.84, 0.84, v.wreck ? 1.1 : 1.24);
  }

  /** Everything solid near a point, except this car. */
  private around(v: Vehicle, reach: number): void {
    this.near.length = 0;
    for (const b of SOLIDS) {
      if (b.maxX < v.x - reach || b.minX > v.x + reach || b.maxZ < v.z - reach || b.minZ > v.z + reach || isSunk(b)) continue;
      if (this.owner.get(b) !== v) this.near.push(b);
    }
  }

  /** Solids the chase camera has to stay in front of. */
  get walls(): AABB[] {
    return this.near;
  }

  /* ------------------------------------------------------ getting in and out */

  /** The car within arm's reach, if there is one to take. */
  reachable(): Vehicle | null {
    if (this.driving || !this.host.alive) return null;
    const p = this.host.body.pos;
    let best: Vehicle | null = null;
    let bestD = REACH;
    for (const v of this.list) {
      if (v.wreck || v.drowned || v.fuse >= 0 || Math.abs(p.y - v.y) > 1.1) continue;
      const dx = p.x - v.x;
      const dz = p.z - v.z;
      const s = Math.sin(v.yaw);
      const c = Math.cos(v.yaw);
      const along = Math.max(0, Math.abs(-dx * s - dz * c) - 2.2);
      const aside = Math.max(0, Math.abs(dx * c - dz * s) - 0.9);
      const d = Math.hypot(along, aside);
      if (d >= bestD) continue;
      best = v;
      bestD = d;
    }
    return best;
  }

  enter(v: Vehicle): void {
    this.driving = v;
    v.seated = 0;
    v.awake = true;
    v.parked = false;
    v.slump = 0;
    v.sentBy = BY_PLAYER;
    v.lastHitBy = BY_NOBODY;
    const n = this.host.near(v.x, v.z);
    this.host.sound.carDoor(true, n.dist, n.pan);
    this.host.sound.carStart(0.5);
    this.host.alert(v.x, v.z, 0.8, v.y);
  }

  /**
   * Out of the driver's door, or whichever side has room. The car carries on
   * without you; a driver who was killed keeps a foot on the pedal for a moment.
   */
  leave(killed = false): void {
    const v = this.driving;
    if (!v) return;
    this.driving = null;
    this.leftAt = this.host.time;
    v.slump = killed && v.gas > 0.2 && !v.wreck && !v.drowned ? 0.5 + Math.random() * 0.8 : 0;
    v.hand = false;
    v.seated = 0;
    v.door = 1;
    this.host.sound.carEngine(null);
    const { body } = this.host;
    const s = Math.sin(v.yaw);
    const c = Math.cos(v.yaw);
    const spots: [number, number, number][] = [[-1.62, 0, 0], [1.62, 0, 0], [-1.62, -1, 0], [1.62, -1, 0], [0, -2.9, 0], [0, 2.9, 0], [0, 0, 1.4 * v.spec.scale[1]]];
    let away = 0;
    for (const [side, along, up] of spots) {
      const x = v.x + c * side - s * along;
      const z = v.z - s * side - c * along;
      const near = solidsNear(SOLIDS, x, z);
      const y = up > 0 ? v.y + up : supportTop(near, x, z, 0.3, v.y + 0.7);
      if (up === 0 && (v.y - y > 1.2 || !bodyFree(near, x, y, z, 0.33, 1.3))) continue;
      body.pos.x = x;
      body.pos.y = y;
      body.pos.z = z;
      away = Math.sign(side) * 1.7;
      break;
    }
    // You leave at the speed you were going, and clear of the car.
    body.vel.x = v.vx * 0.92 + c * away;
    body.vel.y = 0;
    body.vel.z = v.vz * 0.92 - s * away;
    body.grounded = false;
    body.stoodAt = body.pos.y;
    const n = this.host.near(v.x, v.z);
    this.host.sound.carDoor(false, n.dist, n.pan);
  }

  /* --------------------------------------------------------------- driving */

  /** One step. `pedals` belong to whoever is in the car. */
  update(dt: number, pedals: Pedals): void {
    this.crunchWait -= dt;
    for (const v of this.list) {
      const w = v.was;
      w.x = v.x;
      w.y = v.y;
      w.z = v.z;
      w.yaw = v.yaw;
      this.life(v, dt);
      this.tow(v, dt);
      const mine = v === this.driving;
      if (mine) v.seated = Math.min(1, v.seated + dt / SIT_TIME);
      // The door swings open for you, and is pulled shut once you sit.
      const wantDoor = mine && v.seated < 0.55 ? 1 : 0;
      v.door += clamp(wantDoor - v.door, -dt / 0.3, dt / 0.2);
      if (!v.awake) continue;
      const ready = mine && v.seated >= 1 && !v.wreck && !v.drowned;
      this.step(v, ready ? pedals : mine ? IDLE : this.alone(v, dt), dt);
      if (mine || Math.hypot(v.vx, v.vz) >= 0.05 || Math.abs(v.vy) >= 0.05) continue;
      v.parked = true;
      v.sentBy = BY_NOBODY;
      if (v.door === 0) v.awake = false;
    }
    if (this.driving) this.carry(this.driving, dt);
  }

  /** What the pedals do with nobody at the wheel. */
  private alone(v: Vehicle, dt: number): Pedals {
    v.slump = v.wreck || v.drowned ? 0 : Math.max(0, v.slump - dt);
    const p = this.empty;
    p.gas = v.slump > 0 ? 0.55 : 0;
    // The wheel stays where it was let go, and slowly finds straight again.
    p.steer = v.parked ? 0 : v.steer * 0.9;
    p.hand = v.parked && !v.wreck;
    return p;
  }

  private readonly empty: Pedals = { gas: 0, steer: 0, hand: false };

  /**
   * How far the back has let go. The handbrake breaks it loose, so does braking
   * hard into a bend or flooring it on full lock; then the throttle holds it
   * there until the car has come straight.
   */
  private letGo(v: Vehicle, p: Pedals, along: number, angle: number, dt: number): void {
    const turning = Math.abs(p.steer);
    let want = 0;
    if (along > 3) {
      if (p.hand) want = turning > 0.15 ? 1 : 0.6;
      else if (v.drift > 0.12 && p.gas > 0.25 && along > 4 && Math.abs(angle) > 0.14) want = 0.74;
      else if (p.gas < -0.5 && turning > 0.6 && along > 10) want = 0.45;
      else if (p.gas > 0.9 && turning > 0.85 && along > 5 && along < 12) want = 0.3;
    } else if (p.hand && p.gas > 0.5 && turning > 0.15 && along > -1) want = 1;
    v.drift += (want - v.drift) * (1 - Math.exp(-(want > v.drift ? 12 : 3.2) * dt));
    if (v.drift < 0.01) v.drift = 0;
  }

  private step(v: Vehicle, p: Pedals, dt: number): void {
    const spec = v.spec;
    v.gas += (p.gas - v.gas) * (1 - Math.exp(-10 * dt));
    v.hand = p.hand;
    v.steer += (p.steer - v.steer) * (1 - Math.exp(-(p.steer === 0 ? 10 : 6.5) * dt));
    let fx = -Math.sin(v.yaw);
    let fz = -Math.cos(v.yaw);
    let along = v.vx * fx + v.vz * fz;
    let aside = v.vx * -fz + v.vz * fx;
    const before = along;
    this.around(v, 8);
    const ground = this.wheels(v);
    const flying = v.y > ground + 0.06;

    if (!flying) {
      const hurt = v.health < spec.health * 0.3 ? 0.7 : 1;
      if (p.gas > 0.02) along += (along < -0.5 ? spec.brake : spec.power * hurt * Math.max(0, 1 - along / spec.top)) * p.gas * dt;
      else if (p.gas < -0.02) along += (along > 0.5 ? spec.brake : spec.power * 0.65 * Math.max(0, 1 + along / spec.reverse)) * p.gas * dt;
      else {
        // Rolling free: the engine and the tyres take a little off, more on bare rims.
        const drag = v.wreck ? 6 : Math.abs(along) < 1.2 ? 1.3 : 0.45;
        along = along * Math.exp((v === this.driving ? -0.5 : -0.24) * dt);
        along -= clamp(along, -drag * dt, drag * dt);
      }
      const speed = Math.hypot(along, aside);
      // How far the nose points inside the way it is really going; right is positive.
      const angle = along > 0 && speed > 1.5 ? Math.atan2(-aside, along) : 0;
      this.letGo(v, p, along, angle, dt);
      // Only the back wheels lock, so it slows far less than the brakes do, least of all sideways.
      if (p.hand) {
        const drag = v.parked ? 11 : p.gas > 0.5 ? 1.5 : 7 - 3 * v.drift;
        along -= clamp(along, -drag * dt, drag * dt);
      }
      // Tyres kill the sideways speed. What they bite out of a slide comes back as speed along the nose.
      const wide = aside * aside;
      aside *= Math.exp(-spec.grip * (spec.slide / spec.grip) ** v.drift * dt);
      along = Math.sign(along) * Math.sqrt(along * along + (wide - aside * aside) * (0.35 + 0.45 * v.drift));

      const lock = (spec.lock / (1 + (along / spec.lockSpeed) ** 2)) * v.steer;
      const most = CORNER / Math.max(4, Math.abs(along));
      const round = clamp((along * Math.tan(lock)) / spec.wheelbase, -most, most);
      // Sideways, the wheel sets the angle: hold it to stay out, let go or steer against it to come back.
      const pace = Math.max(clamp(speed / 7, 0, 1), p.hand && p.gas > 0.5 ? 0.75 : 0);
      const swing = (SWING * v.steer - STRAIGHTEN * angle) * pace;
      const turn = round + (swing - round) * Math.min(1, v.drift * 1.35);
      v.spin += (turn - v.spin) * (1 - Math.exp(-(11 - 5 * v.drift) * dt));
    }
    v.yaw = wrap(v.yaw - v.spin * dt);
    v.vx = fx * along - fz * aside;
    v.vz = fz * along + fx * aside;
    fx = -Math.sin(v.yaw);
    fz = -Math.cos(v.yaw);
    v.x += v.vx * dt;
    v.z += v.vz * dt;
    this.collide(v);
    v.x = clamp(v.x, BOUNDS_CLAMP.minX + 1, BOUNDS_CLAMP.maxX - 1);
    v.z = clamp(v.z, BOUNDS_CLAMP.minZ + 1, BOUNDS_CLAMP.maxZ - 1);

    // Up kerbs at once, down with gravity.
    const floor = this.wheels(v);
    if (floor >= v.y - 0.02 && v.vy <= 0) {
      const fell = -v.vy;
      v.y += (floor - v.y) * (1 - Math.exp(-16 * dt));
      v.vy = 0;
      if (fell > 2) this.land(v, fell);
    } else {
      v.vy -= GRAVITY * dt;
      v.y += v.vy * dt;
      if (v.y <= floor) {
        const fell = -v.vy;
        v.y = floor;
        v.vy = 0;
        if (fell > 2) this.land(v, fell);
      }
    }
    this.water(v, dt);
    this.runOver(v);

    /* what it looks and sounds like */
    const speed = Math.hypot(v.vx, v.vz);
    v.rolled += (along / BODY.wheelR) * dt;
    v.slip = flying ? 0 : clamp((Math.abs(aside) - 1.2) / 5 + (speed > 3 || p.gas > 0.5 ? v.drift * 0.45 : 0) + (p.gas > 0.8 && along < 4 && along > 0.2 ? 0.3 : 0), 0, 1);
    const push = clamp((along - before) / Math.max(dt, 1e-3) / 20, -1, 1);
    v.squat += (push * 0.045 - v.squat) * (1 - Math.exp(-7 * dt));
    v.lean += (clamp(v.spin * along * 0.006, -0.075, 0.075) - v.lean) * (1 - Math.exp(-7 * dt));
    v.bounceV += (-v.bounce * 190 - v.bounceV * 13) * dt;
    v.bounce += v.bounceV * dt;
    const share = clamp(Math.abs(along) / spec.top, 0, 1);
    while (v.gear < GEARS.length - 2 && share > GEARS[v.gear + 1]) v.gear++;
    while (v.gear > 0 && share < GEARS[v.gear] * 0.86) v.gear--;
    const inGear = clamp((share - GEARS[v.gear] * 0.7) / (GEARS[v.gear + 1] - GEARS[v.gear] * 0.7), 0, 1);
    const want = clamp(0.16 + inGear * 0.74 + Math.max(0, v.gas) * (0.1 + v.drift * 0.3), 0.16, 1);
    v.revs += (want - v.revs) * (1 - Math.exp(-9 * dt));
    this.place(v);
  }

  /** Average height of the ground under the wheels; tilts the car on the way. */
  private wheels(v: Vehicle): number {
    const s = Math.sin(v.yaw);
    const c = Math.cos(v.yaw);
    const h: number[] = [];
    for (const along of [-BODY.frontZ, -BODY.rearZ]) {
      for (const side of [-WHEEL_X, WHEEL_X]) h.push(supportTop(this.near, v.x + c * side - s * along, v.z - s * side - c * along, 0.12, v.y + RIDE_STEP));
    }
    const [fl, fr, rl, rr] = h;
    const mid = (fl + fr + rl + rr) / 4;
    // Hanging over a drop: the wheels that still have ground carry it.
    const top = Math.max(fl, fr, rl, rr);
    const ease = 0.16;
    v.pitch += (clamp((fl + fr - rl - rr) / 2 / 2.62, -0.45, 0.45) - v.pitch) * ease;
    v.roll += (clamp((fl + rl - fr - rr) / 2 / 1.58, -0.4, 0.4) - v.roll) * ease;
    return top - mid > 0.8 ? (h.filter((q) => top - q < 0.5).length >= 2 ? (top + mid) / 2 : mid) : mid;
  }

  private land(v: Vehicle, fell: number): void {
    v.bounceV -= fell * 0.09;
    const n = this.host.near(v.x, v.z);
    this.host.sound.carCrunch(clamp(fell / 12, 0.15, 1), n.dist, n.pan);
    if (v === this.driving) this.host.shake(clamp(fell * 0.025, 0, 0.3));
    if (fell > 8) this.hurt(v, (fell - 8) * 14, v.lastHitBy);
  }

  private collide(v: Vehicle): void {
    for (let pass = 0; pass < 2; pass++) {
      for (const [along, right, reach] of OUTLINE) {
        const k = along / SPREAD;
        const fx = -Math.sin(v.yaw);
        const fz = -Math.cos(v.yaw);
        for (const b of this.near) {
          if (b.maxY <= v.y + RIDE_STEP || b.minY >= v.y + 1.2 * v.spec.scale[1] || isSunk(b)) continue;
          const cx = v.x + fx * along - fz * right;
          const cz = v.z + fz * along + fx * right;
          const qx = clamp(cx, b.minX, b.maxX);
          const qz = clamp(cz, b.minZ, b.maxZ);
          let nx = cx - qx;
          let nz = cz - qz;
          let d = Math.hypot(nx, nz);
          if (d >= reach) continue;
          if (d < 1e-4) {
            // Right inside: out by the shortest way.
            const out = [cx - b.minX, b.maxX - cx, cz - b.minZ, b.maxZ - cz];
            const i = out.indexOf(Math.min(...out));
            nx = i === 0 ? -1 : i === 1 ? 1 : 0;
            nz = i === 2 ? -1 : i === 3 ? 1 : 0;
            d = -out[i];
          } else {
            nx /= d;
            nz /= d;
          }
          const into = -(v.vx * nx + v.vz * nz);
          if (into > 1.5 && this.ram(b, v.x, v.z)) {
            v.vx *= 0.9;
            v.vz *= 0.9;
            continue;
          }
          const pen = reach - d;
          v.x += nx * pen;
          v.z += nz * pen;
          // A knock on the nose turns it one way, on the tail the other.
          v.yaw -= ((nx * -fz + nz * fx) * k - (nx * fx + nz * fz) * (right / SPREAD)) * Math.min(pen, 0.3) * 0.5;
          if (into <= 0) continue;
          const other = this.owner.get(b);
          v.vx += nx * into * 1.18;
          v.vz += nz * into * 1.18;
          v.spin *= 0.8;
          if (other && into > 0.6) {
            other.vx -= nx * into * 0.62;
            other.vz -= nz * into * 0.62;
            other.spin += (nx * fz - nz * fx) * into * 0.12;
            other.awake = true;
            if (v.sentBy !== BY_NOBODY) other.sentBy = other.lastHitBy = v.sentBy;
            if (into > 5) this.hurt(other, (into - 5) * 9, other.lastHitBy);
          }
          if (into > 1.2) this.crunch(v, into, qx, qz, nx, nz);
        }
      }
    }
  }

  private crunch(v: Vehicle, into: number, x: number, z: number, nx: number, nz: number): void {
    this.onScrape?.(x, v.y + 0.55, z, nx, nz, into);
    if (into > 5) this.hurt(v, (into - 5) * 8, v.sentBy !== BY_NOBODY ? v.sentBy : v.lastHitBy);
    if (this.crunchWait > 0 || into < 2) return;
    this.crunchWait = 0.16;
    const n = this.host.near(x, z);
    this.host.sound.carCrunch(clamp(into / 16, 0.12, 1), n.dist, n.pan);
    if (v === this.driving) this.host.shake(clamp(into * 0.022, 0, 0.4));
    this.host.alert(x, z, clamp(into / 10, 0.3, 1.1), v.y);
  }

  /** Too deep to drive: the engine dies and you had better swim. */
  private water(v: Vehicle, dt: number): void {
    const surface = deepSurface(v.x, v.y + 0.1, v.z);
    if (surface === undefined || surface - v.y < 0.7) return;
    const drag = Math.exp(-2.6 * dt);
    v.vx *= drag;
    v.vz *= drag;
    if (v.vy < -1.6) v.vy = -1.6;
    if (v.drowned) return;
    v.drowned = true;
    v.lostFor = 0;
    const n = this.host.near(v.x, v.z);
    this.host.sound.plunge(true, n.dist, n.pan);
    if (v !== this.driving) return;
    this.leave();
    this.host.body.pos.y = Math.max(this.host.body.pos.y, surface - 1.2);
  }

  /** People in the way of a moving car, whether or not anybody is driving it. */
  private runOver(v: Vehicle): void {
    const speed = Math.hypot(v.vx, v.vz);
    if (speed < 1) return;
    const h = this.host;
    const fx = -Math.sin(v.yaw);
    const fz = -Math.cos(v.yaw);
    if (v !== this.driving) this.runDown(v, fx, fz);
    for (const b of h.bots) {
      if (!b.alive || b.pos.y > v.y + 1.1 || b.pos.y + 1.6 < v.y) continue;
      const dx = b.pos.x - v.x;
      const dz = b.pos.z - v.z;
      const along = clamp(dx * fx + dz * fz, -SPREAD, SPREAD);
      const ox = dx - fx * along;
      const oz = dz - fz * along;
      const d = Math.hypot(ox, oz) || 0.01;
      const r = 0.92 + 0.32;
      if (d >= r) continue;
      const nx = ox / d;
      const nz = oz / d;
      const toward = v.vx * nx + v.vz * nz;
      this.shove(b, nx * (r - d), nz * (r - d));
      if (toward < 2.2) continue;
      if (h.time - (this.lastRun.get(b.id) ?? -9) < 0.6) continue;
      this.lastRun.set(b.id, h.time);
      b.vel.x = v.vx * 1.05 + nx * 2;
      b.vel.z = v.vz * 1.05 + nz * 2;
      const by = v.sentBy !== BY_NOBODY ? v.sentBy : v.lastHitBy;
      h.hurt(b, (toward - 1.4) * 18, 'RUN OVER', by, v.x, v.z, 1);
      const n = h.near(b.pos.x, b.pos.z);
      h.sound.carThump(clamp(toward / 14, 0.25, 1), n.dist, n.pan);
      if (v === this.driving) h.shake(0.12);
      v.vx *= 0.95;
      v.vz *= 0.95;
    }
  }

  /** You, on foot, in front of a car nobody is stopping. */
  private runDown(v: Vehicle, fx: number, fz: number): void {
    const h = this.host;
    const { pos, vel } = h.body;
    if (!h.alive || this.driving || h.time - this.leftAt < CLEAR_OF_IT || pos.y > v.y + 1.1 || pos.y + 1.6 < v.y) return;
    const dx = pos.x - v.x;
    const dz = pos.z - v.z;
    const along = clamp(dx * fx + dz * fz, -SPREAD, SPREAD);
    const ox = dx - fx * along;
    const oz = dz - fz * along;
    const d = Math.hypot(ox, oz) || 0.01;
    if (d >= 1.36) return;
    const nx = ox / d;
    const nz = oz / d;
    const toward = (v.vx - vel.x) * nx + (v.vz - vel.z) * nz;
    if (toward < 2.2 || v.vx * nx + v.vz * nz < 1.5 || h.time - (this.lastRun.get(BY_PLAYER) ?? -9) < 0.6) return;
    this.lastRun.set(BY_PLAYER, h.time);
    vel.x = v.vx * 1.05 + nx * 2;
    vel.y = Math.min(4, 1 + toward * 0.25);
    vel.z = v.vz * 1.05 + nz * 2;
    h.body.grounded = false;
    h.hurt(null, (toward - 1.4) * 14, 'RUN OVER', BY_NOBODY, v.x, v.z, 1);
    h.sound.carThump(clamp(toward / 14, 0.25, 1), 0, 0);
    h.shake(0.3);
  }

  private shove(b: Bot, dx: number, dz: number): void {
    const x = b.pos.x + dx;
    const z = b.pos.z + dz;
    for (const s of solidsNear(SOLIDS, x, z)) {
      if (this.owner.has(s)) continue;
      if (x + 0.3 > s.minX && x - 0.3 < s.maxX && z + 0.3 > s.minZ && z - 0.3 < s.maxZ && b.pos.y + 1.5 > s.minY && b.pos.y + 0.4 < s.maxY) return;
    }
    b.pos.x = x;
    b.pos.z = z;
  }

  /** The driver goes where the car goes. */
  private carry(v: Vehicle, dt: number): void {
    const { body } = this.host;
    const s = Math.sin(v.yaw);
    const c = Math.cos(v.yaw);
    const { x, z } = BODY.seat;
    const k = 1 - Math.exp(-14 * dt);
    const to = { x: v.x + c * x + s * z, y: v.y + 0.04, z: v.z - s * x + c * z };
    const settle = v.seated < 1 ? k : 1;
    body.pos.x += (to.x - body.pos.x) * settle;
    body.pos.y += (to.y - body.pos.y) * settle;
    body.pos.z += (to.z - body.pos.z) * settle;
    body.vel.x = v.vx;
    body.vel.y = 0;
    body.vel.z = v.vz;
    body.grounded = true;
    body.crouching = true;
    body.crouchBlend = 1;
    body.height = 1.12;
    body.eye = BODY.eye.y;
    body.stoodAt = body.pos.y;
    body.landedSpeed = 0;
    body.slideT = 0;
    body.climb = null;
    body.swimming = false;
    const speed = Math.hypot(v.vx, v.vz);
    this.noiseWait -= dt;
    if (this.noiseWait <= 0 && v.revs > 0.3) {
      this.noiseWait = 0.9;
      this.host.alert(v.x, v.z, 0.45 + v.revs * 0.6, v.y);
    }
    this.host.sound.carEngine(v.seated < 0.8 || v.wreck ? null : { revs: v.revs, load: Math.max(0, v.gas), slip: v.slip, speed: speed / v.spec.top, hurt: 1 - v.health / v.spec.health });
  }

  /* ---------------------------------------------------------------- damage */

  hurt(v: Vehicle, amount: number, by: number): void {
    if (v.wreck || v.drowned) return;
    if (by !== BY_NOBODY) v.lastHitBy = by;
    const before = v.health;
    v.health = Math.max(0, v.health - amount);
    if (before > v.spec.health * 0.45 && v.health <= v.spec.health * 0.45) this.onGlass?.(v);
    if (v.health > 0 || v.fuse >= 0) return;
    v.fuse = FUSE;
    v.awake = true;
    const n = this.host.near(v.x, v.z);
    this.host.sound.gasHiss(n.dist, n.pan);
    if (v === this.driving) this.host.say(1, 'IT IS GOING TO BLOW', 'Get out!', 2.4);
  }

  private life(v: Vehicle, dt: number): void {
    if (v.fuse >= 0) {
      v.fuse -= dt;
      if (v.fuse < 0) this.explode(v);
    }
    if (!v.wreck && !v.drowned) return;
    v.lostFor += dt;
    if (v.lostFor < COMES_BACK || this.driving === v) return;
    // Back where it was parked, once nobody is standing there to see it.
    const p = this.host.body.pos;
    const busy = (x: number, z: number, r: number): boolean => Math.hypot(x - v.home.x, z - v.home.z) < r;
    if (busy(p.x, p.z, 14) || this.host.bots.some((b) => b.alive && busy(b.pos.x, b.pos.z, 4)) || this.list.some((o) => o !== v && busy(o.x, o.z, 5))) return;
    if (ACTIVE_MAP.stage > 0 && Math.hypot(v.home.x, v.home.z + 11) < 21) return;
    if (!this.fits(v, v.home.x, v.home.y, v.home.z, v.home.yaw, 0)) return;
    this.fresh(v);
    this.place(v);
  }

  private scrap(v: Vehicle): void {
    if (v === this.driving) this.leave();
    v.wreck = true;
    v.health = 0;
    v.fuse = -1;
    v.lostFor = 0;
    v.gas = 0;
    this.onWreck?.(v);
    this.place(v);
  }

  private explode(v: Vehicle): void {
    const h = this.host;
    const by = v.lastHitBy;
    const trapped = v === this.driving;
    this.scrap(v);
    v.vy = 5.5;
    v.y += 0.05;
    v.spin = (Math.random() - 0.5) * 2.4;
    v.awake = true;
    if (trapped) h.hurt(null, 400, 'CAR', by, v.x, v.z, 1);
    h.shake(0.45);
    h.blast(v.x, v.y + 0.7, v.z, 1.5, by);
  }

  onShot(path: ShotPath, end: number, damage: number, by: number): void {
    const hit = (index: number, share: number): void => {
      const v = this.owner.get(SOLIDS[index]);
      if (v) this.hurt(v, damage * share, by);
    };
    for (const p of path.passes) if (p.tIn <= end) hit(p.index, SOLIDS[p.index]?.mat === 'glass' ? 0.1 : 0.55);
    if (path.surface === 'solid' && path.t <= end + 0.05) hit(path.index, 0.75);
  }

  onBlast(x: number, y: number, z: number, by: number): void {
    for (const v of this.list) {
      if (v.wreck) continue;
      const dx = v.x - x;
      const dz = v.z - z;
      const d = Math.hypot(dx, dz, v.y + 0.6 - y);
      if (d > 7) continue;
      const k = 1 - d / 7;
      v.vx += (dx / (d || 1)) * k * 7;
      v.vz += (dz / (d || 1)) * k * 7;
      v.spin += (Math.random() - 0.5) * k * 3;
      v.bounceV -= k * 1.4;
      v.awake = true;
      v.sentBy = by;
      this.hurt(v, 330 * k, by);
    }
  }

  /** Is this box part of a car? */
  owns(b: AABB): boolean {
    return this.owner.has(b);
  }

  kmh(): number {
    const v = this.driving;
    return v ? Math.round(Math.hypot(v.vx, v.vz) * 3.6) : 0;
  }

  dispose(): void {
    this.leave();
    for (const v of this.list) this.fresh(v);
    for (const v of this.list) this.place(v);
  }
}
