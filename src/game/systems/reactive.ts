/**
 * Things in the mansion that react: doors, the chandelier, the fireworks
 * truck, gas bottles, sprinklers, the zip line, glass and fire.
 *
 * Rules live here, looks live in `reactive-visuals.ts`. Anything solid that
 * comes and goes is one of the map's own boxes, pushed underground when it is
 * out of the way, so bullets, bodies and bots all agree about it.
 */
import type { Bot } from '../ai/bot-controller';
import { supportTop } from '../map/walk';
import { ACTIVE_MAP, SOLIDS } from '../map/active-map';
import { isSunk, setSunk, type Spot3 } from '../map/map-def';
import { CHANDELIER, FIRE_RADIUS, LIFT, ZIP } from '../map/map-long-second';
import { OUT_NORTH } from '../map/spread';
import type { GlassHit } from '../renderer/glass-shards';
import type { AABB } from '../types';
import { NO_HIT, rayAABB } from '../weapons/ballistics';
import type { ShotPath } from '../weapons/shot-path';
import { BY_NOBODY, BY_PLAYER, type Host } from './host';
import { DRIVE_NAME } from './vehicle-specs';

const QUIET = 0.6;
const KICK = 0.15;
const DOOR_REACH = 2;
const AUTO_CLOSE = 10;
/** Standing right behind a door that is kicked in hurts. */
const DOOR_HIT = 45;

export interface Door {
  solid: AABB;
  x: number;
  y: number;
  z: number;
  /** The wall runs along x. */
  alongX: boolean;
  /** 0 shut, 1 open. */
  open: number;
  want: 0 | 1;
  speed: number;
  shutIn: number;
  /** Which way it swings: away from whoever opened it. */
  swing: 1 | -1;
  /** Seconds until it starts to move: a hand has to get to the handle first. */
  wait: number;
  kicked: boolean;
  by: number;
  /** Seconds since a boot threw it open. */
  since: number;
}

/** What the player's own hand or foot is doing to a door. */
export type DoorAct = 'open' | 'shut' | 'kick';

export interface Bottles {
  solid: AABB;
  x: number;
  z: number;
  health: number;
  /** Counts down from the hiss to the bang; -1 when quiet. */
  fuse: number;
  gone: boolean;
  by: number;
}

const TRUCK = 'Fireworks truck, jackknifed';
/** Seconds the floor burns where gas bottles went up. */
export const BOTTLE_FIRE = 11;
const TRUCK_TOP = { x: 2, y: LIFT + 3.3, z: -30.2 - OUT_NORTH };
/** Where the evening's planned fireworks go up: over the sea. */
const SEA_SHOW = { x: 0, y: 0.5, z: 52 };
export const VALVES: Spot3[] = [-1, 1].map((s) => ({ x: s * 10.9, y: LIFT + 1.1, z: 7.2 }));
/** The terrace, where the sprinklers make their mist. */
const MIST = { minX: -13, maxX: 13, minY: LIFT, maxY: LIFT + 3, minZ: -4, maxZ: 4 };
const MIST_SECONDS = 10;
const MIST_HIDES = 4.5;

export const LAMP_Y = LIFT + 5.4;
const LAMP: AABB = {
  minX: CHANDELIER.x - 0.95, maxX: CHANDELIER.x + 0.95, minZ: CHANDELIER.z - 0.95, maxZ: CHANDELIER.z + 0.95,
  minY: LAMP_Y - 0.6, maxY: LAMP_Y + 0.6, kind: 'brick',
};
const CHAIN: AABB = { ...LAMP, minX: CHANDELIER.x - 0.12, maxX: CHANDELIER.x + 0.12, minZ: CHANDELIER.z - 0.12, maxZ: CHANDELIER.z + 0.12, minY: LAMP_Y, maxY: LIFT + 10.4 };

const ZIP_SPEED = 8;
const ZIP_LENGTH = Math.hypot(ZIP.to.x - ZIP.from.x, ZIP.to.y - ZIP.from.y, ZIP.to.z - ZIP.from.z);
/** Hands above the feet. */
const ZIP_HANG = 2;

