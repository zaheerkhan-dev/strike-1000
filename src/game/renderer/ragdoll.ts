/**
 * Stable 15-particle Verlet ragdoll for natural, varied tactical bot deaths.
 *
 * Physics design:
 *   1. Cross-braced 3D torso cage: PELVIS, CHEST, SHOULDER_L/R and HIP_L/R form
 *      one coherent anatomical frame that tumbles and rolls naturally without
 *      pelvis-spin or joint detachment.
 *   2. Anti-fold anatomical spans: minimum CHEST↔KNEE, HIP↔FOOT, and
 *      SHOULDER↔HAND clearances prevent the corpse from collapsing into a tight
 *      crouched/fetal ball, producing full-length relaxed sprawls with natural
 *      limb splay.
 *   3. Two-stage damping & floor friction: low-drag sliding during the initial
 *      loss-of-balance tumble (0–0.95 s) lets the upper body land first and the
 *      legs/arms unfold and settle independently; progressive settling drag
 *      (0.95–2.2 s) delivers subtle secondary motion and locks dead still with
 *      zero dancing or late jitter.
 */
import { CEILING_Y } from '../constants';
import { deepSurface } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import type { AABB } from '../types';

export const RG_COUNT = 15;

export const RG_PELVIS = 0;
export const RG_CHEST = 1;
export const RG_HEAD = 2;
export const RG_SHOULDER_L = 3;
export const RG_ELBOW_L = 4;
export const RG_HAND_L = 5;
export const RG_SHOULDER_R = 6;
export const RG_ELBOW_R = 7;
export const RG_HAND_R = 8;
export const RG_HIP_L = 9;
export const RG_KNEE_L = 10;
export const RG_FOOT_L = 11;
export const RG_HIP_R = 12;
export const RG_KNEE_R = 13;
export const RG_FOOT_R = 14;

/** Fixed 120 Hz physics substep. */
const STEP = 1 / 120;
/** Natural human fall cadence (~0.95–1.25 s from stagger to relaxed sprawl). */
const GRAVITY = 9.81;
/** Low air drag while toppling so angular momentum and arm swing read clearly. */
const BASE_DAMP = 0.996;
/** Floor friction starts permissive (limbs unfold cleanly) then tightens to rest. */
const FLOOR_SLIDE_EARLY = 0.89;
const FLOOR_SLIDE_LATE = 0.45;
/** Static friction lock threshold on the floor (metres per substep). */
const FLOOR_STATIC_EPS = 0.00075;
const ITERATIONS = 10;
const MAX_SUBSTEPS = 24;
/** Safety velocity ceiling per substep (0.115 m @ 120 Hz = 13.8 m/s, still 8× thinner than 0.9 m walls). */
const MAX_STEP = 0.115;
/** Sleep threshold: max particle displacement per substep. */
const SLEEP_EPS = 0.0012;
const SLEEP_FRAMES = 14;
/** Hard stillness ceiling — guarantees 100% settled with zero jitter by 2.0 s. */
const MAX_SIM_AGE = 1.95;

/**
 * Inverse masses (1 / kg). Heavy torso/pelvis drives momentum; lighter limbs
 * trail naturally during the tumble and settle independently after impact.
 */
const INV = new Float32Array(RG_COUNT);
INV[RG_PELVIS] = 0.068;
INV[RG_CHEST] = 0.044;
INV[RG_HEAD] = 0.19;
INV[RG_SHOULDER_L] = 0.17;
INV[RG_SHOULDER_R] = 0.17;
INV[RG_ELBOW_L] = 0.58;
INV[RG_ELBOW_R] = 0.58;
INV[RG_HAND_L] = 1.3;
INV[RG_HAND_R] = 1.3;
INV[RG_HIP_L] = 0.11;
INV[RG_HIP_R] = 0.11;
INV[RG_KNEE_L] = 0.28;
INV[RG_KNEE_R] = 0.28;
INV[RG_FOOT_L] = 0.62;
INV[RG_FOOT_R] = 0.62;

/**
 * Ground-contact sphere radii matched closely to flattened lying thickness so
 * the final fallen soldier rests flush against the arena floor.
 */
