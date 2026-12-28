/**
 * A car engine you sit in: one recorded-style loop of cylinders firing, sped
 * up with the revs, plus tyres and wind. Low and round on purpose; the pitch
 * never sings, so it cannot be mistaken for a siren.
 */
export interface EngineState {
  /** 0 idle .. 1 redline. */
  revs: number;
  /** How hard it is being pushed, 0..1. */
  load: number;
  slip: number;
  /** Share of top speed. */
  speed: number;
  /** 0 fine .. 1 dying: it misses beats. */
  hurt: number;
}

const FIRINGS = 16;
/** Seconds the loop lasts at playback rate 1. */
const LOOP = 0.32;

export class EngineVoice {
  private out: GainNode;
  private motor: AudioBufferSourceNode;
  private motorGain: GainNode;
  private tone: BiquadFilterNode;
  private tyres: AudioBufferSourceNode;
  private tyreGain: GainNode;
  private wind: AudioBufferSourceNode;
  private windGain: GainNode;
  private windTone: BiquadFilterNode;
  private stopped = false;

  constructor(private ctx: AudioContext, dest: AudioNode, noise: AudioBuffer) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(dest);

    const n = Math.floor(LOOP * ctx.sampleRate);
    const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buffer.getChannelData(0);
    // Every cylinder a little different, which is what makes it sound like an engine.
    const push = [1, 0.82, 0.95, 0.76, 1.04, 0.85, 0.92, 0.79];
    for (let f = 0; f < FIRINGS; f++) {
      const start = Math.floor((f / FIRINGS) * n);
      const k = push[f % push.length];
      let low = 0;
      for (let i = 0; i < n / 4; i++) {
        const t = i / ctx.sampleRate;
        low += (Math.random() * 2 - 1 - low) * 0.22;
        const thud = Math.sin(2 * Math.PI * 62 * t + 0.5) * Math.exp(-t * 62) + Math.sin(2 * Math.PI * 128 * t) * Math.exp(-t * 90) * 0.5;
        d[(start + i) % n] += (thud + low * Math.exp(-t * 120) * 0.9) * k;
      }
    }
    let peak = 0;
    for (const v of d) peak = Math.max(peak, Math.abs(v));
    for (let i = 0; i < n; i++) d[i] = Math.tanh((d[i] / (peak || 1)) * 1.6) * 0.8;

    const loop = (buf: AudioBuffer, rate: number): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start();
      return s;
    };
    const gain = (): GainNode => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.out);
      return g;
    };
    const filter = (type: BiquadFilterType, hz: number, q: number): BiquadFilterNode => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = hz;
      b.Q.value = q;
      return b;
    };
    this.motor = loop(buffer, 0.7);
    this.motorGain = gain();
    this.tone = filter('lowpass', 500, 0.5);
    this.motor.connect(this.tone).connect(this.motorGain);
    this.tyres = loop(noise, 0.8);
    this.tyreGain = gain();
    this.tyres.connect(filter('bandpass', 780, 1.1)).connect(this.tyreGain);
    this.wind = loop(noise, 0.5);
    this.windGain = gain();
    this.windTone = filter('lowpass', 300, 0.3);
    this.wind.connect(this.windTone).connect(this.windGain);
  }

  update(s: EngineState): void {
    if (this.stopped) return;
    const now = this.ctx.currentTime;
    const to = (p: AudioParam, v: number, ease = 0.06): void => void p.setTargetAtTime(v, now, ease);
    const miss = s.hurt > 0.6 && Math.random() < 0.2 ? 0.45 : 1;
    to(this.out.gain, 1, 0.12);
    to(this.motor.playbackRate, 0.55 + s.revs * 1.75);
    to(this.tone.frequency, 260 + s.revs * 620 + s.load * 760);
    to(this.motorGain.gain, (0.2 + s.load * 0.16 + s.revs * 0.07) * miss);
    to(this.tyreGain.gain, s.slip * 0.2 + s.speed * 0.012);
    to(this.windGain.gain, s.speed * s.speed * 0.16);
    to(this.windTone.frequency, 240 + s.speed * 700);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const { ctx } = this;
    this.out.gain.setTargetAtTime(0, ctx.currentTime, 0.09);
    for (const s of [this.motor, this.tyres, this.wind]) s.stop(ctx.currentTime + 0.6);
    this.wind.onended = () => {
      for (const node of [this.motor, this.tyres, this.wind, this.tone, this.windTone, this.motorGain, this.tyreGain, this.windGain, this.out]) node.disconnect();
    };
  }
}
