/**
 * Seven clues about who built the machine, and the room behind the bookcase.
 *
 * A clue is found by looking at it or shooting it, never by stopping to read,
 * and stays found between matches. With all seven, the next finale runs
 * backwards.
 */
import { SOLIDS } from '../map/active-map';
import { isSunk, setSunk, type Spot3 } from '../map/map-def';
import { LIFT } from '../map/map-long-second';
import type { AABB } from '../types';
import { NO_HIT, rayAABB } from '../weapons/ballistics';
import type { BombEvent } from './bomb-event';
import { BY_NOBODY, type Host } from './host';

export type ClueId = 'clocks' | 'guests' | 'photo' | 'toy' | 'logbook' | 'tune' | 'pilot';

const CLUES: Record<ClueId, [title: string, detail: string]> = {
  clocks: ['THE CLOCKS', 'All stopped at 8:17, before the bomb had even fallen'],
  guests: ['THE GUEST LIST', 'Your name is on it, and so is every bot’s'],
  photo: ['THE PHOTO', 'A picture of this house already in ruins'],
  toy: ['THE TOY PLANE', 'The same number on its tail as the real one'],
  logbook: ['THE LOGBOOK', '“Attempt 1,417. Invite more people.”'],
  tune: ['THE TUNE', 'The piano plays it alone, and the pilot hums it'],
  pilot: ['THE PILOT', 'It is the owner of the house, and they jumped'],
};
const KEY = 'strike1000.clues.v1';

/** Where the pilot hangs under a parachute. The plane itself is long gone by the flash. */
export const JUMPER = { x: -46, y: LIFT + 30, z: -94.5 };
const PIANO = { x: 8.5, z: -18.5 };
/** The one red book on the bookcase that hides the room. */
export const RED_BOOK: Spot3 = { x: 11.62, y: LIFT + 1.42, z: -19.27 };

export interface Hung {
  x: number;
  y: number;
  z: number;
  /** Which way it faces. */
  nx: number;
  nz: number;
}

/** The nearest thing a ray from here meets, glass included. */
function reach(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number): number {
  let best = far;
  for (const s of SOLIDS) {
    if (s.name === 'door') continue;
    const t = rayAABB(x, y, z, dx, dy, dz, s);
    if (t !== NO_HIT && t > 0 && t < best) best = t;
  }
  return best;
}

/** Flat against whatever wall lies that way. */
function hang(x: number, y: number, z: number, dx: number, dz: number): Hung {
  const t = reach(x, y + LIFT, z, dx, 0, dz, 8) - 0.04;
  return { x: x + dx * t, y: y + LIFT, z: z + dz * t, nx: -dx, nz: -dz };
}

export class Secrets {
  readonly found = new Set<ClueId>();
  /** Set when the seventh clue lands, cleared once the backwards finale has played. */
  rewindDue = false;
  readonly clocks: Hung[];
  readonly guests: Hung;
  readonly photo: Spot3 = { x: 8.35, y: LIFT + 4.83, z: -10.95 };
  readonly toy: Spot3 = { x: 11.5, y: LIFT + 0.98, z: -20.95 };
  readonly logbook: Spot3 = { x: 1.25, y: LIFT - 1.5, z: -11 };
  private case: AABB | undefined;
  /** 0 shut, 1 swung fully open. */
  open = 0;
  private opening = false;
  private gaze: { id: ClueId; t: number } | null = null;
  private heard = false;

  constructor(private host: Host) {
    this.clocks = [
      hang(0, 2.1, -16, 0, -1),
      hang(-9, 1.9, -16.5, -1, 0),
      hang(9, 1.9, -15, 1, 0),
      hang(-9, 5.5, -17, -1, 0),
      { x: 11.5, y: LIFT + 1.75, z: -21.45, nx: 0, nz: 1 },
    ];
    this.guests = hang(2.4, 1.55, -7, 0, 1);
    this.case = SOLIDS.find((s) => s.name === 'secret bookcase');
    this.load();
  }

