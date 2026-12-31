/**
 * Multi-tier bot AI: perception → tactical FSM → steering → hitscan.
 * States: PATROL, ENGAGE, STRAFE_DUEL, CROUCH_COVER, RELOAD, FLANK.
 *
 * Fairness contract: a bot shoots along *its own facing*, through the same
 * `computeSpread` cone and the same `patternAt` recoil table the player uses.
 * Difficulty tunes skill (reaction, tracking rate, recoil control, trigger
 * discipline) — never immunity to the simulation.
 */
import { Gait, type Direction } from '../audio/footfalls';
import { keepsSpawnShield, tickSpawnShield } from '../systems/spawn-protection';
import {
  BOT_CROUCH_HEIGHT,
  BOT_EYE,
  BOT_EYE_CROUCH,
  BOT_HEIGHT,
  BOT_RADIUS,
  GRAVITY,
  GRENADE_GRAVITY,
  CEILING_Y,
  PLAYER_RADIUS,
} from '../constants';
import { ACTIVE_MAP, BOUNDS_CLAMP, deepSurface, inDanger, isWet, WAYPOINTS } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { freeSpot, solidUnder, STEP_HEIGHT, supportTop, wayOff } from '../map/walk';
import type { AABB, BotDifficulty, BotState, MatchMode, MatchSettings, Team, WeaponId } from '../types';
import {
  NO_HIT,
  ZONE_HEAD,
  ZONE_LEGS,
  applySpread,
  raycastHitboxes,
  raycastSolids,
} from '../weapons/ballistics';
import { canSeePast, newPath, powerAt, traceShot, worthShooting, type ShotPath } from '../weapons/shot-path';
import { BOT_CLOSE_TO, BOT_CONE, BOT_FIRE_RANGE, SHOTGUN, sumPellets, tracePellets, type Pellet, type PelletTarget } from '../weapons/shotgun';
import { WEAPONS, computeSpread, patternAt, type WeaponSpec } from '../weapons/weapon-specs';
import type { FireSense } from '../systems/fire-bomb';
import {
  bestCoverNode,
  edgeBlocked,
  edgeBurns,
  findPath,
  isAvoided,
  lineWalkable,
  nearestNode,
  NEAREST_SAFE,
  randomNode,
  setAvoided,
  setBurning,
} from './nav-graph';
import { v3, type V3 } from '../math/pool';
import { SWIM_SPEED } from '../physics/player-physics';

const DEG = Math.PI / 180;

/** Seconds a bot will search a last-known position before giving up. */
const SEARCH_TIME = 5;
/** Knee-deep water: everyone wades at this share of their speed. */
export const WADE_SPEED = 0.75;

/** Re-acquiring within this window does not re-charge full reaction time. */
const REACQUIRE_GRACE = 0.6;
/**
 * Fire discipline is a *linear* miss budget, not a fixed angle: what matters
 * is how far off-centre the cone lands at the target's range. A weak bot will
 * spray across the room; a strong one plants before shooting anything distant.
 * Returns the tolerated miss, in metres, at the target.
 */
const hitRadiusFor = (discipline: number): number => 0.3 + (1 - discipline) * 1.6;
/** Hysteresis so brake/strafe does not oscillate every tick. */
const GATE_HYSTERESIS = 1.35;

/** Running flat out, as a share of a bot's ordinary speed, and the most anyone manages, in m/s. */
const RUN = 1.36;
const RUN_TOP = 5.5;

/** Metres of personal space a body tries to keep from its neighbours. */
const AVOID_RANGE = 1.45;
/** How hard another body bends the desired heading. */
const AVOID_BEND = 1.15;
/** Below this range to its own waypoint a bot commits to a direct approach. */
const AVOID_MIN_RANGE = 1.2;
/** Seconds a travelling body may fail to make headway before it is wedged. */
const STUCK_WINDOW = 0.75;
/** Metres of travel below which a travelling body counts as wedged. */
const STUCK_TRAVEL = 0.3;
/** Arena clamp — one source (`BOUNDS_CLAMP`), shared with player physics. */

export interface BotParams {
  /** seconds between first sighting and the first shot */
  reaction: number;
  /** deg/s — ceiling on tracking angular velocity */
  turnSpeed: number;
  /** deg — per-shot tracking error (hand shake) */
  jitter: number;
  /** 0..1 — chance of holding head height rather than centre mass */
  headBias: number;
  strafeChance: number;
  crouchHp: number;
  /** rounds per burst before a mandatory pause */
  burst: number;
  /** deg — full horizontal field of view */
  viewFov: number;
  /** m — gunfire awareness radius */
  hearing: number;
  /** 0..1 — locational error on heard gunfire, as a fraction of distance */
  hearingErr: number;
  /** 0..1 — fraction of recoil kick the bot cancels */
  recoilComp: number;
  /** 0..1 — how wide a cone it will fire through */
  discipline: number;
  moveSpeed: number;
  /** deg — how far off the first aim at somebody new is, and what is left of that once settled */
  aimSnap: number;
  aimFloor: number;
  /** seconds for most of that error to go */
  aimSettle: number;
  /** seconds the aim trails behind somebody who moves across it */
  aimLag: number;
  /** 0..1 — share of the extra damage a hit on the player's head keeps, and of any hit's damage */
  headShare: number;
  hurtShare: number;
  /** how many may aim their best at the player at once; the rest shoot wide */
  duelists: number;
  /** m — furthest it can make anybody out */
  eyes: number;
}

export const DIFFICULTY: Record<BotDifficulty, BotParams> = {
  low: {
    reaction: 0.95,
    turnSpeed: 110,
    jitter: 3.2,
    headBias: 0.02,
    strafeChance: 0.12,
    crouchHp: 0,
    burst: 3,
    viewFov: 95,
    hearing: 14,
    hearingErr: 0.45,
    recoilComp: 0.25,
    discipline: 0.12,
    moveSpeed: 3.4,
    aimSnap: 7.5,
    aimSettle: 1.7,
    aimFloor: 1.7,
    aimLag: 0.17,
    headShare: 0.35,
    hurtShare: 0.6,
    duelists: 1,
    eyes: 30,
  },
  medium: {
    reaction: 0.62,
    turnSpeed: 190,
    jitter: 1.9,
    headBias: 0.05,
    strafeChance: 0.35,
    crouchHp: 45,
    burst: 5,
    viewFov: 105,
    hearing: 17,
    hearingErr: 0.38,
    recoilComp: 0.5,
    discipline: 0.4,
    moveSpeed: 4.0,
    aimSnap: 5.2,
    aimSettle: 1.1,
    aimFloor: 1.05,
    aimLag: 0.11,
    headShare: 0.55,
    hurtShare: 0.75,
    duelists: 2,
    eyes: 42,
  },
  high: {
    reaction: 0.42,
    turnSpeed: 280,
    jitter: 1.1,
    headBias: 0.11,
    strafeChance: 0.6,
    crouchHp: 55,
    burst: 7,
    viewFov: 115,
    hearing: 22,
    hearingErr: 0.3,
    recoilComp: 0.7,
    discipline: 0.66,
    moveSpeed: 4.5,
    aimSnap: 3.6,
    aimSettle: 0.75,
    aimFloor: 0.65,
    aimLag: 0.075,
    headShare: 0.8,
    hurtShare: 0.9,
    duelists: 2,
    eyes: 52,
  },
  expert: {
    reaction: 0.3,
    turnSpeed: 380,
    jitter: 0.6,
    headBias: 0.2,
    strafeChance: 0.82,
    crouchHp: 65,
    burst: 9,
    viewFov: 125,
    hearing: 28,
    hearingErr: 0.22,
    recoilComp: 0.85,
    discipline: 0.86,
    moveSpeed: 4.9,
    aimSnap: 2.4,
    aimSettle: 0.5,
    aimFloor: 0.4,
    aimLag: 0.05,
    headShare: 1,
    hurtShare: 1,
    duelists: 3,
    eyes: 60,
  },
};

/* 12 callsigns per side: a full 19-bot lobby (10 CT / 9 T) must never repeat a
   name, because the killfeed and both scoreboards identify operators by name. */
const CT_NAMES = [
  'Sable', 'Viper', 'Kilo', 'Rook', 'Talon', 'Ironside', 'Cobalt', 'Havoc',
  'Bishop', 'Mako', 'Onyx', 'Ranger', 'Falcon', 'Wolf', 'Echo', 'Lynx', 'Bolt', 'Steel', 'Ace',
];
const T_NAMES = [
  'Kestrel', 'Ravine', 'Nomad', 'Dagger', 'Ember', 'Husk', 'Marrow', 'Scorch',
  'Vandal', 'Cinder', 'Rogue', 'Slate', 'Fang', 'Ash', 'Blaze', 'Dust', 'Thorn', 'Venom', 'Ghost',
];

export interface Bot {
  timeSpeed?: number;
  handling?: number;
  operating?: boolean;
  id: number;
  name: string;
  team: Team;
  alive: boolean;
  pos: V3;
  /** Previous fixed-step position for high-refresh-rate render interpolation. */
  prevPos: V3;
  /** Smoothed feet height for drawing. */
  viewY: number;
  vel: V3;
  yaw: number;
  /** Previous fixed-step yaw for smooth visual turning. */
  prevYaw: number;
  pitch: number;
  /** Visual hit flinch timer (0..1), decays smoothly after taking bullet damage. */
  hitFlinch: number;
  health: number;
  armor: number;
  crouch: number;
  height: number;
  eye: number;
  state: BotState;
  stateT: number;
  thinkT: number;
  reactionT: number;
  targetIsPlayer: boolean;
  targetBot: Bot | null;
  hasTarget: boolean;
  targetVisible: boolean;
  /** True when the target's torso is unobstructed; false means only the head is peeking over cover. */
  targetChestVisible: boolean;
  targetX: number;
  targetY: number;
  targetZ: number;
  /** target's collision height — aim points are derived from the *victim's* body */
  targetHeight: number;
  targetDist: number;
  lostT: number;
  lastKnownX: number;
  lastKnownY: number;
  lastKnownZ: number;
  /** seconds since the last confirmed sighting */
  lastKnownT: number;
  path: number[];
  pathIdx: number;
  goalNode: number;
  aimJitterYaw: number;
  aimJitterPitch: number;
  fireCooldown: number;
  burstLeft: number;
  burstPause: number;
  mag: number;
  reserve: number;
  reloadT: number;
  weapon: WeaponId;
  phase: number;
  moveAmt: number;
  firing: number;
  deathT: number;
  headshotDeath: boolean;
  /** Struck anatomical region on the killing blow — drives zone-accurate ragdoll biomechanics. */
  deathZone: 'head' | 'chest' | 'legs' | 'blast';
  /** Calibrated ballistic knockback speed (m/s) from weapon caliber & range; 0 for HE blasts. */
  deathImpulse: number;
  /** Upward kinetic shock lift (m/s) from heavy-caliber kills. */
  deathLift: number;
  /** Signed lateral hit offset across the victim's torso (-1 left shoulder .. +1 right shoulder) for true torque spin. */
  deathHitOffset: number;
  /**
   * World position of the shot that killed this bot.
   *
   * The renderer needs it to decide which way the body falls: a bullet carries
   * momentum, so the victim is pushed *away* from the shooter. Without it every
   * death played the same canned collapse regardless of where the shot came
   * from, which is most of why they read as scripted rather than physical.
   */
  deathFromX: number;
  deathFromZ: number;
  /**
   * HE launch impulse (m/s) — set when a frag kills this bot, read once by the
   * renderer when it seeds the ragdoll. Zero for every other cause of death.
   */
  deathKickX: number;
  deathKickY: number;
  deathKickZ: number;
  strafeDir: number;
  strafeT: number;
  crouchWanted: boolean;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  gait: Gait;
  /** Running flat out, and how much breath is left for it, 0..1. */
  running: boolean;
  breath: number;
  /** In no hurry on this trip: walks it. */
  stroll: boolean;
  spawnProtect: number;
  alerted: number;
  /* ---- shared ballistics state (mirrors the player's) ---- */
  recoilPitch: number;
  recoilYaw: number;
  recoilHeat: number;
  shotIndex: number;
  lastShotAt: number;
  /** current burst is aimed at head height */
  aimHigh: boolean;
  /** aim has converged enough for a shot to be meaningful */
  aimReady: boolean;
  /** cone too wide to shoot — the bot will brake instead of firing */
  holdFire: boolean;
  /* ---- locomotion watchdog (see `update`) ---- */
  /** position at the start of the current headway sample */
  stuckX: number;
  stuckZ: number;
  /** seconds accumulated in the current headway sample */
  stuckT: number;
  /** consecutive wedged samples — drives the unstick heading */
  stuckN: number;
  /** Siren reading at which this bot gives up on the house and runs; -1 until it has decided. */
  leaveAt: number;
  /* ---- M84 stun / flashbang state ---- */
  /** remaining seconds of flashbang blindness */
  blindedT: number;
  /** initial stun duration for smooth animation blend curve */
  blindPeak: number;
  /** world retreat direction while blinded */
  blindDirX: number;
  blindDirZ: number;
  /** panic blind-fire cooldown */
  blindFireT: number;
  /* ---- AI pacing & fairness timers ---- */
  hearingCooldown: number;
  scopeSettleT: number;
  coverPeekT: number;
  lastTargetIsPlayer: boolean;
  lastTargetBot: Bot | null;
  /* ---- a human's aim: off at first, wandering, late on a moving target ---- */
  /** seconds spent aiming at this target */
  aimT: number;
  /** where round the target the error points, radians */
  aimWay: number;
  /** where the target was seen last step, and how fast it crosses, rad/s */
  aimSeen: number;
  aimCross: number;
  /** more bots than allowed are on the player already: this one shoots wide */
  crowded: boolean;
  /** seconds until it may throw another grenade */
  fragWait: number;
}

