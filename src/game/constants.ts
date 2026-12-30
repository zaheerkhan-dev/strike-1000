/**
 * STRIKE 1000 — global constants.
 * Every tunable number in the simulation lives here (see strike-1000-math-and-balance.md).
 */

/* ---------------------------------------------------------------- loop */
export const FIXED_DT = 1 / 60;
export const MAX_DT = 0.05;
export const MAX_STEPS = 5;
export const HUD_HZ = 15;

/* ------------------------------------------------------------ geometry */
/** Height of the active map's roof slab. Live binding: maps change it on load. */
export let CEILING_Y = 3.68;
export function setCeilingY(y: number): void {
  CEILING_Y = y;
}
export const BRICK_HEIGHT = 1.35;
/** Wall-sconce mount height — 64 % of the ceiling, the same ratio as BP-01. */
export const TORCH_Y = 2.36;

/* -------------------------------------------------------------- player */
export const EYE_STAND = 1.68;
export const EYE_CROUCH = 1.04;
export const H_STAND = 1.75;
export const H_CROUCH = 1.1;
export const PLAYER_RADIUS = 0.32;

/* ------------------------------------------------- GoldSrc movement model */
export const GRAVITY = 21.0;
export const JUMP_HEIGHT = 1.12;
export const JUMP_VEL = Math.sqrt(2 * GRAVITY * JUMP_HEIGHT);
export const STOP_SPEED = 2.6;
export const FRICTION = 5.2;
export const GROUND_ACCEL = 10.0;
export const AIR_ACCEL = 12.0;
export const AIR_MAX_WISH = 1.1;
export const CROUCH_SPEED_MULT = 0.52;
export const SCOPE_SPEED_MULT = 0.58;
export const WALK_SPEED_MULT = 0.55;
export const EYE_DAMP = 16;

/* ---------------------------------------------------------------- view */
export const BASE_FOV = 75;
export const MIN_FOV = 75;
export const MAX_FOV = 105;
export const PITCH_LIMIT = 1.553; // ±89°
export const NEAR = 0.02;
export const FAR = 120;

/* ----------------------------------------------------------------- bots */
export const BOT_RADIUS = 0.34;
export const BOT_HEIGHT = 1.78;
export const BOT_CROUCH_HEIGHT = 1.26;
export const BOT_EYE = 1.62;
export const BOT_EYE_CROUCH = 1.05;
export const RESPAWN_TIME = 3.0;

/* ---------------------------------------------------------------- pools */
export const MAX_TRACERS = 48;
export const MAX_SPARKS = 64;
export const MAX_DECALS = 48;
export const MAX_SHELLS = 24;
export const MAX_FLASHES = 8;
export const TRACER_LIFE = 0.075;
/** Ejected brass lives this long before the instance is parked off-screen. */
export const SHELL_LIFE = 1.7;

/* ------------------------------------------------------------- lighting */
export const AMBIENT_COLOR = 0x2a2119;
export const HEMI_SKY = 0x4a3a26;
export const HEMI_GROUND = 0x171310;

/* --------------------------------------------------------------- colors */
export const TEAM_CT_COLOR = 0x2f4a6b;
export const TEAM_T_COLOR = 0x5c5230;
export const ACCENT = 0xf97316;

/* ---------------------------------------------------------------- touch */
/** Legacy drag lift — superseded by the `touchSens` setting. */
export const TOUCH_SENS_MULT = 1.5;
/** Radial deadzone before the joystick registers movement. */
export const TOUCH_DEADZONE = 0.14;
/** Radians of camera rotation per unit of look input (shared with gyro). */
export const LOOK_UNIT = 0.0022;
/** Opt-in forward-stick sprint multiplier. */
export const SPRINT_AID_MULT = 1.12;
/** Movement (px) that turns a pad press into a drag instead of a tap. */
export const TOUCH_TAP_SLOP = 12;
/** Movement (px) before a held fire button starts feeding look deltas. */
export const FIRE_DRAG_SLOP = 4;

