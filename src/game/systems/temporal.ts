import type { Team, WeaponId } from '../types';

export const abilities = [
  { name: 'Acceleration', ally: '+20% movement', enemy: '−15% movement', duration: 10 },
  { name: 'Reflex', ally: '+30% handling', enemy: '−20% handling', duration: 12 },
  { name: 'Rewind', ally: 'Restore recent health', enemy: 'Back 3 seconds', duration: 0.6 },
  { name: 'Echo', ally: 'Create decoys', enemy: 'See delayed doubles', duration: 12 },
  { name: 'Stasis', ally: 'Move freely', enemy: '−60% movement', duration: 4 },
] as const;
export const PLAYER = -1;
export const RECHARGE = 60;
export interface Sample {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  health: number;
  crouch: number;
  phase: number;
  speed: number;
  weapon: WeaponId;
}
export interface TemporalHud {
  mode: 'ready' | 'waiting' | 'busy' | 'select' | 'warning' | 'active' | 'charging';
  index: number;
  friendly: boolean;
  seconds: number;
  ffa: boolean;
}

export function inReach(p: { x: number; y: number; z: number }, yaw?: number) {
  const dz = p.z + 11;
  return (
    p.y < 0.45 &&
    dz > 0.75 &&
    Math.hypot(p.x, dz) < 2.15 &&
    (yaw === undefined || Math.cos(yaw - Math.atan2(p.x, dz)) > 0.76)
  );
}

/** History belongs to a single life. Discard it on death and when geometry changes. */
export class Temporal {
  history = new Map<number, Sample[]>();
  private sampleIn = 0;
  sampling = false;
  operator: number | null = null;
  owner: number | null = null;
  team: Team = 'CT';
  index = 0;
  last = -1;
  elapsed = 0;
  warning = 0;
  remaining = 0;
  cooldown = 0;
  seekIn = 4;
  readonly ffa: boolean;
  constructor(ffa: boolean) {
    this.ffa = ffa;
  }

  get selecting() {
    return this.operator === PLAYER;
  }
  get ready() {
    return this.operator === null && this.cooldown <= 0;
  }
  get effect() {
    return this.remaining > 0 ? this.last : -1;
  }
  friendly(id: number, team: Team) {
    return this.ffa ? id === this.owner : team === this.team;
  }
  speed(id: number, team: Team) {
    const friend = this.friendly(id, team);
    return this.effect === 0 ? (friend ? 1.2 : 0.85) : this.effect === 4 && !friend ? 0.4 : 1;
  }
  handling(id: number, team: Team) {
    return this.effect === 1 ? (this.friendly(id, team) ? 1.3 : 0.8) : 1;
  }
  choose(step: number) {
    if (this.operator === null) return;
    do this.index = (this.index + step + abilities.length) % abilities.length;
    while (this.index === this.last);
  }
  begin(id: number) {
    if (!this.ready) return false;
    this.operator = id;
    this.elapsed = 0;
    if (this.index === this.last) this.choose(1);
    return true;
  }
  cancel() {
    this.operator = null;
  }
  engage(team: Team) {
    if (this.operator === null || this.elapsed < 0.8) return false;
    this.owner = this.operator;
    this.team = team;
    this.last = this.index;
    this.operator = null;
    this.warning = 2;
    this.cooldown = RECHARGE + this.warning + abilities[this.last].duration;
    return true;
  }
  tick(dt: number) {
    this.sampleIn -= dt;
    this.sampling = this.sampleIn <= 0;
    if (this.sampling) this.sampleIn += 0.05;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.operator !== null) this.elapsed += dt;
    if (this.ready) this.seekIn -= dt;
    if (this.warning > 0) {
      this.warning = Math.max(0, this.warning - dt);
      if (!this.warning) {
        this.remaining = abilities[this.last].duration;
        return true;
      }
    } else this.remaining = Math.max(0, this.remaining - dt);
    return false;
  }
  record(id: number, s: Sample) {
    let h = this.history.get(id);
    if (!h) this.history.set(id, (h = []));
    h.push(s);
    if (h.length > 101) h.shift();
  }
  restored(id: number, health: number) {
    return Math.max(health, this.history.get(id)?.[0]?.health ?? health);
  }
  past(id: number, seconds: number) {
    const h = this.history.get(id);
    if (!h?.length) return;
    const i = Math.max(0, h.length - 1 - seconds * 20);
    const a = h[Math.floor(i)],
      b = h[Math.ceil(i)];
    const k = i % 1;
    return { ...a, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
  }
  hud(near: boolean, powered: boolean): TemporalHud | null {
    const mode = this.warning
      ? 'warning'
      : this.remaining
        ? 'active'
        : this.selecting
          ? 'select'
          : !near
            ? null
            : !powered
              ? 'waiting'
              : this.cooldown
                ? 'charging'
                : this.ready
                  ? 'ready'
                  : 'busy';
    if (!mode) return null;
    return {
      mode,
      index: this.index,
      friendly: this.friendly(PLAYER, 'CT'),
      ffa: this.ffa,
      seconds: this.warning || this.remaining || this.cooldown || this.elapsed,
    };
  }
}