export interface BotWorld {
  hasEcho?: (target: Bot | null) => boolean;
  solids: AABB[];
  playerPos: V3;
  playerHeight: number;
  playerEye: number;
  playerAlive: boolean;
  playerTeam: Team;
  playerCrouch: boolean;
  playerYaw: number;
  mode: MatchMode;
  time: number;
  noiseX: number;
  noiseZ: number;
  noiseT: number;
  /** Seconds until the bomb kills everyone in the danger area; -1 when there is no siren. */
  bombIn: number;
  /** Stopwatch party: nobody has a gun to fire. */
  noGuns?: boolean;
  /** Stopwatch bolts hanging in the air. */
  avoid?: { x: number; y: number; z: number }[];
  /** Grenades lying about or in the air, and how long ago each was thrown. */
  frags?: readonly { x: number; y: number; z: number; age: number }[];
  /** A bot throws a grenade with this velocity. */
  throwFrag?: (bot: Bot, vx: number, vy: number, vz: number) => void;
  /** Ground on fire. */
  fires?: FireSense;
  /** How far bots can make anyone out; shorter in the dark. */
  sight?: number;
  /** Optional tactical M18 smoke cloud sightline check. */
  isSmokeBlocked?: (
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ) => boolean;
  damagePlayer(
    amount: number,
    headshot: boolean,
    isLeg: boolean,
    weapon: WeaponId,
    attackerName: string,
    attackerTeam: Team,
    attackerId: number,
    fromX: number,
    fromZ: number,
  ): void;
  damageBot(
    target: Bot,
    amount: number,
    headshot: boolean,
    isLeg: boolean,
    weapon: WeaponId,
    attackerName: string,
    attackerTeam: Team,
    attackerId: number,
    attackerIsPlayer: boolean,
    fromX: number,
    fromZ: number,
    hitX?: number,
    hitZ?: number,
  ): void;
  botFired(
    bot: Bot,
    tx: number,
    ty: number,
    tz: number,
    hitWorld: boolean,
    nx: number,
    ny: number,
    nz: number,
  ): void;
  /** A shotgun goes off: every pellet, from the eye at (ox, oy, oz). */
  pelletsFired?(bot: Bot, shot: readonly Pellet[], ox: number, oy: number, oz: number): void;
  botStep(bot: Bot, direction: Direction): void;
  /** Where the fight should gather right now. */
  hotspot?: { x: number; y: number; z: number } | null;
  /** A round left a bot's gun; `end` is how far it got. */
  shotTravelled?(bot: Bot, path: ShotPath, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number): void;
}

/* --------------------------------------------------------------- helpers */
function angDelta(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** The mansion's three lanes, north to south, as strips of z. */
const LANES: [number, number][] = [[-81, -23], [-23, 5], [5, 46]];

const scratchNormal = { x: 0, y: 0, z: 0 };
const shotPath = newPath();
/** Module-local shot direction — never shares scratch with the engine. */
const shotDir = v3();
const zoneOut = { zone: -1 };

/**
 * Push a body out of every solid it overlaps, and kill the velocity component
 * driving it into the surface.
 *
 * Cancelling velocity is the whole point. The previous version moved only the
 * position, so a bot pressed against the red barrier kept its full velocity:
 * `moveAmt` stayed at 1 and the run cycle kept playing while the body did not
 * move a millimetre. It also meant the tangential component survived, which is
 * what makes a body slide naturally along a wall instead of stopping dead.
 */
function resolveCircle(pos: V3, vel: V3, r: number, h: number, allSolids: AABB[]): boolean {
  const solids = solidsNear(allSolids, pos.x, pos.z);
  let hit = false;
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (
      pos.x + r <= b.minX ||
      pos.x - r >= b.maxX ||
      pos.z + r <= b.minZ ||
      pos.z - r >= b.maxZ ||
      pos.y + h <= b.minY ||
      pos.y + STEP_HEIGHT >= b.maxY
    ) {
      continue;
    }
    /* minimum translation: how far to move on each face to clear the solid */
    const penLeft = pos.x - b.minX + r;
    const penRight = b.maxX - pos.x + r;
    const penBack = pos.z - b.minZ + r;
    const penFront = b.maxZ - pos.z + r;
    const m = Math.min(penLeft, penRight, penBack, penFront);
    if (m === penLeft) {
      pos.x = b.minX - r - 1e-3;
      if (vel.x > 0) vel.x = 0;
    } else if (m === penRight) {
      pos.x = b.maxX + r + 1e-3;
      if (vel.x < 0) vel.x = 0;
    } else if (m === penBack) {
      pos.z = b.minZ - r - 1e-3;
      if (vel.z > 0) vel.z = 0;
    } else {
      pos.z = b.maxZ + r + 1e-3;
      if (vel.z < 0) vel.z = 0;
    }
    hit = true;
  }
  return hit;
}

/* ----------------------------------------------------------- constructor */
export function createBot(
  id: number,
  team: Team,
  x: number,
  z: number,
  yaw: number,
  index: number,
  forcedWeapon?: WeaponId,
  y = 0,
): Bot {
  const names = team === 'CT' ? CT_NAMES : T_NAMES;
  const weapon: WeaponId =
    forcedWeapon ?? (index % 6 === 4 ? SHOTGUN : index % 8 === 7 ? 5 : index % 3 === 2 ? 3 : team === 'CT' ? 2 : 1);
  const spec = WEAPONS[weapon];
  return {
    id,
    name: names[index % names.length],
    team,
    alive: true,
    pos: { x, y, z },
    prevPos: { x, y, z },
    viewY: y,
    vel: { x: 0, y: 0, z: 0 },
    yaw,
    prevYaw: yaw,
    pitch: 0,
    hitFlinch: 0,
    health: 100,
    armor: 100,
    crouch: 0,
    height: BOT_HEIGHT,
    eye: BOT_EYE,
    state: 'PATROL',
    stateT: 0,
    thinkT: 0,
    reactionT: 0,
    targetIsPlayer: false,
    targetBot: null,
    hasTarget: false,
    targetVisible: false,
    targetChestVisible: true,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    targetHeight: BOT_HEIGHT,
    targetDist: 999,
    lostT: 0,
    lastKnownX: x,
    lastKnownY: y,
    lastKnownZ: z,
    lastKnownT: 99,
    path: [],
    pathIdx: 0,
    goalNode: nearestNode(x, z, y),
    aimJitterYaw: 0,
    aimJitterPitch: 0,
    fireCooldown: 0.4 + Math.random() * 0.6,
    burstLeft: 3,
    burstPause: 0,
    mag: spec.mag,
    reserve: spec.reserve,
    reloadT: 0,
    weapon,
    phase: Math.random() * 6.28,
    moveAmt: 0,
    firing: 0,
    deathT: 0,
    headshotDeath: false,
    deathZone: 'chest',
    deathImpulse: 0,
    deathLift: 0,
    deathHitOffset: 0,
    deathFromX: x,
    deathFromZ: z - 1,
    deathKickX: 0,
    deathKickY: 0,
    deathKickZ: 0,
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    strafeT: 0.6 + Math.random() * 0.8,
    crouchWanted: false,
    kills: 0,
    deaths: 0,
    assists: 0,
    damage: 0,
    gait: new Gait(),
    running: false,
    breath: 1,
    stroll: false,
    spawnProtect: 1.2,
    alerted: 0,
    recoilPitch: 0,
    recoilYaw: 0,
    recoilHeat: 0,
    shotIndex: 0,
    lastShotAt: -99,
    aimHigh: false,
    aimReady: false,
    holdFire: false,
    stuckX: x,
    stuckZ: z,
    stuckT: 0,
    stuckN: 0,
    leaveAt: -1,
    blindedT: 0,
    blindPeak: 1,
    blindDirX: 0,
    blindDirZ: 1,
    blindFireT: 0,
    hearingCooldown: 0,
    scopeSettleT: 0,
    coverPeekT: 0,
    lastTargetIsPlayer: false,
    lastTargetBot: null,
    aimT: 0,
    aimWay: Math.random() * Math.PI * 2,
    aimSeen: NaN,
    aimCross: 0,
    crowded: false,
    fragWait: 12 + Math.random() * 25,
  };
}

/* ------------------------------------------------------------- controller */
export class BotController {
  bots: Bot[] = [];
  private params: Record<Team, BotParams> = { CT: DIFFICULTY.medium, T: DIFFICULTY.medium };
  private scratchPath: number[] = [];
  private bestTargetScratch: {
    score: number;
    bot: Bot | null;
    isPlayer: boolean;
    x: number;
    y: number;
    z: number;
    height: number;
    dist: number;
    chestVisible: boolean;
  } = {
    score: -Infinity,
    bot: null,
    isPlayer: false,
    x: 0,
    y: 0,
    z: 0,
    height: BOT_HEIGHT,
    dist: 0,
    chestVisible: true,
  };

  setDifficulty(s: MatchSettings): void {
    this.params.CT = DIFFICULTY[s.mode === 'FFA' ? s.difficulty : s.allyDifficulty];
    this.params.T = DIFFICULTY[s.mode === 'FFA' ? s.difficulty : s.enemyDifficulty];
  }

  reset(): void {
    this.bots.length = 0;
  }

  /** The siren started: keep routes out of the house, and let each bot plan its exit. */
  startEvacuation(): void {
    setAvoided((w) => inDanger(w.x, (w.y ?? 0) + 0.1, w.z));
    for (const b of this.bots) {
      b.leaveAt = -1;
      if (b.goalNode >= 0 && isAvoided(b.goalNode)) b.path.length = 0;
    }
  }

  /** A fire has started or gone out: whoever was about to walk through one goes another way. */
  onFire(fires: FireSense): void {
    setBurning(fires.lit ? (ax, ay, az, bx, by, bz) => fires.crosses(ax, ay, az, bx, by, bz) : null);
    if (!fires.lit) return;
    for (const b of this.bots) {
      if (!b.alive || b.goalNode < 0) continue;
      for (let i = Math.max(0, b.pathIdx); i < b.path.length; i++) {
        if (!edgeBurns(b.path[Math.max(b.pathIdx, i - 1)], b.path[i])) continue;
        this.repath(b, b.goalNode);
        break;
      }
    }
  }

  /** The map changed under everyone: old routes mean nothing, and some may be inside something. */
  onMapSwap(solids: AABB[]): void {
    for (const b of this.bots) {
      if (b.alive) {
        const free = freeSpot(solids, b.pos.x, b.pos.y, b.pos.z, BOT_RADIUS, b.height);
        b.pos.x = b.prevPos.x = free.x;
        b.pos.z = b.prevPos.z = free.z;
      }
      b.path.length = 0;
      b.pathIdx = 0;
      b.goalNode = nearestNode(b.pos.x, b.pos.z, b.pos.y);
      if (b.state === 'CROUCH_COVER') b.state = 'PATROL';
    }
  }

