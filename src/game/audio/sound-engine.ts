/**
 * Procedural WebAudio synth — no samples, no external files.
 * AK punch, M4 crack (+ suppressed thwip), MP5 snap, Deagle pop,
 * AWP thunder + bolt cycle, reload clicks, stone footsteps, landing thud,
 * headshot dink, kill chime, hurt thud, weapon draw, round horn,
 * plus stereo-panned distance-attenuated spatial voices for enemy audio.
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
  private connectOut(node: AudioNode, pan = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(p).connect(this.master);
    } else {
      node.connect(this.master);
    }
  }

  private noiseVoice(
    dur: number,
    freq: number,
    q: number,
    gain: number,
    type: BiquadFilterType = 'bandpass',
    rate = 1,
    pan = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise || gain <= 0.0005) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = rate;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = Math.max(80, Math.min(14000, freq));
    filter.Q.value = q;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter).connect(g);
    this.connectOut(g, pan);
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
    pan = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || gain <= 0.0005) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    const g = ctx.createGain();
    const now = ctx.currentTime + delay;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    this.connectOut(g, pan);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  /** Smooth inverse-distance rolloff with subtle high-frequency air absorption. */
  private atten(dist: number, refDist: number, maxDist: number): number {
    if (dist >= maxDist) return 0;
    const raw = 1 / (1 + Math.pow(Math.max(0, dist) / refDist, 1.35));
    const edge = Math.max(0, 1 - Math.pow(dist / maxDist, 3));
    return raw * edge;
  }

  /* ------------------------------------------------------------- weapons */
  shot(weapon: number, silenced = false, gainScale = 1, pan = 0, freqScale = 1): void {
    if (!this.ctx || gainScale <= 0.01) return;
    const g = gainScale;
    const f = freqScale;
    switch (weapon) {
      case 1: // AK — hard punch + bright crack
        this.noiseVoice(0.16, 1500 * f, 0.8, 0.55 * g, 'bandpass', 1, pan);
        this.noiseVoice(0.1, 420 * f, 0.6, 0.5 * g, 'lowpass', 1, pan);
        this.tone(150, 55, 0.13, 0.42 * g, 'triangle', 0, pan);
        break;
      case 2: // M4 — sharper, tighter
        if (silenced) {
          this.noiseVoice(0.075, 950 * f, 2.4, 0.2 * g, 'bandpass', 0.8, pan);
          this.tone(230, 120, 0.05, 0.1 * g, 'sine', 0, pan);
        } else {
          this.noiseVoice(0.12, 2100 * f, 0.9, 0.45 * g, 'bandpass', 1.05, pan);
          this.tone(190, 70, 0.09, 0.3 * g, 'triangle', 0, pan);
        }
        break;
      case 3: // MP5 — snappy
        this.noiseVoice(0.075, 2400 * f, 1.2, 0.32 * g, 'bandpass', 1.15, pan);
        this.tone(260, 110, 0.06, 0.2 * g, 'square', 0, pan);
        break;
      case 4: // Deagle — sharp pop
        this.noiseVoice(0.18, 1200 * f, 0.7, 0.5 * g, 'bandpass', 0.95, pan);
        this.tone(120, 45, 0.16, 0.45 * g, 'sawtooth', 0, pan);
        break;
      case 5: // AWP — thunder
        this.noiseVoice(0.42, 700 * f, 0.5, 0.7 * g, 'lowpass', 0.9, pan);
        this.noiseVoice(0.2, 2600 * f, 0.9, 0.45 * g, 'bandpass', 0.85, pan);
        this.tone(90, 32, 0.36, 0.55 * g, 'triangle', 0, pan);
        this.tone(58, 26, 0.5, 0.35 * g, 'sine', 0.02, pan);
        break;
      default:
        this.noiseVoice(0.12, 1600 * f, 1, 0.4 * g, 'bandpass', 1, pan);
    }
  }

  /** Spatialized gunshot from another combatant (distance rolloff + stereo pan + air dulling). */
  shotAt(weapon: number, silenced: boolean, dist: number, pan: number): void {
    const maxDist = weapon === 5 ? 48 : silenced ? 22 : 38;
    const gain = this.atten(dist, weapon === 5 ? 11 : 7.5, maxDist) * 0.78;
    if (gain <= 0.015) return;
    const freqScale = Math.max(0.48, 1 - (dist / maxDist) * 0.45);
    this.shot(weapon, silenced, gain, pan, freqScale);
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

  weaponDraw(): void {
    this.noiseVoice(0.045, 2200, 2.4, 0.1, 'bandpass', 1.15);
    this.tone(260, 410, 0.045, 0.055, 'triangle', 0.02);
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

  killConfirm(headshot: boolean): void {
    if (headshot) {
      this.tone(1480, 1980, 0.08, 0.1, 'triangle', 0.03);
      this.tone(2220, 2640, 0.11, 0.08, 'sine', 0.07);
    } else {
      this.tone(980, 1320, 0.075, 0.085, 'triangle', 0.025);
    }
  }

  hurt(): void {
    this.tone(145, 62, 0.11, 0.22, 'triangle');
    this.noiseVoice(0.07, 620, 1.0, 0.16, 'lowpass', 0.9);
  }

  footstep(gainScale = 1, pan = 0): void {
    if (gainScale <= 0.01) return;
    this.noiseVoice(0.055, 320 + Math.random() * 140, 1.1, 0.11 * gainScale, 'lowpass', 0.85, pan);
    this.noiseVoice(0.03, 1400, 2, 0.045 * gainScale, 'bandpass', 1, pan);
  }

  footstepAt(dist: number, pan: number): void {
    const gain = this.atten(dist, 4.5, 18) * 1.15;
    if (gain <= 0.02) return;
    this.footstep(gain, pan);
  }

  land(intensity: number): void {
    const g = Math.max(0.2, Math.min(1, intensity));
    this.tone(95, 42, 0.12, 0.18 * g, 'triangle');
    this.noiseVoice(0.08, 280, 0.9, 0.16 * g, 'lowpass', 0.8);
  }

  crackle(): void {
    this.noiseVoice(0.02 + Math.random() * 0.03, 2600 + Math.random() * 2400, 3, 0.02, 'bandpass', 1.4);
  }

  /** Spatialized cast-iron clang + basket shatter + fire whoosh + floor bounce clatter. */
  brazierDestroy(dist: number, pan: number): void {
    const gain = this.atten(dist, 8.0, 36) * 0.95;
    if (gain <= 0.015) return;
    // Sharp metallic iron ring + impact transient
    this.tone(740, 520, 0.22, 0.24 * gain, 'triangle', 0, pan);
    this.tone(1190, 960, 0.16, 0.15 * gain, 'sine', 0.005, pan);
    this.tone(1840, 1420, 0.11, 0.09 * gain, 'sine', 0.008, pan);
    // Woven wood/charcoal burst + extinguishing fire whoosh
    this.noiseVoice(0.18, 1650, 1.4, 0.26 * gain, 'bandpass', 1.05, pan);
    this.noiseVoice(0.34, 480, 0.7, 0.24 * gain, 'lowpass', 0.85, pan);
    // Delayed metallic bowl clatter when it hits the earthen floor (~0.36 s later)
    this.tone(420, 290, 0.14, 0.13 * gain, 'triangle', 0.36, pan);
    this.tone(680, 510, 0.10, 0.08 * gain, 'sine', 0.38, pan);
    this.tone(360, 260, 0.09, 0.06 * gain, 'triangle', 0.54, pan);
  }

  /** Subtle crisp sandstone chip when a bullet weakens an intact stone wall slab. */
  stoneChip(dist: number, pan: number): void {
    const gain = this.atten(dist, 6.5, 28) * 0.52;
    if (gain <= 0.015) return;
    this.noiseVoice(0.055, 2100 + Math.random() * 650, 1.8, 0.14 * gain, 'bandpass', 1.1, pan);
    this.tone(310 + Math.random() * 80, 140, 0.045, 0.08 * gain, 'triangle', 0, pan);
  }

  /** Heavy sandstone fracture + tumbling broken stone rubble clatter onto arena floor. */
  stoneBreak(dist: number, pan: number): void {
    const gain = this.atten(dist, 8.5, 36) * 0.95;
    if (gain <= 0.015) return;
    // Deep masonry crack + gritty sandstone crumble burst
    this.tone(135, 48, 0.16, 0.28 * gain, 'triangle', 0, pan);
    this.noiseVoice(0.20, 920, 0.9, 0.28 * gain, 'bandpass', 0.92, pan);
    this.noiseVoice(0.14, 2400, 1.6, 0.18 * gain, 'bandpass', 1.15, pan);
    // Delayed falling stone rubble hits on the arena floor
    this.tone(190, 95, 0.08, 0.11 * gain, 'triangle', 0.28, pan);
    this.noiseVoice(0.08, 1250, 1.5, 0.12 * gain, 'bandpass', 0.95, pan);
    this.tone(240, 130, 0.065, 0.08 * gain, 'triangle', 0.40, pan);
    this.tone(165, 90, 0.06, 0.055 * gain, 'triangle', 0.52, pan);
  }

  death(gainScale = 1, pan = 0): void {
    if (gainScale <= 0.015) return;
    this.tone(180, 60, 0.4, 0.16 * gainScale, 'triangle', 0, pan);
    this.noiseVoice(0.3, 500, 0.8, 0.14 * gainScale, 'lowpass', 0.9, pan);
  }

  deathAt(dist: number, pan: number): void {
    const gain = this.atten(dist, 6.5, 28) * 0.85;
    this.death(gain, pan);
  }

  roundBell(won: boolean): void {
    if (won) {
      this.tone(520, 660, 0.18, 0.11, 'triangle', 0);
      this.tone(660, 880, 0.24, 0.1, 'triangle', 0.12);
    } else {
      this.tone(420, 310, 0.24, 0.11, 'triangle', 0);
      this.tone(310, 220, 0.3, 0.1, 'triangle', 0.14);
    }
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
