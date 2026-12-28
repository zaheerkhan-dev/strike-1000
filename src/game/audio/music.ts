/**
 * The one song of the mansion party, played live by the synth.
 *
 * It breaks with time: a full band from the terrace speakers during the party,
 * instruments dropping out under the siren, the same tune at a quarter of the
 * speed once time freezes, a jolt of full speed at each slip, and a run to the
 * last chord with the finale. The tune is the one the piano plays alone as the
 * siren stops (`lastPiano`), so keep the two in step.
 */

export interface MusicState {
  moment: 'off' | 'party' | 'siren' | 'blast' | 'frozen' | 'finale';
  /** Seconds left on the siren. */
  countdown: number;
  /** How far the long second has run, 0 to 1. */
  progress: number;
  slipping: boolean;
  /** 1 beside the party's speakers, 0 far from them. */
  near: number;
}

/** MIDI notes: the piano's twelve, three to a bar over A minor, G, F and E. */
export const TUNE = [76, 72, 69, 76, 74, 71, 67, 74, 72, 69, 65, 64];
const BASS = [45, 43, 41, 40];
const CHORDS = [[57, 60, 64], [55, 59, 62], [53, 57, 60], [52, 56, 59]];
const STEP = 60 / 112 / 4;
/** How far ahead notes are booked; short, so a change of speed is heard at once. */
const AHEAD = 0.15;

const hz = (note: number): number => 440 * Math.pow(2, (note - 69) / 12);

export class Music {
  private readonly filter: BiquadFilterNode;
  private readonly duckGain: GainNode;
  private readonly level: GainNode;
  private volume = 0.5;
  private step = 0;
  private next = 0;
  private rate = 1;
  private moment: MusicState['moment'] = 'off';
  private live = new Set<AudioScheduledSourceNode>();
  private duckedAt = 0;

  constructor(private readonly ctx: AudioContext, out: AudioNode, private readonly noise: AudioBuffer) {
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 6000;
    this.duckGain = ctx.createGain();
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.filter.connect(this.duckGain).connect(this.level).connect(out);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
  }

  /** Make room for a gunshot or a footstep. */
  duck(amount: number): void {
    const now = this.ctx.currentTime;
    if (this.moment === 'off' || now - this.duckedAt < 0.04) return;
    this.duckedAt = now;
    const g = this.duckGain.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(1 - 0.7 * Math.min(1, amount), now, 0.012);
    g.setTargetAtTime(1, now + 0.18, 0.3);
  }

  update(s: MusicState): void {
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const was = this.moment;
    this.moment = s.moment;
    if (s.moment !== was) {
      // Time stops, or the blast hits: whatever was ringing is cut.
      if (s.moment === 'off' || s.moment === 'blast' || s.moment === 'finale') this.silence();
      if (s.moment === 'party') {
        this.step = 0;
        this.rate = 1;
      }
      this.next = now + 0.05;
      if (s.moment === 'finale') this.ending(now);
    }

    const loud = s.moment === 'party' || s.moment === 'siren' ? 0.45 + 0.55 * s.near : s.moment === 'frozen' ? 0.8 : s.moment === 'finale' ? 1 : 0;
    this.level.gain.setTargetAtTime(loud * this.volume, now, 0.08);
    const open = s.moment === 'party' || s.moment === 'siren' ? 900 + 7000 * s.near * s.near : s.moment === 'frozen' && !s.slipping ? 2200 : 9000;
    this.filter.frequency.setTargetAtTime(open, now, 0.1);

    // Speeds up at once, and drags back down.
    const target = s.moment === 'frozen' && !s.slipping ? 0.25 + 0.2 * s.progress : 1;
    this.rate = target > this.rate ? target : this.rate + (target - this.rate) * 0.04;

    if (s.moment !== 'party' && s.moment !== 'siren' && s.moment !== 'frozen') return;
    // The last five seconds of the siren belong to the lone piano.
    if (s.moment === 'siren' && s.countdown <= 5) return;
    if (this.next < now) this.next = now + 0.02;
    while (this.next < now + AHEAD) {
      this.book(this.next, s);
      this.next += STEP / this.rate;
      this.step = (this.step + 1) % 128;
    }
  }

