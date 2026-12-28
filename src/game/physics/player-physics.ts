/**
 * GoldSrc-accurate movement + swept AABB collision.
 * Pure functions over plain vectors: no three.js, no allocation.
 */
import {
  AIR_ACCEL,
  AIR_MAX_WISH,
  CEILING_Y,
  CROUCH_SPEED_MULT,
  EYE_CROUCH,
  EYE_STAND,
  FRICTION,
  GRAVITY,
  GROUND_ACCEL,
  H_CROUCH,
  H_STAND,
  JUMP_VEL,
  PLAYER_RADIUS,
  SCOPE_SPEED_MULT,
  STOP_SPEED,
  WALK_SPEED_MULT,
} from '../constants';
import { BOUNDS_CLAMP } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { bodyFree, solidUnder, STEP_HEIGHT, supportTop, wayOff } from '../map/walk';
import type { AABB } from '../types';
import type { V3 } from '../math/pool';

const MOON_GRAVITY = 8;
const MOON_JUMP = Math.sqrt(2 * MOON_GRAVITY * 2.9);

export interface PlayerBody {
  /** Moon second: soft gravity and a 2.9 m jump. */
  floaty?: boolean;
  pos: V3;
  vel: V3;
  grounded: boolean;
  crouching: boolean;
  height: number;
  eye: number;
  crouchBlend: number;
  jumpCooldown: number;
  /** Downward impact speed on the exact tick the player lands (0 otherwise). */
  landedSpeed: number;
  /** Pulling up onto a ledge; the body follows this instead of the controls. */
  climb: Climb | null;
  /** Seconds of slide left, 0 when not sliding, and the direction it is locked to. */
  slideT: number;
  slideX: number;
  slideZ: number;
  slideWait: number;
  /** Afloat in deep water. */
  swimming: boolean;
  heldCrouch: boolean;
  /** Floor height the body last stood at: ledges are measured from here, not from the top of a jump. */
  stoodAt: number;
}

/**
 * `up`: a push up onto something chest high. `haul`: hanging by the hands
 * first. `over`: across something thin, a sill or a railing, and down the other side.
 */
export type ClimbKind = 'up' | 'haul' | 'over';

export interface Ledge {
  kind: ClimbKind;
  /** Where the feet end up. */
  to: V3;
  /** The far side is too low to stand up in, such as a window. */
  low: boolean;
  /** Direction of travel, and the edge the hands hold. */
  nx: number;
  nz: number;
  edge: V3;
}

export interface Climb extends Ledge {
  t: number;
  from: V3;
}

export const CLIMB_TIME: Record<ClimbKind, number> = { up: 0.45, haul: 0.8, over: 0.52 };
/** Ledges above a jump and within reach of the arms, in metres above the feet. */
const CLIMB_MIN = 0.95;
/** Above this the arms have to pull the whole body up. */
const HAUL_FROM = 1.55;
const CLIMB_MAX = 2.3;
/** Caught out of a jump: this far over the feet, and never this far over the floor jumped from. */
const GRAB_MAX = 1.95;
const GRAB_TOP = 2.9;
/** A swimmer is already hanging at the edge. */
const CLIMB_MAX_SWIM = 2.15;
/** The far side has to be this much lower to count as going over, and no further than this away. */
const OVER_DROP = 0.45;
const OVER_DEPTHS = [0.8, 1.05, 1.3, 1.55];
const OVER_SPEED = 3.4;
/** No going over the walls round the map. */
const OVER_WALL_MAX = 1.6;

export const SLIDE_TIME = 0.7;
const SLIDE_COOLDOWN = 1.5;
/** Fraction of running speed needed to start, and the burst it starts with. */
const SLIDE_FROM = 0.75;
const SLIDE_BURST = 1.35;

export const SWIM_SPEED = 0.55;
const SWIM_RISE = 2.4;
/** Water this deep over the feet lifts you off them; less than the second puts you back. */
const SWIM_DEPTH = 1.35;
const STAND_DEPTH = 1.1;
/** Eyes ride this far above the surface when floating. */
const FLOAT_EYE = 0.12;

export function createBody(x: number, z: number, y = 0): PlayerBody {
  return {
    pos: { x, y, z },
    vel: { x: 0, y: 0, z: 0 },
    grounded: true,
    crouching: false,
    height: H_STAND,
    eye: EYE_STAND,
    crouchBlend: 0,
    jumpCooldown: 0,
    landedSpeed: 0,
    climb: null,
    slideT: 0,
    slideX: 0,
    slideZ: 0,
    slideWait: 0,
    swimming: false,
    heldCrouch: false,
    stoodAt: y,
  };
}

