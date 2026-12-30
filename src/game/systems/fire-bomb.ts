/**
 * The fire bomb: a thrown bottle that breaks where it lands and sets the ground
 * alight. This file flies the bottle, spreads the fire over connected ground,
 * burns whoever stands in it, and tells the bots where not to walk.
 */
import * as THREE from '../three';
import type { Bot } from '../ai/bot-controller';
import type { SoundEngine } from '../audio/sound-engine';
import { BOT_RADIUS, CEILING_Y, GRENADE_GRAVITY, GRENADE_RADIUS } from '../constants';
import { BOUNDS_CLAMP, deepSurface, isWet, SOLIDS } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { bodyFree, STEP_HEIGHT, supportTop, walkLine } from '../map/walk';
import { bottleClock } from '../renderer/fire-bottle';
import { FlameField, type Flame } from '../renderer/flame-field';
import type { PerfProfile } from '../renderer/perf-config';
import { Puffs } from '../renderer/puffs';
import { ScorchMarks } from '../renderer/scorch-marks';
import { SparkCloud } from '../renderer/spark-cloud';
import type { AABB } from '../types';
import type { Vehicles } from './vehicles';

/** Maximum time from lighting the rag to breaking the bottle. */
export const BOTTLE_LIFE = 6;

/** Seconds at full burn, and to die down afterwards. */
const BURN = 7;
const DIE = 1.3;
/** Metres the fire reaches along the ground, and how fast it gets there. */
const REACH = 3;
const SPREAD_SPEED = 3;
const GRID = 0.6;
/** Furthest above or below where it broke that it will climb or run down. */
const LEVEL = 1;
const MAX_FIRES = 4;

const TICK = 0.25;
/** Damage a second on stepping in, and after a second or so of standing there. */
const DPS_FIRST = 16;
const DPS_FULL = 36;
const HEAT_UP = 1.2;
const COOL_DOWN = 0.8;
const CAR_DPS = 24;
/** How close to a burning patch counts as standing in it, and how close bots will go. */
const TOUCH = 0.55;
const BERTH = 0.8;

const GLASS = 0x9fc7cf;

/* ---------------------------------------------------------------- flight */

export interface Bottle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  ax: number; ay: number; az: number;
}

/**
 * Move a thrown bottle. Walls stop it dead and it drops; anything it comes down
 * on breaks it, and `y` is then the surface it broke on.
 */
export function flyBottle(b: Bottle, dt: number, solids: AABB[], clink: (speed: number) => void): 'flying' | 'broken' {
  const steps = 4;
  const h = dt / steps;
  const r = GRENADE_RADIUS;
  for (let s = 0; s < steps; s++) {
    b.vy -= GRENADE_GRAVITY * h;
    b.x += b.vx * h;
    b.y += b.vy * h;
    b.z += b.vz * h;
    if (b.y < r) {
      b.y = 0;
      return 'broken';
    }
    if (b.y > CEILING_Y - r) {
      b.y = CEILING_Y - r;
      b.vy = Math.min(0, b.vy);
    }
    const sink = Math.max(0, -b.vy) * h + 0.03;
    for (const box of solidsNear(solids, b.x, b.z)) {
      if (b.y - r > box.maxY || b.y + r < box.minY) continue;
      if (b.x + r <= box.minX || b.x - r >= box.maxX || b.z + r <= box.minZ || b.z - r >= box.maxZ) continue;
      if (b.vy <= 0 && box.maxY - (b.y - r) <= sink) {
        b.y = box.maxY;
        return 'broken';
      }
      const left = b.x + r - box.minX;
      const right = box.maxX - (b.x - r);
      const back = b.z + r - box.minZ;
      const front = box.maxZ - (b.z - r);
      const under = box.minY > 0.05 ? b.y + r - box.minY : Infinity;
      const least = Math.min(left, right, back, front, under);
      if (least === under) {
        b.y = box.minY - r;
        b.vy = Math.min(0, b.vy);
        continue;
      }
      const speed = Math.hypot(b.vx, b.vz);
      const alongX = least === left || least === right;
      if (alongX) {
        b.x = least === left ? box.minX - r : box.maxX + r;
        b.vx *= -0.1;
        b.vz *= 0.3;
      } else {
        b.z = least === back ? box.minZ - r : box.maxZ + r;
        b.vz *= -0.1;
        b.vx *= 0.3;
      }
      b.vy = Math.min(b.vy, 0.4);
      b.ax *= 0.4;
      b.ay *= 0.4;
      b.az *= 0.4;
      if (speed > 1.5) clink(speed);
    }
  }
  return 'flying';
}

