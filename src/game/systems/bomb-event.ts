/**
 * The bomb and the long second that follows it.
 *
 * Pure timeline: it decides when things happen and says so through `cue`. The
 * engine carries out the rules (who dies, which layout is live) and the
 * renderer draws from the numbers here. Phases only ever move forward:
 *
 *   party -> siren -> blast -> frozen -> finale -> over
 *
 * Everything in the frozen phase reads one number, `progress`: how far the
 * match has come between the bomb and the win, by score or by clock.
 */

export type BombPhase = 'party' | 'siren' | 'blast' | 'frozen' | 'finale' | 'over';

export type BombCue =
  | 'siren'
  | 'plane'
  | 'drop'
  | 'piano'
  | 'detonate'
  | 'shockwave'
  | 'freeze'
  | 'slip-warning'
  | 'slip'
  | 'slip-landed'
  | 'finale'
  | 'rewound'
  | 'over';

export interface MatchProgress {
  /** Best score so far, the score that wins, and the seconds left on the clock. */
  leader: number;
  limit: number;
  timeLeft: number;
}

/** Seconds from the siren to the flash. */
export const SIREN_SECONDS = 20;
/** Countdown readings at which the plane shows up, drops the bomb, and the siren gives way to the piano. */
const PLANE_AT = 14;
export const DROP_AT = 10;
const PIANO_AT = 5;
/** The bomb falls at half the winning score, or with this much time left. */
const CLOCK_TRIGGER = 300;
/** Between rounds there is no time for the full siren: start later and run faster. */
const ROUND_START = PLANE_AT;
const ROUND_RATE = 2;

const SHOCKWAVE_AT = 0.3;
/** How long the explosion runs before time stops. */
export const FREEZE_AT = 2;
export const SLIP_WARNING = 3;
export const SLIP_SECONDS = 0.5;
export const FINALE_SECONDS = 4;
/** When a backwards finale has the house whole again. */
export const REWIND_AT = 2.6;
/** Broken clock: seconds from one slip to the next. */
export const BROKEN_EVERY = 45;
/** Kills that must be left after the bomb for all three slips to fit. */
const MIN_KILLS_FOR_SLIPS = 4;

/** Length of the break between rounds that the bomb falls in. */
export const ROUND_BOMB_BREAK = ROUND_START / ROUND_RATE + FREEZE_AT + 0.8;

export class BombEvent {
  phase: BombPhase = 'party';
  /** Seconds to the flash while the siren runs. */
  countdown = SIREN_SECONDS;
  /** Seconds since the flash. */
  sinceFlash = 0;
  /**
   * How far the explosion has run, in its own seconds. Real time until the
   * freeze, then nearly still, half a second further at every slip, and real
   * time again in the finale.
   */
  blastTime = 0;
  progress = 0;
  /** Slips already played, 0 to 3. */
  slip = 0;
  /** Counts down the warning before the next slip; 0 when none is due. */
  warning = 0;
  /** Counts up through a slip; -1 when none is running. */
  slipT = -1;
  finaleT = 0;
  /** The finale is running backwards: the reward for all seven clues. */
  rewinding = false;

  private rate = 1;
  private rewindFrom = 0;
  /** The slip in hand runs time back instead of on. */
  backward = false;
  private clockT = 0;
  private slipRun = 0;
  private scoreAtFlash = 0;
  private timeAtFlash = 1;
  /** Slips this match has room for, in order. */
  private plan = [1, 2, 3];

  /** `broken` slips to and fro on a timer; `reversed` runs from the blast back to the party. */
  constructor(private readonly cue: (cue: BombCue, slip: number) => void, readonly mode: 'normal' | 'broken' | 'reversed' = 'normal') {
    this.reset();
  }

  reset(): void {
    this.phase = 'party';
    this.countdown = SIREN_SECONDS;
    this.sinceFlash = 0;
    this.blastTime = 0;
    this.progress = 0;
    this.slip = 0;
    this.warning = 0;
    this.slipT = -1;
    this.finaleT = 0;
    this.rewinding = false;
    this.rate = 1;
    this.plan = [1, 2, 3];
    this.backward = false;
    this.clockT = 0;
    this.scoreAtFlash = 0;
    this.timeAtFlash = 1;
    if (this.mode !== 'reversed') return;
    // Already in the long second, everything fallen, and nothing left but to take it back.
    this.phase = 'frozen';
    this.countdown = 0;
    this.sinceFlash = 10;
    this.blastTime = FREEZE_AT + 3 * SLIP_SECONDS;
    this.slip = 3;
    this.plan = [3, 2, 1];
    this.backward = true;
    this.timeAtFlash = 0;
  }

  /** The slip that is being warned about or is running. */
  get nextSlip(): number {
    return this.plan[0] ?? 0;
  }

  /** Continuous modes: call every step while the match is live. */
  update(dt: number, m: MatchProgress): void {
    if (this.phase === 'party' && (m.leader >= m.limit / 2 || m.timeLeft <= CLOCK_TRIGGER)) this.startSiren(SIREN_SECONDS, 1);
    this.advance(dt, m);
    if (this.phase !== 'frozen' || this.warning > 0 || this.slipT >= 0 || this.plan.length === 0) return;
    if (this.mode === 'broken') {
      this.clockT += dt;
      if (this.clockT < BROKEN_EVERY - SLIP_WARNING) return;
      this.clockT = 0;
      this.warn();
      return;
    }
    // Bomb first: the clock to measure against is the one the match opened with.
    this.timeAtFlash ||= m.timeLeft;
    this.measure(m);
    const step = this.mode === 'reversed' ? 4 - this.plan[0] : this.plan[0];
    if (this.progress >= step * 0.25) this.warn();
  }

