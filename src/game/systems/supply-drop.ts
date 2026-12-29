/**
 * Supplies from the sky. Every so often a small cargo plane crosses the grounds
 * and lets a crate go on a parachute; whoever opens it first gets what is in it.
 *
 * Rules live here, looks live in `supply-drop-visuals.ts`. The crate is not
 * solid: it is too low to hide behind, and nobody can be caught inside it.
 */
import type { Bot } from '../ai/bot-controller';
import { ACTIVE_MAP, ALL_SPAWNS, SOLIDS, WAYPOINTS } from '../map/active-map';
import { isSunk, type Spot3 } from '../map/map-def';
import { LIFT } from '../map/map-long-second';
import { solidsNear } from '../map/solid-grid';
import { bodyFree, supportTop } from '../map/walk';
import type { BombEvent } from './bomb-event';
import { BY_NOBODY, BY_PLAYER, type Host } from './host';

export type Goods = 'medic' | 'armour' | 'grenades' | 'gun';

/** What the drop needs from the engine. */
export interface SupplyOptions {
  /** What the player has now; `grenades` is how many more they could carry. */
  vitals: () => { health: number; armor: number; grenades: number };
  /** Hand it to the player. Answers what to tell them. */
  supply: (goods: Goods) => string;
  /** Make a bot with nothing better to do walk here. */
  send: (bot: Bot, x: number, y: number, z: number) => void;
  /** Stopwatch party: no guns, so no supplies. */
  party?: boolean;
}

/** Seconds into the match, then between flights. */
const FIRST = 50;
const EVERY = 80;
const EVERY_MORE = 30;

const PLANE_Y = LIFT + 46;
const PLANE_SPEED = 30;
/** How far off it comes in from and goes away to. */
const FLIGHT = 185;

/** Seconds of free fall before the chute opens, and for it to fill. */
const FREE = 1.05;
const FILL = 0.55;
const DOWN_SPEED = 4;
/** Flat out with no chute to speak of. */
const DROP_SPEED = 24;
/** Faster than this and it does not land in one piece. */
const SMASH = 9;
/** Metres the crate still flies on after leaving the plane, and how soon the air stops it. */
const CARRY_STOP = 1.5;
const CARRY = PLANE_SPEED / CARRY_STOP;
/** The breeze off the sea, as metres of drift for every metre down. */
const WIND = { x: 0.06, z: -0.08 };

/** Length of the pendulum. */
const HANG = 5;
/** The canopy, measured from the crate's floor; the visuals draw it from the same numbers. */
export const CHUTE = { lines: 8, knot: 1.45, rim: 5.3, radius: 2.7, height: 1.75 };
const CANOPY_HEALTH = 170;
/** With fewer lines than this it folds up. */
const LINES_NEEDED = 5;
const LINE_HIT = 0.07;

const REACH = 2;
const BOT_REACH = 1.7;
/** Seconds from the first tug: the lid is off, and the goods are yours. */
export const LID_AT = 0.35;
const OPENED = 1;
const STAYS = 45;
const STAYS_EMPTY = 7;
export const FADE = 1.5;

/** Bots this near may take an interest, and this many of them do. */
const NOTICE = 40;
const KEEN = 0.34;

export interface Plane {
  x: number; y: number; z: number;
  /** Which way it flies. */
  dx: number; dz: number;
  /** Metres past the spot where it lets go; negative on the way in. */
  along: number;
  /** The same, one step ago. */
  was: number;
  /** Where it lets go, and where that comes down. */
  from: { x: number; z: number };
  to: Spot3;
  dropped: boolean;
}

export interface Crate {
  phase: 'free' | 'chute' | 'cut' | 'down';
  x: number; y: number; z: number;
  /** One step ago, to draw in between. */
  was: { x: number; y: number; z: number };
  to: Spot3;
  dx: number; dz: number;
  t: number;
  /** Metres per second downwards. */
  fall: number;
  /** How full the canopy is, 0..1. */
  open: number;
  /** Pendulum: how far it leans along x and z, in radians, and how fast that changes. */
  sx: number; sz: number;
  wx: number; wz: number;
  canopy: number;
  /** Holes shot in it. */
  holes: number;
  lines: boolean[];
  cutBy: number;
  turn: number;
  /** Something is still in it. */
  full: boolean;
  lidOff: boolean;
  smashed: boolean;
  /** Who is at the lid, and for how long; -1 when nobody is. */
  who: number;
  openT: number;
  /** Seconds until it is cleared away. */
  left: number;
}

