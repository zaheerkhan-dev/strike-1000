/**
 * STRIKE 1000 — game orchestrator.
 * Fixed 1/60 s simulation, interpolated render, pooled effects, match rules.
 */
import { keepsSpawnShield, tickSpawnShield } from '../systems/spawn-protection';
import { botSettings, roster } from '../roster';
import * as THREE from '../three';
import {
  AIM_CONE_LOW,
  AIM_CONE_MEDIUM,
  AIM_STRENGTH_LOW,
  AIM_STRENGTH_MEDIUM,
  BASE_FOV,
  CEILING_Y,
  EYE_STAND,
  FIXED_DT,
  FLASH_BOT_MAX_DURATION,
  FLASH_FULL_DURATION,
  FLASH_MAX_RANGE,
  GRENADE_MAX_COUNT,
  GRENADE_LAUNCH_TIME,
  GRENADE_PIN_TIME,
  GRENADE_PIN_PULLED,
  BOTTLE_RAG_LIT,
  GRENADE_START_COUNT,
  GRENADE_THROW_SPEED_OVER,
  GRENADE_THROW_SPEED_UNDER,
  GRENADE_THROW_TIME,
  H_STAND,
  HE_BLAST_RADIUS,
  HE_BRAZIER_BLAST_RADIUS,
  HE_INNER_RADIUS,
  HE_MAX_DAMAGE,
  HE_PICKUP_BLAST_RADIUS,
  HE_WALL_BLAST_RADIUS,
  LOOK_UNIT,
  MAX_DT,
  MAX_STEPS,
  PITCH_LIMIT,
  BOT_RADIUS,
  PLAYER_RADIUS,
  RESPAWN_TIME,
  TOUCH_FOV,
  TOUCH_FOV_MAX,
  TOUCH_FOV_MIN,
  WEAPON_PICKUP_RADIUS,
} from '../constants';
import {
  ACTIVE_MAP,
  ALL_SPAWNS,
  BRICK_SOLIDS,
  CT_SPAWNS,
  deepSurface,
  inDanger,
  isWet,
  PICKUPS,
  prepareStages,
  setActiveMap,
  setMapStage,
  SOLIDS,
  STONE_SOLIDS,
  T_SPAWNS,
  TORCHES,
} from '../map/active-map';
import type { SpawnPoint } from '../map/map-def';
import { solidsNear } from '../map/solid-grid';
import { placeName } from '../map/places';
import { bodyFree, freeSpot, STEP_HEIGHT, supportTop } from '../map/walk';
import { BLAST } from '../renderer/bomb-visuals';
import { groundFooting } from '../renderer/estate-blocks';
import { BY_NOBODY, type Host } from '../systems/host';
import { Temporal, inReach } from '../systems/temporal';
import { TemporalConsole } from '../renderer/temporal-console';
import { Mansion } from '../systems/mansion';
import { HANDLE_AT, KICK_AT } from '../renderer/body-acts';
import { BombEvent, FINALE_SECONDS, REWIND_AT, SLIP_WARNING, type BombCue, type MatchProgress } from '../systems/bomb-event';
import { buildEstateScene, SKY_COLOR, SKY_FOG } from '../renderer/estate-scene';
import { assertMapValid } from '../map/map-validate';
import type {
  DamageArc,
  DeathCard,
  MarkerState,
  GrenadeInventory,
  GrenadeKind,
  HudSnapshot,
  KillFeedEntry,
  MatchSettings,
  PerfTelemetry,
  RadarBlip,
  ScoreRow,
  ScreenFxState,
  Team,
  TouchState,
  WeaponId,
  SillyMode,
} from '../types';
import { BotController, createBot, WADE_SPEED, type Bot, type BotWorld } from '../ai/bot-controller';
import { CLIMB_TIME, createBody, horizSpeed, stepPlayer, unstuck, type MoveInput, type PlayerBody } from '../physics/player-physics';
import {
  applyTextureAnisotropy,
  buildTextures,
  disposeTextures,
  type TextureSet,
} from '../renderer/textures';
import { buildStaticScene, type StaticScene } from '../renderer/scene-builder';
import { BotModel, disposeBotMaterials, type BotPose } from '../renderer/bot-models';
import { BestPlay, Replayer, type ActorFrame, type Frame } from '../systems/replay';
import type { Goods } from '../systems/supply-drop';
import { ClipVideo } from './clip-video';
import { edgeLight, tintEnemy } from '../renderer/night';
import { setCharacterAnisotropy } from '../renderer/character-assets';
import { buildArenaEnvMap } from '../renderer/env-map';
import { EffectsPool } from '../renderer/effects-pool';
import { GrenadeWarning } from '../renderer/grenade-warning';
import { checkFiles } from '../renderer/files';
import { disposeGrenadeTemplates } from '../renderer/grenade-models';
import { loadWorldWeaponGlb } from '../renderer/skinned-bot';
import { breathe, LoadClock, stillToCome, together, type Report } from './loading-steps';
import { disposeSharedNoiseLut } from '../renderer/noise-lut';
import {
  DynamicResolutionGovernor,
  forPhone,
  resolvePerfProfile,
  type PerfProfile,
} from '../renderer/perf-config';
import {
  disposeAllWeaponAssets,
  setWeaponAnisotropy,
  setWeaponWorldOptic,
} from '../renderer/weapon-models';
import { SmallThings } from '../renderer/small-things';
import { resting, StillThings } from '../renderer/still-things';
import { onlyShown } from '../renderer/scene-matrices';
import { easedBefore, hasCrashed, isWeak, matchSettled, noteCrash, noteEased, noteSlow } from './device';
import { ViewModel, type VmState } from '../renderer/viewmodel';
import { GRENADE_FUSES, GrenadeSystem } from '../systems/grenade-system';
import { FireBombs } from '../systems/fire-bomb';
import { PULL_START, SWAP_OUT, SEATED } from '../renderer/reload-timeline';
import { Gait, stepPath, supportSound, type Direction } from '../audio/footfalls';
import type { Footing } from '../audio/foley';
import { SoundEngine } from '../audio/sound-engine';
import {
  NO_HIT,
  ZONE_HEAD,
  ZONE_LEGS,
  applySpread,
  rayAABB,
  raycastHitboxes,
  raycastSolids,
} from '../weapons/ballistics';
import { newPath, powerAt, traceShot, type ShotPath } from '../weapons/shot-path';
import { SHOTGUN, sumPellets, tracePellets, type Pellet, type PelletTarget } from '../weapons/shotgun';
import { KnifeSwing, blowOf, fromBehind, knifeDamage, reachFor, type KnifeMove } from '../weapons/knife';
import { KNIFE, WEAPON_ORDER, WEAPONS, computeArmorDamage, computeSpread, patternAt } from '../weapons/weapon-specs';


const DEG = Math.PI / 180;

/** One Elimination round, in seconds. */
const ELIM_ROUND_SECONDS = 115;
/** Continuous match clock for Team Deathmatch & Free-For-All, in seconds (10:00). */
const TIMED_MATCH_SECONDS = 600;
/** Breather between Elimination rounds, in seconds. */
const ROUND_BREAK = 3.2;
/** Damage older than this stops counting toward an assist, in seconds. */
const ASSIST_WINDOW = 5;
/** Damage-credit key for the local player; bots are keyed by their own id. */
const PLAYER_REF = -1;
/** The bomb: kills, but nobody scores for it. */
const BLAST_REF = -3;
/** Shove of the shock front at the crater (m/s), and where it has died out (m). */
const SHOVE_SPEED = 9;
const SHOVE_RANGE = 32;
/** How long a story line stays up when nothing replaces it, in seconds. */
const STORY_SECONDS = 4;
/** Half a frag's reach is left under water. */
const HE_WATER_RADIUS = HE_BLAST_RADIUS / 2;
/** TDM respawns keep the full window even while moving or attacking. */
const SPAWN_SHIELD_SECONDS = 2;
const PROTECT_RANGE = 5;
/** Gun picks on the death screen stay shut this long, so nobody picks by accident. */
const PICK_AFTER = 0.8;
/** Kills this close together share one line. */
const COMBO_SECONDS = 3;
/** The sea starts pushing back here. */
const SEA_EDGE = 29.9;

/** Fastest touchdown (m/s) that does not hurt: a 4.8 m drop. */
const SAFE_LANDING_SPEED = 14.2;
/** A wall closer than this along the aim line buries the barrel: the weapon is
 *  lowered and the trigger is dead until you back off or turn away. */
const MUZZLE_BLOCK_DIST = 0.5;
/** Probe points across the first-person weapon's front face (right, up), metres. */
const WALL_PROBE_X = [0.0, 0.12, 0.24, 0.12];
const WALL_PROBE_Y = [0.0, -0.06, -0.14, -0.24];
/** How far ahead the wall probe looks — past the rifle's 1.3 m reach plus the
 *  viewmodel's lead-in band, so the gun starts lifting before the tip is buried. */
const WALL_PROBE_RANGE = 2.6;

/** All keyboard codes owned by gameplay — suppressed from browser shortcuts while live. */
const BOUND_GAME_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyC',
  'KeyR',
  'KeyQ',
  'KeyV',
  'KeyG',
  'KeyB',
  'KeyE',
  'KeyF',
  'KeyX',
  'Digit0',
  'Space',
  'ControlLeft',
  'ControlRight',
  'ShiftLeft',
  'ShiftRight',
  'Digit1',
  'Digit2',
  'Digit3',
  'Digit4',
  'Digit5',
  'Digit6',
  'Digit7',
  'Digit8',
  'Digit9',
  'Tab',
]);
/** Ignore Chromium pointer-lock transition spikes larger than this in one event. */
const MAX_MOUSE_DELTA = 350;
/** Minimum ms between wheel weapon switches so high-res trackpads never double-skip. */
const WHEEL_DEBOUNCE_MS = 120;

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  settings: MatchSettings;
  onPause: () => void;
  onMatchOver: (winner: string) => void;
  /** The match is decided and its closing shot begins: put the controls away. */
  onFinale?: () => void;
  /** The match cannot go on: the graphics card gave up, or the game keeps failing. Called once. */
  onTrouble?: (why: string) => void;
}

interface WeaponState {
  mag: number;
  reserve: number;
}

/** Nothing but sky above this spot. */
const openSky = (x: number, y: number, z: number): boolean =>
  !SOLIDS.some((s) => x > s.minX && x < s.maxX && z > s.minZ && z < s.maxZ && s.minY > y);

function teamMarkMaterial(color = '#ffffff'): THREE.SpriteMaterial {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.beginPath();
  g.moveTo(8, 16);
  g.lineTo(56, 16);
  g.lineTo(32, 50);
  g.closePath();
  g.lineWidth = 8;
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.stroke();
  g.fillStyle = color;
  g.fill();
  return new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), sizeAttenuation: false, depthWrite: false, fog: false });
}

/** Who a phone player is aiming at. */
export interface FocusState {
  name: string;
  health: number;
  /** The crosshair is on them, not just close. */
  on: boolean;
}