export const RG_RAD = new Float32Array(RG_COUNT);
RG_RAD[RG_PELVIS] = 0.115;
RG_RAD[RG_CHEST] = 0.125;
RG_RAD[RG_HEAD] = 0.115;
RG_RAD[RG_SHOULDER_L] = 0.08;
RG_RAD[RG_SHOULDER_R] = 0.08;
RG_RAD[RG_ELBOW_L] = 0.052;
RG_RAD[RG_ELBOW_R] = 0.052;
RG_RAD[RG_HAND_L] = 0.042;
RG_RAD[RG_HAND_R] = 0.042;
RG_RAD[RG_HIP_L] = 0.088;
RG_RAD[RG_HIP_R] = 0.088;
RG_RAD[RG_KNEE_L] = 0.068;
RG_RAD[RG_KNEE_R] = 0.068;
RG_RAD[RG_FOOT_L] = 0.056;
RG_RAD[RG_FOOT_R] = 0.056;

const BONE_PAIRS: readonly (readonly [number, number, number])[] = [
  // Primary spine & neck
  [RG_PELVIS, RG_CHEST, 1.0],
  [RG_CHEST, RG_HEAD, 1.0],
  // Upper torso triangle
  [RG_CHEST, RG_SHOULDER_L, 1.0],
  [RG_CHEST, RG_SHOULDER_R, 1.0],
  [RG_SHOULDER_L, RG_SHOULDER_R, 1.0],
  // Pelvis / hip triangle
  [RG_PELVIS, RG_HIP_L, 1.0],
  [RG_PELVIS, RG_HIP_R, 1.0],
  [RG_HIP_L, RG_HIP_R, 1.0],
  // Torso side rails & cross-bracing
  [RG_PELVIS, RG_SHOULDER_L, 0.92],
  [RG_PELVIS, RG_SHOULDER_R, 0.92],
  [RG_HIP_L, RG_CHEST, 0.92],
  [RG_HIP_R, RG_CHEST, 0.92],
  [RG_HIP_L, RG_SHOULDER_L, 0.88],
  [RG_HIP_R, RG_SHOULDER_R, 0.88],
  [RG_HIP_L, RG_SHOULDER_R, 0.85],
  [RG_HIP_R, RG_SHOULDER_L, 0.85],
  // Arms
  [RG_SHOULDER_L, RG_ELBOW_L, 1.0],
  [RG_ELBOW_L, RG_HAND_L, 1.0],
  [RG_SHOULDER_R, RG_ELBOW_R, 1.0],
  [RG_ELBOW_R, RG_HAND_R, 1.0],
  // Legs
  [RG_HIP_L, RG_KNEE_L, 1.0],
  [RG_KNEE_L, RG_FOOT_L, 1.0],
  [RG_HIP_R, RG_KNEE_R, 1.0],
  [RG_KNEE_R, RG_FOOT_R, 1.0],
];

interface Bone {
  a: number;
  b: number;
  len: number;
  stiff: number;
}

interface MinSpan {
  a: number;
  b: number;
  min: number;
  stiff: number;
}

interface MaxSpan {
  a: number;
  b: number;
  max: number;
  stiff: number;
}

export class Ragdoll {
  readonly x = new Float32Array(RG_COUNT);
  readonly y = new Float32Array(RG_COUNT);
  readonly z = new Float32Array(RG_COUNT);

  private ox = new Float32Array(RG_COUNT);
  private oy = new Float32Array(RG_COUNT);
  private oz = new Float32Array(RG_COUNT);

  private bones: Bone[] = BONE_PAIRS.map(([a, b, stiff]) => ({ a, b, len: 0.1, stiff }));
  private minSpans: MinSpan[] = [];
  private maxSpans: MaxSpan[] = [];

  private accum = 0;
  private still = 0;
  private age = 0;
  /** Age at which the solver force-freezes. Extended by `wake()` so a body
   *  that gets hit by a late blast still has time to play out the new motion. */
  private maxAge = MAX_SIM_AGE;
  settled = false;
  ready = false;