  /**
   * Inside the house with the bomb on its way: is it time to run? Each bot
   * leaves its own margin on top of the walk; one in five cuts it far too fine.
   */
  private mustRun(bot: Bot, world: BotWorld): boolean {
    if (world.bombIn < 0 || !inDanger(bot.pos.x, bot.pos.y + 0.1, bot.pos.z)) return false;
    if (bot.leaveAt < 0) {
      findPath(nearestNode(bot.pos.x, bot.pos.z, bot.pos.y), NEAREST_SAFE, this.scratchPath);
      let walk = 2;
      for (let i = 1; i < this.scratchPath.length; i++) {
        const a = WAYPOINTS[this.scratchPath[i - 1]];
        const b = WAYPOINTS[this.scratchPath[i]];
        walk += Math.hypot(a.x - b.x, a.z - b.z, (a.y ?? 0) - (b.y ?? 0));
      }
      walk /= Math.min(RUN_TOP, this.params[bot.team].moveSpeed * RUN) * 0.92;
      bot.leaveAt = Math.random() < 0.2 ? walk * 0.95 : walk * 1.5 + 1 + Math.random() * 4;
    }
    return world.bombIn <= bot.leaveAt;
  }

  /**
   * Gunfire & footstep awareness. A noise tells nearby bots roughly where it
   * came from — never a targeting lock, and accuracy degrades with distance.
   * `radiusMult` lets suppressed weapons (0.40) and running footsteps (0.45)
   * stay appropriately quiet compared to unsuppressed rifles (1.0).
   */
  alertBots(
    x: number,
    z: number,
    world: BotWorld,
    sourceTeam?: Team,
    radiusMult = 1.0,
    y = 0,
  ): void {
    for (const b of this.bots) {
      const p = this.params[b.team];
      const hearingRadius = p.hearing * radiusMult;
      if (!b.alive) continue;
      if (sourceTeam && world.mode !== 'FFA' && b.team === sourceTeam) continue;
      let d = Math.hypot(b.pos.x - x, b.pos.z - z, b.pos.y - y);
      // Through a floor, a sound counts as twice as far.
      if (ACTIVE_MAP.lively && Math.abs(b.pos.y - y) > 2) d *= 2;
      if (d > hearingRadius) continue;
      b.alerted = Math.max(b.alerted, 1.8);
      if (b.hasTarget) continue;

      const curDist = Math.hypot(b.lastKnownX - b.pos.x, b.lastKnownZ - b.pos.z);
      const noticeablyCloser = d < curDist * 0.6;
      if (b.hearingCooldown > 0 && !noticeablyCloser) continue;
      b.hearingCooldown = 2.2 + Math.random() * 1.4;

      const err = Math.max(2.5, d * p.hearingErr);
      const a = Math.random() * Math.PI * 2;
      const r = (0.4 + Math.random() * 0.6) * err;
      b.lastKnownX = x + Math.cos(a) * r;
      b.lastKnownY = y;
      b.lastKnownZ = z + Math.sin(a) * r;
      b.lastKnownT = Math.min(b.lastKnownT, 1.0);

      if (b.state === 'PATROL' || b.state === 'FLANK') {
        this.repath(b, nearestNode(b.lastKnownX, b.lastKnownZ, b.lastKnownY));
        b.state = 'FLANK';
        b.stateT = 0;
      }
    }
  }

  /** Send a bot on patrol somewhere in particular. One that has heard or seen an enemy stays with that. */
  sendTo(bot: Bot, x: number, y: number, z: number): void {
    if (!bot.alive || bot.hasTarget || bot.state !== 'PATROL') return;
    const node = nearestNode(x, z, y);
    if (bot.goalNode === node && bot.path.length > 0) return;
    bot.stroll = false;
    this.repath(bot, node);
  }

  /**
   * Pain-turn / incoming-fire awareness when a bot takes damage.
   * Preserves full reaction time on unengaged bots while turning them toward
   * the approximate threat direction instead of walking obliviously.
   */
  onBotDamaged(bot: Bot, fromX: number, fromZ: number, fromY = bot.pos.y): void {
    if (!bot.alive) return;
    bot.alerted = Math.max(bot.alerted, 2.5);
    if (!bot.hasTarget) {
      const p = this.params[bot.team];
      const d = Math.hypot(fromX - bot.pos.x, fromZ - bot.pos.z);
      const err = Math.max(2, d * p.hearingErr);
      const ang = Math.random() * Math.PI * 2;
      bot.lastKnownX = fromX + Math.cos(ang) * err * Math.random();
      bot.lastKnownY = fromY;
      bot.lastKnownZ = fromZ + Math.sin(ang) * err * Math.random();
      bot.lastKnownT = Math.max(bot.lastKnownT, REACQUIRE_GRACE + 0.1);
      bot.thinkT = Math.min(bot.thinkT, 0.04);
      if (bot.state !== 'RELOAD') {
        this.repath(bot, nearestNode(bot.lastKnownX, bot.lastKnownZ, bot.lastKnownY));
        bot.state = 'FLANK';
        bot.stateT = 0;
      }
    }
  }

  /**
   * Apply M84 Stun / Flashbang blindness to a bot. Immediately breaks target
   * lock and drives an unsteady retreat away from the flash source.
   */
  applyFlash(bot: Bot, duration: number, fromX: number, fromZ: number): void {
    if (!bot.alive || duration <= 0.12) return;
    if (duration > bot.blindedT) {
      bot.blindedT = duration;
      bot.blindPeak = Math.max(duration, 1.0);
    }
    bot.hasTarget = false;
    bot.targetVisible = false;
    bot.targetBot = null;
    bot.targetIsPlayer = false;
    bot.aimReady = false;
    bot.scopeSettleT = 0;
    bot.blindFireT = 0.35 + Math.random() * 0.55;
    // Retreat / stumble away from the blast with slight lateral wobble
    const dx = bot.pos.x - fromX;
    const dz = bot.pos.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    const ang = Math.atan2(dz / d, dx / d) + (Math.random() - 0.5) * 1.1;
    bot.blindDirX = Math.cos(ang);
    bot.blindDirZ = Math.sin(ang);
  }

  /* ----------------------------------------------------------- perception */
  private canSee(
    bx: number,
    by: number,
    bz: number,
    tx: number,
    ty: number,
    tz: number,
    solids: AABB[],
    world?: BotWorld,
  ): boolean {
    if (!canSeePast(bx, by, bz, tx, ty, tz, solids)) return false;
    if (world?.isSmokeBlocked && world.isSmokeBlocked(bx, by, bz, tx, ty, tz)) return false;
    return true;
  }

  private perceive(bot: Bot, world: BotWorld): void {
    // Blinded bots cannot see or acquire targets until flash wears almost completely off
    if (bot.blindedT > 0.12) {
      bot.hasTarget = false;
      bot.targetVisible = false;
      bot.targetBot = null;
      bot.targetIsPlayer = false;
      return;
    }
    const p = this.params[bot.team];
    const cosFov = Math.cos((p.viewFov * Math.PI) / 360);
    const fx = -Math.sin(bot.yaw);
    const fz = -Math.cos(bot.yaw);
    const eyeY = bot.pos.y + bot.eye;

    const best = this.bestTargetScratch;
    best.score = -Infinity;
    best.bot = null;
    best.isPlayer = false;
    best.x = 0;
    best.y = 0;
    best.z = 0;
    best.height = BOT_HEIGHT;
    best.dist = 0;
    best.chestVisible = true;

    this.considerCandidate(
      bot,
      world,
      fx,
      fz,
      eyeY,
      cosFov,
      true,
      null,
      world.playerPos.x,
      world.playerPos.y,
      world.playerPos.z,
      world.playerTeam,
      world.playerHeight,
    );
    for (let i = 0; i < this.bots.length; i++) {
      const o = this.bots[i];
      if (o === bot) continue;
      this.considerCandidate(
        bot,
        world,
        fx,
        fz,
        eyeY,
        cosFov,
        false,
        o,
        o.pos.x,
        o.pos.y,
        o.pos.z,
        o.team,
        o.height,
      );
    }

    if (best.score === -Infinity) {
      bot.hasTarget = false;
      bot.targetVisible = false;
      bot.targetBot = null;
      bot.targetIsPlayer = false;
      bot.scopeSettleT = 0;
      bot.lostT += 0.1;
      return;
    }

    const wasTargeting = bot.hasTarget;
    const samePrevTarget =
      (best.isPlayer && bot.lastTargetIsPlayer) ||
      (!best.isPlayer && best.bot !== null && best.bot === bot.lastTargetBot);
    // Read *before* the reset below — it is the gap since the last sighting.
    const gap = bot.lastKnownT;
    bot.hasTarget = true;
    bot.targetIsPlayer = best.isPlayer;
    bot.targetBot = best.bot;
    bot.lastTargetIsPlayer = best.isPlayer;
    bot.lastTargetBot = best.bot;
    bot.targetX = best.x;
    bot.targetY = best.y;
    bot.targetZ = best.z;
    bot.targetHeight = best.height;
    bot.targetDist = best.dist;
    bot.targetVisible = true;
    bot.targetChestVisible = best.chestVisible;
    bot.lastKnownX = best.x;
    bot.lastKnownY = best.y;
    bot.lastKnownZ = best.z;
    bot.lastKnownT = 0;
    bot.lostT = 0;
    // Charge full reaction time on ANY brand-new target (even switching directly from target A -> B!)
    // or on contacts lost longer than REACQUIRE_GRACE.
    if (!samePrevTarget || (!wasTargeting && gap > REACQUIRE_GRACE)) {
      // Far off, at the edge of view, or crouching still: all of that takes longer to notice.
      const off = Math.abs(angDelta(bot.yaw, Math.atan2(bot.pos.x - best.x, bot.pos.z - best.z)));
      const small = best.height < BOT_HEIGHT * 0.85 || !best.chestVisible ? 0.3 : 0;
      bot.reactionT = p.reaction * (0.8 + Math.random() * 0.45) * (1 + Math.min(1, best.dist / 45) * 0.7 + Math.min(1, off) * 0.4 + small);
      // A delayed double costs a moment to identify on first sight.
      if (world.hasEcho?.(best.bot)) bot.reactionT += 0.38;
      if (bot.weapon === 5) bot.reactionT += p.reaction * 0.8;
      bot.aimT = 0;
      bot.aimWay = Math.random() * Math.PI * 2;
      bot.aimSeen = NaN;
      bot.aimCross = 0;
      bot.scopeSettleT = 0;
      // Nobody looks far up or down first: past 35 degrees takes a moment longer.
      if (ACTIVE_MAP.lively && Math.abs(Math.atan2(best.y + best.height * 0.6 - eyeY, Math.hypot(best.x - bot.pos.x, best.z - bot.pos.z))) > 0.61) bot.reactionT += 0.2;
    } else if (!wasTargeting && gap > 0.22) {
      // Somebody who popped behind a wall and out again has to be picked up again.
      bot.reactionT = Math.max(bot.reactionT, p.reaction * 0.45);
      bot.aimT *= 0.4;
    }
  }

  private considerCandidate(
    bot: Bot,
    world: BotWorld,
    fx: number,
    fz: number,
    eyeY: number,
    cosFov: number,
    isPlayer: boolean,
    other: Bot | null,
    x: number,
    feetY: number,
    z: number,
    team: Team,
    height: number,
  ): void {
    if (isPlayer && !world.playerAlive) return;
    if (!isPlayer && (!other || !other.alive)) return;
    if (world.mode !== 'FFA' && team === bot.team) return;
    const dx = x - bot.pos.x;
    const dz = z - bot.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > Math.min(world.sight ?? 58, this.params[bot.team].eyes)) return;

    const isCurrent = (!isPlayer && other === bot.targetBot) || (isPlayer && bot.targetIsPlayer);
    const dot = (dx / (dist || 1)) * fx + (dz / (dist || 1)) * fz;
    if (!isCurrent && dot < cosFov && !(bot.alerted > 0 && dist < 4.5)) return;

