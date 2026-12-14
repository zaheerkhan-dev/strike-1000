/**
 * Verlet ragdoll for bot death.
 *
 * The scripted collapse this replaces was a hand-authored pose per phase. Every
 * corpse bent to the same angles and the only thing separating two deaths was a
 * random seed fed into a handful of constants — which is exactly why they all
 * read as the same animation. A body is not a pose. It is a system of masses
 * under gravity, and the shape it settles into is whatever its own joint limits
 * and the floor allow. So the pose here is a *result*, never a keyframe, and no
 * two deaths in a match can look alike because no two are ever solved from the
 * same state.
 *
 * Method
 * ------
 * Verlet integration at a fixed 120 Hz (frame-rate independent, and the whole
 * point of Verlet: position is stored, velocity is implied by the delta, so
 * constraints can be applied by simply moving points and the velocities follow).
 *
 *   - Bones: distance constraints, Gauss-Seidel, 8 iterations per substep.
 *   - Joints: hinge constraints so knees and elbows bend one way only. Without
 *     them a ragdoll folds backwards through itself and reads as rubber.
 *   - Spans: minimum hip→ankle and shoulder→wrist distance, so a knee cannot
 *     fold past ~150° and an elbow past ~140°. The maximum is already enforced
 *     by the rigid bones — by the triangle inequality the end-to-end distance
 *     can never exceed the sum of the segments.
 *   - Collision: sphere-vs-plane for the floor with Coulomb-ish friction, and
 *     sphere-vs-AABB against nearby walls so a corpse cannot sink into brick.
 *   - Sleep: once total motion drops below a threshold for ~0.4 s the solver
 *     stops, so a settled corpse costs nothing.
 *
 * All positions are world space. The caller converts to model space.
 */
import type { AABB } from '../types';

export const RG_COUNT = 17;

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
export const RG_TOE_L = 12;
export const RG_HIP_R = 13;
export const RG_KNEE_R = 14;
export const RG_FOOT_R = 15;
export const RG_TOE_R = 16;

/** Fixed physics timestep. 120 Hz keeps a 60 fps render at 2 substeps. */
const STEP = 1 / 120;
const GRAVITY = 9.81;
/** Per-substep velocity retention. Flesh is heavily damped — a body does not
 *  bounce, it thuds. 0.995 gives ~45 % of initial energy after one second. */
const AIR_DAMP = 0.995;
/** Fraction of horizontal motion destroyed per substep while touching floor. */
const FLOOR_FRICTION = 0.52;
const ITERATIONS = 8;
/** 24 substeps is 200 ms of simulated time per frame. At 8 (66 ms) any frame
 *  slower than ~15 fps hit the cap and the leftover time was thrown away, so a
 *  corpse ran in slow motion and then jumped when the frame rate recovered. */
const MAX_SUBSTEPS = 24;
/** Hard velocity ceiling per substep, so a bad constraint cannot explode the sim. */
const MAX_STEP = 0.15;
/** Below this per-substep displacement the body counts as still. */
const SLEEP_EPS = 0.0009;
const SLEEP_FRAMES = 48;

/**
 * Inverse mass per particle. Only the ratio matters to the solver, but the
 * absolute values are real: pelvis 14 kg, thorax 24, head 5, foot 1.2.
 * A heavier segment moves less when a constraint pulls on it, which is what
 * stops the torso being dragged around by a flopping hand.
 */
const INV = new Float32Array(RG_COUNT);
INV[RG_PELVIS] = 0.071;
INV[RG_CHEST] = 0.042;
INV[RG_HEAD] = 0.2;
INV[RG_SHOULDER_L] = 0.5;
INV[RG_SHOULDER_R] = 0.5;
INV[RG_ELBOW_L] = 0.67;
INV[RG_ELBOW_R] = 0.67;
INV[RG_HAND_L] = 1.67;
INV[RG_HAND_R] = 1.67;
INV[RG_HIP_L] = 0.14;
INV[RG_HIP_R] = 0.14;
INV[RG_KNEE_L] = 0.25;
INV[RG_KNEE_R] = 0.25;
INV[RG_FOOT_L] = 0.83;
INV[RG_FOOT_R] = 0.83;
INV[RG_TOE_L] = 2.5;
INV[RG_TOE_R] = 2.5;

