/**
 * Everything that only happens at the mansion, in one place: the things that
 * react, the Stopwatch, dares, the marker, breath, camping, and who may talk.
 * The engine runs it once a step and asks it for the HUD.
 */
import type { Bot } from '../ai/bot-controller';
import { ACTIVE_MAP, deepSurface, SOLIDS } from '../map/active-map';
import type { Spot3 } from '../map/map-def';
import { solidsNear } from '../map/solid-grid';
import { solidUnder } from '../map/walk';
import { findLedge } from '../physics/player-physics';
import { Balloons } from '../renderer/balloons';
import { CarFleet } from '../renderer/car-fleet';
import type { PerfProfile } from '../renderer/perf-config';
import { ReactiveVisuals } from '../renderer/reactive-visuals';
import { SecretVisuals } from '../renderer/secret-visuals';
import { SupplyVisuals } from '../renderer/supply-drop-visuals';
import { Life } from '../renderer/life';
import type * as THREE from '../three';
import type { MansionHudState } from '../types';
import type { ShotPath } from '../weapons/shot-path';
import type { BombEvent } from './bomb-event';
import { Dares, type DareWorld, type KillFacts } from './dares';
import { BY_NOBODY, BY_PLAYER, type Host, type Rank } from './host';
import { Reactive } from './reactive';
import { Vehicles, type Pedals } from './vehicles';
import { Secrets } from './secrets';
import { Stopwatch } from './stopwatch';
import { SupplyDrop, type SupplyOptions } from './supply-drop';

const BREATH = 10;
const DROWN = 10;
const CAMP_RADIUS = 4;
const CAMP_WARN = 15;
const CAMP_SEEN = 20;
const CAMP_AGAIN = 10;
const EVENT_GAP = 15;
const QUIET_FOR_EXTRAS = 5;
/** Seconds without meeting anyone before the marker points at the fight instead. */
const LONELY = 10;

interface Camper {
  x: number;
  z: number;
  t: number;
}

export interface MansionOptions extends SupplyOptions {
  reducedFx: () => boolean;
  calm: () => boolean;
  /** Camping is part of Elimination, so nobody is shown there. */
  rounds: () => boolean;
  /** Show this body to its enemies for a moment; null is the player. */
  reveal: (who: Bot | null) => void;
  refillGrenades: () => void;
  /** The player is looking down the AWP. */
  scoped: () => boolean;
  /** Stopwatch party: everyone has one. */
  party?: boolean;
  machineReady: () => boolean;
}

export class Mansion {
  readonly reactive: Reactive;
  readonly stopwatch: Stopwatch;
  readonly dares: Dares;
  readonly visuals: ReactiveVisuals;
  readonly secrets: Secrets;
  readonly vehicles: Vehicles;
  readonly fleet: CarFleet;
  /** Feet and hands of whoever drives; the engine writes them every step. */
  readonly pedals: Pedals = { gas: 0, steer: 0, hand: false };
  private readonly secretVisuals: SecretVisuals;
  private readonly life: Life;
  private readonly balloons: Balloons;
  private readonly supplies: SupplyDrop;
  private readonly supplyVisuals: SupplyVisuals;
  private birdsDown = 0;
  private bomb: BombEvent | null = null;
  breath = BREATH;
  underwater = false;
  private wasDeep = false;
  private line: { rank: Rank; title: string; detail: string; until: number } | null = null;
  private waiting: { title: string; detail: string; until: number } | null = null;
  private lastEventAt = -99;
  private quietSince = 0;
  private storyOn = false;
  private campers = new Map<number, Camper>();
  private campingNow: 'soon' | 'seen' | null = null;
  private tickWait = 0;
  private metAt = 0;
  private fight: (Spot3 & { t: number }) | null = null;
  private phase: DareWorld['phase'] = 'party';
  private slip = 0;

