/**
 * How the pump shotgun works: where its pellets go and what they add up to, and
 * the clock of its pump and its tube. The engine applies the result, the view
 * and the bots' models only read it.
 */
import type { AABB } from '../types';
import { raycastHitboxes, ZONE_HEAD, ZONE_LEGS } from './ballistics';
import { newPath, powerAt, traceShot, type ShotPath } from './shot-path';
import type { WeaponSpec } from './weapon-specs';

export const SHOTGUN = 6;
export const PELLETS = 8;
const RANGE = 60;
/** Bots spread this much wider than the player. */
export const BOT_CONE = 1.4;
/** Bots hold their fire past this, and like to be closer still. */
export const BOT_FIRE_RANGE = 14;
export const BOT_CLOSE_TO = 8;

/* --------------------------------------------------------------- pellets */

export interface PelletTarget {
  id: number;
  x: number;
  y: number;
  z: number;
  height: number;
  yaw: number;
  /** Stops pellets without being hurt by them. */
  friend: boolean;
}

export interface Pellet {
  dx: number;
  dy: number;
  dz: number;
  /** How far it got. */
  t: number;
  path: ShotPath;
  normal: { x: number; y: number; z: number };
  target: PelletTarget | null;
  zone: number;
}

const pellets: Pellet[] = Array.from({ length: PELLETS }, () => ({
  dx: 0, dy: 0, dz: 0, t: 0, path: newPath(), normal: { x: 0, y: 1, z: 0 }, target: null, zone: -1,
}));
const zone = { zone: -1 };

/** One shot. `cone` is the angle, in radians, that all pellets stay about inside. The result is reused by the next shot. */
export function tracePellets(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  cone: number, solids: AABB[], targets: readonly PelletTarget[],
): readonly Pellet[] {
  const flat = Math.hypot(dx, dz) || 1;
  const ux = -dz / flat;
  const uz = dx / flat;
  const vx = dy * uz;
  const vy = dz * ux - dx * uz;
  const vz = -dy * ux;
  const turn = Math.random() * Math.PI * 2;
  for (let i = 0; i < PELLETS; i++) {
    const p = pellets[i];
    // An even spiral, a little shaken: no shot is all luck.
    const r = cone * ((i + 0.5) / PELLETS) ** 0.75 * (0.85 + Math.random() * 0.3);
    const a = turn + i * 2.4 + Math.random() * 0.5;
    const ca = Math.cos(a) * r;
    const sa = Math.sin(a) * r;
    const x = dx + ux * ca + vx * sa;
    const y = dy + vy * sa;
    const z = dz + uz * ca + vz * sa;
    const l = Math.hypot(x, y, z);
    p.dx = x / l;
    p.dy = y / l;
    p.dz = z / l;
    traceShot(ox, oy, oz, p.dx, p.dy, p.dz, RANGE, solids, SHOTGUN, p.normal, p.path);
    p.t = p.path.t;
    p.target = null;
    p.zone = -1;
    for (const o of targets) {
      const t = raycastHitboxes(ox, oy, oz, p.dx, p.dy, p.dz, p.t, o.x, o.y, o.z, o.height, o.yaw, zone);
      if (t < 0 || t >= p.t) continue;
      p.t = t;
      p.target = o;
      p.zone = zone.zone;
    }
  }
  return pellets;
}

export interface PelletHit {
  target: PelletTarget;
  damage: number;
  headshot: boolean;
  leg: boolean;
  /** The first pellet that found them. */
  pellet: Pellet;
}

/** What everybody caught by the shot takes, as one blow each. */
export function sumPellets(shot: readonly Pellet[], spec: WeaponSpec): PelletHit[] {
  const sums: (PelletHit & { heads: number; legs: number })[] = [];
  for (const p of shot) {
    if (!p.target || p.target.friend) continue;
    const mult = p.zone === ZONE_HEAD ? spec.headMult : p.zone === ZONE_LEGS ? spec.legMult : 1;
    const dmg = spec.damage * mult * spec.rangeModifier ** (p.t / 12.5) * powerAt(p.path, p.t);
    let s = sums.find((h) => h.target === p.target);
    if (!s) sums.push((s = { target: p.target, damage: 0, headshot: false, leg: false, pellet: p, heads: 0, legs: 0 }));
    s.damage += dmg;
    if (p.zone === ZONE_HEAD) s.heads++;
    if (p.zone === ZONE_LEGS) s.legs += dmg;
  }
  for (const s of sums) {
    // A stray pellet on the helmet is no headshot, and armour is only missed if most of it went low.
    s.headshot = s.heads >= 2;
    s.leg = s.legs > s.damage / 2;
  }
  return sums;
}

/* ------------------------------------------------------- pump and tube */

/** After the shot, before the hand moves. */
export const PUMP_WAIT = 0.22;
const PUMP_BACK = 0.15;
const PUMP_HOLD = 0.05;
const PUMP_FORWARD = 0.17;
const PUMP_TIME = PUMP_BACK + PUMP_HOLD + PUMP_FORWARD;
/** From the pull of the pump to the push home. */
export const PUMP_RETURN = PUMP_BACK + PUMP_HOLD;
export const SHELL_TIME = 0.55;
/** Share of a shell's time at which it is in the tube. */
export const SHELL_IN = 0.72;
const RAISE = 0.3;
const LOWER = 0.25;