/**
 * Collision sphere radius per particle.
 *
 * These are deliberately a little smaller than the visual geometry. The mesh
 * clamp in `bot-models` lifts the whole corpse so the lowest *vertex* clears the
 * floor; if the spheres were generous the body would hover by that same margin.
 * Slightly tight spheres plus a measured clamp is exact.
 */
const RAD = new Float32Array(RG_COUNT);
RAD[RG_PELVIS] = 0.125;
RAD[RG_CHEST] = 0.14;
RAD[RG_HEAD] = 0.11;
RAD[RG_SHOULDER_L] = 0.072;
RAD[RG_SHOULDER_R] = 0.072;
RAD[RG_ELBOW_L] = 0.052;
RAD[RG_ELBOW_R] = 0.052;
RAD[RG_HAND_L] = 0.045;
RAD[RG_HAND_R] = 0.045;
RAD[RG_HIP_L] = 0.088;
RAD[RG_HIP_R] = 0.088;
RAD[RG_KNEE_L] = 0.07;
RAD[RG_KNEE_R] = 0.07;
RAD[RG_FOOT_L] = 0.052;
RAD[RG_FOOT_R] = 0.052;
RAD[RG_TOE_L] = 0.04;
RAD[RG_TOE_R] = 0.04;

/**
 * Bones. The first group is the skeleton proper; the second group is bracing —
 * clavicles, pelvis width, and the two diagonals that triangulate the torso.
 * Without bracing the thorax collapses onto the pelvis like a hinge, because
 * four rigid distances in a flat plane leave the shape free to shear.
 */
const BONE_PAIRS: readonly (readonly [number, number])[] = [
  [RG_PELVIS, RG_CHEST],
  [RG_CHEST, RG_HEAD],
  [RG_CHEST, RG_SHOULDER_L],
  [RG_CHEST, RG_SHOULDER_R],
  [RG_PELVIS, RG_SHOULDER_L],
  [RG_PELVIS, RG_SHOULDER_R],
  [RG_SHOULDER_L, RG_SHOULDER_R],
  [RG_PELVIS, RG_HIP_L],
  [RG_PELVIS, RG_HIP_R],
  [RG_HIP_L, RG_HIP_R],
  [RG_SHOULDER_L, RG_ELBOW_L],
  [RG_ELBOW_L, RG_HAND_L],
  [RG_SHOULDER_R, RG_ELBOW_R],
  [RG_ELBOW_R, RG_HAND_R],
  [RG_HIP_L, RG_KNEE_L],
  [RG_KNEE_L, RG_FOOT_L],
  [RG_FOOT_L, RG_TOE_L],
  [RG_HIP_R, RG_KNEE_R],
  [RG_KNEE_R, RG_FOOT_R],
  [RG_FOOT_R, RG_TOE_R],
];

/**
 * Hinge joints: `b` is the joint, and it must stay on one side of the `a`→`c`
 * line. `kind` 0 = knee (bends so the knee leads forward), 1 = elbow (bends so
 * the elbow trails backward). The sign is calibrated per-death in `seed`, so a
 * bot that dies with its arms already folded cannot snap inside out on frame 1.
 */
const HINGE_DEFS: readonly { a: number; b: number; c: number; kind: number }[] = [
  { a: RG_HIP_L, b: RG_KNEE_L, c: RG_FOOT_L, kind: 0 },
  { a: RG_HIP_R, b: RG_KNEE_R, c: RG_FOOT_R, kind: 0 },
  { a: RG_SHOULDER_L, b: RG_ELBOW_L, c: RG_HAND_L, kind: 1 },
  { a: RG_SHOULDER_R, b: RG_ELBOW_R, c: RG_HAND_R, kind: 1 },
];