  constructor(private host: Host, private opt: MansionOptions, profile: PerfProfile) {
    this.reactive = new Reactive(host);
    this.stopwatch = new Stopwatch(host, opt.party);
    this.visuals = new ReactiveVisuals(this.reactive, profile, opt.reducedFx);
    this.visuals.group.add(this.stopwatch.group);
    this.secrets = new Secrets(host);
    this.secretVisuals = new SecretVisuals(this.secrets, () => host.bots.map((b) => b.name));
    this.visuals.group.add(this.secretVisuals.group);
    this.life = new Life(host, profile, () => host.bots.map((b) => b.name));
    this.visuals.group.add(this.life.group);
    this.balloons = new Balloons(host, profile);
    this.visuals.group.add(this.balloons.group);
    this.vehicles = new Vehicles(host, (box, x, z) => this.reactive.ram(box, x, z));
    this.fleet = new CarFleet(this.vehicles, this.visuals, host.sound, profile, opt.reducedFx);
    this.visuals.group.add(this.fleet.group);
    this.supplies = new SupplyDrop(host, opt);
    this.supplyVisuals = new SupplyVisuals(this.supplies, profile, opt.reducedFx);
    this.visuals.group.add(this.supplyVisuals.group);
    this.dares = new Dares((title) => {
      host.sound.reward();
      opt.refillGrenades();
      this.say(3, title, 'Dare done. Grenades refilled.', 1.8);
    });
  }

  /* ---------------------------------------------------- who may speak when */

  say(rank: Rank, title: string, detail: string, seconds = 2.6): void {
    const now = this.host.time;
    if (rank === 4) {
      if (this.opt.calm() || this.storyOn || this.phase === 'siren') return;
      const wait = this.lastEventAt + EVENT_GAP - now;
      if (wait > 0 || (this.line && this.line.until > now && this.line.rank < 4)) {
        // One at a time, and only if it is still news by then.
        this.waiting = { title, detail, until: now + 6 };
        return;
      }
      this.lastEventAt = now;
    }
    this.line = { rank, title, detail, until: now + seconds };
    this.quietSince = now + seconds;
  }

  private stepLines(): void {
    const now = this.host.time;
    if (this.line && now > this.line.until) this.line = null;
    if (!this.waiting || this.line) return;
    if (now > this.waiting.until) this.waiting = null;
    else if (now >= this.lastEventAt + EVENT_GAP) {
      const w = this.waiting;
      this.waiting = null;
      this.say(4, w.title, w.detail);
    }
  }

  /* --------------------------------------------------------------- events */

  private dareWorld(): DareWorld {
    const s = this.stopwatch;
    return {
      phase: this.phase,
      slip: this.slip,
      fireworks: this.reactive.rocketsT > 0,
      lampUp: this.reactive.lampT < 0,
      safeLoaded: s.lying || s.heldByPlayer,
    };
  }

  /** Characters and models that must be there before the first fight. */
  prepare(): Promise<void> {
    return this.fleet.prepare();
  }

  onSiren(): void {
    this.phase = 'siren';
    this.reactive.siren();
    this.life.flock.scare(0, 6, 0, 200);
    this.stopwatch.setPhase('siren');
  }

  onStage(stage: number): void {
    if (stage > 0) this.phase = 'after';
    this.slip = Math.max(0, stage - 1);
    this.reactive.setStage();
    if (stage > 0) this.stopwatch.setPhase('after');
    this.visuals.setStage();
    this.vehicles.setStage();
    this.supplies.onStage();
    this.campers.clear();
  }

  onSlip(): void {
    this.stopwatch.releaseAll();
  }

  onKill(k: KillFacts): void {
    const p = this.host.body.pos;
    const on = solidUnder(solidsNear(SOLIDS, p.x, p.z), p.x, p.z, 0.32, p.y)?.name ?? '';
    this.dares.onKill(k, this.dareWorld(), on);
  }