  private load(): void {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { found?: string[]; rewind?: boolean };
      for (const id of raw.found ?? []) if (id in CLUES) this.found.add(id as ClueId);
      this.rewindDue = !!raw.rewind;
    } catch {
      /* nothing saved, or storage is closed to us */
    }
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ found: [...this.found], rewind: this.rewindDue }));
    } catch {
      /* it will have to be found again */
    }
  }

  private find(id: ClueId): void {
    if (this.found.has(id)) return;
    this.found.add(id);
    const n = this.found.size;
    const all = n === Object.keys(CLUES).length;
    if (all) this.rewindDue = true;
    this.save();
    this.host.sound.reward();
    const [title, detail] = CLUES[id];
    const more = all ? '. The owner drops the bomb to find the one second someone stops it. Watch the next ending.' : '';
    this.host.say(3, `CLUE ${n} OF 7: ${title}`, detail + more, all ? 9 : 4);
  }

  /** The backwards finale has played. */
  rewound(): void {
    this.rewindDue = false;
    this.save();
  }

  /** `eyes`: where clues sit now; the closed bookcase hides the toy. */
  private spots(bomb: BombEvent): [ClueId, Spot3, number][] {
    const out: [ClueId, Spot3, number][] = [
      ['toy', this.toy, 0.3],
      ['logbook', this.logbook, 0.3],
      ['photo', this.photo, 0.28],
    ];
    if (bomb.phase === 'party' || bomb.phase === 'siren') {
      out.push(['guests', this.guests, 0.4]);
      for (const c of this.clocks) out.push(['clocks', c, 0.34]);
    }
    return out;
  }

  private sees(p: Spot3): boolean {
    const { pos, eye } = this.host.body;
    const x = pos.x, y = pos.y + eye, z = pos.z;
    const d = Math.hypot(p.x - x, p.y - y, p.z - z);
    return reach(x, y, z, (p.x - x) / d, (p.y - y) / d, (p.z - z) / d, d) > d - 0.3;
  }

  /** `scoped` is the player looking down the AWP. */
  update(dt: number, bomb: BombEvent, scoped: boolean): void {
    this.open = Math.min(1, this.open + (this.opening ? dt * 1.4 : 0));
    const h = this.host;
    if (!h.alive) return;
    const { pos, eye } = h.body;
    if (bomb.phase === 'siren' && bomb.countdown <= 5 && Math.hypot(pos.x - PIANO.x, pos.z - PIANO.z) < 14) this.find('tune');

    const dx = -Math.sin(h.yaw) * Math.cos(h.pitch);
    const dy = Math.sin(h.pitch);
    const dz = -Math.cos(h.yaw) * Math.cos(h.pitch);
    let looking: ClueId | null = null;
    if (scoped && bomb.phase === 'frozen') {
      const px = JUMPER.x - pos.x, py = JUMPER.y - pos.y - eye, pz = JUMPER.z - pos.z;
      if ((px * dx + py * dy + pz * dz) / Math.hypot(px, py, pz) > Math.cos(0.07)) {
        looking = 'pilot';
        // The same tune, from up there: once a match is enough.
        if (!this.heard) h.sound.lastPiano(0.7);
        this.heard = true;
      }
    }
    for (const [id, p, r] of this.spots(bomb)) {
      if (looking || this.found.has(id)) continue;
      const t = (p.x - pos.x) * dx + (p.y - pos.y - eye) * dy + (p.z - pos.z) * dz;
      if (t < 0.3 || t > 6 || Math.hypot(pos.x + dx * t - p.x, pos.y + eye + dy * t - p.y, pos.z + dz * t - p.z) > r) continue;
      if (this.sees(p)) looking = id;
    }
    // A glance is not enough: hold your eyes on it for a moment.
    if (!looking) this.gaze = null;
    else if (this.gaze?.id !== looking) this.gaze = { id: looking, t: 0 };
    else if ((this.gaze.t += dt) > 0.6) this.find(looking);
  }

  /** One of the player's shots, from the muzzle to `end`. */
  onShot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number, by: number, bomb: BombEvent | null): void {
    if (by === BY_NOBODY || !bomb) return;
    const passes = (p: Spot3, r: number): boolean => {
      const t = (p.x - ox) * dx + (p.y - oy) * dy + (p.z - oz) * dz;
      return t > 0 && t < end + 0.35 && Math.hypot(ox + dx * t - p.x, oy + dy * t - p.y, oz + dz * t - p.z) < r;
    };
    if (!this.opening && this.case && passes(RED_BOOK, 0.16)) this.swing();
    for (const [id, p, r] of this.spots(bomb)) if (passes(p, r)) this.find(id);
  }

  private swing(): void {
    this.opening = true;
    if (this.case) setSunk(this.case, true);
    const n = this.host.near(RED_BOOK.x, RED_BOOK.z);
    this.host.sound.door('swing', n.dist, n.pan);
  }

  reset(): void {
    this.opening = false;
    this.open = 0;
    this.gaze = null;
    this.heard = false;
    if (this.case && isSunk(this.case)) setSunk(this.case, false);
  }
}
