/**
 * The cargo plane overhead: two engines a little out of step with each other,
 * and the air it pushes. Near is loud and full, far off is a low hum.
 */
export interface PlaneState {
  /** Metres, height counted. */
  dist: number;
  pan: number;
  /** Metres per second it comes nearer; negative on the way out. */
  closing: number;
}

const FIRING = [61, 64.4];

export class PlaneVoice {
  private out: GainNode;
  private tone: BiquadFilterNode;
  private side: StereoPannerNode | null = null;
  private engines: OscillatorNode[] = [];
  private air: AudioBufferSourceNode;
  private airGain: GainNode;
  private stopped = false;

  constructor(private ctx: AudioContext, dest: AudioNode, noise: AudioBuffer) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    if (typeof ctx.createStereoPanner === 'function') {
      this.side = ctx.createStereoPanner();
      this.out.connect(this.side).connect(dest);
    } else this.out.connect(dest);
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 200;
    this.tone.Q.value = 0.5;
    this.tone.connect(this.out);
    for (const hz of FIRING) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.connect(this.tone);
      o.start();
      this.engines.push(o);
    }
    this.air = ctx.createBufferSource();
    this.air.buffer = noise;
    this.air.loop = true;
    this.air.playbackRate.value = 0.5;
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0.6;
    this.air.connect(this.airGain).connect(this.tone);
    this.air.start();
  }

  update(s: PlaneState): void {
    if (this.stopped) return;
    const now = this.ctx.currentTime;
    const near = Math.min(1, 45 / Math.max(45, s.dist));
    // Its pitch drops as it goes over.
    const bend = 340 / (340 - Math.max(-60, Math.min(60, s.closing)));
    this.out.gain.setTargetAtTime(0.2 * near ** 1.7, now, 0.12);
    this.tone.frequency.setTargetAtTime(150 + 520 * near * near, now, 0.12);
    this.side?.pan.setTargetAtTime(Math.max(-0.8, Math.min(0.8, s.pan)), now, 0.12);
    this.engines.forEach((o, i) => o.frequency.setTargetAtTime(FIRING[i] * bend, now, 0.15));
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const { ctx } = this;
    this.out.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
    for (const s of [...this.engines, this.air]) s.stop(ctx.currentTime + 0.9);
    this.air.onended = () => {
      for (const n of [...this.engines, this.air, this.airGain, this.tone, this.out]) n.disconnect();
      this.side?.disconnect();
    };
  }
}