/* ------------------------------------------------------------------ fire */

export interface FireHost {
  readonly body: { pos: { x: number; y: number; z: number } };
  readonly alive: boolean;
  readonly inCar: boolean;
  readonly bots: Bot[];
  readonly sound: SoundEngine;
  near: (x: number, z: number) => { dist: number; pan: number };
  hurt: (who: Bot | null, amount: number, label: string, by: number, x: number, z: number, armorPen?: number) => boolean;
  light: (x: number, y: number, z: number, color: number, peak: number, seconds: number, reach: number) => void;
  alert: (x: number, z: number, loudness: number, y: number) => void;
  /** 0..1: how thick the smoke is here. */
  smokeAt: (x: number, y: number, z: number) => number;
  /** Under the sprinklers. */
  mistAt: (x: number, y: number, z: number) => boolean;
  cars: () => Pick<Vehicles, 'list' | 'hurt' | 'owns'> | null;
  /** A fire has started or gone out: ways through it need another look. */
  changed: () => void;
}

/** What the bots know about fire. */
export interface FireSense {
  readonly lit: boolean;
  /** Too close to a fire to stand here? */
  hot(x: number, y: number, z: number): boolean;
  /** Does a straight walk between two points cross a fire? */
  crosses(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
  /** Where to run to get out of the one at this spot; null when not in one. */
  wayOut(x: number, y: number, z: number): { x: number; z: number } | null;
  /** The heading bent round a fire ahead, or null when the only thing to do is wait. */
  steer(x: number, y: number, z: number, nx: number, nz: number, far: number): { x: number; z: number } | null;
}

interface Cell {
  x: number;
  y: number;
  z: number;
  /** Seconds after breaking that the fire gets here. */
  at: number;
  /** Metres from where it broke, along the ground. */
  d: number;
  lit: boolean;
  flame: number;
}

interface Fire {
  x: number;
  y: number;
  z: number;
  by: number;
  age: number;
  cells: Cell[];
  grid: Map<number, Cell>;
  flames: Flame[];
}

interface Seed {
  i: number;
  j: number;
  y: number;
  d: number;
}

const key = (i: number, j: number): number => (i + 64) * 128 + j + 64;
const TURNS = [0.6, -0.6, 1.2, -1.2, 1.75, -1.75];

export class FireBombs implements FireSense {
  readonly group = new THREE.Group();
  /** How badly the player is burning, 0..1. */
  burn = 0;
  private fires: Fire[] = [];
  private flames = new FlameField();
  private sparks = new SparkCloud();
  private puffs: Puffs;
  private scorch = new ScorchMarks();
  private heat = new Map<number, number>();
  private few: boolean;
  private tickT = 0;
  private flickerT = 0;
  private smokeT = 0;
  private trailT = 0;
  private way = { x: 0, z: 0 };

  constructor(private host: FireHost, profile: PerfProfile) {
    this.few = profile.id === 'turbo';
    this.puffs = new Puffs(this.few ? 40 : 90);
    this.group.add(this.scorch.mesh, this.flames.group, this.sparks.points, this.puffs.mesh);
  }

  setProfile(profile: PerfProfile): void {
    this.few = profile.id === 'turbo';
  }

  get lit(): boolean {
    return this.fires.length > 0;
  }

  /* ----------------------------------------------------------- the bottle */

  /** Sparks and a thread of smoke off the rag in flight. */
  trail(x: number, y: number, z: number, dt: number): void {
    this.trailT -= dt;
    if (this.trailT > 0) return;
    this.trailT = 0.035;
    this.puffs.add({ x, y: y + 0.12, z, vy: 0.3, size: 0.1, grow: 0.42, seconds: 0.7, color: 0x3a3632, alpha: 0.26 });
    this.sparks.add(x, y + 0.1, z, (Math.random() - 0.5) * 0.8, 0.4, (Math.random() - 0.5) * 0.8, 0xffa03c, 0.35, 2);
  }