  /**
   * Round mode: call when a round is decided. Returns how long the break has to
   * be for whatever happens in it, or 0 for an ordinary break.
   */
  roundDecided(m: MatchProgress): number {
    if (m.leader >= m.limit) return 0;
    if (this.phase === 'party' && m.leader >= m.limit / 2) {
      this.startSiren(ROUND_START, ROUND_RATE);
      return ROUND_BOMB_BREAK;
    }
    if (this.phase !== 'frozen' || this.plan.length === 0) return 0;
    this.measure(m);
    if (this.progress < this.plan[0] * 0.25) return 0;
    this.warn();
    return SLIP_WARNING + SLIP_SECONDS + 1;
  }

  /** Round mode: call every step of the break between rounds. */
  updateBreak(dt: number, m: MatchProgress): void {
    this.advance(dt, m);
  }

  /** Someone won. The blast finishes, or happens now if it had not yet. */
  startFinale(backwards = false): void {
    if (this.phase === 'finale' || this.phase === 'over') return;
    const early = this.phase === 'party' || this.phase === 'siren';
    // There has to be a blast to take back.
    this.rewinding = backwards && !early;
    this.rewindFrom = this.blastTime;
    this.phase = 'finale';
    this.countdown = 0;
    this.warning = 0;
    this.slipT = -1;
    this.finaleT = 0;
    if (early) {
      this.sinceFlash = 0;
      this.blastTime = 0;
      this.cue('detonate', 0);
    }
    this.cue('finale', 0);
  }

  updateFinale(dt: number): void {
    if (this.phase !== 'finale') return;
    this.finaleT += dt;
    this.sinceFlash += dt;
    if (this.rewinding) {
      const before = this.finaleT - dt;
      this.blastTime = this.rewindFrom * Math.max(0, 1 - this.finaleT / REWIND_AT);
      if (before < REWIND_AT && this.finaleT >= REWIND_AT) this.cue('rewound', 0);
    } else this.blastTime += dt;
    if (this.finaleT < FINALE_SECONDS) return;
    this.phase = 'over';
    this.cue('over', 0);
  }

  private startSiren(countdown: number, rate: number): void {
    this.phase = 'siren';
    this.countdown = countdown;
    this.rate = rate;
    this.cue('siren', 0);
    if (countdown <= PLANE_AT) this.cue('plane', 0);
  }

  private warn(): void {
    this.warning = SLIP_WARNING;
    this.cue('slip-warning', this.nextSlip);
  }

  private measure(m: MatchProgress): void {
    const byScore = (m.leader - this.scoreAtFlash) / Math.max(1, m.limit - this.scoreAtFlash);
    const byClock = 1 - m.timeLeft / Math.max(1, this.timeAtFlash);
    this.progress = Math.min(1, Math.max(this.progress, byScore, byClock));
  }

  private advance(dt: number, m: MatchProgress): void {
    if (this.phase === 'siren') {
      const before = this.countdown;
      this.countdown = Math.max(0, before - dt * this.rate);
      const passed = (at: number): boolean => before > at && this.countdown <= at;
      if (passed(PLANE_AT)) this.cue('plane', 0);
      if (passed(DROP_AT)) this.cue('drop', 0);
      if (passed(PIANO_AT)) this.cue('piano', 0);
      if (this.countdown > 0) return;
      this.phase = 'blast';
      this.scoreAtFlash = m.leader;
      this.timeAtFlash = m.timeLeft;
      if (m.limit - m.leader < MIN_KILLS_FOR_SLIPS) this.plan = [2];
      this.cue('detonate', 0);
      return;
    }
    if (this.phase === 'blast') {
      const before = this.sinceFlash;
      this.sinceFlash += dt;
      this.blastTime = Math.min(FREEZE_AT, this.sinceFlash);
      if (before < SHOCKWAVE_AT && this.sinceFlash >= SHOCKWAVE_AT) this.cue('shockwave', 0);
      if (this.sinceFlash < FREEZE_AT) return;
      this.phase = 'frozen';
      this.cue('freeze', 0);
      return;
    }
    if (this.phase !== 'frozen') return;
    this.sinceFlash += dt;
    if (this.warning > 0) {
      this.warning = Math.max(0, this.warning - dt);
      if (this.warning > 0) return;
      this.slipRun = 0;
      this.slipT = this.backward ? SLIP_SECONDS : 0;
      this.slip = this.nextSlip;
      this.cue('slip', this.slip);
    } else if (this.slipT >= 0) {
      this.slipRun += dt;
      // Backwards, the same fall is read from its end to its start.
      this.slipT = this.backward ? Math.max(0, SLIP_SECONDS - this.slipRun) : this.slipRun;
      this.blastTime += this.backward ? -dt : dt;
      if (this.slipRun < SLIP_SECONDS) return;
      this.slipT = -1;
      this.cue('slip-landed', this.slip);
      if (this.mode !== 'broken') this.plan.shift();
      else if (this.backward) {
        this.backward = this.slip > 1;
        this.plan = [this.backward ? this.slip - 1 : 1];
      } else {
        this.backward = this.slip === 3;
        this.plan = [this.backward ? 3 : this.slip + 1];
      }
    }
  }
}