  onDeath(who: number, x: number, y: number, z: number): void {
    this.stopwatch.onDeath(who, x, y, z);
    if (who !== BY_PLAYER) return;
    this.reactive.letGo();
    this.vehicles.leave(true);
  }

  onSpawn(): void {
    this.breath = BREATH;
    this.metAt = this.host.time;
    this.campers.delete(BY_PLAYER);
    this.campingNow = null;
  }

  /** Somebody opened fire here. */
  /** Any explosion a person could have set off. */
  onBlast(x: number, y: number, z: number, by: number): void {
    this.reactive.onBlast(x, y, z, by);
    this.vehicles.onBlast(x, y, z, by);
    this.life.flock.blast(x, y, z);
    this.balloons.onBlast(x, y, z);
    this.supplies.onBlast(x, y, z, by);
  }

  onShotHeard(x: number, y: number, z: number): void {
    // An area, never an exact enemy.
    const snap = (v: number): number => Math.round(v / 5) * 5;
    const f = this.fight;
    if (f && this.host.time - f.t < 2) return;
    this.fight = { x: snap(x), y, z: snap(z), t: this.host.time };
  }

  /** The player has met the enemy: seen one, hit one or been hit. */
  met(): void {
    this.metAt = this.host.time;
  }

  onShot(path: ShotPath, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number, damage: number, by: number): void {
    this.reactive.onShot(path, ox, oy, oz, dx, dy, dz, end, damage, by);
    this.vehicles.onShot(path, end, damage, by);
    this.stopwatch.shotAt(ox, oy, oz, dx, dy, dz, end);
    this.balloons.onShot(ox, oy, oz, dx, dy, dz, end);
    this.supplies.onShot(ox, oy, oz, dx, dy, dz, end, damage, by);
    if (this.life.onShot(ox, oy, oz, dx, dy, dz, end) && by === BY_PLAYER && this.birdsDown++ === 0) this.say(4, 'NICE SHOT', 'That pigeon did nothing to you');
    if (by === BY_PLAYER) this.secrets.onShot(ox, oy, oz, dx, dy, dz, end, by, this.bomb);
  }

  /* ----------------------------------------------------------------- tick */

  /** Returns true on the step the player picks the Stopwatch up. */
  update(dt: number, bomb: BombEvent, storyOn: boolean): boolean {
    const h = this.host;
    this.storyOn = storyOn;
    this.bomb = bomb;
    this.secrets.update(dt, bomb, this.opt.scoped());
    this.reactive.update(dt, bomb.phase === 'party');
    this.vehicles.update(dt, this.pedals);
    this.supplies.update(dt, bomb, this.vehicles.driving);
    const taken = this.stopwatch.update(dt);
    if (taken) {
      this.dares.onTakeStopwatch(this.phase);
      this.say(3, 'STOPWATCH', 'Fire hangs a bolt. Aim button lets them all go.', 3.4);
    }
    this.stepBreath(dt);
    this.stepCampers(dt);
    this.stepLines();
    const quiet = !this.line && !storyOn && h.time - this.quietSince > QUIET_FOR_EXTRAS && !this.opt.calm();
    this.dares.update(dt, this.dareWorld(), h.body.pos, h.body.grounded, h.alive, quiet);
    return taken;
  }

  private stepBreath(dt: number): void {
    const h = this.host;
    const { pos, eye, swimming } = h.body;
    const deep = h.alive && swimming;
    if (deep !== this.wasDeep) {
      h.sound.plunge(deep && h.body.vel.y < -3);
      if (deep && h.body.vel.y < -3) h.alert(pos.x, pos.z, 0.7, pos.y);
      this.wasDeep = deep;
    }
    const surface = h.alive ? deepSurface(pos.x, pos.y, pos.z) : undefined;
    const under = surface !== undefined && pos.y + eye < surface;
    if (this.underwater && !under && this.breath < BREATH * 0.5) h.sound.gasp();
    this.underwater = under;
    if (!under) {
      this.breath = Math.min(BREATH, this.breath + dt * 4);
      return;
    }
    const before = this.breath;
    this.breath -= dt;
    // Out of air: a gulp every half second.
    if (this.breath < 0 && Math.floor(before * 2) !== Math.floor(this.breath * 2)) h.hurt(null, DROWN / 2, 'WATER', BY_NOBODY, pos.x, pos.z, 1);
  }