  stop(): void {
    this.moment = 'off';
    this.silence();
    this.level.gain.value = 0;
  }

  dispose(): void {
    this.stop();
    this.filter.disconnect();
    this.duckGain.disconnect();
    this.level.disconnect();
  }

  private book(at: number, s: MusicState): void {
    const beat = this.step % 16;
    const bar = Math.floor(this.step / 16);
    const b = bar % 4;
    const left = s.moment === 'siren' ? s.countdown : 99;
    // Everything stretches and sinks as it slows.
    const long = 1 / this.rate;
    const low = Math.sqrt(this.rate);

    if (left > 15 && beat % 2 === 0) this.hit(at, beat % 4 === 2 ? 0.045 : 0.025, 7500 * low, 0.04 * long, 'highpass');
    if (left > 12) {
      if (beat === 0 || beat === 8 || (beat === 10 && bar % 2 === 1)) this.note(at, 120 * low, 40 * low, 0.16 * long, 0.22, 'sine');
      if (beat === 4 || beat === 12) this.hit(at, 0.11, 1900 * low, 0.12 * long, 'bandpass');
    }
    if (left > 9 && beat % 2 === 0) {
      const n = BASS[b] + (beat % 4 === 2 ? 12 : 0);
      this.note(at, hz(n) * low, hz(n) * low, STEP * 1.7 * long, 0.075, 'sawtooth');
    }
    if (left > 7 && (beat === 6 || beat === 14)) {
      for (const n of CHORDS[b]) this.note(at, hz(n + 12) * low, hz(n + 12) * low, STEP * 2 * long, 0.022, 'square');
    }
    // The piano: the tune, and an octave up the second time round.
    const i = beat === 0 ? 0 : beat === 6 ? 1 : beat === 10 ? 2 : -1;
    if (i >= 0) this.piano(at, TUNE[b * 3 + i] + (bar % 8 >= 4 && left > 7 ? 12 : 0), low, long, 0.085);
  }

  private piano(at: number, n: number, low: number, long: number, gain: number): void {
    this.note(at, hz(n) * low, hz(n) * low * 0.998, 0.9 * long, gain, 'triangle');
    this.note(at, hz(n) * 2 * low, hz(n) * 2 * low * 0.997, 0.4 * long, gain * 0.3, 'sine');
  }

  /** Full speed again: a run up the tune that lands on its last chord with the blast. */
  private ending(now: number): void {
    const run = [64, 69, 72, 76, 74, 72, 74, 76, 79, 76, 79, 81, 83, 84, 86, 88];
    const land = 2.9;
    run.forEach((n, i) => {
      const at = now + land - (run.length - i) * STEP;
      this.piano(at, n, 1, 1, 0.07 + i * 0.004);
      this.hit(at, 0.02 + i * 0.004, 1900, 0.06, 'bandpass');
    });
    for (const n of [45, 57, 64, 69, 73, 76, 81]) this.note(now + land, hz(n), hz(n), 2.2, n < 57 ? 0.14 : 0.055, n < 57 ? 'sawtooth' : 'triangle');
    this.note(now + land, 130, 38, 0.5, 0.3, 'sine');
    this.hit(now + land, 0.14, 4000, 1.4, 'highpass');
  }

  private note(at: number, from: number, to: number, long: number, gain: number, type: OscillatorType): void {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + long);
    this.shape(osc, osc, at, long, gain);
  }

  private hit(at: number, gain: number, freq: number, long: number, type: BiquadFilterType): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    src.connect(f);
    this.shape(src, f, at, long, gain);
  }

  private shape(src: AudioScheduledSourceNode, tail: AudioNode, at: number, long: number, gain: number): void {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.03, long / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, at + long);
    tail.connect(g).connect(this.filter);
    this.live.add(src);
    src.onended = () => {
      this.live.delete(src);
      src.disconnect();
      if (tail !== src) tail.disconnect();
      g.disconnect();
    };
    src.start(at);
    src.stop(at + long + 0.02);
  }

  private silence(): void {
    for (const s of this.live) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.live.clear();
  }
}