export interface MoveInput {
  wishX: number;
  wishZ: number;
  wishSpeed: number;
  jump: boolean;
  crouch: boolean;
  walk: boolean;
  scoped: boolean;
  maxSpeed: number;
  /** Climbing and sliding are allowed on this map. */
  agile?: boolean;
  /** Jump is held down: catch a ledge that comes within reach. */
  grab?: boolean;
  /** Height of the water surface here, or undefined on dry land. */
  surface?: number;
  /** Where a swimmer is heading up or down, -1..1. */
  swimY?: number;
}

/** overlapping AABB test for the player capsule approximation */
function overlaps(
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
  b: AABB,
): boolean {
  return (
    px + r > b.minX &&
    px - r < b.maxX &&
    pz + r > b.minZ &&
    pz - r < b.maxZ &&
    py + h > b.minY &&
    py < b.maxY
  );
}

/** Axis-separated sweep. Mutates pos + vel. Returns true if blocked on that axis. */
function moveAxis(
  body: PlayerBody,
  axis: 'x' | 'z',
  delta: number,
  solids: AABB[],
  r: number,
  h: number,
): boolean {
  if (delta === 0) return false;
  const p = body.pos;
  p[axis] += delta;
  let blocked = false;
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (!overlaps(p.x, p.y, p.z, r, h, b)) continue;
    // Walk up onto low ledges (stair treads) when there is headroom above them.
    if (
      body.grounded &&
      b.maxY - p.y <= STEP_HEIGHT &&
      bodyFree(solids, p.x, b.maxY, p.z, r, h)
    ) {
      p.y = b.maxY;
      continue;
    }
    blocked = true;
    if (axis === 'x') {
      p.x = delta > 0 ? b.minX - r - 1e-4 : b.maxX + r + 1e-4;
      body.vel.x = 0;
    } else {
      p.z = delta > 0 ? b.minZ - r - 1e-4 : b.maxZ + r + 1e-4;
      body.vel.z = 0;
    }
  }
  return blocked;
}

function verticalMove(body: PlayerBody, delta: number, solids: AABB[], r: number, h: number): void {
  const p = body.pos;
  const prevY = p.y;
  p.y += delta;
  body.grounded = false;

  // floor
  if (p.y <= 0) {
    p.y = 0;
    if (body.vel.y < 0) body.vel.y = 0;
    body.grounded = true;
  }
  // ceiling clamp — never clip through the low stone slab
  if (p.y + h > CEILING_Y) {
    p.y = CEILING_Y - h;
    if (body.vel.y > 0) body.vel.y = 0;
  }
  // head bump on the underside of a floor, balcony or door frame
  if (delta > 0) {
    for (let i = 0; i < solids.length; i++) {
      const b = solids[i];
      if (prevY + h <= b.minY + 1e-3 && overlaps(p.x, p.y, p.z, r, h, b)) {
        p.y = b.minY - h;
        if (body.vel.y > 0) body.vel.y = 0;
      }
    }
  }
  // standing on brick / stone tops (only when descending onto the top face, not side-snapping)
  if (delta <= 0) {
    for (let i = 0; i < solids.length; i++) {
      const b = solids[i];
      if (b.maxY > CEILING_Y - 0.15) continue;
      if (
        p.x + r > b.minX &&
        p.x - r < b.maxX &&
        p.z + r > b.minZ &&
        p.z - r < b.maxZ &&
        prevY >= b.maxY - 0.1 &&
        p.y <= b.maxY
      ) {
        p.y = b.maxY;
        if (body.vel.y < 0) body.vel.y = 0;
        body.grounded = true;
      }
    }
  }
}

/** True if standing up to H_STAND at the current position fits cleanly beneath the ceiling and solids. */
function canStand(body: PlayerBody, solids: AABB[]): boolean {
  if (body.pos.y + H_STAND > CEILING_Y) return false;
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (overlaps(body.pos.x, body.pos.y, body.pos.z, PLAYER_RADIUS, H_STAND, b)) {
      return false;
    }
  }
  return true;
}

/** Speed a body slides off a top it may not stand on (wall crowns, roofs). */
const SLIDE_OFF_SPEED = 4;