  /** Broken at (x, y, z), `y` being the surface. Lights up unless it is wet or full of smoke. */
  smash(x: number, y: number, z: number, by: number): void {
    const h = this.host;
    const n = h.near(x, z);
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 1 + Math.random() * 3.4;
      this.sparks.add(x, y + 0.08, z, Math.cos(a) * v, 1 + Math.random() * 2.6, Math.sin(a) * v, GLASS, 0.5 + Math.random() * 0.4, 10);
    }
    h.sound.bottleSmash(n.dist, n.pan);
    h.alert(x, z, 0.9, y);
    if (isWet(x, y + 0.08, z) || deepSurface(x, y + 0.08, z) !== undefined || h.smokeAt(x, y + 0.6, z) > 0.35 || h.mistAt(x, y + 0.3, z)) {
      this.steam(x, y, z);
      return;
    }
    const cells = this.spread(x, y, z);
    if (cells.length === 0) return;
    if (this.fires.length >= MAX_FIRES) this.end(this.fires[0]);
    const grid = new Map<number, Cell>();
    for (const c of cells) grid.set(key(Math.round((c.x - x) / GRID), Math.round((c.z - z) / GRID)), c);
    this.pickFlames(cells);
    // Off a car roof the fire is on the ground beside it.
    const low = cells.reduce((m, c) => Math.min(m, c.y), Infinity);
    this.fires.push({ x, y: Math.min(y, low + LEVEL), z, by, age: 0, cells, grid, flames: [] });
    h.sound.fireCatch(n.dist, n.pan);
    this.puffs.burst(this.few ? 5 : 9, 0.5, 3.2, { x, y: y + 0.35, z, size: 0.6, grow: 2, seconds: 0.55, color: 0xff9a3c, alpha: 0.7, glow: 1, fall: -1.4 });
    this.sparks.burst(x, y + 0.2, z, this.few ? 16 : 44, 5, 0xffa040, 0.8, 5);
    h.light(x, y + 0.9, z, 0xff8a34, 30, 0.6, 13);
    h.changed();
  }

  /** It went into deep water, or burned down in the air. */
  fizzle(x: number, y: number, z: number): void {
    this.puffs.burst(4, 0.1, 0.6, { x, y, z, size: 0.2, grow: 0.7, seconds: 0.9, color: 0x8f8b86, alpha: 0.3 });
  }

  /** Smoke or water here: any fire it reaches goes out. */
  douse(x: number, y: number, z: number, reach: number): void {
    for (const f of [...this.fires]) {
      if (!f.cells.some((c) => c.lit && Math.abs(c.y - y) < 1.8 && Math.hypot(c.x - x, c.z - z) < reach)) continue;
      this.steam(f.x, f.y, f.z);
      this.end(f);
      this.host.changed();
    }
  }

  private steam(x: number, y: number, z: number): void {
    const n = this.host.near(x, z);
    this.host.sound.fireOut(n.dist, n.pan);
    this.puffs.burst(this.few ? 5 : 10, 0.9, 1, { x, y: y + 0.2, z, size: 0.5, grow: 1.8, seconds: 1.4, color: 0xd8d8d4, alpha: 0.3 });
  }

  /** Out, but the last flames sink rather than vanish. */
  private end(f: Fire): void {
    for (const q of f.flames) q.left = Math.min(q.left, 0.5);
    this.fires.splice(this.fires.indexOf(f), 1);
  }

  /* ------------------------------------------------------------- spreading */

  /** Room for flames here, with nothing standing in them? */
  private open(x: number, y: number, z: number): boolean {
    return bodyFree(solidsNear(SOLIDS, x, z), x, y + 0.06, z, 0.14, 0.6);
  }