  /** Continuous torso forward vector (Up × Right = −Z local). */
  private fwdX = 0;
  private fwdY = 0;
  private fwdZ = -1;

  /**
   * Snapshot living world-space joints into the solver with zero frame-0
   * penetration launch.
   */
  seed(flat: Float32Array, initFwdX = 0, initFwdZ = -1): void {
    for (let i = 0; i < RG_COUNT; i++) {
      const x = flat[i * 3];
      const y = Math.max(RG_RAD[i], flat[i * 3 + 1]);
      const z = flat[i * 3 + 2];
      this.x[i] = this.ox[i] = x;
      this.y[i] = this.oy[i] = y;
      this.z[i] = this.oz[i] = z;
    }

    for (const b of this.bones) {
      b.len = Math.max(0.03, this.dist(b.a, b.b));
    }

    const spineLen = this.dist(RG_PELVIS, RG_CHEST);
    const thighL = this.dist(RG_HIP_L, RG_KNEE_L);
    const shinL = this.dist(RG_KNEE_L, RG_FOOT_L);
    const thighR = this.dist(RG_HIP_R, RG_KNEE_R);
    const shinR = this.dist(RG_KNEE_R, RG_FOOT_R);
    const upArmL = this.dist(RG_SHOULDER_L, RG_ELBOW_L);
    const foArmL = this.dist(RG_ELBOW_L, RG_HAND_L);
    const upArmR = this.dist(RG_SHOULDER_R, RG_ELBOW_R);
    const foArmR = this.dist(RG_ELBOW_R, RG_HAND_R);

    const headToShL = this.dist(RG_HEAD, RG_SHOULDER_L);
    const headToShR = this.dist(RG_HEAD, RG_SHOULDER_R);
    const headToPelvis = this.dist(RG_HEAD, RG_PELVIS);

    /* Anti-fold anatomical spans:
       - CHEST↔KNEE prevents the body from jackknifing into a crouched ball!
       - HIP↔FOOT keeps relaxed legs extended (max ~95° natural bend, never 140° shrimp!)
       - SHOULDER↔HAND and ELBOW↔PELVIS encourage arms to splay out naturally. */
    const minChestKnee = (spineLen + Math.max(thighL, thighR)) * 0.78;
    const minChestFoot = (spineLen + thighL + shinL) * 0.72;

    this.minSpans = [
      // Anti-crouch / full-length sprawl limits (key to natural fallen posture!)
      { a: RG_CHEST, b: RG_KNEE_L, min: minChestKnee, stiff: 0.62 },
      { a: RG_CHEST, b: RG_KNEE_R, min: minChestKnee, stiff: 0.62 },
      { a: RG_CHEST, b: RG_FOOT_L, min: minChestFoot, stiff: 0.42 },
      { a: RG_CHEST, b: RG_FOOT_R, min: minChestFoot, stiff: 0.42 },
      // Knee & elbow flexion caps (relaxed extension, never origami folding)
      { a: RG_HIP_L, b: RG_FOOT_L, min: (thighL + shinL) * 0.64, stiff: 0.6 },
      { a: RG_HIP_R, b: RG_FOOT_R, min: (thighR + shinR) * 0.64, stiff: 0.6 },
      { a: RG_SHOULDER_L, b: RG_HAND_L, min: (upArmL + foArmL) * 0.56, stiff: 0.55 },
      { a: RG_SHOULDER_R, b: RG_HAND_R, min: (upArmR + foArmR) * 0.56, stiff: 0.55 },
      // Neck cone limits
      { a: RG_HEAD, b: RG_SHOULDER_L, min: headToShL * 0.8, stiff: 0.55 },
      { a: RG_HEAD, b: RG_SHOULDER_R, min: headToShR * 0.8, stiff: 0.55 },
      { a: RG_HEAD, b: RG_PELVIS, min: headToPelvis * 0.82, stiff: 0.55 },
      // Natural limb separation so legs sit relaxed/parted and arms splay outside torso
      { a: RG_KNEE_L, b: RG_KNEE_R, min: 0.19, stiff: 0.45 },
      { a: RG_FOOT_L, b: RG_FOOT_R, min: 0.16, stiff: 0.4 },
      { a: RG_ELBOW_L, b: RG_PELVIS, min: 0.28, stiff: 0.35 },
      { a: RG_ELBOW_R, b: RG_PELVIS, min: 0.28, stiff: 0.35 },
      { a: RG_HAND_L, b: RG_CHEST, min: 0.24, stiff: 0.32 },
      { a: RG_HAND_R, b: RG_CHEST, min: 0.24, stiff: 0.32 },
      { a: RG_HAND_L, b: RG_PELVIS, min: 0.28, stiff: 0.3 },
      { a: RG_HAND_R, b: RG_PELVIS, min: 0.28, stiff: 0.3 },
    ];

    /* Anatomical range-of-motion caps:
       - KNEE↔KNEE and FOOT↔FOOT caps prevent unnatural 150° gymnastics splits!
       - PELVIS↔ELBOW cap stops arms from locking straight overhead in a Y-pose. */
    this.maxSpans = [
      { a: RG_KNEE_L, b: RG_KNEE_R, max: 0.42, stiff: 0.72 },
      { a: RG_FOOT_L, b: RG_FOOT_R, max: 0.62, stiff: 0.65 },
      { a: RG_HIP_L, b: RG_KNEE_R, max: 0.5, stiff: 0.6 },
      { a: RG_HIP_R, b: RG_KNEE_L, max: 0.5, stiff: 0.6 },
      { a: RG_PELVIS, b: RG_ELBOW_L, max: spineLen + upArmL * 0.82, stiff: 0.55 },
      { a: RG_PELVIS, b: RG_ELBOW_R, max: spineLen + upArmR * 0.82, stiff: 0.55 },
    ];

    const fl = Math.hypot(initFwdX, initFwdZ) || 1;
    this.fwdX = initFwdX / fl;
    this.fwdY = 0;
    this.fwdZ = initFwdZ / fl;

    this.accum = 0;
    this.still = 0;
    this.age = 0;
    this.maxAge = MAX_SIM_AGE;
    this.settled = false;
    this.ready = true;
  }