/**
 * Minimum end-to-end span. `frac` is the fraction of the fully-extended span.
 *
 * Knee: 0.42 + 0.40 = 0.82 extended. At 150° of flexion the law of cosines gives
 * sqrt(0.42² + 0.40² − 2·0.42·0.40·cos 30°) = 0.213, i.e. 0.26 of full.
 * Elbow: 0.30 + 0.25 = 0.55 extended; at 140° of flexion, 0.194 → 0.35.
 */
const SPAN_DEFS: readonly { a: number; c: number; frac: number }[] = [
  { a: RG_HIP_L, c: RG_FOOT_L, frac: 0.26 },
  { a: RG_HIP_R, c: RG_FOOT_R, frac: 0.26 },
  { a: RG_SHOULDER_L, c: RG_HAND_L, frac: 0.35 },
  { a: RG_SHOULDER_R, c: RG_HAND_R, frac: 0.35 },
];

interface Bone {
  a: number;
  b: number;
  len: number;
}
interface Span {
  a: number;
  c: number;
  min: number;
}
interface Hinge {
  a: number;
  b: number;
  c: number;
  kind: number;
  /** ±1, calibrated at seed time */
  sign: number;
}

export class Ragdoll {
  readonly x = new Float32Array(RG_COUNT);
  readonly y = new Float32Array(RG_COUNT);
  readonly z = new Float32Array(RG_COUNT);

  private ox = new Float32Array(RG_COUNT);
  private oy = new Float32Array(RG_COUNT);
  private oz = new Float32Array(RG_COUNT);

  private bones: Bone[] = BONE_PAIRS.map(([a, b]) => ({ a, b, len: 0.1 }));
  private spans: Span[] = SPAN_DEFS.map((s) => ({ a: s.a, c: s.c, min: 0 }));
  private hinges: Hinge[] = HINGE_DEFS.map((h) => ({ ...h, sign: 1 }));

  private accum = 0;
  private still = 0;
  /** Simulated seconds since this death began — the settle cap reads it. */
  private age = 0;
  settled = false;

  /** True once `seed` has run for the current death. */
  ready = false;

  /**
   * Take the current world-space joint positions and start simulating.
   *
   * Bone lengths are *measured* from the pose the bot died in rather than
   * authored, so the ragdoll inherits the living rig's proportions exactly and
   * there is no pop at the transition — the first frame of physics is identical
   * to the last frame of animation.
   */
  seed(flat: Float32Array): void {
    for (let i = 0; i < RG_COUNT; i++) {
      const x = flat[i * 3];
      const y = flat[i * 3 + 1];
      const z = flat[i * 3 + 2];
      this.x[i] = this.ox[i] = x;
      this.y[i] = this.oy[i] = y;
      this.z[i] = this.oz[i] = z;
    }

    for (const b of this.bones) b.len = Math.max(0.02, this.dist(b.a, b.b));
    for (const s of this.spans) s.min = this.dist(s.a, s.c) * this.fracOf(s);

    /* Calibrate each hinge against the pose it died in. `perp` is the joint's
       offset from the a→c line; whichever side it is on now is the side it must
       stay on, so a bot killed mid-reload cannot flip its elbows inside out. */
    const [ux, uy, uz] = this.bodyUp();
    const [rx, ry, rz] = this.bodyRight(ux, uy, uz);
    const fx = uy * rz - uz * ry;
    const fy = uz * rx - ux * rz;
    const fz = ux * ry - uy * rx;

    for (const h of this.hinges) {
      /* Reset first. The `continue` below used to leave `sign` at whatever the
         *previous* death calibrated, so a degenerate limb inherited a stale
         direction across deaths. */
      h.sign = 1;
      const px = this.x[h.c] - this.x[h.a];
      const py = this.y[h.c] - this.y[h.a];
      const pz = this.z[h.c] - this.z[h.a];
      const l2 = px * px + py * py + pz * pz;
      if (l2 < 1e-8) continue;
      const t = ((this.x[h.b] - this.x[h.a]) * px + (this.y[h.b] - this.y[h.a]) * py +
        (this.z[h.b] - this.z[h.a]) * pz) / l2;
      const mx = this.x[h.b] - this.x[h.a] - px * t;
      const my = this.y[h.b] - this.y[h.a] - py * t;
      const mz = this.z[h.b] - this.z[h.a] - pz * t;
      /* Knee leads forward (−Z of the body frame), elbow trails backward (+Z). */
      const s = h.kind === 0 ? -1 : 1;
      const d = (mx * fx + my * fy + mz * fz) * s;
      h.sign = d < 0 ? -1 : 1;
    }

    this.accum = 0;
    this.still = 0;
    this.age = 0;
    this.settled = false;
    this.ready = true;
  }

