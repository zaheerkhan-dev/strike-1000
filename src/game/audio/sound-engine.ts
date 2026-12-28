/**
 * Procedural WebAudio synth — no samples, no external files.
 * AK punch, M4 crack (+ suppressed thwip), MP5 snap, Deagle pop,
 * AWP thunder + bolt cycle, reload clicks, stone footsteps, landing thud,
 * headshot dink, kill chime, hurt thud, weapon draw, round horn,
 * plus stereo-panned distance-attenuated spatial voices for enemy audio.
 */
import { Music, TUNE, type MusicState } from './music';

export class SoundEngine {
  private music: Music | null = null;
  private musicVolume = 0.5;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private worldBus: GainNode | null = null;
  private deafFilter: BiquadFilterNode | null = null;
  private tinnitusOsc1: OscillatorNode | null = null;
  private tinnitusOsc2: OscillatorNode | null = null;
  private tinnitusGain: GainNode | null = null;
  private tinnitusGain2: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceSource: AudioBufferSourceNode | null = null;
  private ambienceLfo: OscillatorNode | null = null;
  private lastShotAtMs = 0;
  private lastFootAtMs = 0;
  private lastChipAtMs = 0;
  private activeVoices = 0;
  private volume = 0.6;
  private muted = false;
  private started = false;
  private deafCutoffNow = 22000;
  /** Long story sounds that a restart has to cut short. */
  private storyVoices = new Set<{ stop: () => void; siren: boolean }>();