const ease = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/** 0 = pump forward, 1 = all the way back, `t` seconds after it starts to move. */
export function slideAt(t: number): number {
  if (t <= 0 || t >= PUMP_TIME) return 0;
  return t < PUMP_RETURN ? ease(t / PUMP_BACK) : 1 - ease((t - PUMP_RETURN) / PUMP_FORWARD);
}

/** What the gun and the left hand look like right now. */
export interface ShotgunPose {
  slide: number;
  /** 0 = held to fire, 1 = rolled over to load. */
  raise: number;
  /** 0..1 through the shell being loaded, -1 when there is none. */
  shell: number;
}

/** A bot's whole reload, by the share of it that is done. */
export function loadingAt(u: number, tube: number, out: ShotgunPose): void {
  let t = u * (RAISE + tube * SHELL_TIME + LOWER + PUMP_TIME);
  out.slide = 0;
  if (t < RAISE) {
    out.raise = ease(t / RAISE);
    out.shell = 0;
    return;
  }
  t -= RAISE;
  if (t < tube * SHELL_TIME) {
    out.raise = 1;
    out.shell = (t / SHELL_TIME) % 1;
    return;
  }
  t -= tube * SHELL_TIME;
  out.raise = 1 - ease(t / LOWER);
  out.shell = t < LOWER ? 1 : -1;
  out.slide = slideAt(t - LOWER);
}

/** `back`/`forward`: the pump. `eject`: it is all the way back. `shell`: one more in the tube. `loaded`: ready to fire. */
export type ShotgunEvent = 'back' | 'eject' | 'forward' | 'shell' | 'loaded';

export class ShotgunAction implements ShotgunPose {
  slide = 0;
  raise = 0;
  shell = -1;
  /** There is a spent case in the chamber. */
  spent = false;
  /** Asked for while the pump was still moving. */
  loadNext = false;
  /** Fire as soon as the gun is up again. */
  fireNext = false;

  private stage: 'ready' | 'raise' | 'shells' | 'lower' | 'rack' = 'ready';
  private t = 0;
  private pumpT = PUMP_TIME;
  private racked = true;
  private last = false;

  get loading(): boolean {
    return this.stage !== 'ready';
  }

  get pumping(): boolean {
    return this.pumpT < PUMP_TIME;
  }

  /** The shell is far enough in that letting go still pushes it home. */
  get nearlyIn(): boolean {
    return this.stage === 'shells' && this.shell > 0.5 && this.shell < SHELL_IN;
  }

  reset(): void {
    this.stage = 'ready';
    this.pumpT = PUMP_TIME;
    this.slide = this.raise = 0;
    this.shell = -1;
    this.spent = this.loadNext = this.fireNext = this.last = false;
  }

  fired(): void {
    this.pumpT = -PUMP_WAIT;
    this.spent = true;
  }

  /** `empty`: nothing in the chamber, so it needs a pump at the end. */
  load(empty: boolean): void {
    this.stage = 'raise';
    this.t = 0;
    this.racked = !empty;
    this.last = this.loadNext = this.fireNext = false;
  }

  /** Bring the gun up after the shell in hand, and fire. */
  hurry(): void {
    this.last = true;
    this.fireNext = true;
  }

  /** Seconds until it can fire, with `toGo` shells still to load. */
  left(toGo: number): number {
    const end = this.racked ? 0 : PUMP_TIME;
    if (this.stage === 'raise') return RAISE - this.t + toGo * SHELL_TIME + LOWER + end;
    if (this.stage === 'shells') return SHELL_TIME - this.t + (this.last ? 0 : this.shell < SHELL_IN ? toGo - 1 : toGo) * SHELL_TIME + LOWER + end;
    if (this.stage === 'lower') return LOWER - this.t + end;
    return Math.max(0.001, PUMP_TIME - this.pumpT);
  }

  /** `more`: there is room in the tube and a shell to put there. */
  step(dt: number, more: boolean): ShotgunEvent | null {
    if (this.pumping) return this.stepPump(dt);
    if (this.stage === 'ready') return null;
    this.t += dt;
    if (this.stage === 'raise') {
      this.raise = ease(this.t / RAISE);
      this.shell = 0;
      if (this.last) this.lower();
      else if (this.t >= RAISE) {
        this.stage = 'shells';
        this.t = 0;
      }
      return null;
    }
    if (this.stage === 'shells') {
      const was = this.shell;
      this.shell = Math.min(1, this.t / SHELL_TIME);
      if (was < SHELL_IN && this.shell >= SHELL_IN) return 'shell';
      if (this.shell < 1) return null;
      if (more && !this.last) {
        this.t = 0;
        this.shell = 0;
      } else this.lower();
      return null;
    }
    this.raise = Math.min(this.raise, 1 - ease(this.t / LOWER));
    if (this.t < LOWER) return null;
    this.raise = 0;
    this.shell = -1;
    if (this.racked) {
      this.stage = 'ready';
      return 'loaded';
    }
    this.stage = 'rack';
    this.pumpT = 0;
    return 'back';
  }

  private lower(): void {
    this.stage = 'lower';
    this.t = 0;
    this.shell = 1;
  }

  private stepPump(dt: number): ShotgunEvent | null {
    const was = this.pumpT;
    this.pumpT += dt;
    this.slide = slideAt(this.pumpT);
    const passed = (at: number): boolean => was < at && this.pumpT >= at;
    if (passed(0)) return 'back';
    if (passed(PUMP_BACK)) return 'eject';
    if (passed(PUMP_RETURN)) return 'forward';
    if (this.pumping || this.stage !== 'rack') return null;
    this.stage = 'ready';
    this.racked = true;
    return 'loaded';
  }
}
