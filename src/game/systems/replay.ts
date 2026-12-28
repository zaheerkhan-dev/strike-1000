/**
 * Best play: everyone's moves are noted twenty times a second, and after the
 * finale the best few seconds of the match are acted out again. Not a video,
 * so a clip is only about 0.1 MB.
 */
import type { WeaponId } from '../types';
import type { BombEvent } from './bomb-event';

export const SAMPLE = 0.05;
/** A clip runs this long before its last kill, and this long after. */
const BEFORE = 5;
const AFTER = 1;
/** Kills this close together count as one burst. */
const BURST = 4;
/** One plain kill is worth 1; anything from here up is a play worth showing. */
const GOOD = 3;
const PLAYER = -1;

export interface ActorFrame {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number;
  move: number;
  phase: number;
  velX: number;
  velZ: number;
  aiming: boolean;
  weapon: WeaponId;
  alive: boolean;
  fromX: number;
  fromZ: number;
  head: boolean;
}

/** The part of the bomb the scenery is drawn from. */
export type BombShot = Pick<BombEvent, 'phase' | 'countdown' | 'sinceFlash' | 'blastTime' | 'progress' | 'slip' | 'warning' | 'slipT' | 'finaleT'>;

export interface Frame {
  t: number;
  stage: number;
  bomb: BombShot;
  actors: ActorFrame[];
}

export interface Shot {
  t: number;
  ox: number;
  oy: number;
  oz: number;
  ex: number;
  ey: number;
  ez: number;
  color: number;
  weapon: WeaponId;
  by: number;
}

interface Point {
  t: number;
  by: number;
  points: number;
  why: string;
  kill: boolean;
}

export interface Clip {
  frames: Frame[];
  shots: Shot[];
  /** Whose play it is; the camera follows them. */
  star: number;
  score: number;
  why: string;
  killT: number;
}

export class BestPlay {
  private frames: Frame[] = [];
  private shots: Shot[] = [];
  private points: Point[] = [];
  private pending: Point[] = [];
  private best: Clip | null = null;
  private last: Clip | null = null;
  private sampledAt = -9;

  due(t: number): boolean {
    return t - this.sampledAt >= SAMPLE - 1e-6;
  }

  push(f: Frame): void {
    this.sampledAt = f.t;
    this.frames.push(f);
    while (this.frames.length && this.frames[0].t < f.t - BEFORE - AFTER - 1) this.frames.shift();
    while (this.shots.length && this.shots[0].t < f.t - BEFORE - AFTER - 1) this.shots.shift();
    while (this.points.length && this.points[0].t < f.t - BEFORE - AFTER - 1) this.points.shift();
    while (this.pending.length && f.t >= this.pending[0].t + AFTER) this.judge(this.pending.shift()!);
  }

  shot(s: Shot): void {
    this.shots.push(s);
  }

  /** A kill, with what made it special worth extra. */
  kill(t: number, by: number, extra: number, why: string): void {
    const burst = this.points.some((p) => p.kill && p.by === by && t - p.t < BURST);
    const k: Point = { t, by, points: 1 + extra + (burst ? 2 : 0), why, kill: true };
    this.points.push(k);
    this.pending.push(k);
  }

  /** Something worth points that is not a kill, such as a finished dare. */
  bonus(t: number, by: number, points: number, why: string): void {
    this.points.push({ t, by, points, why, kill: false });
  }

  private judge(k: Point): void {
    const from = k.t - BEFORE;
    const to = k.t + AFTER;
    const mine = this.points.filter((p) => p.by === k.by && p.t >= from && p.t <= to);
    const score = mine.reduce((n, p) => n + p.points, 0);
    const kills = mine.filter((p) => p.kill).length;
    const named = mine.filter((p) => p.why).sort((a, b) => b.points - a.points)[0]?.why;
    const why = kills >= 4 ? 'RAMPAGE' : kills === 3 ? 'TRIPLE KILL' : kills === 2 ? 'DOUBLE KILL' : (named ?? '');
    const frames = this.frames.filter((f) => f.t >= from && f.t <= to);
    if (frames.length < 2) return;
    const clip: Clip = { frames, shots: this.shots.filter((s) => s.t >= from && s.t <= to), star: k.by, score, why, killT: k.t };
    this.last = clip;
    // A tie with a bot goes to the player.
    if (!this.best || score > this.best.score || (score === this.best.score && k.by === PLAYER && this.best.star !== PLAYER)) this.best = clip;
  }