export class GameEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private textures: TextureSet;
  private envMap: THREE.Texture;
  private staticScene: StaticScene;
  private effects: EffectsPool;
  private grenades: GrenadeSystem;
  private fires: FireBombs;
  private viewmodel: ViewModel;
  private sound = new SoundEngine();

  private settings: MatchSettings;
  private canvas: HTMLCanvasElement;
  private onPause: () => void;
  private onMatchOver: (winner: string) => void;
  private onFinale?: () => void;

  /* player */
  private body: PlayerBody = createBody(0, 0);
  private prevPos = { x: 0, y: 0, z: 0 };
  /** Eye offset that eases the camera over stair treads instead of jolting it. */
  private stepLift = 0;
  private prevEye = EYE_STAND;
  private baseYaw = Math.PI;
  private basePitch = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private recoilHeat = 0;
  private health = 100;
  private armor = 100;
  private alive = true;
  /** Seconds since the player went down, which way they faced, and where the view turns to. */
  private deathAge = 0;
  private deathYaw = 0;
  private deathView = 0;
  private readonly deathSpot = new THREE.Vector3();
  private respawnIn = 0;
  private playerKills = 0;
  private playerDeaths = 0;
  private playerAssists = 0;
  private playerDamage = 0;
  private playerSpawnProtect = 0;
  private readonly gait = new Gait();
  private coverCheck = 0;
  private hurtPunchPitch = 0;
  private hurtPunchRoll = 0;

  /* weapons */
  private weaponId: WeaponId = 1;
  private lastWeapon: WeaponId = 4;
  /** The last two guns in your hands, for swapping between them. */
  private gun: WeaponId = 1;
  private otherGun: WeaponId = 4;
  private readonly swing = new KnifeSwing();
  private weapons: Record<number, WeaponState> = {};
  private unlockedWeapons = new Set<WeaponId>();
  private silenced = false;
  private scoped: 0 | 1 | 2 = 0;
  private pendingRescope: 0 | 1 | 2 = 0;
  private zoomHeld = false;
  private rmbHeld = false;
  private fireCooldown = 0;
  private boltTimer = 0;
  private reloadTimer = 0;
  private reloadTotal = 0;
  private shotIndex = 0;
  private lastShotAt = 0;
  private currentFov = BASE_FOV;
  private fireHeld = false;
  private pickupCooldown = 0;

  /* tactical grenades (`1` of each on spawn, max `2`, 5 s floor respawns) */
  private grenadeCounts: GrenadeInventory = {
    he: GRENADE_START_COUNT,
    flash: GRENADE_START_COUNT,
    smoke: GRENADE_START_COUNT,
    fire: GRENADE_START_COUNT,
  };
  private activeGrenade: GrenadeKind | null = null;
  private grenadePriming = false;
  private grenadePrimeT = 0;
  private grenadePrimeMode: 'over' | 'under' = 'over';
  private grenadeThrowing = false;
  private grenadeThrowT = 0;
  private grenadeLaunched = false;
  private grenadeFuse: number | null = null;
  private grenadePickupKind: GrenadeKind | null = null;
  private grenadePickupT = 0;
  private flashedCount = 0;
  private flashedConfirmT = 0;

  /* 60 fps M84 retinal burn-in stun + M18 inside-smoke sensory channel */
  private flashAge = 0;
  private flashDur = 0;
  private flashPeak = 0;
  private flashCapturePending = false;
  private flashSnapCanvas: HTMLCanvasElement | null = null;
  private flashDriftX = 0;
  private flashDriftY = 0;
  private flashPrevYaw = 0;
  private flashPrevPitch = 0;
  private flashSwayRoll = 0;
  private flashSwayPitch = 0;
  private screenFxListeners = new Set<(fx: ScreenFxState) => void>();
  private screenFx: ScreenFxState = {
    flashWhite: 0,
    flashAfterimage: 0,
    flashBlur: 0,
    flashDriftX: 0,
    flashDriftY: 0,
    flashSnapshotId: 0,
    flashSnapshotCanvas: null,
    smokeVeil: 0,
    smokeWarmth: 0.35,
    burn: 0,
    bombVeil: 0,
    bombVeilDim: false,
  };
  private fragWarning = new GrenadeWarning();
  private scratchSmoke = { density: 0, warmth: 0.35 };

  /* input */
  private keys = new Set<string>();
  private mouseDx = 0;
  private mouseDy = 0;
  private aimScale = 1;
  private jumpQueued = false;
  private pointerLockAt = 0;
  private lastWheelAt = 0;
  private moveInputScratch: MoveInput = {
    wishX: 0,
    wishZ: 0,
    wishSpeed: 0,
    jump: false,
    crouch: false,
    walk: false,
    scoped: false,
    maxSpeed: 0,
  };
  private canTakeGrenade = (kind: GrenadeKind): boolean =>
    this.grenadeCounts[kind] < GRENADE_MAX_COUNT;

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
    activeGrenade: null,
    grenades: { he: GRENADE_START_COUNT, flash: GRENADE_START_COUNT, smoke: GRENADE_START_COUNT, fire: GRENADE_START_COUNT },
    priming: false,
    other: null,
    gun: 1,
    driving: false,
    inside: false,
    use: null,
    ledge: false,
    watch: 0,
    reloadTime: 0,
  };

  /* bots */
  private bots: BotController = new BotController();
  private botModels = new Map<number, BotModel>();
  private silly: SillyMode;
  private readonly night: boolean;
  private fireworksIn = 8;
  private rimIn = 0;
  /* best play */
  private readonly plays = new BestPlay();
  private readonly video = new ClipVideo();
  private replay: Replayer | null = null;
  /** The player's own body, seen only in the replay. */
  private stand: BotModel | null = null;
  private replayStage = 0;
  private replayYaw = 0;
  private playerPhase = 0;
  private daresSeen = 0;
  private playerFell = { fromX: 0, fromZ: 0, head: false };
  private lastFrame: Frame | null = null;
  private spottedUntil = new Map<number, number>();

  /* match */
  private scoreCT = 0;
  private scoreT = 0;
  private round = 1;
  private roundTime = TIMED_MATCH_SECONDS;
  private roundState: 'LIVE' | 'ROUND_OVER' | 'MATCH_OVER' = 'LIVE';
  /** True only while a round is actually being played — combat, scoring and
   *  physics props all freeze once the round is decided. */
  private get combatLive(): boolean {
    return this.roundState === 'LIVE';
  }
  private roundOverT = 0;
  private roundBanner = '';

  /** Only on maps that change during the match. */
  private bomb: BombEvent | null = null;
  private stagesReady = false;
  /** Small jobs that can wait until somebody is playing. Each says whether it is finished. */
  private chores: (() => boolean)[] = [];
  /** Winner of a decided match while its closing shot plays. */
  private finaleWinner = '';
  /** Bots the bomb left no body of, until they respawn. */
  private vaporised = new Set<number>();
  private teamMarks = new Map<number, THREE.Sprite>();
  private teamMarkMat: THREE.SpriteMaterial | null = null;
  /** Phones: enemies in plain sight, the one being aimed at, and the marks over them. */
  private enemyMarks = new Map<number, THREE.Sprite>();
  private enemyMarkMat: THREE.SpriteMaterial | null = null;
  private inView = new Set<number>();
  private lookIn = 0;
  private focus: Bot | null = null;
  private focusOff = 9;
  private focusYaw = 0;
  private focusPitch = 0;
  private onTarget = 0;
  private readonly focusState: FocusState = { name: '', health: 100, on: false };
  private lookAt = 0;
  private lookSpeed = 0;
  /** Camera shake, 0..1. */
  private quake = 0;
  private storyLine: { title: string; detail: string; until: number } | null = null;
  /** The mansion's own rules and toys; null on other maps. */
  private mansion: Mansion | null = null;
  /** Seconds since the player last looked around; behind the wheel the view then settles on the road. */
  private lookIdle = 0;
  /** The Stopwatch is in the player's hands instead of a gun. */
  private stopwatchOut = false;
  private shotPath = newPath();
  private botWallPath = newPath();
  private spawnAt = { x: 0, z: 0 };
  private deathCard: { killer: string; weapon: string; by: number } | null = null;
  private nextWeapon: WeaponId | null = null;
  private combo = 0;
  private comboT = 0;
  /** Elimination, after death: which teammate the camera follows. */
  private watchId = -1;
  private marker: MarkerState = { x: 0, y: 0, metres: 0, label: '', edge: null };
  private markerPos = new THREE.Vector3();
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
  private killConfirmT = 0;
  private hurtFlashT = 0;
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
  private pausedRenderDirty = true;
  private pausedWarmFrames = 90;
  private disposed = false;
  private ro: ResizeObserver | null = null;
  private time = 0;
  private crackleT = 2;

  private scratchDir = { x: 0, y: 0, z: 0 };
  private scratchNormal = { x: 0, y: 0, z: 0 };
  private scratchMuzzle = { x: 0, y: 0, z: 0 };
  private corpsePosScratch = new THREE.Vector3();
  private zone = { zone: -1 };

  /* Performance control plane, frustum culling & zero-GC render scratch */
  private perfProfile: PerfProfile;
  private drsGovernor: DynamicResolutionGovernor;
  private frustum = new THREE.Frustum();
  private projScreenMat = new THREE.Matrix4();
  private camFwd = new THREE.Vector3(0, 0, -1);
  private botSphere = new THREE.Sphere();
  private vmStateScratch: VmState = {
    speed: 0,
    grounded: true,
    crouching: false,
    swayX: 0,
    swayY: 0,
    scoped: false,
    reloading: false,
    wallDist: 99,
    view: new THREE.PerspectiveCamera(),
    pitch: 0,
  };
  private brazierLightScratch = { x: 0, y: 0, z: 0, intensity: 0 };
  private botPoseScratch: BotPose = {
    x: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    crouch: 0,
    move: 0,
    phase: 0,
    speed: 0,
    velX: 0,
    velZ: 0,
    aiming: false,
    weapon: 1,
    reloading: false,
    reloadProgress: 0,
    hitFlinch: 0,
    blinded: 0,
    dead: false,
    deathT: 0,
    deathFromX: 0,
    deathFromZ: 0,
    deathHeadshot: false,
    deathZone: 'chest',
    deathImpulse: 0,
    deathLift: 0,
    deathHitOffset: 0,
    deathKickX: 0,
    deathKickY: 0,
    deathKickZ: 0,
    firing: 0,
    skipDetail: false,
  };
  private perfSnap: PerfTelemetry = {
    fps: 60,
    frameMs: 16.7,
    drawCalls: 0,
    triangles: 0,
    dpr: 1,
    activeLights: 5,
    visibleBraziers: 0,
    graphics: 'high',
  };
  private emptyScoreboard: ScoreRow[] = [];

  private world: BotWorld;

  constructor(opts: EngineOptions) {
    this.canvas = opts.canvas;
    this.settings = { ...opts.settings, ...botSettings(opts.settings) };
    // Fail loudly on a broken floorplan instead of shipping an unplayable arena.
    assertMapValid();
    this.onPause = opts.onPause;
    this.onMatchOver = opts.onMatchOver;
    this.onFinale = opts.onFinale;
    this.onTrouble = opts.onTrouble;
    this.touchMode = opts.settings.touchControls;

    setActiveMap(opts.settings.map);
    this.silly = ACTIVE_MAP.lastStage > 0 ? this.settings.silly : 'off';
    this.night = ACTIVE_MAP.lastStage > 0 && this.settings.night;
    if (ACTIVE_MAP.lastStage > 0) this.bomb = this.createTimeline();

    this.perfProfile = this.profileFor(opts.settings.graphics);
    this.drsGovernor = new DynamicResolutionGovernor(
      this.perfProfile,
      window.devicePixelRatio || 1,
      opts.settings.dynamicRes ?? true,
    );

    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: opts.canvas,
        antialias: this.perfProfile.antialias,
        powerPreference: 'high-performance',
      });
    } catch {
      // Some phones turn that down, and take the plainest there is.
      this.renderer = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: false });
    }
    // Asking every shader whether it is well makes the page wait for each of a hundred.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setPixelRatio(this.drsGovernor.dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    const aniso = Math.min(
      this.perfProfile.anisotropyCap,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    setWeaponAnisotropy(aniso);
    setCharacterAnisotropy(aniso);

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.02, 140);
    this.camera.rotation.order = 'YXZ';
    this.scene.background = new THREE.Color(0x1a1410);
    // Thin warm haze only — 0.018 swallowed the far half of the arena.
    this.scene.fog = new THREE.FogExp2(0x2c2118, 0.0052);
    if (ACTIVE_MAP.outdoor) {
      // Far enough to see the plane come in over the sea.
      this.camera.far = 900;
      this.scene.background = new THREE.Color(SKY_COLOR);
      this.scene.fog = new THREE.FogExp2(SKY_FOG, 0.0036);
    }

    this.textures = buildTextures(aniso);
    this.envMap = buildArenaEnvMap(this.renderer, 'arena');
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.6;
    this.staticScene = ACTIVE_MAP.outdoor
      ? buildEstateScene(this.scene, this.textures, this.renderer, this.perfProfile, this.night)
      : buildStaticScene(STONE_SOLIDS, BRICK_SOLIDS, this.textures, this.perfProfile);
    this.scene.add(this.staticScene.group);

    this.effects = new EffectsPool(this.textures);
    this.scene.add(this.effects.group);
    if (ACTIVE_MAP.levels.length > 1) {
      this.effects.floorUnder = (x, y, z) => supportTop(solidsNear(SOLIDS, x, z), x, z, 0.02, y);
    }
    this.staticScene.walls.onCellBroken = (x0, y0, z0, x1, y1, z1) => {
      this.effects.clearDecalsInBox(x0, y0, z0, x1, y1, z1);
    };

    this.fires = this.buildFires();
    this.scene.add(this.fires.group);
    this.grenades = new GrenadeSystem(
      SOLIDS,
      this.textures.muzzle,
      {
        onBounce: (kind, x, _y, z, speed) => {
          const sp = this.spatialOf(x, z);
          this.sound.grenadeBounce(kind, sp.dist, sp.pan, speed);
        },
        onHeDetonate: (x, y, z, ownerIsPlayer, owner) => this.handleHeDetonate(x, y, z, ownerIsPlayer, 1, owner),
        onFlashDetonate: (x, y, z, ownerIsPlayer) => this.handleFlashDetonate(x, y, z, ownerIsPlayer),
        deepWater: deepSurface,
        onFizzle: (x, y, z) => {
          const sp = this.spatialOf(x, z);
          this.sound.plunge(false, sp.dist, sp.pan);
          this.mansion?.visuals.splash(x, y, z);
        },
        onBottleFly: (x, y, z, dt) => this.fires.trail(x, y, z, dt),
        onBottleEnd: (broken, x, y, z, ownerIsPlayer) => {
          if (broken) this.fires.smash(x, y, z, ownerIsPlayer ? PLAYER_REF : BLAST_REF);
          else this.fires.fizzle(x, y, z);
        },
        onSmokeIgnite: (x, y, z) => {
          this.fires.douse(x, y, z, 1.4);
          const sp = this.spatialOf(x, z);
          this.sound.smokePop(sp.dist, sp.pan);
        },
        onFlashLight: (x, y, z, colorHex, peak, duration, distance) =>
          this.staticScene.triggerBlastLight(x, y, z, colorHex, peak, duration, distance),
      },
      this.perfProfile,
    );
    this.scene.add(this.grenades.group, this.fragWarning.group);

    this.viewmodel = new ViewModel(this.textures, this.settings.playerLoadout);
    this.viewmodel.setEnvironment(this.scene.environment ?? this.envMap);
    this.viewmodel.setSkin(this.settings.skin);
    const akOptic = this.settings.akOptic ?? false;
    const m4Optic = this.settings.m4Optic ?? true;
    this.viewmodel.setWeaponOptics(akOptic, m4Optic);
    setWeaponWorldOptic(1, akOptic);
    setWeaponWorldOptic(2, m4Optic);

    if (this.bomb) this.mansion = this.buildMansion();
    if (this.mansion) {
      this.small = new SmallThings(this.mansion.visuals.group, this.perfProfile.smallest ?? 0);
      this.still = new StillThings(this.mansion.visuals.group, this.perfProfile.smallest ?? 1.5);
      this.scene.add(this.still.group);
    }
    onlyShown(this.scene);
    this.resetWeapons();
    this.spawnPlayer(true);
    this.buildBots();
    this.setupInput();

    this.world = {
      solids: SOLIDS,
      playerPos: this.body.pos,
      playerHeight: H_STAND,
      playerEye: EYE_STAND,
      playerAlive: true,
      playerTeam: 'CT',
      playerCrouch: false,
      playerYaw: this.baseYaw,
      mode: this.settings.mode,
      time: 0,
      noiseX: 0,
      noiseZ: 0,
      noiseT: 0,
      bombIn: -1,
      hasEcho: (bot) => {
        const t = this.temporal;
        return t?.effect === 3 && t.friendly(bot?.id ?? PLAYER_REF, bot?.team ?? 'CT');
      },
      isSmokeBlocked: (x1, y1, z1, x2, y2, z2) =>
        this.grenades.isSegmentBlockedBySmoke(x1, y1, z1, x2, y2, z2) || (this.mansion?.hides(x1, y1, z1, x2, y2, z2) ?? false),
      shotTravelled: (bot, path, x, y, z, dx, dy, dz, end) => {
        this.passMarks(path, x, y, z, dx, dy, dz, end);
        this.mansion?.onShot(path, x, y, z, dx, dy, dz, end, WEAPONS[bot.weapon].damage, bot.id);
      },
      damagePlayer: (a, h, leg, w, name, team, id, fx, fz) =>
        this.damagePlayer(a, h, leg, w, name, team, id, fx, fz),
      damageBot: (t, a, h, leg, w, name, team, id, isPlayer, fx, fz, hitX, hitZ) =>
        this.damageBot(t, a, h, leg, w, name, team, id, isPlayer, fx, fz, undefined, undefined, hitX, hitZ),
      botFired: (bot, tx, ty, tz, hitWorld, nx, ny, nz) =>
        this.onBotFired(bot, tx, ty, tz, hitWorld, nx, ny, nz),
      pelletsFired: (bot, shot, x, y, z) => this.onBotPellets(bot, shot, x, y, z),
      botStep: (bot, direction) => this.onBotStep(bot, direction),
      noGuns: this.silly === 'stopwatch',
      throwFrag: (bot, vx, vy, vz) => {
        const d = Math.hypot(vx, vz) || 1;
        this.grenades.spawnThrow('he', bot.pos.x + (vx / d) * 0.4, bot.pos.y + bot.eye, bot.pos.z + (vz / d) * 0.4, vx, vy, vz, -vz / d, vx / d, false, bot.id);
        const sp = this.spatialOf(bot.pos.x, bot.pos.z);
        this.sound.grenadeBounce('he', sp.dist, sp.pan, 2);
      },
      fires: this.fires,
    };
    this.applySilly();
    this.resetTemporal();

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

  /** Fire on the ground, on either map. Reads the mansion's cars and sprinklers when there are any. */
  private buildFires(): FireBombs {
    const engine = this;
    return new FireBombs({
      get body() { return engine.body; },
      get alive() { return engine.alive; },
      get inCar() { return engine.driving(); },
      get bots() { return engine.bots.bots; },
      sound: this.sound,
      near: (x, z) => this.spatialOf(x, z),
      hurt: (who, amount, label, by, x, z, pen = 0.5) => this.hurtBy(who, amount, label, by, x, z, pen),
      light: (x, y, z, color, peak, seconds, reach) => this.staticScene.triggerBlastLight(x, y, z, color, peak, seconds, reach),
      alert: (x, z, loudness, y) => this.bots.alertBots(x, z, this.world, undefined, loudness, y),
      smokeAt: (x, y, z) => {
        this.grenades.sampleSmokeAt(x, y, z, this.scratchSmoke);
        return this.scratchSmoke.density;
      },
      mistAt: (x, y, z) => this.mansion?.reactive.misty(x, y, z) ?? false,
      cars: () => this.mansion?.vehicles ?? null,
      changed: () => this.bots.onFire(this.fires),
    }, this.perfProfile);
  }

  private buildMansion(): Mansion {
    const engine = this;
    const host: Host = {
      get time() { return engine.time; },
      get body() { return engine.body; },
      get alive() { return engine.alive; },
      get yaw() { return engine.baseYaw; },
      get pitch() { return engine.basePitch; },
      get bots() { return engine.bots.bots; },
      get live() { return engine.combatLive; },
      sound: this.sound,
      effects: this.effects,
      near: (x, z) => this.spatialOf(x, z),
      hurt: (who, amount, label, by, x, z, pen = 0.5) => this.hurtBy(who, amount, label, by, x, z, pen),
      blast: (x, y, z, strength, by) => {
        this.handleHeDetonate(x, y, z, by === PLAYER_REF, strength);
        this.grenades.triggerHeVfx(x, y, z, 1.55);
        this.staticScene.triggerBlastLight(x, y + 0.6, z, 0xffa040, 90, 0.7, 24);
        this.effects.spawnImpact(x, y, z, 0, 1, 0, 'stone', 3);
      },
      light: (x, y, z, color, peak, seconds, reach) => this.staticScene.triggerBlastLight(x, y, z, color, peak, seconds, reach),
      alert: (x, z, loudness, y) => this.bots.alertBots(x, z, this.world, undefined, loudness, y),
      say: (rank, title, detail, seconds) => this.mansion?.say(rank, title, detail, seconds),
      shake: (amount) => this.shake(amount),
      makeRoom: () => this.makeRoom(),
    };
    const m = new Mansion(host, {
      reducedFx: () => this.settings.reducedFx,
      calm: () => this.settings.calmHud,
      rounds: () => this.isRoundMode(),
      reveal: (who) => {
        if (who) {
          this.spottedUntil.set(who.id, this.time + 1);
          return;
        }
        const p = this.body.pos;
        this.bots.alertBots(p.x, p.z, this.world, 'CT', 1.6, p.y);
      },
      scoped: () => this.weaponId === 5 && this.scoped > 0 && !this.stopwatchOut && this.activeGrenade === null,
      party: this.silly === 'stopwatch',
      machineReady: () => this.powered && !!this.temporal?.ready,
      refillGrenades: () => {
        this.grenadeCounts.he = this.grenadeCounts.flash = this.grenadeCounts.smoke = this.grenadeCounts.fire = GRENADE_MAX_COUNT;
      },
      vitals: () => {
        const n = this.grenadeCounts;
        return { health: this.health, armor: this.armor, grenades: Math.max(0, GRENADE_MAX_COUNT * 4 - n.he - n.flash - n.smoke - n.fire) };
      },
      supply: (goods) => this.takeSupplies(goods),
      send: (bot, x, y, z) => this.bots.sendTo(bot, x, y, z),
    }, this.perfProfile);
    this.scene.add(m.visuals.group);
    m.reactive.onDoorAct = (d, act) => {
      this.scoped = 0;
      this.pendingRescope = 0;
      this.viewmodel.acts.start(act, { at: (out) => m.reactive.handle(d, out) });
      return act === 'kick' ? KICK_AT : HANDLE_AT;
    };
    return m;
  }

  /** What came out of a supply crate. Answers the line that says so. */
  private takeSupplies(goods: Goods): string {
    if (goods === 'grenades') {
      this.grenadeCounts.he = this.grenadeCounts.flash = this.grenadeCounts.smoke = this.grenadeCounts.fire = GRENADE_MAX_COUNT;
      this.sound.grenadePickup();
      return 'All grenades refilled';
    }
    if (goods !== 'gun') {
      this.armor = 100;
      if (goods === 'armour') return 'Full armour';
      this.health = 100;
      return 'Full health and armour';
    }
    // With one gun only as the rule of the match, the crate brings rounds for it and no other gun.
    const awp = this.settings.allWeapons;
    for (const id of WEAPON_ORDER) {
      if (!this.canUse(id)) continue;
      this.weapons[id].mag = WEAPONS[id].mag;
      this.weapons[id].reserve = WEAPONS[id].reserve;
    }
    if (this.reloadTimer > 0) {
      this.reloadTimer = 0;
      this.viewmodel.cancelReload();
    }
    this.sound.ammoPickup();
    if (!awp) return 'Full ammo';
    this.switchWeapon(5);
    return 'AWP, and full ammo for every gun';
  }

  /** Damage from the map or the Stopwatch rather than a gun. */
  private hurtBy(who: Bot | null, amount: number, label: string, by: number, x: number, z: number, pen: number): boolean {
    const bot = this.botById(by);
    const team: Team = by === PLAYER_REF ? 'CT' : (bot?.team ?? 'T');
    const name = by === PLAYER_REF ? 'YOU' : (bot?.name ?? label);
    const teams = this.settings.mode !== 'FFA';
    if (!who) {
      if (!this.alive || this.playerSpawnProtect > 0 || (teams && bot?.team === 'CT')) return false;
      this.damagePlayer(amount, false, false, 4, name, team, by, x, z, label, pen);
      return true;
    }
    if (teams && by !== BY_NOBODY && by !== who.id && who.team === team) return false;
    const mine = by === PLAYER_REF;
    const landed = this.damageBot(who, amount, false, false, 4, name, team, by, mine, x, z, label, pen);
    if (landed && mine) {
      this.hitmarkerT = 0.22;
      this.sound.hit();
    }
    return landed;
  }

  /** Something solid just arrived: nobody may be left standing inside it. */
  private makeRoom(): void {
    if (this.alive) {
      const p = this.body.pos;
      const free = freeSpot(SOLIDS, p.x, p.y, p.z, PLAYER_RADIUS, this.body.height);
      p.x = this.prevPos.x = free.x;
      p.z = this.prevPos.z = free.z;
    }
    this.bots.onMapSwap(SOLIDS);
  }

  /** Dust, leaves or glass where a round goes in and comes out again. */
  private passMarks(path: ShotPath, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number): void {
    for (const t of path.wave) {
      if (t < end) this.effects.spawnImpact(ox + dx * t, oy + dy * t, oz + dz * t, -dx, -dy, -dz, 'metal', 0.8);
    }
    for (const s of path.passes) {
      if (s.tIn > end) break;
      const b = SOLIDS[s.index];
      if (!b || b.mat === 'glass') continue;
      const kind = b.mat === 'soft' ? 'stone' : 'brick';
      this.effects.spawnImpact(ox + dx * s.tIn, oy + dy * s.tIn, oz + dz * s.tIn, -dx, -dy, -dz, kind, 0.7);
      if (s.tOut < end) this.effects.spawnImpact(ox + dx * s.tOut, oy + dy * s.tOut, oz + dz * s.tOut, dx, dy, dz, kind, 0.7);
    }
  }

  /** Put the camera where the player stands. */
  private lookOut(): void {
    const { pos, eye } = this.body;
    this.camera.position.set(pos.x, pos.y + eye, pos.z);
    this.camera.rotation.y = this.baseYaw;
    this.camera.updateMatrixWorld();
  }

  /** Compile what is left, volumetric smoke and blasts above all, so that the first
   *  grenade never stalls on it. Nearly everything has been done by now. */
  private warmUp(): void {
    try {
      const restoreGrenades = this.grenades.prepareShaderWarmup();
      this.renderer.compile(this.scene, this.camera);
      this.renderer.compile(this.viewmodel.scene, this.viewmodel.camera);
      restoreGrenades();
    } catch {
      /* software WebGL or context loss fallback */
    }
  }

  /* ------------------------------------------------------------- setup */
  private resetWeapons(): void {
    this.weapons = {};
    for (const id of WEAPON_ORDER) {
      this.weapons[id] = { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve };
    }
    this.unlockedWeapons.clear();
    this.unlockedWeapons.add(this.settings.startWeapon);
    this.weaponId = this.settings.startWeapon;
    this.lastWeapon = this.weaponId === 4 ? 1 : 4;
    this.gun = this.weaponId;
    this.otherGun = this.lastWeapon;
    this.mag = this.weapons[this.weaponId].mag;
    this.silenced = false;
  }

  /** Fisher–Yates shuffle of `0..n-1` so round-start spawns never overlap. */
  private shuffleIndices(n: number, skipIndex = -1): number[] {
    const out: number[] = [];
    for (let i = 0; i < n; i++) if (i !== skipIndex) out.push(i);
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = out[i];
      out[i] = out[j];
      out[j] = t;
    }
    return out;
  }

  /**
   * Pick the safest unoccupied spawn from `pool`: avoids overlapping living
   * bodies and maximizes minimum distance to living enemies (prevents TDM/FFA
   * spawn-trapping).
   */
  private pickSafeSpawn(
    pool: SpawnPoint[],
    team: Team,
    excludeId: number,
  ): SpawnPoint {
    const ffa = this.settings.mode === 'FFA';
    let best = pool[0];
    let bestScore = -Infinity;

    for (let i = 0; i < pool.length; i++) {
      const s = pool[i];
      let minEnemy = 999;
      let minAny = 999;

      if (excludeId !== PLAYER_REF && this.alive) {
        const d = Math.hypot(s.x - this.body.pos.x, s.z - this.body.pos.z);
        if (d < minAny) minAny = d;
        if ((ffa || team !== 'CT') && d < minEnemy) minEnemy = d;
      }
      for (let j = 0; j < this.bots.bots.length; j++) {
        const b = this.bots.bots[j];
        if (!b.alive || b.id === excludeId) continue;
        const d = Math.hypot(s.x - b.pos.x, s.z - b.pos.z);
        if (d < minAny) minAny = d;
        if ((ffa || b.team !== team) && d < minEnemy) minEnemy = d;
      }

      // Strongly penalize occupied slots (< 1.6 m), otherwise maximize enemy separation.
      const crowdPenalty = minAny < 1.6 ? -100 : minAny < 2.8 ? -8 : 0;
      const score = minEnemy + crowdPenalty + Math.random() * 1.8;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  /** Distance and stereo pan (-1 left .. +1 right) relative to the player's ears. */
  private spatialOf(x: number, z: number): { dist: number; pan: number } {
    const ddx = x - this.body.pos.x;
    const ddz = z - this.body.pos.z;
    const dist = Math.hypot(ddx, ddz);
    if (dist < 0.25) return { dist, pan: 0 };
    const rx = Math.cos(this.baseYaw);
    const rz = -Math.sin(this.baseYaw);
    const pan = Math.max(-1, Math.min(1, (ddx * rx + ddz * rz) / dist));
    return { dist, pan };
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

  private spawnProtection(respawn: boolean): number {
    return ACTIVE_MAP.lively || (respawn && this.settings.mode === 'TDM') ? SPAWN_SHIELD_SECONDS : 0.85;
  }

  private cancelSpawnProtection(): void {
    if (!keepsSpawnShield(this.settings.mode, this.playerDeaths)) this.playerSpawnProtect = 0;
  }

  private spawnPlayer(fresh: boolean): void {
    const pool = this.settings.mode === 'FFA' ? ALL_SPAWNS : CT_SPAWNS;
    const s = fresh ? CT_SPAWNS[0] : this.pickSafeSpawn(pool, 'CT', PLAYER_REF);
    this.body = createBody(s.x, s.z, s.y);
    this.stepLift = 0;
    unstuck(this.body, SOLIDS);
    this.spawnAt.x = this.body.pos.x;
    this.spawnAt.z = this.body.pos.z;
    this.deathCard = null;
    this.watchId = -1;
    this.stopwatchOut = false;
    this.swing.cancel();
    this.weaponId = this.nextWeapon !== null && this.canUse(this.nextWeapon) ? this.nextWeapon : this.gunInHand();
    this.nextWeapon = null;
    this.mansion?.onSpawn();
    this.baseYaw = s.yaw;
    this.basePitch = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilHeat = 0;
    this.hurtPunchPitch = 0;
    this.hurtPunchRoll = 0;
    this.hurtFlashT = 0;
    this.gait.reset();
    this.prevPos.x = this.body.pos.x;
    this.prevPos.y = this.body.pos.y;
    this.prevPos.z = this.body.pos.z;
    this.prevEye = this.body.eye;
    this.health = 100;
    this.armor = 100;
    this.alive = true;
    this.deathAge = 0;
    this.respawnIn = 0;
    this.playerSpawnProtect = this.spawnProtection(!fresh);
    this.scoped = 0;
    this.pendingRescope = 0;
    this.zoomHeld = false;
    this.rmbHeld = false;
    this.fireHeld = false;
    this.shotIndex = 0;
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    if (!this.settings.allWeapons) {
      this.unlockedWeapons.clear();
      this.unlockedWeapons.add(this.settings.startWeapon);
      if (this.weaponId !== this.settings.startWeapon) {
        this.weaponId = this.settings.startWeapon;
        this.viewmodel.setWeapon(this.weaponId, this.silenced);
      }
    }
    this.viewmodel.cancelReload();
    this.resetGrenadesForSpawn();
    this.resetLookAccumulator();
  }

  private buildBots(): void {
    this.botModels.forEach((m) => {
      this.scene.remove(m.group);
      m.dispose();
    });
    this.botModels.clear();
    this.teamMarks.forEach((s) => this.scene.remove(s));
    this.teamMarks.clear();
    this.enemyMarks.forEach((s) => this.scene.remove(s));
    this.enemyMarks.clear();
    this.inView.clear();
    this.focus = null;
    this.spottedUntil.clear();
    this.bots.reset();
    this.bots.setDifficulty(this.settings);
    const forcedWeapon = this.settings.allWeapons ? undefined : this.settings.startWeapon;
    const { CT: ctCount, T: tCount } = roster(this.settings);
    const ffa = this.settings.mode === 'FFA';
    // Distinct non-overlapping spawn indices (index 0 in CT_SPAWNS is reserved for the player).
    const ffaSlots = this.shuffleIndices(ALL_SPAWNS.length, 0);
    const ctSlots = this.shuffleIndices(CT_SPAWNS.length, 0);
    const tSlots = this.shuffleIndices(T_SPAWNS.length);
    let idx = 0;

    for (let i = 0; i < ctCount; i++) {
      const s = ffa ? ALL_SPAWNS[ffaSlots[idx % ffaSlots.length]] : CT_SPAWNS[ctSlots[i % ctSlots.length]];
      const bot = createBot(idx, 'CT', s.x, s.z, s.yaw, i, forcedWeapon, s.y);
      bot.spawnProtect = 0.8;
      const model = new BotModel('CT', bot.weapon, i + 1);
      model.apply({
        x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: 0, crouch: 0, move: 0,
        phase: 0, dead: false, deathT: 0, firing: 0, weapon: bot.weapon,
      });
      this.scene.add(model.group);
      this.botModels.set(bot.id, model);
      this.bots.bots.push(bot);
      idx++;
    }
    for (let i = 0; i < tCount; i++) {
      const s = ffa ? ALL_SPAWNS[ffaSlots[idx % ffaSlots.length]] : T_SPAWNS[tSlots[i % tSlots.length]];
      const bot = createBot(idx, 'T', s.x, s.z, s.yaw, i, forcedWeapon, s.y);
      bot.spawnProtect = 0.8;
      const model = new BotModel('T', bot.weapon, i);
      model.apply({
        x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: 0, crouch: 0, move: 0,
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
    this.sound.setMusicVolume(this.settings.music);
    this.sound.setMuted(this.settings.muted);
  }

  /* ------------------------------------------------------------- input */
  private setupInput(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  private onWindowBlur = (): void => {
    this.keys.clear();
    this.fireHeld = false;
    this.rmbHeld = false;
    this.zoomHeld = false;
    this.jumpQueued = false;
    this.clearTouchState();
    this.resetLookAccumulator();
    if (!this.paused && !this.matchOver) this.pause();
  };

  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      e.preventDefault();
      return;
    }
    if (this.paused) return;
    if (this.temporal?.selecting && e.code === 'Escape') return this.cancelDial();
    if (e.code === 'Escape') {
      this.pause();
      return;
    }
    // Prevent browser default shortcuts (Alt menu focus, Space scroll, Ctrl+A/S/D/R/1..8)
    // whenever gameplay owns keyboard focus, including while waiting to respawn.
    if (!e.metaKey && (BOUND_GAME_CODES.has(e.code) || e.ctrlKey || e.altKey)) {
      e.preventDefault();
    }
    if (this.finaleWinner) return;
    this.keys.add(e.code);
    if (e.repeat) return;
    if (!this.alive) {
      if (e.code.startsWith('Digit')) this.pickNextWeapon(Number(e.code.slice(5)) as WeaponId);
      else if (e.code === 'Space' || e.code === 'KeyQ') this.watchNext();
      return;
    }
    if (e.code === 'KeyE') return this.useThing();
    if (this.temporal?.selecting) {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') this.turnDial(e.code === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (this.driving()) {
      if (e.code === 'KeyV') this.toggleCarView();
      return;
    }
    if (e.code === 'KeyF') this.kickOrStopwatch();
    if (e.code === 'Space') {
      this.jumpQueued = true;
    }
    if (e.code === 'KeyR') this.startReload();
    if (e.code === 'KeyQ') this.toggleKnife();
    if (e.code === 'KeyV') this.toggleSilencer();
    if (e.code === 'KeyX' || e.code === 'Digit0') this.switchWeapon(KNIFE);
    if (e.code === 'KeyG') this.cycleGrenade();
    if (e.code === 'KeyB') this.equipGrenade('fire');
    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= 6) this.switchWeapon(n as WeaponId);
      else if (n === 7) this.equipGrenade('he');
      else if (n === 8) this.equipGrenade('flash');
      else if (n === 9) this.equipGrenade('smoke');
    }
  };

  /** Number keys while waiting to respawn: the gun to come back with. */
  pickNextWeapon(id: WeaponId): void {
    if (this.alive || !this.deathCard || this.respawnIn > RESPAWN_TIME - PICK_AFTER) return;
    if (id >= 1 && id <= 6 && this.canUse(id)) this.nextWeapon = id;
  }

  /** Elimination: follow the next teammate still standing. */
  watchNext(): void {
    if (this.alive || !this.isRoundMode()) return;
    const mates = this.bots.bots.filter((b) => b.alive && b.team === 'CT');
    if (mates.length === 0) {
      this.watchId = -1;
      return;
    }
    const i = mates.findIndex((b) => b.id === this.watchId);
    this.watchId = mates[(i + 1) % mates.length].id;
  }

  private temporal: Temporal | null = null;
  private consoleRig?: TemporalConsole;

  private resetTemporal(): void {
    if (this.temporal?.selecting) this.viewmodel.acts.stop();
    this.temporal = this.bomb && this.settings.timeMachine ? new Temporal(this.settings.mode === 'FFA') : null;
    this.consoleRig?.dispose();
    this.consoleRig = this.temporal ? new TemporalConsole(this.scene) : undefined;
    for (const b of this.bots.bots) {
      b.operating = false;
      b.handling = b.timeSpeed = 1;
    }
  }

  private get powered() {
    return !!this.temporal && this.combatLive && (!this.settings.nuclearEvent || this.bomb?.phase === 'frozen');
  }

  private get atDial() {
    return (
      !!this.temporal &&
      this.alive &&
      this.combatLive &&
      !this.driving() &&
      !this.body.climb &&
      inReach(this.body.pos, this.baseYaw)
    );
  }

  cancelDial(): void {
    if (!this.temporal?.selecting) return;
    this.temporal.cancel();
    this.viewmodel.acts.releaseDial();
  }

  turnDial(step: -1 | 1): void {
    if (!this.temporal?.selecting || this.paused) return;
    this.temporal.choose(step);
    this.sound.clockTick(0.45);
  }

  private useDial(t: Temporal): void {
    if (!this.powered || this.reloadTimer > 0 || this.grenadeThrowing) return;
    if (this.activeGrenade) this.switchWeapon(this.weaponId);
    if (t.selecting) {
      if (t.engage('CT')) {
        this.viewmodel.acts.releaseDial();
        this.sound.chime(0, 0);
      }
    } else if (t.begin(PLAYER_REF)) {
      this.scoped = this.pendingRescope = 0;
      this.fireHeld = this.zoomHeld = this.rmbHeld = false;
      this.viewmodel.acts.start('dial', {
        at: (out) => {
          if (this.consoleRig) out.copy(this.consoleRig.hand);
        },
      });
      this.sound.clockTick(0.5);
    }
  }

  private stepTemporal(t: Temporal, dt: number): void {
    if (
      t.selecting &&
      (!this.atDial ||
        t.elapsed >= 9 ||
        this.touchMoveActive ||
        this.jumpQueued ||
        ['KeyW', 'KeyA', 'KeyS', 'KeyD'].some((k) => this.keys.has(k)))
    )
      this.cancelDial();
    if (!this.powered) return;
    const started = t.tick(dt);
    if (started) this.sound.clockTick(1);
    else if (t.remaining > 0 && t.remaining <= dt) this.sound.clockTick(0.38);
    const player = this.body;
    if (!this.alive || this.driving() || player.climb || this.mansion!.reactive.zip >= 0)
      t.history.delete(PLAYER_REF);
    else {
      if (t.sampling && t.effect !== 2)
        t.record(PLAYER_REF, {
          ...player.pos,
          yaw: this.baseYaw,
          pitch: this.basePitch,
          health: this.health,
          crouch: player.crouching ? 1 : 0,
          phase: this.playerPhase,
          speed: horizSpeed(player.vel),
          weapon: this.weaponId,
        });
      if (started && t.effect === 2 && t.friendly(PLAYER_REF, 'CT'))
        this.health = t.restored(PLAYER_REF, this.health);
    }

    // Send one idle patrol per side. Combat and evacuation retain priority.
    if (t.ready && t.seekIn <= 0) {
      t.seekIn = 3;
      for (const side of ['CT', 'T'] as const) {
        const b = this.bots.bots.find((b) => b.team === side && b.alive && !b.hasTarget && b.state === 'PATROL');
        if (b) this.bots.sendTo(b, 0, 0, -9.6);
      }
    }
    for (const b of this.bots.bots) {
      b.timeSpeed = t.speed(b.id, b.team);
      b.handling = t.handling(b.id, b.team);
      const eligible = b.alive && !b.hasTarget && b.blindedT <= 0 && b.reloadT <= 0 && inReach(b.pos);
      if (t.operator === b.id && !eligible) t.cancel();
      if (eligible && t.ready && t.begin(b.id)) {
        const close = this.bots.bots.some(
          (o) => o.alive && o.team !== b.team && Math.hypot(o.pos.x - b.pos.x, o.pos.z - b.pos.z) < 9,
        );
        const choice =
          t.restored(b.id, b.health) > b.health
            ? 2
            : close
              ? 4
              : b.mag < WEAPONS[b.weapon].mag / 2
                ? 1
                : b.id % 2
                  ? 3
                  : 0;
        if (choice !== t.last) t.index = choice;
      }
      if (t.operator === b.id && t.elapsed >= 2 && t.engage(b.team)) this.sound.chime(0, 0);
      b.operating = t.operator === b.id;
      if (!b.alive) {
        t.history.delete(b.id);
        continue;
      }
      if (t.sampling && t.effect !== 2)
        t.record(b.id, {
          ...b.pos,
          yaw: b.yaw,
          pitch: b.pitch,
          health: b.health,
          crouch: b.crouch,
          phase: b.phase,
          speed: horizSpeed(b.vel),
          weapon: b.weapon,
        });
      if (started && t.effect === 2 && t.friendly(b.id, b.team)) b.health = t.restored(b.id, b.health);
    }
  }

  private rewindPositions(t: Temporal): void {
    const seconds = Math.min(3, (0.6 - t.remaining + FIXED_DT) * 5);
    const rewind = (id: number, pos: { x: number; y: number; z: number }, height: number) => {
      const p = t.past(id, seconds);
      if (
        !p ||
        !bodyFree(
          solidsNear(SOLIDS, p.x, p.z),
          p.x,
          p.y + 0.02,
          p.z,
          id === PLAYER_REF ? PLAYER_RADIUS : BOT_RADIUS,
          height,
        )
      )
        return;
      pos.x = p.x;
      pos.y = p.y;
      pos.z = p.z;
    };
    if (this.alive && !t.friendly(PLAYER_REF, 'CT') && !this.driving() && !this.body.climb) {
      rewind(PLAYER_REF, this.body.pos, this.body.height);
      this.body.vel.x = this.body.vel.y = this.body.vel.z = 0;
    }
    for (const b of this.bots.bots) if (b.alive && !t.friendly(b.id, b.team)) rewind(b.id, b.pos, b.height);
  }

  private drawTemporal(dt: number): void {
    const t = this.temporal,
      rig = this.consoleRig;
    if (!rig || !t) return;
    this.viewmodel.acts.dialAngle = rig.update(t, this.powered, dt, this.bomb?.phase === 'siren');
    if (!this.powered || t.effect !== 3 || this.replay) return;
    const dim = t.friendly(PLAYER_REF, 'CT');
    const self = t.past(PLAYER_REF, 2);
    if (this.alive && self && Math.hypot(self.x - this.body.pos.x, self.z - this.body.pos.z) > 0.8)
      rig.echo(t, PLAYER_REF, 'CT', dt, dim);
    for (const b of this.bots.bots) if (b.alive) rig.echo(t, b.id, b.team, dt, dim);
  }

  useThing(): void {
    if (this.paused || !this.alive || this.body.climb || this.finaleWinner || !this.mansion) return;
    if (this.grenadeFuse !== null) return;
    if (this.atDial && this.temporal) return this.useDial(this.temporal);
    const was = this.driving();
    this.mansion.use();
    // Out of the car is a new place, not a very fast walk.
    if (was && !this.driving()) Object.assign(this.prevPos, this.body.pos);
    if (was || !this.driving()) return;
    // Both hands on the wheel from here.
    this.scoped = 0;
    this.pendingRescope = 0;
    this.zoomHeld = this.rmbHeld = this.fireHeld = false;
    this.grenadePriming = false;
    this.grenadePrimeT = 0;
    this.reloadTimer = 0;
    this.viewmodel.cancelReload();
    this.viewmodel.acts.stop();
    this.lookIdle = 9;
  }

  driving(): boolean {
    return !!this.mansion?.vehicles.driving;
  }

  /** Over the roof, or out through the windscreen. */
  toggleCarView(): void {
    const v = this.mansion?.vehicles;
    if (v?.driving) v.inside = !v.inside;
  }

  /** At a shut door this kicks it in; anywhere else it swaps to the Stopwatch and back. */
  kickOrStopwatch(): void {
    if (this.paused || !this.alive || !this.mansion || this.driving() || this.body.climb) return;
    if (this.mansion.reactive.prompt() === 'door') {
      this.mansion.reactive.use(true);
      return;
    }
    this.toggleStopwatch();
  }

  toggleStopwatch(): void {
    if (this.stopwatchOut) this.switchWeapon(this.weaponId);
    else if (this.mansion?.stopwatch.heldByPlayer && !this.grenadeThrowing) this.drawStopwatch();
  }

  private drawStopwatch(): void {
    if (this.grenadeFuse !== null || this.grenadeThrowing) return;
    this.activeGrenade = null;
    this.grenadePriming = false;
    this.grenadePrimeT = 0;
    this.scoped = 0;
    this.pendingRescope = 0;
    this.zoomHeld = false;
    this.fireHeld = false;
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.viewmodel.cancelReload();
    this.stopwatchOut = true;
    this.fireCooldown = 0.25;
    this.viewmodel.setStopwatch();
    this.sound.weaponDraw();
    this.sound.clockTick(1);
  }

  /** Hands full or head under water: no shooting, no throwing. */
  private handsBusy(): boolean {
    return (
      !!this.temporal?.selecting ||
      this.body.climb !== null ||
      (this.mansion !== null && (this.mansion.underwater || this.mansion.reactive.zip >= 0 || this.driving()))
    );
  }

  private fireBolt(): void {
    const s = this.mansion?.stopwatch;
    if (!s || !this.combatLive || this.fireCooldown > 0 || this.handsBusy()) return;
    this.fireCooldown = 0.22;
    if (s.bolts <= 0 || this.muzzleJammed()) {
      this.sound.empty();
      return;
    }
    const cp = Math.cos(this.basePitch);
    const dx = -Math.sin(this.baseYaw) * cp;
    const dy = Math.sin(this.basePitch);
    const dz = -Math.cos(this.baseYaw) * cp;
    const p = this.body.pos;
    if (!s.fire(PLAYER_REF, p.x + dx * 0.3, p.y + this.body.eye + dy * 0.3, p.z + dz * 0.3, dx, dy, dz)) return;
    this.cancelSpawnProtection();
    this.viewmodel.trigger(false, true);
    this.vibrate(12);
  }

  private releaseBolts(): void {
    const s = this.mansion?.stopwatch;
    if (!s || !this.combatLive) return;
    if (s.release(PLAYER_REF) > 0) this.vibrate(26);
    else this.sound.empty();
    if (!s.heldByPlayer) this.switchWeapon(this.weaponId);
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.paused) return;
    if (document.pointerLockElement !== this.canvas) {
      this.requestLock();
      return;
    }
    if (this.temporal?.selecting) return;
    if (!this.alive && !this.finaleWinner) this.watchNext();
    if (!this.alive || this.finaleWinner) return;
    if (this.stopwatchOut) {
      if (e.button === 0) this.fireBolt();
      else if (e.button === 2) this.releaseBolts();
      return;
    }
    if (e.button === 0) {
      if (this.activeGrenade) {
        this.startGrenadePrime('over');
      } else {
        this.fireHeld = true;
        this.tryFire();
      }
    } else if (e.button === 2) {
      this.rmbHeld = true;
      if (this.activeGrenade) {
        this.startGrenadePrime('under');
      } else {
        this.zoomHeld = true;
        this.toggleZoom();
      }
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    // Always release held buttons even if the game paused mid-hold so fire/ADS never stick.
    if (e.button === 0) {
      this.fireHeld = false;
      if (!this.paused && this.activeGrenade && this.grenadePriming && this.grenadePrimeMode === 'over') {
        this.releaseGrenadeThrow();
      }
    }
    if (e.button === 2) {
      this.rmbHeld = false;
      if (this.paused) {
        this.zoomHeld = false;
        return;
      }
      if (this.activeGrenade && this.grenadePriming && this.grenadePrimeMode === 'under') {
        this.zoomHeld = false;
        this.releaseGrenadeThrow();
      } else if (this.weaponId !== 5) {
        this.zoomHeld = false;
        this.scoped = 0;
      } else {
        /* AWP scope is a click-toggle, not a hold: keeping the intent alive after
           RMB is released is what lets the bolt cycle re-scope. */
        this.zoomHeld = this.scoped > 0;
      }
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.paused || document.pointerLockElement !== this.canvas) return;
    // Ignore Chromium pointer-lock entry spikes and absurd single-event warps.
    if (
      performance.now() - this.pointerLockAt < 40 ||
      Math.abs(e.movementX) > MAX_MOUSE_DELTA ||
      Math.abs(e.movementY) > MAX_MOUSE_DELTA
    ) {
      return;
    }
    this.mouseDx += e.movementX;
    this.mouseDy += e.movementY;
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.paused) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) < 4) return;
    const now = performance.now();
    if (now - this.lastWheelAt < WHEEL_DEBOUNCE_MS) return;
    this.lastWheelAt = now;
    if (this.temporal?.selecting) return this.turnDial(e.deltaY > 0 ? 1 : -1);
    if (this.weaponId === KNIFE) {
      this.switchWeapon(this.gunInHand());
      return;
    }
    // The wheel is for guns. The knife has its own key.
    const order: WeaponId[] = WEAPON_ORDER.filter((id) => id !== KNIFE && this.canUse(id));
    if (order.length <= 1) return;
    const i = Math.max(0, order.indexOf(this.weaponId));
    const next = order[(i + (e.deltaY > 0 ? 1 : order.length - 1)) % order.length];
    this.switchWeapon(next);
  };

  private onVisibility = (): void => {
    if (document.hidden && !this.paused) this.pause();
  };

  private onPointerLockChange = (): void => {
    if (document.pointerLockElement === this.canvas) {
      this.pointerLockAt = performance.now();
      this.resetLookAccumulator();
      return;
    }
    // Touch play never acquires pointer lock, so losing it is not a pause signal.
    if (this.touchMode) return;
    if (!this.paused && !this.matchOver) {
      this.pause();
    }
  };

  /* ---------------------------------------------------------- weapons */
  private canUse(id: WeaponId): boolean {
    return id === KNIFE || this.settings.allWeapons || this.unlockedWeapons.has(id);
  }

  /** The gun you carry; with the knife out, the one you put away for it. */
  private gunInHand(): WeaponId {
    if (this.weaponId !== KNIFE) return this.weaponId;
    return this.lastWeapon !== KNIFE && this.canUse(this.lastWeapon) ? this.lastWeapon : this.settings.startWeapon;
  }

  private switchWeapon(id: WeaponId): void {
    if (
      this.temporal?.selecting ||
      !this.alive ||
      this.grenadeFuse !== null ||
      this.grenadeThrowing ||
      this.silly === 'stopwatch'
    )
      return;
    const leavingGrenade = this.activeGrenade !== null || this.stopwatchOut;
    if (this.stopwatchOut && !this.canUse(id)) return;
    this.stopwatchOut = false;
    if (!leavingGrenade && id === this.weaponId) return;
    if (!this.canUse(id)) return;
    if (leavingGrenade) {
      this.activeGrenade = null;
      this.grenadePriming = false;
      this.grenadePrimeT = 0;
      this.grenadeThrowing = false;
      this.grenadeThrowT = 0;
      this.grenadeLaunched = false;
    } else {
      this.keepShell();
    }
    if (id !== this.weaponId) this.lastWeapon = this.weaponId;
    if (id !== KNIFE && id !== this.gun) {
      this.otherGun = this.gun;
      this.gun = id;
    }
    this.weaponId = id;
    this.swing.cancel();
    this.scoped = 0;
    this.pendingRescope = 0;
    this.zoomHeld = false;
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.viewmodel.cancelReload();
    this.fireCooldown =
      Math.max(0.22, WEAPONS[id].drawTime * 0.55) / (this.temporal?.handling(PLAYER_REF, 'CT') ?? 1);
    this.shotIndex = 0;
    this.recoilHeat = 0;
    this.viewmodel.setWeapon(id, this.silenced);
    if (id === KNIFE) this.sound.knifeDraw();
    else this.sound.weaponDraw();
  }

  /** The knife, whatever you are holding. Again, and your gun is back. */
  private toggleKnife(): void {
    const out = this.weaponId === KNIFE && !this.activeGrenade && !this.stopwatchOut;
    this.switchWeapon(out ? this.gunInHand() : KNIFE);
  }

  /** The gun you used before this one. */
  private spareGun(): WeaponId | null {
    const held = this.gunInHand();
    for (const id of [this.otherGun, this.gun, 4, 1] as WeaponId[]) if (id !== held && id !== KNIFE && this.canUse(id)) return id;
    return null;
  }

  /* ---------------------------------------------------------- grenades */

  private resetGrenadesForSpawn(): void {
    this.grenadeFuse = null;
    this.grenadeCounts.he = GRENADE_START_COUNT;
    this.grenadeCounts.flash = GRENADE_START_COUNT;
    this.grenadeCounts.smoke = GRENADE_START_COUNT;
    this.grenadeCounts.fire = GRENADE_START_COUNT;
    this.activeGrenade = null;
    this.grenadePriming = false;
    this.grenadePrimeT = 0;
    this.grenadeThrowing = false;
    this.grenadeThrowT = 0;
    this.grenadeLaunched = false;
    this.grenadePickupKind = null;
    this.grenadePickupT = 0;
    this.flashedCount = 0;
    this.flashedConfirmT = 0;
    this.clearPlayerFlash();
    this.viewmodel.setWeapon(this.weaponId, this.silenced);
  }

  private clearPlayerFlash(): void {
    this.flashAge = 0;
    this.flashDur = 0;
    this.flashPeak = 0;
    this.flashCapturePending = false;
    this.flashDriftX = 0;
    this.flashDriftY = 0;
    this.flashSwayRoll = 0;
    this.flashSwayPitch = 0;
    this.screenFx.flashWhite = 0;
    this.screenFx.flashAfterimage = 0;
    this.screenFx.flashBlur = 0;
    this.screenFx.flashDriftX = 0;
    this.screenFx.flashDriftY = 0;
    this.screenFx.smokeVeil = 0;
    this.screenFx.burn = 0;
    this.sound.clearFlashStun();
    this.emitScreenFx();
  }

  /** Equip a specific grenade (`'he' | 'flash' | 'smoke' | 'fire'`) if the player carries >= 1. */
  equipGrenade(kind: GrenadeKind): boolean {
    if (
      this.temporal?.selecting ||
      !this.alive ||
      this.grenadeFuse !== null ||
      this.grenadeThrowing ||
      this.silly === 'stopwatch'
    )
      return false;
    if (this.grenadeCounts[kind] <= 0) return false;
    if (this.activeGrenade === kind) return true;
    this.keepShell();
    this.stopwatchOut = false;
    this.activeGrenade = kind;
    this.grenadePriming = false;
    this.grenadePrimeT = 0;
    this.grenadeThrowing = false;
    this.grenadeThrowT = 0;
    this.grenadeLaunched = false;
    this.scoped = 0;
    this.pendingRescope = 0;
    this.zoomHeld = false;
    this.boltTimer = 0;
    this.reloadTimer = 0;
    this.fireHeld = false;
    this.viewmodel.cancelReload();
    this.viewmodel.setGrenade(kind);
    this.sound.weaponDraw();
    return true;
  }

  /** `G` / mobile `NADE` quick-cycle through available grenades (`he -> flash -> smoke -> fire`). */
  cycleGrenade(): void {
    if (!this.alive || this.grenadeThrowing) return;
    const order: GrenadeKind[] = ['he', 'flash', 'smoke', 'fire'];
    const startIdx = this.activeGrenade ? (order.indexOf(this.activeGrenade) + 1) % order.length : 0;
    for (let step = 0; step < order.length; step++) {
      const k = order[(startIdx + step) % order.length];
      if (this.grenadeCounts[k] > 0) {
        if (this.activeGrenade === k) {
          // Pressing G when only one grenade type remains toggles smoothly back to your gun
          this.switchWeapon(this.weaponId);
        } else {
          this.equipGrenade(k);
        }
        return;
      }
    }
    this.sound.empty();
  }

  cancelGrenade(): void {
    if (this.paused || !this.alive || !this.grenadePriming) return;
    this.grenadePriming = false;
    this.grenadePrimeT = 0;
    this.grenadeFuse = null;
    this.vibrate(8);
  }

  private startGrenadePrime(mode: 'over' | 'under'): void {
    if (this.grenadePriming && mode !== this.grenadePrimeMode) {
      this.cancelGrenade();
      return;
    }
    if (!this.alive || !this.activeGrenade || this.grenadeThrowing || this.grenadePriming) return;
    if (!this.combatLive || this.handsBusy()) return;
    if (this.grenadeCounts[this.activeGrenade] <= 0) return;
    this.grenadePriming = true;
    this.grenadePrimeMode = mode;
    this.grenadePrimeT = 0;
    if (this.activeGrenade === 'fire') this.sound.lightRag();
    else this.sound.pinPull();
    this.vibrate(10);
  }

  private releaseGrenadeThrow(): void {
    if (!this.alive || !this.combatLive || !this.activeGrenade || !this.grenadePriming || this.grenadeThrowing) return;
    this.grenadePriming = false;
    this.grenadeThrowing = true;
    this.grenadeThrowT = 0;
    this.grenadeLaunched = false;
    // A quick tap skips the rest of the pin animation.
    this.grenadeFuse ??= GRENADE_FUSES[this.activeGrenade];
    if (this.activeGrenade === 'fire') this.sound.bottleThrow(this.grenadePrimeMode === 'under');
    else this.sound.grenadeThrow(this.grenadePrimeMode === 'under');
    this.vibrate(14);
  }

  private stepHeldGrenade(dt: number): void {
    const kind = this.activeGrenade;
    if (!kind) return;
    if (this.grenadePriming) {
      const armedAt = kind === 'fire' ? BOTTLE_RAG_LIT : GRENADE_PIN_PULLED;
      const untilArmed = (armedAt - this.grenadePrimeT) * GRENADE_PIN_TIME;
      this.grenadePrimeT = Math.min(1, this.grenadePrimeT + dt / GRENADE_PIN_TIME);
      if (this.grenadeFuse === null && this.grenadePrimeT >= armedAt) {
        this.grenadeFuse = GRENADE_FUSES[kind] + untilArmed;
      }
    }
    // The fuse keeps running through the wind-up, until the projectile leaves the hand.
    if (this.grenadeFuse !== null) {
      this.grenadeFuse -= dt;
      if (this.grenadeFuse <= 0) {
        this.resolveHeldGrenade('expire');
        return;
      }
    }
    if (!this.grenadeThrowing) return;
    this.grenadeThrowT += dt;
    if (!this.grenadeLaunched && this.grenadeThrowT >= GRENADE_LAUNCH_TIME) {
      this.grenadeLaunched = true;
      this.resolveHeldGrenade('throw');
    }
    if (this.grenadeThrowT >= GRENADE_THROW_TIME) this.finishGrenade();
  }

  private finishGrenade(): void {
    this.grenadePriming = false;
    this.grenadePrimeT = 0;
    this.grenadeThrowing = false;
    this.grenadeThrowT = 0;
    this.grenadeLaunched = false;
    this.activeGrenade = null;
    this.viewmodel.setWeapon(this.weaponId, this.silenced);
    this.fireCooldown = 0.16;
  }

  private resolveHeldGrenade(action: 'throw' | 'expire' | 'drop'): void {
    const kind = this.activeGrenade;
    const fuse = this.grenadeFuse;
    if (!kind || fuse === null) return;
    // Clear before damage callbacks so a lethal self-hit cannot drop a second grenade.
    this.grenadeFuse = null;
    this.grenadeCounts[kind]--;
    this.cancelSpawnProtection();

    const under = this.grenadePrimeMode === 'under';
    const cp = Math.cos(this.basePitch);
    const fx = -Math.sin(this.baseYaw) * cp;
    const fy = Math.sin(this.basePitch);
    const fz = -Math.cos(this.baseYaw) * cp;
    const rx = Math.cos(this.baseYaw);
    const rz = -Math.sin(this.baseYaw);

    const eyeX = this.body.pos.x;
    const eyeY = this.body.pos.y + this.body.eye;
    const eyeZ = this.body.pos.z;
    const wantX = eyeX + fx * 0.36 + rx * 0.12;
    const wantY = Math.min(CEILING_Y - 0.16, eyeY - 0.08 + fy * 0.25);
    const wantZ = eyeZ + fz * 0.36 + rz * 0.12;
    const sdX = wantX - eyeX;
    const sdY = wantY - eyeY;
    const sdZ = wantZ - eyeZ;
    const sLen = Math.hypot(sdX, sdY, sdZ) || 1;
    const sHit = raycastSolids(eyeX, eyeY, eyeZ, sdX / sLen, sdY / sLen, sdZ / sLen, sLen, SOLIDS, this.scratchNormal);
    const pull = sHit.surface === 'solid' ? Math.max(0.06, sHit.t - 0.1) / sLen : 1;
    const ox = eyeX + sdX * pull;
    const oy = eyeY + sdY * pull;
    const oz = eyeZ + sdZ * pull;

    if (action === 'expire') {
      this.finishGrenade();
      this.grenades.detonate(kind, ox, oy, oz, true);
      return;
    }
    if (action === 'drop') {
      this.grenades.spawnThrow(kind, ox, oy, oz, 0, 0, 0, rx, rz, true, undefined, fuse);
      return;
    }
    const baseSpd = under ? GRENADE_THROW_SPEED_UNDER : GRENADE_THROW_SPEED_OVER;
    const loft = under ? 2.15 : 2.95;
    const vx = fx * baseSpd + this.body.vel.x * 0.38;
    const vy = fy * baseSpd + loft + Math.max(0, this.body.vel.y * 0.25);
    const vz = fz * baseSpd + this.body.vel.z * 0.38;

    this.grenades.spawnThrow(kind, ox, oy, oz, vx, vy, vz, rx, rz, true, undefined, fuse);
  }

  private hasClearPath(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): boolean {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.08) return true;
    const hit = raycastSolids(x1, y1, z1, dx / dist, dy / dist, dz / dist, dist, SOLIDS, this.scratchNormal);
    return hit.t >= dist - 0.14;
  }

  /** M67 HE Frag detonation: audio, 2-layer wall & brazier destruction, camera shock, & LOS blast damage. */
  private handleHeDetonate(x: number, y: number, z: number, ownerIsPlayer: boolean, strength = 1, owner?: number): void {
    const by = Math.max(0.2, y);
    const sp = this.spatialOf(x, z);
    this.sound.heExplode(sp.dist, sp.pan);
    const surface = deepSurface(x, y, z);
    const reach = surface === undefined ? HE_BLAST_RADIUS : HE_WATER_RADIUS;
    const inner = HE_INNER_RADIUS * (reach / HE_BLAST_RADIUS);
    if (surface !== undefined) {
      this.sound.plunge(true, sp.dist, sp.pan);
      this.mansion?.visuals.splash(x, surface, z);
    }
    const thrower = owner === undefined ? undefined : this.botById(owner);
    const ownerId = ownerIsPlayer ? PLAYER_REF : (thrower?.id ?? BLAST_REF);
    const ownerName = ownerIsPlayer ? 'YOU' : (thrower?.name ?? 'HE');
    const ownerTeam: Team = ownerIsPlayer ? 'CT' : (thrower?.team ?? 'T');
    const sides = this.settings.mode !== 'FFA';
    this.bots.alertBots(x, z, this.world, undefined, 1.4, y);

    // Physical arena destruction synergy: blast outer sandstone veneer & knock off wall braziers!
    const brokenWalls = this.staticScene.blastWalls(x, by + 0.35, z, HE_WALL_BLAST_RADIUS);
    if (brokenWalls > 0) this.sound.stoneBreak(sp.dist, sp.pan);
    const knockedBraziers = this.staticScene.blastBraziers(x, by + 0.35, z, HE_BRAZIER_BLAST_RADIUS);
    if (knockedBraziers > 0) this.sound.brazierDestroy(sp.dist, sp.pan);
    /* Floor weapons ride the blast as well — rifles skid and tumble away from the frag. */
    this.staticScene.blastPickups(x, by + 0.35, z, HE_PICKUP_BLAST_RADIUS);

    // Camera blast shockwave punch scaled by proximity
    const pDist = Math.hypot(this.body.pos.x - x, this.body.pos.y + 0.9 - by, this.body.pos.z - z);
    if (pDist < 20 && this.alive) {
      const k = Math.pow(1 - pDist / 20, 1.6);
      this.shake(k * 0.35);
      this.hurtPunchPitch += k * 0.095;
      this.hurtPunchRoll += (Math.random() < 0.5 ? -1 : 1) * k * 0.075;
      this.vibrate(Math.round(18 + k * 42));
    }

    const blastFalloff = (dist: number): number => {
      if (dist >= reach) return 0;
      if (dist <= inner) return HE_MAX_DAMAGE * strength;
      const frac = 1 - (dist - inner) / (reach - inner);
      return HE_MAX_DAMAGE * strength * Math.pow(frac, 1.3);
    };

    // Player self-damage / blast damage (LOS checked against SOLIDS cover)
    if (this.alive && pDist < reach && !(sides && thrower?.team === 'CT')) {
      const chestY = this.body.pos.y + this.body.height * 0.58;
      if (this.hasClearPath(x, by + 0.22, z, this.body.pos.x, chestY, this.body.pos.z)) {
        const dmg = blastFalloff(pDist);
        if (dmg >= 2) {
          this.damagePlayer(
            dmg,
            false,
            false,
            1,
            ownerName,
            ownerTeam,
            ownerId,
            x,
            z,
            'HE',
            0.55,
          );
        }
      }
    }

    // Bots blast damage (respects TDM/FFA rules, LOS checked, feeds killfeed as 'HE')
    let hitEnemy = false;
    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (!b.alive) continue;
      if (sides && (ownerIsPlayer ? b.team === 'CT' : thrower !== undefined && thrower !== b && b.team === thrower.team)) continue;
      const d = Math.hypot(b.pos.x - x, b.pos.y + b.height * 0.55 - by, b.pos.z - z);
      if (d >= reach) continue;
      if (!this.hasClearPath(x, by + 0.22, z, b.pos.x, b.pos.y + b.height * 0.58, b.pos.z)) continue;
      const dmg = blastFalloff(d);
      if (dmg < 2) continue;
      const applied = this.damageBot(
        b,
        dmg,
        false,
        false,
        1,
        ownerName,
        ownerTeam,
        ownerId,
        ownerIsPlayer,
        x,
        z,
        'HE',
        0.55,
      );
      if (applied) hitEnemy = true;

      /* A frag kill throws the body. The impulse rides the same falloff that
         dealt the damage, so a point-blank blast launches the corpse clear and
         a fringe blast only staggers it. */
      if (!b.alive) {
        const f = Math.max(0, Math.min(1, dmg / HE_MAX_DAMAGE));
        const speed = 4.2 + f * 7.4;
        const dx = b.pos.x - x;
        const dz = b.pos.z - z;
        const dl = Math.hypot(dx, dz) || 1;
        b.deathKickX = (dx / dl) * speed;
        b.deathKickZ = (dz / dl) * speed;
        b.deathKickY = 2.2 + f * 4.2;
      }
    }
    if (hitEnemy && ownerIsPlayer) {
      this.hitmarkerT = 0.28;
      this.sound.hit();
    }

    /* Corpses already on the floor ride the shockwave too — otherwise a body
       that died to the first frag lies there untouched by the second. Same
       line-of-sight rule as the damage pass, so a wall still shields a body. */
    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (b.alive) continue;
      const model = this.botModels.get(b.id);
      if (!model) continue;
      const hasRag = model.getCorpseCenter(this.corpsePosScratch);
      const cx = hasRag ? this.corpsePosScratch.x : b.pos.x;
      const cy = hasRag ? Math.max(0.35, this.corpsePosScratch.y) : b.pos.y + 0.45;
      const cz = hasRag ? this.corpsePosScratch.z : b.pos.z;
      if (!this.hasClearPath(x, by + 0.3, z, cx, cy, cz)) continue;
      model.blastKick(x, by + 0.3, z, HE_BLAST_RADIUS, 8.2);
    }
    // Last, so whatever it sets off comes after its own damage.
    this.mansion?.onBlast(x, by + 0.3, z, ownerId);
  }

  /** M84 Stun / Flashbang detonation: LOS + angle stun for player (retinal burn-in + tinnitus) & bots! */
  private handleFlashDetonate(x: number, y: number, z: number, ownerIsPlayer: boolean): void {
    const fy = Math.max(0.18, y);
    const sp = this.spatialOf(x, z);
    this.sound.flashBang(sp.dist, sp.pan);
    this.bots.alertBots(x, z, this.world, undefined, 1.2, y);
    // With open sky overhead the light has nowhere to bounce: 30% shorter.
    const sky = ACTIVE_MAP.outdoor && openSky(x, fy, z) ? 0.7 : 1;

    // 1. Player flash calculation (fair LOS + look-angle scaling!)
    if (this.alive) {
      const px = this.body.pos.x;
      const py = this.body.pos.y + this.body.eye;
      const pz = this.body.pos.z;
      const dx = x - px;
      const dy = fy + 0.16 - py;
      const dz = z - pz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < FLASH_MAX_RANGE && this.hasClearPath(px, py, pz, x, fy + 0.16, z)) {
        const cp = Math.cos(this.basePitch);
        const fwx = -Math.sin(this.baseYaw) * cp;
        const fwy = Math.sin(this.basePitch);
        const fwz = -Math.cos(this.baseYaw) * cp;
        const inv = 1 / Math.max(0.01, dist);
        const dot = (dx * fwx + dy * fwy + dz * fwz) * inv;
        const distFactor = Math.max(0.32, 1 - Math.pow(dist / FLASH_MAX_RANGE, 1.35) * 0.62);

        // Facing directly -> full burn-in; peripheral -> glare; turned 180° away -> brief close bounce glare only!
        let strength: number;
        let dur: number;
        if (dot > 0.35) {
          strength = Math.min(1, distFactor);
          dur = Math.max(1.35, FLASH_FULL_DURATION * strength);
        } else if (dot > -0.15) {
          const angleMult = 0.48 + ((dot + 0.15) / 0.5) * 0.44;
          strength = Math.min(1, distFactor * angleMult);
          dur = Math.max(0.75, FLASH_FULL_DURATION * strength);
        } else if (dist < 6.5) {
          // Turned away: subtle close-range room bounce glare, no blinding retinal snapshot
          const near = 1 - dist / 6.5;
          strength = 0.20 * near;
          dur = 0.35 + 0.35 * near;
        } else {
          strength = 0;
          dur = 0;
        }
        if (dur > 0) this.applyPlayerFlash(strength, dur * sky, dot > -0.15);
      }
    }

    // 2. Bot AI blinding (same fair LOS & look-angle math + left-hand-over-visor 3D pose!)
    let flashedEnemies = 0;
    for (let i = 0; i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      if (!b.alive) continue;
      const bx = b.pos.x;
      const by = b.pos.y + b.eye;
      const bz = b.pos.z;
      const dx = x - bx;
      const dy = fy + 0.16 - by;
      const dz = z - bz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= FLASH_MAX_RANGE) continue;
      if (!this.hasClearPath(bx, by, bz, x, fy + 0.16, z)) continue;

      const fx = -Math.sin(b.yaw);
      const fz = -Math.cos(b.yaw);
      const flat = Math.hypot(dx, dz) || 1;
      const dot = (dx / flat) * fx + (dz / flat) * fz;
      const distFactor = Math.max(0.36, 1 - Math.pow(dist / FLASH_MAX_RANGE, 1.3) * 0.58);
      let dur = 0;
      if (dot > 0.2) {
        dur = Math.max(1.35, FLASH_BOT_MAX_DURATION * distFactor);
      } else if (dot > -0.25) {
        dur = Math.max(0.75, FLASH_BOT_MAX_DURATION * distFactor * 0.66);
      } else if (dist < 6.0) {
        dur = 0.40 + 0.40 * (1 - dist / 6.0);
      }
      if (dur <= 0) continue;

      this.bots.applyFlash(b, dur * sky, x, z);
      const isEnemy = this.settings.mode === 'FFA' || b.team !== 'CT';
      if (isEnemy) flashedEnemies++;
    }

    if (ownerIsPlayer && flashedEnemies > 0) {
      this.flashedCount = flashedEnemies;
      this.flashedConfirmT = 1.75;
      this.hitmarkerT = 0.22;
      this.sound.hit();
    }
  }

  /** Trigger the 5-layer AAA player stun (retinal capture, sway, muffling + tinnitus). */
  applyPlayerFlash(strength: number, duration: number, fullBurn = true): void {
    const s = Math.max(0.08, Math.min(1, strength));
    const dur = Math.max(0.16, duration);
    // Only override active stun & audio/capture when the new flash is stronger or longer
    const rem = Math.max(0, this.flashDur - this.flashAge);
    if (dur > rem || s > this.flashPeak * 0.8) {
      this.flashAge = 0;
      this.flashDur = dur;
      this.flashPeak = s;
      this.flashCapturePending = fullBurn && s > 0.24;
      this.flashPrevYaw = this.baseYaw;
      this.flashPrevPitch = this.basePitch;
      this.flashDriftX = 0;
      this.flashDriftY = 0;
      if (fullBurn && s > 0.22) {
        this.hurtPunchPitch += 0.055 * s;
        this.hurtPunchRoll += (Math.random() < 0.5 ? -1 : 1) * 0.065 * s;
        this.sound.flashStun(s, dur);
      }
      this.vibrate(Math.round(20 + s * 45));
    }
  }

  private toggleSilencer(): void {
    if (!this.alive || this.activeGrenade) return;
    const spec = WEAPONS[this.weaponId];
    if (!spec.canSilence) return;
    this.silenced = !this.silenced;
    this.viewmodel.setSilenced(this.silenced);
    this.sound.suppressorToggle(this.silenced);
  }

  private toggleZoom(): void {
    if (!this.alive || this.activeGrenade) return;
    if (this.weaponId === KNIFE) {
      this.swingKnife(true);
      return;
    }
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
    if (this.temporal?.selecting) return;
    if (!this.alive || this.activeGrenade !== null || this.grenadeThrowing) return;
    const spec = WEAPONS[this.weaponId];
    if (this.reloadTimer > 0) return;
    if (this.mag >= spec.mag || this.reserve <= 0) return;
    if (spec.id === SHOTGUN) {
      this.loadShells();
      return;
    }
    this.reloadTimer = spec.reloadTime;
    this.reloadTotal = spec.reloadTime;
    this.scoped = 0;
    this.pendingRescope = 0;
    this.boltTimer = 0;
    this.viewmodel.startReload(spec.reloadTime);
    this.sound.reloadAction('reach', spec.id);
  }

  /* ----------------------------------------------------------- shotgun */
  /** Thumb shells into the tube one by one, as soon as the pump is still. */
  private loadShells(): void {
    const gun = this.viewmodel.shotgun;
    if (gun.pumping) {
      gun.loadNext = true;
      return;
    }
    gun.load(this.mag <= 0);
    this.scoped = 0;
    this.pendingRescope = 0;
    this.boltTimer = 0;
    this.reloadTotal = this.reloadTimer = gun.left(Math.min(WEAPONS[SHOTGUN].mag - this.mag, this.reserve));
  }

  /** Letting go of a shell that is half in still pushes it home. */
  private keepShell(): void {
    if (this.weaponId !== SHOTGUN || !this.viewmodel.shotgun.nearlyIn || this.reserve <= 0) return;
    this.mag++;
    this.reserve--;
  }

  /** The trigger while the shotgun cannot fire: hurry the reload, or start one. */
  private shotgunBusy(): boolean {
    const gun = this.viewmodel.shotgun;
    if (gun.loading) {
      if (this.mag > 0 || gun.shell > 0) gun.hurry();
      return true;
    }
    if (gun.pumping) return true;
    if (this.mag > 0) return false;
    if (this.fireCooldown <= 0) {
      this.sound.empty();
      this.fireCooldown = 0.22;
      this.startReload();
    }
    return true;
  }

  /** The pump and the tube, one tick on. */
  private stepShotgun(dt: number): void {
    if (this.weaponId !== SHOTGUN || !this.alive || this.activeGrenade !== null || this.stopwatchOut) return;
    const gun = this.viewmodel.shotgun;
    const room = (): number => Math.min(WEAPONS[SHOTGUN].mag - this.mag, this.reserve);
    const event = gun.step(dt, room() > 0);
    if (event === 'back') this.sound.pump(false);
    else if (event === 'forward') this.sound.pump(true);
    else if (event === 'eject' && gun.spent) {
      gun.spent = false;
      this.ejectHull();
    } else if (event === 'shell' && room() > 0) {
      this.mag++;
      this.reserve--;
      this.sound.shellIn();
    }
    if (gun.loadNext && !gun.pumping) {
      gun.loadNext = false;
      if (room() > 0) this.loadShells();
    }
    this.reloadTimer = gun.loading ? gun.left(room()) : 0;
    if (event !== 'loaded') return;
    this.shotIndex = 0;
    if (gun.fireNext) {
      gun.fireNext = false;
      this.tryFire();
    }
    if (this.rmbHeld && !this.touchMode) this.scoped = 1;
  }

  /** The red case, out of the right side as the pump comes back. */
  private ejectHull(): void {
    const { pos, eye } = this.body;
    const cp = Math.cos(this.basePitch);
    const sp = Math.sin(this.basePitch);
    const s = Math.sin(this.baseYaw);
    const c = Math.cos(this.baseYaw);
    const out = 1.9 + Math.random() * 0.5;
    this.effects.spawnShell(
      pos.x - s * cp * 0.34 + c * 0.2 - s * sp * 0.12,
      pos.y + eye + this.stepLift + sp * 0.34 - cp * 0.12,
      pos.z - c * cp * 0.34 - s * 0.2 - c * sp * 0.12,
      c * out + s * 0.4,
      1.7 + Math.random() * 0.5,
      -s * out + c * 0.4,
      1,
      true,
    );
  }

  /** Eight pellets along the aim; whoever they find takes them as one blow. */
  private fireShells(cone: number, ox: number, oy: number, oz: number, aimYaw: number, aimPitch: number): void {
    const spec = WEAPONS[SHOTGUN];
    const cp = Math.cos(aimPitch);
    const sp = Math.sin(aimPitch);
    const sy = Math.sin(aimYaw);
    const cy = Math.cos(aimYaw);
    const d = this.scratchDir;
    d.x = -sy * cp;
    d.y = sp;
    d.z = -cy * cp;
    if (this.touchMode && this.settings.aimAssist !== 'off') this.applyAimAssist(d, ox, oy, oz);

    const targets: PelletTarget[] = [];
    for (const b of this.bots.bots) {
      if (!b.alive || (this.settings.mode !== 'FFA' && b.team === 'CT')) continue;
      targets.push({ id: b.id, x: b.pos.x, y: b.pos.y, z: b.pos.z, height: b.height, yaw: b.yaw, friend: false });
    }
    const shot = tracePellets(ox, oy, oz, d.x, d.y, d.z, cone, SOLIDS, targets);
    const near = shot.reduce((t, p) => Math.min(t, p.t), Infinity);
    const fwd = Math.min(0.5, Math.max(0.05, near * 0.6));
    const right = this.scoped > 0 ? 0 : 0.14;
    const down = this.scoped > 0 ? 0.055 : 0.12;
    this.landPellets(
      shot, ox, oy, oz,
      ox + d.x * fwd + cy * right - sy * sp * down,
      oy + d.y * fwd - cp * down,
      oz + d.z * fwd - sy * right - cy * sp * down,
      PLAYER_REF,
    );

    let hit = false;
    let head = false;
    for (const h of sumPellets(shot, spec)) {
      const bot = this.botById(h.target.id);
      if (!bot) continue;
      const p = h.pellet;
      this.shotPath.passes = p.path.passes.slice();
      const landed = this.damageBot(
        bot, h.damage, h.headshot, h.leg, SHOTGUN, 'YOU', 'CT', PLAYER_REF, true, ox, oz,
        undefined, undefined, ox + p.dx * p.t, oz + p.dz * p.t,
      );
      if (!landed) continue;
      hit = true;
      head ||= h.headshot;
    }
    if (hit) {
      this.hitmarkerT = 0.22;
      if (head) {
        this.headshotT = 0.3;
        this.sound.headshot();
      } else this.sound.hit();
    }

    const [pk, yk] = patternAt(spec, this.shotIndex);
    const hold = this.scoped > 0 ? 0.7 : 1;
    this.recoilPitch += pk * DEG * hold;
    this.recoilYaw += yk * DEG * hold;
    this.shotIndex++;
    this.lastShotAt = this.time;
    this.viewmodel.trigger(this.scoped > 0, false);
    this.vibrate(28);
    this.bots.alertBots(ox, oz, this.world, 'CT', 1, this.body.pos.y);
    this.boltTimer = spec.boltTime;
    this.viewmodel.shotgun.fired();
    if (this.mag <= 0 && this.reserve > 0) this.viewmodel.shotgun.loadNext = true;
  }

  /** What a shot of pellets does to everything that is not a person. Lamps and floor guns in the way stop a pellet. */
  private landPellets(shot: readonly Pellet[], ox: number, oy: number, oz: number, mx: number, my: number, mz: number, by: number): void {
    const spec = WEAPONS[SHOTGUN];
    const room = this.staticScene;
    // Eight hits at once make each kind of noise once.
    const heard = new Set<string>();
    const noise = (kind: string, x: number, z: number, play: (dist: number, pan: number) => void): void => {
      if (heard.has(kind)) return;
      heard.add(kind);
      const at = this.spatialOf(x, z);
      play(at.dist, at.pan);
    };
    shot.forEach((p, i) => {
      const { dx, dy, dz, normal: n } = p;
      const lamp = room.raycastBrazier(ox, oy, oz, dx, dy, dz, p.t);
      if (lamp) p.t = lamp.t;
      const gun = room.raycastPickup(ox, oy, oz, dx, dy, dz, p.t);
      if (gun) p.t = gun.t;
      if (lamp || gun) p.target = null;

      this.passMarks(p.path, ox, oy, oz, dx, dy, dz, p.t);
      this.mansion?.onShot(p.path, ox, oy, oz, dx, dy, dz, p.t, spec.damage, by);
      const x = ox + dx * p.t;
      const y = oy + dy * p.t;
      const z = oz + dz * p.t;
      if (i % 2 === 0) {
        this.effects.spawnTracer(mx, my, mz, x, y, z, spec.tracerColor);
        if (this.bomb) this.plays.shot({ t: this.time, ox: mx, oy: my, oz: mz, ex: x, ey: y, ez: z, color: spec.tracerColor, weapon: SHOTGUN, by });
      }

      if (gun) {
        room.kickPickup(gun.index, dx, dy, dz, spec.damage, gun.x, gun.y, gun.z);
        this.effects.spawnImpact(x, y, z, -dx, -dy, -dz, 'metal', 0.6);
        noise('metal', x, z, (dist, pan) => this.sound.metalHit(dist, pan));
      } else if (lamp) {
        this.effects.spawnImpact(x, y, z, -dx, -dy, -dz, 'stone', 0.6);
        if (!lamp.intact) room.kickBrazier(lamp.index, lamp.part, dx, dy, dz, spec.damage);
        else if (room.destroyBrazier(lamp.index, dx, dy, dz)) noise('lamp', x, z, (dist, pan) => this.sound.brazierDestroy(dist, pan));
      } else if (p.target) {
        if (!p.target.friend) {
          const shield = p.target.id === PLAYER_REF ? this.playerSpawnProtect : this.botById(p.target.id)?.spawnProtect;
          this.effects.spawnImpact(x, y, z, -dx, -dy, -dz, shield ? 'metal' : 'flesh', 0.6);
        }
      } else if (p.path.surface !== 'none') {
        const solid = p.path.surface === 'solid' && p.path.index >= 0 ? SOLIDS[p.path.index] : null;
        const kind = solid?.kind ?? 'stone';
        if (solid && kind === 'stone') {
          const wall = room.damageWall(p.path.index, x, y, z, n.x, n.y, n.z, dx, dy, dz, spec.damage, SHOTGUN);
          const { impactX: wx, impactY: wy, impactZ: wz } = wall;
          this.effects.spawnImpact(wx, wy, wz, n.x, n.y, n.z, wall.layer === 'brick' ? 'brick' : 'stone', 0.6);
          if (wall.broke) noise('break', wx, wz, (dist, pan) => this.sound.stoneBreak(dist, pan));
          else {
            this.effects.spawnDecal(wx, wy, wz, n.x, n.y, n.z);
            noise('chip', wx, wz, (dist, pan) => this.sound.stoneChip(dist, pan));
          }
        } else {
          this.effects.spawnImpact(x, y, z, n.x, n.y, n.z, kind, 0.6);
          this.effects.spawnDecal(x, y, z, n.x, n.y, n.z);
        }
      }
    });
  }

  private profileFor(graphics: string): PerfProfile {
    const steps: MatchSettings['graphics'][] = ['ultra', 'high', 'balanced', 'turbo'];
    const at = steps.indexOf(resolvePerfProfile(graphics).id) + this.eased;
    const p = resolvePerfProfile(steps[Math.min(3, at)]);
    // A device that lost a match goes easy whatever is picked; a slow one only on the lowest setting.
    if (hasCrashed() || at > 3 || (p.id === 'turbo' && isWeak())) return forPhone(p, true);
    return this.touchMode ? forPhone(p, false) : p;
  }

  private small: SmallThings | null = null;
  private still: StillThings | null = null;
  /** Steps below the chosen graphics, taken to stay smooth. */
  private eased = easedBefore();
  /** Milliseconds of each frame that our own work takes. */
  private busy = 0;
  /** Height of the picture, in points. */
  private viewHeight = 400;
  /** Seconds on end that the lowest setting was still too much. */
  private slowFor = 0;
  /** Seconds this match has run. */
  private ranFor = 0;
  /** Frames in a row in which something failed. */
  private failed = 0;
  private troubled = false;
  private readonly onTrouble?: (why: string) => void;

  private trouble(why: string): void {
    if (this.troubled || this.disposed) return;
    this.troubled = true;
    noteCrash();
    this.onTrouble?.(why);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.trouble('The graphics card ran out of room');
  };

  /** Run a part of the frame. A mistake in it costs that part, not the match. */
  private guard(part: () => void): boolean {
    try {
      part();
      return true;
    } catch (err) {
      if (this.failed === 0) console.error('[frame]', err);
      return false;
    }
  }

  /** The least there is to lower was not enough: go lighter now, and lighter still next match. */
  private easeOff(dt: number): void {
    this.drsGovernor.cpuBound = this.busy > 11;
    // The first seconds of a match are never typical.
    if (this.perfProfile.lite || this.ranFor < 8) return;
    this.slowFor = Math.max(0, this.slowFor + (this.drsGovernor.spent ? dt : -dt));
    if (this.slowFor < 4) return;
    this.slowFor = 0;
    this.eased++;
    noteEased(this.eased);
    this.perfProfile = this.profileFor(this.settings.graphics);
    if (this.perfProfile.lite) noteSlow();
    console.info(`[speed] too slow here, going down to ${this.perfProfile.lite ? 'the lightest' : this.perfProfile.id}`);
    this.useProfile();
    this.renderer.setPixelRatio(this.drsGovernor.configure(this.perfProfile, window.devicePixelRatio || 1, true));
  }

  /** Hand the profile in force to everyone who goes by it. */
  private useProfile(): void {
    this.staticScene.setProfile(this.perfProfile);
    this.grenades.setProfile(this.perfProfile);
    this.fires.setProfile(this.perfProfile);
    this.mansion?.fleet.setProfile(this.perfProfile);
    if (this.small) this.small.pixels = this.perfProfile.smallest ?? 0;
    if (this.still) this.still.pixels = this.perfProfile.smallest ?? 1.5;
  }

  /**
   * The view from the hip, top to bottom in degrees. A phone is more than twice
   * as wide as it is high, so there the width is set and the height follows:
   * 75 degrees of height would be 118 across, and everybody a speck.
   */
  private hipFov(): number {
    if (!this.touchMode) return this.settings.baseFov;
    const across = Math.tan((this.settings.touchFov * DEG) / 2);
    return Math.max(36, Math.min(75, (2 * Math.atan(across / Math.max(0.5, this.camera.aspect))) / DEG));
  }

  private effectiveFov(): number {
    const hip = this.hipFov();
    const zoom = this.scoped > 0 ? WEAPONS[this.weaponId].zoomFovs[this.scoped - 1] : undefined;
    if (!zoom) return hip;
    if (!this.touchMode) return zoom;
    // The same magnification as on a big screen, from a closer start.
    return (2 * Math.atan((Math.tan((zoom * DEG) / 2) * Math.tan((hip * DEG) / 2)) / Math.tan((BASE_FOV * DEG) / 2))) / DEG;
  }

  /* --------------------------------------------------------- phone aim */

  private isEnemy(b: Bot): boolean {
    return b.alive && (this.settings.mode === 'FFA' || b.team !== 'CT');
  }

  /** Which enemies the player could really see: no wall and no smoke in between. */
  private lookForEnemies(): void {
    const ox = this.body.pos.x;
    const oy = this.body.pos.y + this.body.eye;
    const oz = this.body.pos.z;
    this.inView.clear();
    for (const b of this.bots.bots) {
      if (!this.isEnemy(b)) continue;
      const dx = b.pos.x - ox;
      const dy = b.pos.y + b.height * 0.75 - oy;
      const dz = b.pos.z - oz;
      const far = Math.hypot(dx, dy, dz);
      if (far > 70 || far < 0.01) continue;
      // Only what is in front.
      if (-Math.sin(this.baseYaw) * dx - Math.cos(this.baseYaw) * dz < far * 0.35) continue;
      let hidden = false;
      for (const s of SOLIDS) {
        if (s.unseen || s.mat === 'glass') continue;
        const t = rayAABB(ox, oy, oz, dx / far, dy / far, dz / far, s);
        if (t >= 0 && t < far - 0.3) {
          hidden = true;
          break;
        }
      }
      if (hidden || this.grenades.isSegmentBlockedBySmoke(ox, oy, oz, b.pos.x, b.pos.y + b.height * 0.62, b.pos.z)) continue;
      this.inView.add(b.id);
    }
  }

  /**
   * What every phone shooter does for a thumb: near an enemy the view slows
   * down, goes along with them, and leans a little their way while you are
   * busy. It never picks anybody through a wall or smoke, and never moves a
   * view that is left alone. Returns how fast the thumb turns the view now.
   */
  private helpAim(dt: number): number {
    const was = this.focus;
    this.focus = null;
    if (!this.touchMode || !this.alive || this.replay || this.finaleWinner || this.driving()) {
      if (this.inView.size) this.inView.clear();
      return 1;
    }
    this.lookIn -= dt;
    if (this.lookIn <= 0) {
      this.lookIn = 0.09;
      this.lookForEnemies();
    }
    if (this.activeGrenade || this.stopwatchOut) return 1;
    const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
    const oy = this.body.pos.y + this.body.eye;
    const loose = (this.scoped > 0 ? 1.1 : 2.3) * DEG;
    let best = 1.7;
    let yaw = 0;
    let pitch = 0;
    let wide = 0;
    let high = 0;
    for (const b of this.bots.bots) {
      if (!this.inView.has(b.id) || !this.isEnemy(b)) continue;
      const dx = b.pos.x - this.body.pos.x;
      const dz = b.pos.z - this.body.pos.z;
      const flat = Math.max(0.3, Math.hypot(dx, dz));
      const toYaw = Math.atan2(-dx, -dz);
      const toPitch = Math.atan2(b.pos.y + b.height * 0.66 - oy, flat);
      const w = Math.atan(0.34 / flat);
      const h = Math.atan((b.height * 0.42) / flat);
      const off = Math.hypot(wrap(toYaw - this.baseYaw - this.recoilYaw) / (w + loose), (toPitch - this.basePitch - this.recoilPitch) / (h + loose));
      if (off >= best) continue;
      best = off;
      this.focus = b;
      yaw = toYaw;
      pitch = toPitch;
      wide = w;
      high = h;
    }
    const b = this.focus as Bot | null;
    if (!b) return 1;
    const offYaw = wrap(yaw - this.baseYaw - this.recoilYaw);
    const offPitch = pitch - this.basePitch - this.recoilPitch;
    this.onTarget = Math.abs(offYaw) < wide && Math.abs(offPitch) < high * 1.1 ? this.onTarget + dt : 0;
    this.focusOff = best;
    if (this.settings.aimAssist !== 'off' && this.weaponId !== KNIFE) {
      const strong = this.settings.aimAssist === 'medium';
      const near = Math.max(0, Math.min(1, (1.7 - best) / 0.7));
      const busy = this.touchMoveActive || this.fireHeld || this.lookIdle < 0.2;
      if (busy && was === b) {
        this.baseYaw += Math.max(-0.05, Math.min(0.05, wrap(yaw - this.focusYaw))) * near * (strong ? 0.55 : 0.3);
        this.basePitch += Math.max(-0.05, Math.min(0.05, pitch - this.focusPitch)) * near * (strong ? 0.4 : 0.2);
      }
      if (this.fireHeld || this.lookIdle < 0.2) {
        // Turning away from them on purpose wins.
        const away = this.mouseDx * offYaw > 0 && Math.abs(this.mouseDx) > 2 ? 0.2 : 1;
        const most = (strong ? 13 : 6) * DEG * dt * near * away;
        if (Math.abs(offYaw) > wide * 0.4) this.baseYaw += Math.max(-most, Math.min(most, offYaw));
        if (Math.abs(offPitch) > high * 0.6) this.basePitch += Math.max(-most * 0.6, Math.min(most * 0.6, offPitch));
      }
    }
    this.focusYaw = yaw;
    this.focusPitch = pitch;
    if (this.settings.aimAssist === 'off') return 1;
    const slow = this.settings.aimAssist === 'medium' ? 0.5 : 0.72;
    return slow + (1 - slow) * Math.max(0, Math.min(1, (best - 0.55) / 0.9));
  }

  /** Phones with auto fire on: the crosshair is on somebody, and has been for a moment. */
  private autoFires(): boolean {
    if (!this.touchMode || !this.settings.autoFire || !this.focus || this.onTarget < 0.1) return false;
    if (this.weaponId === KNIFE || this.activeGrenade || this.stopwatchOut) return false;
    if (this.weaponId === 5 && this.scoped === 0) return false;
    const reach = this.weaponId === SHOTGUN ? 14 : 60;
    return Math.hypot(this.focus.pos.x - this.body.pos.x, this.focus.pos.z - this.body.pos.z) < reach;
  }

  /** For the phone screen: whoever the crosshair is on or next to. */
  getFocus(): FocusState | null {
    const b = this.focus;
    if (!b || !b.alive || this.focusOff > 1 || this.paused) return null;
    this.focusState.name = b.name;
    this.focusState.health = Math.max(0, Math.min(100, b.health));
    this.focusState.on = this.onTarget > 0;
    return this.focusState;
  }

  /** A red mark over every enemy a phone player can see. */
  private markEnemies(): void {
    if (!this.touchMode && this.enemyMarks.size === 0) return;
    for (const b of this.bots.bots) {
      let s = this.enemyMarks.get(b.id);
      const on = this.touchMode && !this.replay && this.inView.has(b.id) && this.isEnemy(b);
      if (!s) {
        if (!on) continue;
        s = new THREE.Sprite((this.enemyMarkMat ??= teamMarkMaterial('#ff4632')));
        s.scale.setScalar(0.017);
        this.scene.add(s);
        this.enemyMarks.set(b.id, s);
      }
      s.visible = on;
      if (on) s.position.set(b.pos.x, b.viewY + b.height + 0.3, b.pos.z);
    }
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

  /**
   * True when the aim line runs into a solid inside the barrel's length — the
   * rifle is lowered out of the way and the trigger does nothing until the
   * player backs off or turns away.
   */
  private muzzleJammed(): boolean {
    if (!this.alive || this.activeGrenade !== null || this.weaponId === KNIFE) return false;
    const ox = this.body.pos.x;
    const oy = this.body.pos.y + this.body.eye + this.stepLift;
    const oz = this.body.pos.z;
    const yaw = this.baseYaw + this.recoilYaw;
    const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.basePitch + this.recoilPitch));
    const cp = Math.cos(pitch);
    const hit = raycastSolids(
      ox,
      oy,
      oz,
      -Math.sin(yaw) * cp,
      Math.sin(pitch),
      -Math.cos(yaw) * cp,
      MUZZLE_BLOCK_DIST,
      SOLIDS,
      this.scratchNormal,
    );
    /* Horizontal brick tops / floors below the eye must not falsely jam the rifle. */
    return hit.surface === 'solid' && hit.t > 0.02 && Math.abs(this.scratchNormal.y) < 0.7;
  }

  /* -------------------------------------------------------------- knife */
  /** Starts a slash or a stab; `landKnife` follows when the blade gets there. */
  private swingKnife(stab: boolean): void {
    if (!this.alive || this.paused || !this.combatLive || this.stopwatchOut || this.handsBusy() || this.fireCooldown > 0) return;
    const move = this.swing.start(stab);
    this.fireCooldown = blowOf(move).every;
    this.cancelSpawnProtection();
    this.viewmodel.swingKnife(move);
    this.sound.knifeSwing(stab);
    this.vibrate(6);
    if (this.bomb) {
      // For the replay, which only needs to know when the arm moved.
      const { pos, eye } = this.body;
      this.plays.shot({ t: this.time, ox: pos.x, oy: pos.y + eye, oz: pos.z, ex: pos.x, ey: pos.y + eye, ez: pos.z, color: 0, weapon: KNIFE, by: PLAYER_REF });
    }
  }

  private landKnife(move: KnifeMove): void {
    if (!this.alive || this.weaponId !== KNIFE || !this.combatLive || this.activeGrenade || this.stopwatchOut || this.handsBusy()) return;
    const ox = this.body.pos.x;
    const oy = this.body.pos.y + this.body.eye + this.stepLift;
    const oz = this.body.pos.z;
    const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.basePitch + this.recoilPitch));
    const ffa = this.settings.mode === 'FFA';
    const path = this.shotPath;
    const normal = this.scratchNormal;
    const hit = reachFor(move, ox, oy, oz, this.baseYaw + this.recoilYaw, pitch, SOLIDS, this.bots.bots, (b) => !ffa && b.team === 'CT', normal, path);
    const { dx, dy, dz } = hit;
    let { who, t } = hit;

    // Lamps and dropped guns in front of whatever the blade was going for.
    const lamp = this.staticScene.raycastBrazier(ox, oy, oz, dx, dy, dz, t);
    if (lamp) t = lamp.t;
    const gun = this.staticScene.raycastPickup(ox, oy, oz, dx, dy, dz, t);
    if (gun) t = gun.t;
    if (lamp || gun) who = null;

    const behind = who !== null && fromBehind(who, ox, oz);
    const damage = knifeDamage(move, behind, this.swing.followUp);
    // Glass, balloons, cars and the rest take it like a very short shot.
    this.mansion?.onShot(path, ox, oy, oz, dx, dy, dz, t, knifeDamage(move, false, false), PLAYER_REF);

    const hx = ox + dx * t;
    const hy = oy + dy * t;
    const hz = oz + dz * t;
    const { dist, pan } = this.spatialOf(hx, hz);
    const side = move === 'slashB' ? -1 : 1;
    // The view leans into the blow; more when it lands.
    this.hurtPunchRoll += side * (move === 'stab' ? 0.004 : 0.011);
    this.hurtPunchPitch -= move === 'stab' ? 0.012 : 0.004;

    if (who?.spawnProtect) {
      this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, 'metal');
      this.viewmodel.knifeStruck('hard');
    } else if (who) {
      this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, 'flesh', move === 'stab' || behind ? 1.5 : 1);
      this.damageBot(who, damage, false, false, KNIFE, 'YOU', 'CT', PLAYER_REF, true, ox, oz, undefined, undefined, hx, hz);
      this.hitmarkerT = 0.22;
      this.sound.knifeHit(move === 'stab');
      this.viewmodel.knifeStruck('flesh');
    } else if (gun || lamp) {
      this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, gun ? 'metal' : 'stone');
      if (gun) this.staticScene.kickPickup(gun.index, dx, dy, dz, damage, gun.x, gun.y, gun.z);
      else if (lamp?.intact) {
        if (this.staticScene.destroyBrazier(lamp.index, dx, dy, dz)) this.sound.brazierDestroy(dist, pan);
      } else if (lamp) this.staticScene.kickBrazier(lamp.index, lamp.part, dx, dy, dz, damage);
      this.sound.knifeWall(true);
      this.viewmodel.knifeStruck('hard');
    } else if (path.surface !== 'none') {
      const box = path.surface === 'solid' && path.index >= 0 ? SOLIDS[path.index] : null;
      const hard = box?.mat !== 'soft';
      this.effects.spawnImpact(hx, hy, hz, normal.x, normal.y, normal.z, box?.kind ?? 'stone', 0.7);
      if (hard) this.effects.spawnImpact(hx, hy, hz, normal.x, normal.y, normal.z, 'metal', 0.8);
      this.sound.knifeWall(hard);
      this.viewmodel.knifeStruck(hard ? 'hard' : 'flesh');
      if (hard) this.hurtPunchRoll -= side * 0.008;
    } else return;
    // Steel on flesh or stone carries a few metres; a miss is silent.
    this.bots.alertBots(ox, oz, this.world, 'CT', 0.15, this.body.pos.y);
  }

  /* ------------------------------------------------------------- firing */
  private tryFire(): void {
    if (this.weaponId === KNIFE) {
      this.swingKnife(false);
      return;
    }
    if (!this.alive || this.paused || !this.combatLive || this.stopwatchOut || this.handsBusy()) return;
    const spec = WEAPONS[this.weaponId];
    if (spec.id === SHOTGUN && this.shotgunBusy()) return;
    if (this.reloadTimer > 0 || this.boltTimer > 0 || this.fireCooldown > 0) return;
    if (this.mag <= 0) {
      this.sound.empty();
      this.fireCooldown = 0.22;
      if (this.reserve > 0) {
        this.sound.reloadAction('reach', spec.id);
        this.reloadTimer = spec.reloadTime;
        this.reloadTotal = spec.reloadTime;
        this.scoped = 0;
        this.pendingRescope = 0;
        this.boltTimer = 0;
        this.viewmodel.startReload(spec.reloadTime);
      }
      return;
    }
    /* Barrel buried in a wall: the weapon is lowered and the round cannot
       leave it. Firing used to work regardless, so shots came out of a rifle
       that was visibly pointing at nothing. */
    if (this.muzzleJammed()) {
      this.sound.muzzleBlocked();
      this.fireCooldown = 0.2;
      return;
    }

    this.mag -= 1;
    this.cancelSpawnProtection();
    this.fireCooldown = spec.interval;
    const isSuppressed = this.silenced && spec.canSilence;
    this.sound.shot(spec.id, isSuppressed);
    this.vibrate(8);

    // Zero-lag aim origin and unit vector derived directly from live simulation pose
    // (never reading the previous render frame's camera matrix).
    const ox = this.body.pos.x;
    const oy = this.body.pos.y + this.body.eye + this.stepLift;
    const oz = this.body.pos.z;
    const aimYaw = this.baseYaw + this.recoilYaw;
    const aimPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.basePitch + this.recoilPitch));
    const cp = Math.cos(aimPitch);
    const dx0 = -Math.sin(aimYaw) * cp;
    const dy0 = Math.sin(aimPitch);
    const dz0 = -Math.cos(aimYaw) * cp;

    const speed = horizSpeed(this.body.vel);
    const spread = computeSpread(
      spec,
      speed,
      this.body.grounded,
      this.body.crouching,
      this.recoilHeat,
      this.scoped > 0,
      isSuppressed,
    );
    if (spec.id === SHOTGUN) {
      this.fireShells(spread, ox, oy, oz, aimYaw, aimPitch);
      return;
    }
    applySpread(dx0, dy0, dz0, spread, this.scratchDir);
    /* Touch-only assist, applied after spread so it can never widen the cone. */
    if (this.touchMode && this.settings.aimAssist !== 'off') {
      this.applyAimAssist(this.scratchDir, ox, oy, oz);
    }
    const dx = this.scratchDir.x;
    const dy = this.scratchDir.y;
    const dz = this.scratchDir.z;

    const wallHit = traceShot(ox, oy, oz, dx, dy, dz, 90, SOLIDS, spec.id, this.scratchNormal, this.shotPath);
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

    // Check intact wall braziers closer than the wall and any living bot
    const brazierHit = this.staticScene.raycastBrazier(ox, oy, oz, dx, dy, dz, bestT);
    if (brazierHit) {
      bestT = brazierHit.t;
      bestBot = null;
      bestZone = NO_HIT;
    }

    /* Floor weapons are shootable too: a round that lands on a dropped rifle
       knocks it skidding instead of passing through it. Clamped by the brazier
       so a lamp in front still takes the hit. */
    const pickupHit = this.staticScene.raycastPickup(
      ox,
      oy,
      oz,
      dx,
      dy,
      dz,
      brazierHit ? brazierHit.t : bestT,
    );
    if (pickupHit) {
      bestT = pickupHit.t;
      bestBot = null;
      bestZone = NO_HIT;
    }

    this.passMarks(wallHit, ox, oy, oz, dx, dy, dz, bestT);
    this.mansion?.onShot(wallHit, ox, oy, oz, dx, dy, dz, bestT, spec.damage, PLAYER_REF);

    const hx = ox + dx * bestT;
    const hy = oy + dy * bestT;
    const hz = oz + dz * bestT;

    // muzzle origin offset using live aim camera basis (prevents backward tracers at point-blank!)
    const rightX = Math.cos(aimYaw);
    const rightZ = -Math.sin(aimYaw);
    const spPitch = Math.sin(aimPitch);
    const upX = Math.sin(aimYaw) * spPitch;
    const upY = cp;
    const upZ = Math.cos(aimYaw) * spPitch;
    const tracerFwd = Math.min(0.5, Math.max(0.05, bestT * 0.6));
    const tracerRight = this.scoped > 0 ? 0.0 : 0.14;
    const tracerDown = this.scoped > 0 ? 0.055 : 0.12;
    const mx = ox + dx * tracerFwd + rightX * tracerRight - upX * tracerDown;
    const my = oy + dy * tracerFwd - upY * tracerDown;
    const mz = oz + dz * tracerFwd + rightZ * tracerRight - upZ * tracerDown;
    this.effects.spawnTracer(mx, my, mz, hx, hy, hz, spec.tracerColor);
    if (this.bomb) this.plays.shot({ t: this.time, ox: mx, oy: my, oz: mz, ex: hx, ey: hy, ez: hz, color: spec.tracerColor, weapon: spec.id, by: PLAYER_REF });

    /* Brass out of the ejection port, right of the bore. Suppressed weapons
       throw a shorter, slower casing, which is the only per-weapon difference. */
    const brassPower = isSuppressed ? 0.55 : 1;
    this.effects.spawnShell(
      ox + dx * 0.24 + rightX * 0.15 - upX * 0.11,
      oy + dy * 0.24 - upY * 0.11,
      oz + dz * 0.24 + rightZ * 0.15 - upZ * 0.11,
      rightX * (1.7 + Math.random() * 0.5),
      1.9 + Math.random() * 0.6,
      rightZ * (1.7 + Math.random() * 0.5),
      brassPower,
    );

    if (pickupHit) {
      /* Dropped rifle: real bullet physics — the round shoves it across the
         floor with off-centre spin instead of punching through it. */
      this.staticScene.kickPickup(
        pickupHit.index,
        dx,
        dy,
        dz,
        spec.damage,
        pickupHit.x,
        pickupHit.y,
        pickupHit.z,
      );
      this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, 'metal');
      const sp = this.spatialOf(hx, hz);
      this.sound.metalHit(sp.dist, sp.pan);
    } else if (brazierHit) {
      if (brazierHit.intact) {
        if (this.staticScene.destroyBrazier(brazierHit.index, dx, dy, dz)) {
          this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, 'stone');
          const sp = this.spatialOf(hx, hz);
          this.sound.brazierDestroy(sp.dist, sp.pan);
        }
      } else {
        /* Fallen lamp: real bullet physics — the round shoves the bowl / logs
           across the floor instead of passing through dead debris. */
        this.staticScene.kickBrazier(brazierHit.index, brazierHit.part, dx, dy, dz, spec.damage);
        this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, 'stone');
        const sp = this.spatialOf(hx, hz);
        this.sound.stoneChip(sp.dist, sp.pan);
      }
    } else if (bestBot?.spawnProtect && bestZone >= 0) {
      this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, 'metal');
    } else if (bestBot && bestZone >= 0) {
      const zoneMult =
        bestZone === ZONE_HEAD ? spec.headMult : bestZone === ZONE_LEGS ? spec.legMult : 1;
      const dmg = spec.damage * zoneMult * Math.pow(spec.rangeModifier, bestT / 12.5) * powerAt(wallHit, bestT);
      const headshot = bestZone === ZONE_HEAD;
      const isLeg = bestZone === ZONE_LEGS;
      const impactScale = spec.id === 5 ? 1.9 : spec.id === 4 ? 1.25 : 1.0;
      this.effects.spawnImpact(hx, hy, hz, -dx, -dy, -dz, headshot ? 'headshot' : 'flesh', impactScale);
      // Heavy .338 AWM round over-penetrates into close backing masonry with a dust puff & bullet mark
      if (spec.id === 5) {
        const backHit = raycastSolids(
          hx + dx * 0.35,
          hy,
          hz + dz * 0.35,
          dx,
          dy,
          dz,
          2.8,
          SOLIDS,
          this.scratchNormal,
        );
        if (backHit.surface === 'solid' && backHit.index >= 0) {
          const bx = hx + dx * (0.35 + backHit.t);
          const by = hy + dy * (0.35 + backHit.t);
          const bz = hz + dz * (0.35 + backHit.t);
          const bKind = SOLIDS[backHit.index].kind;
          this.effects.spawnImpact(
            bx,
            by,
            bz,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
            bKind,
            1.2,
          );
          this.effects.spawnDecal(
            bx,
            by,
            bz,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
          );
        }
      }
      this.damageBot(
        bestBot,
        dmg,
        headshot,
        isLeg,
        spec.id,
        'YOU',
        'CT',
        PLAYER_REF,
        true,
        ox,
        oz,
        undefined,
        undefined,
        hx,
        hz,
      );
      this.hitmarkerT = 0.22;
      if (headshot) {
        this.headshotT = 0.3;
        this.sound.headshot();
      } else {
        this.sound.hit();
      }
    } else if (wallHit.surface !== 'none') {
      const kind = wallHit.surface === 'solid' && wallHit.index >= 0 ? SOLIDS[wallHit.index].kind : 'stone';
      if (wallHit.surface === 'solid' && wallHit.index >= 0 && kind === 'stone') {
        const wRes = this.staticScene.damageWall(
          wallHit.index,
          hx,
          hy,
          hz,
          this.scratchNormal.x,
          this.scratchNormal.y,
          this.scratchNormal.z,
          dx,
          dy,
          dz,
          spec.damage,
          spec.id,
        );
        const wsp = this.spatialOf(wRes.impactX, wRes.impactZ);
        if (wRes.broke) {
          this.effects.spawnImpact(
            wRes.impactX,
            wRes.impactY,
            wRes.impactZ,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
            'stone',
          );
          this.effects.spawnImpact(
            wRes.impactX + this.scratchNormal.x * 0.03,
            wRes.impactY + 0.04,
            wRes.impactZ + this.scratchNormal.z * 0.03,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
            'stone',
          );
          this.sound.stoneBreak(wsp.dist, wsp.pan);
        } else if (wRes.layer === 'brick') {
          this.effects.spawnImpact(
            wRes.impactX,
            wRes.impactY,
            wRes.impactZ,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
            'brick',
          );
          this.effects.spawnDecal(
            wRes.impactX,
            wRes.impactY,
            wRes.impactZ,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
          );
        } else {
          this.effects.spawnImpact(
            hx,
            hy,
            hz,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
            'stone',
          );
          this.effects.spawnDecal(
            hx,
            hy,
            hz,
            this.scratchNormal.x,
            this.scratchNormal.y,
            this.scratchNormal.z,
          );
          this.sound.stoneChip(wsp.dist, wsp.pan);
        }
      } else {
        this.effects.spawnImpact(
          hx,
          hy,
          hz,
          this.scratchNormal.x,
          this.scratchNormal.y,
          this.scratchNormal.z,
          kind,
        );
        this.effects.spawnDecal(
          hx,
          hy,
          hz,
          this.scratchNormal.x,
          this.scratchNormal.y,
          this.scratchNormal.z,
        );
      }
    }

    /* recoil */
    const [pk, yk] = patternAt(spec, this.shotIndex);
    this.recoilPitch += pk * DEG * (this.scoped > 0 ? 0.55 : 1);
    this.recoilYaw += yk * DEG * (this.scoped > 0 ? 0.55 : 1);
    this.recoilHeat = Math.min(1, this.recoilHeat + 0.13);
    this.shotIndex++;
    this.lastShotAt = this.time;

    this.viewmodel.trigger(this.scoped > 0, isSuppressed);
    // Suppressed M4A1 cuts enemy gunfire hearing radius by ~62%.
    this.bots.alertBots(ox, oz, this.world, 'CT', isSuppressed ? 0.38 : 1.0, this.body.pos.y);

    if (this.mag <= 0 && this.reserve > 0) {
      // Last round triggers reload directly without fighting a redundant AWP bolt cycle.
      this.boltTimer = 0;
      this.pendingRescope = 0;
      this.startReload();
    } else if (spec.id === 5) {
      this.boltTimer = spec.boltTime;
      if (this.scoped > 0) {
        this.pendingRescope = this.scoped;
        this.scoped = 0;
      }
      this.sound.bolt();
    }
  }

  /* ------------------------------------------------------------ damage */
  private damagePlayer(
    amount: number,
    headshot: boolean,
    isLeg: boolean,
    weapon: WeaponId,
    attackerName: string,
    attackerTeam: Team,
    attackerId: number,
    fromX: number,
    fromZ: number,
    weaponLabelOverride?: string,
    armorPenOverride?: number,
  ): void {
    if (!this.alive || this.playerSpawnProtect > 0) return;
    /* A round that is already decided cannot be re-scored: kills landed during
       the break used to move the scoreboard — and could even end the match. */
    if (!this.combatLive) return;
    const spec = WEAPONS[weapon];
    const pen = armorPenOverride ?? spec.armorPen;
    const { hpLoss, armorLoss } = computeArmorDamage(amount, this.armor, pen, isLeg);
    this.armor = Math.max(0, this.armor - armorLoss);
    const before = this.health;
    if (hpLoss > 0) this.cancelDial();
    this.health -= hpLoss;
    /* Your own frag is neither a kill credit nor an assist: crediting it inflated
       DMG, and logging it wrote YOU into your own hurt list — so a bot that
       finished you afterwards was handed an assist for your suicide. */
    const selfInflicted = attackerId === PLAYER_REF;
    if (!selfInflicted && attackerId !== BLAST_REF) {
      this.creditDamage(attackerId, Math.min(hpLoss, before));
      this.recordHurt(PLAYER_REF, attackerId);
    }

    // Distinct incoming-damage feedback (never flash the offensive crosshair hitmarker!).
    this.hurtFlashT = Math.min(0.42, this.hurtFlashT + (headshot ? 0.34 : 0.24));
    this.hurtPunchPitch += (headshot ? 0.048 : 0.024);
    this.hurtPunchRoll += (Math.random() < 0.5 ? -1 : 1) * (headshot ? 0.04 : 0.02);
    this.sound.hurt();
    this.mansion?.met();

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
      this.resolveHeldGrenade('drop');
      this.alive = false;
      this.playerDeaths++;
      this.stopwatchOut = false;
      this.combo = 0;
      this.body.climb = null;
      this.deathCard = { killer: selfInflicted ? 'YOURSELF' : attackerName, weapon: weaponLabelOverride ?? spec.short, by: attackerId };
      this.nextWeapon = null;
      this.mansion?.onDeath(PLAYER_REF, this.body.pos.x, this.body.pos.y, this.body.pos.z);
      this.respawnIn = this.settings.mode === 'ELIMINATION' ? 999 : RESPAWN_TIME;
      this.vibrate(30);
      this.scoped = 0;
      this.pendingRescope = 0;
      this.zoomHeld = false;
      this.rmbHeld = false;
      this.fireHeld = false;
      this.reloadTimer = 0;
      this.boltTimer = 0;
      this.activeGrenade = null;
      this.grenadePriming = false;
      this.grenadePrimeT = 0;
      this.grenadeThrowing = false;
      this.grenadeThrowT = 0;
      this.grenadeLaunched = false;
      this.viewmodel.cancelReload();
      this.clearPlayerFlash();
      this.sound.death();
      const killer = this.botById(attackerId);
      if (killer) killer.kills++;
      if (attackerId !== BLAST_REF) this.awardAssists(PLAYER_REF, attackerId);
      if (killer) {
        this.recordKill(attackerId, this.body.pos, fromX, fromZ, weaponLabelOverride ?? '', weapon);
        this.playerFell = { fromX, fromZ, head: headshot };
      }
      this.pushFeed(
        selfInflicted ? 'SUICIDE' : attackerName,
        'YOU',
        weaponLabelOverride ?? spec.short,
        headshot,
        attackerTeam,
        'CT',
      );
      /* Only TDM scores per kill — ELIMINATION scores strictly at round end. */
      if (this.settings.mode === 'TDM' && attackerId !== BLAST_REF) {
        if (selfInflicted || attackerTeam === 'T') this.scoreT++;
        else this.scoreCT++;
      }
      this.checkMatchEnd();
    }
  }

  private damageBot(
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
    weaponLabelOverride?: string,
    armorPenOverride?: number,
    hitX?: number,
    hitZ?: number,
  ): boolean {
    if (!target.alive || target.spawnProtect > 0) return false;
    if (!this.combatLive) return false;
    const isBlast = weaponLabelOverride === 'HE';
    const spec = WEAPONS[weapon];
    const pen = armorPenOverride ?? spec.armorPen;
    const { hpLoss, armorLoss } = computeArmorDamage(amount, target.armor, pen, isLeg);
    target.armor = Math.max(0, target.armor - armorLoss);
    const before = target.health;
    if (hpLoss > 0 && this.temporal?.operator === target.id) {
      this.temporal.cancel();
      target.operating = false;
    }
    target.health -= hpLoss;
    target.hitFlinch = headshot || (!isBlast && spec.id === 5) ? 1.0 : 0.72;
    /* A body cannot damage-credit or assist itself. */
    if (attackerId !== target.id && attackerId !== BLAST_REF) {
      this.creditDamage(attackerId, Math.min(hpLoss, before));
      this.recordHurt(target.id, attackerId);
    }
    if (attackerIsPlayer) {
      this.mansion?.met();
      this.vibrate(spec.id === 5 ? 24 : 12);
      this.spottedUntil.set(target.id, Math.max(this.spottedUntil.get(target.id) ?? 0, this.time + 2.0));
    }
    this.bots.onBotDamaged(target, fromX, fromZ);

    const shotDx = target.pos.x - fromX;
    const shotDz = target.pos.z - fromZ;
    const shotDist = Math.hypot(shotDx, shotDz);
    const sp = this.spatialOf(target.pos.x, target.pos.z);

    // Non-lethal heavy caliber hit (e.g., AWM leg shot or close Deagle): physical velocity stagger!
    if (target.health > 0 && !isBlast && spec.impactForce >= 1.8 && shotDist > 1e-3) {
      const stagger = spec.id === 5 ? 3.2 : 1.15;
      target.vel.x += (shotDx / shotDist) * stagger;
      target.vel.z += (shotDz / shotDist) * stagger;
      if (spec.id === 5) this.sound.heavyImpact(sp.dist, sp.pan, false);
    }

    if (target.health <= 0) {
      target.health = 0;
      target.alive = false;
      target.deathT = 0;
      target.deaths++;
      target.headshotDeath = headshot;
      target.deathFromX = fromX;
      target.deathFromZ = fromZ;
      target.deathZone = isBlast ? 'blast' : headshot ? 'head' : isLeg ? 'legs' : 'chest';
      if (isBlast) {
        target.deathImpulse = 0;
        target.deathLift = 0;
        target.deathHitOffset = 0;
      } else {
        // Ballistic impulse scales with caliber and attenuates smoothly over arena range
        const rangeFactor = Math.max(0.68, Math.min(1.22, 1.16 - (shotDist / 36) * 0.44));
        target.deathImpulse = spec.impactForce * rangeFactor;
        target.deathLift = spec.impactLift * rangeFactor;
        if (hitX !== undefined && hitZ !== undefined) {
          const rX = Math.cos(target.yaw);
          const rZ = -Math.sin(target.yaw);
          const lat = ((hitX - target.pos.x) * rX + (hitZ - target.pos.z) * rZ) / 0.28;
          target.deathHitOffset = Math.max(-1, Math.min(1, lat));
        } else {
          target.deathHitOffset = 0;
        }
      }
      if (attackerIsPlayer) {
        this.playerKills++;
        this.combo = this.comboT > 0 ? this.combo + 1 : 1;
        this.comboT = COMBO_SECONDS;
        this.killConfirmT = this.combo > 1 ? 0.9 : 0.45;
        this.mansion?.onKill({
          label: weaponLabelOverride ?? '',
          grounded: this.body.grounded || this.body.swimming,
          through: weaponLabelOverride ? [] : this.shotPath.passes.map((s) => SOLIDS[s.index]?.name ?? ''),
          victim: target.pos,
        });
        this.vibrate(spec.id === 5 ? 45 : 30);
        this.sound.killConfirm(headshot, !isBlast && spec.id === 5);
      } else {
        const killer = this.botById(attackerId);
        if (killer && killer !== target) killer.kills++;
      }
      this.mansion?.onDeath(target.id, target.pos.x, target.pos.y, target.pos.z);
      if (attackerId !== BLAST_REF && attackerId !== target.id) this.recordKill(attackerId, target.pos, fromX, fromZ, weaponLabelOverride ?? '', spec.id);
      if (attackerId !== BLAST_REF) this.awardAssists(target.id, attackerId);
      if (!isBlast && spec.id === 5) {
        this.sound.heavyImpact(sp.dist, sp.pan, true);
      }
      this.sound.deathAt(sp.dist, sp.pan);
      this.pushFeed(
        attackerName,
        target.name,
        weaponLabelOverride ?? spec.short,
        headshot,
        attackerTeam,
        target.team,
      );
      if (this.settings.mode === 'FFA') {
        if (attackerIsPlayer) this.scoreCT = this.playerKills;
      } else if (this.settings.mode === 'TDM' && attackerId !== BLAST_REF) {
        if (attackerTeam === 'CT') this.scoreCT++;
        else this.scoreT++;
      }
      this.checkMatchEnd();
    }
    return true;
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

  private onBotFired(
    bot: Bot,
    tx: number,
    ty: number,
    tz: number,
    hitWorld: boolean,
    nx: number,
    ny: number,
    nz: number,
  ): void {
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
    let endX = tx;
    let endY = ty;
    let endZ = tz;
    if (hitWorld) {
      const bdx = tx - ox;
      const bdy = ty - oy;
      const bdz = tz - oz;
      const blen = Math.hypot(bdx, bdy, bdz);
      const bx = blen > 0.2 ? bdx / blen : 0;
      const by = blen > 0.2 ? bdy / blen : 0;
      const bz = blen > 0.2 ? bdz / blen : 0;
      const bHit =
        blen > 0.2 ? this.staticScene.raycastBrazier(ox, oy, oz, bx, by, bz, blen) : null;
      /* Floor rifles in the line of fire are kicked by bot rounds too. */
      const pHit =
        blen > 0.2 && !bHit ? this.staticScene.raycastPickup(ox, oy, oz, bx, by, bz, blen) : null;
      if (bHit) {
        endX = bHit.x;
        endY = bHit.y;
        endZ = bHit.z;
        if (bHit.intact) {
          if (this.staticScene.destroyBrazier(bHit.index, bx, by, bz)) {
            this.effects.spawnImpact(bHit.x, bHit.y, bHit.z, -bx, -by, -bz, 'stone');
            const bsp = this.spatialOf(bHit.x, bHit.z);
            this.sound.brazierDestroy(bsp.dist, bsp.pan);
          }
        } else {
          /* Fallen lamp: bot rounds kick it too, so it never sits inert. */
          this.staticScene.kickBrazier(bHit.index, bHit.part, bx, by, bz, spec.damage);
          this.effects.spawnImpact(bHit.x, bHit.y, bHit.z, -bx, -by, -bz, 'stone');
          const bsp = this.spatialOf(bHit.x, bHit.z);
          this.sound.stoneChip(bsp.dist, bsp.pan);
        }
      } else if (pHit) {
        endX = pHit.x;
        endY = pHit.y;
        endZ = pHit.z;
        this.staticScene.kickPickup(pHit.index, bx, by, bz, spec.damage, pHit.x, pHit.y, pHit.z);
        this.effects.spawnImpact(pHit.x, pHit.y, pHit.z, -bx, -by, -bz, 'metal');
        const psp = this.spatialOf(pHit.x, pHit.z);
        this.sound.metalHit(psp.dist, psp.pan);
      } else {
        const invL = blen > 0.2 ? 1 / blen : 0;
        const botWall =
          invL > 0
            ? traceShot(ox, oy, oz, bdx * invL, bdy * invL, bdz * invL, blen + 0.35, SOLIDS, bot.weapon, this.scratchNormal, this.botWallPath)
            : null;
        if (
          botWall &&
          botWall.surface === 'solid' &&
          botWall.index >= 0 &&
          SOLIDS[botWall.index].kind === 'stone'
        ) {
          const wRes = this.staticScene.damageWall(
            botWall.index,
            tx,
            ty,
            tz,
            nx,
            ny,
            nz,
            bdx * invL,
            bdy * invL,
            bdz * invL,
            spec.damage,
            bot.weapon,
          );
          if (wRes.broke) {
            this.effects.spawnImpact(wRes.impactX, wRes.impactY, wRes.impactZ, nx, ny, nz, 'stone');
            const wsp = this.spatialOf(wRes.impactX, wRes.impactZ);
            this.sound.stoneBreak(wsp.dist, wsp.pan);
          } else if (wRes.layer === 'brick') {
            this.effects.spawnImpact(wRes.impactX, wRes.impactY, wRes.impactZ, nx, ny, nz, 'brick');
            this.effects.spawnDecal(wRes.impactX, wRes.impactY, wRes.impactZ, nx, ny, nz);
          } else {
            this.effects.spawnImpact(tx, ty, tz, nx, ny, nz, 'stone');
            this.effects.spawnDecal(tx, ty, tz, nx, ny, nz);
            const wsp = this.spatialOf(tx, tz);
            this.sound.stoneChip(wsp.dist, wsp.pan);
          }
        } else {
          const bKind =
            botWall && botWall.surface === 'solid' && botWall.index >= 0
              ? SOLIDS[botWall.index].kind
              : 'stone';
          this.effects.spawnImpact(tx, ty, tz, nx, ny, nz, bKind);
          this.effects.spawnDecal(tx, ty, tz, nx, ny, nz);
        }
      }
    }
    this.effects.spawnTracer(ox, oy, oz, endX, endY, endZ, spec.tracerColor);
    if (this.bomb) this.plays.shot({ t: this.time, ox, oy, oz, ex: endX, ey: endY, ez: endZ, color: spec.tracerColor, weapon: bot.weapon, by: bot.id });
    const sp = this.spatialOf(ox, oz);
    this.sound.shotAt(bot.weapon, false, sp.dist, sp.pan);
    this.spottedUntil.set(bot.id, this.time + 1.5);
    this.mansion?.onShotHeard(bot.pos.x, bot.pos.y, bot.pos.z);
    this.bots.alertBots(ox, oz, this.world, bot.team, 1.0, bot.pos.y);
  }

  /** A bot's shotgun: all its pellets, and one bang. */
  private onBotPellets(bot: Bot, shot: readonly Pellet[], ox: number, oy: number, oz: number): void {
    const m = this.scratchMuzzle;
    if (!this.botModels.get(bot.id)?.getMuzzleWorldPos(m)) {
      m.x = ox;
      m.y = oy - 0.12;
      m.z = oz;
    }
    const { x, y, z } = m;
    this.landPellets(shot, ox, oy, oz, x, y, z, bot.id);
    const sp = this.spatialOf(x, z);
    this.sound.shotAt(SHOTGUN, false, sp.dist, sp.pan);
    this.sound.pumpAt(sp.dist, sp.pan);
    this.spottedUntil.set(bot.id, this.time + 1.5);
    this.mansion?.onShotHeard(bot.pos.x, bot.pos.y, bot.pos.z);
    this.bots.alertBots(x, z, this.world, bot.team, 1.0, bot.pos.y);
  }

  private onBotStep(bot: Bot, direction: Direction): void {
    const { x, y, z } = bot.pos;
    const sp = this.spatialOf(x, z);
    if (sp.dist >= 18 || this.mansion?.reactive.noisyAt(x, z)) return;
    const listener = this.body.pos;
    const blocked = !this.hasClearPath(listener.x, listener.y + this.body.eye, listener.z, x, y + 0.24, z);
    const path = stepPath(sp.dist, sp.pan, y - listener.y, blocked);
    this.sound.footstepAt(path, this.footing(bot.pos, BOT_RADIUS), direction);
  }

  /* -------------------------------------------------------------- match */
  private getFfaLeader(): {
    name: string;
    kills: number;
    tied: boolean;
    runnerUpName: string;
    runnerUpKills: number;
  } {
    let topName = 'YOU';
    let topKills = this.playerKills;
    let tied = false;
    let botTopName = '—';
    let botTopKills = -1;
    for (const b of this.bots.bots) {
      if (b.kills > botTopKills) {
        botTopKills = b.kills;
        botTopName = b.name;
      }
      if (b.kills > topKills) {
        topKills = b.kills;
        topName = b.name;
        tied = false;
      } else if (b.kills === topKills) {
        tied = true;
      }
    }
    return {
      name: topName,
      kills: topKills,
      tied,
      runnerUpName: botTopName,
      runnerUpKills: Math.max(0, botTopKills),
    };
  }

  private isRoundMode(): boolean {
    return this.settings.mode === 'ELIMINATION';
  }

  private initialClockSeconds(): number {
    return this.isRoundMode() ? ELIM_ROUND_SECONDS : TIMED_MATCH_SECONDS;
  }

  private checkMatchEnd(): void {
    if (this.matchOver) return;
    if (this.settings.mode === 'ELIMINATION') {
      // Only ends via beginNextRound(), or immediately if a live Pause Settings edit lowers roundLimit.
      if (this.roundState === 'LIVE') {
        const limit = this.settings.roundLimit;
        if (this.scoreCT >= limit) this.endMatch('COUNTER-TERRORISTS');
        else if (this.scoreT >= limit) this.endMatch('TERRORISTS');
      }
      return;
    }
    const limit = this.settings.scoreLimit;
    if (this.settings.mode === 'FFA') {
      const leader = this.getFfaLeader();
      this.scoreCT = this.playerKills;
      this.scoreT = leader.kills;
      if (leader.kills >= limit) {
        this.endMatch(leader.name);
      }
      return;
    }
    if (this.scoreCT >= limit || this.scoreT >= limit) {
      this.endMatch(this.scoreCT >= limit ? 'COUNTER-TERRORISTS' : 'TERRORISTS');
    }
  }

  private endMatch(winner: string): void {
    if (this.bomb && this.bomb.phase !== 'over') {
      if (!this.finaleWinner) this.startFinale(winner);
      return;
    }
    this.matchOver = true;
    this.winner = winner;
    this.roundState = 'MATCH_OVER';
    this.roundBanner = '';
    this.paused = true;
    this.pausedRenderDirty = true;
    this.keys.clear();
    this.fireHeld = false;
    this.rmbHeld = false;
    this.zoomHeld = false;
    this.jumpQueued = false;
    this.clearTouchState();
    this.clearPlayerFlash();
    this.sound.setAmbience(false);
    this.sound.stopMusic();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.onMatchOver(winner);
  }

  private updateMatch(dt: number): void {
    if (this.finaleWinner) {
      this.bomb?.updateFinale(dt);
      return;
    }
    this.matchTime += dt;

    if (this.roundState === 'ROUND_OVER') {
      this.roundOverT -= dt;
      if (this.settings.nuclearEvent) this.bomb?.updateBreak(dt, this.matchProgress());
      if (this.roundOverT <= 0) this.beginNextRound();
      return;
    }
    if (this.roundState !== 'LIVE') return;

    this.roundTime -= dt;

    if (this.settings.mode === 'ELIMINATION') {
      let ctAlive = this.alive ? 1 : 0;
      let tAlive = 0;
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (!b.alive) continue;
        if (b.team === 'CT') ctAlive++;
        else tAlive++;
      }
      if (ctAlive === 0 || tAlive === 0 || this.roundTime <= 0) {
        if (ctAlive > tAlive) {
          this.scoreCT++;
          this.roundBanner =
            this.scoreCT >= this.settings.roundLimit
              ? 'COUNTER-TERRORISTS WIN THE MATCH'
              : 'COUNTER-TERRORISTS WIN THE ROUND';
          this.sound.roundBell(true);
        } else if (tAlive > ctAlive) {
          this.scoreT++;
          this.roundBanner =
            this.scoreT >= this.settings.roundLimit
              ? 'TERRORISTS WIN THE MATCH'
              : 'TERRORISTS WIN THE ROUND';
          this.sound.roundBell(false);
        } else {
          this.roundBanner = 'ROUND DRAW';
          this.sound.roundBell(false);
        }
        this.roundState = 'ROUND_OVER';
        this.roundOverT = Math.max(
          ROUND_BREAK,
          this.settings.nuclearEvent ? (this.bomb?.roundDecided(this.matchProgress()) ?? 0) : 0,
        );
      }
      return;
    }

    /* TDM & FFA are continuous matches with zero rounds or intermissions.
       First team / combatant to scoreLimit wins immediately; on clock expiry the match ends directly. */
    if (this.roundTime <= 0) {
      if (this.settings.mode === 'FFA') {
        const leader = this.getFfaLeader();
        this.sound.roundBell(leader.name === 'YOU' && !leader.tied);
        this.endMatch(leader.tied ? 'DRAW' : leader.name);
      } else {
        this.sound.roundBell(this.scoreCT >= this.scoreT);
        this.endMatch(
          this.scoreCT === this.scoreT
            ? 'DRAW'
            : this.scoreCT > this.scoreT
              ? 'COUNTER-TERRORISTS'
              : 'TERRORISTS',
        );
      }
      return;
    }

    if (this.settings.nuclearEvent) this.bomb?.update(dt, this.matchProgress());

    if (!this.alive) {
      this.respawnIn -= dt;
      if (this.respawnIn <= 0) {
        this.spawnPlayer(false);
        this.refillAll();
      }
    }
    for (const b of this.bots.bots) {
      if (b.alive) continue;
      // Stagger respawns across a second so a 20-body lobby does not all
      // re-enter the spawn pool on the same tick.
      if (b.deathT > RESPAWN_TIME + (b.id % 5) * 0.25) {
        const pool =
          this.settings.mode === 'FFA' ? ALL_SPAWNS : b.team === 'CT' ? CT_SPAWNS : T_SPAWNS;
        const s = this.pickSafeSpawn(pool, b.team, b.id);
        this.resetBotAtSpawn(b, s, this.spawnProtection(true));
      }
    }
  }

  /* --------------------------------------------------------------- bomb */
  private matchProgress(): MatchProgress {
    if (this.isRoundMode()) {
      // Round clocks restart, so only the score moves the story along.
      return { leader: Math.max(this.scoreCT, this.scoreT), limit: this.settings.roundLimit, timeLeft: TIMED_MATCH_SECONDS };
    }
    const leader = this.settings.mode === 'FFA' ? this.getFfaLeader().kills : Math.max(this.scoreCT, this.scoreT);
    return { leader, limit: this.settings.scoreLimit, timeLeft: this.roundTime };
  }

  private tell(title: string, detail: string, seconds = STORY_SECONDS): void {
    this.storyLine = { title, detail, until: this.time + seconds };
  }

  /** The party song follows the bomb: where it has got to, and how close its speakers are. */
  private playMusic(): void {
    const b = this.bomb;
    if (!b) return;
    const p = this.body.pos;
    this.sound.musicUpdate({
      moment: b.phase === 'over' ? 'off' : b.phase,
      countdown: b.countdown,
      progress: b.progress,
      slipping: b.slipT >= 0,
      near: Math.max(0, 1 - Math.hypot(p.x, p.z - 2) / 34),
    });
  }

  private shake(amount: number): void {
    if (!this.settings.reducedFx) this.quake = Math.max(this.quake, amount);
  }

  private onBombCue(cue: BombCue, slip: number): void {
    switch (cue) {
      case 'siren':
        this.sound.siren();
        this.mansion?.onSiren();
        if (this.combatLive) this.bots.startEvacuation();
        break;
      case 'plane':
        this.sound.planePass(this.isRoundMode() ? 2 : 1);
        break;
      case 'drop':
        this.sound.bombDrop(this.isRoundMode() ? 5 : 10);
        break;
      case 'piano':
        this.sound.stopSiren();
        this.sound.lastPiano(this.isRoundMode() ? 2 : 1);
        break;
      case 'detonate':
        this.detonate();
        break;
      case 'shockwave':
        this.shove();
        break;
      case 'freeze':
        this.quake = 0;
        this.sound.timeStops();
        this.tell('TIME STOPPED', 'The blast froze halfway. Keep fighting.');
        break;
      case 'slip-warning':
        this.sound.slipWarning();
        if (this.bomb?.backward) this.tell('TIME IS RUNNING BACK', slip === 1 ? 'The car is about to lift off the terrace' : slip === 2 ? 'The water is about to go back up' : 'The path over the crater is coming back', SLIP_WARNING + 0.2);
        else this.tell('TIME IS SLIPPING', slip === 1 ? 'A car is about to hit the terrace' : slip === 2 ? 'The water is about to fall' : 'The path over the crater is about to go', SLIP_WARNING + 0.2);
        break;
      case 'slip':
        this.sound.timeSlips();
        this.mansion?.onSlip();
        this.shake(0.4);
        // Running back, the car and the water return as they set off; the slab only once it lands.
        if (this.bomb?.backward) {
          if (slip < 3) this.changeStage(slip);
        } else if (slip === 3) this.changeStage(4);
        break;
      case 'slip-landed':
        if (this.bomb?.backward) {
          if (slip === 3) this.changeStage(3);
        } else if (slip < 3) this.changeStage(slip + 1);
        this.shake(0.3);
        break;
      case 'finale':
        if (this.bomb?.rewinding) this.sound.slipWarning();
        else this.sound.finale();
        break;
      case 'rewound':
        this.changeStage(0);
        this.staticScene.staged?.setStage(0);
        if (this.silly !== 'bomb-first') this.mansion?.secrets.rewound();
        this.sound.timeStops();
        this.tell('8:18', 'Somebody finally stopped it.', 4);
        break;
      case 'over':
        if (!this.startReplay()) this.endMatch(this.finaleWinner);
        break;
    }
  }

  /** The flash: everyone in the house dies, and under the white the mansion is swapped for its ruin. */
  private detonate(): void {
    this.sound.nuke();
    this.shake(1);
    this.vibrate(220);
    if (this.alive && inDanger(this.body.pos.x, this.body.pos.y + 0.1, this.body.pos.z)) {
      this.cancelSpawnProtection();
      this.damagePlayer(9999, false, false, this.weaponId, 'THE BOMB', 'T', BLAST_REF, BLAST.x, BLAST.z, 'BLAST', 1);
    }
    for (const b of this.bots.bots) {
      if (inDanger(b.pos.x, b.pos.y + 0.1, b.pos.z)) {
        if (b.alive) {
          if (!keepsSpawnShield(this.settings.mode, b.deaths)) b.spawnProtect = 0;
          this.damageBot(b, 9999, false, false, b.weapon, 'THE BOMB', 'T', BLAST_REF, false, BLAST.x, BLAST.z, 'BLAST', 1);
        }
        if (!b.alive) this.vaporised.add(b.id);
      } else if (b.alive) {
        this.bots.applyFlash(b, 1.4, BLAST.x, BLAST.z);
      }
    }
    this.effects.reset();
    this.changeStage(1);
  }

  /** Swap the layout and make sure nobody ends up inside something that landed. */
  private changeStage(stage: number): void {
    const before = ACTIVE_MAP;
    setMapStage(stage);
    if (ACTIVE_MAP === before) return;
    this.temporal?.history.clear();
    // The ground they burned on may be gone.
    this.fires.clear();
    this.world.solids = SOLIDS;
    const inHouse = before.danger;
    this.grenades.relocate(SOLIDS, (x, y, z) =>
      inHouse.some((r) => x > r.minX && x < r.maxX && y > r.minY && y < r.maxY && z > r.minZ && z < r.maxZ));
    this.staticScene.staged?.setStage(stage);
    this.body.climb = null;
    this.mansion?.onStage(stage);
    this.viewmodel.setEnvironment(this.scene.environment ?? this.envMap);
    if (this.alive) {
      const p = this.body.pos;
      const free = freeSpot(SOLIDS, p.x, p.y, p.z, PLAYER_RADIUS, this.body.height);
      p.x = this.prevPos.x = free.x;
      p.z = this.prevPos.z = free.z;
    }
    this.bots.onMapSwap(SOLIDS);
  }

  /** The shock front pushes, and never hurts. */
  private shove(): void {
    const push = (pos: { x: number; z: number }, vel: { x: number; z: number }): void => {
      const dx = pos.x - BLAST.x;
      const dz = pos.z - BLAST.z;
      const d = Math.hypot(dx, dz) || 1;
      const v = SHOVE_SPEED * Math.max(0, 1 - d / SHOVE_RANGE);
      vel.x += (dx / d) * v;
      vel.z += (dz / d) * v;
    };
    if (this.alive) push(this.body.pos, this.body.vel);
    for (const b of this.bots.bots) if (b.alive) push(b.pos, b.vel);
  }

  /** The match is decided: controls off, and the blast finishes in one last shot. */
  private startFinale(winner: string): void {
    this.mansion?.vehicles.leave();
    this.finaleWinner = winner;
    this.roundState = 'MATCH_OVER';
    this.roundBanner = '';
    this.storyLine = null;
    this.keys.clear();
    this.clearTouchState();
    this.fireHeld = false;
    this.rmbHeld = false;
    this.zoomHeld = false;
    this.jumpQueued = false;
    this.scoped = 0;
    this.pendingRescope = 0;
    this.clearPlayerFlash();
    this.onFinale?.();
    if (this.bomb && !this.settings.nuclearEvent) {
      // Preserve the best-play replay even when the mansion stays intact.
      this.bomb.phase = 'over';
      if (!this.startReplay()) this.endMatch(winner);
      return;
    }
    this.bomb?.startFinale(this.silly === 'bomb-first' || (this.mansion?.secrets.rewindDue ?? false));
  }

  /** Fireworks every twenty seconds until the bomb; in the dark between them bots see less far. */
  private stepNight(dt: number): void {
    const show = this.mansion?.reactive;
    if (!show) return;
    const before = this.bomb?.phase === 'party' || this.bomb?.phase === 'siren';
    if (before && (this.fireworksIn -= dt) <= 0) {
      this.fireworksIn = 20;
      show.skyShow(3);
    }
    this.world.sight = show.rocketsT > 0 ? 58 : 40;
  }

  /** Bomb first: the house is already gone when the match opens. */
  private applySilly(): void {
    if (!this.settings.nuclearEvent || this.silly !== 'bomb-first') return;
    this.changeStage(4);
    this.spawnPlayer(true);
    this.buildBots();
    this.tell('BOMB FIRST', 'Time runs backwards. The match ends with the house whole.', 8);
  }

  private createTimeline(): BombEvent {
    const mode = this.silly === 'broken' ? 'broken' : this.silly === 'bomb-first' ? 'reversed' : 'normal';
    return new BombEvent((cue, slip) => this.onBombCue(cue, slip), mode);
  }

  private resetBomb(): void {
    this.finaleWinner = '';
    this.storyLine = null;
    this.vaporised.clear();
    this.quake = 0;
    if (!this.bomb) return;
    this.sound.stopStory();
    this.sound.stopMusic();
    this.clearReplay();
    this.video.clear();
    this.plays.reset();
    this.lastFrame = null;
    this.daresSeen = 0;
    this.bomb.reset();
    this.changeStage(0);
    this.staticScene.staged?.setStage(0);
    this.mansion?.reset();
  }

  private bombVeil(): number {
    const b = this.bomb;
    if (!b || this.replay || b.phase === 'party' || b.phase === 'over') return 0;
    if (b.phase === 'siren') return Math.max(0, 1 - b.countdown / 0.15);
    const flash = Math.pow(Math.max(0, Math.min(1, 1 - (b.sinceFlash - 0.5) / 0.95)), 1.4);
    // Backwards there is no white ending, only a blink as the house comes back.
    if (b.rewinding) return Math.min(1, Math.max(0, 1 - Math.abs(b.finaleT - REWIND_AT) / 0.35));
    // White by the time the fire reaches the camera.
    const end = b.phase === 'finale' ? Math.max(0, (b.finaleT - FINALE_SECONDS + 1.1) / 0.6) : 0;
    return Math.min(1, Math.max(flash, end));
  }

  private story(): HudSnapshot['story'] {
    const b = this.bomb;
    if (!b) return null;
    if (this.replay) {
      const { star, why } = this.replay.clip;
      const who = star === PLAYER_REF ? 'YOU' : (this.botById(star)?.name ?? 'BOT');
      return { title: why ? 'BEST PLAY' : 'THE WINNING KILL', detail: `${who}${why ? ` · ${why}` : ''} — press anything to skip`, seconds: null, danger: false };
    }
    if (b.phase === 'siren') {
      const p = this.body.pos;
      const inside = this.alive && inDanger(p.x, p.y + 0.1, p.z);
      if (this.isRoundMode()) {
        // It falls in the break between rounds, when nobody can be hurt.
        return { title: 'BOMB INCOMING', detail: 'The next round starts in what is left', seconds: Math.ceil(b.countdown / 2), danger: false };
      }
      const seconds = Math.ceil(b.countdown);
      return inside
        ? { title: 'GET OUT OF THE HOUSE', detail: 'Everyone inside dies', seconds, danger: true }
        : { title: 'BOMB INCOMING', detail: 'Safe here. Stay out of the house.', seconds, danger: false };
    }
    if (!this.storyLine || this.time > this.storyLine.until) return null;
    return { title: this.storyLine.title, detail: this.storyLine.detail, seconds: null, danger: b.warning > 0 };
  }

  private resetBotAtSpawn(
    b: Bot,
    s: SpawnPoint,
    spawnProtect: number,
  ): void {
    this.vaporised.delete(b.id);
    b.pos.x = s.x;
    b.pos.z = s.z;
    b.pos.y = s.y ?? 0;
    b.vel.y = 0;
    b.prevPos.x = s.x;
    b.prevPos.z = s.z;
    b.prevPos.y = b.pos.y;
    b.vel.x = 0;
    b.vel.z = 0;
    b.yaw = s.yaw;
    b.prevYaw = s.yaw;
    b.pitch = 0;
    b.hitFlinch = 0;
    b.health = 100;
    b.armor = 100;
    b.alive = true;
    b.deathT = 0;
    b.deathZone = 'chest';
    b.deathImpulse = 0;
    b.deathLift = 0;
    b.deathHitOffset = 0;
    b.deathKickX = 0;
    b.deathKickY = 0;
    b.deathKickZ = 0;
    b.crouch = 0;
    b.crouchWanted = false;
    b.height = H_STAND;
    b.eye = EYE_STAND;
    b.mag = WEAPONS[b.weapon].mag;
    b.reserve = WEAPONS[b.weapon].reserve;
    b.reloadT = 0;
    b.recoilPitch = 0;
    b.recoilYaw = 0;
    b.recoilHeat = 0;
    b.shotIndex = 0;
    b.hasTarget = false;
    b.targetVisible = false;
    b.targetBot = null;
    b.lastTargetBot = null;
    b.lastTargetIsPlayer = false;
    b.lastKnownT = 99;
    b.state = 'PATROL';
    b.stateT = 0;
    b.path.length = 0;
    b.pathIdx = 0;
    b.goalNode = -1;
    b.stuckX = s.x;
    b.stuckZ = s.z;
    b.stuckT = 0;
    b.stuckN = 0;
    b.leaveAt = -1;
    b.blindedT = 0;
    b.hearingCooldown = 0;
    b.scopeSettleT = 0;
    b.coverPeekT = 0;
    b.aimJitterYaw = 0;
    b.aimJitterPitch = 0;
    b.spawnProtect = spawnProtect;
    /* A bot killed mid-burst used to respawn still "alerted", with a stale fire
       delay and a half-spent burst — so it opened the next round already hunting. */
    b.alerted = 0;
    b.fireCooldown = 0.35;
    b.reactionT = 0;
    b.burstLeft = 3;
    b.burstPause = 0;
    b.blindFireT = 0;
    b.blindPeak = 0;
    b.aimReady = false;
    b.holdFire = false;
    b.aimHigh = false;
    b.lastShotAt = -99;
    b.lostT = 0;
    b.targetChestVisible = true;
    b.targetIsPlayer = false;
    this.botModels.get(b.id)?.reset();
  }

  private beginNextRound(): void {
    const limit = this.settings.roundLimit;

    if (this.settings.mode === 'ELIMINATION') {
      if (this.scoreCT >= limit) {
        this.endMatch('COUNTER-TERRORISTS');
        return;
      }
      if (this.scoreT >= limit) {
        this.endMatch('TERRORISTS');
        return;
      }
    }

    this.round++;
    this.roundTime = this.initialClockSeconds();
    this.roundState = 'LIVE';
    this.roundBanner = '';
    this.startNewRound();
  }

  private startNewRound(): void {
    this.resetTemporal();
    this.spawnPlayer(true);
    this.refillAll();
    this.killfeed.length = 0;
    this.damageArcs.length = 0;
    this.hurtLog.clear();
    this.spottedUntil.clear();
    this.effects.reset();
    this.grenades.reset();
    this.fires.clear();
    this.staticScene.reset();
    const ffa = this.settings.mode === 'FFA';
    const ffaSlots = this.shuffleIndices(ALL_SPAWNS.length, 0);
    const ctSlots = this.shuffleIndices(CT_SPAWNS.length, 0);
    const tSlots = this.shuffleIndices(T_SPAWNS.length);
    let ctIdx = 0;
    let tIdx = 0;
    let allIdx = 0;

    for (const b of this.bots.bots) {
      const s = ffa
        ? ALL_SPAWNS[ffaSlots[allIdx++ % ffaSlots.length]]
        : b.team === 'CT'
          ? CT_SPAWNS[ctSlots[ctIdx++ % ctSlots.length]]
          : T_SPAWNS[tSlots[tIdx++ % tSlots.length]];
      this.resetBotAtSpawn(b, s, 0.8);
    }
  }

  private refillAll(): void {
    for (const id of WEAPON_ORDER) {
      this.weapons[id].mag = WEAPONS[id].mag;
      this.weapons[id].reserve = WEAPONS[id].reserve;
    }
  }

  /* --------------------------------------------------------------- tick */
  private lookSensitivity(): number {
    const zoomScale = this.scoped > 0
      ? Math.tan(this.effectiveFov() * DEG / 2) / Math.tan(this.hipFov() * DEG / 2)
      : 1;
    return LOOK_UNIT * this.settings.sensitivity * (zoomScale * this.settings.zoomSensRatio) * this.aimScale;
  }

  private fixedStep(dt: number): void {
    this.time += dt;
    if (this.replay) {
      this.stepReplay(dt);
      return;
    }
    if (this.temporal) this.stepTemporal(this.temporal, dt);
    const after = this.bomb?.phase === 'blast' || this.bomb?.phase === 'frozen' || this.bomb?.phase === 'finale';
    this.body.floaty = this.silly === 'moon' && after;
    if (this.silly === 'stopwatch' && this.alive && !this.stopwatchOut && !this.finaleWinner) this.drawStopwatch();
    if (this.night) this.stepNight(dt);
    if ((this.coverCheck -= dt) <= 0) {
      this.coverCheck = 0.2;
      const { x, y, z } = this.body.pos;
      this.sound.setSheltered(!ACTIVE_MAP.outdoor || solidsNear(SOLIDS, x, z).some(b =>
        !b.unseen && b.minY > y + 1 && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ));
    }

    /* mouse look */
    if (this.alive) {
      this.aimScale = this.helpAim(dt);
      const sens = this.lookSensitivity();
      this.baseYaw -= this.mouseDx * sens;
      this.basePitch -= this.mouseDy * sens;
      this.basePitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.basePitch));
      this.lookIdle += dt;
      if (this.mouseDx !== 0 || this.mouseDy !== 0) {
        this.lookIdle = 0;
        this.viewmodel.addSway(
          Math.max(-36, Math.min(36, -this.mouseDx * 0.45)),
          Math.max(-36, Math.min(36, this.mouseDy * 0.45)),
        );
      }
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
    this.killConfirmT = Math.max(0, this.killConfirmT - dt);
    this.hurtFlashT = Math.max(0, this.hurtFlashT - dt);
    this.grenadePickupT = Math.max(0, this.grenadePickupT - dt);
    this.flashedConfirmT = Math.max(0, this.flashedConfirmT - dt);
    this.playerSpawnProtect = tickSpawnShield(this.playerSpawnProtect, dt);
    if (ACTIVE_MAP.lively && this.playerSpawnProtect > 0 && Math.hypot(this.body.pos.x - this.spawnAt.x, this.body.pos.z - this.spawnAt.z) > PROTECT_RANGE) this.cancelSpawnProtection();
    this.comboT = Math.max(0, this.comboT - dt);
    const punchDecay = Math.exp(-12 * dt);
    this.hurtPunchPitch *= punchDecay;
    this.hurtPunchRoll *= punchDecay;

    /* M84 player stun curve & disorientation sway */
    let stunSlow = 1.0;
    if (this.flashDur > 0 && this.flashAge < this.flashDur) {
      this.flashAge += dt;
      const frac = Math.min(1, this.flashAge / this.flashDur);
      const rem = 1 - frac;
      // Subtle concussive movement shock during the first ~1.2 s of a close direct flash
      if (this.flashPeak > 0.55 && this.flashAge < 1.2) {
        stunSlow = 0.78 + 0.22 * (this.flashAge / 1.2);
      }
      const swayAmp = this.flashPeak * rem * rem;
      this.flashSwayRoll = Math.sin(this.flashAge * 4.4) * 0.055 * swayAmp;
      this.flashSwayPitch = Math.cos(this.flashAge * 3.1) * 0.024 * swayAmp;
    } else {
      this.flashSwayRoll *= Math.exp(-10 * dt);
      this.flashSwayPitch *= Math.exp(-10 * dt);
    }

    if (this.boltTimer <= 0 && this.pendingRescope > 0) {
      if (this.zoomHeld && this.weaponId === 5) this.scoped = this.pendingRescope;
      this.pendingRescope = 0;
    }

    const handling = this.temporal?.handling(PLAYER_REF, 'CT') ?? 1;
    this.stepShotgun(this.viewmodel.shotgun.loading ? dt * handling : dt);
    if (this.reloadTimer > 0 && spec.id !== SHOTGUN) {
      // Use the same clock as the hand animation so interruptions stop the remaining cues.
      const before = 1 - this.reloadTimer / this.reloadTotal;
      this.reloadTimer -= dt * handling;
      const after = 1 - this.reloadTimer / this.reloadTotal;
      if (before < PULL_START && after >= PULL_START) this.sound.reloadAction('release', spec.id);
      if (before < SWAP_OUT && after >= SWAP_OUT) this.sound.reloadAction('pouch', spec.id);
      if (before < SEATED && after >= SEATED) this.sound.reloadAction('seat', spec.id);
      if (before < 0.82 && after >= 0.82) this.sound.reloadAction('grip', spec.id);
      if (this.reloadTimer <= 0) {
        const need = spec.mag - this.mag;
        const take = Math.min(need, this.reserve);
        this.mag += take;
        this.reserve -= take;
        this.reloadTimer = 0;
        this.shotIndex = 0;
        /* Seamlessly raise back into ADS if physical RMB is still held after reload. */
        if (this.rmbHeld && !this.touchMode && this.alive && !this.activeGrenade && this.weaponId !== 5) {
          this.scoped = 1;
        }
      }
    }

    /* movement */
    if (this.alive && !this.finaleWinner && this.mansion && this.driving()) {
      const on = (code: string): number => (this.keys.has(code) ? 1 : 0);
      const { pedals } = this.mansion;
      pedals.gas = this.touchMoveActive ? this.touchMoveY : on('KeyW') - on('KeyS');
      pedals.steer = this.touchMoveActive ? this.touchMoveX : on('KeyD') - on('KeyA');
      pedals.hand = this.keys.has('Space') || this.touchCrouch;
      this.jumpQueued = false;
    } else if (this.alive && !this.finaleWinner && this.mansion?.reactive.ride(dt, this.jumpQueued)) {
      this.jumpQueued = false;
    } else if (this.alive && !this.finaleWinner) {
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
      // Classic FPS stance bindings: Ctrl / C for Crouch, Shift for Silent Walk.
      const crouch =
        this.touchCrouch ||
        this.keys.has('ControlLeft') ||
        this.keys.has('ControlRight') ||
        this.keys.has('KeyC');
      const walk =
        this.touchWalk ||
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight');
      const mi = this.moveInputScratch;
      mi.wishX = wishX;
      mi.wishZ = wishZ;
      const wading = this.body.grounded && isWet(this.body.pos.x, this.body.pos.y, this.body.pos.z);
      const timeSpeed = this.temporal?.speed(PLAYER_REF, 'CT') ?? 1;
      mi.wishSpeed = spec.maxSpeed * timeSpeed * analog * stunSlow * (wading ? WADE_SPEED : 1);
      mi.jump = this.jumpQueued;
      mi.crouch = crouch;
      mi.walk = walk;
      mi.scoped = this.scoped > 0;
      mi.maxSpeed = spec.maxSpeed * timeSpeed;
      const pos = this.body.pos;
      mi.agile = ACTIVE_MAP.lively;
      mi.grab = this.keys.has('Space');
      mi.surface = deepSurface(pos.x, pos.y, pos.z);
      if (this.body.swimming) {
        // Jump rises, crouch dives, and swimming forward follows your eyes.
        const up = this.keys.has('Space') || this.jumpQueued ? 1 : 0;
        const look = Math.abs(this.basePitch) > 0.35 ? forward * Math.sin(this.basePitch) * 1.3 : 0;
        mi.swimY = up || crouch ? up - (crouch ? 1 : 0) : look;
      } else {
        mi.swimY = 0;
      }
      if (ACTIVE_MAP.lively && pos.y < 0.6 && pos.z > SEA_EDGE) this.body.vel.z -= (pos.z - SEA_EDGE) * 26 * dt;
      const wasSliding = this.body.slideT > 0;
      const wasClimbing = this.body.climb !== null;
      const feetX = pos.x;
      const feetZ = pos.z;
      const feetY = this.body.pos.y;
      const wasGrounded = this.body.grounded;
      stepPlayer(this.body, mi, SOLIDS, dt);
      const rise = this.body.pos.y - feetY;
      if (wasGrounded && this.body.grounded && rise !== 0 && Math.abs(rise) <= STEP_HEIGHT + 0.01) {
        this.stepLift = Math.max(-0.5, Math.min(0.5, this.stepLift - rise));
        this.prevPos.y = this.body.pos.y;
      }
      this.jumpQueued = false;
      if (!wasSliding && this.body.slideT > 0) this.sound.slide();
      const { climb } = this.body;
      if (!wasClimbing && climb) {
        this.sound.climb();
        this.viewmodel.acts.start('climb', {
          at: (out) => out.set(climb.edge.x, climb.edge.y, climb.edge.z),
          sideX: -climb.nz, sideZ: climb.nx, seconds: CLIMB_TIME[climb.kind] + 0.14,
        });
      }
      // Glass does not stop anyone who jumps at it.
      if (this.mansion && (climb || !this.body.grounded) && this.mansion.reactive.smashThrough(pos.x, pos.y, pos.z, PLAYER_RADIUS + 0.14, this.body.height)) this.vibrate(20);
      if (this.body.slideT > 0 || this.handsBusy()) {
        this.scoped = 0;
        this.pendingRescope = 0;
      }

      // Stride-synced player footsteps (silent while walking with Alt or crouching!)
      const spd = horizSpeed(this.body.vel);
      if (this.body.grounded && !climb && this.body.slideT <= 0 && this.body.landedSpeed <= 1.8 && !crouch && !walk && spd > 1.3) {
        const travel = Math.hypot(pos.x - feetX, pos.z - feetZ);
        const direction = this.gait.advance(travel, wasGrounded ? rise : 0, spd);
        if (direction) {
          const surface = this.footing(pos);
          const ground = surface === 'stepGrass' ? 0.7 : surface === 'stepGravel' ? 1.2 : surface === 'stepGlass' ? 1.5 : 1;
          this.sound.footstep(surface, wading ? 0.8 : 0.75 * ground, spd, direction);
          // Running footsteps alert nearby enemies within ~45% of gunfire hearing radius
          if (!this.mansion?.reactive.noisyAt(this.body.pos.x, this.body.pos.z)) {
            this.bots.alertBots(this.body.pos.x, this.body.pos.z, this.world, 'CT', wading ? 0.7 : 0.45 * ground, this.body.pos.y);
          }
        }
      } else {
        this.gait.reset();
      }

      // Long drops hurt: free up to 4.8 m, about 12 health per extra m/s.
      const over = this.body.landedSpeed - SAFE_LANDING_SPEED;
      if (over > 0) {
        this.damagePlayer(
          over * 12, false, false, this.weaponId, 'YOU', 'CT', PLAYER_REF,
          this.body.pos.x, this.body.pos.z, 'FALL', 1,
        );
      }

      // Landing thud + viewmodel dip
      if (this.body.landedSpeed > 1.8) {
        const landAmt = Math.min(1, this.body.landedSpeed / 7.5);
        this.gait.reset();
        this.sound.land(landAmt, this.footing(pos));
        this.viewmodel.addLandingDip(this.body.landedSpeed);
        if (this.body.landedSpeed > 3.6 && !crouch) {
          this.bots.alertBots(this.body.pos.x, this.body.pos.z, this.world, 'CT', 0.5, this.body.pos.y);
        }
      }
    } else {
      this.jumpQueued = false;
    }

    /* full-auto only — semi-auto (Deagle / AWP) requires a fresh click */
    // A thumb cannot tap like a finger on a mouse, so on a phone holding is enough for all but the AWP.
    if (this.fireHeld && this.alive && !this.activeGrenade && !this.stopwatchOut && (spec.auto || (this.touchMode && spec.id !== 5))) this.tryFire();
    else if (this.alive && this.autoFires()) this.tryFire();
    else if (this.rmbHeld && this.weaponId === KNIFE && !this.activeGrenade) this.swingKnife(true);
    const landed = this.swing.step(dt);
    if (landed) this.landKnife(landed);

    /* respawning grenade floor pads (5.0 s cooldown per pad, cap 2 per type) */
    if (this.alive) {
      const picked = this.grenades.tryCollectFloorPickup(
        this.body.pos.x,
        this.body.pos.y,
        this.body.pos.z,
        this.canTakeGrenade,
      );
      if (picked) {
        this.grenadeCounts[picked] = Math.min(GRENADE_MAX_COUNT, this.grenadeCounts[picked] + 1);
        this.grenadePickupKind = picked;
        this.grenadePickupT = 1.65;
        this.sound.grenadePickup();
        this.vibrate(10);
      }
    }

    /* live grenades, spoons, explosions & volumetric smoke simulation — frozen
       once the round is decided so a late frag cannot fight for a dead round. */
    if (this.combatLive) {
      this.grenades.update(dt);
      // Advance held items after projectiles so launch never charges the same tick twice.
      if (this.alive) this.stepHeldGrenade(dt);
      this.fires.update(dt);
    }

    /* pickups — pick closest eligible weapon in overlapping armory racks */
    if (this.alive && this.pickupCooldown <= 0) {
      let bestIdx = -1;
      let bestDist = WEAPON_PICKUP_RADIUS;
      let bestUnlock = false;
      for (let i = 0; i < PICKUPS.length; i++) {
        const p = PICKUPS[i];
        // When All Weapons is OFF, only the player's starting weapon racks refill ammo (no unlocking other guns)
        if (!this.settings.allWeapons && p.weapon !== this.settings.startWeapon) continue;
        const py = this.staticScene.pickupY(i);
        if (Math.abs(py - this.body.pos.y) > 1.8) continue;
        const px = this.staticScene.pickupX(i);
        const pz = this.staticScene.pickupZ(i);
        const d = Math.hypot(px - this.body.pos.x, pz - this.body.pos.z);
        if (d >= bestDist) continue;
        const st = this.weapons[p.weapon];
        const full = WEAPONS[p.weapon];
        const newlyUnlocked = !this.canUse(p.weapon);
        const needsAmmo = st.mag < full.mag || st.reserve < full.reserve;
        if (!newlyUnlocked && !needsAmmo) continue;
        bestIdx = i;
        bestDist = d;
        bestUnlock = newlyUnlocked;
      }
      if (bestIdx >= 0) {
        const p = PICKUPS[bestIdx];
        const st = this.weapons[p.weapon];
        const full = WEAPONS[p.weapon];
        this.unlockedWeapons.add(p.weapon);
        st.mag = full.mag;
        st.reserve = full.reserve;
        if (p.weapon === this.weaponId && this.reloadTimer > 0) {
          this.reloadTimer = 0;
          this.viewmodel.cancelReload();
        }
        this.pickupCooldown = 0.9;
        if (bestUnlock) {
          this.switchWeapon(p.weapon);
        } else {
          this.sound.ammoPickup();
        }
      }
    }

    /* bots */
    const w = this.world;
    w.playerPos = this.body.pos;
    w.playerHeight = this.body.height;
    w.playerEye = this.body.eye;
    w.playerAlive = this.alive;
    w.playerCrouch = this.body.crouching;
    w.playerYaw = this.baseYaw;
    w.mode = this.settings.mode;
    w.time = this.time;
    w.bombIn = this.bomb?.phase === 'siren' ? this.bomb.countdown : -1;
    w.hotspot = this.mansion?.hotspot() ?? null;
    w.frags = this.grenades.liveFrags();
    if (this.combatLive) {
      this.bots.update(dt, w);
      if (this.temporal?.effect === 2) this.rewindPositions(this.temporal);
    } else {
      /* Round break: the fight is frozen, but downed bodies still finish falling. */
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (!b.alive) b.deathT += dt;
      }
    }

    this.updateMatch(dt);
    if (this.mansion && this.bomb && !this.finaleWinner) {
      if (this.mansion.update(dt, this.bomb, this.story() !== null)) this.drawStopwatch();
      this.steerView(dt);
      this.world.avoid = this.mansion.stopwatch.hangingSpots();
      this.grenades.windOn = this.bomb.phase === 'party' || this.bomb.phase === 'siren';
      if (this.stopwatchOut && !this.mansion.stopwatch.heldByPlayer && this.mansion.stopwatch.hanging === 0) this.switchWeapon(this.weaponId);
      if (this.alive && this.bots.bots.some((b) => b.alive && b.targetIsPlayer && b.targetVisible)) this.mansion.met();
    }
    if (!this.alive && this.isRoundMode() && this.combatLive && !this.bots.bots.some((b) => b.alive && b.id === this.watchId)) this.watchNext();

    this.quake *= Math.exp(-1.7 * dt);

    if (this.bomb) {
      this.playMusic();
      this.recordFrame(dt);
    }

    /* ambience crackle */
    this.crackleT -= dt;
    if (this.crackleT <= 0) {
      this.crackleT = 1.6 + Math.random() * 3.4;
      if (TORCHES.length > 0) this.sound.crackle();
    }

    /* expire kill feed */
    while (this.killfeed.length > 0 && this.time - this.killfeed[0].born > 7) {
      this.killfeed.shift();
    }
    while (this.damageArcs.length > 0 && this.time - this.damageArcs[0].born > 1.4) {
      this.damageArcs.shift();
    }
  }

  private footing(pos: { x: number; y: number; z: number }, radius = PLAYER_RADIUS): Footing {
    const { x, y, z } = pos;
    if (isWet(x, y, z)) return 'stepWet';
    if (this.mansion?.reactive.onGlassUnderfoot(x, y, z)) return 'stepGlass';
    if (!ACTIVE_MAP.outdoor) return 'stepStone';
    const ground = Math.abs(y - ACTIVE_MAP.levels[1].floor) <= 0.1 ? groundFooting(x, z) : 'stepStone';
    return supportSound(solidsNear(SOLIDS, x, z), pos, radius, ground);
  }

  /** A small arrow over each teammate, so sides never depend on colour. Walls hide it. */
  private markTeam(): void {
    const on = this.settings.mode !== 'FFA' && !this.replay;
    for (const b of this.bots.bots) {
      if (b.team !== 'CT') continue;
      let s = this.teamMarks.get(b.id);
      if (!s) {
        if (!on) continue;
        s = new THREE.Sprite((this.teamMarkMat ??= teamMarkMaterial()));
        s.scale.setScalar(0.024);
        this.scene.add(s);
        this.teamMarks.set(b.id, s);
      }
      s.visible = on && b.alive;
      s.position.set(b.pos.x, b.viewY + b.height + 0.34, b.pos.z);
    }
  }

  /** The player's view turns with the car, and settles on the road when they stop looking about. */
  private steerView(dt: number): void {
    const car = this.mansion?.vehicles.driving;
    if (!car) return;
    const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
    this.baseYaw += wrap(car.yaw - car.was.yaw);
    if (this.lookIdle < 1.1) return;
    const k = 1 - Math.exp(-2.8 * dt);
    this.baseYaw += wrap(car.yaw - this.baseYaw) * k;
    this.basePitch += (-0.03 - this.basePitch) * k;
  }

  /**
   * Going down: the player's own body falls, and the view drops with it, slips out
   * and settles over it, looking past it at whoever did this. It never goes under
   * a floor, under water or behind a wall.
   */
  private fallDown(dt: number, px: number, py: number, pz: number, eye: number): void {
    const body = this.stand;
    if (this.alive || this.replay || this.finaleWinner) {
      this.deathAge = 0;
      if (body && !this.replay) body.group.visible = false;
      return;
    }
    const first = this.deathAge === 0;
    if (first) {
      this.deathYaw = this.deathView = this.baseYaw;
      body?.reset();
    }
    // Nothing is left of anybody the bomb caught.
    if (body && this.deathCard?.by !== BLAST_REF) {
      const pose = this.botPoseScratch;
      Object.assign(pose, {
        x: px, y: py, z: pz, yaw: this.deathYaw, pitch: 0, crouch: Math.max(0, Math.min(1, (1.62 - eye) / 0.5)), move: 0, phase: 0,
        speed: horizSpeed(this.body.vel), velX: this.body.vel.x, velZ: this.body.vel.z, aiming: false, weapon: this.weaponId,
        reloading: false, reloadProgress: 0, hitFlinch: 0, blinded: 0,
        dead: false, deathT: 0, deathFromX: this.playerFell.fromX, deathFromZ: this.playerFell.fromZ, deathHeadshot: this.playerFell.head,
        deathZone: this.playerFell.head ? 'head' : 'chest', deathImpulse: 2.4, deathLift: 0.4, deathHitOffset: 0,
        deathKickX: 0, deathKickY: 0, deathKickZ: 0, firing: 0, dt, skipDetail: false,
        camDist: 2, farDetailDist: this.perfProfile.botDetailDist, simpleDist: 1e6,
      } satisfies BotPose);
      // Standing for an instant, so that the fall starts from how they stood.
      if (first) body.apply(pose);
      pose.dead = true;
      pose.deathT = this.deathAge;
      body.apply(pose);
    }
    this.deathAge += Math.max(dt, 1e-3);
    const age = this.deathAge;
    const ease = (v: number): number => {
      const t = Math.max(0, Math.min(1, v));
      return t * t * (3 - 2 * t);
    };
    const wrap = (v: number): number => Math.atan2(Math.sin(v), Math.cos(v));
    const ground = (x: number, z: number, under: number): number => supportTop(solidsNear(SOLIDS, x, z), x, z, 0.12, under);

    /* Where the body lies, and the lowest the view may go there. */
    const floor = ground(px, pz, py + 0.35);
    const lowest = Math.max(floor, deepSurface(px, py + 0.1, pz) ?? -Infinity) + 0.35;
    const spot = this.deathSpot;
    if (first) spot.set(px, lowest, pz);
    if (body && !first && body.getCorpseCenter(this.corpsePosScratch) && this.corpsePosScratch.distanceTo(spot) < 6) {
      const c = this.corpsePosScratch;
      const k = 1 - Math.exp(-7 * dt);
      spot.x += (c.x - spot.x) * k;
      spot.y += (Math.max(lowest, c.y + 0.2) - spot.y) * k;
      spot.z += (c.z - spot.z) * k;
    }

    /* Turn towards the killer; the mouse still looks about. */
    const killer = this.deathCard ? this.botById(this.deathCard.by) : undefined;
    if (killer && age > 0.3) {
      const to = Math.atan2(spot.x - killer.pos.x, spot.z - killer.pos.z);
      this.deathView += wrap(to - this.deathView) * (1 - Math.exp(-3.2 * dt));
    }
    const view = this.deathView + wrap(this.baseYaw - this.deathYaw);

    /* Up and back from the body, as far as the walls and ceiling allow. */
    let dx = Math.sin(view) * 2.7 + Math.cos(view) * 0.45;
    let dy = 1.55;
    let dz = Math.cos(view) * 2.7 - Math.sin(view) * 0.45;
    const long = Math.hypot(dx, dy, dz);
    dx /= long;
    dy /= long;
    dz /= long;
    const hit = raycastSolids(spot.x, spot.y + 0.2, spot.z, dx, dy, dz, long + 0.25, SOLIDS, this.scratchNormal);
    const reach = Math.max(0.3, Math.min(long, (hit.surface === 'none' ? long + 0.25 : hit.t) - 0.25));

    const out = ease((age - 0.18) / 0.85);
    const drop = ease(age / 0.42);
    const cam = this.camera;
    const headY = py + eye + (Math.min(py + eye, lowest + 0.25) - py - eye) * drop;
    const x = px + (spot.x + dx * reach - px) * out;
    const z = pz + (spot.z + dz * reach - pz) * out;
    let y = headY + (spot.y + 0.2 + dy * reach - headY) * out;
    y = Math.max(y, ground(x, z, y + 0.3) + 0.3);
    cam.position.set(x, y, z);
    const down = Math.atan2(spot.y + 0.35 - y, Math.max(0.6, Math.hypot(spot.x - x, spot.z - z))) * 0.72;
    cam.rotation.y = this.baseYaw + wrap(view - this.baseYaw) * out;
    cam.rotation.x += (down - cam.rotation.x) * out;
    cam.rotation.z = this.settings.calmHud ? 0 : 0.34 * drop * (1 - out);
  }

  /** Over the shoulder of the teammate being watched. */
  private watchCamera(): void {
    const b = this.alive || !this.isRoundMode() ? undefined : this.botById(this.watchId);
    if (!b?.alive || this.deathAge < 2.6) return;
    const eye = b.viewY + b.eye + 0.35;
    const bx = Math.sin(b.yaw);
    const bz = Math.cos(b.yaw);
    const hit = raycastSolids(b.pos.x, eye, b.pos.z, bx, 0.12, bz, 2.8, SOLIDS, this.scratchNormal);
    const back = Math.max(0.3, (hit.surface === 'none' ? 2.8 : hit.t) - 0.25);
    this.camera.position.set(b.pos.x + bx * back + bz * 0.35, eye + back * 0.12, b.pos.z + bz * back - bx * 0.35);
    this.camera.rotation.set(b.pitch * 0.5 - 0.06, b.yaw, 0);
  }

  /** Where the one marker sits on screen this frame, or null. */
  getMarker(): MarkerState | null {
    const t = this.finaleWinner || this.paused || this.story()?.seconds != null ? null : this.mansion?.target();
    if (!t) return null;
    const p = this.body.pos;
    const metres = Math.hypot(t.x - p.x, t.z - p.z, t.y - p.y);
    if (metres < 6) return null;
    const m = this.marker;
    const v = this.markerPos.set(t.x, t.y + 1.7, t.z).project(this.camera);
    const behind = v.z > 1;
    m.metres = Math.round(metres);
    m.label = t.name;
    const x = behind ? -v.x : v.x;
    const y = behind ? -v.y : v.y;
    if (!behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.78) {
      m.x = (x + 1) / 2;
      m.y = (1 - y) / 2;
      m.edge = null;
    } else {
      const k = Math.min(0.92 / Math.max(1e-3, Math.abs(x)), 0.7 / Math.max(1e-3, Math.abs(y)));
      m.x = (x * k + 1) / 2;
      m.y = (1 - y * k) / 2;
      m.edge = Math.atan2(-y, x);
    }
    return m;
  }

  private deathInfo(): DeathCard | null {
    if (this.alive || !this.deathCard) return null;
    const killer = this.botById(this.deathCard.by);
    return {
      killer: this.deathCard.killer,
      weapon: this.deathCard.weapon,
      health: killer ? Math.max(0, Math.round(killer.health)) : null,
      ready: !this.isRoundMode() && this.respawnIn <= RESPAWN_TIME - PICK_AFTER,
      nextWeapon: this.nextWeapon ?? this.gunInHand(),
    };
  }

  /* ------------------------------------------------------------- render */
  private render(dt: number): void {
    const a = this.alpha;

    /* camera */
    const eye = this.prevEye + (this.body.eye - this.prevEye) * a;
    const px = this.prevPos.x + (this.body.pos.x - this.prevPos.x) * a;
    this.stepLift *= Math.exp(-13 * dt);
    const py = this.prevPos.y + (this.body.pos.y - this.prevPos.y) * a + this.stepLift;
    const pz = this.prevPos.z + (this.body.pos.z - this.prevPos.z) * a;
    this.camera.position.set(px, py + eye, pz);
    // Preview unconsumed input between 60 Hz ticks. Only fixedStep commits it
    // to aim and weapon sway, so extra renders never multiply a turn.
    const pending = this.alive && !this.replay && !this.paused && (this.mouseDx || this.mouseDy)
      ? this.lookSensitivity() : 0;
    const yaw = this.baseYaw - this.mouseDx * pending;
    const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.basePitch - this.mouseDy * pending));
    this.camera.rotation.y = yaw + this.recoilYaw;
    this.camera.rotation.x = Math.max(
      -PITCH_LIMIT,
      Math.min(
        PITCH_LIMIT,
        pitch + this.recoilPitch + (this.alive ? this.hurtPunchPitch + this.flashSwayPitch : 0),
      ),
    );
    this.camera.rotation.z = this.alive ? this.hurtPunchRoll + this.flashSwayRoll : 0;
    if (this.alive && !this.settings.calmHud) {
      this.camera.rotation.x += this.viewmodel.acts.nod;
      this.camera.rotation.z += this.viewmodel.acts.tilt;
    }
    this.fallDown(dt, px, py, pz, eye);
    this.mansion?.fleet.view(this.camera, a, dt, yaw, pitch);

    if (this.quake > 0.004) {
      const t = this.time * 31;
      this.camera.rotation.x += Math.sin(t) * 0.013 * this.quake;
      this.camera.rotation.y += Math.sin(t * 1.27 + 1) * 0.01 * this.quake;
      this.camera.rotation.z += Math.sin(t * 0.83 + 2) * 0.016 * this.quake;
    }
    if (this.replay) this.replayCamera(dt);
    else if (this.finaleWinner) this.finaleCamera();
    else this.watchCamera();

    const boost =
      !this.settings.reducedFx &&
      !this.settings.calmHud &&
      !this.scoped &&
      this.temporal?.speed(PLAYER_REF, 'CT') === 1.2 &&
      horizSpeed(this.body.vel) > 2
        ? 2
        : 0;
    const targetFov = this.finaleWinner
      ? 62
      : this.driving()
        ? (this.touchMode ? this.hipFov() + 8 : Math.max(68, this.settings.baseFov - 6)) +
          (this.mansion?.vehicles.kmh() ?? 0) * 0.09
        : this.effectiveFov() + boost;
    this.currentFov +=
      (targetFov - this.currentFov) * (1 - Math.exp(-(this.mansion?.fleet.gliding ? 5 : 22) * dt));
    if (Math.abs(this.currentFov - this.camera.fov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    /* Update camera frustum & look direction once per frame for brazier, light & bot culling */
    this.camera.updateMatrixWorld();
    this.fragWarning.update(dt, this.grenades.liveFrags(), this.camera, this.alive && !this.paused && !this.finaleWinner && !this.replay);
    this.projScreenMat.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse,
    );
    this.frustum.setFromProjectionMatrix(this.projScreenMat);
    this.camera.getWorldDirection(this.camFwd);

    /* ---- wall probe for the first-person weapon ---------------------------
       The viewmodel renders in its own pass on top of the world, so nothing
       stops a 1.3 m rifle from drawing straight through a wall the camera is
       standing against. Probe the volume the rifle occupies — the aim line
       plus three points across the weapon's body — and hand the nearest wall
       to the viewmodel, which swings the muzzle up around the stock.
       A ray that starts *inside* a solid is a wall running beside us, not
       ahead: those returned t = 0 and pinned the weapon at full tuck whenever
       you walked along a wall on your right. A face pointing straight up or
       down is a brick top or floor, not a wall, and must not lift the gun. */
    let wallDist = 99;
    if (this.alive) {
      const eyeY = py + eye;
      const e = this.camera.matrixWorld.elements;
      for (let i = 0; i < WALL_PROBE_X.length; i++) {
        const offX = WALL_PROBE_X[i];
        const hit = raycastSolids(
          px + e[0] * offX,
          eyeY + WALL_PROBE_Y[i],
          pz + e[2] * offX,
          this.camFwd.x,
          this.camFwd.y,
          this.camFwd.z,
          WALL_PROBE_RANGE,
          SOLIDS,
          this.scratchNormal,
        );
        if (
          hit.surface === 'solid' &&
          hit.t > 0.02 &&
          hit.t < wallDist &&
          Math.abs(this.scratchNormal.y) < 0.7
        ) {
          wallDist = hit.t;
        }
      }
    }

    /* viewmodel (zero-allocation scratch state) */
    if (this.activeGrenade) {
      this.viewmodel.setGrenadeAction(
        this.grenadePrimeMode,
        this.grenadePriming || this.grenadeThrowing ? this.grenadePrimeT : 0,
        this.grenadeThrowing,
        this.grenadeThrowing ? Math.min(1, this.grenadeThrowT / GRENADE_THROW_TIME) : 0,
      );
    }
    this.drawTemporal(dt);
    const vm = this.vmStateScratch;
    vm.handling = this.temporal?.handling(PLAYER_REF, 'CT') ?? 1;
    vm.speed = horizSpeed(this.body.vel);
    vm.grounded = this.body.grounded;
    vm.crouching = this.body.crouching;
    vm.swayX = 0;
    vm.swayY = 0;
    vm.scoped = this.scoped > 0;
    vm.reloading = this.reloadTimer > 0;
    vm.view = this.camera;
    vm.pitch = pitch;
    // Hands on a ledge, the rope or swimming under water: the gun goes down.
    vm.wallDist = this.handsBusy() ? Math.min(wallDist, 0.06) : wallDist;
    if (this.stopwatchOut) this.viewmodel.spinClock(this.time * 0.9);
    /* Sync live arena wall-brazier firelight onto 1st-person sleeves, gloves & weapon metal! */
    const bl = this.brazierLightScratch;
    this.staticScene.sampleNearestBrazierLight(px, py + eye, pz, bl);
    this.viewmodel.updateEnvironmentLighting(
      px,
      py + eye,
      pz,
      this.camera.rotation.y,
      bl.x,
      bl.y,
      bl.z,
      bl.intensity,
      this.time,
    );
    this.viewmodel.update(dt, vm);

    /* bot models — interpolated with `alpha` + frustum-culled IK skip (zero allocation) */
    const bp = this.botPoseScratch;
    const zoom = Math.tan((this.hipFov() * Math.PI) / 360) / Math.tan((this.camera.fov * Math.PI) / 360);
    if (this.replay) this.drawReplay(dt);
    for (let i = 0; !this.replay && i < this.bots.bots.length; i++) {
      const b = this.bots.bots[i];
      const model = this.botModels.get(b.id);
      if (!model) continue;
      if (this.vaporised.has(b.id)) {
        model.group.visible = false;
        continue;
      }
      const bx = b.alive ? b.prevPos.x + (b.pos.x - b.prevPos.x) * a : b.pos.x;
      const bz = b.alive ? b.prevPos.z + (b.pos.z - b.prevPos.z) * a : b.pos.z;
      // Glide the body over stair treads; anything bigger than a step is real motion.
      const lag = b.pos.y - b.viewY;
      b.viewY = Math.abs(lag) > 0.9 ? b.pos.y : b.viewY + lag * (1 - Math.exp(-16 * dt));
      let dyaw = b.yaw - b.prevYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const byaw = b.alive ? b.prevYaw + dyaw * a : b.yaw;
      const spec = WEAPONS[b.weapon];
      const reloadProgress =
        b.reloadT > 0 ? Math.max(0, Math.min(1, 1 - b.reloadT / Math.max(0.1, spec.reloadTime))) : 0;

      let skipDetail = false;
      if (b.alive) {
        this.botSphere.center.set(bx, b.viewY + 0.95, bz);
        this.botSphere.radius = 1.55;
        skipDetail = !this.frustum.intersectsSphere(this.botSphere);
      } else {
        const hasRag = model.getCorpseCenter(this.corpsePosScratch);
        const cx = hasRag ? this.corpsePosScratch.x : bx;
        const cy = hasRag ? Math.max(0.45, this.corpsePosScratch.y) : b.pos.y + 0.45;
        const cz = hasRag ? this.corpsePosScratch.z : bz;
        this.botSphere.center.set(cx, cy, cz);
        this.botSphere.radius = 2.25;
        skipDetail = !this.frustum.intersectsSphere(this.botSphere);
      }
      const camDist = Math.hypot(bx - px, bz - pz);

      bp.consoleHand =
        b.operating || (this.temporal?.owner === b.id && this.temporal.warning > 1.75)
          ? this.consoleRig?.hand
          : undefined;
      bp.x = bx;
      bp.y = b.viewY;
      bp.z = bz;
      bp.yaw = byaw + b.recoilYaw;
      bp.pitch = b.pitch + b.recoilPitch;
      bp.crouch = b.crouch;
      bp.move = b.moveAmt;
      bp.phase = b.phase;
      bp.speed = Math.hypot(b.vel.x, b.vel.z);
      bp.velX = b.vel.x;
      bp.velZ = b.vel.z;
      bp.aiming = b.hasTarget;
      bp.weapon = b.weapon;
      bp.reloading = b.reloadT > 0;
      bp.reloadProgress = reloadProgress;
      bp.hitFlinch = b.hitFlinch;
      bp.blinded = b.blindedT > 0 ? Math.min(1, b.blindedT / Math.max(0.6, b.blindPeak * 0.36)) : 0;
      bp.dead = !b.alive;
      bp.deathT = b.deathT;
      bp.deathFromX = b.deathFromX;
      bp.deathFromZ = b.deathFromZ;
      bp.deathHeadshot = b.headshotDeath;
      bp.deathZone = b.deathZone;
      bp.deathImpulse = b.deathImpulse;
      bp.deathLift = b.deathLift;
      bp.deathHitOffset = b.deathHitOffset;
      bp.deathKickX = b.deathKickX;
      bp.deathKickY = b.deathKickY;
      bp.deathKickZ = b.deathKickZ;
      bp.firing = b.firing;
      bp.dt = dt;
      bp.skipDetail = skipDetail;
      bp.camDist = camDist;
      bp.farDetailDist = this.perfProfile.botDetailDist;
      bp.simpleDist = this.perfProfile.simpleDist;
      bp.zoom = zoom;
      model.apply(bp);
      model.setSpawnShield(this.settings.mode === 'TDM' && b.alive ? b.spawnProtect : 0, b.height);
    }

    if (this.bomb) this.staticScene.staged?.update(this.bomb, dt);
    this.mansion?.draw(dt, a, this.camera, this.frustum);
    if (this.night) {
      this.staticScene.night?.((this.mansion?.reactive.rocketsT ?? 0) > 0, this.time, dt);
    }
    this.markEnemies();
    if (ACTIVE_MAP.lastStage > 0) this.markTeam();
    if (ACTIVE_MAP.lastStage > 0 || this.touchMode) {
      // Models may arrive late, so look again now and then.
      if ((this.rimIn -= dt) <= 0) this.showEnemies();
    }
    this.staticScene.update(this.time, dt, this.frustum, this.camera.position.x, this.camera.position.z, this.camFwd.x, this.camFwd.z, this.camera.position.y);
    this.grenades.cullPickups(this.frustum, px, pz, Math.min(20, this.perfProfile.brazierMaxDist));
    this.grenades.syncVisuals();
    this.fires.draw(dt, this.time);
    this.effects.update(dt);

    this.still?.update(this.camera.position, this.camera.fov, this.viewHeight);
    this.small?.update(this.camera.position, this.camera.fov, this.viewHeight);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    const worldCalls = this.renderer.info.render.calls;
    const worldTris = this.renderer.info.render.triangles;
    // Keep the 3D viewmodel visible during non-AWP ADS; only hide for AWP sniper scope mask.
    let vmCalls = 0;
    let vmTris = 0;
    if (!(this.activeGrenade === null && this.weaponId === 5 && this.scoped > 0) && this.alive && !this.finaleWinner && !this.driving()) {
      this.renderer.clearDepth();
      this.renderer.render(this.viewmodel.scene, this.viewmodel.camera);
      vmCalls = this.renderer.info.render.calls;
      vmTris = this.renderer.info.render.triangles;
    }

    /* Update zero-alloc live telemetry struct */
    this.perfSnap.fps = this.fps;
    this.perfSnap.frameMs = this.frameMs;
    this.perfSnap.drawCalls = worldCalls + vmCalls;
    this.perfSnap.triangles = worldTris + vmTris;
    this.perfSnap.dpr = this.renderer.getPixelRatio();
    this.perfSnap.activeLights = this.staticScene.getActiveLightCount();
    this.perfSnap.visibleBraziers = this.staticScene.getVisibleBrazierCount();
    this.perfSnap.graphics = this.perfProfile.id;

    /* Capture exact detonation WebGL frame for Retinal Afterimage Burn-In (zero preserveDrawingBuffer hit!) */
    if (this.flashCapturePending) {
      this.flashCapturePending = false;
      this.captureFlashSnapshot();
    }

    /* Update 60 fps full-screen stun + inside-smoke overlay without React re-renders */
    this.updateScreenFx(dt, px, py + eye, pz);
  }

  /* ------------------------------------------------------------ best play */

  private recordFrame(dt: number): void {
    const b = this.bomb;
    if (!b) return;
    const p = this.body.pos;
    const speed = Math.hypot(this.body.vel.x, this.body.vel.z);
    this.playerPhase += dt * (speed > 0.15 ? speed / (0.3 + 0.21 * speed) : 1.2) * Math.PI;
    const dares = this.mansion?.dares.done.length ?? 0;
    if (dares > this.daresSeen) this.plays.bonus(this.time, PLAYER_REF, 3, 'DARE DONE');
    this.daresSeen = dares;
    // A second into the finale still counts: that is where the winning kill lands.
    if ((this.finaleWinner && b.finaleT > 1.2) || !this.plays.due(this.time)) return;
    const actors: ActorFrame[] = [{
      id: PLAYER_REF, x: p.x, y: p.y, z: p.z, yaw: this.baseYaw, pitch: this.basePitch,
      crouch: Math.max(0, Math.min(1, (1.62 - this.body.eye) / 0.5)), move: Math.min(1, speed / 3.2), phase: this.playerPhase,
      velX: this.body.vel.x, velZ: this.body.vel.z, aiming: this.scoped > 0, weapon: this.weaponId, alive: this.alive, ...this.playerFell,
    }];
    for (const o of this.bots.bots) {
      actors.push({
        id: o.id, x: o.pos.x, y: o.viewY, z: o.pos.z, yaw: o.yaw, pitch: o.pitch, crouch: o.crouch, move: o.moveAmt, phase: o.phase,
        velX: o.vel.x, velZ: o.vel.z, aiming: o.hasTarget, weapon: o.weapon, alive: o.alive,
        fromX: o.deathFromX ?? o.pos.x, fromZ: o.deathFromZ ?? o.pos.z, head: !!o.headshotDeath,
      });
    }
    // The finale's own fire would white the clip out, so it keeps the sky it had.
    const keep = this.finaleWinner ? this.lastFrame : null;
    const { phase, countdown, sinceFlash, blastTime, progress, slip, warning, slipT, finaleT } = b;
    this.lastFrame = {
      t: this.time,
      stage: keep?.stage ?? ACTIVE_MAP.stage,
      bomb: keep?.bomb ?? { phase, countdown, sinceFlash, blastTime, progress, slip, warning, slipT, finaleT },
      actors,
    };
    this.plays.push(this.lastFrame);
  }

  private recordKill(by: number, victim: { x: number; y: number; z: number }, fromX: number, fromZ: number, label: string, weapon: WeaponId): void {
    if (!this.bomb) return;
    const mine = by === PLAYER_REF;
    let extra = 0;
    let why = '';
    const special = (points: number, name: string): void => {
      extra += points;
      why ||= name;
    };
    if (label === 'STOPWATCH') {
      special(3, 'STOPWATCH TRAP');
      // The bolt that was waiting there.
      this.plays.shot({ t: this.time, ox: fromX, oy: victim.y + 1.2, oz: fromZ, ex: victim.x, ey: victim.y + 1.2, ez: victim.z, color: 0x7fe8ff, weapon, by });
    }
    if (mine && !this.body.grounded && !this.body.swimming) special(2, 'DIVE KILL');
    if (!label && Math.hypot(victim.x - fromX, victim.z - fromZ) > 18) special(2, 'LONG SHOT');
    if (mine && !label && this.shotPath.passes.length) special(1, 'THROUGH THE WALL');
    this.plays.kill(this.time, by, extra, why);
  }

  /** The player's own body, for the replay and for when they fall. */
  private buildStand(): void {
    if (this.stand) return;
    this.stand = new BotModel('CT', this.weaponId);
    this.stand.group.visible = false;
    this.scene.add(this.stand.group);
  }

  private startReplay(): boolean {
    const clip = this.plays.finish();
    if (!clip || !this.bomb) return false;
    this.plays.reset();
    this.replay = new Replayer(clip);
    this.replayStage = ACTIVE_MAP.stage;
    this.bomb.rewinding = false;
    this.botModels.forEach((m) => m.reset());
    this.buildStand();
    this.stand?.reset();
    this.replayYaw = clip.frames[0].actors.find((a) => a.id === clip.star)?.yaw ?? 0;
    this.quake = 0;
    window.addEventListener('keydown', this.skipReplay);
    window.addEventListener('pointerdown', this.skipReplay);
    this.video.start(this.canvas);
    return true;
  }

  private skipReplay = (e: Event): void => {
    // Not the key or click that was already going when the replay began.
    if (!this.replay || this.paused || (e as KeyboardEvent).repeat || this.replay.t - this.replay.clip.frames[0].t < 0.5) return;
    this.endReplay();
  };

  private stepReplay(dt: number): void {
    const r = this.replay;
    const b = this.bomb;
    if (!r || !b) return;
    for (const s of r.step(dt)) {
      if (s.weapon === KNIFE) {
        this.sound.knifeSwing(false);
        continue;
      }
      this.effects.spawnTracer(s.ox, s.oy, s.oz, s.ex, s.ey, s.ez, s.color);
      const c = this.camera.position;
      this.sound.shotAt(s.weapon, false, Math.hypot(s.ox - c.x, s.oz - c.z), 0);
    }
    Object.assign(b, r.frame.bomb);
    if (r.frame.stage !== ACTIVE_MAP.stage) {
      setMapStage(r.frame.stage);
      this.staticScene.staged?.setStage(r.frame.stage);
    }
    if (r.done) this.endReplay();
  }

  private drawReplay(dt: number): void {
    const r = this.replay;
    if (!r) return;
    const bp = this.botPoseScratch;
    this.stand!.group.visible = false;
    this.botModels.forEach((m) => (m.group.visible = false));
    for (const a of r.pose()) {
      const model = a.id === PLAYER_REF ? this.stand : this.botModels.get(a.id);
      if (!model) continue;
      Object.assign(bp, {
        x: a.x, y: a.y, z: a.z, yaw: a.yaw, pitch: a.pitch, crouch: a.crouch, move: a.move, phase: a.phase,
        speed: Math.hypot(a.velX, a.velZ), velX: a.velX, velZ: a.velZ, aiming: a.aiming, weapon: a.weapon,
        reloading: false, reloadProgress: 0, hitFlinch: 0, blinded: 0,
        dead: !a.alive, deathT: a.deadFor, deathFromX: a.fromX, deathFromZ: a.fromZ, deathHeadshot: a.head,
        deathZone: a.head ? 'head' : 'chest', deathImpulse: 2, deathLift: 0.4, deathHitOffset: 0,
        deathKickX: 0, deathKickY: 0, deathKickZ: 0, firing: a.firing, dt: dt * r.rate, skipDetail: false,
        camDist: 3, farDetailDist: this.perfProfile.botDetailDist, simpleDist: 1e6,
      } satisfies BotPose);
      model.apply(bp);
    }
  }

  /** Over the star's right shoulder, pulled in short of walls. */
  private replayCamera(dt: number): void {
    const a = this.replay?.pose().find((p) => p.id === this.replay!.clip.star);
    if (!a) return;
    // A fallen star keeps the view they had.
    if (a.alive) this.replayYaw += Math.atan2(Math.sin(a.yaw - this.replayYaw), Math.cos(a.yaw - this.replayYaw)) * (1 - Math.exp(-9 * dt));
    const fx = -Math.sin(this.replayYaw), fz = -Math.cos(this.replayYaw);
    const hx = a.x, hy = a.y + 1.55, hz = a.z;
    let dx = -fx * 2.6 - fz * 0.6, dy = 0.55, dz = -fz * 2.6 + fx * 0.6;
    const far = Math.hypot(dx, dy, dz);
    dx /= far; dy /= far; dz /= far;
    let reach = far;
    for (const s of SOLIDS) {
      const t = rayAABB(hx, hy, hz, dx, dy, dz, s);
      if (t > 0 && t < reach + 0.2) reach = Math.max(0.3, t - 0.2);
    }
    this.camera.position.set(hx + dx * reach, hy + dy * reach, hz + dz * reach);
    this.camera.lookAt(hx + fx * 7, hy + Math.tan(Math.max(-0.7, Math.min(0.7, a.pitch))) * 7, hz + fz * 7);
    this.camera.updateMatrixWorld();
  }

  private clearReplay(): void {
    window.removeEventListener('keydown', this.skipReplay);
    window.removeEventListener('pointerdown', this.skipReplay);
    if (!this.replay) return;
    this.replay = null;
    this.video.stop();
    this.stand?.reset();
    if (this.stand) this.stand.group.visible = false;
    this.botModels.forEach((m) => m.reset());
    setMapStage(this.replayStage);
    this.staticScene.staged?.setStage(this.replayStage);
  }

  /** The replay is over, or was skipped: on to the result screen. */
  private endReplay(): void {
    this.clearReplay();
    if (this.bomb) this.bomb.phase = 'over';
    this.endMatch(this.finaleWinner);
  }

  get hasClip(): boolean {
    return this.video.ready;
  }

  saveClip(): void {
    void this.video.save();
  }

  /** From high on the winner's side of the grounds, drifting back as the fire comes. */
  private finaleCamera(): void {
    const t = this.bomb?.finaleT ?? 0;
    const side = this.finaleWinner === 'TERRORISTS' ? 1 : -1;
    this.camera.position.set(side * (17 + t * 0.7), 10.5 + t * 0.5, 21 + t * 1.1);
    this.camera.lookAt(BLAST.x, 11, BLAST.z);
    this.camera.updateMatrixWorld();
  }

  private captureFlashSnapshot(): void {
    try {
      const w = this.perfProfile.flashSnapWidth;
      const h = this.perfProfile.flashSnapHeight;
      if (!this.flashSnapCanvas) {
        this.flashSnapCanvas = document.createElement('canvas');
      }
      if (this.flashSnapCanvas.width !== w || this.flashSnapCanvas.height !== h) {
        this.flashSnapCanvas.width = w;
        this.flashSnapCanvas.height = h;
      }
      const ctx = this.flashSnapCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(this.renderer.domElement, 0, 0, w, h);
        this.screenFx.flashSnapshotCanvas = this.flashSnapCanvas;
        this.screenFx.flashSnapshotId++;
      }
    } catch {
      /* readback fallback: whiteout still plays smoothly */
    }
  }

  private updateScreenFx(dt: number, eyeX: number, eyeY: number, eyeZ: number): void {
    const fx = this.screenFx;
    if (this.alive && this.flashDur > 0 && this.flashAge < this.flashDur) {
      const f = this.flashAge / this.flashDur;
      const pk = this.flashPeak;
      // Stage 1: Blinding whiteout plateau (0..34%), then smooth exponential fade across 92% of stun
      const whitePlateau = Math.max(0, 1 - Math.max(0, f - 0.34) / 0.58);
      fx.flashWhite = pk * Math.pow(whitePlateau, 1.25);

      // Stage 2: Retinal Afterimage Burn-In lingers through the entire recovery curve
      const afterCurve = Math.max(0, 1 - Math.max(0, f - 0.18) / 0.82);
      fx.flashAfterimage = pk > 0.2 ? Math.min(0.90, pk * 0.90 * Math.pow(afterCurve, 1.08)) : 0;

      // Stage 3: Double-vision chromatic split & peripheral recovery haze
      fx.flashBlur = pk * Math.pow(Math.max(0, 1 - f), 0.78);

      // Retinal burn-in lags slightly behind player head turns, then relaxes back toward center
      let dyaw = this.baseYaw - this.flashPrevYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const dpitch = this.basePitch - this.flashPrevPitch;
      this.flashPrevYaw = this.baseYaw;
      this.flashPrevPitch = this.basePitch;
      this.flashDriftX = Math.max(-55, Math.min(55, this.flashDriftX + dyaw * 95));
      this.flashDriftY = Math.max(-36, Math.min(36, this.flashDriftY - dpitch * 75));
      const driftDecay = Math.exp(-3.2 * dt);
      this.flashDriftX *= driftDecay;
      this.flashDriftY *= driftDecay;
      fx.flashDriftX = this.flashDriftX;
      fx.flashDriftY = this.flashDriftY;
    } else {
      fx.flashWhite = 0;
      fx.flashAfterimage = 0;
      fx.flashBlur = 0;
      fx.flashDriftX = 0;
      fx.flashDriftY = 0;
    }

    // Smooth atmospheric inside-smoke fog veil
    if (this.alive) {
      this.grenades.sampleSmokeAt(eyeX, eyeY, eyeZ, this.scratchSmoke);
      const target = this.scratchSmoke.density * 0.9;
      fx.smokeVeil += (target - fx.smokeVeil) * (1 - Math.exp(-9 * dt));
      if (fx.smokeVeil < 0.004) fx.smokeVeil = 0;
      fx.smokeWarmth = this.scratchSmoke.warmth;
    } else {
      fx.smokeVeil = 0;
    }

    const burn = this.alive && this.combatLive ? this.fires.burn : 0;
    fx.burn += (burn - fx.burn) * (1 - Math.exp(-(burn > fx.burn ? 8 : 3) * dt));
    if (fx.burn < 0.004) fx.burn = 0;

    fx.bombVeil = this.bombVeil();
    fx.bombVeilDim = this.settings.reducedFx;
    this.emitScreenFx();
  }

  private emitScreenFx(): void {
    for (const cb of this.screenFxListeners) cb(this.screenFx);
  }

  /** Subscribe to 60 fps full-screen stun & smoke FX updates (used by `<FlashOverlay />`). */
  subscribeScreenFx(cb: (fx: ScreenFxState) => void): () => void {
    this.screenFxListeners.add(cb);
    cb(this.screenFx);
    return () => {
      this.screenFxListeners.delete(cb);
    };
  }

  private frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    if (this.lastTime === 0) {
      this.lastTime = now;
      this.pausedRenderDirty = false;
      this.render(0);
      return;
    }
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const began = performance.now();
    if (dt > MAX_DT) dt = MAX_DT;
    if (dt <= 0) return;

    if (this.paused) {
      this.doChores(5);
      this.prepareMap(7);
      if (this.pausedWarmFrames > 0) {
        this.pausedWarmFrames--;
        this.pausedRenderDirty = false;
        this.render(0);
      } else if (this.pausedRenderDirty) {
        this.pausedRenderDirty = false;
        this.render(0);
      }
      return;
    }

    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.4) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.frameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    const nextDpr = this.drsGovernor.sample(dt * 1000, dt);
    if (nextDpr !== null) {
      this.renderer.setPixelRatio(nextDpr);
    }
    this.easeOff(dt);
    this.accumulator += dt;
    let steps = 0;
    let fine = true;
    while (this.accumulator >= FIXED_DT && steps < MAX_STEPS) {
      this.prevPos.x = this.body.pos.x;
      this.prevPos.y = this.body.pos.y;
      this.prevPos.z = this.body.pos.z;
      this.prevEye = this.body.eye;
      if (!this.guard(this.step)) {
        fine = false;
        this.accumulator = 0;
        break;
      }
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === MAX_STEPS) this.accumulator = 0;
    this.alpha = this.accumulator / FIXED_DT;

    if (!this.guard(() => this.render(dt))) fine = false;
    this.busy += (Math.min(80, performance.now() - began) - this.busy) * 0.06;
    this.failed = fine ? 0 : this.failed + 1;
    if (this.failed > 90) this.trouble('Something in the match kept failing');
    if (this.ranFor < 10) {
      this.ranFor += dt;
      if (this.ranFor >= 10) matchSettled();
    }
    this.doChores(1);
    // Once the siren is up there is no more time to lose.
    this.prepareMap(this.bomb?.phase === 'party' ? 1.2 : 4);
  };

  private step = (): void => this.fixedStep(FIXED_DT);

  /** Build the map's later stages in spare moments, long before the bomb needs them. */
  private prepareMap(budgetMs: number): void {
    if (this.stagesReady || !this.bomb) return;
    const until = performance.now() + budgetMs;
    while (this.staticScene.staged?.prepare()) if (performance.now() >= until) return;
    this.stagesReady = prepareStages(Math.max(0.5, until - performance.now()));
  }

  /** Get on with whatever can wait: shaders and textures of things nobody has seen yet, and sounds. */
  private doChores(budgetMs: number): void {
    const until = performance.now() + budgetMs;
    while (this.chores.length > 0 && performance.now() < until) if (this.chores[0]()) this.chores.shift();
  }

  /* --------------------------------------------------------------- api */
  /**
   * Waits for what the first minute of a match needs, and nothing else. The rest
   * is done bit by bit once somebody is playing: see `chores` and `prepareMap`.
   */
  async prepare(report: Report): Promise<void> {
    const clock = new LoadClock();
    const guns: WeaponId[] = WEAPON_ORDER;
    const people = [...this.botModels.values()].map((m) => m.ready);
    const parts = [
      clock.time('map', this.staticScene.ready?.()),
      clock.time('your gun', this.viewmodel.ready),
      clock.time('guns', Promise.all(guns.map((id) => loadWorldWeaponGlb(id)))),
      clock.time('cars', this.mansion?.prepare()),
    ];
    void clock.time('characters', Promise.all(people));
    await together([...parts, ...people], (k) => report(k * 0.7, stillToCome('Setting up the party')));
    if (this.disposed) return;
    report(0.71, 'Lighting the party');
    await breathe();
    try {
      await this.prepareGraphics(clock, (k) => report(0.71 + 0.29 * k, 'Lighting the party'));
    } catch (err) {
      console.warn('[loading] Could not warm up the graphics:', err);
    }
    this.chores.unshift(() => {
      this.buildStand();
      return true;
    });
    this.chores.push(
      () => this.sound.prepare(2) >= 1,
      () => {
        this.warmUp();
        return true;
      },
      () => {
        void checkFiles();
        return true;
      },
    );
    this.staticScene.begin?.();
    clock.done();
    report(1, 'Ready');
  }

  /** Enemies get a thin ice-blue edge. On a phone, a touch of red instead. */
  private showEnemies(): void {
    this.rimIn = 1;
    for (const b of this.bots.bots) {
      const m = this.botModels.get(b.id);
      if (!m || (this.settings.mode !== 'FFA' && b.team === 'CT')) continue;
      if (this.touchMode) tintEnemy(m.group);
      else edgeLight(m.group, true);
    }
    if (this.night && this.stand && !this.touchMode) edgeLight(this.stand.group, true);
  }

  /** Shaders, textures and meshes of what is on show now. Those of everything else become chores. */
  private async prepareGraphics(clock: LoadClock, report: (share: number) => void): Promise<void> {
    const r = this.renderer;
    this.lookOut();
    // Before the shaders are made, or every enemy's would be made twice.
    if (ACTIVE_MAP.lastStage > 0 || this.touchMode) this.showEnemies();
    await this.still?.settleAll(breathe);
    if (this.disposed) return;
    // Panes and petals would otherwise be drawn twice each, back and front, to no visible gain.
    if (this.perfProfile.id === 'turbo' || this.perfProfile.id === 'balanced') {
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        for (const one of Array.isArray(m) ? m : m ? [m] : []) if (one.transparent && one.side === THREE.DoubleSide) one.forceSinglePass = true;
      });
    }
    const shown: THREE.Mesh[] = [];
    const known = new Set<string>();
    const shaders: Promise<unknown>[] = [];
    const textures = new Set<THREE.Texture>();
    let from = performance.now();
    const gather = async (scene: THREE.Scene, camera: THREE.Camera): Promise<void> => {
      const first: THREE.Mesh[] = [];
      const visit = (o: THREE.Object3D, seen: boolean): void => {
        const on = seen && o.visible;
        const mesh = o as THREE.Mesh;
        if (mesh.material) {
          if (on && scene === this.scene && !resting.has(mesh)) shown.push(mesh);
          // One material makes another shader for each of these.
          const g = mesh.geometry;
          const shape = `${(o as THREE.SkinnedMesh).isSkinnedMesh},${(o as THREE.InstancedMesh).isInstancedMesh},${!!(o as THREE.InstancedMesh).instanceColor},${mesh.receiveShadow},${Object.keys(g?.attributes ?? {}).sort().join()},${Object.entries(g?.morphAttributes ?? {}).map(([k, v]) => k + v.length).join()}`;
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            const kind = `${m.uuid},${shape}`;
            if (known.has(kind) && !on) continue;
            const maps = Object.values(m).filter((v) => (v as THREE.Texture | null)?.isTexture && !(v as { isRenderTargetTexture?: boolean }).isRenderTargetTexture) as THREE.Texture[];
            if (on) maps.forEach((t) => textures.add(t));
            if (known.has(kind)) continue;
            known.add(kind);
            // Soldiers stay hidden until the match runs, and then stand in the very first frame.
            if (on || (o as THREE.SkinnedMesh).isSkinnedMesh) {
              first.push(mesh);
              continue;
            }
            this.chores.push(() => {
              r.compile(mesh, camera, scene);
              return true;
            });
            for (const t of maps) {
              this.chores.push(() => {
                if (t.image) r.initTexture(t);
                return true;
              });
            }
          }
        }
        for (const c of o.children) visit(c, on);
      };
      visit(scene, true);
      for (const mesh of first) {
        shaders.push(r.compileAsync(mesh, camera, scene));
        if (performance.now() - from < 14) continue;
        await breathe();
        from = performance.now();
      }
    };
    await gather(this.scene, this.camera);
    await gather(this.viewmodel.scene, this.viewmodel.camera);
    if (this.disposed) return;
    // The graphics driver does these on its own threads while the pictures go up.
    const compiled = clock.time('shaders', Promise.all(shaders));
    const until = performance.now() + 2500;
    const pictures = performance.now();
    let done = 0;
    for (const t of textures) {
      if (this.disposed) return;
      if (t.image && performance.now() < until) r.initTexture(t);
      done++;
      if (performance.now() - from < 14) continue;
      report(0.35 * (done / textures.size));
      await breathe();
      from = performance.now();
    }
    clock.note('textures', pictures);
    await together([compiled], () => report(0.65), 10, 10);
    if (this.disposed) return;
    const meshes = performance.now();
    await this.sendMeshes(shown, performance.now() + 2500, (k) => report(0.65 + 0.35 * k));
    clock.note('meshes', meshes);
  }

  /**
   * Draw everything on show once, a few meshes at a time and into one corner of
   * the still hidden canvas, so that turning round never uploads anything. It has
   * to be the canvas: drawing into a texture would compile every shader again.
   */
  private async sendMeshes(todo: THREE.Mesh[], until: number, report: (share: number) => void): Promise<void> {
    const r = this.renderer;
    const LAYER = 31;
    const eye = this.camera.clone();
    eye.layers.set(LAYER);
    this.scene.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.enable(LAYER);
    });
    const whole = r.getViewport(new THREE.Vector4());
    for (let i = 0; i < todo.length && !this.disposed && performance.now() < until;) {
      const batch: [THREE.Mesh, boolean][] = [];
      for (let weight = 0; i < todo.length && weight < 200000; i++) {
        const mesh = todo[i];
        weight += 2000 + (mesh.geometry.index?.count ?? mesh.geometry.attributes.position?.count ?? 0);
        batch.push([mesh, mesh.frustumCulled]);
        mesh.layers.enable(LAYER);
        mesh.frustumCulled = false;
      }
      r.shadowMap.autoUpdate = false;
      r.setViewport(0, 0, 16, 16);
      r.render(this.scene, eye);
      r.setViewport(whole);
      r.shadowMap.autoUpdate = true;
      for (const [mesh, culled] of batch) {
        mesh.layers.disable(LAYER);
        mesh.frustumCulled = culled;
      }
      report(i / todo.length);
      await breathe();
    }
  }

  /** Boots the render loop. Simulation stays paused until resume() (user gesture). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = true;
    this.pausedRenderDirty = true;
    this.pausedWarmFrames = this.touchMode ? 4 : 90;
    this.lastTime = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  pause(): void {
    this.cancelDial();
    if (this.paused) return;
    this.paused = true;
    this.pausedRenderDirty = true;
    this.keys.clear();
    this.fireHeld = false;
    this.rmbHeld = false;
    this.zoomHeld = false;
    this.jumpQueued = false;
    this.clearTouchState();
    this.resetLookAccumulator();
    this.sound.setAmbience(false);
    this.sound.suspend();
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
    if (this.night) void this.sound.startRain();
    this.sound.resume();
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

  private resetMatchState(): void {
    this.matchOver = false;
    this.winner = '';
    this.matchTime = 0;
    this.world.noiseT = 0;
    this.keys.clear();
    this.pausedRenderDirty = true;
    this.scoreCT = 0;
    this.scoreT = 0;
    this.round = 1;
    this.roundTime = this.initialClockSeconds();
    this.roundState = 'LIVE';
    this.roundOverT = 0;
    this.roundBanner = '';
    this.killfeed.length = 0;
    this.damageArcs.length = 0;
    this.hitmarkerT = 0;
    this.headshotT = 0;
    this.killConfirmT = 0;
    this.hurtFlashT = 0;
    this.pickupCooldown = 0;
    this.grenadePickupT = 0;
    this.flashedConfirmT = 0;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.playerAssists = 0;
    this.playerDamage = 0;
    this.hurtLog.clear();
    this.spottedUntil.clear();
    this.clearTouchState();
    this.resetWeapons();
    this.resetBomb();
    this.effects.reset();
    this.grenades.reset();
    this.fires.clear();
    this.staticScene.reset();
    this.spawnPlayer(true);
    this.buildBots();
    this.viewmodel.setWeapon(this.weaponId, this.silenced);
    this.applySilly();
    this.resetTemporal();
  }

  restart(): void {
    this.resetMatchState();
    this.paused = false;
    this.lastTime = 0;
    this.accumulator = 0;
    this.sound.init();
    if (this.night) void this.sound.startRain();
    this.sound.resume();
    this.sound.setAmbience(true);
    if (!this.touchMode) this.requestLock();
  }

  /** Size from the canvas' own CSS box: embedded hosts and mobile URL-bar
   *  collapse can desync window.innerHeight from the real layout box. */
  private resize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width) || window.innerWidth);
    const h = Math.max(1, Math.round(rect.height) || window.innerHeight);
    this.viewHeight = h;
    const dpr = this.drsGovernor.resized(this.perfProfile, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewmodel.resize(w / h);
    this.pausedRenderDirty = true;
  };

  /** Mobile browsers report stale dimensions at the moment of rotation. */
  private onOrientation = (): void => {
    this.resize();
    window.setTimeout(() => {
      if (!this.disposed) this.resize();
    }, 280);
  };

  applySettings(next: MatchSettings): void {
    const safeNext: MatchSettings = {
      ...next,
      ...botSettings(next),
      scoreLimit: Math.max(5, Math.min(100, Math.round(next.scoreLimit))),
      roundLimit: Math.max(3, Math.min(30, Math.round(next.roundLimit))),
      baseFov: Math.max(75, Math.min(105, Math.round(next.baseFov))),
      touchFov: Math.max(TOUCH_FOV_MIN, Math.min(TOUCH_FOV_MAX, Math.round(next.touchFov) || TOUCH_FOV)),
      dynamicRes: true,
      sprintAid: false,
    };
    const needsRebuild =
      safeNext.nuclearEvent !== this.settings.nuclearEvent ||
      safeNext.botCount !== this.settings.botCount ||
      safeNext.allyBots !== this.settings.allyBots ||
      safeNext.enemyBots !== this.settings.enemyBots ||
      safeNext.mode !== this.settings.mode ||
      safeNext.allWeapons !== this.settings.allWeapons ||
      (!safeNext.allWeapons && safeNext.startWeapon !== this.settings.startWeapon);
    const liveSwitchStartWeapon =
      !needsRebuild &&
      safeNext.allWeapons &&
      safeNext.startWeapon !== this.settings.startWeapon;

    if (safeNext.graphics !== this.settings.graphics) this.eased = 0;
    const machineChanged = this.settings.timeMachine !== safeNext.timeMachine;
    if (this.bomb && safeNext.nuclearEvent !== this.settings.nuclearEvent) {
      this.silly = safeNext.silly;
      this.bomb = this.createTimeline();
    }
    this.settings = safeNext;
    if (machineChanged && !needsRebuild) this.resetTemporal();
    this.perfProfile = this.profileFor(safeNext.graphics);
    const aniso = Math.min(
      this.perfProfile.anisotropyCap,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    applyTextureAnisotropy(this.textures, aniso);
    setWeaponAnisotropy(aniso);
    setCharacterAnisotropy(aniso);
    this.useProfile();

    const akOptic = safeNext.akOptic ?? false;
    const m4Optic = safeNext.m4Optic ?? true;
    this.viewmodel.setWeaponOptics(akOptic, m4Optic);
    setWeaponWorldOptic(1, akOptic);
    setWeaponWorldOptic(2, m4Optic);

    this.bots.setDifficulty(safeNext);
    this.viewmodel.setSkin(safeNext.skin);
    if (safeNext.playerLoadout) {
      this.viewmodel.setLoadout(safeNext.playerLoadout);
    }
    this.applyAudioSettings();
    if (needsRebuild) {
      /* A rebuild restarts the match cleanly, clearing all stale HUD/combat state. */
      this.resetMatchState();
    } else {
      if (liveSwitchStartWeapon && this.alive) this.switchWeapon(safeNext.startWeapon);
      this.checkMatchEnd();
    }
    this.pausedWarmFrames = Math.max(this.pausedWarmFrames, 4);
    this.pausedRenderDirty = true;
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
    this.rmbHeld = false;
    this.scoped = 0;
    this.pendingRescope = 0;
    if (this.grenadeFuse === null) {
      this.grenadePriming = false;
      this.grenadePrimeT = 0;
    }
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
    // By speed, not by step: a slow thumb aims finely, a flick turns you right round.
    const now = performance.now();
    const gap = now - this.lookAt;
    this.lookAt = now;
    const speed = Math.hypot(dx, dy) / Math.max(4, Math.min(34, gap));
    this.lookSpeed = gap > 90 ? speed : this.lookSpeed + (speed - this.lookSpeed) * 0.45;
    const k = this.settings.touchAccel;
    const accel = 1 - 0.55 * k * Math.max(0, 1 - this.lookSpeed / 0.45) + 1.1 * k * Math.max(0, Math.min(1, (this.lookSpeed - 0.7) / 2));
    const lift = (this.settings.touchSens / base) * accel;
    this.mouseDx += dx * lift;
    this.mouseDy += dy * lift * 0.8;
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
    if (this.paused || !this.alive) return;
    if (this.stopwatchOut) {
      this.fireBolt();
      return;
    }
    if (this.activeGrenade) {
      this.startGrenadePrime('over');
      return;
    }
    this.fireHeld = true;
    this.tryFire();
  }

  touchFireUp(): void {
    if (this.paused) return;
    this.fireHeld = false;
    if (this.activeGrenade && this.grenadePriming && this.grenadePrimeMode === 'over') {
      this.releaseGrenadeThrow();
    }
  }

  /**
   * Tap-to-toggle zoom. AWP cycles 3× → 8× → off; tapping during the bolt
   * cycle cancels the pending re-scope instead of queueing another.
   */
  touchToggleZoom(): void {
    if (this.paused || !this.alive) return;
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
    if (this.paused || !this.alive) return;
    if (this.stopwatchOut) {
      this.releaseBolts();
      return;
    }
    if (this.activeGrenade) {
      this.startGrenadePrime('under');
      return;
    }
    // The AWP's 3× → 8× ladder needs discrete taps, and a hold would unscope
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
    if (this.paused) return;
    if (this.activeGrenade && this.grenadePriming && this.grenadePrimeMode === 'under') {
      this.releaseGrenadeThrow();
      return;
    }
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
    if (this.paused || !this.alive) return;
    this.startReload();
  }

  touchJump(): void {
    if (this.paused || !this.alive) return;
    this.jumpQueued = true;
  }

  setTouchCrouch(on: boolean): void {
    this.touchCrouch = on;
  }

  touchKnife(): void {
    if (this.paused || !this.alive) return;
    this.toggleKnife();
  }

  touchSwapGun(): void {
    if (this.paused || !this.alive) return;
    const to = this.weaponId === KNIFE || this.activeGrenade ? this.gunInHand() : this.spareGun();
    if (to !== null) this.switchWeapon(to);
  }

  touchSelectWeapon(id: WeaponId): void {
    if (this.paused || !this.alive) return;
    this.switchWeapon(id);
  }

  touchToggleSuppressor(): void {
    if (this.paused || !this.alive) return;
    this.toggleSilencer();
  }

  touchCycleGrenade(): void {
    if (this.paused || !this.alive) return;
    this.cycleGrenade();
  }

  isTouchMode(): boolean {
    return this.touchMode;
  }

  setTouchMode(on: boolean): void {
    if (this.touchMode === on) return;
    this.touchMode = on;
    this.perfProfile = this.profileFor(this.settings.graphics);
    this.resize();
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
    t.silenced = this.silenced && WEAPONS[this.weaponId].canSilence;
    t.crouching = this.touchCrouch;
    t.walking = this.touchWalk;
    t.reloading = this.reloadTimer > 0;
    t.mag = this.mag;
    t.reserve = this.reserve;
    t.alive = this.alive;
    t.activeGrenade = this.activeGrenade;
    t.grenades.he = this.grenadeCounts.he;
    t.grenades.flash = this.grenadeCounts.flash;
    t.grenades.smoke = this.grenadeCounts.smoke;
    t.grenades.fire = this.grenadeCounts.fire;
    t.priming = this.grenadePriming;
    t.other = this.spareGun();
    t.driving = this.driving();
    t.gun = this.gunInHand();
    t.reloadTime = this.reloadTotal;
    const m = this.mansion;
    t.inside = m?.vehicles.inside ?? false;
    t.use =
      this.atDial && this.powered && (this.temporal?.ready || this.temporal?.selecting)
        ? 'machine'
        : (m?.prompt() ?? null);
    t.ledge = m ? m.ledge() !== null : false;
    t.watch = m?.stopwatch.heldByPlayer && !this.stopwatchOut ? m.stopwatch.bolts : 0;
    return t;
  }

  /* ---------------------------------------------------------- hud data */
  getSnapshot(includeScoreboard = false): HudSnapshot {
    const spec = WEAPONS[this.weaponId];
    const mansion = this.mansion?.hud(this.stopwatchOut) ?? null;
    if (mansion && this.temporal && !this.replay && this.combatLive) {
      mansion.temporal = this.temporal.hud(this.atDial, this.powered);
      if (this.atDial) mansion.prompt = null;
    }
    const sw = mansion?.stopwatch?.out ? mansion.stopwatch : null;
    const radar: RadarBlip[] = [];
    radar.push({
      x: this.body.pos.x,
      y: this.body.pos.y,
      z: this.body.pos.z,
      yaw: this.baseYaw,
      team: 'CT',
      isPlayer: true,
      spotted: true,
      alive: this.alive,
    });
    for (const b of this.bots.bots) {
      if (!b.alive) continue;
      const isTeammate = this.settings.mode !== 'FFA' && b.team === 'CT';
      const dist = Math.hypot(b.pos.x - this.body.pos.x, b.pos.z - this.body.pos.z);
      const smokeBlocks =
        !isTeammate &&
        this.grenades.isSegmentBlockedBySmoke(
          this.body.pos.x,
          this.body.pos.y + this.body.eye,
          this.body.pos.z,
          b.pos.x,
          b.pos.y + b.height * 0.62,
          b.pos.z,
        );
      const seen =
        isTeammate ||
        (this.spottedUntil.get(b.id) ?? 0) > this.time ||
        (!smokeBlocks &&
          ((b.targetIsPlayer && b.targetVisible) ||
            (dist < 7.0 && b.crouch < 0.5 && b.moveAmt > 0.15)));
      if (!seen) continue;
      radar.push({
        x: b.pos.x,
        y: b.pos.y,
        z: b.pos.z,
        yaw: b.yaw,
        team: b.team,
        isPlayer: false,
        spotted: seen,
        alive: b.alive,
      });
    }

    let rows: ScoreRow[] = this.emptyScoreboard;
    if (includeScoreboard) {
      rows = [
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
    }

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

    const leader = this.getFfaLeader();
    const unlockedWeapons = WEAPON_ORDER.filter((id) => this.canUse(id));

    return {
      health: Math.round(this.health),
      armor: Math.round(this.armor),
      alive: this.alive,
      weapon: this.weaponId,
      weaponName: sw ? 'STOPWATCH' : spec.name,
      mag: sw ? sw.bolts : this.mag,
      reserve: sw ? sw.hanging : this.reserve,
      silenced: this.silenced && spec.canSilence,
      reloading: this.reloadTimer > 0,
      reloadProgress: this.reloadTimer > 0 ? 1 - this.reloadTimer / this.reloadTotal : 0,
      scoped: this.scoped,
      spread,
      fps: this.fps,
      frameMs: this.frameMs,
      scoreCT: this.scoreCT,
      scoreT: this.scoreT,
      mode: this.settings.mode,
      playerKills: this.playerKills,
      leaderKills: leader.kills,
      leaderName: leader.name,
      runnerUpKills: leader.runnerUpKills,
      runnerUpName: leader.runnerUpName,
      round: this.round,
      roundLimit: this.settings.roundLimit,
      scoreLimit: this.settings.scoreLimit,
      roundTime: Math.max(0, this.roundTime),
      roundState: this.roundState,
      roundOverIn: this.roundState === 'ROUND_OVER' ? Math.max(0, this.roundOverT) : 0,
      roundBanner: this.roundBanner,
      story: this.story(),
      cinematic: this.finaleWinner !== '' && !this.matchOver,
      matchOver: this.matchOver,
      winner: this.winner,
      killfeed: this.killfeed.slice(-5),
      scoreboard: rows,
      radar,
      damage: this.damageArcs.slice(),
      hitmarker: this.hitmarkerT,
      headshot: this.headshotT,
      killConfirm: this.killConfirmT,
      hurtFlash: this.hurtFlashT,
      respawnIn: Math.max(0, this.respawnIn),
      spawnShield: this.settings.mode === 'TDM' && this.alive ? this.playerSpawnProtect : 0,
      boltProgress: this.boltTimer > 0 ? 1 - this.boltTimer / (spec.boltTime || 1) : 0,
      unlockedWeapons,
      grenades: { ...this.grenadeCounts },
      activeGrenade: this.activeGrenade,
      grenadePriming: this.grenadePriming,
      grenadeFuse: this.grenadeFuse,
      grenadeFuseProgress: this.activeGrenade && this.grenadeFuse !== null
        ? 1 - this.grenadeFuse / GRENADE_FUSES[this.activeGrenade]
        : 0,
      grenadeThrowing: this.grenadeThrowing,
      grenadePrimeMode: this.grenadePrimeMode,
      grenadePickupKind: this.grenadePickupKind,
      grenadePickupT: this.grenadePickupT,
      flashedCount: this.flashedCount,
      flashedConfirmT: this.flashedConfirmT,
      muzzleBlocked: this.muzzleJammed(),
      place: placeName(this.body.pos.x, this.body.pos.y, this.body.pos.z),
      death: this.deathInfo(),
      watching: this.alive || !this.isRoundMode() ? null : (this.botById(this.watchId)?.name ?? null),
      killCombo: this.combo,
      mansion,
      perf: this.settings.showPerf ? { ...this.perfSnap } : null,
    };
  }

  /** Direct read of live GPU/CPU telemetry (used by verification harnesses & Perf HUD). */
  getPerfTelemetry(): PerfTelemetry {
    return { ...this.perfSnap };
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
    if (!this.troubled) matchSettled();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.clearReplay();
    this.video.clear();
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('orientationchange', this.onOrientation);
    this.ro?.disconnect();
    this.ro = null;
    document.removeEventListener('visibilitychange', this.onVisibility);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();

    this.stand?.dispose();
    this.stand = null;
    this.botModels.forEach((m) => m.dispose());
    this.botModels.clear();
    disposeBotMaterials();
    this.effects.dispose();
    this.fires.dispose();
    this.grenades.dispose();
    this.fragWarning.dispose();
    this.still?.dispose();
    this.consoleRig?.dispose();
    this.mansion?.dispose();
    disposeGrenadeTemplates();
    this.screenFxListeners.clear();
    this.staticScene.dispose();
    this.viewmodel.dispose();
    disposeAllWeaponAssets();
    disposeSharedNoiseLut();
    this.envMap.dispose();
    disposeTextures(this.textures);
    this.sound.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.scene.clear();
    void CEILING_Y;
  }
}