  /**
   * Inject velocity at a particle, in m/s.
   *
   * Verlet stores position only, so an impulse is a displacement of the previous
   * position: v = (x − ox) / dt ⇒ ox = x − v·dt.
   */
  kick(i: number, vx: number, vy: number, vz: number): void {
    this.ox[i] -= vx * STEP;
    this.oy[i] -= vy * STEP;
    this.oz[i] -= vz * STEP;
  }

  /** Advance by `dt` seconds of real time, in fixed substeps. */
  advance(dt: number, solids: readonly AABB[]): void {
    if (!this.ready || this.settled) return;
    this.accum += dt;
    if (this.accum > 0.25) this.accum = 0.25;
    let n = 0;
    while (this.accum >= STEP && n < MAX_SUBSTEPS) {
      this.substep(solids);
      this.accum -= STEP;
      n++;
    }
    /* Clamp the backlog, never discard it. Keeping the remainder is what makes
       the motion smooth across a slow frame; the ceiling only exists so a
       pathological `dt` cannot spiral. */
    if (this.accum > STEP * MAX_SUBSTEPS) this.accum = STEP * MAX_SUBSTEPS;
  }

  private substep(solids: readonly AABB[]): void {
    /* ---- integrate --------------------------------------------------- */
    for (let i = 0; i < RG_COUNT; i++) {
      let vx = (this.x[i] - this.ox[i]) * AIR_DAMP;
      let vy = (this.y[i] - this.oy[i]) * AIR_DAMP;
      let vz = (this.z[i] - this.oz[i]) * AIR_DAMP;
      const sp = Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
      if (sp > MAX_STEP) {
        const k = MAX_STEP / sp;
        vx *= k;
        vy *= k;
        vz *= k;
      }
      this.ox[i] = this.x[i];
      this.oy[i] = this.y[i];
      this.oz[i] = this.z[i];
      this.x[i] += vx;
      this.y[i] += vy - GRAVITY * STEP * STEP;
      this.z[i] += vz;
    }

    /* ---- constraints -------------------------------------------------- */
    for (let it = 0; it < ITERATIONS; it++) {
      for (const b of this.bones) this.solveBone(b);
      if (it < ITERATIONS - 2) {
        for (const s of this.spans) this.solveSpan(s);
        for (const h of this.hinges) this.solveHinge(h);
      }
    }

    /* ---- collision ---------------------------------------------------- */
    this.collide(solids);
    /* One more constraint pass so penetration correction does not leave the
       bones stretched. */
    for (let it = 0; it < 2; it++) {
      for (const b of this.bones) this.solveBone(b);
    }

    /* ---- sleep -------------------------------------------------------- */
    /* Measured *after* the constraints, from the final position against the
       position at the start of the substep. The old test sampled velocity on the
       way in, before any constraint ran, so a limb thrashing against a limit was
       invisible to it — and a corpse that never sleeps is a corpse that never
       stops moving. */
    let drift = 0;
    for (let i = 0; i < RG_COUNT; i++) {
      const d =
        Math.abs(this.x[i] - this.ox[i]) +
        Math.abs(this.y[i] - this.oy[i]) +
        Math.abs(this.z[i] - this.oz[i]);
      if (d > drift) drift = d;
    }
    this.age += STEP;
    if (drift < SLEEP_EPS) {
      if (++this.still > SLEEP_FRAMES) this.settled = true;
    } else {
      this.still = 0;
    }
    /* Hard cap. A body still moving after nine seconds is stuck in a constraint
       loop, not settling; stop paying for it. */
    if (this.age > 9) this.settled = true;
  }