export class SupplyDrop {
  plane: Plane | null = null;
  crate: Crate | null = null;
  /** The frozen second: whatever is in the air hangs there. */
  stopped = false;
  onLand: ((c: Crate, speed: number) => void) | null = null;
  onLid: ((c: Crate) => void) | null = null;
  onSmash: ((c: Crate) => void) | null = null;
  private nextIn = FIRST;
  private sendWait = 0;
  /** Bots that have seen this one, and whether they want it. */
  private keen = new Map<number, boolean>();
  private droning = false;
  private planeDist = 0;
  /** The player is behind a wheel, with a roof over them. */
  private inCar = false;

  constructor(private host: Host, private opt: SupplyOptions) {}

  reset(): void {
    this.plane = this.crate = null;
    this.stopped = false;
    this.nextIn = FIRST;
    this.keen.clear();
    this.silence();
  }

  /** The drone is the one sound here that does not end by itself. */
  silence(): void {
    if (!this.droning) return;
    this.droning = false;
    this.host.sound.cargoPlane(null);
  }

  /** The map changed: the plane is gone, and a crate the new layout has built over goes with it. */
  onStage(): void {
    if (ACTIVE_MAP.stage === 0) return;
    this.plane = null;
    this.silence();
    const c = this.crate;
    if (c?.phase === 'down' && !bodyFree(solidsNear(SOLIDS, c.x, c.z), c.x, c.y + 0.05, c.z, 0.3, 0.7)) this.crate = null;
  }

  /* ---------------------------------------------------------------- flight */

