/**
 * Dares: one small optional goal at a time. They never touch the score, only
 * refill your grenades and give you a title for the results screen.
 */
import { ACTIVE_MAP } from '../map/active-map';
import { LIFT } from '../map/map-long-second';

const SECONDS = 60;
const REST = 9;

export interface DareWorld {
  phase: 'party' | 'siren' | 'after';
  slip: number;
  fireworks: boolean;
  lampUp: boolean;
  /** The Stopwatch is in the safe, or the player took it from there. */
  safeLoaded: boolean;
}

export interface KillFacts {
  label: string;
  grounded: boolean;
  /** Names of the solids the shot went through. */
  through: string[];
  victim: { x: number; z: number };
}

interface Dare {
  id: string;
  title: string;
  detail: string;
  open: (w: DareWorld) => boolean;
}

const LIST: Dare[] = [
  { id: 'cannonball', title: 'CANNONBALL', detail: 'Get a kill between the balcony and the water', open: (w) => w.phase === 'party' },
  { id: 'host', title: 'BAD HOST', detail: 'Drop the chandelier on someone', open: (w) => w.phase === 'party' && w.lampUp },
  { id: 'noise', title: 'COVER NOISE', detail: 'Get a kill while the fireworks go off', open: (w) => w.phase === 'party' && w.fireworks },
  { id: 'greedy', title: 'GREEDY', detail: 'Take the weapon from the hall safe and get out alive', open: (w) => w.phase === 'siren' && w.safeLoaded },
  { id: 'tightrope', title: 'TIGHTROPE', detail: 'Get a kill standing on the floating path', open: (w) => w.phase === 'after' && w.slip < 3 },
  { id: 'lowtide', title: 'LOW TIDE', detail: 'Go from the beach to the crater without dying', open: (w) => w.phase === 'after' && !ACTIVE_MAP.small },
  { id: 'door', title: 'WRONG DOOR', detail: 'Get a kill through a car door or a crate', open: () => true },
  { id: 'awake', title: 'RUDE AWAKENING', detail: 'Set off a car alarm, then get a kill beside it', open: () => true },
];
const BOXY = /saloon|Taxi|vintage car|sports car|Pickup|crate|van$|truck|bus/i;

export class Dares {
  current: Dare | null = null;
  left = 0;
  done: string[] = [];
  private rest = 20;
  private last = '';
  private fromBalcony = false;
  private beach = false;
  private greedy = false;

  constructor(private onDone: (title: string) => void) {}

  private finish(id: string): void {
    if (this.current?.id !== id) return;
    if (!this.done.includes(this.current.title)) this.done.push(this.current.title);
    this.onDone(this.current.title);
    this.stop();
  }

  private stop(): void {
    this.last = this.current?.id ?? this.last;
    this.current = null;
    this.rest = REST;
    this.beach = this.greedy = false;
  }

  /** `quiet`: nothing more important is on screen, so a new dare may show. */
  update(dt: number, w: DareWorld, p: { x: number; y: number; z: number }, grounded: boolean, alive: boolean, quiet: boolean): void {
    if (!alive) {
      this.beach = this.greedy = this.fromBalcony = false;
      return;
    }
    if (grounded) this.fromBalcony = p.y > LIFT + 3.4 && p.z > -4.4 && p.z < 0.4;
    if (!this.current) {
      this.rest -= dt;
      if (this.rest > 0 || !quiet) return;
      const pool = LIST.filter((d) => d.id !== this.last && d.open(w));
      if (pool.length === 0) return;
      // The rare ones first: they are gone in a moment.
      this.current = pool.find((d) => d.id === 'greedy' || d.id === 'noise') ?? pool[Math.floor(Math.random() * pool.length)];
      this.left = SECONDS;
      return;
    }
    this.left -= dt;
    if (this.left <= 0 || (!this.current.open(w) && !this.greedy)) {
      this.stop();
      return;
    }
    if (this.current.id === 'lowtide') {
      if (p.z > 22 && p.y < LIFT - 1) this.beach = true;
      else if (this.beach && Math.abs(p.x) < 4.5 && p.z > -16 && p.z < -5 && p.y < LIFT - 1) this.finish('lowtide');
      else if (p.y > LIFT - 0.4) this.beach = false;
    }
    if (this.current.id === 'greedy' && this.greedy && !ACTIVE_MAP.danger.some((r) => p.x > r.minX && p.x < r.maxX && p.z > r.minZ && p.z < r.maxZ && p.y > r.minY - 0.1 && p.y < r.maxY)) this.finish('greedy');
  }

  onTakeStopwatch(phase: DareWorld['phase']): void {
    if (phase === 'siren') this.greedy = true;
  }

  onKill(k: KillFacts, w: DareWorld, feet: { x: number; y: number; z: number }, standingOn: string, alarm: { x: number; z: number; mine: boolean } | null): void {
    switch (this.current?.id) {
      case 'cannonball':
        if (!k.grounded && this.fromBalcony) this.finish('cannonball');
        break;
      case 'host':
        if (k.label === 'CHANDELIER') this.finish('host');
        break;
      case 'noise':
        if (w.fireworks) this.finish('noise');
        break;
      case 'tightrope':
        if (standingOn === 'hanging slab') this.finish('tightrope');
        break;
      case 'door':
        if (k.through.some((n) => BOXY.test(n))) this.finish('door');
        break;
      case 'awake':
        if (alarm?.mine && (Math.hypot(k.victim.x - alarm.x, k.victim.z - alarm.z) < 6 || Math.hypot(feet.x - alarm.x, feet.z - alarm.z) < 6)) this.finish('awake');
        break;
    }
  }

  reset(): void {
    this.current = null;
    this.done = [];
    this.rest = 20;
    this.last = '';
    this.fromBalcony = this.beach = this.greedy = false;
  }
}