  /** Inject initial velocity at a particle (m/s). */
  kick(i: number, vx: number, vy: number, vz: number): void {
    this.ox[i] -= vx * STEP;
    this.oy[i] -= vy * STEP;
    this.oz[i] -= vz * STEP;
  }

  /** Apply uniform velocity to the whole body (carries running momentum). */
  kickAll(vx: number, vy: number, vz: number): void {
    for (let i = 0; i < RG_COUNT; i++) {
      this.ox[i] -= vx * STEP;
      this.oy[i] -= vy * STEP;
      this.oz[i] -= vz * STEP;
    }
  }

  /**
   * Re-arm a body that has already settled. A second explosion must be able to
   * throw a corpse that has been lying still for ten seconds, and `advance()`
   * early-outs on `settled` — so the impulse has to un-freeze the solver and
   * buy it enough remaining age to play the new motion out.
   */
  wake(extra = 2.0): void {
    if (!this.ready) return;
    this.settled = false;
    this.still = 0;
    this.age = 0;
    this.maxAge = Math.max(MAX_SIM_AGE, extra);
  }

  /**
   * Radial shockwave (HE frag). Every particle inside `radius` is pushed away
   * from the blast centre with a squared falloff, plus a floor on the upward
   * component: a grenade at your feet lifts the body off the ground instead of
   * driving it down through the floor. The gradient across the body (near side
   * faster than far side) is what makes it tumble rather than slide like a
   * plank. Returns the number of particles touched.
   */
  blast(cx: number, cy: number, cz: number, radius: number, power: number): number {
    if (!this.ready || radius <= 0 || power <= 0) return 0;
    const r2 = radius * radius;
    let touched = 0;
    for (let i = 0; i < RG_COUNT; i++) {
      const dx = this.x[i] - cx;
      const dy = this.y[i] - cy;
      const dz = this.z[i] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const d = Math.sqrt(d2);
      const fall = 1 - d / radius;
      const inv = d > 1e-3 ? 1 / d : 0;
      const nx = dx * inv;
      const ny = Math.max(0.32, dy * inv);
      const nz = dz * inv;
      const l = Math.hypot(nx, ny, nz) || 1;
      const k = (power * fall * fall) / l;
      this.ox[i] -= nx * k * STEP;
      this.oy[i] -= ny * k * STEP;
      this.oz[i] -= nz * k * STEP;
      touched++;
    }
    if (touched > 0) this.wake(2.4);
    return touched;
  }