function slideOff(body: PlayerBody, b: AABB, solids: AABB[], r: number, h: number, dt: number): void {
  const p = body.pos;
  const dir = wayOff(solids, b, p.x, p.y, p.z, r, h);
  if (dir < 0) return;
  body.grounded = false;
  const push = (dir % 2 === 0 ? -1 : 1) * SLIDE_OFF_SPEED * dt;
  moveAxis(body, dir < 2 ? 'x' : 'z', push, solidsNear(solids, p.x, p.z), r, h);
}

/** Panes are no obstacle to somebody who has made up their mind. */
const solidOnly = (near: AABB[]): AABB[] => near.filter((b) => b.mat !== 'glass' || b.name?.startsWith('Drive'));

/** The ledge, sill or railing in front of a body, if it could get up or over it from here. */
export function findLedge(body: PlayerBody, wishX: number, wishZ: number, allSolids: AABB[]): Ledge | null {
  const wl = Math.hypot(wishX, wishZ);
  if (wl < 0.01) return null;
  const nx = wishX / wl;
  const nz = wishZ / wl;
  const p = body.pos;
  const r = PLAYER_RADIUS;
  const highest = body.swimming ? p.y + CLIMB_MAX_SWIM : body.grounded ? p.y + CLIMB_MAX : Math.min(p.y + GRAB_MAX, body.stoodAt + GRAB_TOP);
  const lowest = p.y + (body.grounded || body.swimming ? CLIMB_MIN : 0.3);
  const solidsAt = (x: number, z: number): AABB[] => solidOnly(solidsNear(allSolids, x, z));
  for (const reach of [0.4, 0.62]) {
    const x = p.x + nx * (r + reach);
    const z = p.z + nz * (r + reach);
    const near = solidsAt(x, z);
    const top = supportTop(near, x, z, 0.05, highest);
    if (top < lowest) continue;
    // Room to rise straight up before moving in over the edge.
    if (!bodyFree(solidsAt(p.x, p.z), p.x, p.y + 0.02, p.z, r * 0.9, top - p.y + H_CROUCH)) continue;
    const edge = { x: p.x + nx * (r + 0.12), y: top, z: p.z + nz * (r + 0.12) };
    const under = solidUnder(near, x, z, 0.05, top);
    const over = under?.noStand && top - body.stoodAt > OVER_WALL_MAX ? null : farSide(p, nx, nz, top, reach + r, solidsAt);
    if (over) return { kind: 'over', to: over, low: true, nx, nz, edge };
    if (solidUnder(near, x, z, r, top)?.noStand) continue;
    const low = !bodyFree(near, x, top, z, r, H_STAND);
    if (low && !bodyFree(near, x, top, z, r, H_CROUCH)) continue;
    return { kind: top - p.y > HAUL_FROM ? 'haul' : 'up', to: { x, y: top, z }, low, nx, nz, edge };
  }
  return null;
}

/** Somewhere past a thin obstacle where a body can drop down. */
function farSide(p: V3, nx: number, nz: number, top: number, start: number, solidsAt: (x: number, z: number) => AABB[]): V3 | null {
  const r = PLAYER_RADIUS;
  for (const depth of [start, ...OVER_DEPTHS.map((d) => d + r)]) {
    const x = p.x + nx * depth;
    const z = p.z + nz * depth;
    const near = solidsAt(x, z);
    if (!bodyFree(near, x, top + 0.02, z, r * 0.8, H_CROUCH)) return null;
    if (depth === start || x < BOUNDS_CLAMP.minX || x > BOUNDS_CLAMP.maxX || z < BOUNDS_CLAMP.minZ || z > BOUNDS_CLAMP.maxZ) continue;
    if (supportTop(near, x, z, r, top + 0.05) < top - OVER_DROP) return { x, y: top + 0.02, z };
  }
  return null;
}

/** Look for a ledge in front and start going up or over it. */
function tryClimb(body: PlayerBody, input: MoveInput, allSolids: AABB[]): boolean {
  const ledge = findLedge(body, input.wishX, input.wishZ, allSolids);
  if (!ledge) return false;
  const p = body.pos;
  body.climb = { ...ledge, t: 0, from: { x: p.x, y: p.y, z: p.z } };
  body.slideT = 0;
  body.grounded = false;
  body.swimming = false;
  body.vel.x = body.vel.y = body.vel.z = 0;
  return true;
}

const ease = (k: number): number => {
  const t = Math.max(0, Math.min(1, k));
  return t * t * (3 - 2 * t);
};