  /** The best play, or the winning kill when nothing stood out. */
  finish(): Clip | null {
    while (this.pending.length) this.judge(this.pending.shift()!);
    if (this.best && this.best.score >= GOOD) return this.best;
    return this.last;
  }

  reset(): void {
    this.frames = [];
    this.shots = [];
    this.points = [];
    this.pending = [];
    this.best = null;
    this.last = null;
    this.sampledAt = -9;
  }
}

export interface Posed extends ActorFrame {
  /** Seconds this body has been down. */
  deadFor: number;
  firing: number;
}

const turn = (a: number, b: number, k: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

/** Plays a clip through, slowing right down around the last kill. */
export class Replayer {
  t: number;
  rate = 1;
  done = false;
  private i = 0;
  private readonly end: number;
  private readonly died = new Map<number, number>();
  /** Down before the clip began: not shown at all. */
  private readonly gone = new Set<number>();

  constructor(readonly clip: Clip) {
    this.t = clip.frames[0].t;
    this.end = clip.frames[clip.frames.length - 1].t;
    for (const a of clip.frames[0].actors) if (!a.alive) this.gone.add(a.id);
    for (const f of clip.frames) for (const a of f.actors) if (!a.alive && !this.died.has(a.id)) this.died.set(a.id, f.t);
  }

  /** Move on, and hand back the shots fired on the way. */
  step(dt: number): Shot[] {
    const before = this.t;
    this.rate = this.t > this.clip.killT - 0.3 && this.t < this.clip.killT + 0.5 ? 0.3 : 1;
    this.t = Math.min(this.end, this.t + dt * this.rate);
    this.done = this.t >= this.end;
    while (this.i < this.clip.frames.length - 2 && this.clip.frames[this.i + 1].t <= this.t) this.i++;
    return this.clip.shots.filter((s) => s.t > before && s.t <= this.t);
  }

  get frame(): Frame {
    return this.clip.frames[this.i];
  }

  pose(): Posed[] {
    const a = this.clip.frames[this.i];
    const b = this.clip.frames[this.i + 1] ?? a;
    const k = b.t > a.t ? Math.max(0, Math.min(1, (this.t - a.t) / (b.t - a.t))) : 0;
    const out: Posed[] = [];
    for (const p of a.actors) {
      if (this.gone.has(p.id)) continue;
      const q = b.actors.find((o) => o.id === p.id) ?? p;
      const at = this.died.get(p.id);
      const dead = at !== undefined && this.t >= at;
      // Someone who came back in a new place is not slid across the map.
      const near = p.alive && q.alive && Math.hypot(q.x - p.x, q.z - p.z) < 1.5;
      const m = near ? k : 0;
      out.push({
        ...(dead ? q : p),
        x: dead ? q.x : p.x + (q.x - p.x) * m,
        y: dead ? q.y : p.y + (q.y - p.y) * m,
        z: dead ? q.z : p.z + (q.z - p.z) * m,
        yaw: turn(p.yaw, q.yaw, m),
        pitch: p.pitch + (q.pitch - p.pitch) * m,
        crouch: p.crouch + (q.crouch - p.crouch) * m,
        phase: p.phase + (q.phase - p.phase) * m,
        alive: !dead,
        deadFor: dead ? this.t - at : 0,
        firing: !dead && this.clip.shots.some((s) => s.by === p.id && this.t >= s.t && this.t - s.t < 0.07) ? 1 : 0,
      });
    }
    return out;
  }
}