  /** Read approximate world velocity (m/s) of a particle — used by dropped rifle release. */
  getVel(i: number, out: { x: number; y: number; z: number }): void {
    out.x = (this.x[i] - this.ox[i]) / STEP;
    out.y = (this.y[i] - this.oy[i]) / STEP;
    out.z = (this.z[i] - this.oz[i]) / STEP;
  }

  /** Advance ragdoll simulation by `dt` seconds at fixed 120 Hz substeps. */
  advance(dt: number, solids: AABB[]): void {
    if (!this.ready || this.settled) return;
    this.accum += Math.min(0.1, Math.max(0, dt));
    let n = 0;
    while (this.accum >= STEP && n < MAX_SUBSTEPS) {
      this.substep(solids);
      this.accum -= STEP;
      n++;
      if (this.settled) {
        this.accum = 0;
        break;
      }
    }
    if (this.accum > STEP * 6) this.accum = STEP * 6;
  }

  private substep(solids: AABB[]): void {
    /* Two-stage damping:
       - 0.00–0.85 s: crisp momentum, natural topple, arms & legs move freely
       - 0.85–1.85 s: smooth secondary relaxation into dead-still rest */
    const settleFrac = this.age > 0.85 ? Math.min(1, (this.age - 0.85) / 1.0) : 0;
    const damp = BASE_DAMP - settleFrac * 0.068;
    const floorSlide = FLOOR_SLIDE_EARLY - settleFrac * (FLOOR_SLIDE_EARLY - FLOOR_SLIDE_LATE);

    /* ---- 1. Verlet integration ---------------------------------------- */
    for (let i = 0; i < RG_COUNT; i++) {
      let vx = (this.x[i] - this.ox[i]) * damp;
      let vy = (this.y[i] - this.oy[i]) * damp;
      let vz = (this.z[i] - this.oz[i]) * damp;

      const sp = Math.hypot(vx, vy, vz);
      if (sp > MAX_STEP) {
        const k = MAX_STEP / sp;
        vx *= k;
        vy *= k;
        vz *= k;
      }

      this.ox[i] = this.x[i];
      this.oy[i] = this.y[i];
      this.oz[i] = this.z[i];

      // In deep water a body loses its speed and comes back up.
      const surface = deepSurface(this.x[i], this.y[i], this.z[i]);
      let lift = -1;
      if (surface !== undefined && this.y[i] < surface - 0.1) {
        vx *= 0.93;
        vy *= 0.93;
        vz *= 0.93;
        lift = 0.6;
      }

      this.x[i] += vx;
      this.y[i] += vy + GRAVITY * lift * STEP * STEP;
      this.z[i] += vz;
    }

    this.updateTorsoForward();

    /* ---- 2. Constraint relaxation ------------------------------------- */
    for (let it = 0; it < ITERATIONS; it++) {
      for (let i = 0; i < this.bones.length; i++) {
        this.solveBone(this.bones[i]);
      }
      if (it < ITERATIONS - 2) {
        for (let i = 0; i < this.minSpans.length; i++) {
          this.solveMinSpan(this.minSpans[i]);
        }
        for (let i = 0; i < this.maxSpans.length; i++) {
          this.solveMaxSpan(this.maxSpans[i]);
        }
        this.solveKneeGuard(RG_HIP_L, RG_KNEE_L, RG_FOOT_L);
        this.solveKneeGuard(RG_HIP_R, RG_KNEE_R, RG_FOOT_R);
      }
      this.collideFloorOnly();
    }

    /* ---- 3. Floor & wall collision ------------------------------------ */
    this.collide(solids, floorSlide);
    for (let it = 0; it < 3; it++) {
      for (let i = 0; i < this.bones.length; i++) {
        this.solveBone(this.bones[i]);
      }
      this.collideFloorOnly();
    }

    /* ---- 4. Sleep detection ------------------------------------------- */
    let maxDrift = 0;
    for (let i = 0; i < RG_COUNT; i++) {
      const d = Math.hypot(
        this.x[i] - this.ox[i],
        this.y[i] - this.oy[i],
        this.z[i] - this.oz[i],
      );
      if (d > maxDrift) maxDrift = d;
    }

    this.age += STEP;
    // Allow natural secondary limb settle past 1.1 s before freezing completely
    if (this.age > 1.1 && maxDrift < SLEEP_EPS) {
      if (++this.still >= SLEEP_FRAMES) {
        this.freeze();
      }
    } else {
      this.still = 0;
    }
    if (this.age >= this.maxAge) {
      this.freeze();
    }
  }