  /**
   * The ground the fire will cover, nearest first: only what can be reached from
   * where it broke without passing a wall, dropping off a ledge or touching water.
   */
  private spread(x: number, y: number, z: number): Cell[] {
    const queue: Seed[] = this.seeds(x, y, z);
    const best = new Map<number, number>();
    const done = new Set<number>();
    const cells: Cell[] = [];
    const base = queue.length > 0 ? queue[0].y : y;
    for (const s of queue) best.set(key(s.i, s.j), s.d);
    while (queue.length > 0) {
      let k = 0;
      for (let q = 1; q < queue.length; q++) if (queue[q].d < queue[k].d) k = q;
      const c = queue.splice(k, 1)[0];
      const id = key(c.i, c.j);
      if (done.has(id)) continue;
      done.add(id);
      const cx = x + c.i * GRID;
      const cz = z + c.j * GRID;
      cells.push({ x: cx, y: c.y, z: cz, at: c.d / SPREAD_SPEED, d: c.d, lit: false, flame: 0 });
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          if (di === 0 && dj === 0) continue;
          const i = c.i + di;
          const j = c.j + dj;
          const d = c.d + GRID * (di !== 0 && dj !== 0 ? Math.SQRT2 : 1);
          const nk = key(i, j);
          // A ragged edge, not a drawn circle.
          if (d > REACH + 0.25 * Math.sin(i * 12.9 + j * 78.2) || done.has(nk) || d >= (best.get(nk) ?? Infinity)) continue;
          const nx = x + i * GRID;
          const nz = z + j * GRID;
          if (nx < BOUNDS_CLAMP.minX || nx > BOUNDS_CLAMP.maxX || nz < BOUNDS_CLAMP.minZ || nz > BOUNDS_CLAMP.maxZ) continue;
          const top = supportTop(solidsNear(SOLIDS, nx, nz), nx, nz, 0.05, c.y + STEP_HEIGHT);
          if (c.y - top > STEP_HEIGHT || Math.abs(top - base) > LEVEL) continue;
          const high = Math.max(top, c.y);
          if (!this.open(nx, top, nz) || !this.open((cx + nx) / 2, high, (cz + nz) / 2) || isWet(nx, top + 0.05, nz)) continue;
          best.set(nk, d);
          queue.push({ i, j, y: top, d });
        }
      }
    }
    return cells;
  }

  /** Where the fire starts: where the bottle broke, or on the ground all round a car it broke on. */
  private seeds(x: number, y: number, z: number): Seed[] {
    const cars = this.host.cars();
    const r = GRENADE_RADIUS;
    const onCar = cars !== null && solidsNear(SOLIDS, x, z).some((b) =>
      Math.abs(b.maxY - y) < 0.02 && x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ && cars.owns(b));
    if (!onCar) return [{ i: 0, j: 0, y, d: 0 }];
    const out: Seed[] = [];
    for (let a = 0; a < 12; a++) {
      for (let k = 1; k <= 5; k++) {
        const i = Math.round(Math.cos((a * Math.PI) / 6) * k);
        const j = Math.round(Math.sin((a * Math.PI) / 6) * k);
        const px = x + i * GRID;
        const pz = z + j * GRID;
        const top = supportTop(solidsNear(SOLIDS, px, pz), px, pz, 0.05, y - 0.25);
        if (y - top > 2.4 || !this.open(px, top, pz) || isWet(px, top + 0.05, pz)) continue;
        out.push({ i, j, y: top, d: 1.2 });
        break;
      }
    }
    return out.sort((p, q) => p.y - q.y);
  }

  /** Not every patch gets its own flame: enough of them, evenly spread, to fill the shape. */
  private pickFlames(cells: Cell[]): void {
    const most = this.few ? 13 : 24;
    const gap = this.few ? 1.25 : 0.95;
    const chosen: Cell[] = [];
    for (const c of cells) {
      if (chosen.length >= most) break;
      if (chosen.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < gap)) continue;
      c.flame = (this.few ? 1.25 : 1.05) * (1.15 - 0.4 * (c.d / REACH)) * (0.85 + Math.random() * 0.3);
      chosen.push(c);
    }
  }

  /* ------------------------------------------------------------------ tick */

  update(dt: number): void {
    const h = this.host;
    let gone = false;
    for (const f of [...this.fires]) {
      f.age += dt;
      for (const c of f.cells) {
        if (c.lit || f.age < c.at) continue;
        c.lit = true;
        this.scorch.add(c.x, c.y, c.z, 1.5 - 0.5 * (c.d / REACH));
        if (c.flame > 0) {
          const jx = (Math.random() - 0.5) * 0.25;
          const jz = (Math.random() - 0.5) * 0.25;
          f.flames.push(this.flames.add(c.x + jx, c.y, c.z + jz, c.flame, BURN + DIE, f.flames.length % 9 === 0, 0.85));
        }
      }
      if (f.age > BURN + DIE) {
        this.end(f);
        gone = true;
      }
    }
    if (gone) h.changed();

    this.tickT -= dt;
    if (this.tickT <= 0) {
      this.tickT += TICK;
      if (this.tickT < 0) this.tickT = TICK;
      this.scald();
    }
    this.glow(dt);
  }

  /** The fire this body is standing in, if any. */
  private touching(p: { x: number; y: number; z: number }): Fire | null {
    for (const f of this.fires) if (f.age < BURN + 0.4 && this.cellNear(f, p.x, p.y, p.z, TOUCH, true)) return f;
    return null;
  }

  private cellNear(f: Fire, x: number, y: number, z: number, reach: number, lit: boolean): boolean {
    const dx = x - f.x;
    const dz = z - f.z;
    if (dx * dx + dz * dz > 25) return false;
    const i = Math.round(dx / GRID);
    const j = Math.round(dz / GRID);
    for (let a = i - 1; a <= i + 1; a++) {
      for (let b = j - 1; b <= j + 1; b++) {
        const c = f.grid.get(key(a, b));
        if (!c || (lit && !c.lit) || y < c.y - 0.4 || y > c.y + 0.9) continue;
        if (Math.hypot(c.x - x, c.z - z) < reach) return true;
      }
    }
    return false;
  }

  /** Four times a second: everyone and every car in a fire. */
  private scald(): void {
    const h = this.host;
    if (this.fires.length === 0 && this.heat.size === 0) return;
    const one = (who: Bot | null, id: number, p: { x: number; y: number; z: number }, there: boolean): void => {
      const f = there ? this.touching(p) : null;
      const was = this.heat.get(id) ?? 0;
      const heat = f ? Math.min(1, was + TICK / HEAT_UP) : was - TICK / COOL_DOWN;
      if (heat <= 0 || !there) this.heat.delete(id);
      else this.heat.set(id, heat);
      if (f) h.hurt(who, (DPS_FIRST + (DPS_FULL - DPS_FIRST) * was) * TICK, 'FIRE BOMB', f.by, f.x, f.z, 1);
    };
    one(null, -1, h.body.pos, h.alive && !h.inCar);
    for (const b of h.bots) one(b, b.id, b.pos, b.alive);
    this.burn = h.alive ? (this.heat.get(-1) ?? 0) : 0;

    const cars = this.fires.length > 0 ? h.cars() : null;
    if (cars) {
      for (const v of cars.list) {
        if (v.wreck || v.drowned) continue;
        const s = Math.sin(v.yaw);
        const k = Math.cos(v.yaw);
        // Fire licking at any side of it, measured along the car and across it.
        const f = this.fires.find((q) => q.age < BURN && q.cells.some((c) => {
          const dx = c.x - v.x;
          const dz = c.z - v.z;
          return c.lit && Math.abs(c.y - v.y) < 1 && Math.abs(dx * s + dz * k) < 2.7 && Math.abs(dx * k - dz * s) < 1.5;
        }));
        if (f) cars.hurt(v, CAR_DPS * TICK, f.by);
      }
    }
    for (const f of [...this.fires]) {
      if (!f.cells.some((c) => c.lit && h.mistAt(c.x, c.y + 0.3, c.z))) continue;
      this.steam(f.x, f.y, f.z);
      this.end(f);
      h.changed();
    }
  }

  /** Light, sound and a little smoke from whichever fire is nearest the player. */
  private glow(dt: number): void {
    const h = this.host;
    let near: Fire | null = null;
    let dist = Infinity;
    for (const f of this.fires) {
      const d = Math.hypot(f.x - h.body.pos.x, f.z - h.body.pos.z, f.y - h.body.pos.y);
      if (d < dist) {
        dist = d;
        near = f;
      }
    }
    if (!near) {
      h.sound.fireLoop(null);
      return;
    }
    const k = Math.min(1, 0.35 + near.age) * Math.min(1, Math.max(0, (BURN + DIE - near.age) / 1.6));
    // The loop is heard from its edge, not from its middle.
    h.sound.fireLoop({ dist: Math.max(0, dist - REACH * 0.7), pan: h.near(near.x, near.z).pan, level: k });
    this.flickerT -= dt;
    if (this.flickerT <= 0) {
      this.flickerT = 0.07 + Math.random() * 0.06;
      h.light(near.x + (Math.random() - 0.5) * 0.5, near.y + 0.9 + Math.random() * 0.25, near.z + (Math.random() - 0.5) * 0.5, 0xff8a34, (15 + Math.random() * 5) * k, 0.55, 11);
    }
    this.smokeT -= dt;
    if (this.smokeT > 0) return;
    this.smokeT = this.few ? 0.3 : 0.14;
    for (const f of this.fires) {
      if (f.age > BURN + 0.5) continue;
      const c = f.cells[Math.floor(Math.random() * f.cells.length)];
      if (!c.lit) continue;
      this.sparks.add(c.x, c.y + 0.4, c.z, (Math.random() - 0.5) * 0.8, 1.4 + Math.random() * 1.6, (Math.random() - 0.5) * 0.8, 0xff8a2c, 1.1, -0.5);
      // High up and thin, so nobody can hide behind it.
      if (Math.random() < 0.4) this.puffs.add({ x: c.x, y: c.y + 1.7, z: c.z, vy: 0.9, size: 0.5, grow: 1.7, seconds: 1.5, color: 0x2b2724, alpha: 0.13 });
    }
  }

  /** Every frame. */
  draw(dt: number, time: number): void {
    bottleClock.value = time;
    // The rules keep the time; a frozen round freezes the fire with it.
    for (const f of this.fires) for (const q of f.flames) q.left = Math.max(0.05, BURN + DIE - f.age) + dt;
    this.flames.update(dt, time);
    this.sparks.update(dt);
    this.puffs.update(dt);
    this.scorch.update(dt);
  }

  /* ------------------------------------------------------------------ bots */

  hot(x: number, y: number, z: number): boolean {
    for (const f of this.fires) if (f.age < BURN + 0.6 && this.cellNear(f, x, y, z, BERTH, false)) return true;
    return false;
  }

  crosses(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const len = Math.hypot(bx - ax, bz - az);
    // Nowhere near any of them: most of the map, most of the time.
    if (!this.fires.some((f) => Math.min(Math.hypot(f.x - ax, f.z - az), Math.hypot(f.x - bx, f.z - bz)) < len + 5)) return false;
    const n = Math.max(1, Math.ceil(len / GRID));
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      if (this.hot(ax + (bx - ax) * k, ay + (by - ay) * k, az + (bz - az) * k)) return true;
    }
    return false;
  }

  wayOut(x: number, y: number, z: number): { x: number; z: number } | null {
    if (!this.hot(x, y, z)) return null;
    let best = Infinity;
    for (let a = 0; a < 16; a++) {
      const cx = Math.cos((a * Math.PI) / 8);
      const cz = Math.sin((a * Math.PI) / 8);
      let r = 0.4;
      while (r < 5 && this.hot(x + cx * r, y, z + cz * r)) r += 0.4;
      if (r >= 5 || r >= best) continue;
      // A step past the edge, so it is not left standing on it.
      const px = x + cx * (r + 0.5);
      const pz = z + cz * (r + 0.5);
      if (Number.isNaN(walkLine(SOLIDS, x, y, z, px, pz, BOT_RADIUS * 0.7))) continue;
      best = r;
      this.way.x = px;
      this.way.z = pz;
    }
    return best < Infinity ? this.way : null;
  }

  steer(x: number, y: number, z: number, nx: number, nz: number, far: number): { x: number; z: number } | null {
    const way = this.way;
    way.x = nx;
    way.z = nz;
    // Already in it: straight on is as good a way out as any.
    if (this.hot(x, y, z)) return way;
    const ahead = (dx: number, dz: number, to: number): boolean => {
      for (let r = 0.45; r <= to; r += 0.45) if (this.hot(x + dx * r, y, z + dz * r)) return true;
      return false;
    };
    if (!ahead(nx, nz, Math.min(1.4, far + 0.2))) return way;
    let side = 1;
    let close = Infinity;
    for (const f of this.fires) {
      const d = Math.hypot(f.x - x, f.z - z);
      if (d >= close) continue;
      close = d;
      side = nx * (f.z - z) - nz * (f.x - x) > 0 ? -1 : 1;
    }
    for (const t of TURNS) {
      const c = Math.cos(t * side);
      const s = Math.sin(t * side);
      const dx = nx * c - nz * s;
      const dz = nx * s + nz * c;
      if (ahead(dx, dz, 0.95) || Number.isNaN(walkLine(SOLIDS, x, y, z, x + dx * 0.7, z + dz * 0.7, BOT_RADIUS * 0.5))) continue;
      way.x = dx;
      way.z = dz;
      return way;
    }
    return null;
  }

  /* ----------------------------------------------------------- reset, dispose */

  clear(): void {
    const any = this.fires.length > 0;
    this.fires.length = 0;
    this.heat.clear();
    this.burn = 0;
    this.flames.clear();
    this.flames.update(0, 0);
    this.sparks.clear();
    this.puffs.clear();
    this.scorch.clear();
    this.host.sound.fireLoop(null);
    if (any) this.host.changed();
  }

  dispose(): void {
    this.fires.length = 0;
    this.host.sound.fireLoop(null);
    this.flames.dispose();
    this.sparks.dispose();
    this.puffs.dispose();
    this.scorch.dispose();
    this.group.removeFromParent();
  }
}
