/**
 * STRIKE 1000 — game orchestrator.
 * Fixed 1/60 s simulation, interpolated render, pooled effects, match rules.
 */
import * as THREE from '../three';
import {
  AIM_CONE_LOW,
  AIM_CONE_MEDIUM,
  AIM_STRENGTH_LOW,
  AIM_STRENGTH_MEDIUM,
  BASE_FOV,
  CEILING_Y,
  FIXED_DT,
  LOOK_UNIT,
  MAX_DT,
  MAX_STEPS,
  PITCH_LIMIT,
  RESPAWN_TIME,
  SPRINT_AID_MULT,
  TOUCH_ACCEL_REF,
} from '../constants';
import { SOLIDS, STONE_SOLIDS, BRICK_SOLIDS, CT_SPAWNS, T_SPAWNS, PICKUPS } from '../map/map-1000';
import type {
  DamageArc,
  HudSnapshot,
  KillFeedEntry,
  MatchSettings,
  RadarBlip,
  ScoreRow,
  Team,
  TouchState,
  WeaponId,
} from '../types';
import { BotController, createBot, type Bot, type BotWorld } from '../ai/bot-controller';
import { createBody, horizSpeed, stepPlayer, unstuck, type PlayerBody } from '../physics/player-physics';
import { buildTextures, disposeTextures, type TextureSet } from '../renderer/textures';
import { buildStaticScene, type StaticScene } from '../renderer/scene-builder';
import { BotModel, disposeBotMaterials } from '../renderer/bot-models';
import { EffectsPool } from '../renderer/effects-pool';
import { ViewModel } from '../renderer/viewmodel';
import { SoundEngine } from '../audio/sound-engine';
import {
  NO_HIT,
  applySpread,
  raycastHitboxes,
  raycastSolids,
} from '../weapons/ballistics';
import { WEAPONS, computeSpread, patternAt } from '../weapons/weapon-specs';

const DEG = Math.PI / 180;

/** One round, in seconds. Shared by every mode so the clock always runs. */
const ROUND_SECONDS = 115;
/** Breather between rounds, in seconds. */
const ROUND_BREAK = 3.2;
/** Damage older than this stops counting toward an assist, in seconds. */
const ASSIST_WINDOW = 5;
/** Damage-credit key for the local player; bots are keyed by their own id. */
const PLAYER_REF = -1;

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  settings: MatchSettings;
  onPause: () => void;
  onMatchOver: (winner: string) => void;
}

interface WeaponState {
  mag: number;
  reserve: number;
}