    const chestY = feetY + height * 0.62;
    const headY = feetY + height * 0.9;
    const chestVis = this.canSee(bot.pos.x, eyeY, bot.pos.z, x, chestY, z, world.solids, world);
    const headVis = !chestVis && this.canSee(bot.pos.x, eyeY, bot.pos.z, x, headY, z, world.solids, world);
    if (!chestVis && !headVis) return;

    let score = 1000 - dist;
    if (isCurrent) score += 260;
    const best = this.bestTargetScratch;
    if (score > best.score) {
      best.score = score;
      best.bot = other;
      best.isPlayer = isPlayer;
      best.x = x;
      best.y = feetY;
      best.z = z;
      best.height = height;
      best.dist = dist;
      best.chestVisible = chestVis;
    }
  }

  /* --------------------------------------------------------------- paths */
  private repath(bot: Bot, wanted: number): void {
    // Nobody heads into the house while the siren runs, whatever they heard in there.
    const goal = wanted !== NEAREST_SAFE && (isAvoided(wanted) || edgeBurns(wanted, wanted)) ? randomNode((w) => !isAvoided(w.id) && !edgeBurns(w.id, w.id)) : wanted;
    this.scratchPath.length = 0;
    const start = nearestNode(bot.pos.x, bot.pos.z, bot.pos.y);
    if (findPath(start, goal, this.scratchPath)) {
      bot.path.length = 0;
      // Only skip scratchPath[0] when we have a clear walkable line to scratchPath[1] (or are already on start)
      let startIdx = 0;
      if (this.scratchPath.length > 1) {
        const w0 = WAYPOINTS[this.scratchPath[0]];
        const w1 = WAYPOINTS[this.scratchPath[1]];
        const nearStart = Math.hypot(w0.x - bot.pos.x, w0.z - bot.pos.z) < 0.45;
        if (nearStart || lineWalkable(bot.pos.x, bot.pos.z, w1.x, w1.z, bot.pos.y, w1.y)) {
          startIdx = 1;
        }
      }
      for (let i = startIdx; i < this.scratchPath.length; i++) bot.path.push(this.scratchPath[i]);
      bot.pathIdx = 0;
    } else {
      bot.path.length = 0;
    }
    bot.goalNode = goal === NEAREST_SAFE ? (this.scratchPath[this.scratchPath.length - 1] ?? 0) : goal;
  }

  private pickPatrolGoal(bot: Bot): void {
    bot.stroll = Math.random() < 0.2;
    const spot = this.worldRef?.hotspot;
    if (ACTIVE_MAP.lively && spot) {
      const roll = Math.random();
      // Three lanes: each bot has one it favours, and pushes along it towards the other side.
      if (roll < 0.5) {
        const lane = LANES[bot.id % LANES.length];
        const ahead = this.worldRef?.mode === 'FFA' ? (Math.random() < 0.5 ? 1 : -1) : bot.team === 'CT' ? 1 : -1;
        const from = bot.pos.x * ahead;
        this.repath(bot, randomNode((w) => w.z > lane[0] && w.z < lane[1] && w.x * ahead > from + 4 && w.x * ahead < from + 30));
        return;
      }
      if (roll < 0.68) {
        this.repath(bot, randomNode((w) => Math.hypot(w.x - spot.x, w.z - spot.z) < 8 && Math.abs((w.y ?? 0) - spot.y) < 1.5));
        return;
      }
      if (roll < 0.9) {
        // The road less travelled: of a few places, the one with the fewest friends.
        let best = -1;
        let fewest = Infinity;
        for (let i = 0; i < 4; i++) {
          const n = randomNode(() => true);
          const w = WAYPOINTS[n];
          let crowd = Math.random() * 0.5;
          for (const o of this.bots) if (o !== bot && o.alive && o.team === bot.team && Math.hypot(o.pos.x - w.x, o.pos.z - w.z) < 14) crowd++;
          if (crowd >= fewest) continue;
          fewest = crowd;
          best = n;
        }
        if (best >= 0) this.repath(bot, best);
        return;
      }
      this.repath(bot, randomNode((w) => w.cover));
      return;
    }
    // Most of a big map's nodes are outdoors; send some patrols to another storey.
    if (ACTIVE_MAP.levels.length > 1 && Math.random() < 0.4) {
      this.repath(bot, randomNode((w) => Math.abs((w.y ?? 0) - bot.pos.y) > 2));
      return;
    }
    const wantCover = Math.random() < 0.32;
    const goal = randomNode((w) => {
      if (wantCover) return w.cover;
      return !w.alcove || Math.random() < 0.4;
    });
    this.repath(bot, goal);
  }

  /* ------------------------------------------------------------- movement */
  /**
   * How fast to cover the ground now, in m/s: flat out when there is far to go or
   * no time to lose, a jog between, and a careful walk close to trouble.
   */
  private pace(bot: Bot, dt: number, hurry: boolean): number {
    const full = this.params[bot.team].moveSpeed;
    const end = bot.path.length > 0 ? WAYPOINTS[bot.path[bot.path.length - 1]] : null;
    const left = end ? Math.hypot(end.x - bot.pos.x, end.z - bot.pos.z) : 0;
    const searching = bot.state === 'FLANK';
    // Nobody runs round the last corner before a fight, or with an enemy in view.
    const reason = !bot.hasTarget && !bot.stroll && left > (searching ? 11 : 7);
    bot.running = hurry || (reason && (bot.running ? bot.breath > 0 : bot.breath > 0.45));
    if (bot.running) bot.breath = Math.max(0, bot.breath - dt / 9);
    else return full * (searching && left < 6 && !hurry ? 0.55 : bot.stroll && !searching ? 0.45 : 0.88);
    // Turn first, then run: nobody sprints sideways.
    const node = WAYPOINTS[bot.path[Math.min(bot.pathIdx, bot.path.length - 1)]];
    const off = node ? angDelta(bot.yaw, Math.atan2(bot.pos.x - node.x, bot.pos.z - node.z)) : 0;
    return Math.min(RUN_TOP, full * RUN) * (0.55 + 0.45 * Math.max(0, Math.cos(off)));
  }

  private moveTowards(bot: Bot, tx: number, tz: number, wanted: number, dt: number): boolean {
    const speed = wanted * (bot.timeSpeed ?? 1) * (isWet(bot.pos.x, bot.pos.y, bot.pos.z) ? WADE_SPEED : 1);
    const dx = tx - bot.pos.x;
    const dz = tz - bot.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.35) {
      bot.moveAmt += (0 - bot.moveAmt) * (1 - Math.exp(-10 * dt));
      return true;
    }
    let nx = dx / d;
    let nz = dz / d;

    /* Curve around a body standing in the way.
       Radial separation only acts once two bodies already overlap, which reads
       as shoving. A human steps aside *before* contact, so a neighbour ahead
       bends the desired heading laterally — the pair passes instead of
       stalling head-on. Suppressed on final approach so a bot can still reach
       its own waypoint. */
    if (d > AVOID_MIN_RANGE) {
      let bendX = 0;
      let bendZ = 0;
      const bots = this.bots;
      for (let i = 0; i < bots.length; i++) {
        const o = bots[i];
        if (o === bot || !o.alive) continue;
        const ox = o.pos.x - bot.pos.x;
        const oz = o.pos.z - bot.pos.z;
        const od = Math.hypot(ox, oz);
        if (od >= AVOID_RANGE || od < 1e-4) continue;
        const ahead = (ox * nx + oz * nz) / od;
        if (ahead < 0.2) continue;
        const w = ((AVOID_RANGE - od) / AVOID_RANGE) * ahead;
        const perpX = -nz;
        const perpZ = nx;
        const side = ox * perpX + oz * perpZ;
        /* Head-on pairs have no side to pick. Break the tie from the lower id
           so both bodies choose the *same* relative side — which sends them in
           opposite world directions instead of mirroring each other. */
        const s =
          Math.abs(side) > 0.05
            ? side > 0
              ? -1
              : 1
            : (bot.id < o.id ? bot.id : o.id) % 2 === 0
              ? 1
              : -1;
        bendX += perpX * s * w;
        bendZ += perpZ * s * w;
      }

      /* The player is an obstacle too. A body that only ever avoids other bots
         walks straight into you and ends up standing in your face at contact
         range — which reads as broken even though it is geometrically legal. */
      const pw = this.worldRef;
      if (pw !== null && pw.playerAlive) {
        const ox = pw.playerPos.x - bot.pos.x;
        const oz = pw.playerPos.z - bot.pos.z;
        const od = Math.hypot(ox, oz);
        if (od < AVOID_RANGE && od > 1e-4) {
          const ahead = (ox * nx + oz * nz) / od;
          if (ahead >= 0.2) {
            const wt = ((AVOID_RANGE - od) / AVOID_RANGE) * ahead;
            const perpX = -nz;
            const perpZ = nx;
            const side = ox * perpX + oz * perpZ;
            const s = Math.abs(side) > 0.05 ? (side > 0 ? -1 : 1) : 1;
            bendX += perpX * s * wt;
            bendZ += perpZ * s * wt;
          }
        }
      }
      if (bendX !== 0 || bendZ !== 0) {
        const bx = nx + bendX * AVOID_BEND;
        const bz = nz + bendZ * AVOID_BEND;
        const bl = Math.hypot(bx, bz);
        if (bl > 1e-4) {
          nx = bx / bl;
          nz = bz / bl;
        }
      }
    }

    const hanging = this.worldRef?.avoid;
    if (hanging) {
      for (const h of hanging) {
        const ox = h.x - bot.pos.x;
        const oz = h.z - bot.pos.z;
        if (ox * ox + oz * oz > 2.2 || ox * nx + oz * nz <= 0 || h.y < bot.pos.y - 0.2 || h.y > bot.pos.y + bot.height + 0.2) continue;
        // Step to the far side of it.
        const s = ox * -nz + oz * nx > 0 ? -1 : 1;
        const bx = nx - nz * s * 1.6;
        const bz = nz + nx * s * 1.6;
        const bl = Math.hypot(bx, bz) || 1;
        nx = bx / bl;
        nz = bz / bl;
        break;
      }
    }

    const fires = this.worldRef?.fires;
    if (fires?.lit) {
      const way = fires.steer(bot.pos.x, bot.pos.y, bot.pos.z, nx, nz, d);
      if (!way) {
        // No way round: stand off until it burns down.
        this.brake(bot, dt, 10);
        bot.stuckT = 0;
        return false;
      }
      nx = way.x;
      nz = way.z;
    }

    const k = 1 - Math.exp(-11 * dt);
    bot.vel.x += (nx * speed - bot.vel.x) * k;
    bot.vel.z += (nz * speed - bot.vel.z) * k;
    bot.pos.x += bot.vel.x * dt;
    bot.pos.z += bot.vel.z * dt;
    resolveCircle(bot.pos, bot.vel, BOT_RADIUS, bot.height, this.solidsRef);
    const sp = Math.hypot(bot.vel.x, bot.vel.z);
    bot.moveAmt = Math.min(1, sp / 3.2);
    /* Cadence is derived from stride length rather than a fixed rate, so the
       distance the feet travel per cycle equals the distance the body actually
       covers. A fixed rad/s made the feet skate by ~0.4 m per step at sprint
       speed, because cadence and stride length disagreed. Step length here is a
       linear fit to human gait data: ~0.30 m shuffling, ~1.14 m at 4 m/s. */
    const stepLen = 0.3 + 0.21 * sp;
    const cadence = sp > 0.15 ? sp / stepLen : 1.2;
    bot.phase += dt * cadence * Math.PI;
    return false;
  }

  /** Bleed horizontal speed — the counter-strafe every good player uses. */
  private brake(bot: Bot, dt: number, rate: number): void {
    const k = 1 - Math.exp(-rate * dt);
    bot.vel.x += (0 - bot.vel.x) * k;
    bot.vel.z += (0 - bot.vel.z) * k;
    bot.pos.x += bot.vel.x * dt;
    bot.pos.z += bot.vel.z * dt;
    resolveCircle(bot.pos, bot.vel, BOT_RADIUS, bot.height, this.solidsRef);
    bot.moveAmt += (0 - bot.moveAmt) * (1 - Math.exp(-rate * dt));
  }

  /**
   * Step a wedged body toward the nearest heading with real clearance.
   * Probing beats a random nudge: against a wall the only useful exits are
   * parallel to it, and a blind shove usually re-enters the same face.
   */
  private unstick(bot: Bot): void {
    const solids = this.solidsRef;
    const ox = bot.pos.x;
    const oz = bot.pos.z;
    const step = 0.52 + Math.min(bot.stuckN, 3) * 0.14;
    let bestX = ox;
    let bestZ = oz;
    let bestScore = -Infinity;
    for (let k = 0; k < 8; k++) {
      const a = k * 0.7853981634 + bot.id * 0.7 + bot.stuckN * 0.4;
      const tx = ox + Math.cos(a) * step;
      const tz = oz + Math.sin(a) * step;
      // Never probe across solid walls / 0.5 m brick cover (prevents teleporting through barriers or out of bounds!)
      if (edgeBlocked(ox, oz, tx, tz, BOT_RADIUS * 0.5, bot.pos.y)) continue;
      bot.pos.x = tx;
      bot.pos.z = tz;
      resolveCircle(bot.pos, bot.vel, BOT_RADIUS, bot.height, solids);
      /* Prefer the heading that actually moves furthest from the jam with minimal wall push-back. */
      const pushErr = Math.hypot(bot.pos.x - tx, bot.pos.z - tz);
      const progress = Math.hypot(bot.pos.x - ox, bot.pos.z - oz);
      const score = progress - pushErr * 1.5;
      if (score > bestScore) {
        bestScore = score;
        bestX = bot.pos.x;
        bestZ = bot.pos.z;
      }
    }
    bot.pos.x = bestX;
    bot.pos.z = bestZ;
    bot.vel.x = 0;
    bot.vel.z = 0;
  }

  /**
   * Personal-space resolution between bodies.
   *
   * Nothing in the controller ever considered the *other* bots, so two bodies
   * converging on one waypoint merged into a single silhouette. Overlapping
   * pairs are split along their centre line, then re-resolved against geometry
   * so the shove cannot bury either in a wall. Two passes settle a 12-bot
   * crowd; the player is immovable and only the bot yields.
   */
  private separateBodies(world: BotWorld): void {
    const bots = this.bots;
    const n = bots.length;
    const contact = BOT_RADIUS * 2;
    const playerContact = PLAYER_RADIUS + BOT_RADIUS;

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const a = bots[i];
        if (!a.alive) continue;
        for (let j = i + 1; j < n; j++) {
          const b = bots[j];
          if (!b.alive) continue;
          if (a.pos.y + a.height <= b.pos.y || b.pos.y + b.height <= a.pos.y) continue;
          const dx = b.pos.x - a.pos.x;
          const dz = b.pos.z - a.pos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= contact * contact) continue;
          const d = Math.sqrt(d2);
          let nx: number;
          let nz: number;
          if (d < 1e-4) {
            /* Coincident centres have no axis to split along — derive one from
               the ids so the pair still separates, deterministically. */
            const ang = a.id * 2.399963 + b.id * 1.1;
            nx = Math.cos(ang);
            nz = Math.sin(ang);
          } else {
            nx = dx / d;
            nz = dz / d;
          }
          const gap = contact - (d < 1e-4 ? 0 : d);
          const aHold =
            (a.state === 'CROUCH_COVER' || a.state === 'ENGAGE') &&
            Math.hypot(a.vel.x, a.vel.z) < 0.35;
          const bHold =
            (b.state === 'CROUCH_COVER' || b.state === 'ENGAGE') &&
            Math.hypot(b.vel.x, b.vel.z) < 0.35;
          const wA = aHold && !bHold ? 0.15 : !aHold && bHold ? 0.85 : 0.5;
          const wB = 1 - wA;
          a.pos.x -= nx * gap * wA;
          a.pos.z -= nz * gap * wA;
          b.pos.x += nx * gap * wB;
          b.pos.z += nz * gap * wB;
        }
      }

      /* The player is immovable: a bot that walks into them is the one that
         yields, which stops an enemy standing inside the camera. */
      if (world.playerAlive) {
        const px = world.playerPos.x;
        const pz = world.playerPos.z;
        const py = world.playerPos.y;
        const ph = world.playerHeight;
        for (let i = 0; i < n; i++) {
          const a = bots[i];
          if (!a.alive) continue;
          if (a.pos.y + a.height <= py || py + ph <= a.pos.y) continue;
          const dx = a.pos.x - px;
          const dz = a.pos.z - pz;
          const d2 = dx * dx + dz * dz;
          if (d2 >= playerContact * playerContact) continue;
          const d = Math.sqrt(d2);
          if (d < 1e-4) {
            a.pos.x = px + playerContact;
            continue;
          }
          const push = playerContact - d;
          a.pos.x += (dx / d) * push;
          a.pos.z += (dz / d) * push;
        }
      }

      for (let i = 0; i < n; i++) {
        const a = bots[i];
        if (!a.alive) continue;
        resolveCircle(a.pos, a.vel, BOT_RADIUS, a.height, this.solidsRef);
        a.pos.x = Math.max(BOUNDS_CLAMP.minX, Math.min(BOUNDS_CLAMP.maxX, a.pos.x));
        a.pos.z = Math.max(BOUNDS_CLAMP.minZ, Math.min(BOUNDS_CLAMP.maxZ, a.pos.z));
      }
    }
  }

  /** Feet follow the ground: up and down stair treads, or fall when it ends. */
  private settleHeight(bot: Bot, dt: number): void {
    const { pos, vel } = bot;
    const near = solidsNear(this.solidsRef, pos.x, pos.z);
    const surface = deepSurface(pos.x, pos.y, pos.z);
    const top = Math.max(supportTop(near, pos.x, pos.z, BOT_RADIUS, pos.y + STEP_HEIGHT), surface === undefined ? 0 : Math.min(pos.y + 0.02, surface - 1.5));
    if (vel.y >= 0 && pos.y - top <= STEP_HEIGHT) {
      pos.y = top;
      vel.y = 0;
    } else {
      vel.y -= GRAVITY * dt;
      pos.y += vel.y * dt;
      if (pos.y <= top) {
        pos.y = top;
        vel.y = 0;
      }
    }
    // Shuffle off wall crowns and roofs the same way the player slides off them.
    const under = pos.y > 0 && vel.y === 0 ? solidUnder(near, pos.x, pos.z, BOT_RADIUS, pos.y) : null;
    if (!under?.noStand) return;
    const dir = wayOff(this.solidsRef, under, pos.x, pos.y, pos.z, BOT_RADIUS, bot.height);
    if (dir < 0) return;
    const push = (dir % 2 === 0 ? -4 : 4) * dt;
    if (dir < 2) pos.x += push;
    else pos.z += push;
  }

  /** Eight pellets, spread wider than the player's, each stopped by the first thing it meets. */
  private firePellets(bot: Bot, spec: WeaponSpec, dx: number, dy: number, dz: number, cone: number, world: BotWorld): void {
    const targets: PelletTarget[] = [];
    const ffa = world.mode === 'FFA';
    if (world.playerAlive && (ffa || world.playerTeam !== bot.team)) {
      const p = world.playerPos;
      targets.push({ id: -1, x: p.x, y: p.y, z: p.z, height: world.playerHeight, yaw: world.playerYaw, friend: false });
    }
    for (const o of this.bots) {
      if (o === bot || !o.alive) continue;
      targets.push({ id: o.id, x: o.pos.x, y: o.pos.y, z: o.pos.z, height: o.height, yaw: o.yaw, friend: !ffa && o.team === bot.team });
    }
    const ox = bot.pos.x;
    const oy = bot.pos.y + bot.eye;
    const oz = bot.pos.z;
    const shot = tracePellets(ox, oy, oz, dx, dy, dz, Math.max(cone, spec.baseSpread) * BOT_CONE, world.solids, targets);
    world.pelletsFired?.(bot, shot, ox, oy, oz);
    for (const h of sumPellets(shot, spec)) {
      if (h.target.id === -1) {
        world.damagePlayer(h.damage * this.params[bot.team].hurtShare * (h.headshot ? (1 + this.params[bot.team].headShare) / 2 : 1), h.headshot, h.leg, SHOTGUN, bot.name, bot.team, bot.id, ox, oz);
        continue;
      }
      const o = this.bots.find((b) => b.id === h.target.id);
      const { pellet: p } = h;
      if (o) world.damageBot(o, h.damage, h.headshot, h.leg, SHOTGUN, bot.name, bot.team, bot.id, false, ox, oz, ox + p.dx * p.t, oz + p.dz * p.t);
    }
    bot.recoilPitch += patternAt(spec, bot.shotIndex++)[0] * DEG;
    bot.lastShotAt = world.time;
  }

  /** One trigger pull, along the bot's own facing. */
  private fireRound(bot: Bot, spec: WeaponSpec, cone: number, world: BotWorld): void {
    if (world.noGuns) return;
    const p = this.params[bot.team];
    bot.mag--;
    bot.firing = 1;
    if (!keepsSpawnShield(world.mode, bot.deaths)) bot.spawnProtect = 0;
    bot.burstLeft--;
    bot.fireCooldown = Math.max(spec.interval, spec.boltTime);
    if (bot.burstLeft <= 0) {
      bot.burstLeft = p.burst;
      bot.burstPause = 0.3 + Math.random() * 0.45;
      bot.aimHigh = Math.random() < p.headBias;
    }

    /* The shot leaves the bot's own muzzle, along the bot's own
       facing — never along the vector to the target. */
    const kick = 1 - p.recoilComp;
    const jit = p.jitter * DEG;
    const aimYaw =
      bot.yaw + bot.recoilYaw * kick + bot.aimJitterYaw + (Math.random() - 0.5) * jit;
    const aimPitch =
      bot.pitch + bot.recoilPitch * kick + bot.aimJitterPitch + (Math.random() - 0.5) * jit;

    const cp = Math.cos(aimPitch);
    const dx0 = -Math.sin(aimYaw) * cp;
    const dy0 = Math.sin(aimPitch);
    const dz0 = -Math.cos(aimYaw) * cp;

    if (spec.id === SHOTGUN) {
      this.firePellets(bot, spec, dx0, dy0, dz0, cone, world);
      return;
    }
    applySpread(dx0, dy0, dz0, cone, shotDir);
    const dirX = shotDir.x;
    const dirY = shotDir.y;
    const dirZ = shotDir.z;

    const ox = bot.pos.x;
    const oy = bot.pos.y + bot.eye;
    const oz = bot.pos.z;
    const wallHit = traceShot(ox, oy, oz, dirX, dirY, dirZ, 70, world.solids, bot.weapon, scratchNormal, shotPath);
    const wallT = wallHit.t;

    let hitT = wallT;
    let hitZone = NO_HIT;
    let hitBot: Bot | null = null;
    let hitPlayer = false;

    // player
    if (world.playerAlive && (world.mode === 'FFA' || world.playerTeam !== bot.team)) {
      const t = raycastHitboxes(
        ox, oy, oz, dirX, dirY, dirZ, hitT,
        world.playerPos.x, world.playerPos.y, world.playerPos.z,
        world.playerHeight, world.playerYaw, zoneOut,
      );
      if (t >= 0 && t < hitT) {
        hitT = t;
        hitZone = zoneOut.zone;
        hitPlayer = true;
        hitBot = null;
      }
    }
    // other bots (teammates physically shield/absorb shots instead of bullets ghosting through!)
    let allyBlockedT = wallT;
    let allyBlocked = false;
    for (let j = 0; j < this.bots.length; j++) {
      const o = this.bots[j];
      if (o === bot || !o.alive) continue;
      const isAlly = world.mode !== 'FFA' && o.team === bot.team;
      const t = raycastHitboxes(
        ox, oy, oz, dirX, dirY, dirZ, Math.min(hitT, allyBlockedT),
        o.pos.x, o.pos.y, o.pos.z, o.height, o.yaw, zoneOut,
      );
      if (t >= 0 && t < Math.min(hitT, allyBlockedT)) {
        if (isAlly) {
          allyBlockedT = t;
          allyBlocked = true;
          hitZone = NO_HIT;
          hitBot = null;
          hitPlayer = false;
        } else {
          hitT = t;
          hitZone = zoneOut.zone;
          hitBot = o;
          hitPlayer = false;
        }
      }
    }

    const hitFlesh = hitZone >= 0 && hitT <= wallT && (!allyBlocked || hitT <= allyBlockedT);
    const endT = Math.min(wallT, hitT, allyBlockedT);
    const hitWorld = !hitFlesh && !allyBlocked && wallHit.surface !== 'none';
    world.botFired(
      bot,
      ox + dirX * endT,
      oy + dirY * endT,
      oz + dirZ * endT,
      hitWorld,
      scratchNormal.x,
      scratchNormal.y,
      scratchNormal.z,
    );

    world.shotTravelled?.(bot, wallHit, ox, oy, oz, dirX, dirY, dirZ, endT);

    if (hitFlesh) {
      const zoneMult =
        hitZone === ZONE_HEAD ? spec.headMult : hitZone === ZONE_LEGS ? spec.legMult : 1;
      const dmg = spec.damage * zoneMult * Math.pow(spec.rangeModifier, hitT / 12.5) * powerAt(wallHit, hitT);
      const headshot = hitZone === ZONE_HEAD;
      const isLeg = hitZone === ZONE_LEGS;
      if (hitBot) {
        world.damageBot(
          hitBot,
          dmg,
          headshot,
          isLeg,
          bot.weapon,
          bot.name,
          bot.team,
          bot.id,
          false,
          ox,
          oz,
          ox + dirX * hitT,
          oz + dirZ * hitT,
        );
      } else if (hitPlayer) {
        const fair = headshot ? (1 + (spec.headMult - 1) * p.headShare) / spec.headMult : 1;
        world.damagePlayer(dmg * fair * p.hurtShare, headshot, isLeg, bot.weapon, bot.name, bot.team, bot.id, ox, oz);
      }
    }

    /* recoil — the same table the player fights, only partly cancelled */
    const [pk, yk] = patternAt(spec, bot.shotIndex);
    bot.recoilPitch += pk * DEG;
    bot.recoilYaw += yk * DEG;
    bot.recoilHeat = Math.min(1, bot.recoilHeat + 0.13);
    bot.shotIndex++;
    bot.lastShotAt = world.time;
  }

  /** Lost sight of someone behind a hedge or a door a moment ago: keep shooting at it. */
  private suppress(bot: Bot, spec: WeaponSpec, cone: number, world: BotWorld, dt: number): void {
    if (world.noGuns) return;
    if (!ACTIVE_MAP.lively || bot.lastKnownT > 0.7 || this.params[bot.team].discipline < 0.6 || bot.id % 2 === 1 || bot.reactionT > 0 || bot.reloadT > 0) return;
    if (!bot.lastTargetIsPlayer && !bot.lastTargetBot) return;
    const dx = bot.lastKnownX - bot.pos.x;
    const dy = bot.lastKnownY + 1.1 - bot.pos.y - bot.eye;
    const dz = bot.lastKnownZ - bot.pos.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1 || d > (spec.id === SHOTGUN ? BOT_FIRE_RANGE : 40)) return;
    const turn = this.params[bot.team].turnSpeed * DEG * dt;
    const off = angDelta(bot.yaw, Math.atan2(-dx, -dz));
    bot.yaw += Math.max(-turn, Math.min(turn, off));
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    bot.pitch += Math.max(-turn, Math.min(turn, pitch - bot.pitch));
    if (Math.abs(off) > 0.12 || bot.mag <= 0 || bot.fireCooldown > 0 || bot.burstPause > 0) return;
    const path = traceShot(bot.pos.x, bot.pos.y + bot.eye, bot.pos.z, dx / d, dy / d, dz / d, d, world.solids, bot.weapon, scratchNormal, shotPath);
    if (worthShooting(path, d)) this.fireRound(bot, spec, cone * 2 + 0.07, world);
  }

  /** Somebody went to ground out of sight: now and then, a grenade after them. */
  private lob(bot: Bot, world: BotWorld): void {
    if (!world.throwFrag || world.noGuns || bot.fragWait > 0 || bot.reloadT > 0 || bot.state !== 'FLANK' || this.params[bot.team].reaction > 0.9) return;
    if (bot.lastKnownT < 0.9 || bot.lastKnownT > 3.5 || (!bot.lastTargetIsPlayer && !bot.lastTargetBot)) return;
    // Never a second one while another is out.
    if (world.frags && world.frags.length > 0) return;
    const miss = 1.2 + Math.random() * 2;
    const a = Math.random() * Math.PI * 2;
    const dx = bot.lastKnownX + Math.cos(a) * miss - bot.pos.x;
    const dz = bot.lastKnownZ + Math.sin(a) * miss - bot.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 9 || d > 24 || Math.abs(bot.lastKnownY - bot.pos.y) > 3) return;
    for (const o of this.bots) if (o !== bot && o.alive && o.team === bot.team && world.mode !== 'FFA' && Math.hypot(o.pos.x - bot.lastKnownX, o.pos.z - bot.lastKnownZ) < 8) return;
    bot.fragWait = 28 + Math.random() * 30;
    // Up at about 45 degrees; it rolls the last bit by itself.
    const v = Math.sqrt(GRENADE_GRAVITY * d * 0.82);
    bot.yaw = Math.atan2(-dx, -dz);
    world.throwFrag(bot, (dx / d) * v * 0.72, v * 0.69, (dz / d) * v * 0.72);
  }

  private solidsRef: AABB[] = [];
  /** World snapshot for the current tick — lets `moveTowards` see the player. */
  private worldRef: BotWorld | null = null;

  /* ---------------------------------------------------------------- tick */
  update(dt: number, world: BotWorld): void {
    this.solidsRef = world.solids;
    this.worldRef = world;

    // Only so many aim their best at the player at once, nearest first.
    let onPlayer = 0;
    for (const b of this.bots) {
      b.crowded = false;
      if (!b.alive || !b.hasTarget || !b.targetIsPlayer) continue;
      let closer = 0;
      for (const o of this.bots) if (o !== b && o.alive && o.hasTarget && o.targetIsPlayer && (o.targetDist < b.targetDist || (o.targetDist === b.targetDist && o.id < b.id))) closer++;
      b.crowded = closer >= this.params[b.team].duelists;
      onPlayer++;
    }

    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      const p = this.params[bot.team];
      bot.fragWait -= dt;
      bot.prevPos.x = bot.pos.x;
      bot.prevPos.y = bot.pos.y;
      bot.prevPos.z = bot.pos.z;
      bot.prevYaw = bot.yaw;
      bot.stateT += dt;
      bot.spawnProtect = tickSpawnShield(bot.spawnProtect, dt);
      bot.alerted = Math.max(0, bot.alerted - dt);
      bot.firing = Math.max(0, bot.firing - dt * 8);
      bot.hitFlinch = Math.max(0, bot.hitFlinch - dt * 6.5);
      bot.blindedT = Math.max(0, bot.blindedT - dt);
      bot.hearingCooldown = Math.max(0, bot.hearingCooldown - dt);

      if (!bot.alive) {
        bot.blindedT = 0;
        bot.deathT += dt;
        continue;
      }

      if (bot.operating) {
        bot.vel.x = bot.vel.z = bot.moveAmt = 0;
        const settle = 1 - Math.exp(-dt * 9);
        bot.yaw += angDelta(bot.yaw, Math.atan2(bot.pos.x, bot.pos.z + 11)) * settle;
        bot.pitch += (-0.38 - bot.pitch) * settle;
        continue;
      }
      /* -------------------------------------------- flashed / blinded AI */
      if (bot.blindedT > 0.12) {
        const specBlind = WEAPONS[bot.weapon];
        bot.hasTarget = false;
        bot.targetVisible = false;
        bot.targetBot = null;
        bot.targetIsPlayer = false;
        bot.scopeSettleT = 0;
        bot.reactionT = Math.max(bot.reactionT, p.reaction + 0.18);
        bot.crouchWanted = false;
        // Keep standing back up & recovering recoil cleanly while blinded (never stuck crouched!)
        bot.crouch += (0 - bot.crouch) * (1 - Math.exp(-11 * dt));
        bot.height = BOT_HEIGHT - (BOT_HEIGHT - BOT_CROUCH_HEIGHT) * bot.crouch;
        bot.eye = BOT_EYE - (BOT_EYE - BOT_EYE_CROUCH) * bot.crouch;
        const recBlind = Math.exp(-specBlind.recoilRecovery * dt);
        bot.recoilPitch *= recBlind;
        bot.recoilYaw *= recBlind;
        bot.recoilHeat = Math.max(0, bot.recoilHeat - dt * 0.9);
        if (world.time - bot.lastShotAt > 0.32) bot.shotIndex = 0;
        if (bot.reloadT > 0) {
          bot.reloadT -= dt * (bot.handling ?? 1);
          if (bot.reloadT <= 0) {
            const need = specBlind.mag - bot.mag;
            const take = Math.min(need, bot.reserve);
            bot.mag += take;
            bot.reserve -= take;
            bot.reloadT = 0;
            bot.shotIndex = 0;
          }
        }
        // Stumble slowly away from flash with disoriented yaw wobble
        this.moveTowards(
          bot,
          bot.pos.x + bot.blindDirX * 1.8,
          bot.pos.z + bot.blindDirZ * 1.8,
          p.moveSpeed * 0.44,
          dt,
        );
        bot.yaw += Math.sin(world.time * 4.2 + bot.id * 1.7) * 0.85 * dt;
        bot.pitch += (-0.12 - bot.pitch) * (1 - Math.exp(-6 * dt));
        // Occasional panicked wild shot while blind (real hitscan — dangerous only point-blank!)
        bot.blindFireT -= dt;
        if (bot.blindFireT <= 0 && bot.mag > 0 && bot.reloadT <= 0 && bot.blindedT > 0.8) {
          bot.blindFireT = 0.65 + Math.random() * 0.9;
          bot.mag--;
          bot.firing = 1;
          if (!keepsSpawnShield(world.mode, bot.deaths)) bot.spawnProtect = 0;
          const wy = bot.yaw + (Math.random() - 0.5) * 0.65;
          const wp = (Math.random() - 0.5) * 0.25;
          const cp = Math.cos(wp);
          const dx0 = -Math.sin(wy) * cp;
          const dy0 = Math.sin(wp);
          const dz0 = -Math.cos(wy) * cp;
          if (specBlind.id === SHOTGUN) {
            this.firePellets(bot, specBlind, dx0, dy0, dz0, 0, world);
            continue;
          }
          const ox = bot.pos.x;
          const oy = bot.pos.y + bot.eye;
          const oz = bot.pos.z;
          const wh = traceShot(ox, oy, oz, dx0, dy0, dz0, 45, world.solids, bot.weapon, scratchNormal, shotPath);
          let bt = wh.t;
          let bZone = NO_HIT;
          let bTarget: Bot | null = null;
          let bPlayer = false;
          if (world.playerAlive && (world.mode === 'FFA' || world.playerTeam !== bot.team)) {
            const t = raycastHitboxes(
              ox, oy, oz, dx0, dy0, dz0, bt,
              world.playerPos.x, world.playerPos.y, world.playerPos.z,
              world.playerHeight, world.playerYaw, zoneOut,
            );
            if (t >= 0 && t < bt) { bt = t; bZone = zoneOut.zone; bPlayer = true; }
          }
          for (let j = 0; j < this.bots.length; j++) {
            const o = this.bots[j];
            if (o === bot || !o.alive) continue;
            if (world.mode !== 'FFA' && o.team === bot.team) continue;
            const t = raycastHitboxes(
              ox, oy, oz, dx0, dy0, dz0, bt,
              o.pos.x, o.pos.y, o.pos.z, o.height, o.yaw, zoneOut,
            );
            if (t >= 0 && t < bt) { bt = t; bZone = zoneOut.zone; bTarget = o; bPlayer = false; }
          }
          const bFlesh = bZone >= 0 && bt <= wh.t;
          world.botFired(
            bot,
            ox + dx0 * bt,
            oy + dy0 * bt,
            oz + dz0 * bt,
            !bFlesh && wh.surface !== 'none',
            scratchNormal.x,
            scratchNormal.y,
            scratchNormal.z,
          );
          world.shotTravelled?.(bot, wh, ox, oy, oz, dx0, dy0, dz0, bt);
          if (bFlesh) {
            const zm = bZone === ZONE_HEAD ? specBlind.headMult : bZone === ZONE_LEGS ? specBlind.legMult : 1;
            const dmg = specBlind.damage * zm * Math.pow(specBlind.rangeModifier, bt / 12.5) * powerAt(wh, bt);
            if (bTarget) {
              world.damageBot(
                bTarget,
                dmg,
                bZone === ZONE_HEAD,
                bZone === ZONE_LEGS,
                bot.weapon,
                bot.name,
                bot.team,
                bot.id,
                false,
                ox,
                oz,
                ox + dx0 * bt,
                oz + dz0 * bt,
              );
            } else if (bPlayer) {
              world.damagePlayer(dmg, bZone === ZONE_HEAD, bZone === ZONE_LEGS, bot.weapon, bot.name, bot.team, bot.id, ox, oz);
            }
          }
          const [pk, yk] = patternAt(specBlind, bot.shotIndex);
          bot.recoilPitch += pk * DEG;
          bot.recoilYaw += yk * DEG;
          bot.recoilHeat = Math.min(1, bot.recoilHeat + 0.13);
          bot.shotIndex++;
          bot.lastShotAt = world.time;
        }
        bot.pos.x = Math.max(BOUNDS_CLAMP.minX, Math.min(BOUNDS_CLAMP.maxX, bot.pos.x));
        bot.pos.z = Math.max(BOUNDS_CLAMP.minZ, Math.min(BOUNDS_CLAMP.maxZ, bot.pos.z));
        bot.pos.y = Math.max(0, Math.min(CEILING_Y - bot.height, bot.pos.y));
        continue;
      }

      bot.lastKnownT += dt;

      /* crouch posture */
      const targetCrouch = bot.crouchWanted ? 1 : 0;
      bot.crouch += (targetCrouch - bot.crouch) * (1 - Math.exp(-11 * dt));
      bot.height = BOT_HEIGHT - (BOT_HEIGHT - BOT_CROUCH_HEIGHT) * bot.crouch;
      bot.eye = BOT_EYE - (BOT_EYE - BOT_EYE_CROUCH) * bot.crouch;

      /* perception at 10 Hz, staggered */
      bot.thinkT -= dt;
      if (bot.thinkT <= 0) {
        bot.thinkT = 0.09 + Math.random() * 0.05;
        this.perceive(bot, world);
      } else if (bot.hasTarget && bot.targetVisible) {
        // Keep tracked coordinates live between 10 Hz acquisition ticks and drop dead targets immediately.
        if (bot.targetIsPlayer) {
          if (!world.playerAlive) {
            bot.hasTarget = false;
            bot.targetVisible = false;
            bot.targetIsPlayer = false;
          } else {
            bot.targetX = world.playerPos.x;
            bot.targetY = world.playerPos.y;
            bot.targetZ = world.playerPos.z;
            bot.targetHeight = world.playerHeight;
            bot.targetDist = Math.hypot(bot.targetX - bot.pos.x, bot.targetZ - bot.pos.z);
          }
        } else if (bot.targetBot) {
          if (!bot.targetBot.alive) {
            bot.hasTarget = false;
            bot.targetVisible = false;
            bot.targetBot = null;
          } else {
            bot.targetX = bot.targetBot.pos.x;
            bot.targetY = bot.targetBot.pos.y;
            bot.targetZ = bot.targetBot.pos.z;
            bot.targetHeight = bot.targetBot.height;
            bot.targetDist = Math.hypot(bot.targetX - bot.pos.x, bot.targetZ - bot.pos.z);
          }
        }
      }

      bot.reactionT = Math.max(0, bot.reactionT - dt);
      bot.fireCooldown = Math.max(0, bot.fireCooldown - dt);
      bot.burstPause = Math.max(0, bot.burstPause - dt);

      const spec = WEAPONS[bot.weapon];

      /* ------------------------------------------------- recoil recovery */
      /* Identical to the player's: exponential decay plus heat bleed. */
      const rec = Math.exp(-spec.recoilRecovery * dt);
      bot.recoilPitch *= rec;
      bot.recoilYaw *= rec;
      bot.recoilHeat = Math.max(0, bot.recoilHeat - dt * 0.9);
      if (world.time - bot.lastShotAt > 0.32) bot.shotIndex = 0;

      /* Slow hand drift — a random walk, frame-rate independent. */
      const drift = p.jitter * 0.006 * dt * 60;
      bot.aimJitterYaw += (Math.random() - 0.5) * drift;
      bot.aimJitterPitch += (Math.random() - 0.5) * drift;
      const jd = Math.exp(-3.5 * dt);
      bot.aimJitterYaw *= jd;
      bot.aimJitterPitch *= jd;

      /* ---------------------------------------------------- reload timer */
      if (bot.reloadT > 0) {
        bot.reloadT -= dt * (bot.handling ?? 1);
        if (bot.reloadT <= 0) {
          const need = spec.mag - bot.mag;
          const take = Math.min(need, bot.reserve);
          bot.mag += take;
          bot.reserve -= take;
          bot.reloadT = 0;
          bot.shotIndex = 0;
          bot.recoilPitch = 0;
          bot.recoilYaw = 0;
          bot.recoilHeat = 0;
          bot.state = bot.hasTarget ? 'ENGAGE' : 'PATROL';
        }
      }

      /* ------------------------------------- current cone (gates firing) */
      /* The same function the player's shot goes through — so a strafing
         bot genuinely cannot hit, and has to stop to shoot. */
      const horizSpd = Math.hypot(bot.vel.x, bot.vel.z);
      const wantsScope = spec.id === 5 && bot.hasTarget && horizSpd < 0.8 && bot.reactionT <= 0;
      bot.scopeSettleT = wantsScope ? bot.scopeSettleT + dt : 0;
      const botScoped = wantsScope && bot.scopeSettleT >= 0.24;
      const coneNow = computeSpread(
        spec,
        horizSpd,
        true,
        bot.crouch > 0.5,
        bot.recoilHeat,
        botScoped,
        false,
      );
      const need = hitRadiusFor(p.discipline) * (bot.holdFire ? 1 : GATE_HYSTERESIS);
      /* Only a held target has a meaningful range; without one `targetDist` is
         whatever the last contact left behind. */
      bot.holdFire =
        bot.hasTarget &&
        (spec.id === SHOTGUN ? bot.targetDist > BOT_FIRE_RANGE : bot.targetDist > 4 && coneNow * bot.targetDist > need);

      /* --------------------------------------------- tactical state machine */
      if (bot.reloadT > 0) {
        bot.state = 'RELOAD';
      } else if (bot.mag <= 0) {
        if (bot.reserve > 0) {
          bot.reloadT = spec.reloadTime;
          bot.state = 'RELOAD';
          bot.stateT = 0;
        } else {
          bot.reserve = spec.reserve;
          bot.reloadT = spec.reloadTime;
          bot.state = 'RELOAD';
          bot.stateT = 0;
        }
      } else if (bot.hasTarget) {
        const lowHp = bot.health < p.crouchHp;
        if (lowHp && p.crouchHp > 0 && bot.state !== 'CROUCH_COVER' && bot.stateT > 0.45) {
          const coverNode = bestCoverNode(bot.pos.x, bot.pos.z, bot.targetX, bot.targetZ, true, bot.pos.y);
          const dCover = Math.hypot(WAYPOINTS[coverNode].x - bot.pos.x, WAYPOINTS[coverNode].z - bot.pos.z);
          if (dCover < 13) {
            bot.state = 'CROUCH_COVER';
            bot.stateT = 0;
            this.repath(bot, coverNode);
          } else {
            bot.state = 'STRAFE_DUEL';
            bot.stateT = 0;
          }
        } else if (bot.state === 'CROUCH_COVER') {
          // Stay in cover state until cover cycle completes or target drops.
        } else if (bot.reactionT > 0) {
          bot.state = 'ENGAGE';
        } else if (bot.state === 'STRAFE_DUEL' && bot.stateT > 2.2) {
          bot.state = 'ENGAGE';
          bot.stateT = 0;
        } else if (Math.random() < p.strafeChance * dt * 6 && bot.state !== 'STRAFE_DUEL') {
          bot.state = 'STRAFE_DUEL';
          bot.stateT = 0;
          bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
        } else if (bot.state !== 'STRAFE_DUEL') {
          bot.state = 'ENGAGE';
        }
      } else if (bot.state === 'CROUCH_COVER' && bot.stateT < 2.6) {
        // Stay committed to reaching/holding cover briefly even after cover breaks LOS!
      } else if (bot.lastKnownT < SEARCH_TIME) {
        // Contact lost but not forgotten: move to the last known position.
        if (bot.state !== 'FLANK') {
          bot.state = 'FLANK';
          bot.stateT = 0;
          this.repath(bot, nearestNode(bot.lastKnownX, bot.lastKnownZ, bot.lastKnownY));
        }
      } else if (bot.state !== 'PATROL') {
        bot.state = 'PATROL';
        bot.stateT = 0;
        this.pickPatrolGoal(bot);
      }

      /* The bomb outranks the fight: run, still shooting at whoever is in view. */
      const fleeing = this.mustRun(bot, world);
      if (fleeing) {
        const heading = bot.path.length > 0 ? bot.path[bot.path.length - 1] : -1;
        if (bot.state !== 'FLANK' || heading < 0 || isAvoided(heading)) {
          bot.stateT = 0;
          this.repath(bot, NEAREST_SAFE);
        }
        bot.state = 'FLANK';
      }

      /* ----------------------------------------------------------- movement */
      const speed = p.moveSpeed;
      bot.crouchWanted = false;
      if (bot.state !== 'PATROL' && bot.state !== 'FLANK') bot.running = false;

      /* Fell in the pool: nothing else matters until out, by the wide stair. */
      if (deepSurface(bot.pos.x, bot.pos.y, bot.pos.z) !== undefined && bot.pos.z < 12.4) {
        bot.path.length = 0;
        this.moveTowards(bot, bot.pos.x, 14.8, speed * SWIM_SPEED, dt);
        bot.state = 'PATROL';
        continue;
      }

      /* Standing in fire: out by the shortest way, and never mind the gun. */
      const out = world.fires?.lit ? world.fires.wayOut(bot.pos.x, bot.pos.y, bot.pos.z) : null;
      if (out) {
        const desired = Math.atan2(bot.pos.x - out.x, bot.pos.z - out.z);
        const turn = p.turnSpeed * DEG * dt;
        bot.running = true;
        this.moveTowards(bot, out.x, out.z, RUN_TOP, dt);
        bot.yaw += Math.max(-turn, Math.min(turn, angDelta(bot.yaw, desired)));
        bot.pitch += (0 - bot.pitch) * (1 - Math.exp(-6 * dt));
        bot.aimReady = false;
        // What burnt it is not somebody to go looking for in there.
        bot.lastKnownT = SEARCH_TIME + 1;
        if (!fleeing) bot.path.length = 0;
        bot.state = fleeing ? 'FLANK' : 'PATROL';
        bot.stuckT = 0;
        continue;
      }

      /* A grenade at its feet outranks everything, once it has been seen. */
      const frag = world.frags?.find((f) => f.age > 0.35 + p.reaction && Math.abs(f.y - bot.pos.y) < 3 && Math.hypot(f.x - bot.pos.x, f.z - bot.pos.z) < 8.5);
      if (frag) {
        const away = Math.atan2(bot.pos.z - frag.z, bot.pos.x - frag.x) + (bot.id % 2 ? 0.45 : -0.45);
        bot.path.length = 0;
        bot.running = true;
        this.moveTowards(bot, bot.pos.x + Math.cos(away) * 3, bot.pos.z + Math.sin(away) * 3, Math.min(RUN_TOP, speed * RUN), dt);
      } else switch (bot.state) {
        case 'PATROL':
        case 'FLANK': {
          if (bot.path.length === 0 || bot.pathIdx >= bot.path.length) {
            if (bot.state === 'FLANK') {
              // Area searched, nothing found — stand down.
              bot.lastKnownT = SEARCH_TIME + 1;
              bot.state = 'PATROL';
              bot.stateT = 0;
            }
            this.pickPatrolGoal(bot);
          }
          if (bot.path.length > 0) {
            const node = WAYPOINTS[bot.path[Math.min(bot.pathIdx, bot.path.length - 1)]];
            const arrived = this.moveTowards(bot, node.x, node.z, this.pace(bot, dt, fleeing), dt);
            if (arrived) {
              bot.pathIdx++;
              if (bot.pathIdx >= bot.path.length) {
                bot.path.length = 0;
                if (bot.state === 'FLANK') {
                  bot.state = 'PATROL';
                  bot.stateT = 0;
                }
              }
            }
            const dirX = node.x - bot.pos.x;
            const dirZ = node.z - bot.pos.z;
            if (dirX * dirX + dirZ * dirZ > 0.01) {
              const desired = Math.atan2(-dirX, -dirZ);
              const maxNavTurn = p.turnSpeed * DEG * dt * 0.7;
              bot.yaw += Math.max(-maxNavTurn, Math.min(maxNavTurn, angDelta(bot.yaw, desired)));
            }
          }
          break;
        }
        case 'ENGAGE': {
          // A shotgun has to get close first.
          if (spec.id === SHOTGUN && bot.targetDist > BOT_CLOSE_TO) {
            this.moveTowards(bot, bot.targetX, bot.targetZ, speed, dt);
            break;
          }
          // hold position, counter-strafe to near zero speed, aim
          this.brake(bot, dt, 8);
          break;
        }
        case 'STRAFE_DUEL': {
          if (bot.holdFire && spec.id !== SHOTGUN) {
            /* Strafe-stop-shoot: no point sliding sideways through a cone
               this wide, so plant and let the spread close. */
            this.brake(bot, dt, 9);
            break;
          }
          bot.strafeT -= dt;
          if (bot.strafeT <= 0) {
            bot.strafeT = 0.45 + Math.random() * 0.75;
            bot.strafeDir *= -1;
          }
          const dx = bot.targetX - bot.pos.x;
          const dz = bot.targetZ - bot.pos.z;
          const d = Math.hypot(dx, dz) || 1;
          const px = -dz / d;
          const pz = dx / d;
          // Weapon-aware engagement spacing (AWP long, rifles mid, MP5 close)
          const minRng = spec.id === 5 ? 12 : spec.id === SHOTGUN ? 2.5 : spec.id === 3 ? 3.5 : 6;
          const maxRng = spec.id === 5 ? 24 : spec.id === SHOTGUN ? BOT_CLOSE_TO : spec.id === 3 ? 8.5 : 12;
          const radial = d > maxRng ? 0.9 : d < minRng ? -0.9 : 0;
          const mx = px * bot.strafeDir + (dx / d) * radial;
          const mz = pz * bot.strafeDir + (dz / d) * radial;
          const ml = Math.hypot(mx, mz) || 1;
          this.moveTowards(
            bot,
            bot.pos.x + (mx / ml) * 2,
            bot.pos.z + (mz / ml) * 2,
            speed * 0.78,
            dt,
          );
          break;
        }
        case 'CROUCH_COVER': {
          const coverWp = WAYPOINTS[bot.goalNode];
          const atCover =
            coverWp &&
            coverWp.cover &&
            Math.hypot(coverWp.x - bot.pos.x, coverWp.z - bot.pos.z) < 0.85;

          if (atCover) {
            bot.path.length = 0;
            this.brake(bot, dt, 9);
            bot.coverPeekT = (bot.coverPeekT + dt) % 1.45;
            // Timed crouch-peek rhythm behind 1.35 m brick cover (never stays pinned down forever!)
            bot.crouchWanted =
              bot.reloadT > 0 ||
              bot.burstPause > 0 ||
              (!bot.hasTarget && bot.coverPeekT < 0.8);
          } else if (
            coverWp &&
            coverWp.cover &&
            bot.path.length === 0 &&
            Math.hypot(coverWp.x - bot.pos.x, coverWp.z - bot.pos.z) < 3.5 &&
            lineWalkable(bot.pos.x, bot.pos.z, coverWp.x, coverWp.z, bot.pos.y, coverWp.y)
          ) {
            // Close to cover node (pushed ~1 m outside arrival radius): walk straight onto it (no 60 Hz A* spam!)
            this.moveTowards(bot, coverWp.x, coverWp.z, speed * 0.9, dt);
          } else {
            // Follow the computed A* path cleanly to the chosen shielded cover node.
            if (bot.path.length === 0 || bot.pathIdx >= bot.path.length) {
              const coverNode = bestCoverNode(
                bot.pos.x,
                bot.pos.z,
                bot.hasTarget ? bot.targetX : bot.lastKnownX,
                bot.hasTarget ? bot.targetZ : bot.lastKnownZ,
                bot.hasTarget || bot.lastKnownT < SEARCH_TIME,
                bot.pos.y,
              );
              this.repath(bot, coverNode);
            }
            if (bot.path.length > 0) {
              const wp = WAYPOINTS[bot.path[Math.min(bot.pathIdx, bot.path.length - 1)]];
              // Hurt and in the open: get there as fast as legs allow.
              bot.running = true;
              const arrived = this.moveTowards(bot, wp.x, wp.z, Math.min(RUN_TOP, speed * RUN), dt);
              if (arrived) bot.pathIdx++;
            } else {
              bot.crouchWanted = true;
              this.brake(bot, dt, 8);
            }
          }
          if (bot.stateT > 5.0 && !bot.hasTarget) {
            bot.state = 'FLANK';
            bot.stateT = 0;
          }
          break;
        }
        case 'RELOAD': {
          if (bot.hasTarget) {
            // Step laterally & duck while reloading under fire instead of standing frozen
            bot.crouchWanted = true;
            const dx = bot.targetX - bot.pos.x;
            const dz = bot.targetZ - bot.pos.z;
            const d = Math.hypot(dx, dz) || 1;
            const sx = (-dz / d) * bot.strafeDir - (dx / d) * 0.65;
            const sz = (dx / d) * bot.strafeDir - (dz / d) * 0.65;
            const sl = Math.hypot(sx, sz) || 1;
            this.moveTowards(
              bot,
              bot.pos.x + (sx / sl) * 1.8,
              bot.pos.z + (sz / sl) * 1.8,
              speed * 0.55,
              dt,
            );
          } else {
            this.brake(bot, dt, 9);
            if (bot.health < 45) bot.crouchWanted = true;
          }
          break;
        }
      }

      /* -------------------------------------------- locomotion watchdog */
      const wantsToTravel =
        (bot.state === 'PATROL' || bot.state === 'FLANK' || bot.state === 'CROUCH_COVER') &&
        bot.path.length > 0;
      if (!wantsToTravel) {
        bot.stuckT = 0;
        bot.stuckN = 0;
        bot.stuckX = bot.pos.x;
        bot.stuckZ = bot.pos.z;
      } else {
        bot.stuckT += dt;
        if (bot.stuckT >= STUCK_WINDOW) {
          const travelled = Math.hypot(bot.pos.x - bot.stuckX, bot.pos.z - bot.stuckZ);
          bot.stuckT = 0;
          bot.stuckX = bot.pos.x;
          bot.stuckZ = bot.pos.z;
          if (travelled < STUCK_TRAVEL) {
            bot.stuckN++;
            this.unstick(bot);
            bot.path.length = 0;
            bot.pathIdx = 0;
            this.pickPatrolGoal(bot);
            bot.state = 'PATROL';
            bot.stateT = 0;
          } else {
            bot.stuckN = 0;
          }
        }
      }

      if (!bot.running) bot.breath = Math.min(1, bot.breath + dt / 5);

      /* ------------------------------------------------------------- aiming */
      if (bot.hasTarget) {
        const eyeY = bot.pos.y + bot.eye;
        const dx = bot.targetX - bot.pos.x;
        const dz = bot.targetZ - bot.pos.z;
        /* Aim at head height if only head peeks over brick cover, or when aimHigh is active. */
        const aimRatio = !bot.targetChestVisible ? 0.9 : bot.aimHigh ? 0.92 : 0.58;
        const aimPointY = bot.targetY + bot.targetHeight * aimRatio;
        const dy = aimPointY - eyeY;
        const flat = Math.hypot(dx, dz) || 1;
        /* Nobody's aim is on the spot at once. It lands somewhere near, wanders in,
           and always runs a little behind somebody who crosses it. */
        const straight = Math.atan2(-dx, -dz);
        if (bot.reactionT <= 0) bot.aimT += dt;
        bot.aimWay += (Math.random() - 0.5) * 5 * Math.sqrt(dt);
        const cross = Number.isNaN(bot.aimSeen) ? 0 : angDelta(bot.aimSeen, straight) / Math.max(dt, 1e-3);
        bot.aimSeen = straight;
        bot.aimCross += (Math.max(-3, Math.min(3, cross)) - bot.aimCross) * (1 - Math.exp(-7 * dt));
        const wide = (p.aimFloor + (p.aimSnap - p.aimFloor) * Math.exp(-bot.aimT / p.aimSettle)) * DEG * (bot.crowded ? 2.2 : 1) * (0.75 + Math.min(1, horizSpd / 4) * 0.6);
        const desiredYaw = straight + Math.cos(bot.aimWay) * wide - bot.aimCross * p.aimLag;
        const desiredPitch = Math.atan2(dy, flat) + Math.sin(bot.aimWay) * wide * 0.6;

        // Still working out what it saw: the head turns, but slowly.
        const maxTurn = ((p.turnSpeed * Math.PI) / 180) * dt * (bot.reactionT > 0 ? 0.35 : 1);
        bot.yaw += Math.max(-maxTurn, Math.min(maxTurn, angDelta(bot.yaw, desiredYaw)));
        bot.pitch += Math.max(-maxTurn, Math.min(maxTurn, desiredPitch - bot.pitch));

        const yawErr = Math.abs(angDelta(bot.yaw, desiredYaw));
        const pitchErr = Math.abs(desiredPitch - bot.pitch);
        const aimTol = Math.min(0.12, 0.02 + 0.6 / Math.max(3, bot.targetDist));
        bot.aimReady = yawErr < aimTol && pitchErr < aimTol * 0.7;

        /* ------------------------------------------------------------- fire */
        const canFire =
          bot.reactionT <= 0 &&
          bot.reloadT <= 0 &&
          bot.mag > 0 &&
          bot.fireCooldown <= 0 &&
          bot.burstPause <= 0 &&
          bot.targetDist < 48 &&
          bot.aimReady &&
          !bot.holdFire;

        if (canFire) {
          this.fireRound(bot, spec, coneNow, world);
        }
      } else {
        // idle scan
        bot.pitch += (0 - bot.pitch) * (1 - Math.exp(-6 * dt));
        if (onPlayer < 3) this.lob(bot, world);
        this.suppress(bot, spec, coneNow, world, dt);
      }

      /* keep inside the arena */
      bot.pos.x = Math.max(BOUNDS_CLAMP.minX, Math.min(BOUNDS_CLAMP.maxX, bot.pos.x));
      bot.pos.z = Math.max(BOUNDS_CLAMP.minZ, Math.min(BOUNDS_CLAMP.maxZ, bot.pos.z));
      bot.pos.y = Math.max(0, Math.min(CEILING_Y - bot.height, bot.pos.y));
    }

    /* Bodies are separated *after* everyone has moved, so the pass sees one
       consistent set of positions rather than a half-updated list. */
    this.separateBodies(world);
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (!bot.alive) {
        bot.gait.reset();
        continue;
      }
      this.settleHeight(bot, dt);
      if (bot.vel.y !== 0 || bot.crouch > 0.5) {
        bot.gait.reset();
        continue;
      }
      const { pos, prevPos, vel } = bot;
      const travel = Math.hypot(pos.x - prevPos.x, pos.z - prevPos.z);
      const contact = bot.gait.advance(travel, pos.y - prevPos.y, Math.hypot(vel.x, vel.z));
      if (contact) world.botStep(bot, contact);
    }
  }
}