function stepClimb(body: PlayerBody, c: Climb, allSolids: AABB[], dt: number): void {
  c.t += dt / CLIMB_TIME[c.kind];
  const k = Math.min(1, c.t);
  const p = body.pos;
  let up: number;
  let over: number;
  if (c.kind === 'haul') {
    // Hang a moment, pull, then swing a knee up.
    up = k < 0.22 ? 0.06 * ease(k / 0.22) : 0.06 + 0.94 * ease((k - 0.22) / 0.55);
    over = ease((k - 0.62) / 0.38);
  } else if (c.kind === 'over') {
    up = ease(k / 0.5);
    over = ease((k - 0.22) / 0.95) / ease(0.78 / 0.95);
  } else {
    const u = Math.min(1, k / 0.65);
    up = 1 - (1 - u) * (1 - u);
    over = Math.max(0, (k - 0.5) / 0.5);
  }
  p.y = c.from.y + (c.to.y - c.from.y) * up;
  p.x = c.from.x + (c.to.x - c.from.x) * over;
  p.z = c.from.z + (c.to.z - c.from.z) * over;
  setPosture(body, k > 0.2, dt);
  if (k < 1) return;
  body.climb = null;
  body.jumpCooldown = 0.2;
  // Whatever it was may have moved meanwhile: a door, or the whole house.
  if (!bodyFree(solidOnly(solidsNear(allSolids, p.x, p.z)), p.x, p.y, p.z, PLAYER_RADIUS * (c.kind === 'over' ? 0.8 : 1), H_CROUCH)) {
    p.x = c.from.x;
    p.y = c.from.y;
    p.z = c.from.z;
  } else if (c.kind === 'over') {
    // Out the other side at a run, and falling.
    body.vel.x = c.nx * OVER_SPEED;
    body.vel.z = c.nz * OVER_SPEED;
    body.stoodAt = p.y;
  } else {
    body.grounded = true;
  }
}

function setPosture(body: PlayerBody, crouch: boolean, dt: number): number {
  body.crouching = crouch;
  body.crouchBlend += ((crouch ? 1 : 0) - body.crouchBlend) * (1 - Math.exp((body.slideT > 0 ? -34 : -16) * dt));
  const h = H_STAND + (H_CROUCH - H_STAND) * body.crouchBlend;
  body.height = h;
  body.eye = EYE_STAND + (EYE_CROUCH - EYE_STAND) * body.crouchBlend;
  return h;
}

function clampToMap(body: PlayerBody): void {
  if (body.pos.x < BOUNDS_CLAMP.minX) body.pos.x = BOUNDS_CLAMP.minX;
  else if (body.pos.x > BOUNDS_CLAMP.maxX) body.pos.x = BOUNDS_CLAMP.maxX;
  if (body.pos.z < BOUNDS_CLAMP.minZ) body.pos.z = BOUNDS_CLAMP.minZ;
  else if (body.pos.z > BOUNDS_CLAMP.maxZ) body.pos.z = BOUNDS_CLAMP.maxZ;
}

/** Slow, floaty, and in any direction. Left alone, a body drifts up until its eyes are out. */
function stepSwim(body: PlayerBody, input: MoveInput, surface: number, solids: AABB[], dt: number): void {
  const v = body.vel;
  const h = setPosture(body, body.crouchBlend > 0.05 && !canStand(body, solids), dt);
  const wl = Math.hypot(input.wishX, input.wishZ);
  const speed = wl > 0.01 ? (input.wishSpeed > 0 ? input.wishSpeed : input.maxSpeed) * SWIM_SPEED : 0;
  const drag = 1 - Math.exp(-4 * dt);
  v.x += ((wl > 0.01 ? (input.wishX / wl) * speed : 0) - v.x) * drag;
  v.z += ((wl > 0.01 ? (input.wishZ / wl) * speed : 0) - v.z) * drag;
  const floatAt = surface + FLOAT_EYE - body.eye;
  const want = Math.max(-1, Math.min(1, input.swimY ?? 0));
  const below = floatAt - body.pos.y;
  const rise = want !== 0 ? want * SWIM_RISE : Math.min(0.7, below * 2);
  v.y += (rise - v.y) * (1 - Math.exp(-6 * dt));
  if (v.y > 0) v.y = Math.min(v.y, Math.max(0, below) / dt);
  const p = body.pos;
  const x = p.x;
  const z = p.z;
  moveAxis(body, 'x', v.x * dt, solids, PLAYER_RADIUS, h);
  moveAxis(body, 'z', v.z * dt, solids, PLAYER_RADIUS, h);
  // Feet find the pool steps: without this a floating body stops dead at the first one.
  if (speed > 0 && Math.hypot(p.x - x, p.z - z) < speed * dt * 0.3) {
    const nx = p.x + (input.wishX / wl) * 0.12;
    const nz = p.z + (input.wishZ / wl) * 0.12;
    const top = supportTop(solids, nx, nz, PLAYER_RADIUS, p.y + STEP_HEIGHT + 0.05);
    if (top > p.y + 0.01 && bodyFree(solids, nx, top, nz, PLAYER_RADIUS, h)) {
      p.x = nx;
      p.y = top;
      p.z = nz;
    }
  }
  verticalMove(body, v.y * dt, solids, PLAYER_RADIUS, h);
}