export class GameEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private textures: TextureSet;
  private staticScene: StaticScene;
  private effects: EffectsPool;
  private viewmodel: ViewModel;
  private sound = new SoundEngine();

  private settings: MatchSettings;
  private canvas: HTMLCanvasElement;
  private onPause: () => void;
  private onMatchOver: (winner: string) => void;

  /* player */
  private body: PlayerBody = createBody(0, -16.2);
  private prevPos = { x: 0, y: 0, z: 0 };
  private prevEye = 1.68;
  private baseYaw = Math.PI;
  private basePitch = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private recoilHeat = 0;
  private health = 100;
  private armor = 100;
  private alive = true;
  private deathCamT = 0;
  private respawnIn = 0;
  private playerKills = 0;
  private playerDeaths = 0;
  private playerAssists = 0;
  private playerDamage = 0;

  /* weapons */
  private weaponId: WeaponId = 1;
  private lastWeapon: WeaponId = 4;
  private weapons: Record<number, WeaponState> = {};
  private silenced = false;
  private scoped: 0 | 1 | 2 = 0;
  private pendingRescope: 0 | 1 | 2 = 0;
  private zoomHeld = false;
  private fireCooldown = 0;
  private boltTimer = 0;
  private reloadTimer = 0;
  private reloadTotal = 0;
  private shotIndex = 0;
  private lastShotAt = 0;
  private currentFov = BASE_FOV;
  private fireHeld = false;
  private pickupCooldown = 0;

  /* input */
  private keys = new Set<string>();
  private mouseDx = 0;
  private mouseDy = 0;
  private jumpQueued = false;

  /* touch input — driven by the React overlay, consumed here */
  private touchMode = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchMoveActive = false;
  private touchCrouch = false;
  private touchWalk = false;
  private touchState: TouchState = {
    weapon: 1,
    scoped: 0,
    silenced: false,
    crouching: false,
    reloading: false,
    mag: 0,
    reserve: 0,
    alive: true,
    walking: false,
  };

  /* bots */
  private bots: BotController = new BotController();
  private botModels = new Map<number, BotModel>();
  private spottedUntil = new Map<number, number>();

  /* match */
  private scoreCT = 0;
  private scoreT = 0;
  private round = 1;
  private roundTime = ROUND_SECONDS;
  private roundState: 'LIVE' | 'ROUND_OVER' | 'MATCH_OVER' = 'LIVE';
  private roundOverT = 0;
  private matchOver = false;
  private winner = '';
  private matchTime = 0;
  /** Recent damage per victim, for assists. Keyed by bot id, or PLAYER_REF. */
  private hurtLog = new Map<number, { id: number; t: number }[]>();

  /* hud */
  private killfeed: KillFeedEntry[] = [];
  private damageArcs: DamageArc[] = [];
  private hitmarkerT = 0;
  private headshotT = 0;
  private feedId = 1;
  private fps = 60;
  private frameMs = 16.7;
  private fpsAccum = 0;
  private fpsFrames = 0;

  /* loop */
  private raf = 0;
  private lastTime = 0;
  private accumulator = 0;
  private alpha = 0;
  private running = false;
  private paused = true;
  private disposed = false;
  private ro: ResizeObserver | null = null;
  private time = 0;
  private crackleT = 2;

  private scratchDir = { x: 0, y: 0, z: 0 };
  private scratchNormal = { x: 0, y: 0, z: 0 };
  private scratchMuzzle = { x: 0, y: 0, z: 0 };
  private zone = { zone: -1 };

  private world: BotWorld;

  constructor(opts: EngineOptions) {
    this.canvas = opts.canvas;
    this.settings = opts.settings;
    this.onPause = opts.onPause;
    this.onMatchOver = opts.onMatchOver;
    this.touchMode = opts.settings.touchControls;

    this.renderer = new THREE.WebGLRenderer({
      canvas: opts.canvas,
      antialias: opts.settings.graphics === 'high',
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, opts.settings.graphics === 'turbo' ? 1 : 1.5),
    );
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.02, 140);
    this.camera.rotation.order = 'YXZ';
    this.scene.background = new THREE.Color(0x1a1410);
    // Thin warm haze only — 0.018 swallowed the far half of the arena.
    this.scene.fog = new THREE.FogExp2(0x2c2118, 0.0062);

    this.textures = buildTextures();
    this.staticScene = buildStaticScene(STONE_SOLIDS, BRICK_SOLIDS, this.textures);
    this.scene.add(this.staticScene.group);

    this.effects = new EffectsPool(this.textures);
    this.scene.add(this.effects.group);

    this.viewmodel = new ViewModel(this.textures);
    this.viewmodel.setSkin(this.settings.skin);

    this.resetWeapons();
    this.spawnPlayer(true);
    this.buildBots();
    this.setupInput();

    this.world = {
      solids: SOLIDS,
      playerPos: this.body.pos,
      playerHeight: 1.75,
      playerEye: 1.68,
      playerAlive: true,
      playerTeam: 'CT',
      playerCrouch: false,
      mode: this.settings.mode,
      time: 0,
      noiseX: 0,
      noiseZ: 0,
      noiseT: 0,
      damagePlayer: (a, h, name, team, id, fx, fz) => this.damagePlayer(a, h, name, team, id, fx, fz),
      damageBot: (t, a, h, name, team, id, isPlayer, fx, fz) =>
        this.damageBot(t, a, h, name, team, id, isPlayer, fx, fz),
      botFired: (bot, tx, ty, tz) => this.onBotFired(bot, tx, ty, tz),
      botStep: () => undefined,
    };

    this.resize();
    window.addEventListener('resize', this.resize);
    window.addEventListener('orientationchange', this.onOrientation);
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(this.canvas);
    }
    document.addEventListener('visibilitychange', this.onVisibility);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.viewmodel.setWeapon(this.weaponId, this.silenced);
    this.applyAudioSettings();
  }

  /* ------------------------------------------------------------- setup */
  private resetWeapons(): void {
    this.weapons = {};
    for (const id of [1, 2, 3, 4, 5] as WeaponId[]) {
      this.weapons[id] = { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve };
    }
    this.weaponId = this.settings.startWeapon;
    this.lastWeapon = this.weaponId === 4 ? 1 : 4;
    this.mag = this.weapons[this.weaponId].mag;
  }

  // convenience accessors
  private get mag(): number {
    return this.weapons[this.weaponId]?.mag ?? 0;
  }
  private set mag(v: number) {
    if (this.weapons[this.weaponId]) this.weapons[this.weaponId].mag = v;
  }
  private get reserve(): number {
    return this.weapons[this.weaponId]?.reserve ?? 0;
  }
  private set reserve(v: number) {
    if (this.weapons[this.weaponId]) this.weapons[this.weaponId].reserve = v;
  }

  private spawnPlayer(fresh: boolean): void {
    const slot = fresh ? 0 : Math.floor(Math.random() * CT_SPAWNS.length);
    const s = CT_SPAWNS[slot];
    this.body = createBody(s.x, s.z);
    this.body.pos.y = 0;
    unstuck(this.body, SOLIDS);
    this.baseYaw = s.yaw;
    this.basePitch = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilHeat = 0;
    this.prevPos.x = this.body.pos.x;
    this.prevPos.y = this.body.pos.y;
    this.prevPos.z = this.body.pos.z;
    this.prevEye = this.body.eye;
    if (fresh) {
      this.health = 100;
      this.armor = 100;
    } else {
      this.health = 100;
      this.armor = 100;
    }
    this.alive = true;
    this.deathCamT = 0;
    this.respawnIn = 0;
    this.scoped = 0;
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.viewmodel.cancelReload();
    this.resetLookAccumulator();
  }

  private buildBots(): void {
    this.botModels.forEach((m) => {
      this.scene.remove(m.group);
      m.dispose();
    });
    this.botModels.clear();
    this.bots.reset();
    this.bots.setDifficulty(this.settings.difficulty);

    const total = Math.max(1, Math.min(12, this.settings.botCount));
    const ctCount = Math.ceil(total / 2);
    const tCount = total - ctCount;
    let idx = 0;

    for (let i = 0; i < ctCount; i++) {
      const s = CT_SPAWNS[(i + 1) % CT_SPAWNS.length];
      const bot = createBot(idx, 'CT', s.x, s.z, s.yaw, i);
      const model = new BotModel('CT', bot.weapon);
      model.apply({
        x: s.x, z: s.z, yaw: s.yaw, pitch: 0, crouch: 0, move: 0,
        phase: 0, dead: false, deathT: 0, firing: 0, weapon: bot.weapon,
      });
      this.scene.add(model.group);
      this.botModels.set(bot.id, model);
      this.bots.bots.push(bot);
      idx++;
    }
    for (let i = 0; i < tCount; i++) {
      const s = T_SPAWNS[(i + 1) % T_SPAWNS.length];
      const bot = createBot(idx, 'T', s.x, s.z, s.yaw, i);
      const model = new BotModel('T', bot.weapon);
      model.apply({
        x: s.x, z: s.z, yaw: s.yaw, pitch: 0, crouch: 0, move: 0,
        phase: 0, dead: false, deathT: 0, firing: 0, weapon: bot.weapon,
      });
      this.scene.add(model.group);
      this.botModels.set(bot.id, model);
      this.bots.bots.push(bot);
      idx++;
    }
  }

  private applyAudioSettings(): void {
    this.sound.setVolume(this.settings.volume);
    this.sound.setMuted(this.settings.muted);
  }

  /* ------------------------------------------------------------- input */
  private setupInput(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      e.preventDefault();
      return;
    }
    if (this.paused) return;
    this.keys.add(e.code);
    if (e.code === 'Space') {
      e.preventDefault();
      this.jumpQueued = true;
    }
    if (e.code === 'KeyR') this.startReload();
    if (e.code === 'KeyQ') this.quickSwitch();
    if (e.code === 'KeyV') this.toggleSilencer();
    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= 5) this.switchWeapon(n as WeaponId);
    }
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(e.code)) e.preventDefault();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.paused) return;
    if (document.pointerLockElement !== this.canvas) {
      this.requestLock();
      return;
    }
    if (e.button === 0) {
      this.fireHeld = true;
      this.tryFire();
    } else if (e.button === 2) {
      this.zoomHeld = true;
      this.toggleZoom();
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.fireHeld = false;
    if (e.button === 2) {
      this.zoomHeld = false;
      if (this.weaponId !== 5) this.scoped = 0;
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.paused || document.pointerLockElement !== this.canvas) return;
    this.mouseDx += e.movementX;
    this.mouseDy += e.movementY;
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.paused) return;
    e.preventDefault();
    const order: WeaponId[] = [1, 2, 3, 4, 5];
    const i = order.indexOf(this.weaponId);
    const next = order[(i + (e.deltaY > 0 ? 1 : order.length - 1)) % order.length];
    this.switchWeapon(next);
  };

  private onVisibility = (): void => {
    if (document.hidden && !this.paused) this.pause();
  };

  private onPointerLockChange = (): void => {
    // Touch play never acquires pointer lock, so losing it is not a pause signal.
    if (this.touchMode) return;
    if (document.pointerLockElement !== this.canvas && !this.paused && !this.matchOver) {
      this.pause();
    }
  };

  /* ---------------------------------------------------------- weapons */
  private canUse(id: WeaponId): boolean {
    return this.settings.allWeapons || id === this.settings.startWeapon;
  }

  private switchWeapon(id: WeaponId): void {
    if (id === this.weaponId || !this.canUse(id)) return;
    this.lastWeapon = this.weaponId;
    this.weaponId = id;
    this.scoped = 0;
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.fireCooldown = 0.18;
    this.shotIndex = 0;
    this.recoilHeat = 0;
    this.viewmodel.setWeapon(id, this.silenced);
    this.sound.empty();
  }

  private quickSwitch(): void {
    if (!this.canUse(this.lastWeapon)) return;
    const prev = this.weaponId;
    this.switchWeapon(this.lastWeapon);
    this.lastWeapon = prev;
  }

  private toggleSilencer(): void {
    const spec = WEAPONS[this.weaponId];
    if (!spec.canSilence) return;
    this.silenced = !this.silenced;
    this.viewmodel.setSilenced(this.silenced);
    this.sound.empty();
  }

  private toggleZoom(): void {
    const spec = WEAPONS[this.weaponId];
    if (this.reloadTimer > 0 || this.boltTimer > 0) return;
    if (spec.id === 5) {
      this.scoped = ((this.scoped + 1) % 3) as 0 | 1 | 2;
      if (this.scoped !== 0) this.pendingRescope = this.scoped;
    } else {
      this.scoped = this.scoped === 0 ? 1 : 0;
    }
    this.sound.zoom();
  }

  private startReload(): void {
    const spec = WEAPONS[this.weaponId];
    if (this.reloadTimer > 0) return;
    if (this.mag >= spec.mag || this.reserve <= 0) return;
    this.reloadTimer = spec.reloadTime;
    this.reloadTotal = spec.reloadTime;
    this.scoped = 0;
    this.viewmodel.startReload(spec.reloadTime);
    this.sound.reload();
  }

  private effectiveFov(): number {
    const spec = WEAPONS[this.weaponId];
    if (this.scoped > 0 && spec.zoomFovs[this.scoped - 1]) {
      return spec.zoomFovs[this.scoped - 1];
    }
    return this.settings.baseFov;
  }

  /* -------------------------------------------------------- touch aids */
  /**
   * Soft aim assist — nudges the shot toward the nearest enemy inside a narrow
   * cone. Runs once per shot (O(bots)), never per frame, and only in touch
   * mode. Cover still wins: the world raycast clamps the trace afterwards.
   */
  private applyAimAssist(
    dir: { x: number; y: number; z: number },
    ox: number,
    oy: number,
    oz: number,
  ): void {
    if (this.settings.aimAssist === 'off') return;
    const medium = this.settings.aimAssist === 'medium';
    const cosCone = Math.cos((medium ? AIM_CONE_MEDIUM : AIM_CONE_LOW) * DEG);
    const strength = medium ? AIM_STRENGTH_MEDIUM : AIM_STRENGTH_LOW;

    let bestDot = cosCone;
    let bx = 0;
    let by = 0;
    let bz = 0;

    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (!b.alive) continue;
      if (this.settings.mode !== 'FFA' && b.team === 'CT') continue;
      const ddx = b.pos.x - ox;
      const ddy = b.pos.y + b.height * 0.62 - oy;
      const ddz = b.pos.z - oz;
      const len = Math.hypot(ddx, ddy, ddz);
      if (len < 0.001) continue;
      const dot = (dir.x * ddx + dir.y * ddy + dir.z * ddz) / len;
      if (dot > bestDot) {
        bestDot = dot;
        bx = ddx / len;
        by = ddy / len;
        bz = ddz / len;
      }
    }
    if (bestDot <= cosCone) return;

    let k = strength;
    if (this.scoped > 0) k *= 0.45;
    if (this.weaponId === 5) k *= 0.5;

    let nx = dir.x + (bx - dir.x) * k;
    let ny = dir.y + (by - dir.y) * k;
    let nz = dir.z + (bz - dir.z) * k;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) return;
    dir.x = nx / nl;
    dir.y = ny / nl;
    dir.z = nz / nl;
  }

  /** Feature-detected haptics — silently no-ops on iOS. */
  private vibrate(ms: number): void {
    if (!this.settings.haptics || !this.touchMode) return;
    try {
      navigator.vibrate?.(ms);
    } catch {
      /* unsupported */
    }
  }

  /** Drops any rotation banked while paused so unpausing never snaps the view. */
  private resetLookAccumulator(): void {
    this.mouseDx = 0;
    this.mouseDy = 0;
  }

  /* ------------------------------------------------------------- firing */
  private tryFire(): void {
    if (!this.alive || this.paused) return;
    const spec = WEAPONS[this.weaponId];
    if (this.reloadTimer > 0 || this.boltTimer > 0 || this.fireCooldown > 0) return;
    if (this.mag <= 0) {
      this.sound.empty();
      this.fireCooldown = 0.22;
      this.startReload();
      return;
    }

    this.mag -= 1;
    this.fireCooldown = spec.interval;
    this.sound.shot(spec.id, this.silenced && spec.canSilence);
    this.vibrate(8);

    const cam = this.camera;
    cam.getWorldDirection(this.aimDir);
    const dx0 = this.aimDir.x;
    const dy0 = this.aimDir.y;
    const dz0 = this.aimDir.z;

    const speed = horizSpeed(this.body.vel);
    const spread = computeSpread(
      spec,
      speed,
      this.body.grounded,
      this.body.crouching,
      this.recoilHeat,
      this.scoped > 0,
      this.silenced && spec.canSilence,
    );
    applySpread(dx0, dy0, dz0, spread, this.scratchDir);
    /* Touch-only assist, applied after spread so it can never widen the cone. */
    if (this.touchMode && this.settings.aimAssist !== 'off') {
      this.applyAimAssist(
        this.scratchDir,
        cam.position.x,
        cam.position.y,
        cam.position.z,
      );
    }
    const dx = this.scratchDir.x;
    const dy = this.scratchDir.y;
    const dz = this.scratchDir.z;

    const ox = cam.position.x;
    const oy = cam.position.y;
    const oz = cam.position.z;

    const wallHit = raycastSolids(ox, oy, oz, dx, dy, dz, 90, SOLIDS, this.scratchNormal);
    let bestT = wallHit.t;
    let bestBot: Bot | null = null;
    let bestZone = NO_HIT;

    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (!b.alive) continue;
      if (this.settings.mode !== 'FFA' && b.team === 'CT') continue;
      const t = raycastHitboxes(
        ox, oy, oz, dx, dy, dz, bestT,
        b.pos.x, b.pos.y, b.pos.z, b.height, b.yaw, this.zone,
      );
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestBot = b;
        bestZone = this.zone.zone;
      }
    }

    const hx = ox + dx * bestT;
    const hy = oy + dy * bestT;
    const hz = oz + dz * bestT;

    // muzzle origin offset for the tracer
    const rightX = Math.cos(this.baseYaw);
    const rightZ = -Math.sin(this.baseYaw);
    const mx = ox + dx * 0.5 + rightX * 0.14;
    const my = oy + dy * 0.5 - 0.12;
    const mz = oz + dz * 0.5 + rightZ * 0.14;
    this.effects.spawnTracer(mx, my, mz, hx, hy, hz, spec.tracerColor);

    /* Brass out of the ejection port, right of the bore. Suppressed weapons
       throw a shorter, slower casing, which is the only per-weapon difference. */
    const brassPower = this.silenced && spec.canSilence ? 0.55 : 1;
    this.effects.spawnShell(
      ox + dx * 0.24 + rightX * 0.15,
      oy - 0.11,
      oz + dz * 0.24 + rightZ * 0.15,
      rightX * (1.7 + Math.random() * 0.5),
      1.9 + Math.random() * 0.6,
      rightZ * (1.7 + Math.random() * 0.5),
      brassPower,
    );

    if (bestBot && bestZone >= 0) {
      const zoneMult =
        bestZone === 0 ? spec.headMult : bestZone === 2 ? spec.legMult : 1;
      const dmg = spec.damage * zoneMult * Math.pow(spec.rangeModifier, bestT / 12.5);
      const headshot = bestZone === 0;
      this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, headshot ? 'headshot' : 'flesh');
      this.damageBot(bestBot, dmg, headshot, 'YOU', 'CT', PLAYER_REF, true, ox, oz);
      this.hitmarkerT = 0.22;
      if (headshot) {
        this.headshotT = 0.3;
        this.sound.headshot();
      } else {
        this.sound.hit();
      }
    } else if (wallHit.index >= 0) {
      const solid = SOLIDS[wallHit.index];
      const kind = solid.kind;
      this.effects.spawnImpact(hx, hy, hz, this.scratchNormal.x, this.scratchNormal.y, this.scratchNormal.z, kind);
      this.effects.spawnDecal(hx, hy, hz, this.scratchNormal.x, this.scratchNormal.y, this.scratchNormal.z);
    }

    /* recoil */
    const [pk, yk] = patternAt(spec, this.shotIndex);
    this.recoilPitch += pk * DEG * (this.scoped > 0 ? 0.55 : 1);
    this.recoilYaw += yk * DEG * (this.scoped > 0 ? 0.55 : 1);
    this.recoilHeat = Math.min(1, this.recoilHeat + 0.13);
    this.shotIndex++;
    this.lastShotAt = this.time;

    this.viewmodel.trigger();
    this.bots.alertBots(ox, oz, this.world, 'CT');

    if (spec.id === 5) {
      this.boltTimer = spec.boltTime;
      if (this.scoped > 0) {
        this.pendingRescope = this.scoped;
        this.scoped = 0;
      }
      this.sound.bolt();
    }
    if (this.mag <= 0) this.startReload();
  }

  private aimDir = new THREE.Vector3();

  /* ------------------------------------------------------------ damage */
  private damagePlayer(
    amount: number,
    headshot: boolean,
    attackerName: string,
    attackerTeam: Team,
    attackerId: number,
    fromX: number,
    fromZ: number,
  ): void {
    if (!this.alive) return;
    let dmg = amount;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, dmg * 0.5);
      this.armor = Math.max(0, this.armor - absorbed);
      dmg -= absorbed * 0.85;
    }
    const before = this.health;
    this.health -= dmg;
    /* Credit the shooter and log the hit, so a kill finished by someone else
       still pays out the assist it earned. */
    this.creditDamage(attackerId, Math.min(dmg, before));
    this.recordHurt(PLAYER_REF, attackerId);
    this.hitmarkerT = 0.18;
    // screen-space bearing: 0 = dead ahead, +ve = clockwise
    const ddx = fromX - this.body.pos.x;
    const ddz = fromZ - this.body.pos.z;
    const rx = Math.cos(this.baseYaw);
    const rz = -Math.sin(this.baseYaw);
    const fwx = -Math.sin(this.baseYaw);
    const fwz = -Math.cos(this.baseYaw);
    const angle = Math.atan2(ddx * rx + ddz * rz, ddx * fwx + ddz * fwz);
    this.damageArcs.push({ angle, born: this.time });
    if (this.damageArcs.length > 6) this.damageArcs.shift();

    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      this.playerDeaths++;
      this.respawnIn = this.settings.mode === 'ELIMINATION' ? 999 : RESPAWN_TIME;
      this.vibrate(30);
      this.scoped = 0;
      this.sound.death();
      const killer = this.botById(attackerId);
      if (killer) killer.kills++;
      this.awardAssists(PLAYER_REF, attackerId);
      this.pushFeed(
        attackerName,
        'YOU',
        this.weaponShortOf(attackerId),
        headshot,
        attackerTeam,
        'CT',
      );
      if (this.settings.mode !== 'FFA') {
        if (attackerTeam === 'T') this.scoreT++;
        else this.scoreCT++;
      }
      this.checkMatchEnd();
    }
    void fromZ;
  }

  private damageBot(
    target: Bot,
    amount: number,
    headshot: boolean,
    attackerName: string,
    attackerTeam: Team,
    attackerId: number,
    attackerIsPlayer: boolean,
    fromX: number,
    fromZ: number,
  ): void {
    if (!target.alive) return;
    let dmg = amount;
    if (target.armor > 0) {
      const absorbed = Math.min(target.armor, dmg * 0.5);
      target.armor = Math.max(0, target.armor - absorbed);
      dmg -= absorbed * 0.85;
    }
    const before = target.health;
    target.health -= dmg;
    target.hitFlinch = headshot ? 1.0 : 0.72;
    this.creditDamage(attackerId, Math.min(dmg, before));
    this.recordHurt(target.id, attackerId);
    if (attackerIsPlayer) this.vibrate(12);
    target.alerted = 3;
    if (!target.hasTarget && attackerIsPlayer) {
      target.lastKnownX = fromX;
      target.lastKnownZ = fromZ;
      target.reactionT = 0.15;
    }
    if (target.health <= 0) {
      target.health = 0;
      target.alive = false;
      target.deathT = 0;
      target.deaths++;
      target.headshotDeath = headshot;
      /* Remember where the killing shot came from: the corpse falls away from
         it, so a death is different depending on which side it was taken. */
      target.deathFromX = fromX;
      target.deathFromZ = fromZ;
      /* Bot-on-bot kills used to be credited to nobody, which is why every
         operator but the player sat on 0 K for the whole match. */
      if (attackerIsPlayer) {
        this.playerKills++;
        this.vibrate(30);
      } else {
        const killer = this.botById(attackerId);
        if (killer && killer !== target) killer.kills++;
      }
      this.awardAssists(target.id, attackerId);
      this.sound.death();
      this.pushFeed(
        attackerName,
        target.name,
        this.weaponShortOf(attackerId),
        headshot,
        attackerTeam,
        target.team,
      );
      if (this.settings.mode === 'FFA') {
        if (attackerIsPlayer) this.scoreCT++;
      } else if (attackerTeam === 'CT') this.scoreCT++;
      else this.scoreT++;
      this.checkMatchEnd();
    }
    void fromZ;
  }

  private pushFeed(
    killer: string,
    victim: string,
    weapon: string,
    headshot: boolean,
    killerTeam: Team,
    victimTeam: Team,
  ): void {
    this.killfeed.push({
      id: this.feedId++,
      killer,
      victim,
      weapon,
      headshot,
      killerTeam,
      victimTeam,
      born: this.time,
    });
    if (this.killfeed.length > 6) this.killfeed.shift();
  }

  /* ------------------------------------------------------------- stats */
  /** 12 bots at most, and only ever on a damage or kill event. */
  private botById(id: number): Bot | undefined {
    if (id < 0) return undefined;
    for (const b of this.bots.bots) if (b.id === id) return b;
    return undefined;
  }

  /** Credit health actually removed — overkill must not inflate the number. */
  private creditDamage(attackerId: number, amount: number): void {
    if (!(amount > 0)) return;
    if (attackerId === PLAYER_REF) {
      this.playerDamage += amount;
      return;
    }
    const b = this.botById(attackerId);
    if (b) b.damage += amount;
  }

  /** Remember who hurt this victim, so a later kill can pay them an assist. */
  private recordHurt(victimId: number, attackerId: number): void {
    let log = this.hurtLog.get(victimId);
    if (!log) {
      log = [];
      this.hurtLog.set(victimId, log);
    }
    log.push({ id: attackerId, t: this.time });
    if (log.length > 10) log.shift();
  }

  /**
   * Assist = damaged the victim inside `ASSIST_WINDOW` but did not land the
   * killing blow. A chip from ten seconds ago is not teamwork, so the window
   * is what separates a real assist from incidental contact.
   */
  private awardAssists(victimId: number, killerId: number): void {
    const log = this.hurtLog.get(victimId);
    this.hurtLog.delete(victimId);
    if (!log) return;
    const seen = new Set<number>([killerId]);
    for (const e of log) {
      if (this.time - e.t > ASSIST_WINDOW) continue;
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      if (e.id === PLAYER_REF) {
        this.playerAssists++;
      } else {
        const b = this.botById(e.id);
        if (b) b.assists++;
      }
    }
  }

  /** Kill-feed weapon: the shooter's, not whatever the player happens to hold. */
  private weaponShortOf(attackerId: number): string {
    const b = this.botById(attackerId);
    return WEAPONS[b ? b.weapon : this.weaponId].short;
  }

  private onBotFired(bot: Bot, tx: number, ty: number, tz: number): void {
    const spec = WEAPONS[bot.weapon];
    let ox = bot.pos.x;
    let oy = bot.pos.y + bot.eye - 0.12;
    let oz = bot.pos.z;
    const model = this.botModels.get(bot.id);
    if (model && model.getMuzzleWorldPos(this.scratchMuzzle)) {
      ox = this.scratchMuzzle.x;
      oy = this.scratchMuzzle.y;
      oz = this.scratchMuzzle.z;
    }
    this.effects.spawnTracer(ox, oy, oz, tx, ty, tz, spec.tracerColor);
    const dist = Math.hypot(ox - this.body.pos.x, oz - this.body.pos.z);
    if (dist < 34) this.sound.shot(bot.weapon, false);
    this.spottedUntil.set(bot.id, this.time + 1.3);
    this.bots.alertBots(ox, oz, this.world, bot.team);
  }

  /* -------------------------------------------------------------- match */
  private checkMatchEnd(): void {
    if (this.matchOver) return;
    if (this.settings.mode === 'ELIMINATION') return;
    const limit = this.settings.scoreLimit;
    if (this.scoreCT >= limit || this.scoreT >= limit) {
      this.endMatch(this.scoreCT >= limit ? 'COUNTER-TERRORISTS' : 'TERRORISTS');
    }
  }

  private endMatch(winner: string): void {
    this.matchOver = true;
    this.winner = winner;
    this.roundState = 'MATCH_OVER';
    this.paused = true;
    this.clearTouchState();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.onMatchOver(winner);
  }

  /**
   * Match clock and round cycle.
   *
   * The old version ticked `roundTime` only inside the ELIMINATION branch and
   * returned early for everything else, so TDM — the default mode — showed a
   * frozen 1:55 forever and never advanced past round 1. Rounds are now real in
   * every mode: TDM/FFA time out into a short break, ELIMINATION additionally
   * ends a round when one side is wiped.
   */
  private updateMatch(dt: number): void {
    this.matchTime += dt;

    if (this.roundState === 'ROUND_OVER') {
      this.roundOverT -= dt;
      if (this.roundOverT <= 0) this.beginNextRound();
      return;
    }
    if (this.roundState !== 'LIVE') return;

    this.roundTime -= dt;

    if (this.settings.mode === 'ELIMINATION') {
      const ctAlive =
        (this.alive ? 1 : 0) + this.bots.bots.filter((b) => b.alive && b.team === 'CT').length;
      const tAlive = this.bots.bots.filter((b) => b.alive && b.team === 'T').length;
      if (ctAlive === 0 || tAlive === 0 || this.roundTime <= 0) {
        if (ctAlive > tAlive) this.scoreCT++;
        else if (tAlive > ctAlive) this.scoreT++;
        this.roundState = 'ROUND_OVER';
        this.roundOverT = ROUND_BREAK;
      }
      return;
    }

    /* TDM / FFA — the horn ends the round; respawns stay live until then. */
    if (this.roundTime <= 0) {
      this.roundState = 'ROUND_OVER';
      this.roundOverT = ROUND_BREAK;
      return;
    }

    if (!this.alive) {
      this.respawnIn -= dt;
      if (this.respawnIn <= 0) {
        this.spawnPlayer(false);
        this.refillAll();
      }
    }
    for (const b of this.bots.bots) {
      if (b.alive) continue;
      /* `BotController.update` already advances `deathT`; incrementing it here
         too halved every respawn timer in the match. */
      if (b.deathT > RESPAWN_TIME) {
        const spawns = b.team === 'CT' ? CT_SPAWNS : T_SPAWNS;
        const s = spawns[Math.floor(Math.random() * spawns.length)];
        b.pos.x = s.x;
        b.pos.z = s.z;
        b.pos.y = 0;
        b.prevPos.x = s.x;
        b.prevPos.z = s.z;
        b.prevPos.y = 0;
        b.vel.x = 0;
        b.vel.z = 0;
        b.yaw = s.yaw;
        b.prevYaw = s.yaw;
        b.hitFlinch = 0;
        b.health = 100;
        b.armor = 100;
        b.alive = true;
        b.deathT = 0;
        b.mag = WEAPONS[b.weapon].mag;
        b.reserve = WEAPONS[b.weapon].reserve;
        b.state = 'PATROL';
        b.path.length = 0;
        b.spawnProtect = 1.4;
        this.botModels.get(b.id)?.reset();
      }
    }
  }

  /**
   * Close the round that just ended: start the next one, or stop the match.
   *
   * ELIMINATION scores round wins, so a side that can no longer be caught has
   * already won and the remaining rounds would be dead time. TDM/FFA score
   * kills, so the round budget simply runs out and the higher score takes it.
   */
  private beginNextRound(): void {
    const limit = this.settings.roundLimit;

    if (this.settings.mode === 'ELIMINATION') {
      const left = Math.max(0, limit - this.round);
      if (this.scoreCT > this.scoreT + left) {
        this.endMatch('COUNTER-TERRORISTS');
        return;
      }
      if (this.scoreT > this.scoreCT + left) {
        this.endMatch('TERRORISTS');
        return;
      }
    }

    if (this.round >= limit) {
      this.endMatch(
        this.scoreCT === this.scoreT
          ? 'DRAW'
          : this.scoreCT > this.scoreT
            ? 'COUNTER-TERRORISTS'
            : 'TERRORISTS',
      );
      return;
    }

    this.round++;
    this.roundTime = ROUND_SECONDS;
    this.roundState = 'LIVE';
    this.startNewRound();
  }

  private startNewRound(): void {
    this.spawnPlayer(false);
    this.refillAll();
    this.killfeed.length = 0;
    this.damageArcs.length = 0;
    this.effects.reset();
    for (const b of this.bots.bots) {
      const spawns = b.team === 'CT' ? CT_SPAWNS : T_SPAWNS;
      const s = spawns[Math.floor(Math.random() * spawns.length)];
      b.pos.x = s.x;
      b.pos.z = s.z;
      b.pos.y = 0;
      b.prevPos.x = s.x;
      b.prevPos.z = s.z;
      b.prevPos.y = 0;
      b.vel.x = 0;
      b.vel.z = 0;
      b.yaw = s.yaw;
      b.prevYaw = s.yaw;
      b.hitFlinch = 0;
      b.health = 100;
      b.armor = 100;
      b.alive = true;
      b.deathT = 0;
      b.mag = WEAPONS[b.weapon].mag;
      b.reserve = WEAPONS[b.weapon].reserve;
      b.state = 'PATROL';
      b.path.length = 0;
      b.spawnProtect = 1.4;
      this.botModels.get(b.id)?.reset();
    }
  }

  private refillAll(): void {
    for (const id of [1, 2, 3, 4, 5] as WeaponId[]) {
      this.weapons[id].mag = WEAPONS[id].mag;
      this.weapons[id].reserve = WEAPONS[id].reserve;
    }
  }

  /* --------------------------------------------------------------- tick */
  private fixedStep(dt: number): void {
    this.time += dt;

    /* mouse look */
    if (this.alive) {
      const spec = WEAPONS[this.weaponId];
      const baseRad = this.settings.baseFov * DEG;
      const curRad = this.effectiveFov() * DEG;
      const zoomScale =
        (Math.tan(curRad / 2) / Math.tan(baseRad / 2)) * this.settings.zoomSensRatio;
      const sens = LOOK_UNIT * this.settings.sensitivity * zoomScale;
      this.baseYaw -= this.mouseDx * sens;
      this.basePitch -= this.mouseDy * sens;
      this.basePitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.basePitch));
      if (this.mouseDx !== 0 || this.mouseDy !== 0) {
        this.viewmodel.addSway(
          Math.max(-36, Math.min(36, -this.mouseDx * 0.45)),
          Math.max(-36, Math.min(36, this.mouseDy * 0.45)),
        );
      }
      void spec;
    }
    this.mouseDx = 0;
    this.mouseDy = 0;

    /* recoil recovery */
    const spec = WEAPONS[this.weaponId];
    const rec = Math.exp(-spec.recoilRecovery * dt);
    this.recoilPitch *= rec;
    this.recoilYaw *= rec;
    this.recoilHeat = Math.max(0, this.recoilHeat - dt * 0.9);
    if (this.time - this.lastShotAt > 0.32) this.shotIndex = 0;

    /* timers */
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.boltTimer = Math.max(0, this.boltTimer - dt);
    this.pickupCooldown = Math.max(0, this.pickupCooldown - dt);
    this.hitmarkerT = Math.max(0, this.hitmarkerT - dt);
    this.headshotT = Math.max(0, this.headshotT - dt);

    if (this.boltTimer <= 0 && this.pendingRescope > 0) {
      if (this.zoomHeld && this.weaponId === 5) this.scoped = this.pendingRescope;
      this.pendingRescope = 0;
    }

    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const need = spec.mag - this.mag;
        const take = Math.min(need, this.reserve);
        this.mag += take;
        this.reserve -= take;
        this.reloadTimer = 0;
        this.shotIndex = 0;
      }
    }

    /* movement */
    if (this.alive) {
      let forward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
      let strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
      /* stepPlayer normalises the wish direction, so a half-tilted stick would
         still travel at full speed — the tilt has to scale wishSpeed instead. */
      let analog = 1;
      if (this.touchMoveActive) {
        const mag = Math.hypot(this.touchMoveX, this.touchMoveY);
        analog = mag > 1 ? 1 : mag;
        forward = this.touchMoveY;
        strafe = this.touchMoveX;
      }
      const fx = -Math.sin(this.baseYaw);
      const fz = -Math.cos(this.baseYaw);
      const rx = Math.cos(this.baseYaw);
      const rz = -Math.sin(this.baseYaw);
      const wishX = fx * forward + rx * strafe;
      const wishZ = fz * forward + rz * strafe;
      const crouch =
        this.touchCrouch ||
        this.keys.has('ControlLeft') ||
        this.keys.has('KeyC') ||
        this.keys.has('ControlRight');
      const walk =
        this.touchWalk || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      /* Opt-in sprint aid: pegged forward stick, unscoped, standing. */
      let sprint = 1;
      if (
        this.settings.sprintAid &&
        this.touchMode &&
        analog > 0.92 &&
        forward > 0.6 &&
        this.scoped === 0 &&
        !crouch
      ) {
        sprint = SPRINT_AID_MULT;
      }

      stepPlayer(
        this.body,
        {
          wishX,
          wishZ,
          wishSpeed: spec.maxSpeed * analog * sprint,
          jump: this.jumpQueued,
          crouch,
          walk,
          scoped: this.scoped > 0,
          maxSpeed: spec.maxSpeed,
        },
        SOLIDS,
        dt,
      );
      this.jumpQueued = false;
    } else {
      this.jumpQueued = false;
    }

    /* full-auto only — semi-auto (Deagle / AWP) requires a fresh click */
    if (this.fireHeld && this.alive && spec.auto) this.tryFire();

    /* pickups */
    if (this.alive && this.pickupCooldown <= 0) {
      for (const p of PICKUPS) {
        const d = Math.hypot(p.x - this.body.pos.x, p.z - this.body.pos.z);
        if (d < 0.95) {
          const st = this.weapons[p.weapon];
          const full = WEAPONS[p.weapon];
          if (st.mag < full.mag || st.reserve < full.reserve) {
            st.mag = full.mag;
            st.reserve = full.reserve;
            this.pickupCooldown = 0.9;
            if (p.weapon !== this.weaponId && this.canUse(p.weapon)) this.switchWeapon(p.weapon);
            this.sound.reload();
          }
          break;
        }
      }
    }

    /* bots */
    const w = this.world;
    w.playerPos = this.body.pos;
    w.playerHeight = this.body.height;
    w.playerEye = this.body.eye;
    w.playerAlive = this.alive;
    w.mode = this.settings.mode;
    w.time = this.time;
    this.bots.update(dt, w);

    this.updateMatch(dt);

    /* ambience crackle */
    this.crackleT -= dt;
    if (this.crackleT <= 0) {
      this.crackleT = 1.6 + Math.random() * 3.4;
      this.sound.crackle();
    }

    /* expire kill feed */
    while (this.killfeed.length > 0 && this.time - this.killfeed[0].born > 7) {
      this.killfeed.shift();
    }
    while (this.damageArcs.length > 0 && this.time - this.damageArcs[0].born > 1.4) {
      this.damageArcs.shift();
    }
  }

  /* ------------------------------------------------------------- render */
  private render(dt: number): void {
    const a = this.alpha;

    /* camera */
    const eye = this.prevEye + (this.body.eye - this.prevEye) * a;
    const px = this.prevPos.x + (this.body.pos.x - this.prevPos.x) * a;
    const py = this.prevPos.y + (this.body.pos.y - this.prevPos.y) * a;
    const pz = this.prevPos.z + (this.body.pos.z - this.prevPos.z) * a;
    if (this.alive) {
      this.deathCamT = 0;
    } else {
      this.deathCamT = Math.min(1, this.deathCamT + dt * 2.8);
    }
    const deathEase = 1 - Math.pow(1 - this.deathCamT, 3);
    const deathDrop = deathEase * 1.15;
    this.camera.position.set(px, Math.max(0.24, py + eye - deathDrop), pz);
    this.camera.rotation.y = this.baseYaw + this.recoilYaw;
    this.camera.rotation.x = this.basePitch + this.recoilPitch;
    this.camera.rotation.z = deathEase * 0.42;

    const targetFov = this.effectiveFov();
    this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-22 * dt));
    if (Math.abs(this.currentFov - this.camera.fov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    /* viewmodel */
    this.viewmodel.update(dt, {
      speed: horizSpeed(this.body.vel),
      grounded: this.body.grounded,
      crouching: this.body.crouching,
      swayX: 0,
      swayY: 0,
      scoped: this.scoped > 0,
      reloading: this.reloadTimer > 0,
    });

    /* bot models — interpolated with `alpha` so movement stays silky at 120–240 Hz */
    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      const model = this.botModels.get(b.id);
      if (!model) continue;
      const bx = b.alive ? b.prevPos.x + (b.pos.x - b.prevPos.x) * a : b.pos.x;
      const bz = b.alive ? b.prevPos.z + (b.pos.z - b.prevPos.z) * a : b.pos.z;
      let dyaw = b.yaw - b.prevYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const byaw = b.alive ? b.prevYaw + dyaw * a : b.yaw;
      const spec = WEAPONS[b.weapon];
      const reloadProgress =
        b.reloadT > 0 ? Math.max(0, Math.min(1, 1 - b.reloadT / Math.max(0.1, spec.reloadTime))) : 0;
      model.apply({
        x: bx,
        z: bz,
        yaw: byaw + b.recoilYaw,
        /* The rifle climbs with the recoil the bot is fighting, so the
           visible muzzle matches where the bullets actually go. */
        pitch: b.pitch + b.recoilPitch,
        crouch: b.crouch,
        move: b.moveAmt,
        phase: b.phase,
        speed: Math.hypot(b.vel.x, b.vel.z),
        velX: b.vel.x,
        velZ: b.vel.z,
        aiming: b.hasTarget,
        weapon: b.weapon,
        reloading: b.reloadT > 0,
        reloadProgress,
        hitFlinch: b.hitFlinch,
        dead: !b.alive,
        deathT: b.deathT,
        deathFromX: b.deathFromX,
        deathFromZ: b.deathFromZ,
        deathHeadshot: b.headshotDeath,
        firing: b.firing,
      });
    }

    this.staticScene.update(this.time);
    this.effects.update(dt);

    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.scoped === 0 && this.alive) {
      this.renderer.clearDepth();
      this.renderer.render(this.viewmodel.scene, this.viewmodel.camera);
    }
  }

  private frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    if (this.lastTime === 0) this.lastTime = now;
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > MAX_DT) dt = MAX_DT;
    if (dt <= 0) return;

    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.4) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.frameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (!this.paused) {
      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < MAX_STEPS) {
        this.prevPos.x = this.body.pos.x;
        this.prevPos.y = this.body.pos.y;
        this.prevPos.z = this.body.pos.z;
        this.prevEye = this.body.eye;
        this.fixedStep(FIXED_DT);
        this.accumulator -= FIXED_DT;
        steps++;
      }
      if (steps === MAX_STEPS) this.accumulator = 0;
      this.alpha = this.accumulator / FIXED_DT;
    }

    this.render(dt);
  };

  /* --------------------------------------------------------------- api */
  /** Boots the render loop. Simulation stays paused until resume() (user gesture). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = true;
    this.lastTime = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.keys.clear();
    this.clearTouchState();
    this.resetLookAccumulator();
    this.sound.setAmbience(false);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.onPause();
  }

  resume(): void {
    if (this.matchOver) return;
    this.paused = false;
    this.lastTime = 0;
    this.accumulator = 0;
    this.resetLookAccumulator();
    this.sound.init();
    this.sound.setAmbience(true);
    // Touch play has no pointer to lock; requesting it would only throw.
    if (!this.touchMode) this.requestLock();
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** Pointer lock, tolerant of browsers that reject the promise. */
  private requestLock(): void {
    try {
      const res = this.canvas.requestPointerLock() as unknown as
        | Promise<void>
        | undefined;
      if (res && typeof res.catch === 'function') res.catch(() => undefined);
    } catch {
      /* lock unavailable — keyboard/mouse still work while engaged */
    }
  }

  lockPointer(): void {
    this.requestLock();
  }

  restart(): void {
    this.matchOver = false;
    this.winner = '';
    this.scoreCT = 0;
    this.scoreT = 0;
    this.round = 1;
    this.roundTime = ROUND_SECONDS;
    this.roundState = 'LIVE';
    this.roundOverT = 0;
    this.killfeed.length = 0;
    this.damageArcs.length = 0;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.playerAssists = 0;
    this.playerDamage = 0;
    this.hurtLog.clear();
    this.resetWeapons();
    this.effects.reset();
    this.spawnPlayer(true);
    this.buildBots();
    this.viewmodel.setWeapon(this.weaponId, this.silenced);
    this.paused = false;
    this.lastTime = 0;
    this.accumulator = 0;
    this.clearTouchMove();
    this.sound.init();
    if (!this.touchMode) this.requestLock();
  }

  /** Size from the canvas' own CSS box: embedded hosts and mobile URL-bar
   *  collapse can desync window.innerHeight from the real layout box. */
  private resize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width) || window.innerWidth);
    const h = Math.max(1, Math.round(rect.height) || window.innerHeight);
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, this.settings.graphics === 'turbo' ? 1 : 1.5),
    );
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewmodel.resize(w / h);
  };

  /** Mobile browsers report stale dimensions at the moment of rotation. */
  private onOrientation = (): void => {
    this.resize();
    window.setTimeout(() => {
      if (!this.disposed) this.resize();
    }, 280);
  };

  applySettings(next: MatchSettings): void {
    const needsRebuild =
      next.difficulty !== this.settings.difficulty ||
      next.botCount !== this.settings.botCount ||
      next.mode !== this.settings.mode;
    this.settings = { ...next };
    this.bots.setDifficulty(next.difficulty);
    this.viewmodel.setSkin(next.skin);
    this.applyAudioSettings();
    if (needsRebuild) {
      this.scoreCT = 0;
      this.scoreT = 0;
      this.round = 1;
      this.roundState = 'LIVE';
      this.roundTime = ROUND_SECONDS;
      this.roundOverT = 0;
      this.playerAssists = 0;
      this.playerDamage = 0;
      this.hurtLog.clear();
      this.buildBots();
    }
    this.resize();
  }

  /* ------------------------------------------------------------- touch */
  /** Analog stick: x = strafe (+right), y = forward (+ahead), both -1..1. */
  setTouchMove(x: number, y: number): void {
    this.touchMoveX = x;
    this.touchMoveY = y;
    this.touchMoveActive = x !== 0 || y !== 0;
  }

  clearTouchMove(): void {
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchMoveActive = false;
  }

  /**
   * Drops every latched thumb input. A `pointerup` never reaches the engine when
   * the overlay unmounts mid-hold (pause, match over), so without this a held
   * fire button keeps auto-firing through a rematch and the player is stuck
   * walking or scoped on resume.
   */
  private clearTouchState(): void {
    this.fireHeld = false;
    this.zoomHeld = false;
    this.pendingRescope = 0;
    this.touchCrouch = false;
    this.touchWalk = false;
    this.jumpQueued = false;
    this.clearTouchMove();
  }

  /**
   * Drag-to-look delta in CSS pixels. `touchSens` is an absolute angular rate,
   * so the mouse `sensitivity` is divided back out — the two controls stay
   * independent, and a fast flick earns a bounded acceleration boost.
   */
  addTouchLook(dx: number, dy: number): void {
    if (this.paused) return;
    const base = Math.max(0.05, this.settings.sensitivity);
    const accel =
      1 +
      this.settings.touchAccel *
        Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / TOUCH_ACCEL_REF);
    const lift = (this.settings.touchSens / base) * accel;
    this.mouseDx += dx * lift;
    this.mouseDy += dy * lift;
  }

  /**
   * Gyro deltas arrive in radians. Converting them back into look units means
   * sensor aim reuses the exact zoom-scaled pipeline (and the ±89° pitch clamp)
   * the mouse already goes through — no second code path to drift.
   */
  addGyroLook(yawRad: number, pitchRad: number): void {
    if (this.paused || !this.alive) return;
    const unit = LOOK_UNIT * this.settings.sensitivity;
    if (unit <= 0) return;
    this.mouseDx += yawRad / unit;
    this.mouseDy += pitchRad / unit;
  }

  /** Debug readout for `?gyro=sim` — not on any per-frame path. */
  getLookAngles(): { yaw: number; pitch: number } {
    return { yaw: this.baseYaw, pitch: this.basePitch };
  }

  /** Cheap scoped check for the gyro host — no allocation, safe per event. */
  isScopedNow(): boolean {
    return this.scoped > 0;
  }

  touchFireDown(): void {
    if (this.paused) return;
    this.fireHeld = true;
    this.tryFire();
  }

  touchFireUp(): void {
    this.fireHeld = false;
  }

  /**
   * Tap-to-toggle zoom. AWP cycles 4× → 9× → off; tapping during the bolt
   * cycle cancels the pending re-scope instead of queueing another.
   */
  touchToggleZoom(): void {
    if (this.paused) return;
    if (this.pendingRescope > 0) {
      this.pendingRescope = 0;
      this.zoomHeld = false;
      return;
    }
    this.toggleZoom();
    this.zoomHeld = this.scoped > 0;
  }

  /** `zoomMode: 'hold'` keeps the scope only while the button is down. */
  touchZoomDown(): void {
    if (this.paused) return;
    // The AWP's 4× → 9× ladder needs discrete taps, and a hold would unscope
    // on release, so it always cycles regardless of the stance setting.
    if (this.settings.zoomMode === 'toggle' || this.weaponId === 5) {
      this.touchToggleZoom();
      return;
    }
    if (this.pendingRescope > 0) {
      this.pendingRescope = 0;
      this.zoomHeld = false;
      return;
    }
    if (this.scoped === 0) this.toggleZoom();
    this.zoomHeld = this.scoped > 0;
  }

  touchZoomUp(): void {
    if (this.settings.zoomMode !== 'hold' || this.weaponId === 5) return;
    this.zoomHeld = false;
    this.pendingRescope = 0;
    this.scoped = 0;
  }

  /** Silent movement — ORs into the same `MoveInput.walk` flag as Shift. */
  setTouchWalk(on: boolean): void {
    this.touchWalk = on;
  }

  touchReload(): void {
    if (this.paused) return;
    this.startReload();
  }

  touchJump(): void {
    if (this.paused) return;
    this.jumpQueued = true;
  }

  setTouchCrouch(on: boolean): void {
    this.touchCrouch = on;
  }

  touchQuickSwitch(): void {
    if (this.paused) return;
    this.quickSwitch();
  }

  touchSelectWeapon(id: WeaponId): void {
    if (this.paused) return;
    this.switchWeapon(id);
  }

  touchToggleSuppressor(): void {
    if (this.paused) return;
    this.toggleSilencer();
  }

  isTouchMode(): boolean {
    return this.touchMode;
  }

  setTouchMode(on: boolean): void {
    if (this.touchMode === on) return;
    this.touchMode = on;
    if (on) {
      this.clearTouchMove();
      if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    } else if (!this.paused) {
      this.requestLock();
    }
  }

  /** Mutated-in-place readout for the touch overlay — zero allocation. */
  getTouchState(): TouchState {
    const t = this.touchState;
    t.weapon = this.weaponId;
    t.scoped = this.scoped;
    t.silenced = this.silenced;
    t.crouching = this.touchCrouch;
    t.walking = this.touchWalk;
    t.reloading = this.reloadTimer > 0;
    t.mag = this.mag;
    t.reserve = this.reserve;
    t.alive = this.alive;
    return t;
  }

  /* ---------------------------------------------------------- hud data */
  getSnapshot(): HudSnapshot {
    const spec = WEAPONS[this.weaponId];
    const radar: RadarBlip[] = [];
    radar.push({
      x: this.body.pos.x,
      z: this.body.pos.z,
      yaw: this.baseYaw,
      team: 'CT',
      isPlayer: true,
      spotted: true,
      alive: this.alive,
    });
    for (const b of this.bots.bots) {
      if (!b.alive) continue;
      const seen =
        b.targetVisible ||
        (this.spottedUntil.get(b.id) ?? 0) > this.time ||
        Math.hypot(b.pos.x - this.body.pos.x, b.pos.z - this.body.pos.z) < 6.5;
      if (!seen && this.settings.mode !== 'FFA') continue;
      radar.push({
        x: b.pos.x,
        z: b.pos.z,
        yaw: b.yaw,
        team: b.team,
        isPlayer: false,
        spotted: seen,
        alive: b.alive,
      });
    }

    const rows: ScoreRow[] = [
      {
        name: 'YOU',
        team: 'CT',
        kills: this.playerKills,
        deaths: this.playerDeaths,
        assists: this.playerAssists,
        damage: Math.round(this.playerDamage),
        isPlayer: true,
        alive: this.alive,
        ping: 6,
      },
      ...this.bots.bots.map((b) => ({
        name: b.name,
        team: b.team,
        kills: b.kills,
        deaths: b.deaths,
        assists: b.assists,
        damage: Math.round(b.damage),
        isPlayer: false,
        alive: b.alive,
        ping: 12 + ((b.id * 7) % 40),
      })),
    ];
    rows.sort((x, y) => y.kills - x.kills || y.damage - x.damage || x.deaths - y.deaths);

    const speed = horizSpeed(this.body.vel);
    const spread = computeSpread(
      spec,
      speed,
      this.body.grounded,
      this.body.crouching,
      this.recoilHeat,
      this.scoped > 0,
      this.silenced && spec.canSilence,
    );

    return {
      health: Math.round(this.health),
      armor: Math.round(this.armor),
      alive: this.alive,
      weapon: this.weaponId,
      weaponName: spec.name,
      mag: this.mag,
      reserve: this.reserve,
      silenced: this.silenced,
      reloading: this.reloadTimer > 0,
      reloadProgress: this.reloadTimer > 0 ? 1 - this.reloadTimer / this.reloadTotal : 0,
      scoped: this.scoped,
      spread,
      fps: this.fps,
      frameMs: this.frameMs,
      scoreCT: this.scoreCT,
      scoreT: this.scoreT,
      round: this.round,
      roundLimit: this.settings.roundLimit,
      roundTime: Math.max(0, this.roundTime),
      roundState: this.roundState,
      roundOverIn: this.roundState === 'ROUND_OVER' ? Math.max(0, this.roundOverT) : 0,
      matchOver: this.matchOver,
      winner: this.winner,
      killfeed: this.killfeed.slice(-5),
      scoreboard: rows,
      radar,
      damage: this.damageArcs.slice(),
      hitmarker: this.hitmarkerT,
      headshot: this.headshotT,
      respawnIn: Math.max(0, this.respawnIn),
      boltProgress: this.boltTimer > 0 ? 1 - this.boltTimer / (spec.boltTime || 1) : 0,
    };
  }

  getScore(): { ct: number; t: number } {
    return { ct: this.scoreCT, t: this.scoreT };
  }

  /* ------------------------------------------------------------ dispose */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('orientationchange', this.onOrientation);
    this.ro?.disconnect();
    this.ro = null;
    document.removeEventListener('visibilitychange', this.onVisibility);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();

    this.botModels.forEach((m) => m.dispose());
    this.botModels.clear();
    disposeBotMaterials();
    this.effects.dispose();
    this.staticScene.dispose();
    this.viewmodel.dispose();
    disposeTextures(this.textures);
    this.sound.dispose();
    this.renderer.dispose();
    this.scene.clear();
    void CEILING_Y;
  }
}