/* ----------------------------------------------------------- aim assist */
export const AIM_CONE_LOW = 2.4;
export const AIM_CONE_MEDIUM = 3.4;
export const AIM_STRENGTH_LOW = 0.3;
export const AIM_STRENGTH_MEDIUM = 0.5;

/* ---------------------------------------------------------- phone view */
/** Degrees across the whole screen, side to side. Height follows from the shape of the screen. */
export const TOUCH_FOV = 84;
export const TOUCH_FOV_MIN = 70;
export const TOUCH_FOV_MAX = 105;
/** Raise it when phone defaults change: saved phone settings from before get the new ones once. */
export const PHONE_TUNE = 2;

/* ---------------------------------------------------------------- gyro */
/** Degrees → radians, local to avoid importing the engine's DEG. */
export const GYRO_SCOPE_SENS_MIN = 0.1;
export const GYRO_SCOPE_SENS_MAX = 3.0;

/* ------------------------------------------------------------- misc */
/** A full lobby is 20 combatants: the player plus 19 bots. */
export const MAX_COMBATANTS = 20;
export const MAX_BOTS = MAX_COMBATANTS - 1;
export const DEFAULT_SCORE_LIMIT = 50;
export const DEFAULT_ROUND_LIMIT = 10;

/* ---------------------------------------------------- weapon pickups */
/** Grab radius around a floor weapon (measured from the rifle's centre). */
export const WEAPON_PICKUP_RADIUS = 0.95;

/* --------------------------------------------------------- grenades */
export const GRENADE_START_COUNT = 1;
export const GRENADE_MAX_COUNT = 2;
export const GRENADE_PICKUP_RESPAWN = 5.0;
export const GRENADE_PICKUP_RADIUS = 1.25;

export const GRENADE_PIN_TIME = 0.38;
/** Fraction of the prime animation where the pin clears or the rag lights. */
export const GRENADE_PIN_PULLED = 0.6;
export const BOTTLE_RAG_LIT = 0.42;
/** Whole throw, from letting go of the button to the gun coming back (s). */
export const GRENADE_THROW_TIME = 0.36;
/** When the simulated projectile replaces the grenade in the hand (s into the throw). */
export const GRENADE_LAUNCH_TIME = 0.08;
export const GRENADE_THROW_SPEED_OVER = 22.5;
export const GRENADE_THROW_SPEED_UNDER = 9.4;
export const GRENADE_GRAVITY = 15.8;
export const GRENADE_RADIUS = 0.085;

/** Long enough to see it land and get away from it. */
export const HE_FUSE_TIME = 6;
/** Kills outright within about four metres, hurts badly to six, and stings out to nine. */
export const HE_MAX_DAMAGE = 190;
export const HE_INNER_RADIUS = 2.6;
export const HE_BLAST_RADIUS = 9;
export const HE_WALL_BLAST_RADIUS = 3.4;
export const HE_BRAZIER_BLAST_RADIUS = 5;
/** Floor weapons are shoved a little further than lamps — they slide, not tumble. */
export const HE_PICKUP_BLAST_RADIUS = 5.6;
export const HE_SMOKE_PART_RADIUS = 5.4;

export const FLASH_FUSE_TIME = 3;
export const FLASH_MAX_RANGE = 19.0;
export const FLASH_FULL_DURATION = 5.8;
export const FLASH_BOT_MAX_DURATION = 5.8;

/** Goes off as soon as it lies still; this is only for one that never does. */
export const SMOKE_FUSE_TIME = 6;
export const SMOKE_SETTLE_DELAY = 0.45;
export const SMOKE_JET_TIME = 1.15;
export const SMOKE_ACTIVE_TIME = 15.0;
export const SMOKE_FADE_TIME = 2.4;
export const SMOKE_RADIUS = 3.0;
/** 0.89 × ceiling — no silhouette gap between the cloud crown and the slab. */
export const SMOKE_HEIGHT = 3.28;
export const MAX_ACTIVE_SMOKES = 4;