  private stepCampers(dt: number): void {
    if (this.opt.rounds() || !this.host.live) {
      this.campingNow = null;
      return;
    }
    const step = (id: number, p: { x: number; z: number }): number => {
      let c = this.campers.get(id);
      if (!c || Math.hypot(p.x - c.x, p.z - c.z) > CAMP_RADIUS) {
        c = { x: p.x, z: p.z, t: 0 };
        this.campers.set(id, c);
      }
      c.t += dt;
      if (c.t < CAMP_SEEN) return c.t;
      c.t = CAMP_SEEN - CAMP_AGAIN;
      return CAMP_SEEN;
    };
    const h = this.host;
    if (h.alive) {
      const c = this.campers.get(BY_PLAYER);
      const seenOnce = this.campingNow === 'seen';
      const t = step(BY_PLAYER, h.body.pos);
      if (t >= CAMP_SEEN) {
        this.campingNow = 'seen';
        this.opt.reveal(null);
      } else if (t < dt * 1.5) this.campingNow = null;
      else if (!seenOnce && c && t > CAMP_WARN) this.campingNow = 'soon';
      if (this.campingNow === 'soon') {
        this.tickWait -= dt;
        if (this.tickWait <= 0) {
          this.tickWait = 1;
          h.sound.clockTick(0.7);
        }
      }
    } else this.campingNow = null;
    for (const b of h.bots) {
      if (!b.alive) this.campers.delete(b.id);
      else if (step(b.id, b.pos) >= CAMP_SEEN) this.opt.reveal(b);
    }
  }

  /** Where bots and the marker think the action is; nobody is sent into a house about to blow. */
  hotspot(): (Spot3 & { name: string }) | null {
    if (this.phase === 'siren') return null;
    const s = this.stopwatch.spot();
    if (s) return { ...s, name: 'Stopwatch' };
    const drop = this.supplies.spot();
    if (drop) return drop;
    if (this.opt.machineReady()) return { x: 0, y: 1.06, z: -10.33, name: 'Time machine' };
    return ACTIVE_MAP.hotspot?.name === 'Time machine' ? null : ACTIVE_MAP.hotspot;
  }

  /** What the one marker points at. */
  target(): (Spot3 & { name: string }) | null {
    const main = this.hotspot();
    if (!main || !this.host.alive) return null;
    if (main.name === 'Supply drop') return main;
    const now = this.host.time;
    if (now - this.metAt > LONELY && this.fight && now - this.fight.t < 12) return { ...this.fight, name: 'Fighting' };
    return main;
  }

  /** Bots cannot see through the sprinklers' mist. */
  hides(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    return this.reactive.mistBlocks(ax, ay, az, bx, by, bz);
  }

  /** What the use key does here. */
  prompt(): MansionHudState['prompt'] {
    if (!this.host.alive || this.vehicles.driving) return null;
    return this.reactive.prompt() ?? (this.supplies.reachable() ? 'crate' : this.vehicles.reachable() ? 'drive' : null);
  }

  /** The use key. */
  use(): void {
    const v = this.vehicles;
    if (v.driving) {
      if (v.driving.seated > 0.6) v.leave();
      return;
    }
    if (this.reactive.prompt()) {
      this.reactive.use(false);
      return;
    }
    if (this.supplies.reachable()) {
      this.supplies.use();
      return;
    }
    const car = v.reachable();
    if (car) v.enter(car);
  }

