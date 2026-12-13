/**
 * Multi-tier bot AI: perception → tactical FSM → steering → hitscan.
 * States: PATROL, ENGAGE, STRAFE_DUEL, CROUCH_COVER, RELOAD, FLANK.
 *
 * Fairness contract: a bot shoots along *its own facing*, through the same
 * `computeSpread` cone and the same `patternAt` recoil table the player uses.
 * Difficulty tunes skill (reaction, tracking rate, recoil control, trigger
 * discipline) — never immunity to the simulation.
 */
import {
  BOT_EYE,
  BOT_EYE_CROUCH,
  BOT_HEIGHT,
  BOT_RADIUS,
  CEILING_Y,
} from '../constants';
import { WAYPOINTS } from '../map/map-1000';
import type { AABB, BotDifficulty, BotState, MatchMode, Team, WeaponId } from '../types';
import {
  NO_HIT,
  ZONE_HEAD,
  ZONE_LEGS,
  applySpread,
  raycastHitboxes,
  raycastSolids,
} from '../weapons/ballistics';
import { WEAPONS, computeSpread, patternAt } from '../weapons/weapon-specs';
import { findPath, nearestNode, randomNode } from './nav-graph';
import { v3, type V3 } from '../math/pool';

const DEG = Math.PI / 180;

/** Seconds a bot will search a last-known position before giving up. */
const SEARCH_TIME = 5;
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
}

export const DIFFICULTY: Record<BotDifficulty, BotParams> = {
  low: {
    reaction: 0.58,
    turnSpeed: 110,
    jitter: 3.2,
    headBias: 0.06,
    strafeChance: 0.12,
    crouchHp: 0,
    burst: 3,
    viewFov: 95,
    hearing: 12,
    hearingErr: 0.34,
    recoilComp: 0.25,
    discipline: 0.12,
    moveSpeed: 3.4,
  },
  medium: {
    reaction: 0.34,
    turnSpeed: 190,
    jitter: 1.9,
    headBias: 0.16,
    strafeChance: 0.35,
    crouchHp: 45,
    burst: 5,
    viewFov: 105,
    hearing: 18,
    hearingErr: 0.24,
    recoilComp: 0.5,
    discipline: 0.4,
    moveSpeed: 4.0,
  },
  high: {
    reaction: 0.23,
    turnSpeed: 280,
    jitter: 1.1,
    headBias: 0.28,
    strafeChance: 0.6,
    crouchHp: 55,
    burst: 7,
    viewFov: 115,
    hearing: 24,
    hearingErr: 0.16,
    recoilComp: 0.7,
    discipline: 0.66,
    moveSpeed: 4.5,
  },
  expert: {
    reaction: 0.185,
    turnSpeed: 380,
    jitter: 0.6,
    headBias: 0.42,
    strafeChance: 0.82,
    crouchHp: 65,
    burst: 9,
    viewFov: 125,
    hearing: 30,
    hearingErr: 0.1,
    recoilComp: 0.85,
    discipline: 0.86,
    moveSpeed: 4.9,
  },
};

const CT_NAMES = ['Sable', 'Viper', 'Kilo', 'Rook', 'Talon', 'Ironside', 'Cobalt', 'Havoc'];
const T_NAMES = ['Kestrel', 'Ravine', 'Nomad', 'Dagger', 'Ember', 'Husk', 'Marrow', 'Scorch'];

export interface Bot {
  id: number;
  name: string;
  team: Team;
  alive: boolean;
  pos: V3;
  vel: V3;
  yaw: number;
  pitch: number;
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
  targetX: number;
  targetY: number;
  targetZ: number;
  /** target's collision height — aim points are derived from the *victim's* body */
  targetHeight: number;
  targetDist: number;
  lostT: number;
  lastKnownX: number;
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
  strafeDir: number;
  strafeT: number;
  crouchWanted: boolean;
  kills: number;
  deaths: number;
  stepDist: number;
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
}

