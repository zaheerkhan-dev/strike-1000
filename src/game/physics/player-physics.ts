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
import { BOUNDS_CLAMP } from '../map/map-1000';
import type { AABB } from '../types';
import type { V3 } from '../math/pool';

export interface PlayerBody {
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
}

export function createBody(x: number, z: number): PlayerBody {
  return {
    pos: { x, y: 0, z },
    vel: { x: 0, y: 0, z: 0 },
    grounded: true,
    crouching: false,
    height: H_STAND,
    eye: EYE_STAND,
    crouchBlend: 0,
    jumpCooldown: 0,
    landedSpeed: 0,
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

/**
 * One fixed 1/60 s step of player movement.
 * Friction → acceleration → jump → gravity → swept collision.
 */
export function stepPlayer(
  body: PlayerBody,
  input: MoveInput,
  solids: AABB[],
  dt: number,
): void {
  const v = body.vel;
  const wasGrounded = body.grounded;
  const preVy = v.y;
  body.landedSpeed = 0;

  /* ------------------------------------------------ crouch posture blend */
  const wantCrouch = input.crouch || (body.crouchBlend > 0.05 && !canStand(body, solids));
  body.crouching = wantCrouch;
  const targetBlend = wantCrouch ? 1 : 0;
  body.crouchBlend += (targetBlend - body.crouchBlend) * (1 - Math.exp(-16 * dt));
  const h = H_STAND + (H_CROUCH - H_STAND) * body.crouchBlend;
  body.height = h;
  body.eye = EYE_STAND + (EYE_CROUCH - EYE_STAND) * body.crouchBlend;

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
  if (body.grounded && speed > 0.0001) {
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
  if (wl > 0.0001) {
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
    v.y = JUMP_VEL;
    body.grounded = false;
    body.jumpCooldown = 0.12;
    jumpedThisStep = true;
  }

  /* ----------------------------------------------------------- gravity */
  /* Skip gravity on the launch tick so jump apex matches JUMP_HEIGHT. */
  if (!body.grounded && !jumpedThisStep) v.y -= GRAVITY * dt;
  else if (v.y < 0) v.y = 0;

  /* -------------------------------------------------- swept collision */
  const r = PLAYER_RADIUS;
  const dx = v.x * dt;
  const dz = v.z * dt;
  moveAxis(body, 'x', dx, solids, r, h);
  moveAxis(body, 'z', dz, solids, r, h);
  verticalMove(body, v.y * dt, solids, r, h);

  // Hard outer-arena safety clamp (never escape shell on extreme frame spikes)
  if (body.pos.x < -BOUNDS_CLAMP.x) body.pos.x = -BOUNDS_CLAMP.x;
  else if (body.pos.x > BOUNDS_CLAMP.x) body.pos.x = BOUNDS_CLAMP.x;
  if (body.pos.z < -BOUNDS_CLAMP.z) body.pos.z = -BOUNDS_CLAMP.z;
  else if (body.pos.z > BOUNDS_CLAMP.z) body.pos.z = BOUNDS_CLAMP.z;

  if (!wasGrounded && body.grounded && preVy < -1.8) {
    body.landedSpeed = -preVy;
  }
}

/** Resolve a static body out of solids (used on spawn). */
export function unstuck(body: PlayerBody, solids: AABB[]): void {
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
