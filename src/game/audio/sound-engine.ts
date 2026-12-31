/**
 * Everything you hear. What things sound like is in `foley.ts` (made once,
 * played from memory); this decides when, how loud, and from where. The bomb's
 * long story sounds and the few interface notes are still shaped live.
 */
import type { Direction, stepPath } from './footfalls';
import { Foley, type Play, type Sound, type Footing } from './foley';
import { EngineVoice, type EngineState } from './engine-voice';
import { FireVoice, type FireState } from './fire-voice';
import { Music, TUNE, type MusicState } from './music';
import { PlaneVoice, type PlaneState } from './plane-voice';

const GUNS: Record<number, [Sound, number]> = { 1: ['ak', 0.78], 2: ['m4', 0.7], 3: ['mp5', 0.55], 4: ['deagle', 0.8], 5: ['awp', 0.98], 6: ['shotgun', 0.96] };

export class SoundEngine {
  private music: Music | null = null;
  private foley: Foley | null = null;
  private motor: EngineVoice | null = null;
  private cargo: PlaneVoice | null = null;
  private blaze: FireVoice | null = null;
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
  private rain: AudioBufferSourceNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private sheltered = false;
  private left = false;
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
    this.foley = new Foley(ctx, worldBus);
    this.music = new Music(ctx, deafFilter, buf);
    this.music.setVolume(this.musicVolume);
    this.started = true;
    this.startAmbience();
  }

  /** Make the sounds ahead of time, `ms` at a go. Returns how far along it is, 1 when done. */
  prepare(ms: number): number {
    if (!this.started) {
      this.init();
      this.suspend();
    }
    return this.foley?.prepare(ms) ?? 1;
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

  private play(name: Sound, gain: number, pan = 0, how?: Play): void {
    this.foley?.play(name, gain, pan, how);
  }

  /** A sound out in the world: quieter, duller and more echo the further off it is. */
  private from(name: Sound, gain: number, dist: number, pan: number, near: number, reach: number, how: Play = {}): void {
    const g = this.atten(dist, near, reach) * gain;
    if (g > 0.008) this.play(name, g, pan, { far: Math.min(1, dist / (reach * 1.15)), room: 0.22 + (dist / reach) * 0.4, ...how });
  }

  /* ------------------------------------------------------------- weapons */
  shot(weapon: number, silenced = false, gainScale = 1, pan = 0, far = 0): void {
    if (!this.ctx || gainScale <= 0.01 || weapon === 7) return;
    this.music?.duck(gainScale * 1.3);
    const [name, gain] = (silenced ? ['quiet', 0.42] : GUNS[weapon] ?? GUNS[2]) as [Sound, number];
    this.play(name, gain * gainScale, pan, {
      far: Math.min(1, far * 1.35),
      room: (this.sheltered ? 0.32 : 0.14) + far * 0.34,
      rate: silenced ? (weapon === 3 ? 1.14 : 0.94) : 1,
    });
  }

  /** Spatialized gunshot from another combatant (distance rolloff + stereo pan + air dulling). */
  shotAt(weapon: number, silenced: boolean, dist: number, pan: number): void {
    const maxDist = weapon === 5 ? 110 : silenced ? 26 : 85;
    const gain = this.atten(dist, weapon === 5 ? 16 : 11, maxDist) * 0.8;
    if (gain <= 0.015) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (nowMs - this.lastShotAtMs < 24 && dist > 8) return;
    this.lastShotAtMs = nowMs;
    this.shot(weapon, silenced, gain, pan, Math.min(1, dist / maxDist));
  }

  bolt(): void {
    this.play('bolt', 0.4);
  }

  /** The shotgun's pump, on its way back or home again. */
  pump(home: boolean): void {
    this.play(home ? 'pumpHome' : 'pumpBack', 0.46);
  }

  /** Somebody else working theirs, right after the shot. */
  pumpAt(dist: number, pan: number): void {
    this.from('pumpBack', 0.4, dist, pan, 6, 26, { delay: 0.22 });
    this.from('pumpHome', 0.4, dist, pan, 6, 26, { delay: 0.42 });
  }

  shellIn(): void {
    this.play('shellIn', 0.42);
  }

  reloadAction(action: 'reach' | 'release' | 'pouch' | 'seat' | 'grip', weapon: number): void {
    const rate = weapon === 5 ? 0.81 : weapon === 4 || weapon === 3 ? 1.16 : 1;
    if (action === 'reach') this.play('cloth', 0.095, -0.14, { room: 0 });
    if (action === 'release') this.play('handle', 0.32, -0.08, { rate });
    if (action === 'pouch') this.play('cloth', 0.18, -0.22, { rate: 0.74, room: 0 });
    if (action === 'seat') {
      this.play('magSeat', 0.44, -0.06, { rate });
    }
    if (action === 'grip') this.play('handle', 0.22, 0.07, { rate: rate * 1.15 });
  }

  weaponDraw(): void {
    this.play('handle', 0.3);
  }

  knifeDraw(): void {
    this.play('knifeDraw', 0.24);
  }

  knifeSwing(stab: boolean): void {
    this.play('knifeSwing', stab ? 0.36 : 0.3, 0, { rate: stab ? 0.8 : 1, delay: stab ? 0.12 : 0.02, room: 0.06 });
  }

  knifeHit(stab: boolean): void {
    this.play('knifeHit', stab ? 0.6 : 0.48, 0, { rate: stab ? 0.86 : 1, room: 0.05 });
  }

  /** The blade stopped by something: a clink, or a rustle when it is only leaves. */
  knifeWall(hard: boolean): void {
    if (hard) this.play('knifeWall', 0.36);
    else this.play('cloth', 0.26);
  }

  empty(): void {
    this.play('click', 0.3);
  }

  /** Metallic thread twist when attaching or removing the M4A1 suppressor. */
  suppressorToggle(attached: boolean): void {
    this.play('twist', 0.3, 0, { rate: attached ? 0.9 : 1.1 });
  }

  /** Crisp magazine/ammo refill click when crossing a weapon pad. */
  ammoPickup(): void {
    this.play('reload', 0.26, 0, { rate: 1.25 });
  }

  /** Dull clack when the muzzle is jammed against a wall. */
  muzzleBlocked(): void {
    this.play('click', 0.28, 0, { rate: 0.6 });
  }

  zoom(): void {
    this.play('click', 0.14, 0, { rate: 1.3 });
  }

  hit(): void {
    this.play('flesh', 0.42, 0, { room: 0 });
  }

  headshot(): void {
    this.play('helmet', 0.36, 0, { room: 0.1 });
  }

  killConfirm(headshot: boolean, heavy = false): void {
    this.play('thud', heavy ? 0.6 : 0.34, 0, { rate: heavy ? 0.75 : 1.15, room: 0 });
    this.play('helmet', headshot ? 0.26 : 0.1, 0, { rate: headshot ? 1.35 : 0.8, delay: 0.05, room: 0.1 });
  }

  /** Spatialized heavy-caliber ballistic impact thud (AWM / .50 AE body strike). */
  heavyImpact(dist: number, pan: number, isKill: boolean): void {
    this.from('flesh', isKill ? 0.6 : 0.4, dist, pan, 9, 38, { rate: 0.75 });
    if (isKill) this.from('body', 0.34, dist, pan, 9, 38, { delay: 0.2 });
  }

  hurt(): void {
    this.play('flesh', 0.45, 0, { rate: 0.8, room: 0 });
    this.play('breath', 0.11, 0, { delay: 0.045, rate: 1.24, room: 0 });
  }

  private contact(surface: Footing, direction: Direction, gain: number, pan: number, how: Play): void {
    const climbing = direction === 'up';
    const descending = direction === 'down';
    const rate = (how.rate ?? 1) * (climbing ? 1.09 : descending ? 0.92 : 1);
    const room = (how.room ?? 0) + (surface === 'stepStair' ? 0.12 : 0);
    this.play(surface, gain * (climbing ? 0.85 : 1), pan, { ...how, rate, room });
    if (surface === 'stepWet') return;
    if (climbing) this.play('toeBrush', gain * 0.36, pan, { ...how, rate, delay: 0.035 });
    if (descending) this.play('heel', gain * 0.72, pan, { ...how, rate });
  }

  footstep(surface: Footing, gain: number, speed: number, direction: Direction): void {
    this.left = !this.left;
    const side = this.left ? -1 : 1;
    const rate = 0.88 + Math.min(1, speed / 7) * 0.18 + side * 0.018;
    const level = gain * (surface === 'stepWet' ? 0.24 : 0.21) * (0.89 + Math.random() * 0.2);
    this.contact(surface, direction, level, side * 0.105, { rate, room: this.sheltered ? 0.25 : 0.065 });
    this.play('cloth', gain * 0.031, side * 0.16, { rate, delay: 0.045, room: 0 });
  }

  footstepAt(path: ReturnType<typeof stepPath>, surface: Footing, direction: Direction): void {
    const { dist, pan, far } = path;
    const gain = this.atten(dist, 4.5, 18) * 1.15 * path.gain;
    if (gain <= 0.02) return;
    const nowMs = performance.now();
    if (nowMs - this.lastFootAtMs < 35 && dist > 6) return;
    this.lastFootAtMs = nowMs;
    const level = surface === 'stepWet' ? 0.36 : surface === 'stepGrass' ? 0.16 : 0.23;
    const how = { far, room: 0.12 + dist * 0.012 };
    this.contact(surface, direction, gain * level, pan, how);
    if (path.overhead) this.play('overhead', gain * 0.16, pan, how);
  }

  land(intensity: number, surface: Footing): void {
    const g = Math.max(0.2, Math.min(1, intensity));
    this.play('thud', 0.31 * g, 0, { room: 0.1 });
    this.play(surface, 0.27 * g, -0.09, { rate: 0.88 });
    this.play(surface, 0.16 * g, 0.09, { rate: 0.94, delay: 0.035 + Math.random() * 0.035 });
  }

  crackle(): void {
    this.play('crackle', 0.05, (Math.random() - 0.5) * 0.4, { rate: 0.7 + Math.random() * 0.7 });
  }

  /** Spatialized cast-iron clang + basket shatter + fire whoosh + floor bounce clatter. */
  brazierDestroy(dist: number, pan: number): void {
    this.from('iron', 0.6, dist, pan, 8, 40);
    this.from('crumble', 0.3, dist, pan, 8, 40);
  }

  /** Subtle crisp sandstone chip when a bullet weakens an intact stone wall slab. */
  stoneChip(dist: number, pan: number): void {
    const gain = this.atten(dist, 6.5, 28) * 0.52;
    if (gain <= 0.015) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (nowMs - this.lastChipAtMs < 28 && dist > 5) return;
    this.lastChipAtMs = nowMs;
    this.from('chip', 0.34, dist, pan, 6.5, 30);
  }

  /** Bright steel clink when a round strikes a rifle lying on the arena floor. */
  metalHit(dist: number, pan: number): void {
    this.from('metal', 0.36, dist, pan, 6.5, 30);
  }

  /** Heavy sandstone fracture + tumbling broken stone rubble clatter onto arena floor. */
  stoneBreak(dist: number, pan: number): void {
    this.from('crumble', 0.65, dist, pan, 8.5, 42);
  }

  death(gainScale = 1, pan = 0): void {
    this.play('body', 0.42 * gainScale, pan);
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
    this.play('cloth', 0.3);
    this.play('stepStone', 0.3, 0, { delay: 0.36 });
  }

  slide(): void {
    this.play('slide', 0.34);
  }

  /** Into or out of deep water; `big` for a dive. */
  plunge(big: boolean, dist = 0, pan = 0): void {
    this.from('plunge', big ? 0.75 : 0.36, dist, pan, 6, 30, { rate: big ? 0.85 : 1.15 });
  }

  gasp(): void {
    this.play('breath', 0.36);
  }

  balloonPop(dist: number, pan: number): void {
    this.from('pop', 0.75, dist, pan, 9, 55, { rate: 0.9 + Math.random() * 0.25 });
  }

  stringSnap(dist: number, pan: number): void {
    this.from('click', 0.3, dist, pan, 4, 18, { rate: 1.8 });
  }

  /* ------------------------------------------------------- supply drop */
  /** The plane overhead; null once it is gone. Call every step while it flies. */
  cargoPlane(state: PlaneState | null): void {
    if (!state) {
      this.cargo?.stop();
      this.cargo = null;
      return;
    }
    if (!this.cargo && this.ctx && this.worldBus && this.noise) this.cargo = new PlaneVoice(this.ctx, this.worldBus, this.noise);
    this.cargo?.update(state);
  }

  chuteOpen(dist: number, pan: number): void {
    this.from('chute', 0.9, dist, pan, 26, 130);
  }

  chuteHit(dist: number, pan: number): void {
    this.from('cloth', 0.5, dist, pan, 16, 70, { rate: 1.5 });
  }

  /** It folds up and the air goes out of it. */
  chuteTear(dist: number, pan: number): void {
    this.from('rope', 0.6, dist, pan, 18, 80, { rate: 0.8 });
    this.from('cloth', 0.8, dist, pan, 18, 80, { rate: 0.7, delay: 0.05 });
  }

  /** `k` 0..1: set down, or dropped. */
  crateLand(k: number, dist: number, pan: number): void {
    this.from('crateThud', 0.6 + k * 0.4, dist, pan, 11, 65, { rate: 1.1 - k * 0.25 });
  }

  crateOpen(dist: number, pan: number): void {
    this.from('crateLid', 0.65, dist, pan, 6, 28);
  }

  crateBreak(dist: number, pan: number): void {
    this.from('crateBreak', 0.95, dist, pan, 11, 60);
  }

  glassBreak(dist: number, pan: number): void {
    this.from('glass', 0.62, dist, pan, 8, 42);
  }

  /** `open`: handle, then hinges. `kick`: the boot landing. `shut`: back into its frame. */
  door(how: 'open' | 'kick' | 'swing' | 'shut', dist: number, pan: number): void {
    if (how === 'kick') this.from('kick', 1, dist, pan, 8, 38);
    else if (how === 'open') this.from('latch', 0.5, dist, pan, 3.5, 14);
    else if (how === 'swing') this.from('hinge', 0.16, dist, pan, 3.5, 14);
    else this.from('shut', 0.55, dist, pan, 4, 16);
  }

  /* --------------------------------------------------------------- cars */
  carDoor(open: boolean, dist: number, pan: number): void {
    this.from('carOpen', 0.5, dist, pan, 5, 22);
    this.from('carShut', 0.6, dist, pan, 5, 24, { delay: open ? 0.52 : 0.34 });
  }

  carStart(delay: number): void {
    this.play('carStart', 0.42, 0, { delay });
  }

  /** `k` 0..1: a scrape or a proper crash. */
  carCrunch(k: number, dist: number, pan: number): void {
    this.from('crunch', 0.25 + k * 0.65, dist, pan, 9, 48, { rate: 1.25 - k * 0.45 });
    if (k > 0.6) this.from('glass', 0.3, dist, pan, 8, 36, { delay: 0.04 });
  }

  carThump(k: number, dist: number, pan: number): void {
    this.from('bump', 0.4 + k * 0.5, dist, pan, 8, 34);
  }

  /** The engine you are sitting behind; null switches it off. Call every step while driving. */
  carEngine(state: EngineState | null): void {
    if (!state) {
      this.motor?.stop();
      this.motor = null;
      return;
    }
    if (!this.motor && this.ctx && this.worldBus && this.noise) this.motor = new EngineVoice(this.ctx, this.worldBus, this.noise);
    this.motor?.update(state);
  }

  /** A clock tick: the Stopwatch, and the warning for camping. */
  clockTick(gain = 1, pan = 0): void {
    this.play('tock', 0.3 * gain, pan);
  }

  boltFire(dist: number, pan: number): void {
    this.from('crossbow', 0.6, dist, pan, 9, 40);
  }

  boltRelease(dist: number, pan: number): void {
    this.from('crossbow', 0.7, dist, pan, 12, 46, { rate: 1.3 });
    this.from('whoosh', 0.6, dist, pan, 12, 46, { rate: 1.6 });
  }

  firework(dist: number, pan: number, burst: boolean): void {
    this.from(burst ? 'shell' : 'rocket', burst ? 0.7 : 0.25, dist, pan, 24, 130, { delay: burst ? 0.65 : 0 });
  }

  gasHiss(dist: number, pan: number): void {
    this.from('gas', 0.7, dist, pan, 8, 36);
  }

  mist(dist: number, pan: number): void {
    this.from('spray', 0.26, dist, pan, 9, 34);
  }

  chandelier(dist: number, pan: number): void {
    this.from('iron', 0.6, dist, pan, 12, 50, { rate: 0.8 });
    this.from('glass', 0.8, dist, pan, 12, 50, { rate: 0.9 });
    this.from('glass', 0.4, dist, pan, 12, 50, { rate: 1.2, delay: 0.3 });
  }

  powerCut(back: boolean): void {
    this.play('kick', 0.3, 0, { rate: 0.7 });
    this.tone(back ? 48 : 100, back ? 100 : 26, back ? 0.5 : 0.9, 0.12, 'sine');
  }

  zip(dist: number, pan: number): void {
    this.from('rope', 0.32, dist, pan, 8, 34);
  }

  /** Pigeons going up all at once. */
  flutter(dist: number, pan: number): void {
    this.from('wings', 0.5, dist, pan, 10, 45);
  }

  birdHit(dist: number, pan: number): void {
    this.from('birdHit', 0.55, dist, pan, 12, 60);
    this.from('wings', 0.3, dist, pan, 10, 45, { rate: 1.2, delay: 0.05 });
  }

  birdLands(dist: number, pan: number): void {
    this.from('birdLands', 0.4, dist, pan, 7, 30);
  }

  /** Glass hanging in the air, brushed past. */
  chime(dist: number, pan: number): void {
    this.from('chime', 0.26, dist, pan, 8, 30);
  }

  /** A mic left on throws a shot back, late and thin. */
  micEcho(dist: number, pan: number): void {
    for (let i = 0; i < 3; i++) this.from('bang', 0.22 / (i + 1), dist, pan, 7, 34, { delay: 0.12 + i * 0.24, rate: 1.3, room: 0.6 });
  }

  /** A billiard ball, or a globe set spinning. */
  clack(dist: number, pan: number): void {
    this.from('ball', 0.45, dist, pan, 5, 24);
  }

  /** A dare finished. */
  reward(): void {
    this.tone(660, 660, 0.12, 0.12, 'triangle');
    this.tone(880, 880, 0.12, 0.12, 'triangle', 0.09);
    this.tone(1320, 1320, 0.26, 0.12, 'triangle', 0.18);
  }

  /** Crisp metallic cotter-pin slide & ring tug when priming a grenade. */
  pinPull(): void {
    this.play('pin', 0.34);
  }

  /** Spring-loaded safety spoon ping + metallic flutter on grenade release. */
  spoonPing(): void {
    this.play('spoon', 0.3);
  }

  /** Arm swing whoosh when releasing an overhand throw or underhand lob. */
  grenadeThrow(underhand: boolean): void {
    this.play('whoosh', underhand ? 0.24 : 0.38, 0, { rate: underhand ? 0.85 : 1.05 });
    this.spoonPing();
  }

  /** Tactical metal-rack chime when picking up a floor grenade. */
  grenadePickup(): void {
    this.play('can', 0.3);
    this.play('handle', 0.22, 0, { delay: 0.05 });
  }

  /** Distance-attenuated metallic canister bounce off stone/brick floors & walls. */
  grenadeBounce(kind: 'he' | 'flash' | 'smoke' | 'fire', dist: number, pan: number, speed: number): void {
    if (kind === 'fire') {
      this.from('ball', 0.4, dist, pan, 5, 24, { rate: 0.8 });
      return;
    }
    const velScale = Math.min(1, Math.max(0.2, speed / 9.0));
    this.from('can', 0.5 * velScale, dist, pan, 5.5, 26, { rate: kind === 'he' ? 0.85 : kind === 'flash' ? 1.2 : 0.7 });
  }

  /** A lighter struck and a rag catching. */
  lightRag(): void {
    this.play('click', 0.3, 0, { rate: 1.4 });
    this.play('crackle', 0.16, 0, { delay: 0.09 });
    this.play('whoosh', 0.12, 0, { delay: 0.1, rate: 1.3 });
  }

  bottleThrow(underhand: boolean): void {
    this.play('whoosh', underhand ? 0.24 : 0.38, 0, { rate: underhand ? 0.8 : 0.95 });
  }

  bottleSmash(dist: number, pan: number): void {
    this.from('smash', 0.75, dist, pan, 9, 48);
  }

  fireCatch(dist: number, pan: number): void {
    this.from('whoomp', 0.85, dist, pan, 11, 60, { delay: 0.03 });
  }

  fireOut(dist: number, pan: number): void {
    this.from('quench', 0.5, dist, pan, 8, 34);
  }

  /** The nearest fire on the ground; null when there is none. Call every step while one burns. */
  fireLoop(state: FireState | null): void {
    if (!state) {
      this.blaze?.stop();
      this.blaze = null;
      return;
    }
    if (!this.blaze && this.ctx && this.worldBus) this.blaze = new FireVoice(this.ctx, this.worldBus);
    this.blaze?.update(this.atten(state.dist, 5, 32) * 0.42 * state.level, state.dist / 32, state.pan);
  }

  /** Multi-layer sub-bass thump + concussive blast crack + stone debris rain for M67 HE. */
  heExplode(dist: number, pan: number): void {
    this.from('blast', 1.1, dist, pan, 18, 130);
    if (dist < 16) this.play('bigBlast', 0.5 * (1 - dist / 16), pan, { room: 0.1 });
  }

  /** Blinding supersonic magnesium crack of an M84 Stun / Flashbang in world space. */
  flashBang(dist: number, pan: number): void {
    this.from('bang', 0.95, dist, pan, 13, 70);
  }

  /**
   * Acoustic trauma on player stun: slams the global world low-pass filter down
   * to underwater muffling (~400 Hz) while playing a bypass-routed dual-tone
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
    // Let the initial crack through before the pressure wave muffles the room.
    df.setValueAtTime(Math.max(200, df.value), now + 0.018);
    df.exponentialRampToValueAtTime(startCut, now + 0.044);
    this.noiseVoice(0.75, 270, 0.6, s * 0.32, 'lowpass', 1, 0, 0.03);
    // Hold full muffling longer before organically opening hearing back up
    const hold = dur * 0.38;
    df.setValueAtTime(startCut, now + hold);
    df.exponentialRampToValueAtTime(22000, now + dur);

    // Replace any previous tinnitus oscillator cleanly
    this.stopTinnitusNodes();

    const tGain = ctx.createGain();
    const peakGain = 0.004 + s * 0.018;
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.exponentialRampToValueAtTime(peakGain, now + 0.035);
    tGain.gain.setValueAtTime(peakGain * 0.48, now + hold);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.98);
    // Bypass deafFilter directly to master so the soft ring remains audible through the low-pass.
    tGain.connect(this.master);

    // Primary ear-ring + subtle beating detuned layer for eerie realism
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(3860, now);
    osc1.frequency.linearRampToValueAtTime(3690, now + dur);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(3866, now);
    osc2.frequency.linearRampToValueAtTime(3693, now + dur);

    const g2 = ctx.createGain();
    g2.gain.value = 0.14;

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
    this.from('vent', 0.5, dist, pan, 9, 36);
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
    this.play('cloth', 0.6, 0, { rate: 0.6, delay: 0.7, room: 0.6 });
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
    this.play('bigBlast', 1.3, 0, { rate: 0.55, room: 0.5 });
    this.tone(74, 22, 2.6, 0.7, 'sine');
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
    this.play('tock', 0.75 * gain, 0, { rate: 0.8, delay, room: 0.5 });
  }

  /** Three seconds of ticks that come faster and louder. */
  slipWarning(): void {
    [0, 1, 1.75, 2.25, 2.6, 2.82].forEach((t, i) => this.tick(0.5 + i * 0.1, t));
    this.storyVoice('sawtooth', [[0, 44], [3, 82]], [[0, 0], [2.9, 0.13], [3, 0]], 320);
  }

  /** Half a second of the blast at full speed, then a hard stop. */
  timeSlips(): void {
    this.play('bigBlast', 0.8, 0, { rate: 0.8 });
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
  setSheltered(covered: boolean): void {
    if (covered === this.sheltered) return;
    this.sheltered = covered;
    if (this.rainFilter && this.ctx) {
      this.rainFilter.frequency.setTargetAtTime(covered ? 950 : 14500, this.ctx.currentTime, 0.18);
    }
  }

  async startRain(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || this.rain || !this.ambienceGain) return;
    try {
      const response = await fetch('/audio/rain.mp3');
      if (!response.ok) return;
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (this.ctx !== ctx || this.rain || !this.ambienceGain) return;
      // Crossfade the last second into the opening, then loop past that opening.
      const fade = buffer.sampleRate;
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < fade; i++) {
          const angle = i / fade * Math.PI / 2;
          const j = data.length - fade + i;
          data[j] = data[j] * Math.cos(angle) + data[i] * Math.sin(angle);
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.loopStart = 1;
      src.loopEnd = buffer.duration;
      const filter = ctx.createBiquadFilter();
      filter.frequency.value = this.sheltered ? 950 : 14500;
      filter.Q.value = 0;
      const level = ctx.createGain();
      level.gain.value = 0;
      level.gain.setTargetAtTime(6, ctx.currentTime, 0.6);
      src.connect(filter).connect(level).connect(this.ambienceGain);
      src.start();
      this.rain = src;
      this.rainFilter = filter;
    } catch { /* Keep the wind bed if the rain file is unavailable. */ }
  }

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
    this.fireLoop(null);
    this.foley?.dispose();
    this.foley = null;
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
    this.rain?.stop();
    this.rain?.disconnect();
    this.rainFilter?.disconnect();
    this.rain = null;
    this.rainFilter = null;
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