  ledge(): MansionHudState['ledge'] {
    const { body, alive, yaw } = this.host;
    if (!alive || this.vehicles.driving || !body.grounded || body.climb) return null;
    const found = findLedge(body, -Math.sin(yaw), -Math.cos(yaw), SOLIDS);
    return found && (found.kind === 'over' ? 'over' : 'up');
  }

  private carState(): MansionHudState['car'] {
    const v = this.vehicles.driving;
    if (!v) return null;
    return { name: v.spec.label, kmh: this.vehicles.kmh(), health: Math.max(0, Math.ceil((v.health / v.spec.health) * 100)), inside: this.vehicles.inside, burning: v.fuse >= 0 };
  }

  hud(stopwatchOut: boolean): MansionHudState {
    const s = this.stopwatch;
    const d = this.dares.current;
    const calm = this.opt.calm();
    return {
      line: this.line && !this.storyOn ? { title: this.line.title, detail: this.line.detail, reward: this.line.rank === 3 } : null,
      dare: d && !calm && !this.storyOn && this.phase !== 'siren' || (d && d.id === 'greedy' && !calm)
        ? { title: d.title, detail: d.detail, seconds: Math.ceil(this.dares.left) }
        : null,
      daresDone: this.dares.done,
      breath: Math.max(0, this.breath / BREATH),
      underwater: this.underwater,
      prompt: this.prompt(),
      drop: this.supplies.spot(),
      ledge: this.ledge(),
      car: this.carState(),
      stopwatch: s.heldByPlayer || s.hanging > 0 ? { out: stopwatchOut, bolts: s.bolts, hanging: s.hanging } : null,
      powerCut: this.reactive.powerCut > 0,
      camping: this.campingNow,
    };
  }

  draw(dt: number, alpha: number, camera: THREE.Camera, frustum: THREE.Frustum): void {
    this.stopwatch.draw(this.host.time);
    const b = this.bomb;
    const wind = !b ? 0.35 : b.phase === 'party' ? 0.35 : b.phase === 'siren' ? 1.1 - b.countdown / 40 : b.slipT >= 0 ? 1.2 : 0;
    this.life.update(dt, this.host.time, ACTIVE_MAP.stage, wind);
    this.balloons.update(dt, ACTIVE_MAP.stage, wind);
    // The rules stop when the match is decided; the plane's drone must not play on.
    if (b?.phase === 'finale' || b?.phase === 'over') this.supplies.silence();
    this.supplyVisuals.update(dt, alpha, wind);
    if (this.bomb) this.secretVisuals.update(this.bomb, ACTIVE_MAP.stage, this.bomb.rewinding);
    this.fleet.update(dt, alpha, this.host.time, camera, frustum);
    this.visuals.update(dt, this.host.time);
  }

  reset(): void {
    this.phase = 'party';
    this.slip = 0;
    this.reactive.reset();
    this.stopwatch.reset();
    this.life.reset();
    this.balloons.reset();
    this.supplies.reset();
    this.supplyVisuals.reset();
    this.birdsDown = 0;
    this.dares.reset();
    this.visuals.setStage();
    this.visuals.reset();
    this.vehicles.reset();
    this.fleet.reset();
    this.line = this.waiting = null;
    this.lastEventAt = -99;
    this.campers.clear();
    this.campingNow = null;
    this.fight = null;
    this.breath = BREATH;
    this.metAt = this.host.time;
    this.secrets.reset();
    if (this.bomb) this.secretVisuals.update(this.bomb, 0, false);
  }

  dispose(): void {
    this.secrets.reset();
    this.secretVisuals.dispose();
    this.life.dispose();
    this.balloons.dispose();
    this.supplies.silence();
    this.supplyVisuals.dispose();
    this.vehicles.dispose();
    this.fleet.dispose();
    this.reactive.reset();
    this.stopwatch.dispose();
    this.visuals.dispose();
  }
}