export interface BotWorld {
  solids: AABB[];
  playerPos: V3;
  playerHeight: number;
  playerEye: number;
  playerAlive: boolean;
  playerTeam: Team;
  playerCrouch: boolean;
  mode: MatchMode;
  time: number;
  noiseX: number;
  noiseZ: number;
  noiseT: number;
  damagePlayer(
    amount: number,
    headshot: boolean,
    attackerName: string,
    attackerTeam: Team,
    fromX: number,
    fromZ: number,
  ): void;
  damageBot(
    target: Bot,
    amount: number,
    headshot: boolean,
    attackerName: string,
    attackerTeam: Team,
    attackerIsPlayer: boolean,
    fromX: number,
    fromZ: number,
  ): void;
  botFired(bot: Bot, tx: number, ty: number, tz: number): void;
  botStep(bot: Bot): void;
}

/* --------------------------------------------------------------- helpers */
function angDelta(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const scratchNormal = { x: 0, y: 0, z: 0 };
/** Module-local shot direction — never shares scratch with the engine. */
const shotDir = v3();
const zoneOut = { zone: -1 };

function resolveCircle(pos: V3, r: number, h: number, solids: AABB[]): void {
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (
      pos.x + r <= b.minX ||
      pos.x - r >= b.maxX ||
      pos.z + r <= b.minZ ||
      pos.z - r >= b.maxZ ||
      pos.y + h <= b.minY ||
      pos.y >= b.maxY
    ) {
      continue;
    }
    const dLeft = pos.x - (b.minX - r);
    const dRight = b.maxX + r - pos.x;
    const dBack = pos.z - (b.minZ - r);
    const dFront = b.maxZ + r - pos.z;
    const m = Math.min(dLeft, dRight, dBack, dFront);
    if (m === dLeft) pos.x = b.minX - r;
    else if (m === dRight) pos.x = b.maxX + r;
    else if (m === dBack) pos.z = b.minZ - r;
    else pos.z = b.maxZ + r;
  }
}

/* ----------------------------------------------------------- constructor */
export function createBot(
  id: number,
  team: Team,
  x: number,
  z: number,
  yaw: number,
  index: number,
): Bot {
  const names = team === 'CT' ? CT_NAMES : T_NAMES;
  const weapon: WeaponId = index % 4 === 3 ? 5 : index % 3 === 2 ? 3 : team === 'CT' ? 2 : 1;
  const spec = WEAPONS[weapon];
  return {
    id,
    name: names[index % names.length],
    team,
    alive: true,
    pos: { x, y: 0, z },
    vel: { x: 0, y: 0, z: 0 },
    yaw,
    pitch: 0,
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
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    targetHeight: BOT_HEIGHT,
    targetDist: 999,
    lostT: 0,
    lastKnownX: x,
    lastKnownZ: z,
    lastKnownT: 99,
    path: [],
    pathIdx: 0,
    goalNode: nearestNode(x, z),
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
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    strafeT: 0.6 + Math.random() * 0.8,
    crouchWanted: false,
    kills: 0,
    deaths: 0,
    stepDist: 0,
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
  };
}

/* ------------------------------------------------------------- controller */
export class BotController {
  bots: Bot[] = [];
  private params: BotParams = DIFFICULTY.medium;
  private scratchPath: number[] = [];

  setDifficulty(d: BotDifficulty): void {
    this.params = DIFFICULTY[d];
  }

  reset(): void {
    this.bots.length = 0;
  }

