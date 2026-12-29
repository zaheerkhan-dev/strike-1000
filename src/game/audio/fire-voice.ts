/**
 * Fire on the ground: one loop of low rush and dry cracks, turned up and down
 * with the distance. Every call books its own fade a moment later, so a paused
 * or finished round goes quiet by itself.
 */
export interface FireState {
  dist: number;
  pan: number;
  /** How well it is burning, 0..1. */
  level: number;
}

const LOOP = 3.4;

function record(ctx: AudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const n = Math.floor(LOOP * rate);
  const blend = Math.floor(0.25 * rate);
  const raw = new Float32Array(n + blend);
  let low = 0;
  let mid = 0;
  for (let i = 0; i < raw.length; i++) {
    const t = i / rate;
    const white = Math.random() * 2 - 1;
    low += (white - low) * 0.018;
    mid += (white - mid) * 0.13;
    const gust = 0.72 + 0.18 * Math.sin(t * 5.1) + 0.1 * Math.sin(t * 13.7 + 1);
    raw[i] = (low * 3.4 + (mid - low) * 0.32) * gust;
  }
  const buffer = ctx.createBuffer(1, n, rate);
  const d = buffer.getChannelData(0);
  // The end runs into the start, so the join is never heard.
  for (let i = 0; i < n; i++) {
    const k = Math.min(1, i / blend);
    d[i] = raw[i] * k + (i < blend ? raw[n + i] * (1 - k) : 0);
  }
  for (let c = 0; c < 62; c++) {
    const at = Math.floor(Math.random() * n);
    const loud = 0.12 + Math.random() ** 3 * 0.75;
    const fall = 1 / (rate * (0.0012 + Math.random() * 0.004));
    for (let i = 0; i < rate * 0.02; i++) d[(at + i) % n] += (Math.random() * 2 - 1) * loud * Math.exp(-i * fall);
  }
  let peak = 0;
  for (const v of d) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) d[i] *= 0.9 / (peak || 1);
  return buffer;
}

export class FireVoice {
  private src: AudioBufferSourceNode;
  private air: BiquadFilterNode;
  private gain: GainNode;
  private pan: StereoPannerNode | null;
  private stopped = false;

  constructor(private ctx: AudioContext, dest: AudioNode) {
    this.src = ctx.createBufferSource();
    this.src.buffer = record(ctx);
    this.src.loop = true;
    this.air = ctx.createBiquadFilter();
    this.air.type = 'lowpass';
    this.air.frequency.value = 9000;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    this.src.connect(this.air).connect(this.gain);
    if (this.pan) this.gain.connect(this.pan).connect(dest);
    else this.gain.connect(dest);
    this.src.start();
  }

  /** `loud` is 0..1 after distance; `far` 0 near .. 1 out of earshot. */
  update(loud: number, far: number, pan: number): void {
    if (this.stopped) return;
    const now = this.ctx.currentTime;
    const g = this.gain.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(loud, now, 0.12);
    g.setTargetAtTime(0, now + 0.4, 0.15);
    this.air.frequency.setTargetAtTime(9000 * 0.08 ** Math.min(1, far), now, 0.1);
    this.pan?.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)) * 0.8, now, 0.08);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const now = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(0, now, 0.12);
    this.src.onended = () => {
      for (const n of [this.src, this.air, this.gain, this.pan]) n?.disconnect();
    };
    this.src.stop(now + 0.8);
  }
}
