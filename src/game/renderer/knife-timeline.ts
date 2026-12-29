/**
 * How the knife moves in your hand: the draw, two slashes, the stab, and turning it over
 * when there is nothing better to do.
 *
 * Keys place the knife (guard at the origin, blade along -Z, edge down) in camera space; the
 * arm follows from its grip, so a key that turns the wrist also swings the shoulder. The turns
 * were chosen so that the forearm always comes in from the lower right.
 */
import * as THREE from '../three';
import { blowOf, type KnifeMove } from '../weapons/knife';

type Ease = (t: number) => number;
const soft: Ease = (t) => t * t * (3 - 2 * t);
const faster: Ease = (t) => t * t;
const slower: Ease = (t) => 1 - (1 - t) * (1 - t);

interface Key {
  /** Seconds since the move began. */
  t: number;
  p: readonly [number, number, number];
  /** Euler XYZ, radians. */
  r: readonly [number, number, number];
  /** Way of getting here from the key before. */
  by: Ease;
}

const HOLD = { p: [0.14, -0.14, -0.45], r: [1.07, 0.34, 0.6] } as const;
export const KNIFE_HOLD_POS: readonly [number, number, number] = HOLD.p;
export const KNIFE_HOLD_ROT: readonly [number, number, number] = HOLD.r;

const START: Key = { t: 0, ...HOLD, by: soft };
const CUT = blowOf('slashA').windup;
const THRUST = blowOf('stab').windup;

/** The blade crosses the middle of the view exactly when the blow lands. */
const MOVES: Readonly<Record<KnifeMove | 'draw' | 'inspect', readonly Key[]>> = {
  // Right to left, palm up.
  slashA: [
    START,
    { t: CUT * 0.6, p: [0.25, -0.07, -0.4], r: [1.15, -0.34, 0.12], by: soft },
    { t: CUT, p: [0.05, -0.09, -0.53], r: [0.44, 0.11, -0.55], by: faster },
    { t: CUT + 0.08, p: [-0.1, -0.15, -0.47], r: [0.92, 0.62, -0.2], by: slower },
    { t: CUT + 0.13, p: [-0.12, -0.17, -0.46], r: [1, 0.74, -0.08], by: slower },
    { t: 0.46, ...HOLD, by: soft },
  ],
  // And back again, knuckles first.
  slashB: [
    START,
    { t: CUT * 0.6, p: [-0.06, -0.08, -0.42], r: [1.71, 0.86, 0.35], by: soft },
    { t: CUT, p: [0.05, -0.09, -0.53], r: [0.55, 0.7, 1.4], by: faster },
    { t: CUT + 0.08, p: [0.24, -0.13, -0.47], r: [0.85, -0.12, 0.85], by: slower },
    { t: CUT + 0.13, p: [0.25, -0.15, -0.46], r: [0.95, -0.12, 0.75], by: slower },
    { t: 0.46, ...HOLD, by: soft },
  ],
  // Drawn back past the ribs, driven straight out with the wrist turning over, and pulled free.
  stab: [
    START,
    { t: THRUST * 0.68, p: [0.16, -0.15, -0.34], r: [0.6, -0.25, -0.38], by: soft },
    { t: THRUST, p: [0.04, -0.085, -0.63], r: [0.02, -0.05, -1.59], by: faster },
    { t: THRUST + 0.1, p: [0.04, -0.09, -0.62], r: [0.04, -0.05, -1.66], by: slower },
    { t: THRUST + 0.34, p: [0.17, -0.18, -0.4], r: [0.85, 0.12, 0], by: soft },
    { t: 0.92, ...HOLD, by: soft },
  ],
  // Up from the belt with the point trailing, a flick upright, and settled.
  draw: [
    { t: 0, p: [0.2, -0.46, -0.32], r: [-0.7, 0.5, -0.9], by: soft },
    { t: 0.2, p: [0.13, -0.13, -0.42], r: [1.28, 0.81, 0.44], by: slower },
    { t: 0.32, p: [0.135, -0.125, -0.44], r: [1.2, 0.14, 0.7], by: soft },
    { t: 0.46, ...HOLD, by: soft },
  ],
  inspect: [
    START,
    { t: 0.5, p: [0.06, -0.1, -0.41], r: [1.68, 1.07, 0.9], by: soft },
    { t: 1.25, p: [0.055, -0.095, -0.41], r: [1.62, 1.16, 0.84], by: soft },
    { t: 1.7, p: [0.08, -0.1, -0.41], r: [1.68, 0.27, 0.43], by: soft },
    { t: 2.3, p: [0.082, -0.096, -0.41], r: [1.6, 0.18, 0.4], by: soft },
    { t: 2.85, ...HOLD, by: soft },
  ],
};