  private solveBone(b: Bone): void {
    let dx = this.x[b.b] - this.x[b.a];
    let dy = this.y[b.b] - this.y[b.a];
    let dz = this.z[b.b] - this.z[b.a];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    const diff = (d - b.len) / d;
    const wa = INV[b.a];
    const wb = INV[b.b];
    const tot = wa + wb;
    if (tot <= 0) return;
    const ka = diff * (wa / tot);
    const kb = diff * (wb / tot);
    dx *= 1;
    this.x[b.a] += dx * ka;
    this.y[b.a] += dy * ka;
    this.z[b.a] += dz * ka;
    this.x[b.b] -= dx * kb;
    this.y[b.b] -= dy * kb;
    this.z[b.b] -= dz * kb;
  }

  /** Enforce a minimum end-to-end distance (a joint's flexion limit). */
  private solveSpan(s: Span): void {
    const dx = this.x[s.c] - this.x[s.a];
    const dy = this.y[s.c] - this.y[s.a];
    const dz = this.z[s.c] - this.z[s.a];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= s.min * s.min || d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    const diff = (d - s.min) / d;
    const wa = INV[s.a];
    const wc = INV[s.c];
    const tot = wa + wc;
    if (tot <= 0) return;
    this.x[s.a] += dx * diff * (wa / tot);
    this.y[s.a] += dy * diff * (wa / tot);
    this.z[s.a] += dz * diff * (wa / tot);
    this.x[s.c] -= dx * diff * (wc / tot);
    this.y[s.c] -= dy * diff * (wc / tot);
    this.z[s.c] -= dz * diff * (wc / tot);
  }

  /**
   * Keep the joint on the anatomically correct side of the a→c line.
   *
   * A distance-only ragdoll lets a knee invert: the bone lengths are still
   * satisfied, but the joint pops through to the wrong side and the leg reads as
   * broken. Mirroring the perpendicular component back is a hard constraint and
   * converges in a couple of iterations.
   */
  private solveHinge(h: Hinge): void {
    const [ux, uy, uz] = this.bodyUp();
    const [rx, ry, rz] = this.bodyRight(ux, uy, uz);
    const fx = (uy * rz - uz * ry) * (h.kind === 0 ? -1 : 1) * h.sign;
    const fy = (uz * rx - ux * rz) * (h.kind === 0 ? -1 : 1) * h.sign;
    const fz = (ux * ry - uy * rx) * (h.kind === 0 ? -1 : 1) * h.sign;

    const ax = this.x[h.c] - this.x[h.a];
    const ay = this.y[h.c] - this.y[h.a];
    const az = this.z[h.c] - this.z[h.a];
    const al2 = ax * ax + ay * ay + az * az;
    if (al2 < 1e-8) return;

    const bx = this.x[h.b] - this.x[h.a];
    const by = this.y[h.b] - this.y[h.a];
    const bz = this.z[h.b] - this.z[h.a];
    const t = (bx * ax + by * ay + bz * az) / al2;

    /* Perpendicular offset of the joint from the line. */
    const mx = bx - ax * t;
    const my = by - ay * t;
    const mz = bz - az * t;
    const dot = mx * fx + my * fy + mz * fz;
    /* Deadzone. A nearly straight limb puts the joint within a few tenths of a
       millimetre of the line, and without this the test flips side on numerical
       noise every substep — a limb twitching back and forth forever, which is
       the "dancing" corpse. */
    if (dot >= -1e-4) return;

    /* Mirror the perpendicular component across the a→c line.
       This preserves both incident bone lengths *exactly* — |ax·t ± m|² is
       |ax·t|² + |m|² either way — so it never fights the bone pass and does not
       need relaxing. What it cannot fix is a joint whose allowed side is itself
       unstable, which is why the sign above is calibrated once at seed. */
    this.x[h.b] = this.x[h.a] + ax * t - mx;
    this.y[h.b] = this.y[h.a] + ay * t - my;
    this.z[h.b] = this.z[h.a] + az * t - mz;
  }

