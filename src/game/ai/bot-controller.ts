/**
 * Multi-tier bot AI: perception → tactical FSM → steering → hitscan.
 * States: PATROL, ENGAGE, STRAFE_DUEL, CROUCH_COVER, RELOAD, FLANK.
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
import { NO_HIT, raycastHitboxes, raycastSolids } from '../weapons/ballistics';
import { WEAPONS } from '../weapons/weapon-specs';
import { findPath, nearestNode, randomNode } from './nav-graph';
import type { V3 } from '../math/pool';

export interface BotParams {
  reaction: number;
  turnSpeed: number;
  jitter: number;
  headBias: number;
  strafeChance: number;
  crouchHp: number;
  burst: number;
  viewFov: number;
  hearing: number;
  accuracy: number;
  moveSpeed: number;
}

export const DIFFICULTY: Record<BotDifficulty, BotParams> = {
  low: {
    reaction: 0.62,
    turnSpeed: 110,
    jitter: 4.8,
    headBias: 0.05,
    strafeChance: 0.1,
    crouchHp: 0,
    burst: 3,
    viewFov: 110,
    hearing: 10,
    accuracy: 0.45,
    moveSpeed: 3.4,
  },
  medium: {
    reaction: 0.36,
    turnSpeed: 190,
    jitter: 2.6,
    headBias: 0.14,
    strafeChance: 0.35,
    crouchHp: 45,
    burst: 5,
    viewFov: 130,
    hearing: 16,
    accuracy: 0.62,
    moveSpeed: 4.0,
  },
  high: {
    reaction: 0.21,
    turnSpeed: 300,
    jitter: 1.2,
    headBias: 0.28,
    strafeChance: 0.62,
    crouchHp: 55,
    burst: 7,
    viewFov: 150,
    hearing: 24,
    accuracy: 0.8,
    moveSpeed: 4.6,
  },
  expert: {
    reaction: 0.115,
    turnSpeed: 460,
    jitter: 0.45,
    headBias: 0.52,
    strafeChance: 0.85,
    crouchHp: 65,
    burst: 10,
    viewFov: 175,
    hearing: 34,
    accuracy: 0.93,
    moveSpeed: 5.0,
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
  targetDist: number;
  lostT: number;
  lastKnownX: number;
  lastKnownZ: number;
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
    targetDist: 999,
    lostT: 0,
    lastKnownX: x,
    lastKnownZ: z,
    path: [],
    pathIdx: 0,
    goalNode: nearestNode(x, z),
    aimJitterYaw: 0,
    aimJitterPitch: 0,
    fireCooldown: 0.4 + Math.random() * 0.6,
    burstLeft: spec.mag,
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

  /** Called by the engine when any weapon fires (gunfire awareness). */
  alertBots(x: number, z: number, world: BotWorld): void {
    for (const b of this.bots) {
      if (!b.alive) continue;
      const d = Math.hypot(b.pos.x - x, b.pos.z - z);
      if (d < this.params.hearing * 1.6) {
        b.alerted = Math.max(b.alerted, 2.2);
        if (!b.hasTarget) {
          b.lastKnownX = x;
          b.lastKnownZ = z;
          if (b.state === 'PATROL') {
            this.repath(b, nearestNode(x, z));
            b.state = 'FLANK';
            b.stateT = 0;
          }
        }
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
      dist: number;
      visible: boolean;
    } = {
      score: -Infinity,
      bot: null,
      isPlayer: false,
      x: 0,
      y: 0,
      z: 0,
      dist: 0,
      visible: false,
    };

    const consider = (
      isPlayer: boolean,
      other: Bot | null,
      x: number,
      z: number,
      team: Team,
    ): void => {
      if (isPlayer && !world.playerAlive) return;
      if (!isPlayer && (!other || !other.alive)) return;
      if (world.mode !== 'FFA' && team === bot.team) return;
      const dx = x - bot.pos.x;
      const dz = z - bot.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 58) return;
      const ty = eyeY - 0.25;
      const visible = this.canSee(bot.pos.x, eyeY, bot.pos.z, x, ty, z, world.solids);
      const isCurrent = (!isPlayer && other === bot.targetBot) || (isPlayer && bot.targetIsPlayer);
      if (!visible && !isCurrent) {
        // hearing / recently alerted targets are still tracked
        if (dist > p.hearing || bot.alerted <= 0) return;
      }
      const dot = (dx / (dist || 1)) * fx + (dz / (dist || 1)) * fz;
      if (!isCurrent && visible && dot < cosFov) return;

      let score = 1000 - dist;
      if (visible) score += 500;
      if (isCurrent) score += 260;
      if (score > best.score) {
        best.score = score;
        best.bot = other;
        best.isPlayer = isPlayer;
        best.x = x;
        best.y = ty;
        best.z = z;
        best.dist = dist;
        best.visible = visible;
      }
    };

    consider(true, null, world.playerPos.x, world.playerPos.z, world.playerTeam);
    for (let i = 0; i < this.bots.length; i++) {
      const o = this.bots[i];
      if (o === bot) continue;
      consider(false, o, o.pos.x, o.pos.z, o.team);
    }

    if (best.score === -Infinity) {
      bot.hasTarget = false;
      bot.targetVisible = false;
      bot.targetBot = null;
      bot.lostT += 0.1;
      return;
    }

    const wasTargeting = bot.hasTarget;
    bot.hasTarget = true;
    bot.targetIsPlayer = best.isPlayer;
    bot.targetBot = best.bot;
    bot.targetX = best.x;
    bot.targetY = best.y;
    bot.targetZ = best.z;
    bot.targetDist = best.dist;
    bot.targetVisible = best.visible;
    if (best.visible) {
      bot.lastKnownX = best.x;
      bot.lastKnownZ = best.z;
      bot.lostT = 0;
      if (!wasTargeting) bot.reactionT = p.reaction;
    } else {
      bot.lostT += 0.1;
    }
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

      /* ---------------------------------------------------- reload timer */
      if (bot.reloadT > 0) {
        bot.reloadT -= dt;
        if (bot.reloadT <= 0) {
          const need = spec.mag - bot.mag;
          const take = Math.min(need, bot.reserve);
          bot.mag += take;
          bot.reserve -= take;
          bot.burstLeft = spec.mag;
          bot.reloadT = 0;
          bot.state = bot.hasTarget ? 'ENGAGE' : 'PATROL';
        }
      }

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
      } else if (bot.hasTarget && bot.targetVisible) {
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
      } else if (bot.hasTarget && bot.lostT > 1.4) {
        bot.state = 'FLANK';
      } else if (!bot.hasTarget) {
        if (bot.state !== 'PATROL') {
          bot.state = 'PATROL';
          bot.stateT = 0;
          this.pickPatrolGoal(bot);
        }
      }

      /* ----------------------------------------------------------- movement */
      const speed = p.moveSpeed;
      bot.crouchWanted = false;

      switch (bot.state) {
        case 'PATROL':
        case 'FLANK': {
          if (bot.path.length === 0 || bot.pathIdx >= bot.path.length) {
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
          const k = 1 - Math.exp(-8 * dt);
          bot.vel.x += (0 - bot.vel.x) * k;
          bot.vel.z += (0 - bot.vel.z) * k;
          bot.pos.x += bot.vel.x * dt;
          bot.pos.z += bot.vel.z * dt;
          resolveCircle(bot.pos, BOT_RADIUS, bot.height, this.solidsRef);
          bot.moveAmt += (0 - bot.moveAmt) * (1 - Math.exp(-8 * dt));
          break;
        }
        case 'STRAFE_DUEL': {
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
            const k = 1 - Math.exp(-8 * dt);
            bot.vel.x += (0 - bot.vel.x) * k;
            bot.vel.z += (0 - bot.vel.z) * k;
            bot.pos.x += bot.vel.x * dt;
            bot.pos.z += bot.vel.z * dt;
            resolveCircle(bot.pos, BOT_RADIUS, bot.height, this.solidsRef);
            bot.moveAmt += (0 - bot.moveAmt) * (1 - Math.exp(-8 * dt));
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
          const k = 1 - Math.exp(-9 * dt);
          bot.vel.x += (0 - bot.vel.x) * k;
          bot.vel.z += (0 - bot.vel.z) * k;
          bot.moveAmt += (0 - bot.moveAmt) * (1 - Math.exp(-9 * dt));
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
        const dy = bot.targetY - eyeY;
        const desiredYaw = Math.atan2(-dx, -dz);
        const desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));
        const maxTurn = (p.turnSpeed * Math.PI) / 180 * dt;
        bot.yaw += Math.max(-maxTurn, Math.min(maxTurn, angDelta(bot.yaw, desiredYaw)));
        bot.pitch += Math.max(-maxTurn, Math.min(maxTurn, desiredPitch - bot.pitch));

        // slow aim jitter (perception noise, not per-frame randomness)
        bot.aimJitterYaw += (Math.random() - 0.5) * p.jitter * 0.0016;
        bot.aimJitterPitch += (Math.random() - 0.5) * p.jitter * 0.0012;
        bot.aimJitterYaw *= 0.94;
        bot.aimJitterPitch *= 0.94;

        /* ------------------------------------------------------------- fire */
        const canFire =
          bot.targetVisible &&
          bot.reactionT <= 0 &&
          bot.reloadT <= 0 &&
          bot.mag > 0 &&
          bot.fireCooldown <= 0 &&
          bot.burstPause <= 0 &&
          bot.targetDist < 48;

        if (canFire) {
          bot.mag--;
          bot.firing = 1;
          bot.burstLeft--;
          bot.fireCooldown = spec.interval;
          if (spec.boltTime > 0) bot.fireCooldown += spec.boltTime;
          if (bot.burstLeft <= 0) {
            bot.burstLeft = p.burst;
            bot.burstPause = 0.3 + Math.random() * 0.45;
          }

          const aimHead = Math.random() < p.headBias;
          const aimY = aimHead
            ? bot.pos.y + bot.height * 0.94
            : bot.pos.y + bot.height * 0.68;
          const adx = bot.targetX - bot.pos.x;
          const ady = aimY - (bot.pos.y + bot.eye);
          const adz = bot.targetZ - bot.pos.z;
          const len = Math.hypot(adx, ady, adz) || 1;

          const jitterRad = (p.jitter * Math.PI) / 180;
          let dirX = adx / len + bot.aimJitterYaw + (Math.random() - 0.5) * jitterRad;
          let dirY = ady / len + bot.aimJitterPitch + (Math.random() - 0.5) * jitterRad;
          let dirZ = adz / len + (Math.random() - 0.5) * jitterRad;
          const dl = Math.hypot(dirX, dirY, dirZ) || 1;
          dirX /= dl;
          dirY /= dl;
          dirZ /= dl;

          const ox = bot.pos.x;
          const oy = bot.pos.y + bot.eye;
          const oz = bot.pos.z;
          const wallT = raycastSolids(ox, oy, oz, dirX, dirY, dirZ, 70, world.solids, scratchNormal).t;

          let hitT = 70;
          let hitZone = NO_HIT;
          const zone = { zone: -1 };

          // player
          if (world.playerAlive && (world.mode === 'FFA' || world.playerTeam !== bot.team)) {
            const t = raycastHitboxes(
              ox, oy, oz, dirX, dirY, dirZ, hitT,
              world.playerPos.x, world.playerPos.y, world.playerPos.z,
              world.playerHeight, 0, zone,
            );
            if (t >= 0 && t < hitT) {
              hitT = t;
              hitZone = zone.zone;
            }
          }
          // other bots
          for (let j = 0; j < this.bots.length; j++) {
            const o = this.bots[j];
            if (o === bot || !o.alive) continue;
            if (world.mode !== 'FFA' && o.team === bot.team) continue;
            const t = raycastHitboxes(
              ox, oy, oz, dirX, dirY, dirZ, hitT,
              o.pos.x, o.pos.y, o.pos.z, o.height, o.yaw, zone,
            );
            if (t >= 0 && t < hitT) {
              hitT = t;
              hitZone = zone.zone;
            }
          }

          const endT = Math.min(wallT, hitT);
          const ex = ox + dirX * endT;
          const ey = oy + dirY * endT;
          const ez = oz + dirZ * endT;
          world.botFired(bot, ex, ey, ez);

          if (hitZone >= 0 && hitT <= wallT && hitT < 70) {
            const zoneMult = hitZone === 0 ? spec.headMult : hitZone === 2 ? spec.legMult : 1;
            let dmg = spec.damage * zoneMult * Math.pow(spec.rangeModifier, hitT / 12.5);
            // accuracy governs whether the shot actually lands
            if (Math.random() > p.accuracy) dmg *= 0.55;
            const headshot = hitZone === 0;

            // who did we hit?
            const hx = ox + dirX * hitT;
            const hy = oy + dirY * hitT;
            const hz = oz + dirZ * hitT;
            let victimBot: Bot | null = null;
            for (let j = 0; j < this.bots.length; j++) {
              const o = this.bots[j];
              if (o === bot || !o.alive) continue;
              if (world.mode !== 'FFA' && o.team === bot.team) continue;
              if (
                hx > o.pos.x - 0.4 && hx < o.pos.x + 0.4 &&
                hz > o.pos.z - 0.4 && hz < o.pos.z + 0.4 &&
                hy > o.pos.y - 0.1 && hy < o.pos.y + o.height + 0.1
              ) {
                victimBot = o;
                break;
              }
            }
            if (victimBot) {
              world.damageBot(victimBot, dmg, headshot, bot.name, bot.team, false, ox, oz);
            } else if (
              world.playerAlive &&
              (world.mode === 'FFA' || world.playerTeam !== bot.team) &&
              Math.abs(hx - world.playerPos.x) < 0.42 &&
              Math.abs(hz - world.playerPos.z) < 0.42 &&
              hy > world.playerPos.y - 0.1 &&
              hy < world.playerPos.y + world.playerHeight + 0.1
            ) {
              world.damagePlayer(dmg, headshot, bot.name, bot.team, ox, oz);
            }
          }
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