  init(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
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
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8;
    comp.knee.value = 12;
    comp.ratio.value = 10;
    comp.attack.value = 0.003;
    comp.release.value = 0.12;
    master.connect(comp).connect(ctx.destination);
    this.master = master;
    this.compressor = comp;

    // Acoustic trauma low-pass bus: normally wide open (22 kHz); slammed down on M84 flash stun!
    const deafFilter = ctx.createBiquadFilter();
    deafFilter.type = 'lowpass';
    deafFilter.frequency.value = 22000;
    deafFilter.Q.value = 0.72;
    deafFilter.connect(master);
    this.deafFilter = deafFilter;

    const worldBus = ctx.createGain();
    worldBus.gain.value = 1.0;
    worldBus.connect(deafFilter);
    this.worldBus = worldBus;

    // 2 s of white noise, reused by every noise voice
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
    this.music = new Music(ctx, deafFilter, buf);
    this.music.setVolume(this.musicVolume);
    this.started = true;
    this.startAmbience();
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => {});
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx && !this.muted) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  setMusicVolume(v: number): void {
    this.musicVolume = v;
    this.music?.setVolume(v);
  }

  /** Call every frame on the mansion map. */
  musicUpdate(state: MusicState): void {
    this.music?.update(state);
  }

  stopMusic(): void {
    this.music?.stop();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
  }

  /* ------------------------------------------------------------- voices */
  private connectOut(node: AudioNode, pan = 0): AudioNode | null {
    const ctx = this.ctx;
    const dest = this.worldBus ?? this.master;
    if (!ctx || !dest) return null;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(p).connect(dest);
      return p;
    }
    node.connect(dest);
    return null;
  }

  private noiseVoice(
    dur: number,
    freq: number,
    q: number,
    gain: number,
    type: BiquadFilterType = 'bandpass',
    rate = 1,
    pan = 0,
    delay = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noise || gain <= 0.0005) return;
    // Soft cap for distant/quiet spatial voices, hard cap for all voices to avoid mobile AudioContext underruns
    const cap = pan !== 0 && gain < 0.2 ? 32 : 46;
    if (this.activeVoices >= cap) return;
    this.activeVoices++;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = rate;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = Math.max(80, Math.min(14000, freq));
    filter.Q.value = q;
    const g = ctx.createGain();
    const now = ctx.currentTime + delay;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter).connect(g);
    const panner = this.connectOut(g, pan);
    src.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      src.disconnect();
      filter.disconnect();
      g.disconnect();
      panner?.disconnect();
    };
    src.start(now, Math.random() * 1.5);
    src.stop(now + dur + 0.05);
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
    if (!ctx || ctx.state !== 'running' || !this.master || gain <= 0.0005) return;
    const cap = pan !== 0 && gain < 0.2 ? 32 : 46;
    if (this.activeVoices >= cap) return;
    this.activeVoices++;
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
    const panner = this.connectOut(g, pan);
    osc.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      osc.disconnect();
      g.disconnect();
      panner?.disconnect();
    };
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
    this.music?.duck(gainScale * 1.3);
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
    const gain = this.atten(dist, weapon === 5 ? 11 : 7.5, maxDist) * 0.72;
    if (gain <= 0.015) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (nowMs - this.lastShotAtMs < 24 && dist > 8) return;
    this.lastShotAtMs = nowMs;
    const freqScale = Math.max(0.48, 1 - (dist / maxDist) * 0.45);
    this.shot(weapon, silenced, gain, pan, freqScale);
  }

  bolt(): void {
    this.noiseVoice(0.04, 3200, 3, 0.16, 'bandpass', 1.2, 0, 0);
    this.tone(420, 180, 0.05, 0.12, 'square', 0.16);
    this.noiseVoice(0.05, 2400, 3, 0.18, 'bandpass', 1.1, 0, 0.24);
    this.tone(300, 140, 0.05, 0.14, 'square', 0.3);
  }

  reload(): void {
    this.noiseVoice(0.05, 1800, 2.5, 0.16, 'bandpass', 1, 0, 0);
    this.tone(220, 120, 0.06, 0.1, 'square', 0.22);
    this.noiseVoice(0.06, 1200, 2, 0.18, 'bandpass', 0.9, 0, 0.46);
    this.tone(340, 160, 0.05, 0.12, 'square', 0.5);
  }

  weaponDraw(): void {
    this.noiseVoice(0.045, 2200, 2.4, 0.1, 'bandpass', 1.15);
    this.tone(260, 410, 0.045, 0.055, 'triangle', 0.02);
  }

  empty(): void {
    this.noiseVoice(0.03, 2600, 4, 0.14, 'bandpass', 1.3);
  }

  /** Metallic thread twist when attaching or removing the M4A1 suppressor. */
  suppressorToggle(attached: boolean): void {
    this.noiseVoice(0.09, attached ? 1450 : 1950, 2.8, 0.11, 'bandpass', attached ? 0.9 : 1.15);
    this.tone(attached ? 420 : 620, attached ? 280 : 410, 0.06, 0.07, 'triangle', 0.03);
  }

  /** Crisp magazine/ammo refill click when crossing a weapon pad. */
  ammoPickup(): void {
    this.noiseVoice(0.055, 2100, 2.2, 0.12, 'bandpass', 1.1);
    this.tone(520, 760, 0.065, 0.08, 'triangle', 0.02);
  }

  /** Dull clack when the muzzle is jammed against a wall. */
  muzzleBlocked(): void {
    this.noiseVoice(0.04, 520, 2.2, 0.16, 'bandpass', 0.85);
    this.tone(190, 120, 0.05, 0.09, 'triangle');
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

  killConfirm(headshot: boolean, heavy = false): void {
    if (headshot) {
      this.tone(1480, 1980, 0.08, 0.1, 'triangle', 0.03);
      this.tone(2220, 2640, 0.11, 0.08, 'sine', 0.07);
    } else {
      this.tone(980, 1320, 0.075, 0.085, 'triangle', 0.025);
    }
    if (heavy) {
      // Deep sub-bass kinetic thump on AWM / high-caliber kills so the stopping power lands physically.
      this.tone(112, 36, 0.21, 0.24, 'triangle', 0.008);
      this.noiseVoice(0.11, 460, 0.85, 0.2, 'lowpass', 0.85, 0, 0.005);
    }
  }

  /** Spatialized heavy-caliber ballistic impact thud (AWM / .50 AE body strike). */
  heavyImpact(dist: number, pan: number, isKill: boolean): void {
    const gain = this.atten(dist, 9.0, 38) * (isKill ? 0.95 : 0.62);
    if (gain <= 0.015) return;
    this.tone(105, 38, 0.18, 0.24 * gain, 'triangle', 0, pan);
    this.noiseVoice(0.12, 680, 0.9, 0.22 * gain, 'lowpass', 0.88, pan);
    if (isKill) {
      // Secondary body-slam thud ~0.48 s later when the thrown torso impacts the stone floor
      this.tone(78, 32, 0.14, 0.14 * gain, 'triangle', 0.48, pan);
      this.noiseVoice(0.1, 310, 0.9, 0.12 * gain, 'lowpass', 0.8, pan, 0.48);
    }
  }

  hurt(): void {
    this.tone(145, 62, 0.11, 0.22, 'triangle');
    this.noiseVoice(0.07, 620, 1.0, 0.16, 'lowpass', 0.9);
  }

  footstep(gainScale = 1, pan = 0): void {
    if (gainScale <= 0.01) return;
    this.music?.duck(gainScale * 0.6);
    this.noiseVoice(0.055, 320 + Math.random() * 140, 1.1, 0.11 * gainScale, 'lowpass', 0.85, pan);
    this.noiseVoice(0.03, 1400, 2, 0.045 * gainScale, 'bandpass', 1, pan);
  }

  /** A running step in knee-deep water. */
  splash(gainScale = 1, pan = 0): void {
    if (gainScale <= 0.01) return;
    this.noiseVoice(0.2, 900 + Math.random() * 500, 0.8, 0.13 * gainScale, 'bandpass', 0.9, pan);
    this.noiseVoice(0.12, 2600, 0.9, 0.05 * gainScale, 'bandpass', 1.1, pan, 0.03);
  }

  footstepAt(dist: number, pan: number, wet = false): void {
    const gain = this.atten(dist, 4.5, 18) * 1.15;
    if (gain <= 0.02) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (nowMs - this.lastFootAtMs < 35 && dist > 6) return;
    this.lastFootAtMs = nowMs;
    if (wet) this.splash(gain * 1.5, pan);
    else this.footstep(gain, pan);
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
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (nowMs - this.lastChipAtMs < 28 && dist > 5) return;
    this.lastChipAtMs = nowMs;
    this.noiseVoice(0.055, 2100 + Math.random() * 650, 1.8, 0.14 * gain, 'bandpass', 1.1, pan);
    this.tone(310 + Math.random() * 80, 140, 0.045, 0.08 * gain, 'triangle', 0, pan);
  }

  /** Bright steel clink when a round strikes a rifle lying on the arena floor. */
  metalHit(dist: number, pan: number): void {
    const gain = this.atten(dist, 6.5, 28) * 0.62;
    if (gain <= 0.015) return;
    this.tone(1480 + Math.random() * 260, 980, 0.11, 0.11 * gain, 'triangle', 0, pan);
    this.tone(2340 + Math.random() * 320, 1760, 0.075, 0.07 * gain, 'sine', 0.004, pan);
    this.noiseVoice(0.045, 3400, 2.6, 0.09 * gain, 'bandpass', 1.3, pan);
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
    this.noiseVoice(0.08, 1250, 1.5, 0.12 * gain, 'bandpass', 0.95, pan, 0.28);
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

  /* ----------------------------------------------------------- grenades */

  /* --------------------------------------------- things only the mansion has */

  /** Hands on a ledge, a grunt of cloth, boots landing on top. */
  climb(): void {
    this.noiseVoice(0.09, 700, 1, 0.13, 'lowpass', 0.8);
    this.noiseVoice(0.22, 1700, 0.8, 0.06, 'bandpass', 1, 0, 0.08);
    this.tone(105, 55, 0.09, 0.12, 'triangle', 0.38);
  }

  slide(): void {
    this.noiseVoice(0.55, 1300, 0.6, 0.16, 'bandpass', 0.75);
    this.noiseVoice(0.3, 420, 0.7, 0.12, 'lowpass', 0.7);
  }

  /** Into or out of deep water; `big` for a dive. */
  plunge(big: boolean, dist = 0, pan = 0): void {
    const g = this.atten(dist, 6, 26) * (big ? 1 : 0.5);
    this.noiseVoice(0.5, 700, 0.6, 0.34 * g, 'lowpass', 0.8, pan);
    this.noiseVoice(0.8, 2300, 0.7, 0.16 * g, 'bandpass', 1, pan, 0.06);
    if (big) this.tone(150, 45, 0.3, 0.24 * g, 'sine', 0, pan);
  }

  gasp(): void {
    this.noiseVoice(0.42, 1900, 1.4, 0.16, 'bandpass', 0.9);
  }

  glassBreak(dist: number, pan: number): void {
    const g = this.atten(dist, 8, 34);
    if (g <= 0.015) return;
    this.noiseVoice(0.12, 5200, 0.8, 0.34 * g, 'highpass', 1.2, pan);
    for (let i = 0; i < 5; i++) this.tone(2600 + Math.random() * 2800, 2000, 0.07 + Math.random() * 0.1, 0.05 * g, 'triangle', 0.04 + i * 0.05 + Math.random() * 0.04, pan);
  }

  door(kicked: boolean, dist: number, pan: number): void {
    const g = this.atten(dist, kicked ? 7 : 2.5, kicked ? 26 : 9);
    if (g <= 0.015) return;
    if (kicked) {
      this.tone(120, 48, 0.16, 0.42 * g, 'triangle', 0, pan);
      this.noiseVoice(0.16, 900, 0.8, 0.36 * g, 'bandpass', 0.9, pan);
    } else {
      this.tone(230, 310, 0.34, 0.035 * g, 'sawtooth', 0.05, pan);
      this.noiseVoice(0.05, 1800, 2, 0.1 * g, 'bandpass', 1, pan);
    }
  }

  /** A clock tick: the Stopwatch, and the warning for camping. */
  clockTick(gain = 1, pan = 0): void {
    this.tone(2100, 1700, 0.03, 0.1 * gain, 'square', 0, pan);
    this.noiseVoice(0.02, 4200, 2, 0.08 * gain, 'bandpass', 1.2, pan);
  }

  boltFire(dist: number, pan: number): void {
    const g = this.atten(dist, 9, 40);
    if (g <= 0.015) return;
    this.tone(620, 1900, 0.09, 0.2 * g, 'triangle', 0, pan);
    this.tone(90, 60, 0.12, 0.2 * g, 'sine', 0, pan);
    // It stops dead: the note bends down to nothing.
    this.tone(1900, 180, 0.4, 0.09 * g, 'sine', 0.09, pan);
  }

  boltRelease(dist: number, pan: number): void {
    const g = this.atten(dist, 12, 46);
    if (g <= 0.015) return;
    this.tone(160, 2400, 0.12, 0.26 * g, 'sawtooth', 0, pan);
    this.noiseVoice(0.25, 2600, 0.8, 0.24 * g, 'bandpass', 1.3, pan, 0.05);
  }

  firework(dist: number, pan: number, burst: boolean): void {
    const g = this.atten(dist, 22, 90);
    if (g <= 0.01) return;
    if (burst) {
      this.tone(90, 34, 0.32, 0.36 * g, 'sine', 0, pan);
      this.noiseVoice(0.7, 3200, 0.6, 0.18 * g, 'highpass', 1, pan, 0.08);
    } else {
      this.tone(700, 2300, 0.55, 0.06 * g, 'sine', 0, pan);
      this.noiseVoice(0.4, 2400, 1, 0.1 * g, 'bandpass', 1.1, pan);
    }
  }

  carAlarm(dist: number, pan: number, high: boolean): void {
    const g = this.atten(dist, 12, 50);
    if (g <= 0.015) return;
    this.tone(high ? 880 : 620, high ? 880 : 620, 0.24, 0.13 * g, 'square', 0, pan);
  }

  gasHiss(dist: number, pan: number): void {
    const g = this.atten(dist, 8, 30);
    this.noiseVoice(1, 6200, 0.7, 0.3 * g, 'highpass', 1.2, pan);
  }

  mist(dist: number, pan: number): void {
    const g = this.atten(dist, 9, 34);
    this.noiseVoice(0.9, 4200, 0.5, 0.09 * g, 'bandpass', 1, pan);
  }

  chandelier(dist: number, pan: number): void {
    const g = this.atten(dist, 12, 46);
    this.tone(105, 38, 0.4, 0.5 * g, 'triangle', 0, pan);
    this.glassBreak(dist * 0.6, pan);
    for (let i = 0; i < 6; i++) this.tone(3100 + Math.random() * 1800, 2600, 0.2, 0.05 * g, 'sine', 0.1 + i * 0.09, pan);
  }

  powerCut(back: boolean): void {
    if (back) this.tone(60, 120, 0.5, 0.14, 'sawtooth');
    else this.tone(140, 28, 0.9, 0.2, 'sawtooth');
  }

  zip(dist: number, pan: number): void {
    const g = this.atten(dist, 8, 34);
    this.noiseVoice(0.32, 3300, 3, 0.16 * g, 'bandpass', 1.2, pan);
    this.tone(900, 980, 0.3, 0.05 * g, 'sawtooth', 0, pan);
  }

  /** Pigeons going up all at once. */
  flutter(dist: number, pan: number): void {
    const g = this.atten(dist, 10, 40);
    if (g <= 0.015) return;
    for (let i = 0; i < 12; i++) this.noiseVoice(0.06, 1400 + Math.random() * 900, 1.2, 0.17 * g, 'bandpass', 1, pan, i * 0.055);
  }

  /** Glass hanging in the air, brushed past. */
  chime(dist: number, pan: number): void {
    const g = this.atten(dist, 8, 30);
    const f = 1900 + Math.floor(Math.random() * 6) * 260;
    this.tone(f, f * 0.995, 0.7, 0.05 * g, 'sine', 0, pan);
    this.tone(f * 1.5, f * 1.49, 0.45, 0.025 * g, 'sine', 0.03, pan);
  }

  /** A mic left on throws a shot back, late and thin. */
  micEcho(dist: number, pan: number): void {
    const g = this.atten(dist, 7, 30);
    if (g <= 0.015) return;
    for (let i = 0; i < 3; i++) this.noiseVoice(0.12, 1800, 1.6, (0.26 * g) / (i + 1), 'bandpass', 1, pan, i * 0.24);
    this.tone(2700, 2700, 0.5, 0.012 * g, 'sine', 0.1, pan);
  }

  /** A billiard ball, or a globe set spinning. */
  clack(dist: number, pan: number): void {
    const g = this.atten(dist, 5, 22);
    if (g <= 0.015) return;
    this.tone(1500, 900, 0.05, 0.16 * g, 'triangle', 0, pan);
  }

  /** A dare finished. */
  reward(): void {
    this.tone(660, 660, 0.12, 0.12, 'triangle');
    this.tone(880, 880, 0.12, 0.12, 'triangle', 0.09);
    this.tone(1320, 1320, 0.26, 0.12, 'triangle', 0.18);
  }

  /** Crisp metallic cotter-pin slide & ring tug when priming a grenade. */
  pinPull(): void {
    this.tone(1950, 2850, 0.045, 0.08, 'triangle', 0);
    this.noiseVoice(0.055, 4200, 3.2, 0.075, 'bandpass', 1.25);
    this.tone(3400, 2900, 0.06, 0.065, 'sine', 0.055);
  }

  /** Spring-loaded safety spoon ping + metallic flutter on grenade release. */
  spoonPing(): void {
    this.tone(2450, 1980, 0.09, 0.09, 'sine', 0);
    this.tone(4120, 3650, 0.07, 0.055, 'triangle', 0.008);
    this.noiseVoice(0.04, 5200, 2.4, 0.06, 'highpass', 1.2);
  }

  /** Arm swing whoosh when releasing an overhand throw or underhand lob. */
  grenadeThrow(underhand: boolean): void {
    this.noiseVoice(underhand ? 0.11 : 0.16, underhand ? 520 : 780, 1.1, underhand ? 0.09 : 0.14, 'bandpass', 0.9);
    this.spoonPing();
  }

  /** Tactical metal-rack chime when picking up a floor grenade. */
  grenadePickup(): void {
    this.tone(540, 740, 0.07, 0.08, 'triangle', 0);
    this.tone(1180, 1480, 0.09, 0.07, 'sine', 0.055);
    this.noiseVoice(0.045, 3100, 2.5, 0.05, 'bandpass', 1.1);
  }

  /** Distance-attenuated metallic canister bounce off stone/brick floors & walls. */
  grenadeBounce(kind: 'he' | 'flash' | 'smoke', dist: number, pan: number, speed: number): void {
    const velScale = Math.min(1, Math.max(0.2, speed / 9.0));
    const gain = this.atten(dist, 5.5, 24) * 0.65 * velScale;
    if (gain <= 0.015) return;
    const baseFreq = kind === 'he' ? 680 : kind === 'flash' ? 1120 : 540;
    const jitter = 0.92 + Math.random() * 0.16;
    this.tone(baseFreq * jitter, baseFreq * 0.72 * jitter, 0.085, 0.13 * gain, 'triangle', 0, pan);
    this.tone(baseFreq * 2.15 * jitter, baseFreq * 1.8 * jitter, 0.065, 0.075 * gain, 'sine', 0.004, pan);
    this.noiseVoice(0.05, 2600, 2.0, 0.11 * gain, 'bandpass', 1.05, pan);
  }

  /** Multi-layer sub-bass thump + concussive blast crack + stone debris rain for M67 HE. */
  heExplode(dist: number, pan: number): void {
    const gain = this.atten(dist, 12.0, 46);
    if (gain <= 0.01) return;
    // Sub-bass pressure wave punch
    this.tone(118, 28, 0.58, 0.56 * gain, 'sine', 0, pan);
    this.tone(185, 42, 0.36, 0.34 * gain, 'triangle', 0.005, pan);
    // Supersonic initial crack + low cavern detonation roar
    this.noiseVoice(0.14, 2400, 0.7, 0.52 * gain, 'bandpass', 1.0, pan);
    this.noiseVoice(0.85, 360, 0.55, 0.55 * gain, 'lowpass', 0.72, pan);
    this.noiseVoice(1.25, 190, 0.45, 0.36 * gain, 'lowpass', 0.55, pan);
    // Shrapnel & stone grit rain ~0.28-0.65 s after blast
    this.noiseVoice(0.28, 3200, 1.3, 0.15 * gain, 'bandpass', 1.15, pan, 0.26);
    this.tone(240, 110, 0.09, 0.1 * gain, 'triangle', 0.28, pan);
    this.tone(310, 145, 0.08, 0.08 * gain, 'triangle', 0.44, pan);
  }

  /** Blinding supersonic magnesium crack of an M84 Stun / Flashbang in world space. */
  flashBang(dist: number, pan: number): void {
    const gain = this.atten(dist, 11.0, 42);
    if (gain <= 0.01) return;
    this.tone(195, 52, 0.22, 0.42 * gain, 'triangle', 0, pan);
    this.noiseVoice(0.12, 3400, 0.65, 0.58 * gain, 'highpass', 1.15, pan);
    this.noiseVoice(0.42, 950, 0.7, 0.38 * gain, 'bandpass', 0.9, pan);
    this.tone(2800, 1200, 0.16, 0.18 * gain, 'sine', 0, pan);
  }

  /**
   * Acoustic trauma on player stun: slams the global world low-pass filter down
   * to underwater muffling (~400 Hz) while playing a bypass-routed dual-harmonic
   * tinnitus ear-ring that smoothly fades as hearing opens back to 22 kHz.
   */
  flashStun(strength: number, duration: number): void {
    const s = Math.max(0, Math.min(1, strength));
    if (s < 0.08) return;
    const dur = Math.max(0.7, duration);
    const minCut = Math.round(350 + (1 - s) * 2400);
    this.deafCutoffNow = minCut;

    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.deafFilter) return;

    const now = ctx.currentTime;
    const df = this.deafFilter.frequency;
    if (typeof df.cancelAndHoldAtTime === 'function') {
      df.cancelAndHoldAtTime(now);
    } else {
      df.cancelScheduledValues(now);
      df.setValueAtTime(Math.max(200, df.value), now);
    }
    const startCut = Math.max(200, Math.min(df.value, minCut));
    df.exponentialRampToValueAtTime(startCut, now + 0.015);
    // Hold full muffling longer before organically opening hearing back up
    const hold = dur * 0.38;
    df.setValueAtTime(startCut, now + hold);
    df.exponentialRampToValueAtTime(22000, now + dur);

    // Replace any previous tinnitus oscillator cleanly
    this.stopTinnitusNodes();

    const tGain = ctx.createGain();
    const peakGain = 0.045 + s * 0.145;
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.exponentialRampToValueAtTime(peakGain, now + 0.035);
    tGain.gain.setValueAtTime(peakGain, now + hold);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.98);
    // Bypass deafFilter directly to master so tinnitus stays piercing while the world is muffled!
    tGain.connect(this.master);

    // Primary ear-ring + subtle beating high harmonic for eerie realism
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(3860, now);
    osc1.frequency.linearRampToValueAtTime(3690, now + dur);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(7712, now);
    osc2.frequency.linearRampToValueAtTime(7390, now + dur);

    const g2 = ctx.createGain();
    g2.gain.value = 0.22;

    osc1.connect(tGain);
    osc2.connect(g2).connect(tGain);
    osc1.onended = () => {
      osc1.disconnect();
      osc2.disconnect();
      g2.disconnect();
      tGain.disconnect();
      if (this.tinnitusOsc1 === osc1) {
        this.tinnitusOsc1 = null;
        this.tinnitusOsc2 = null;
        this.tinnitusGain = null;
        this.tinnitusGain2 = null;
      }
    };
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.05);
    osc2.stop(now + dur + 0.05);

    this.tinnitusOsc1 = osc1;
    this.tinnitusOsc2 = osc2;
    this.tinnitusGain = tGain;
    this.tinnitusGain2 = g2;
  }

  /** Restore wide-open hearing immediately (on death, respawn, round reset). */
  clearFlashStun(): void {
    this.deafCutoffNow = 22000;
    this.stopTinnitusNodes();
    if (this.ctx && this.deafFilter) {
      const now = this.ctx.currentTime;
      const df = this.deafFilter.frequency;
      if (typeof df.cancelAndHoldAtTime === 'function') {
        df.cancelAndHoldAtTime(now);
      } else {
        df.cancelScheduledValues(now);
        df.setValueAtTime(Math.max(200, df.value), now);
      }
      if (this.ctx.state === 'running') {
        df.exponentialRampToValueAtTime(22000, now + 0.02);
      } else {
        df.value = 22000;
        df.setValueAtTime(22000, now);
      }
    }
  }

  /** Expose current low-pass cutoff (Hz) for diagnostics & verification. */
  getDeafCutoff(): number {
    if (this.deafFilter) return this.deafFilter.frequency.value;
    return this.deafCutoffNow;
  }

  private stopTinnitusNodes(): void {
    const osc1 = this.tinnitusOsc1;
    const osc2 = this.tinnitusOsc2;
    const tGain = this.tinnitusGain;
    const g2 = this.tinnitusGain2;
    this.tinnitusOsc1 = null;
    this.tinnitusOsc2 = null;
    this.tinnitusGain = null;
    this.tinnitusGain2 = null;
    if (!osc1 && !osc2 && !tGain && !g2) return;

    const ctx = this.ctx;
    if (ctx && ctx.state === 'running' && tGain && osc1) {
      const now = ctx.currentTime;
      if (typeof tGain.gain.cancelAndHoldAtTime === 'function') {
        tGain.gain.cancelAndHoldAtTime(now);
      } else {
        tGain.gain.cancelScheduledValues(now);
        tGain.gain.setValueAtTime(Math.max(0.0001, tGain.gain.value), now);
      }
      tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.015);
      try { osc1.stop(now + 0.02); } catch { /* already stopped */ }
      try { osc2?.stop(now + 0.02); } catch { /* already stopped */ }
      return;
    }

    try { osc1?.stop(); } catch { /* already stopped */ }
    try { osc2?.stop(); } catch { /* already stopped */ }
    osc1?.disconnect();
    osc2?.disconnect();
    g2?.disconnect();
    tGain?.disconnect();
  }

  /** Initial ignition pop + sustained pressurized vent hiss of an M18 Smoke canister. */
  smokePop(dist: number, pan: number): void {
    const gain = this.atten(dist, 9.0, 32);
    if (gain <= 0.015) return;
    // Ignition cap pop
    this.tone(240, 88, 0.11, 0.22 * gain, 'triangle', 0, pan);
    this.noiseVoice(0.16, 1600, 1.1, 0.24 * gain, 'bandpass', 1.0, pan);
    // Pressurized 6-port vent hiss billowing out
    this.noiseVoice(1.85, 2900, 0.9, 0.22 * gain, 'bandpass', 0.95, pan);
    this.noiseVoice(2.3, 1150, 0.7, 0.16 * gain, 'lowpass', 0.85, pan);
  }

  /* --------------------------------------------------------------- bomb */
  /**
   * One long shaped voice: an oscillator, or the noise loop when `type` is
   * 'noise' (then `pitch` moves the filter). Points are [seconds, value].
   */
  private storyVoice(
    type: OscillatorType | 'noise',
    pitch: [number, number][],
    level: [number, number][],
    lowpass = 4000,
    siren = false,
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.noise) return;
    const now = ctx.currentTime;
    const end = now + level[level.length - 1][0];
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = lowpass;
    let src: OscillatorNode | AudioBufferSourceNode;
    let bend: AudioParam;
    if (type === 'noise') {
      src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      bend = f.frequency;
    } else {
      src = ctx.createOscillator();
      src.type = type;
      bend = src.frequency;
    }
    const shape = (param: AudioParam, points: [number, number][]): void => {
      param.setValueAtTime(points[0][1], now + points[0][0]);
      for (const [t, v] of points) param.linearRampToValueAtTime(v, now + t);
    };
    shape(bend, pitch);
    shape(g.gain, level);
    src.connect(f).connect(g);
    this.connectOut(g);
    const voice = {
      siren,
      stop: (): void => {
        g.gain.cancelScheduledValues(ctx.currentTime);
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
        src.stop(ctx.currentTime + 0.6);
      },
    };
    src.onended = () => {
      this.storyVoices.delete(voice);
      src.disconnect();
      f.disconnect();
      g.disconnect();
    };
    this.storyVoices.add(voice);
    src.start(now);
    src.stop(end + 0.05);
  }

  /** Air-raid siren: slow rise and fall for as long as the plane needs. */
  siren(): void {
    const wail: [number, number][] = [];
    for (let i = 0; i <= 5; i++) wail.push([i * 3.4, 250], [i * 3.4 + 1.7, 560]);
    for (const detune of [1, 1.012]) {
      this.storyVoice('sawtooth', wail.map(([t, v]): [number, number] => [t, v * detune]), [[0, 0], [1.4, 0.06], [18, 0.06], [20, 0]], 1100, true);
    }
  }

  stopSiren(): void {
    for (const v of this.storyVoices) if (v.siren) v.stop();
  }

  /** Four engines coming in from the sea, loudest four seconds from now. */
  planePass(rate: number): void {
    const t = (s: number): number => s / rate;
    for (const base of [58, 61.5]) {
      this.storyVoice('sawtooth', [[0, base * 1.16], [t(3.4), base * 1.14], [t(4.6), base * 0.88], [t(10), base * 0.84]], [[0, 0], [t(2.5), 0.05], [t(4), 0.2], [t(5.5), 0.08], [t(10), 0]], 420);
    }
    this.storyVoice('noise', [[0, 260], [t(4), 900], [t(5.4), 380], [t(10), 200]], [[0, 0], [t(2.8), 0.05], [t(4), 0.3], [t(5.4), 0.08], [t(10), 0]]);
  }

  /** The chute snaps open, then a thin falling note until the flash. */
  bombDrop(seconds: number): void {
    this.noiseVoice(0.35, 700, 0.6, 0.2, 'lowpass', 0.8, 0, 0.7);
    this.storyVoice('sine', [[0, 1250], [seconds, 420]], [[0, 0], [1.5, 0.018], [seconds - 0.2, 0.045], [seconds, 0]]);
  }

  /** The piano in the ballroom plays by itself for the last five seconds. */
  lastPiano(rate: number): void {
    TUNE.forEach((n, i) => {
      const hz = 440 * Math.pow(2, (n - 69) / 12);
      const at = (i * 0.38) / rate;
      this.tone(hz, hz * 0.998, 1.5, 0.12, 'triangle', at);
      this.tone(hz * 2, hz * 1.996, 0.7, 0.035, 'sine', at);
    });
  }

  nuke(): void {
    this.stopStory();
    this.tone(90, 22, 2.6, 0.75, 'sine');
    this.tone(150, 30, 1.2, 0.5, 'triangle');
    this.noiseVoice(0.4, 2600, 0.5, 0.6, 'lowpass');
    this.storyVoice('noise', [[0, 2400], [0.5, 700], [1.96, 160]], [[0, 0.75], [0.4, 0.6], [1.94, 0.42], [2, 0]]);
  }

  /** Everything cuts to one clock tick, then a thin hum. */
  timeStops(): void {
    this.stopStory();
    this.tick(1);
    this.storyVoice('sine', [[0, 61], [9, 58]], [[0, 0], [0.8, 0.07], [6, 0.05], [9, 0]]);
    this.storyVoice('sine', [[0, 1244], [7, 1240]], [[0, 0], [1.2, 0.012], [7, 0]]);
  }

  private tick(gain: number, delay = 0): void {
    this.tone(2100, 900, 0.05, 0.3 * gain, 'square', delay);
    this.noiseVoice(0.03, 5200, 1.4, 0.24 * gain, 'bandpass', 1, 0, delay);
    this.tone(320, 160, 0.12, 0.16 * gain, 'triangle', delay);
  }

  /** Three seconds of ticks that come faster and louder. */
  slipWarning(): void {
    [0, 1, 1.75, 2.25, 2.6, 2.82].forEach((t, i) => this.tick(0.5 + i * 0.1, t));
    this.storyVoice('sawtooth', [[0, 44], [3, 82]], [[0, 0], [2.9, 0.13], [3, 0]], 320);
  }

  /** Half a second of the blast at full speed, then a hard stop. */
  timeSlips(): void {
    this.tone(110, 34, 0.9, 0.55, 'sine');
    this.storyVoice('noise', [[0, 500], [0.45, 2200]], [[0, 0.1], [0.42, 0.6], [0.5, 0]]);
    this.noiseVoice(0.7, 380, 0.5, 0.5, 'lowpass', 0.7, 0, 0.48);
    this.tick(1, 0.52);
  }

  /** The rest of the explosion, all at once. */
  finale(): void {
    this.stopStory();
    this.tick(1);
    this.tone(70, 24, 3.8, 0.6, 'sine', 0.1);
    this.storyVoice('noise', [[0, 200], [3, 1500], [4.6, 90]], [[0, 0], [0.2, 0.2], [3.1, 0.75], [4.6, 0]]);
  }

  /** Cut every long story sound. */
  stopStory(): void {
    for (const v of this.storyVoices) v.stop();
  }

  /* ------------------------------------------------------------ ambience */
  private startAmbience(): void {
    const ctx = this.ctx;
    const dest = this.worldBus ?? this.master;
    if (!ctx || !dest || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    lp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0.035;
    // Gate node downstream of LFO modulation so pausing silences ambience to true 0.0!
    const lfoAmp = ctx.createGain();
    lfoAmp.gain.value = 1.0;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.35;
    lfo.connect(lfoGain).connect(lfoAmp.gain);
    src.connect(lp).connect(lfoAmp).connect(g).connect(dest);
    src.start();
    lfo.start();
    this.ambienceSource = src;
    this.ambienceLfo = lfo;
    this.ambienceGain = g;
  }

  setAmbience(on: boolean): void {
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(on ? 0.035 : 0.0, this.ctx.currentTime, 0.25);
    }
  }

  dispose(): void {
    this.music?.dispose();
    this.music = null;
    this.stopTinnitusNodes();
    try {
      this.ambienceSource?.stop();
    } catch {
      /* already stopped */
    }
    try {
      this.ambienceLfo?.stop();
    } catch {
      /* already stopped */
    }
    this.ambienceSource?.disconnect();
    this.ambienceLfo?.disconnect();
    this.ambienceGain?.disconnect();
    this.ambienceSource = null;
    this.ambienceLfo = null;
    this.ambienceGain = null;
    this.worldBus?.disconnect();
    this.deafFilter?.disconnect();
    this.compressor?.disconnect();
    this.worldBus = null;
    this.deafFilter = null;
    this.compressor = null;
    if (this.ctx) {
      if (this.ctx.state !== 'closed') void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.master = null;
    this.noise = null;
    this.started = false;
  }
}