  /** Open sky, level ground and nothing standing close by. */
  private clear(x: number, y: number, z: number): boolean {
    for (const b of SOLIDS) {
      if (isSunk(b) || b.maxY < y + 0.1) continue;
      const gap = Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ));
      if (gap < 1.4 || (gap < 3.2 && b.maxY > y + 3)) return false;
    }
    const by = (r: { minX: number; maxX: number; minZ: number; maxZ: number }, m: number): boolean => x > r.minX - m && x < r.maxX + m && z > r.minZ - m && z < r.maxZ + m;
    if (ACTIVE_MAP.wet.some((r) => by(r, 2)) || ACTIVE_MAP.danger.some((r) => by(r, 2))) return false;
    if (ALL_SPAWNS.some((s) => Math.hypot(s.x - x, s.z - z) < 9)) return false;
    return Math.abs(supportTop(solidsNear(SOLIDS, x, z), x, z, 0.5, y + 0.1) - y) < 0.05;
  }

  /** Somewhere in the garden bots can walk to, the nearer the middle of the map the better. */
  private pickSpot(): Spot3 | null {
    let best: Spot3 | null = null;
    let found = 0;
    for (let i = 0; i < 160 && found < 4; i++) {
      const w = WAYPOINTS[Math.floor(Math.random() * WAYPOINTS.length)];
      const y = w?.y ?? 0;
      if (!w || Math.abs(y - LIFT) > 0.05 || !this.clear(w.x, y, w.z)) continue;
      found++;
      if (!best || Math.abs(w.x) < Math.abs(best.x)) best = { x: w.x, y, z: w.z };
    }
    return best;
  }

  private launch(): void {
    const to = this.pickSpot();
    if (!to) {
      this.nextIn = 5;
      return;
    }
    this.nextIn = EVERY + Math.random() * EVERY_MORE;
    const a = Math.random() * Math.PI * 2;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    // Let go early by as far as it will fly on, and upwind by as far as it will drift.
    const down = PLANE_Y - 2 - to.y;
    const from = { x: to.x + WIND.x * down - dx * CARRY, z: to.z + WIND.z * down - dz * CARRY };
    this.plane = { x: from.x - dx * FLIGHT, y: PLANE_Y, z: from.z - dz * FLIGHT, dx, dz, along: -FLIGHT, was: -FLIGHT, from, to, dropped: false };
    this.planeDist = 0;
    this.host.say(4, 'SUPPLY DROP', 'First to open the crate gets the goods', 3.2);
  }

  private stepPlane(p: Plane, dt: number, mayDrop: boolean): void {
    p.was = p.along;
    p.along += PLANE_SPEED * dt;
    p.x = p.from.x + p.dx * p.along;
    p.z = p.from.z + p.dz * p.along;
    if (!p.dropped && p.along >= 0) {
      p.dropped = true;
      if (mayDrop) this.release(p);
    }
    if (p.along > FLIGHT) {
      this.plane = null;
      this.silence();
      return;
    }
    const s = this.host.near(p.x, p.z);
    const dist = Math.hypot(s.dist, p.y - this.host.body.pos.y);
    const closing = this.planeDist && dt > 0 ? (this.planeDist - dist) / dt : 0;
    this.planeDist = dist;
    this.droning = true;
    this.host.sound.cargoPlane({ dist, pan: s.pan * Math.min(1, s.dist / 40), closing });
  }

  private release(p: Plane): void {
    const at = { x: p.x, y: p.y - 2, z: p.z };
    this.keen.clear();
    this.crate = {
      phase: 'free', ...at, was: { ...at }, to: p.to, dx: p.dx, dz: p.dz, t: 0, fall: 0, open: 0,
      sx: 0, sz: 0, wx: 0, wz: 0, canopy: CANOPY_HEALTH, holes: 0, lines: new Array<boolean>(CHUTE.lines).fill(true), cutBy: BY_NOBODY,
      turn: Math.random() * 6, full: true, lidOff: false, smashed: false, who: BY_NOBODY, openT: -1, left: STAYS,
    };
  }

  /* --------------------------------------------------------------- falling */

  private stepFall(c: Crate, dt: number): void {
    const h = this.host;
    c.t += dt;
    if (c.phase === 'free' && c.t >= FREE) {
      c.phase = 'chute';
      // The canopy catches the air and the crate swings on past under it.
      c.wx = c.dx * 0.5;
      c.wz = c.dz * 0.5;
      const s = h.near(c.x, c.z);
      h.sound.chuteOpen(Math.hypot(s.dist, c.y - h.body.pos.y), s.pan);
    }
    if (c.phase === 'chute') {
      const lines = c.lines.filter(Boolean).length;
      if (c.canopy <= 0 || lines < LINES_NEEDED) {
        c.phase = 'cut';
        const s = h.near(c.x, c.z);
        h.sound.chuteTear(Math.hypot(s.dist, c.y - h.body.pos.y), s.pan);
      } else {
        c.open = Math.min(1, c.open + dt / FILL);
        // Every hole and every lost line lets some air out.
        const want = DOWN_SPEED + (1 - c.canopy / CANOPY_HEALTH) * 3 + (CHUTE.lines - lines) * 0.5;
        c.fall += (want - c.fall) * Math.min(1, 3.4 * c.open * dt) + 9.8 * (1 - c.open) * dt;
      }
    }
    if (c.phase !== 'chute') {
      if (c.phase === 'cut') c.open += (0.2 - c.open) * Math.min(1, 4 * dt);
      c.fall += 9.8 * (1 - (c.fall / DROP_SPEED) ** 2) * dt;
    }

    const height = c.y - c.to.y;
    const calm = c.phase === 'cut' ? 1.2 : height < 9 ? 0.75 : 0.14;
    const gust = c.phase === 'chute' ? 0.16 : 0;
    c.wx += (-(9.8 / HANG) * Math.sin(c.sx) - calm * c.wx + gust * Math.sin(c.t * 1.1 + c.turn)) * dt;
    c.wz += (-(9.8 / HANG) * Math.sin(c.sz) - calm * c.wz + gust * Math.sin(c.t * 0.83 + c.turn * 2)) * dt;
    c.sx += c.wx * dt;
    c.sz += c.wz * dt;

    c.y -= c.fall * dt;
    const up = Math.max(0, c.y - c.to.y);
    const carry = CARRY * Math.exp(-CARRY_STOP * c.t);
    c.x = c.to.x + WIND.x * up - c.dx * carry + Math.sin(c.sx) * HANG;
    c.z = c.to.z + WIND.z * up - c.dz * carry + Math.sin(c.sz) * HANG;

    this.crush(c);
    const floor = up > 6 ? c.to.y : supportTop(solidsNear(SOLIDS, c.x, c.z), c.x, c.z, 0.35, Math.max(c.y, c.was.y) + 0.1);
    if (c.y <= floor) this.land(c, floor);
  }

  /** Whoever is right under it. */
  private crush(c: Crate): void {
    if (c.fall < 2.5) return;
    const h = this.host;
    const under = (p: { x: number; y: number; z: number }, tall: number): boolean =>
      c.y < p.y + tall && c.y > p.y - 0.3 && Math.hypot(p.x - c.x, p.z - c.z) < 0.8;
    for (const b of h.bots) if (b.alive && under(b.pos, b.height)) h.hurt(b, 400, 'SUPPLY DROP', c.cutBy, c.x, c.z, 1);
    if (h.alive && !this.inCar && under(h.body.pos, h.body.height)) h.hurt(null, 400, 'SUPPLY DROP', c.cutBy, c.x, c.z, 1);
  }

  private land(c: Crate, floor: number): void {
    const h = this.host;
    const speed = c.fall;
    c.phase = 'down';
    c.y = floor;
    c.fall = -Math.min(2.4, speed * 0.3);
    c.left = STAYS;
    const s = h.near(c.x, c.z);
    h.sound.crateLand(Math.min(1, speed / 14), s.dist, s.pan);
    h.alert(c.x, c.z, 0.6, c.y);
    if (s.dist < 14) h.shake(0.05 * (1 - s.dist / 14) * Math.min(3, speed / 4));
    this.onLand?.(c, speed);
    if (speed > SMASH) this.smash(c);
  }

  /** Burst open. What was in it lies there for the taking. */
  private smash(c: Crate): void {
    if (c.smashed) return;
    c.smashed = c.lidOff = true;
    const s = this.host.near(c.x, c.z);
    this.host.sound.crateBreak(s.dist, s.pan);
    this.onSmash?.(c);
  }

  /* --------------------------------------------------------------- opening */

  private near(c: Crate, p: { x: number; y: number; z: number }, reach: number): boolean {
    return Math.abs(p.y - c.y) < 1.6 && Math.hypot(p.x - c.x, p.z - c.z) < reach;
  }

  /** The player stands by a crate that still has something in it. */
  reachable(): boolean {
    const c = this.crate;
    return !!c && this.host.alive && c.phase === 'down' && c.full && c.openT < 0 && c.left > 0 && this.near(c, this.host.body.pos, REACH);
  }

  /** The player's use key. */
  use(): void {
    if (this.reachable() && this.crate) this.tug(this.crate, BY_PLAYER);
  }

  private tug(c: Crate, who: number): void {
    c.who = who;
    c.left = Math.max(c.left, 3);
    if (c.lidOff) {
      this.give(c);
      return;
    }
    c.openT = 0;
    const s = this.host.near(c.x, c.z);
    this.host.sound.crateOpen(s.dist, s.pan);
  }

  private stepLid(c: Crate, dt: number): void {
    if (c.openT < 0) return;
    c.openT += dt;
    if (!c.lidOff && c.openT >= LID_AT) {
      c.lidOff = true;
      this.onLid?.(c);
    }
    if (c.openT < OPENED) return;
    c.openT = -1;
    // Died or ran off with the lid half open: it is anybody's now.
    const h = this.host;
    const bot = h.bots.find((b) => b.id === c.who);
    const there = c.who === BY_PLAYER ? h.alive && this.near(c, h.body.pos, REACH + 1.5) : !!bot?.alive && this.near(c, bot.pos, REACH + 1.5);
    if (there) this.give(c);
  }

  private give(c: Crate): void {
    const h = this.host;
    c.full = false;
    c.left = STAYS_EMPTY;
    if (c.who === BY_PLAYER) {
      const got = this.opt.supply(this.choose());
      h.sound.reward();
      h.say(3, 'SUPPLY CRATE', got, 2.8);
      return;
    }
    const bot = h.bots.find((b) => b.id === c.who);
    if (!bot) return;
    bot.health = 100;
    bot.armor = 100;
    if (h.near(c.x, c.z).dist < NOTICE) h.say(4, 'CRATE TAKEN', `${bot.name} got there first`);
  }

  /** At random, but leaning towards what the player is short of, and never something they are full of. */
  private choose(): Goods {
    const { health, armor, grenades } = this.opt.vitals();
    const hurt = 100 - health;
    const bare = 100 - armor;
    const odds: [Goods, number][] = [
      ['medic', hurt > 0 ? 0.7 + hurt / 40 : 0],
      ['armour', bare > 0 ? 0.6 + bare / 80 : 0],
      ['grenades', grenades > 0 ? 0.7 + grenades * 0.12 : 0],
      ['gun', 1.2],
    ];
    let roll = Math.random() * odds.reduce((n, [, w]) => n + w, 0);
    for (const [goods, w] of odds) if ((roll -= w) < 0) return goods;
    return 'gun';
  }

  /* ------------------------------------------------------------------ bots */

  private stepBots(c: Crate, dt: number, calm: boolean): void {
    const h = this.host;
    if (c.phase === 'down' && c.openT < 0) {
      const b = h.bots.find((q) => q.alive && !q.hasTarget && this.near(c, q.pos, BOT_REACH));
      if (b) {
        this.tug(c, b.id);
        return;
      }
    }
    this.sendWait -= dt;
    if (this.sendWait > 0 || !calm) return;
    this.sendWait = 0.8;
    for (const b of h.bots) {
      if (!b.alive) continue;
      const d = Math.hypot(b.pos.x - c.to.x, b.pos.z - c.to.z);
      if (d > NOTICE) continue;
      let keen = this.keen.get(b.id);
      if (keen === undefined) this.keen.set(b.id, (keen = Math.random() < KEEN));
      // Nobody waits right under it.
      if (keen && (c.phase === 'down' || d > 10)) this.opt.send(b, c.to.x, c.to.y, c.to.z);
    }
  }

  /* ---------------------------------------------------------- being shot at */

  /** A point of the parachute, `up` metres above the crate's floor and out along x and z. */
  at(c: Crate, x: number, up: number, z: number): Spot3 {
    return { x: c.x - Math.sin(c.sx) * up + x, y: c.y + up, z: c.z - Math.sin(c.sz) * up + z };
  }

  onShot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number, damage: number, by: number): void {
    const c = this.crate;
    if (!c || c.phase !== 'chute' || c.open < 0.5) return;
    const { rim, radius, height, knot } = CHUTE;
    const mid = this.at(c, 0, rim, 0);
    // A round that comes nowhere near.
    const px = mid.x - ox;
    const py = mid.y - oy;
    const pz = mid.z - oz;
    const t = px * dx + py * dy + pz * dz;
    if (t < -6 || Math.hypot(px - dx * t, py - dy * t, pz - dz * t) > 5.5) return;

    // The canopy: the upper half of a flattened ball. Stretch the world until it is a round one.
    const k = radius / height;
    const vy = dy * k;
    const a = dx * dx + vy * vy + dz * dz;
    const b = px * dx + py * k * vy + pz * dz;
    const q = px * px + py * k * (py * k) + pz * pz - (radius * c.open) ** 2;
    const root = b * b - a * q;
    if (root > 0) {
      const hit = [(b - Math.sqrt(root)) / a, (b + Math.sqrt(root)) / a].some((s) => s > 0 && s < end && oy + dy * s > mid.y);
      if (hit) {
        c.canopy -= damage;
        c.holes++;
        c.cutBy = by;
        const s = this.host.near(mid.x, mid.z);
        this.host.sound.chuteHit(Math.hypot(s.dist, mid.y - this.host.body.pos.y), s.pan);
      }
    }

    // The lines, from the knot over the crate out to the rim.
    const from = this.at(c, 0, knot, 0);
    for (let i = 0; i < CHUTE.lines; i++) {
      if (!c.lines[i]) continue;
      const turn = (i / CHUTE.lines) * Math.PI * 2;
      const to = this.at(c, Math.cos(turn) * radius * c.open, rim, Math.sin(turn) * radius * c.open);
      if (rayToLine(ox, oy, oz, dx, dy, dz, end, from, to) > LINE_HIT) continue;
      c.lines[i] = false;
      c.cutBy = by;
      const s = this.host.near(to.x, to.z);
      this.host.sound.stringSnap(s.dist, s.pan);
    }
  }

  onBlast(x: number, y: number, z: number, by: number): void {
    const c = this.crate;
    if (!c) return;
    if (c.phase === 'down') {
      if (Math.hypot(c.x - x, c.y + 0.4 - y, c.z - z) < 2.8) this.smash(c);
    } else if (c.phase === 'chute') {
      const m = this.at(c, 0, CHUTE.rim, 0);
      if (Math.hypot(m.x - x, m.y - y, m.z - z) > 6) return;
      c.canopy = 0;
      c.cutBy = by;
    }
  }

  /* ------------------------------------------------------------------ tick */

  /** `car` is the one the player drives, if any. */
  update(dt: number, bomb: BombEvent, car: { x: number; z: number; y: number; vx: number; vz: number } | null): void {
    const party = bomb.phase === 'party';
    this.inCar = !!car;
    // A time slip lets the world, and a hanging crate, run on for half a second.
    this.stopped = !party && bomb.phase !== 'siren' && bomb.phase !== 'blast' && bomb.slipT < 0;
    if (party && this.host.live && !this.opt.party) {
      this.nextIn -= dt;
      if (this.nextIn <= 0 && !this.plane && !this.crate) this.launch();
    }
    if (this.plane) {
      if (this.stopped) this.silence();
      else this.stepPlane(this.plane, dt, party);
    }
    const c = this.crate;
    if (!c) return;
    c.was.x = c.x;
    c.was.y = c.y;
    c.was.z = c.z;
    if (c.phase !== 'down') {
      if (this.stopped) return;
      this.stepFall(c, dt);
      this.stepBots(c, dt, party);
      return;
    }
    // Resting on whatever is there, even if that is a car and it drives off.
    c.fall += 9.8 * dt;
    c.y -= c.fall * dt;
    const floor = supportTop(solidsNear(SOLIDS, c.x, c.z), c.x, c.z, 0.35, c.was.y + 0.1);
    if (c.y <= floor) {
      c.y = floor;
      c.fall = c.fall > 1.3 ? -c.fall * 0.25 : 0;
    }
    const settle = Math.exp(-7 * dt);
    c.sx *= settle;
    c.sz *= settle;
    if (car && !c.smashed && Math.abs(car.y - c.y) < 0.8 && Math.hypot(car.vx, car.vz) > 4 && Math.hypot(car.x - c.x, car.z - c.z) < 2.1) this.smash(c);
    this.stepLid(c, dt);
    if (c.full && this.host.live) this.stepBots(c, dt, bomb.phase !== 'siren');
    c.left -= dt;
    if (c.left <= -FADE) this.crate = null;
  }

  /** Where it is or will come down, while it is worth going there. */
  spot(): (Spot3 & { name: string }) | null {
    const c = this.crate;
    if (!c || !c.full || c.left <= 0) return null;
    if (c.phase === 'down') return { x: c.x, y: c.y, z: c.z, name: 'Supply drop' };
    return this.stopped ? null : { ...c.to, name: 'Supply drop' };
  }
}

/** Closest a round comes to a straight line between two points. */
function rayToLine(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number, a: Spot3, b: Spot3): number {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const ez = b.z - a.z;
  const wx = ox - a.x;
  const wy = oy - a.y;
  const wz = oz - a.z;
  const ee = ex * ex + ey * ey + ez * ez;
  const de = dx * ex + dy * ey + dz * ez;
  const dw = dx * wx + dy * wy + dz * wz;
  const ew = ex * wx + ey * wy + ez * wz;
  const det = ee - de * de;
  const along = Math.max(0, Math.min(1, det > 1e-6 ? (ew - de * dw) / det : 0));
  const s = Math.max(0, Math.min(end, along * de - dw));
  return Math.hypot(wx + dx * s - ex * along, wy + dy * s - ey * along, wz + dz * s - ez * along);
}