/** Party surprises, in turn, and the seconds between them. */
const SHOWS = ['sprinklers', 'fireworks', 'power'] as const;
const SHOW_EVERY = 55;

/** Radians a door's first leaf has swung; a kicked one shudders against its stop. */
export function doorTurn(d: Door): number {
  const ease = d.open * d.open * (3 - 2 * d.open);
  const shudder = d.since < 1.2 && d.open > 0.9 ? Math.sin(d.since * 26) * Math.exp(-5 * d.since) * 0.16 : 0;
  return (ease * 1.62 - Math.abs(shudder)) * d.swing * (d.alongX ? -1 : 1);
}

export class Reactive {
  doors: Door[] = [];
  bottles: Bottles[] = [];
  private burning: { x: number; z: number; left: number }[] = [];
  /** Panes broken so far, by solid. */
  broken = new Map<AABB, number>();
  /** Seconds since the chandelier was cut loose, or -1. */
  lampT = -1;
  lampDown = false;
  private lampBy = BY_NOBODY;
  /** Seconds of rockets left, and where from. */
  rocketsT = 0;
  rocketsFrom: Spot3 = TRUCK_TOP;
  private truckHealth = 60;
  truckSpent = false;
  private rocketWait = 0;
  mist = 0;
  private mistT = 0;
  private hissWait = 0;
  powerCut = 0;
  /** 0..1 along the zip line while the player rides, else -1. */
  zip = -1;
  private zipGrab = 0;
  private zipNoise = 0;
  private showIn = SHOW_EVERY + 30;
  private showN = 0;
  private burnWait = 0;
  private sirens = false;
  /** New rockets for the visuals to draw this tick. */
  onRocket: ((x: number, y: number, z: number, burstY: number) => void) | null = null;
  onGlass: ((pane: AABB, hit: GlassHit) => void) | null = null;
  onBottles: ((x: number, z: number) => void) | null = null;
  /** The boot has just landed. */
  onKicked: ((d: Door) => void) | null = null;
  /** The player reaches for a door; answers how long until it should move. */
  onDoorAct: ((d: Door, act: DoorAct) => number) | null = null;

  constructor(private host: Host) {
    this.adopt();
  }

  /** Pick up the moving parts of whichever stage is live. */
  private adopt(): void {
    this.doors = [];
    const old = this.bottles;
    this.bottles = [];
    for (const s of ACTIVE_MAP.solids) {
      if (s.name === 'door') {
        this.doors.push({
          solid: s, x: (s.minX + s.maxX) / 2, y: isSunk(s) ? s.minY + 100 : s.minY, z: (s.minZ + s.maxZ) / 2,
          alongX: s.maxX - s.minX > s.maxZ - s.minZ, open: isSunk(s) ? 1 : 0, want: isSunk(s) ? 1 : 0, speed: 0, shutIn: 0, swing: 1,
          wait: 0, kicked: false, by: BY_NOBODY, since: 99,
        });
      } else if (s.name === 'Gas bottles') {
        const x = (s.minX + s.maxX) / 2;
        const was = old.find((b) => Math.sign(b.x) === Math.sign(x));
        const gone = was?.gone ?? false;
        setSunk(s, gone);
        this.bottles.push({ solid: s, x, z: (s.minZ + s.maxZ) / 2, health: was?.health ?? 40, fuse: was?.fuse ?? -1, gone, by: was?.by ?? BY_NOBODY });
      }
    }
  }

  setStage(): void {
    this.adopt();
    if (ACTIVE_MAP.stage > 0) {
      this.lampT = -1;
      this.mistT = 0;
      this.powerCut = 0;
      this.rocketsT = 0;
    }
  }

  siren(): void {
    this.sirens = true;
    this.powerCut = 0;
    for (const d of this.doors) this.openDoor(d, false, 1, { silent: true });
  }