  private freeze(): void {
    for (let i = 0; i < RG_COUNT; i++) {
      this.ox[i] = this.x[i];
      this.oy[i] = this.y[i];
      this.oz[i] = this.z[i];
    }
    this.settled = true;
  }

  private solveBone(b: Bone): void {
    const dx = this.x[b.b] - this.x[b.a];
    const dy = this.y[b.b] - this.y[b.a];
    const dz = this.z[b.b] - this.z[b.a];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    const diff = ((d - b.len) / d) * b.stiff;
    const wa = INV[b.a];
    const wb = INV[b.b];
    const tot = wa + wb;
    if (tot <= 0) return;
    const ka = diff * (wa / tot);
    const kb = diff * (wb / tot);
    this.x[b.a] += dx * ka;
    this.y[b.a] += dy * ka;
    this.z[b.a] += dz * ka;
    this.x[b.b] -= dx * kb;
    this.y[b.b] -= dy * kb;
    this.z[b.b] -= dz * kb;
  }

  private solveMinSpan(s: MinSpan): void {
    const dx = this.x[s.b] - this.x[s.a];
    const dy = this.y[s.b] - this.y[s.a];
    const dz = this.z[s.b] - this.z[s.a];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= s.min * s.min || d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    const diff = ((d - s.min) / d) * s.stiff;
    const wa = INV[s.a];
    const wb = INV[s.b];
    const tot = wa + wb;
    if (tot <= 0) return;
    const ka = diff * (wa / tot);
    const kb = diff * (wb / tot);
    const ax = dx * ka;
    const ay = dy * ka;
    const az = dz * ka;
    const bx = dx * kb;
    const by = dy * kb;
    const bz = dz * kb;
    this.x[s.a] += ax;
    this.y[s.a] += ay;
    this.z[s.a] += az;
    this.x[s.b] -= bx;
    this.y[s.b] -= by;
    this.z[s.b] -= bz;
    // Absorb pushout into ox/oy/oz so min-span constraints never pump energy
    this.ox[s.a] += ax * 0.78;
    this.oy[s.a] += ay * 0.78;
    this.oz[s.a] += az * 0.78;
    this.ox[s.b] -= bx * 0.78;
    this.oy[s.b] -= by * 0.78;
    this.oz[s.b] -= bz * 0.78;
  }

  private solveMaxSpan(s: MaxSpan): void {
    const dx = this.x[s.b] - this.x[s.a];
    const dy = this.y[s.b] - this.y[s.a];
    const dz = this.z[s.b] - this.z[s.a];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 <= s.max * s.max || d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    const diff = ((d - s.max) / d) * s.stiff;
    const wa = INV[s.a];
    const wb = INV[s.b];
    const tot = wa + wb;
    if (tot <= 0) return;
    const ka = diff * (wa / tot);
    const kb = diff * (wb / tot);
    const ax = dx * ka;
    const ay = dy * ka;
    const az = dz * ka;
    const bx = dx * kb;
    const by = dy * kb;
    const bz = dz * kb;
    this.x[s.a] += ax;
    this.y[s.a] += ay;
    this.z[s.a] += az;
    this.x[s.b] -= bx;
    this.y[s.b] -= by;
    this.z[s.b] -= bz;
    this.ox[s.a] += ax * 0.78;
    this.oy[s.a] += ay * 0.78;
    this.oz[s.a] += az * 0.78;
    this.ox[s.b] -= bx * 0.78;
    this.oy[s.b] -= by * 0.78;
    this.oz[s.b] -= bz * 0.78;
  }