/** Left alone this long, you have a look at it. */
const BORED = 9;
/** A cut or stab ending in something: the blade is held there this long. */
const STOP = { flesh: 0.035, hard: 0.06 } as const;

const eA = new THREE.Euler();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const vA = new THREE.Vector3();
const vB = new THREE.Vector3();

export class KnifeMotion {
  readonly pos = new THREE.Vector3(...KNIFE_HOLD_POS);
  readonly quat = new THREE.Quaternion();
  /** 0 = at rest, 1 = in the middle of a blow: bob and guard hand give way to it. */
  effort = 0;
  private act: keyof typeof MOVES | null = null;
  private t = 0;
  private held = 0;
  private jolt = 0;
  private joltT = 0;
  private idle = 0;

  draw(): void {
    this.begin('draw');
  }

  swing(move: KnifeMove): void {
    this.begin(move);
  }

  private begin(act: keyof typeof MOVES): void {
    // Cut short: carry on from wherever the hand is.
    this.fromPos.copy(this.pos);
    this.fromQuat.copy(this.quat);
    this.hasFrom = this.act !== null && act !== 'draw';
    this.act = act;
    this.t = 0;
    this.held = 0;
    this.idle = 0;
  }

  private readonly fromPos = new THREE.Vector3();
  private readonly fromQuat = new THREE.Quaternion();
  private hasFrom = false;

  /** The blade met something. */
  struck(what: 'flesh' | 'hard'): void {
    this.held = STOP[what];
    this.jolt = what === 'hard' ? 1 : 0.35;
    this.joltT = 0;
  }

  /** `calm`: standing about, nothing in the way. */
  update(dt: number, calm: boolean): void {
    this.idle = calm && !this.act ? this.idle + dt : 0;
    if (this.idle > BORED) this.begin('inspect');
    if (this.act === 'inspect' && !calm) {
      // Straight back to the ready, from wherever it was.
      const k = 1 - Math.exp(-14 * dt);
      this.pos.lerp(vA.set(...KNIFE_HOLD_POS), k);
      this.quat.slerp(qA.setFromEuler(eA.set(...KNIFE_HOLD_ROT)), k);
      if (this.pos.distanceTo(vA) < 0.002) this.act = null;
      return;
    }

    let run = dt;
    if (this.held > 0) {
      const wait = Math.min(this.held, dt);
      this.held -= wait;
      run -= wait;
    }
    this.t += run;
    const keys = this.act ? MOVES[this.act] : null;
    if (!keys || this.t >= keys[keys.length - 1].t) {
      this.act = null;
      this.pos.set(...KNIFE_HOLD_POS);
      this.quat.setFromEuler(eA.set(...KNIFE_HOLD_ROT));
    } else {
      let i = 1;
      while (keys[i].t < this.t) i++;
      const a = keys[i - 1];
      const b = keys[i];
      const k = b.by((this.t - a.t) / (b.t - a.t));
      vA.set(...a.p);
      qA.setFromEuler(eA.set(...a.r));
      if (i === 1 && this.hasFrom) {
        vA.copy(this.fromPos);
        qA.copy(this.fromQuat);
      }
      this.pos.copy(vA).lerp(vB.set(...b.p), k);
      this.quat.copy(qA).slerp(qB.setFromEuler(eA.set(...b.r)), k);
    }
    const busy = this.act !== null && this.act !== 'inspect' && this.act !== 'draw' ? 1 : 0;
    this.effort += (busy - this.effort) * (1 - Math.exp(-(busy ? 30 : 8) * dt));
  }

  /** The shiver of steel on stone, added on top; call after `update`. */
  shiver(dt: number, pos: THREE.Vector3, quat: THREE.Quaternion): void {
    if (this.jolt < 0.01) return;
    this.joltT += dt;
    const k = this.jolt * Math.exp(-15 * this.joltT);
    if (k < 0.01) this.jolt = 0;
    const w = Math.sin(this.joltT * 95) * k;
    pos.z += 0.022 * k;
    pos.x += 0.004 * w;
    quat.multiply(qA.setFromEuler(eA.set(0.05 * w, 0.03 * w, 0.07 * w)));
  }
}