  reset(): void {
    // The boxes are shared by every match on this map, so put them all back.
    for (const p of this.broken.keys()) setSunk(p, false);
    this.broken.clear();
    for (const s of ACTIVE_MAP.solids) {
      if (s.name === 'door' || s.name === 'Gas bottles') setSunk(s, false);
      if (s.name === 'chandelier') setSunk(s, true);
    }
    this.bottles = [];
    this.burning = [];
    this.adopt();
    this.lampT = -1;
    this.lampDown = false;
    this.rocketsT = 0;
    this.truckHealth = 60;
    this.truckSpent = false;
    this.mist = this.mistT = 0;
    this.powerCut = 0;
    this.zip = -1;
    this.showIn = SHOW_EVERY + 30;
    this.showN = 0;
    this.sirens = false;
  }

  /* --------------------------------------------------------------- doors */

  private openDoor(d: Door, kicked: boolean, swing: 1 | -1, { silent = false, after = 0, by = BY_NOBODY } = {}): void {
    if (d.want === 1) return;
    d.want = 1;
    d.speed = 1 / (kicked ? KICK : QUIET);
    d.shutIn = AUTO_CLOSE;
    d.swing = swing;
    d.kicked = kicked;
    d.wait = after;
    d.by = by;
    if (silent) return;
    if (!kicked) {
      const s = this.host.near(d.x, d.z);
      this.host.sound.door('open', s.dist, s.pan);
    }
    if (after <= 0) this.moves(d);
  }

  /** The moment a door leaves its frame. */
  private moves(d: Door): void {
    d.wait = 0;
    const h = this.host;
    const s = h.near(d.x, d.z);
    h.sound.door(d.kicked ? 'kick' : 'swing', s.dist, s.pan);
    h.alert(d.x, d.z, d.kicked ? 0.95 : 0.19, d.y);
    if (!d.kicked) return;
    d.since = 0;
    this.onKicked?.(d);
    if (d.by === BY_PLAYER) h.shake(0.09);
    // Whoever was leaning on the other side of it.
    const behind = (p: { x: number; y: number; z: number }): boolean => {
      const through = (d.alongX ? p.z - d.z : p.x - d.x) * d.swing;
      return Math.abs(p.y - d.y) < 1.2 && through > -0.1 && through < 1.25 && Math.abs(d.alongX ? p.x - d.x : p.z - d.z) < 0.9;
    };
    for (const b of h.bots) if (b.alive && b.id !== d.by && behind(b.pos)) h.hurt(b, DOOR_HIT, 'DOOR', d.by, d.x, d.z, 1);
    if (h.alive && d.by !== BY_PLAYER && behind(h.body.pos)) h.hurt(null, DOOR_HIT, 'DOOR', d.by, d.x, d.z, 1);
  }

  /** Where the handle of the first leaf is right now. */
  handle(d: Door, out: { set: (x: number, y: number, z: number) => unknown }): void {
    const s = d.solid;
    const w = d.alongX ? s.maxX - s.minX : s.maxZ - s.minZ;
    const lever = (w > 1.5 ? w / 2 - 0.015 : w - 0.015) - 0.13;
    const a = doorTurn(d);
    // Turned about its hinge at the low end of the opening.
    const ax = d.alongX ? Math.cos(a) * lever : Math.sin(a) * lever;
    const az = d.alongX ? -Math.sin(a) * lever : Math.cos(a) * lever;
    out.set((d.alongX ? d.x - w / 2 : d.x) + ax, d.y + 1.05, (d.alongX ? d.z : d.z - w / 2) + az);
  }

  /** Something heavy drives into a box. Doors and panes give way; true means it did. */
  ram(box: AABB, x: number, z: number): boolean {
    if (box.mat === 'glass') {
      this.breakGlass(box, this.blow(box, x, box.minY + 0.7, z, 6));
      return true;
    }
    const d = box.name === 'door' ? this.doors.find((q) => q.solid === box) : undefined;
    if (!d) return false;
    this.openDoor(d, true, this.sideOf(d, x, z), { by: BY_PLAYER });
    return true;
  }