  private solveKneeGuard(hip: number, knee: number, foot: number): void {
    const ax = this.x[foot] - this.x[hip];
    const ay = this.y[foot] - this.y[hip];
    const az = this.z[foot] - this.z[hip];
    const al2 = ax * ax + ay * ay + az * az;
    if (al2 < 1e-6) return;

    const bx = this.x[knee] - this.x[hip];
    const by = this.y[knee] - this.y[hip];
    const bz = this.z[knee] - this.z[hip];
    const t = Math.max(0.15, Math.min(0.85, (bx * ax + by * ay + bz * az) / al2));

    const mx = bx - ax * t;
    const my = by - ay * t;
    const mz = bz - az * t;

    const dot = mx * this.fwdX + my * this.fwdY + mz * this.fwdZ;
    if (dot >= -0.015) return;

    // Never fight the floor when a knee rests against it
    if (this.y[knee] <= RG_RAD[knee] + 0.025 && this.fwdY < -0.25) return;

    const push = -dot * 0.25;
    const px = this.fwdX * push;
    const py = this.fwdY * push;
    const pz = this.fwdZ * push;

    this.x[knee] += px;
    this.y[knee] += py;
    this.z[knee] += pz;
    this.ox[knee] += px * 0.88;
    this.oy[knee] += py * 0.88;
    this.oz[knee] += pz * 0.88;
  }

  private collideFloorOnly(): void {
    for (let i = 0; i < RG_COUNT; i++) {
      const r = RG_RAD[i];
      if (this.y[i] < r) {
        this.y[i] = r;
        if (this.oy[i] < r) this.oy[i] = r;
      } else if (this.y[i] > CEILING_Y - r) {
        this.y[i] = CEILING_Y - r;
        if (this.oy[i] > CEILING_Y - r) this.oy[i] = CEILING_Y - r;
      }
    }
  }