/**
 * One fixed 1/60 s step of player movement.
 * Friction → acceleration → jump → gravity → swept collision.
 */
export function stepPlayer(
  body: PlayerBody,
  input: MoveInput,
  allSolids: AABB[],
  dt: number,
): void {
  const solids = solidsNear(allSolids, body.pos.x, body.pos.z);
  const v = body.vel;
  const wasGrounded = body.grounded;
  const preVy = v.y;
  body.landedSpeed = 0;
  const pressedCrouch = input.crouch && !body.heldCrouch;
  body.heldCrouch = input.crouch;
  body.slideWait = Math.max(0, body.slideWait - dt);
  if (wasGrounded) body.stoodAt = body.pos.y;

  if (body.climb) {
    stepClimb(body, body.climb, allSolids, dt);
    clampToMap(body);
    return;
  }
  const depth = input.surface === undefined ? 0 : input.surface - body.pos.y;
  body.swimming = depth > (body.swimming ? STAND_DEPTH : SWIM_DEPTH);
  if (input.agile && (input.jump || (input.grab && !body.grounded && !body.swimming && v.y < 2.6)) && tryClimb(body, input, allSolids)) return;
  if (body.swimming && input.surface !== undefined) {
    body.slideT = 0;
    stepSwim(body, input, input.surface, solids, dt);
    clampToMap(body);
    return;
  }

  /* ----------------------------------------------------------- slide */
  if (input.agile && pressedCrouch && body.grounded && body.slideWait <= 0) {
    const run = Math.hypot(v.x, v.z);
    if (run > input.maxSpeed * SLIDE_FROM) {
      body.slideT = SLIDE_TIME;
      body.slideWait = SLIDE_TIME + SLIDE_COOLDOWN;
      body.slideX = v.x / run;
      body.slideZ = v.z / run;
    }
  }
  if (body.slideT > 0) {
    body.slideT = Math.max(0, body.slideT - dt);
    // Stopped by a wall, off a ledge, or jumped out of.
    if (!body.grounded || input.jump || v.x * body.slideX + v.z * body.slideZ < 1) body.slideT = 0;
  }
  const sliding = body.slideT > 0;

  /* ------------------------------------------------ crouch posture blend */
  const wantCrouch = sliding || input.crouch || (body.crouchBlend > 0.05 && !canStand(body, solids));
  const h = setPosture(body, wantCrouch, dt);

  /* ------------------------------------------------------ wish speed */
  const mult = wantCrouch
    ? CROUCH_SPEED_MULT
    : input.scoped
      ? SCOPE_SPEED_MULT
      : input.walk
        ? WALK_SPEED_MULT
        : 1.0;
  // Honor analog joystick / sprint-aid wishSpeed when provided; fall back to weapon maxSpeed.
  const baseSpeed = input.wishSpeed > 0 ? input.wishSpeed : input.maxSpeed;
  let wishSpeed = baseSpeed * mult;
  if (!body.grounded) wishSpeed = Math.min(wishSpeed, AIR_MAX_WISH);

  /* --------------------------------------------------------- friction */
  const speed = Math.hypot(v.x, v.z);
  if (body.grounded && speed > 0.0001 && !sliding) {
    const control = Math.max(speed, STOP_SPEED);
    const drop = control * FRICTION * dt;
    const scale = Math.max(0, speed - drop) / speed;
    v.x *= scale;
    v.z *= scale;
  }

  /* ----------------------------------------------------- acceleration */
  const wx = input.wishX;
  const wz = input.wishZ;
  const wl = Math.hypot(wx, wz);
  if (sliding) {
    const k = body.slideT / SLIDE_TIME;
    const pace = input.maxSpeed * (CROUCH_SPEED_MULT + (SLIDE_BURST - CROUCH_SPEED_MULT) * Math.sqrt(k));
    v.x = body.slideX * pace;
    v.z = body.slideZ * pace;
  } else if (wl > 0.0001) {
    const nx = wx / wl;
    const nz = wz / wl;
    const currentSpeed = v.x * nx + v.z * nz;
    const addSpeed = wishSpeed - currentSpeed;
    if (addSpeed > 0) {
      const accel = body.grounded ? GROUND_ACCEL : AIR_ACCEL;
      const accelSpeed = Math.min(accel * dt * wishSpeed, addSpeed);
      v.x += accelSpeed * nx;
      v.z += accelSpeed * nz;
    }
  }

  /* ------------------------------------------------------------- jump */
  body.jumpCooldown = Math.max(0, body.jumpCooldown - dt);
  let jumpedThisStep = false;
  if (input.jump && body.grounded && body.jumpCooldown <= 0) {
    v.y = body.floaty ? MOON_JUMP : JUMP_VEL;
    body.grounded = false;
    body.jumpCooldown = 0.12;
    jumpedThisStep = true;
  }

  /* ----------------------------------------------------------- gravity */
  /* Skip gravity on the launch tick so jump apex matches JUMP_HEIGHT. */
  if (!body.grounded && !jumpedThisStep) v.y -= (body.floaty ? MOON_GRAVITY : GRAVITY) * dt;
  else if (v.y < 0) v.y = 0;

  /* -------------------------------------------------- swept collision */
  const r = PLAYER_RADIUS;
  const dx = v.x * dt;
  const dz = v.z * dt;
  moveAxis(body, 'x', dx, solids, r, h);
  moveAxis(body, 'z', dz, solids, r, h);
  verticalMove(body, v.y * dt, solids, r, h);

  // Walking down stairs: stay on the treads instead of hopping off each one.
  if (wasGrounded && !body.grounded && !jumpedThisStep) {
    const top = supportTop(solids, body.pos.x, body.pos.z, r, body.pos.y + 0.01);
    if (body.pos.y - top <= STEP_HEIGHT) {
      body.pos.y = top;
      v.y = 0;
      body.grounded = true;
    }
  }
  if (body.grounded && body.pos.y > 0) {
    const under = solidUnder(solids, body.pos.x, body.pos.z, r, body.pos.y);
    if (under?.noStand) slideOff(body, under, allSolids, r, h, dt);
  }

  // Hard outer-arena safety clamp (never escape shell on extreme frame spikes)
  clampToMap(body);

  if (!wasGrounded && body.grounded && preVy < -1.8) {
    body.landedSpeed = -preVy;
  }
}