  private collide(solids: readonly AABB[]): void {
    for (let i = 0; i < RG_COUNT; i++) {
      const r = RAD[i];

      /* Floor. Friction is applied by pulling the *previous* position toward
         the current one, which is how Verlet expresses a velocity change. */
      if (this.y[i] < r) {
        this.y[i] = r;
        this.ox[i] += (this.x[i] - this.ox[i]) * (1 - FLOOR_FRICTION);
        this.oz[i] += (this.z[i] - this.oz[i]) * (1 - FLOOR_FRICTION);
        if (this.oy[i] < this.y[i]) this.oy[i] = this.y[i];
      }

      for (let s = 0; s < solids.length; s++) {
        const b = solids[s];
        if (this.y[i] - r > b.maxY || this.y[i] + r < b.minY) continue;
        const cx = Math.max(b.minX, Math.min(b.maxX, this.x[i]));
        const cy = Math.max(b.minY, Math.min(b.maxY, this.y[i]));
        const cz = Math.max(b.minZ, Math.min(b.maxZ, this.z[i]));
        let dx = this.x[i] - cx;
        let dy = this.y[i] - cy;
        let dz = this.z[i] - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const k = (r - d) / d;
          this.x[i] += dx * k;
          this.y[i] += dy * k;
          this.z[i] += dz * k;
        } else {
          /* Centre is inside the box — eject along the nearest face. */
          const ex = Math.min(this.x[i] - b.minX, b.maxX - this.x[i]);
          const ey = Math.min(this.y[i] - b.minY, b.maxY - this.y[i]);
          const ez = Math.min(this.z[i] - b.minZ, b.maxZ - this.z[i]);
          if (ex <= ey && ex <= ez) {
            this.x[i] += this.x[i] - b.minX < b.maxX - this.x[i] ? -(ex + r) : ex + r;
          } else if (ez <= ey) {
            this.z[i] += this.z[i] - b.minZ < b.maxZ - this.z[i] ? -(ez + r) : ez + r;
          } else {
            this.y[i] += this.y[i] - b.minY < b.maxY - this.y[i] ? -(ey + r) : ey + r;
          }
        }
      }
    }
  }

  private dist(a: number, b: number): number {
    const dx = this.x[a] - this.x[b];
    const dy = this.y[a] - this.y[b];
    const dz = this.z[a] - this.z[b];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  private fracOf(s: Span): number {
    for (let i = 0; i < SPAN_DEFS.length; i++) {
      if (SPAN_DEFS[i].a === s.a && SPAN_DEFS[i].c === s.c) return SPAN_DEFS[i].frac;
    }
    return 0.3;
  }

  /** Unit vector pelvis → chest, i.e. the body's own up axis. */
  private bodyUp(): [number, number, number] {
    let ux = this.x[RG_CHEST] - this.x[RG_PELVIS];
    let uy = this.y[RG_CHEST] - this.y[RG_PELVIS];
    let uz = this.z[RG_CHEST] - this.z[RG_PELVIS];
    const l = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
    ux /= l;
    uy /= l;
    uz /= l;
    return [ux, uy, uz];
  }

  /** Left hip → right hip, orthogonalised against `up`. */
  private bodyRight(ux: number, uy: number, uz: number): [number, number, number] {
    let rx = this.x[RG_HIP_R] - this.x[RG_HIP_L];
    let ry = this.y[RG_HIP_R] - this.y[RG_HIP_L];
    let rz = this.z[RG_HIP_R] - this.z[RG_HIP_L];
    const d = rx * ux + ry * uy + rz * uz;
    rx -= ux * d;
    ry -= uy * d;
    rz -= uz * d;
    const l = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
    rx /= l;
    ry /= l;
    rz /= l;
    return [rx, ry, rz];
  }
}
