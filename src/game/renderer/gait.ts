/**
 * Where a walking or running person's feet go.
 *
 * A foot on the ground stays on that spot: it moves back under the body exactly
 * as fast as the body moves forward, whatever the speed or direction. When its
 * turn is over it peels off the toes, swings through and lands heel first. Faster
 * means longer steps and less time on the ground, until both feet leave it and
 * the walk has become a run.
 *
 * Everything here is in the character's own space: +X right, +Y up, -Z ahead.
 */

/** Ankle height, and how far ahead and behind the ankle a foot rolls. */
const ANKLE = 0.078;
const BALL = 0.13;
const HEEL = 0.05;
/** Furthest the hips turn away from the way the gun points, towards the way we go. */
const HIP_TURN = 0.95;
/** Standing still, the feet stay put until the body has turned this far. */
const PIVOT = 0.6;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const ease = (v: number): number => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export interface FootGoal {
  /** Where the ankle belongs. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Heel up is positive, toes up negative. */
  pitch: number;
  /** It carries weight, so the hips may not rise out of its reach. */
  down: boolean;
}

const goal = (): FootGoal => ({ x: 0, y: ANKLE, z: 0, yaw: 0, pitch: 0, down: true });

export class Gait {
  /** 0..1 over one step of each foot; the right foot lands at 0. Random, so a squad never marches in time. */
  phase = Math.random();
  /** 0 standing, 1 walking or running. */
  weight = 0;
  /** 0 walk, 1 run. */
  run = 0;
  /** Which way the hips face, relative to the gun. */
  heading = 0;
  /** How far the body has turned over feet that have not moved yet. */
  twist = 0;
  /** Rise and fall of the body. */
  bob = 0;
  speed = 0;
  readonly right = goal();
  readonly left = goal();

  private vx = 0;
  private vz = 0;
  private dirX = 0;
  private dirZ = -1;
  private backwards = false;
  private pivoting = false;
  private sweep = 0;
  private duty = 0.6;
  private crouch = 0;

  reset(): void {
    this.weight = this.vx = this.vz = this.speed = this.heading = this.twist = this.bob = this.run = 0;
    this.pivoting = false;
  }

  /** The body has moved by `dx`, `dz` and turned by `turned` since the last frame. */
  step(dx: number, dz: number, turned: number, dt: number, crouch: number): void {
    if (dt < 1e-4) return;
    this.crouch = crouch;
    const k = 1 - Math.exp(-14 * dt);
    this.vx += (dx / dt - this.vx) * k;
    this.vz += (dz / dt - this.vz) * k;
    const speed = (this.speed = Math.hypot(this.vx, this.vz));
    const moving = speed > 0.25;
    this.weight += ((moving ? 1 : 0) - this.weight) * (1 - Math.exp(-(moving ? 16 : 9) * dt));
    if (speed > 0.08) {
      this.dirX = this.vx / speed;
      this.dirZ = this.vz / speed;
    }

    /* The hips turn towards where we are going, or straight away from it. */
    let way = Math.atan2(-this.dirX, -this.dirZ);
    this.backwards = Math.abs(way) > (this.backwards ? 1.6 : 1.9);
    if (this.backwards) way = wrap(way + Math.PI);
    this.heading += (clamp(way, -HIP_TURN, HIP_TURN) * (moving ? 1 : 0) - this.heading) * (1 - Math.exp(-9 * dt));

    /* Turning on the spot: the feet wait, then catch up in one go. */
    this.twist = clamp(wrap(this.twist - turned), -0.9, 0.9);
    if (moving || Math.abs(this.twist) > PIVOT) this.pivoting = true;
    if (this.pivoting) {
      this.twist *= Math.exp(-11 * dt);
      if (!moving && Math.abs(this.twist) < 0.04) this.pivoting = false;
    }

    /* Length of a stride, and how much of it a foot spends on the ground. */
    const sideways = Math.abs(this.dirX);
    const stride = Math.min(3.4, 0.45 + 0.62 * speed) * (1 - 0.3 * crouch) * (1 - 0.2 * sideways) * (this.backwards ? 0.84 : 1);
    this.run = ease((speed - 1.9) / 1.9) * (1 - crouch);
    const reach = 0.94 - 0.36 * crouch - 0.22 * sideways;
    this.duty = Math.min(mix(0.63, 0.37, this.run), reach / stride);
    this.sweep = stride * this.duty;
    this.phase = (this.phase + Math.max(0, dx * this.dirX + dz * this.dirZ) / stride) % 1;

    // Runners sink onto each foot and float between them.
    this.bob = -0.032 * this.run * Math.cos(4 * Math.PI * (this.phase - this.duty / 2));
    this.place(this.phase, 1, this.right);
    this.place((this.phase + 0.5) % 1, -1, this.left);
  }

  private place(u: number, side: number, out: FootGoal): void {
    const { sweep, duty, run, crouch, heading } = this;
    const strike = mix(0.3, 0.12, run) * (1 - crouch * 0.7);
    const push = mix(0.62, 0.95, run) * (1 - crouch * 0.5);
    let along: number;
    let lift = 0;
    let pitch: number;
    out.down = u < duty;
    if (out.down) {
      const t = u / duty;
      along = sweep * (0.5 - t);
      pitch = t < 0.2 ? -strike * (1 - ease(t / 0.2)) : push * ease((t - 0.5) / 0.5);
    } else {
      // Leaves and lands moving with the ground, and hurries through in between.
      const s = (u - duty) / (1 - duty);
      const s2 = s * s;
      const s3 = s2 * s;
      const m = -(sweep / duty) * (1 - duty) * 0.4;
      along = (sweep / 2) * (6 * s2 - 4 * s3 - 1) + m * (2 * s3 - 3 * s2 + s);
      lift = mix(0.1, 0.36, run) * (1 - crouch * 0.45) * Math.sin(Math.PI * s ** 0.8);
      pitch = mix(push, -strike, ease(s * 1.15));
    }
    // A runner's feet land under the body rather than out in front.
    along -= 0.06 * run;

    // The foot rolls over its heel or its toes, which carries the ankle along.
    const tip = Math.abs(pitch);
    const c = Math.cos(tip);
    const n = Math.sin(tip);
    const roll = pitch > 0 ? BALL * (1 - c) + ANKLE * n : HEEL * (c - 1) - ANKLE * n;
    const rise = (pitch > 0 ? BALL : HEEL) * n + ANKLE * c;

    const width = side * (mix(0.11, 0.065, run) + 0.07 * crouch);
    const hc = Math.cos(heading);
    const hs = Math.sin(heading);
    out.x = hc * width + this.dirX * along - hs * roll;
    out.y = rise + lift;
    out.z = -0.01 - hs * width + this.dirZ * along - hc * roll;
    out.yaw = heading - side * 0.08;
    out.pitch = pitch;
  }
}