  /** Whole panes a diving body goes through on its way. */
  smashThrough(x: number, y: number, z: number, r: number, height: number): boolean {
    let hit = false;
    for (const s of ACTIVE_MAP.solids) {
      if (s.mat !== 'glass' || isSunk(s) || DRIVE_NAME.test(s.name ?? '')) continue;
      if (x + r < s.minX || x - r > s.maxX || z + r < s.minZ || z - r > s.maxZ || y + height < s.minY || y > s.maxY - 0.05) continue;
      this.breakGlass(s, this.blow(s, x, y + height * 0.6, z, 4.5));
      hit = true;
    }
    return hit;
  }

  private sideOf(d: Door, x: number, z: number): 1 | -1 {
    return (d.alongX ? d.z - z : d.x - x) >= 0 ? 1 : -1;
  }

  /** The doorway has nobody in it. */
  private clear(d: Door): boolean {
    const inWay = (p: { x: number; y: number; z: number }): boolean =>
      Math.abs(p.y - d.y) < 2 && Math.abs(p.x - d.x) < (d.alongX ? 1.35 : 0.5) && Math.abs(p.z - d.z) < (d.alongX ? 0.5 : 1.35);
    if (this.host.alive && inWay(this.host.body.pos)) return false;
    return !this.host.bots.some((b) => b.alive && inWay(b.pos));
  }

