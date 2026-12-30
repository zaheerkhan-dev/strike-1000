/**
 * What the player's own hands and feet do in the world: press a door handle,
 * pull a door shut, kick one in, grab a ledge and haul themselves over it.
 *
 * An act only says where each hand wants to be; `fp-arms.ts` bends the arm to
 * get there. New acts are one more entry in `ACTS`.
 */
import * as THREE from '../three';

export type ActKind = 'open' | 'shut' | 'kick' | 'climb' | 'dial';

/** One hand's wish, in first-person camera space. */
export interface Reach {
  /** 0 holds what it was holding .. 1 fully there. */
  k: number;
  hand: THREE.Matrix4;
  /** 0 curled round something .. 1 flat and open. */
  open: number;
}

export interface ActSpots {
  /** World point the act is about: the handle, or the middle of the ledge. */
  at: (out: THREE.Vector3) => void;
  /** World direction along the ledge, to the right. */
  sideX?: number;
  sideZ?: number;
  seconds?: number;
}

const LENGTH: Record<ActKind, number> = { dial: 10, open: 0.74, shut: 0.7, kick: 0.95, climb: 0.5 };
/** Seconds from the key press until the handle is down, or the boot lands. */
export const HANDLE_AT = 0.17;
export const KICK_AT = 0.32;

const smooth = (a: number, b: number, t: number): number => {
  const k = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/* Hand bone axes: +Y to the fingertips, -Z out of the palm, +X to the left thumb and away from the right one. */
const PALM_DOWN = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)));
const ONE = new THREE.Vector3(1, 1, 1);

export class BodyActs {
  readonly left: Reach = { k: 0, hand: new THREE.Matrix4(), open: 0 };
  readonly right: Reach = { k: 0, hand: new THREE.Matrix4(), open: 0 };
  /** The gun drops out of the way, 0..1. */
  stow = 0;
  /** 0..1 through a kick, and the share of it at which the boot lands. */
  kick = 0;
  readonly kickHit = KICK_AT / LENGTH.kick;
  /** How the head moves with it; the engine adds these to the camera. */
  nod = 0;
  tilt = 0;
  dialAngle = 0;
  releaseDial(): void {
    if (this.kind === 'dial') this.seconds = Math.min(this.seconds, this.t + 0.35);
  }
  private kind: ActKind | null = null;
  private t = 0;
  private seconds = 1;
  private spots: ActSpots | null = null;
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private lean = new THREE.Quaternion();
  private e = new THREE.Euler();
  private side = new THREE.Vector3();
  private inv = new THREE.Matrix4();

  get busy(): boolean {
    return this.kind !== null;
  }

  start(kind: ActKind, spots: ActSpots): void {
    this.kind = kind;
    this.spots = spots;
    this.t = 0;
    this.seconds = spots.seconds ?? LENGTH[kind];
  }

  stop(): void {
    this.kind = null;
    this.spots = null;
    this.left.k = this.right.k = this.stow = this.kick = this.nod = this.tilt = 0;
  }

  /** `view` is the camera in the world, `vm` the one the hands are drawn with. */
  update(dt: number, view: THREE.PerspectiveCamera, vm: THREE.PerspectiveCamera): void {
    if (!this.kind || !this.spots) return;
    this.t += dt;
    const t = this.t;
    const u = t / this.seconds;
    if (u >= 1) {
      this.stop();
      return;
    }
    const { left, right } = this;
    // Same place on screen, although the two cameras have different lenses.
    const lens = Math.tan((vm.fov * Math.PI) / 360) / Math.tan((view.fov * Math.PI) / 360);
    this.inv.copy(view.matrixWorld).invert();
    const spot = this.p;
    this.spots.at(spot);
    spot.applyMatrix4(this.inv);
    spot.x *= lens;
    spot.y *= lens;
    this.nod = this.tilt = 0;

    if (this.kind === 'dial') {
      const hold = smooth(0, 0.35, this.seconds - t);
      this.stow = smooth(0, 0.3, t) * hold;
      left.k = smooth(0.16, 0.78, t) * hold;
      left.open = 0.65 * (1 - smooth(0.55, 0.82, t) * hold);
      this.q.copy(PALM_DOWN);
      this.lean.setFromEuler(this.e.set(-0.28, -0.15, this.dialAngle * 0.38));
      this.place(left, spot.x, spot.y + 0.04, spot.z + 0.06);
      return;
    }
    if (this.kind === 'kick') {
      this.kick = u;
      // Weight back onto the left leg, all of it through the heel, a jolt, then a step in through the door.
      const back = smooth(0, KICK_AT * 0.75, t) * (1 - smooth(KICK_AT * 0.8, KICK_AT + 0.05, t));
      const after = Math.max(0, t - KICK_AT);
      const jolt = t > KICK_AT ? Math.exp(-after * 13) * Math.cos(after * 34) : 0;
      const step = smooth(0.12, 0.34, after) * (1 - smooth(0.36, 0.6, after));
      this.stow = 0.26 * smooth(0, KICK_AT * 0.8, t) * (1 - smooth(this.seconds - 0.36, this.seconds, t));
      this.nod = 0.045 * back - 0.05 * jolt - 0.03 * step;
      this.tilt = -0.045 * back + 0.02 * jolt - 0.018 * step;
      return;
    }

    if (this.kind === 'climb') {
      const grab = smooth(0, 0.16, u) * (1 - smooth(0.72, 1, u));
      this.stow = smooth(0, 0.12, u) * (1 - smooth(0.74, 1, u));
      this.nod = -0.07 * Math.sin(Math.PI * u);
      this.tilt = 0.035 * Math.sin(Math.PI * u);
      this.side.set(this.spots.sideX ?? 1, 0, this.spots.sideZ ?? 0).transformDirection(this.inv).multiplyScalar(0.21);
      for (const [hand, s] of [[left, -1], [right, 1]] as const) {
        hand.k = grab;
        hand.open = 0.55;
        this.q.copy(PALM_DOWN);
        this.lean.setFromEuler(this.e.set(0.3 - 0.75 * smooth(0.25, 0.7, u), -s * 0.22, 0));
        this.place(hand, spot.x + this.side.x * s, spot.y + this.side.y * s + 0.05, spot.z + this.side.z * s + 0.07);
      }
      return;
    }

    // One hand to a handle: reach, press, follow the door, let go.
    const press = smooth(HANDLE_AT * 0.65, HANDLE_AT, t) * (1 - smooth(HANDLE_AT + 0.14, HANDLE_AT + 0.3, t));
    left.k = smooth(0, HANDLE_AT * 0.8, t) * (1 - smooth(this.seconds * 0.58, this.seconds, t));
    left.open = this.kind === 'open' ? smooth(HANDLE_AT + 0.05, HANDLE_AT + 0.25, t) * 0.8 : 0.1;
    this.stow = 0.13 * left.k;
    this.nod = -0.012 * press;
    this.q.copy(PALM_DOWN);
    // Pressing tips the fingers down; pushing turns the palm to the wood.
    this.lean.setFromEuler(this.e.set(-0.42 * press + 0.7 * left.open, -0.25, 0.12));
    this.place(left, spot.x - 0.015, spot.y + 0.045 - press * 0.035, spot.z + 0.085);
  }

  private place(hand: Reach, x: number, y: number, z: number): void {
    // Never further than an arm, never behind the eye.
    const far = Math.hypot(x, y, z);
    const k = far > 0.86 ? 0.86 / far : 1;
    hand.hand.compose(this.side2.set(x * k, y * k, Math.min(-0.2, z * k)), this.q.premultiply(this.lean), ONE);
  }
  private side2 = new THREE.Vector3();
}