  private collide(allSolids: AABB[], floorSlide: number): void {
    for (let i = 0; i < RG_COUNT; i++) {
      const solids = solidsNear(allSolids, this.x[i], this.z[i]);
      const r = RG_RAD[i];

      if (this.y[i] > CEILING_Y - r) {
        this.y[i] = CEILING_Y - r;
        if (this.oy[i] > CEILING_Y - r) this.oy[i] = CEILING_Y - r;
      }
      if (this.y[i] <= r + 1e-4) {
        this.y[i] = r;
        if (this.oy[i] < r) this.oy[i] = r;
        const vx = this.x[i] - this.ox[i];
        const vz = this.z[i] - this.oz[i];
        const hSpd = Math.hypot(vx, vz);
        if (hSpd < FLOOR_STATIC_EPS && this.age > 0.75) {
          this.ox[i] = this.x[i];
          this.oz[i] = this.z[i];
        } else {
          /* Friction is per-substep (120 Hz), so the flat 0.89 that lets limbs
             unfold also killed an 11 m/s slide in a tenth of a second. Blend
             toward a low-drag skid while the particle is actually travelling,
             so a body thrown by a frag slides across the floor and stops. */
          const fast = Math.max(0, Math.min(1, (hSpd - 0.02) / 0.05));
          const slide = floorSlide + (0.985 - floorSlide) * fast;
          this.ox[i] = this.x[i] - vx * slide;
          this.oz[i] = this.z[i] - vz * slide;
        }
      }

      for (let s = 0; s < solids.length; s++) {
        const b = solids[s];
        if (this.y[i] - r > b.maxY || this.y[i] + r < b.minY) continue;
        const cx = Math.max(b.minX, Math.min(b.maxX, this.x[i]));
        const cy = Math.max(b.minY, Math.min(b.maxY, this.y[i]));
        const cz = Math.max(b.minZ, Math.min(b.maxZ, this.z[i]));
        const dx = this.x[i] - cx;
        const dy = this.y[i] - cy;
        const dz = this.z[i] - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r * r) continue;

        let nx = 0;
        let ny = 0;
        let nz = 0;
        let pen = 0;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          nx = dx / d;
          ny = dy / d;
          nz = dz / d;
          pen = r - d;
        } else {
          const ex = Math.min(this.x[i] - b.minX, b.maxX - this.x[i]);
          const ey = Math.min(this.y[i] - b.minY, b.maxY - this.y[i]);
          const ez = Math.min(this.z[i] - b.minZ, b.maxZ - this.z[i]);
          if (ex <= ey && ex <= ez) {
            nx = this.x[i] - b.minX < b.maxX - this.x[i] ? -1 : 1;
            pen = ex + r;
          } else if (ez <= ey) {
            nz = this.z[i] - b.minZ < b.maxZ - this.z[i] ? -1 : 1;
            pen = ez + r;
          } else {
            ny = this.y[i] - b.minY < b.maxY - this.y[i] ? -1 : 1;
            pen = ey + r;
          }
        }

        this.x[i] += nx * pen;
        this.y[i] += ny * pen;
        this.z[i] += nz * pen;

        const vx = this.x[i] - this.ox[i];
        const vy = this.y[i] - this.oy[i];
        const vz = this.z[i] - this.oz[i];
        const vn = vx * nx + vy * ny + vz * nz;
        let rvx = vx;
        let rvy = vy;
        let rvz = vz;
        if (vn < 0) {
          // High-speed wall slams (AWM blowback / HE frag) get a subtle inelastic thud-bounce off stone
          // before slumping downward instead of sticking dead-flat on contact.
          const bounce = ny < 0.5 && vn < -0.032 ? 0.14 : 0;
          rvx -= nx * vn * (1 + bounce);
          rvy -= ny * vn * (1 + bounce);
          rvz -= nz * vn * (1 + bounce);
        }
        const tangDrag = ny > 0.7 ? floorSlide : 0.72;
        this.ox[i] = this.x[i] - rvx * tangDrag;
        this.oy[i] = this.y[i] - rvy * 0.72;
        this.oz[i] = this.z[i] - rvz * tangDrag;
      }
    }
  }

  private updateTorsoForward(): void {
    let ux = this.x[RG_CHEST] - this.x[RG_PELVIS];
    let uy = this.y[RG_CHEST] - this.y[RG_PELVIS];
    let uz = this.z[RG_CHEST] - this.z[RG_PELVIS];
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul;
    uy /= ul;
    uz /= ul;

    let rx =
      0.55 * (this.x[RG_SHOULDER_R] - this.x[RG_SHOULDER_L]) +
      0.45 * (this.x[RG_HIP_R] - this.x[RG_HIP_L]);
    let ry =
      0.55 * (this.y[RG_SHOULDER_R] - this.y[RG_SHOULDER_L]) +
      0.45 * (this.y[RG_HIP_R] - this.y[RG_HIP_L]);
    let rz =
      0.55 * (this.z[RG_SHOULDER_R] - this.z[RG_SHOULDER_L]) +
      0.45 * (this.z[RG_HIP_R] - this.z[RG_HIP_L]);
    const d = rx * ux + ry * uy + rz * uz;
    rx -= ux * d;
    ry -= uy * d;
    rz -= uz * d;
    const rl = Math.hypot(rx, ry, rz);
    if (rl < 1e-4) return;
    rx /= rl;
    ry /= rl;
    rz /= rl;

    this.fwdX = uy * rz - uz * ry;
    this.fwdY = uz * rx - ux * rz;
    this.fwdZ = ux * ry - uy * rx;
  }

  private dist(a: number, b: number): number {
    return Math.hypot(
      this.x[a] - this.x[b],
      this.y[a] - this.y[b],
      this.z[a] - this.z[b],
    );
  }
}