/** Resolve a static body out of solids (used on spawn). */
export function unstuck(body: PlayerBody, allSolids: AABB[]): void {
  const solids = solidsNear(allSolids, body.pos.x, body.pos.z);
  for (let iter = 0; iter < 4; iter++) {
    let moved = false;
    for (let i = 0; i < solids.length; i++) {
      const b = solids[i];
      if (!overlaps(body.pos.x, body.pos.y, body.pos.z, PLAYER_RADIUS, body.height, b)) continue;
      // push toward the nearest open face
      const dLeft = Math.abs(body.pos.x - (b.minX - PLAYER_RADIUS));
      const dRight = Math.abs(b.maxX + PLAYER_RADIUS - body.pos.x);
      const dBack = Math.abs(body.pos.z - (b.minZ - PLAYER_RADIUS));
      const dFront = Math.abs(b.maxZ + PLAYER_RADIUS - body.pos.z);
      const m = Math.min(dLeft, dRight, dBack, dFront);
      if (m === dLeft) body.pos.x = b.minX - PLAYER_RADIUS - 0.01;
      else if (m === dRight) body.pos.x = b.maxX + PLAYER_RADIUS + 0.01;
      else if (m === dBack) body.pos.z = b.minZ - PLAYER_RADIUS - 0.01;
      else body.pos.z = b.maxZ + PLAYER_RADIUS + 0.01;
      moved = true;
    }
    if (!moved) break;
  }
}

/** Horizontal speed helper (m/s). */
export function horizSpeed(v: V3): number {
  return Math.hypot(v.x, v.z);
}