  private facedDoor(): Door | null {
    const { pos } = this.host.body;
    let best: Door | null = null;
    let bestD = DOOR_REACH;
    for (const d of this.doors) {
      const dx = d.x - pos.x;
      const dz = d.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist >= bestD || Math.abs(d.y - pos.y) > 1.2) continue;
      if (dist > 0.6 && (-Math.sin(this.host.yaw) * dx - Math.cos(this.host.yaw) * dz) / dist < 0.35) continue;
      best = d;
      bestD = dist;
    }
    return best;
  }

  private stepDoors(dt: number): void {
    for (const d of this.doors) {
      if (d.want === 0 && !this.sirens) {
        for (const b of this.host.bots) {
          if (!b.alive || Math.abs(b.pos.y - d.y) > 1.2 || b.path.length === 0) continue;
          if (Math.hypot(b.pos.x - d.x, b.pos.z - d.z) > 1.7) continue;
          this.openDoor(d, b.alerted > 0 || b.hasTarget, this.sideOf(d, b.pos.x, b.pos.z), { by: b.id });
          break;
        }
      } else if (d.want === 1 && !this.sirens) {
        d.shutIn -= dt;
        if (d.shutIn <= 0 && this.clear(d)) {
          d.want = 0;
          d.speed = 1 / QUIET;
        }
      }
      d.since += dt;
      if (d.wait > 0) {
        d.wait -= dt;
        if (d.wait > 0) continue;
        if (d.want === 1) this.moves(d);
      }
      const step = d.speed * dt;
      const before = d.open;
      d.open += Math.max(-step, Math.min(step, d.want - d.open));
      if (before > 0 && d.open === 0) {
        const s = this.host.near(d.x, d.z);
        this.host.sound.door('shut', s.dist, s.pan);
      }
      if (before < 0.5 && d.open >= 0.5) setSunk(d.solid, true);
      if (before >= 0.5 && d.open < 0.5) {
        // Never close on somebody: stop against them and swing back.
        if (this.clear(d)) setSunk(d.solid, false);
        else {
          d.open = 0.5;
          d.want = 1;
          d.shutIn = 2;
        }
      }
    }
  }

  /* ---------------------------------------------------------- using things */

  /** What the use key would do right now, for the HUD. */
  prompt(): 'door' | 'close' | 'zip' | null {
    const { pos } = this.host.body;
    if (this.zip >= 0) return null;
    const d = this.facedDoor();
    if (d) return d.want === 1 ? 'close' : 'door';
    const near = Math.hypot(pos.x - ZIP.from.x, pos.z - ZIP.from.z) < 1.8 && pos.y > LIFT - 0.5 && pos.y < LIFT + 1.6;
    return near ? 'zip' : null;
  }

  use(kick: boolean): void {
    const what = this.prompt();
    if (what === 'zip' && !kick) {
      this.zip = 0;
      this.zipGrab = 0;
      this.host.alert(ZIP.from.x, ZIP.from.z, 0.6, LIFT);
      return;
    }
    const d = this.facedDoor();
    if (!d) return;
    const { pos } = this.host.body;
    if (d.want === 0) {
      const after = this.onDoorAct?.(d, kick ? 'kick' : 'open') ?? 0;
      this.openDoor(d, kick, this.sideOf(d, pos.x, pos.z), { after, by: BY_PLAYER });
    } else if (!this.sirens && d.wait <= 0 && this.clear(d)) {
      d.wait = this.onDoorAct?.(d, 'shut') ?? 0;
      d.want = 0;
      d.speed = 1 / QUIET;
      const s = this.host.near(d.x, d.z);
      this.host.sound.door('swing', s.dist, s.pan);
    }
  }

  /** Carries the player along the line. Returns false once they are off it. */
  ride(dt: number, letGo: boolean): boolean {
    const { body } = this.host;
    if (this.zip < 0) return false;
    this.zipGrab = Math.min(1, this.zipGrab + dt / 0.22);
    this.zip = Math.min(1, this.zip + (ZIP_SPEED * dt * this.zipGrab) / ZIP_LENGTH);
    const k = this.zip;
    const at = (a: number, b: number): number => a + (b - a) * k;
    const g = this.zipGrab;
    const p = body.pos;
    p.x += (at(ZIP.from.x, ZIP.to.x) - p.x) * g;
    p.y += (at(ZIP.from.y, ZIP.to.y) - ZIP_HANG - p.y) * g;
    p.z += (at(ZIP.from.z, ZIP.to.z) - p.z) * g;
    body.grounded = false;
    body.slideT = 0;
    body.climb = null;
    this.zipNoise -= dt;
    if (this.zipNoise <= 0) {
      this.zipNoise = 0.26;
      this.host.sound.zip(0, 0);
    }
    if (!letGo && k < 1) return true;
    const v = ZIP_SPEED / ZIP_LENGTH;
    body.vel.x = (ZIP.to.x - ZIP.from.x) * v;
    body.vel.y = (ZIP.to.y - ZIP.from.y) * v;
    body.vel.z = (ZIP.to.z - ZIP.from.z) * v * (k < 1 ? 1 : 0.4);
    body.stoodAt = p.y;
    this.zip = -1;
    return false;
  }

  letGo(): void {
    this.zip = -1;
  }

  /* ----------------------------------------------------------- being shot */

  /** The night version's fireworks over the sea. */
  skyShow(seconds: number): void {
    this.rocketsFrom = SEA_SHOW;
    this.rocketsT = Math.max(this.rocketsT, seconds);
  }

  onShot(path: ShotPath, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number, damage: number, by: number): void {
    const hit = (index: number, t: number): void => {
      const s = SOLIDS[index];
      if (!s?.name) return;
      // A car looks after its own windows.
      if (DRIVE_NAME.test(s.name)) return;
      if (s.mat === 'glass') this.breakGlass(s, { x: ox + dx * t, y: oy + dy * t, z: oz + dz * t, dx, dy, dz, force: 2.4 + Math.min(2.2, damage / 45) });
      else if (s.name === TRUCK && s.mat === 'thin') this.hurtTruck(damage);
      else if (s.name === 'Gas bottles') this.hurtBottles(s, damage, by);
    };
    for (const p of path.passes) if (p.tIn <= end) hit(p.index, p.tIn);
    if (path.surface === 'solid' && path.t <= end + 0.05) hit(path.index, path.t);
    if (ACTIVE_MAP.stage === 0) {
      for (const b of this.lampT < 0 ? [CHAIN, LAMP] : []) {
        const t = rayAABB(ox, oy, oz, dx, dy, dz, b);
        if (t === NO_HIT || t > end) continue;
        this.dropLamp(by);
        break;
      }
      for (const v of VALVES) {
        const t = (v.x - ox) * dx + (v.y - oy) * dy + (v.z - oz) * dz;
        if (t > 0 && t < end + 0.4 && Math.hypot(ox + dx * t - v.x, oy + dy * t - v.y, oz + dz * t - v.z) < 0.26) this.startMist();
      }
    }
  }

  onBlast(x: number, y: number, z: number, by: number): void {
    const reach = (s: AABB): boolean =>
      Math.hypot(Math.max(s.minX - x, 0, x - s.maxX), Math.max(s.minY - y, 0, y - s.maxY), Math.max(s.minZ - z, 0, z - s.maxZ)) < 3.6;
    for (const s of ACTIVE_MAP.solids) {
      if (!s.name || isSunk(s) || DRIVE_NAME.test(s.name)) continue;
      const mine = s.mat === 'glass' || s.name === TRUCK || s.name === 'Gas bottles';
      if (!mine || !reach(s)) continue;
      if (s.mat === 'glass') this.breakGlass(s, this.blow(s, x, y, z, 8));
      else if (s.name === TRUCK) this.hurtTruck(60);
      else this.hurtBottles(s, 40, by);
    }
    for (const d of this.doors) if (reach(d.solid)) this.openDoor(d, true, this.sideOf(d, x, z), { by });
    if (ACTIVE_MAP.stage === 0 && this.lampT < 0 && Math.hypot(x - CHANDELIER.x, y - LAMP_Y, z - CHANDELIER.z) < 3.5) this.dropLamp(by);
  }

  /** Struck from (x, y, z) at the nearest point of the pane, straight through. */
  private blow(s: AABB, x: number, y: number, z: number, force: number): GlassHit {
    const at = { x: Math.max(s.minX, Math.min(s.maxX, x)), y: Math.max(s.minY, Math.min(s.maxY, y)), z: Math.max(s.minZ, Math.min(s.maxZ, z)) };
    const mid = { x: (s.minX + s.maxX) / 2, y: (s.minY + s.maxY) / 2, z: (s.minZ + s.maxZ) / 2 };
    const wx = s.maxX - s.minX;
    const wy = s.maxY - s.minY;
    const wz = s.maxZ - s.minZ;
    const thin = wx <= wy && wx <= wz ? 'x' : wz <= wy ? 'z' : 'y';
    const way = { x, y, z }[thin] <= mid[thin] ? 1 : -1;
    return { ...at, dx: thin === 'x' ? way : 0, dy: thin === 'y' ? way : 0, dz: thin === 'z' ? way : 0, force };
  }

  private breakGlass(s: AABB, hit: GlassHit): void {
    if (this.broken.has(s)) return;
    const floor = supportTop(SOLIDS, (s.minX + s.maxX) / 2, (s.minZ + s.maxZ) / 2, 0.04, s.minY);
    this.broken.set(s, floor);
    const n = this.host.near((s.minX + s.maxX) / 2, (s.minZ + s.maxZ) / 2);
    this.host.sound.glassBreak(n.dist, n.pan);
    this.onGlass?.(s, hit);
    setSunk(s, true);
  }

  /** Crunching over a broken pane? */
  onGlassUnderfoot(x: number, y: number, z: number): boolean {
    for (const [s, floor] of this.broken) {
      if (Math.abs(y - floor) < 0.38 && x > s.minX - 1 && x < s.maxX + 1 && z > s.minZ - 1 && z < s.maxZ + 1) return true;
    }
    return false;
  }

  private dropLamp(by: number): void {
    if (this.lampT >= 0) return;
    this.lampT = 0;
    this.lampBy = by;
    const s = this.host.near(CHANDELIER.x, CHANDELIER.z);
    this.host.sound.glassBreak(s.dist, s.pan);
  }

  private lampLands(): void {
    const h = this.host;
    this.lampDown = true;
    const under = (p: { x: number; y: number; z: number }): boolean =>
      Math.abs(p.x - CHANDELIER.x) < 1.25 && Math.abs(p.z - CHANDELIER.z) < 1.25 && p.y > LIFT - 0.5 && p.y < LIFT + 1.6;
    if (h.alive && under(h.body.pos)) h.hurt(null, 80, 'CHANDELIER', this.lampBy, CHANDELIER.x, CHANDELIER.z, 1);
    for (const b of h.bots) if (b.alive && under(b.pos)) h.hurt(b, 80, 'CHANDELIER', this.lampBy, CHANDELIER.x, CHANDELIER.z, 1);
    const box = ACTIVE_MAP.solids.find((s) => s.name === 'chandelier');
    if (box) setSunk(box, false);
    h.makeRoom();
    h.shake(0.25);
    const s = h.near(CHANDELIER.x, CHANDELIER.z);
    h.sound.chandelier(s.dist, s.pan);
    h.alert(CHANDELIER.x, CHANDELIER.z, 1, LIFT);
  }

  private hurtTruck(damage: number): void {
    if (this.truckSpent) return;
    this.truckHealth -= damage;
    if (this.truckHealth > 0) return;
    this.truckSpent = true;
    this.rocketsFrom = TRUCK_TOP;
    this.rocketsT = 6;
    this.host.say(4, 'FIREWORKS', 'Nobody can hear footsteps near the truck');
  }

  private hurtBottles(s: AABB, damage: number, by: number): void {
    const b = this.bottles.find((q) => q.solid === s);
    if (!b || b.gone || b.fuse >= 0) return;
    b.health -= damage;
    if (b.health > 0) return;
    b.fuse = 1;
    b.by = by;
    const n = this.host.near(b.x, b.z);
    this.host.sound.gasHiss(n.dist, n.pan);
  }

  private startMist(): void {
    if (this.mistT > 0) return;
    this.mistT = MIST_SECONDS;
    this.host.say(4, 'SPRINKLERS', 'Mist on the terrace hides everyone');
  }

  /** Standing in the sprinklers' mist? */
  misty(x: number, y: number, z: number): boolean {
    return this.mist > 0.6 && x > MIST.minX && x < MIST.maxX && y > MIST.minY - 0.1 && y < MIST.maxY && z > MIST.minZ && z < MIST.maxZ;
  }

  /** Too much mist between two points to see through? */
  mistBlocks(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    if (this.mist < 0.6) return false;
    const d = Math.hypot(bx - ax, by - ay, bz - az);
    if (d < MIST_HIDES) return false;
    let t0 = 0;
    let t1 = 1;
    const clip = (a: number, b: number, lo: number, hi: number): void => {
      if (Math.abs(b - a) < 1e-6) {
        if (a < lo || a > hi) t1 = -1;
        return;
      }
      const p = (lo - a) / (b - a);
      const q = (hi - a) / (b - a);
      t0 = Math.max(t0, Math.min(p, q));
      t1 = Math.min(t1, Math.max(p, q));
    };
    clip(ax, bx, MIST.minX, MIST.maxX);
    clip(ay, by, MIST.minY, MIST.maxY);
    clip(az, bz, MIST.minZ, MIST.maxZ);
    return (t1 - t0) * d > MIST_HIDES;
  }

  /** Rockets are going up close by: footsteps are lost in the noise. */
  noisyAt(x: number, z: number): boolean {
    if (this.rocketsT <= 0) return false;
    return this.rocketsFrom === SEA_SHOW || Math.hypot(x - this.rocketsFrom.x, z - this.rocketsFrom.z) < 16;
  }

  /* ---------------------------------------------------------------- tick */

  update(dt: number, party: boolean): void {
    const h = this.host;
    this.stepDoors(dt);

    if (this.lampT >= 0 && !this.lampDown && ACTIVE_MAP.stage === 0) {
      this.lampT += dt;
      if (this.lampT >= 1) this.lampLands();
    }

    for (const b of this.bottles) {
      if (b.fuse < 0 || b.gone) continue;
      b.fuse -= dt;
      if (b.fuse > 0) continue;
      b.gone = true;
      setSunk(b.solid, true);
      this.burning.push({ x: b.x, z: b.z, left: BOTTLE_FIRE });
      this.onBottles?.(b.x, b.z);
      h.shake(0.3);
      h.blast(b.x, LIFT + 0.6, b.z, 1.1, b.by);
    }

    if (this.rocketsT > 0) {
      this.rocketsT -= dt;
      this.rocketWait -= dt;
      const f = this.rocketsFrom;
      if (this.rocketWait <= 0) {
        this.rocketWait = 0.36;
        const x = f.x + (Math.random() - 0.5) * 6;
        const z = f.z + (Math.random() - 0.5) * 2;
        this.onRocket?.(x, f.y, z, f.y + 11 + Math.random() * 6);
        const s = h.near(x, z);
        h.sound.firework(s.dist, s.pan, false);
        h.sound.firework(s.dist, s.pan, true);
      }
      if (f === TRUCK_TOP) {
        const close = (p: { x: number; y: number; z: number }): boolean =>
          p.y > LIFT - 1 && p.y < LIFT + 4 && Math.hypot(Math.max(-1.5 - p.x, 0, p.x - 5.6), Math.max(-31.5 - OUT_NORTH - p.z, 0, p.z + 29 + OUT_NORTH)) < 3;
        this.scorch(dt, close, 10, 'FIREWORKS');
      }
    }

    if (this.mistT > 0) {
      this.mistT -= dt;
      this.hissWait -= dt;
      if (this.hissWait <= 0) {
        this.hissWait = 0.8;
        const p = h.body.pos;
        const s = h.near(Math.max(-12, Math.min(12, p.x)), Math.max(-3, Math.min(3, p.z)));
        h.sound.mist(s.dist, s.pan);
      }
    }
    this.mist += ((this.mistT > 0 ? 1 : 0) - this.mist) * (1 - Math.exp(-(this.mistT > 0 ? 1.6 : 0.8) * dt));
    if (this.mistT <= 0 && this.mist < 0.01) this.mist = 0;

    if (this.powerCut > 0) {
      this.powerCut = Math.max(0, this.powerCut - dt);
      if (this.powerCut === 0) h.sound.powerCut(true);
    }

    for (const f of this.burning) f.left -= dt;
    if (this.burning.length > 0 && this.burning[0].left <= 0) this.burning.shift();
    if (ACTIVE_MAP.fires.length > 0 || this.burning.length > 0) {
      const burning = (p: { x: number; y: number; z: number }): boolean =>
        ACTIVE_MAP.fires.some((f) => Math.abs(p.y - f.y) < 1 && Math.hypot(p.x - f.x, p.z - f.z) < FIRE_RADIUS + 0.15) ||
        this.burning.some((f) => Math.abs(p.y - LIFT) < 1 && Math.hypot(p.x - f.x, p.z - f.z) < FIRE_RADIUS + 0.3);
      this.scorch(dt, burning, 8, 'FIRE');
    }

    if (party && h.live) {
      this.showIn -= dt;
      if (this.showIn <= 0) {
        this.showIn = SHOW_EVERY;
        const show = SHOWS[this.showN++ % SHOWS.length];
        if (show === 'sprinklers') this.startMist();
        else if (show === 'power') {
          this.powerCut = 9;
          h.sound.powerCut(false);
          h.say(4, 'POWER CUT', 'No radar for a moment');
        } else if (this.rocketsT <= 0) {
          this.rocketsFrom = SEA_SHOW;
          this.rocketsT = 8;
          h.say(4, 'FIREWORKS', 'Nobody can hear footsteps');
        }
      }
    }
  }

  /** Heat, twice a second, to everyone the test picks out. */
  private scorch(dt: number, test: (p: { x: number; y: number; z: number }) => boolean, perSecond: number, label: string): void {
    this.burnWait -= dt;
    if (this.burnWait > 0) return;
    this.burnWait = 0.5;
    const h = this.host;
    const burn = (who: Bot | null, p: { x: number; z: number }): void => {
      h.hurt(who, perSecond / 2, label, BY_NOBODY, p.x, p.z, 1);
    };
    if (h.alive && test(h.body.pos)) burn(null, h.body.pos);
    for (const b of h.bots) if (b.alive && test(b.pos)) burn(b, b.pos);
  }
}
