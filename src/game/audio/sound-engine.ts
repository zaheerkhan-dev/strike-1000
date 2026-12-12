/**
 * Procedural WebAudio synth — no samples, no external files.
 * AK punch, M4 crack (+ suppressed thwip), MP5 snap, Deagle pop,
 * AWP thunder + bolt cycle, reload clicks, stone footsteps,
 * headshot dink, hit tick, zoom click, subterranean torch crackle.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceSource: AudioBufferSourceNode | null = null;
  private volume = 0.6;
  private muted = false;
  private started = false;

  init(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    master.connect(ctx.destination);
    this.master = master;

    // 2 s of white noise, reused by every noise voice
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
    this.started = true;
    this.startAmbience();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master && !this.muted) this.master.gain.value = v;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  /* ------------------------------------------------------------- voices */
  private noiseVoice(
    dur: number,
    freq: number,
    q: number,
    gain: number,
    type: BiquadFilterType = 'bandpass',
    rate = 1,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = rate;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(now, Math.random() * 1.5, dur + 0.05);
    src.stop(now + dur + 0.06);
  }

  private tone(
    freq: number,
    endFreq: number,
    dur: number,
    gain: number,
    type: OscillatorType = 'sine',
    delay = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    const g = ctx.createGain();
    const now = ctx.currentTime + delay;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  /* ------------------------------------------------------------- weapons */
  shot(weapon: number, silenced = false): void {
    if (!this.ctx) return;
    switch (weapon) {
      case 1: // AK — hard punch + bright crack
        this.noiseVoice(0.16, 1500, 0.8, 0.55, 'bandpass', 1);
        this.noiseVoice(0.1, 420, 0.6, 0.5, 'lowpass', 1);
        this.tone(150, 55, 0.13, 0.42, 'triangle');
        break;
      case 2: // M4 — sharper, tighter
        if (silenced) {
          this.noiseVoice(0.075, 950, 2.4, 0.2, 'bandpass', 0.8);
          this.tone(230, 120, 0.05, 0.1, 'sine');
        } else {
          this.noiseVoice(0.12, 2100, 0.9, 0.45, 'bandpass', 1.05);
          this.tone(190, 70, 0.09, 0.3, 'triangle');
        }
        break;
      case 3: // MP5 — snappy
        this.noiseVoice(0.075, 2400, 1.2, 0.32, 'bandpass', 1.15);
        this.tone(260, 110, 0.06, 0.2, 'square');
        break;
      case 4: // Deagle — sharp pop
        this.noiseVoice(0.18, 1200, 0.7, 0.5, 'bandpass', 0.95);
        this.tone(120, 45, 0.16, 0.45, 'sawtooth');
        break;
      case 5: // AWP — thunder
        this.noiseVoice(0.42, 700, 0.5, 0.7, 'lowpass', 0.9);
        this.noiseVoice(0.2, 2600, 0.9, 0.45, 'bandpass', 0.85);
        this.tone(90, 32, 0.36, 0.55, 'triangle');
        this.tone(58, 26, 0.5, 0.35, 'sine', 0.02);
        break;
      default:
        this.noiseVoice(0.12, 1600, 1, 0.4);
    }
  }

  bolt(): void {
    this.noiseVoice(0.04, 3200, 3, 0.16, 'bandpass', 1.2);
    this.tone(420, 180, 0.05, 0.12, 'square', 0.16);
    this.noiseVoice(0.05, 2400, 3, 0.18, 'bandpass', 1.1);
    this.tone(300, 140, 0.05, 0.14, 'square', 0.3);
  }

  reload(): void {
    this.noiseVoice(0.05, 1800, 2.5, 0.16, 'bandpass', 1);
    this.tone(220, 120, 0.06, 0.1, 'square', 0.22);
    this.noiseVoice(0.06, 1200, 2, 0.18, 'bandpass', 0.9);
    this.tone(340, 160, 0.05, 0.12, 'square', 0.5);
  }

  empty(): void {
    this.noiseVoice(0.03, 2600, 4, 0.14, 'bandpass', 1.3);
  }

  zoom(): void {
    this.noiseVoice(0.03, 4200, 5, 0.1, 'bandpass', 1.4);
    this.tone(880, 620, 0.04, 0.05, 'sine');
  }

  hit(): void {
    this.tone(1350, 900, 0.035, 0.14, 'square');
    this.noiseVoice(0.03, 3000, 3, 0.1, 'bandpass', 1.2);
  }

  headshot(): void {
    this.tone(2100, 1500, 0.09, 0.16, 'sine');
    this.tone(3100, 2400, 0.07, 0.1, 'sine', 0.01);
    this.noiseVoice(0.05, 4200, 6, 0.14, 'bandpass', 1.3);
  }

  footstep(): void {
    this.noiseVoice(0.055, 320 + Math.random() * 140, 1.1, 0.1, 'lowpass', 0.85);
    this.noiseVoice(0.03, 1400, 2, 0.04, 'bandpass', 1);
  }

  crackle(): void {
    this.noiseVoice(0.02 + Math.random() * 0.03, 2600 + Math.random() * 2400, 3, 0.02, 'bandpass', 1.4);
  }

  death(): void {
    this.tone(180, 60, 0.4, 0.16, 'triangle');
    this.noiseVoice(0.3, 500, 0.8, 0.14, 'lowpass', 0.9);
  }

  /* ------------------------------------------------------------ ambience */
  private startAmbience(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    lp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0.035;
    // slow breathing LFO so the cavern feels alive
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.014;
    lfo.connect(lfoGain).connect(g.gain);
    src.connect(lp).connect(g).connect(this.master);
    src.start();
    lfo.start();
    this.ambienceSource = src;
    this.ambienceGain = g;
  }

  setAmbience(on: boolean): void {
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(on ? 0.035 : 0.0, this.ctx.currentTime, 0.3);
    }
  }

  dispose(): void {
    try {
      this.ambienceSource?.stop();
    } catch {
      /* already stopped */
    }
    this.ambienceSource = null;
    this.ambienceGain = null;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.master = null;
    this.noise = null;
    this.started = false;
  }
}