  /**
   * Gunfire awareness. A shot tells nearby bots roughly where it came from —
   * it never hands them a targeting lock, and the estimate degrades with
   * distance the way a listener's would. `sourceTeam` keeps a team from
   * investigating its own muzzle flashes.
   */
  alertBots(x: number, z: number, world: BotWorld, sourceTeam?: Team): void {
    const p = this.params;
    for (const b of this.bots) {
      if (!b.alive) continue;
      if (sourceTeam && world.mode !== 'FFA' && b.team === sourceTeam) continue;
      const d = Math.hypot(b.pos.x - x, b.pos.z - z);
      if (d > p.hearing) continue;
      b.alerted = Math.max(b.alerted, 1.8);
      if (b.hasTarget) continue;

      const err = d * p.hearingErr;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * err;
      b.lastKnownX = x + Math.cos(a) * r;
      b.lastKnownZ = z + Math.sin(a) * r;
      b.lastKnownT = Math.min(b.lastKnownT, 1.2);

      if (b.state === 'PATROL' || b.state === 'FLANK') {
        this.repath(b, nearestNode(b.lastKnownX, b.lastKnownZ));
        b.state = 'FLANK';
        b.stateT = 0;
      }
    }
    void world;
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
  ): boolean {
    const dx = tx - bx;
    const dy = ty - by;
    const dz = tz - bz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.01) return true;
    const t = raycastSolids(bx, by, bz, dx / dist, dy / dist, dz / dist, dist, solids, scratchNormal).t;
    return t >= dist - 0.12;
  }

  private perceive(bot: Bot, world: BotWorld): void {
    const p = this.params;
    const cosFov = Math.cos((p.viewFov * Math.PI) / 360);
    const fx = -Math.sin(bot.yaw);
    const fz = -Math.cos(bot.yaw);
    const eyeY = bot.pos.y + bot.eye;

    // holder object: property reads are never narrowed by closure analysis
    const best: {
      score: number;
      bot: Bot | null;
      isPlayer: boolean;
      x: number;
      y: number;
      z: number;
      height: number;
      dist: number;
    } = {
      score: -Infinity,
      bot: null,
      isPlayer: false,
      x: 0,
      y: 0,
      z: 0,
      height: BOT_HEIGHT,
      dist: 0,
    };

    const consider = (
      isPlayer: boolean,
      other: Bot | null,
      x: number,
      feetY: number,
      z: number,
      team: Team,
      height: number,
    ): void => {
      if (isPlayer && !world.playerAlive) return;
      if (!isPlayer && (!other || !other.alive)) return;
      if (world.mode !== 'FFA' && team === bot.team) return;
      const dx = x - bot.pos.x;
      const dz = z - bot.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 58) return;

      const isCurrent = (!isPlayer && other === bot.targetBot) || (isPlayer && bot.targetIsPlayer);

      // Field of view gates *acquisition*. A bot cannot lock onto something
      // outside its cone — that is what used to let them track through walls
      // behind their own backs. An existing track survives the check so a
      // strafing target is not dropped mid-turn.
      const dot = (dx / (dist || 1)) * fx + (dz / (dist || 1)) * fz;
      if (!isCurrent && dot < cosFov) return;

      // A lock always requires line of sight to the target's own chest.
      const chestY = feetY + height * 0.62;
      if (!this.canSee(bot.pos.x, eyeY, bot.pos.z, x, chestY, z, world.solids)) return;

      let score = 1000 - dist;
      if (isCurrent) score += 260;
      if (score > best.score) {
        best.score = score;
        best.bot = other;
        best.isPlayer = isPlayer;
        best.x = x;
        best.y = feetY;
        best.z = z;
        best.height = height;
        best.dist = dist;
      }
    };

    consider(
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
      consider(false, o, o.pos.x, o.pos.y, o.pos.z, o.team, o.height);
    }

    if (best.score === -Infinity) {
      bot.hasTarget = false;
      bot.targetVisible = false;
      bot.targetBot = null;
      bot.lostT += 0.1;
      return;
    }

    const wasTargeting = bot.hasTarget;
    // Read *before* the reset below — it is the gap since the last sighting.
    const gap = bot.lastKnownT;
    bot.hasTarget = true;
    bot.targetIsPlayer = best.isPlayer;
    bot.targetBot = best.bot;
    bot.targetX = best.x;
    bot.targetY = best.y;
    bot.targetZ = best.z;
    bot.targetHeight = best.height;
    bot.targetDist = best.dist;
    bot.targetVisible = true;
    bot.lastKnownX = best.x;
    bot.lastKnownZ = best.z;
    bot.lastKnownT = 0;
    bot.lostT = 0;
    // Re-acquiring a target that never really left does not re-charge the
    // full reaction delay — that is what made flicker-in-cover feel like aimbot.
    if (!wasTargeting && gap > REACQUIRE_GRACE) bot.reactionT = p.reaction;
  }

  /* --------------------------------------------------------------- paths */
  private repath(bot: Bot, goal: number): void {
    this.scratchPath.length = 0;
    const start = nearestNode(bot.pos.x, bot.pos.z);
    if (findPath(start, goal, this.scratchPath)) {
      bot.path.length = 0;
      for (let i = 1; i < this.scratchPath.length; i++) bot.path.push(this.scratchPath[i]);
      bot.pathIdx = 0;
    } else {
      bot.path.length = 0;
    }
    bot.goalNode = goal;
  }

  private pickPatrolGoal(bot: Bot): void {
    const wantCover = Math.random() < 0.32;
    const goal = randomNode((w) => {
      if (wantCover) return w.cover;
      return !w.alcove || Math.random() < 0.4;
    });
    this.repath(bot, goal);
  }

  /* ------------------------------------------------------------- movement */
  private moveTowards(bot: Bot, tx: number, tz: number, speed: number, dt: number): boolean {
    const dx = tx - bot.pos.x;
    const dz = tz - bot.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.35) {
      bot.moveAmt += (0 - bot.moveAmt) * (1 - Math.exp(-10 * dt));
      return true;
    }
    const nx = dx / d;
    const nz = dz / d;
    const targetVx = nx * speed;
    const targetVz = nz * speed;
    const k = 1 - Math.exp(-11 * dt);
    bot.vel.x += (targetVx - bot.vel.x) * k;
    bot.vel.z += (targetVz - bot.vel.z) * k;
    bot.pos.x += bot.vel.x * dt;
    bot.pos.z += bot.vel.z * dt;
    resolveCircle(bot.pos, BOT_RADIUS, bot.height, this.solidsRef);
    const sp = Math.hypot(bot.vel.x, bot.vel.z);
    bot.moveAmt = Math.min(1, sp / 3.2);
    bot.phase += dt * (3.4 + sp * 1.5);
    bot.stepDist += sp * dt;
    return false;
  }

  /** Bleed horizontal speed — the counter-strafe every good player uses. */
  private brake(bot: Bot, dt: number, rate: number): void {
    const k = 1 - Math.exp(-rate * dt);
    bot.vel.x += (0 - bot.vel.x) * k;
    bot.vel.z += (0 - bot.vel.z) * k;
    bot.pos.x += bot.vel.x * dt;
    bot.pos.z += bot.vel.z * dt;
    resolveCircle(bot.pos, BOT_RADIUS, bot.height, this.solidsRef);
    bot.moveAmt += (0 - bot.moveAmt) * (1 - Math.exp(-rate * dt));
  }

  private solidsRef: AABB[] = [];

  /* ---------------------------------------------------------------- tick */
  update(dt: number, world: BotWorld): void {
    this.solidsRef = world.solids;
    const p = this.params;

    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      bot.stateT += dt;
      bot.spawnProtect = Math.max(0, bot.spawnProtect - dt);
      bot.alerted = Math.max(0, bot.alerted - dt);
      bot.firing = Math.max(0, bot.firing - dt * 8);

      if (!bot.alive) {
        bot.deathT += dt;
        continue;
      }

      bot.lastKnownT += dt;

      /* crouch posture */
      const targetCrouch = bot.crouchWanted ? 1 : 0;
      bot.crouch += (targetCrouch - bot.crouch) * (1 - Math.exp(-11 * dt));
      bot.height = BOT_HEIGHT - (BOT_HEIGHT - 1.12) * bot.crouch;
      bot.eye = BOT_EYE - (BOT_EYE - BOT_EYE_CROUCH) * bot.crouch;

      /* perception at 10 Hz, staggered */
      bot.thinkT -= dt;
      if (bot.thinkT <= 0) {
        bot.thinkT = 0.09 + Math.random() * 0.05;
        this.perceive(bot, world);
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
        bot.reloadT -= dt;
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
      const coneNow = computeSpread(
        spec,
        horizSpd,
        true,
        bot.crouch > 0.5,
        bot.recoilHeat,
        false,
        false,
      );
      const need = hitRadiusFor(p.discipline) * (bot.holdFire ? 1 : GATE_HYSTERESIS);
      /* Only a held target has a meaningful range; without one `targetDist` is
         whatever the last contact left behind. */
      bot.holdFire =
        bot.hasTarget && bot.targetDist > 4 && coneNow * bot.targetDist > need;

      /* --------------------------------------------- tactical state machine */
      if (bot.reloadT > 0) {
        bot.state = 'RELOAD';
      } else if (bot.mag <= 0) {
        if (bot.reserve > 0) {
          bot.reloadT = spec.reloadTime;
          bot.state = 'RELOAD';
        } else {
          bot.reserve = spec.reserve;
          bot.mag = spec.mag;
        }
      } else if (bot.hasTarget) {
        const lowHp = bot.health < p.crouchHp;
        const nearCover =
          WAYPOINTS[nearestNode(bot.pos.x, bot.pos.z)].cover ||
          Math.hypot(bot.lastKnownX - bot.pos.x, bot.lastKnownZ - bot.pos.z) < 14;
        if (lowHp && p.crouchHp > 0 && nearCover && bot.stateT > 0.4) {
          bot.state = 'CROUCH_COVER';
        } else if (bot.reactionT > 0) {
          bot.state = 'ENGAGE';
        } else if (Math.random() < p.strafeChance * dt * 6 && bot.state !== 'STRAFE_DUEL') {
          bot.state = 'STRAFE_DUEL';
          bot.stateT = 0;
          bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
        } else if (bot.state !== 'STRAFE_DUEL') {
          bot.state = 'ENGAGE';
        }
      } else if (bot.lastKnownT < SEARCH_TIME) {
        // Contact lost but not forgotten: move to the last known position.
        if (bot.state !== 'FLANK') {
          bot.state = 'FLANK';
          bot.stateT = 0;
          this.repath(bot, nearestNode(bot.lastKnownX, bot.lastKnownZ));
        }
      } else if (bot.state !== 'PATROL') {
        bot.state = 'PATROL';
        bot.stateT = 0;
        this.pickPatrolGoal(bot);
      }

      /* ----------------------------------------------------------- movement */
      const speed = p.moveSpeed;
      bot.crouchWanted = false;

      switch (bot.state) {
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
            const arrived = this.moveTowards(bot, node.x, node.z, speed * 0.88, dt);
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
            const desired = Math.atan2(-dirX, -dirZ);
            bot.yaw += Math.max(-p.turnSpeed * dt, Math.min(p.turnSpeed * dt, angDelta(bot.yaw, desired))) * 0.6;
          }
          break;
        }
        case 'ENGAGE': {
          // hold position, counter-strafe to near zero speed, aim
          this.brake(bot, dt, 8);
          break;
        }
        case 'STRAFE_DUEL': {
          if (bot.holdFire) {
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
          // maintain ~9 m of spacing
          const radial = d > 11 ? 0.9 : d < 6 ? -0.9 : 0;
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
          bot.crouchWanted = true;
          const node = WAYPOINTS[nearestNode(bot.pos.x, bot.pos.z)];
          if (node.cover) {
            this.brake(bot, dt, 8);
          } else {
            const coverNode = randomNode((w) => w.cover);
            if (bot.path.length === 0) this.repath(bot, coverNode);
            const target = WAYPOINTS[coverNode];
            this.moveTowards(bot, target.x, target.z, speed * 0.95, dt);
            if (Math.hypot(target.x - bot.pos.x, target.z - bot.pos.z) < 0.6) bot.path.length = 0;
          }
          if (bot.health > p.crouchHp + 12 && bot.stateT > 2.4) {
            bot.state = 'STRAFE_DUEL';
            bot.stateT = 0;
          }
          break;
        }
        case 'RELOAD': {
          this.brake(bot, dt, 9);
          if (bot.health < 40) bot.crouchWanted = true;
          break;
        }
      }

      /* footstep audio */
      if (bot.stepDist > 2.0) {
        bot.stepDist = 0;
        world.botStep(bot);
      }

      /* ------------------------------------------------------------- aiming */
      if (bot.hasTarget) {
        const eyeY = bot.pos.y + bot.eye;
        const dx = bot.targetX - bot.pos.x;
        const dz = bot.targetZ - bot.pos.z;
        /* Aim point is derived from the *victim's* height and stance, so a
           crouched opponent is actually tracked instead of being shot over. */
        const aimPointY = bot.targetY + bot.targetHeight * (bot.aimHigh ? 0.93 : 0.68);
        const dy = aimPointY - eyeY;
        const flat = Math.hypot(dx, dz) || 1;
        const desiredYaw = Math.atan2(-dx, -dz);
        const desiredPitch = Math.atan2(dy, flat);

        const maxTurn = ((p.turnSpeed * Math.PI) / 180) * dt;
        bot.yaw += Math.max(-maxTurn, Math.min(maxTurn, angDelta(bot.yaw, desiredYaw)));
        bot.pitch += Math.max(-maxTurn, Math.min(maxTurn, desiredPitch - bot.pitch));

        const yawErr = Math.abs(angDelta(bot.yaw, desiredYaw));
        const pitchErr = Math.abs(desiredPitch - bot.pitch);
        /* Facing must actually be on the target before the trigger is legal.
           The tolerance is angular but derived from a linear budget, and it
           widens with proximity on purpose: perception runs at ~10 Hz, so a
           bot's aim point is up to one think-tick stale, and that costs more
           angle the closer the fight is. Misses should come from spread,
           recoil and movement — never from firing 20° off-axis. */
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
          bot.mag--;
          bot.firing = 1;
          bot.burstLeft--;
          bot.fireCooldown = spec.interval;
          if (spec.boltTime > 0) bot.fireCooldown += spec.boltTime;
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

          applySpread(dx0, dy0, dz0, coneNow, shotDir);
          const dirX = shotDir.x;
          const dirY = shotDir.y;
          const dirZ = shotDir.z;

          const ox = bot.pos.x;
          const oy = bot.pos.y + bot.eye;
          const oz = bot.pos.z;
          const wallT = raycastSolids(ox, oy, oz, dirX, dirY, dirZ, 70, world.solids, scratchNormal).t;

          let hitT = 70;
          let hitZone = NO_HIT;
          let hitBot: Bot | null = null;
          let hitPlayer = false;

          // player
          if (world.playerAlive && (world.mode === 'FFA' || world.playerTeam !== bot.team)) {
            const t = raycastHitboxes(
              ox, oy, oz, dirX, dirY, dirZ, hitT,
              world.playerPos.x, world.playerPos.y, world.playerPos.z,
              world.playerHeight, 0, zoneOut,
            );
            if (t >= 0 && t < hitT) {
              hitT = t;
              hitZone = zoneOut.zone;
              hitPlayer = true;
              hitBot = null;
            }
          }
          // other bots
          for (let j = 0; j < this.bots.length; j++) {
            const o = this.bots[j];
            if (o === bot || !o.alive) continue;
            if (world.mode !== 'FFA' && o.team === bot.team) continue;
            const t = raycastHitboxes(
              ox, oy, oz, dirX, dirY, dirZ, hitT,
              o.pos.x, o.pos.y, o.pos.z, o.height, o.yaw, zoneOut,
            );
            if (t >= 0 && t < hitT) {
              hitT = t;
              hitZone = zoneOut.zone;
              hitBot = o;
              hitPlayer = false;
            }
          }

          const endT = Math.min(wallT, hitT);
          world.botFired(bot, ox + dirX * endT, oy + dirY * endT, oz + dirZ * endT);

          if (hitZone >= 0 && hitT <= wallT) {
            const zoneMult =
              hitZone === ZONE_HEAD ? spec.headMult : hitZone === ZONE_LEGS ? spec.legMult : 1;
            const dmg = spec.damage * zoneMult * Math.pow(spec.rangeModifier, hitT / 12.5);
            const headshot = hitZone === ZONE_HEAD;
            if (hitBot) {
              world.damageBot(hitBot, dmg, headshot, bot.name, bot.team, false, ox, oz);
            } else if (hitPlayer) {
              world.damagePlayer(dmg, headshot, bot.name, bot.team, ox, oz);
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
      } else {
        // idle scan
        bot.pitch += (0 - bot.pitch) * (1 - Math.exp(-6 * dt));
      }

      /* keep inside the arena */
      bot.pos.x = Math.max(-17.4, Math.min(17.4, bot.pos.x));
      bot.pos.z = Math.max(-17.6, Math.min(17.6, bot.pos.z));
      bot.pos.y = Math.max(0, Math.min(CEILING_Y - bot.height, bot.pos.y));
    }
  }
}
