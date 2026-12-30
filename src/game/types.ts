/** STRIKE 1000 — shared contracts. No three.js imports here. */

export type Team = 'CT' | 'T';

export type OutfitSlotId =
  | 'helmet'
  | 'mask'
  | 'vest'
  | 'shirt'
  | 'pants'
  | 'gloves'
  | 'boots';

export type BaseBodyPart =
  | 'Body_Head'
  | 'Body_Torso'
  | 'Body_Legs'
  | 'Body_Forearms'
  | 'Body_Hands'
  | 'Body_Feet';

export interface CharacterLoadout {
  readonly baseId: 'operator_v9';
  readonly slots: Partial<Record<OutfitSlotId, string | null>>;
  /** Optional per-subgroup toggles (e.g. `{ Headset: false, Slot_Holster: false }`). */
  readonly subToggles?: Partial<Record<string, boolean>>;
}

export type BotState =
  | 'PATROL'
  | 'ENGAGE'
  | 'STRAFE_DUEL'
  | 'CROUCH_COVER'
  | 'RELOAD'
  | 'FLANK';

export type MapId = 'vault' | 'long-second';
export type MatchMode = 'TDM' | 'ELIMINATION' | 'FFA';
export type GraphicsMode = 'ultra' | 'high' | 'balanced' | 'turbo';
export type BotDifficulty = 'low' | 'medium' | 'high' | 'expert';

export type WeaponId = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type GrenadeKind = 'he' | 'flash' | 'smoke' | 'fire';

export interface GrenadeInventory {
  he: number;
  flash: number;
  smoke: number;
  fire: number;
}

export interface GrenadePickupDef {
  x: number;
  z: number;
  /** Floor height; 0 when left out. */
  y?: number;
  kind: GrenadeKind;
}

/** 60 fps full-screen sensory FX payload (mutated in place — zero GC per frame). */
export interface ScreenFxState {
  /** 0..1 blinding whiteout opacity (M84 stun). */
  flashWhite: number;
  /** 0..1 retinal afterimage burn-in opacity (frozen frame ghosted over vision). */
  flashAfterimage: number;
  /** 0..1 chromatic double-vision / peripheral recovery blur strength. */
  flashBlur: number;
  /** Retinal drift offsets in px (lagged behind camera yaw/pitch turn!). */
  flashDriftX: number;
  flashDriftY: number;
  /** Monotonic counter bumped whenever a new WebGL frame snapshot is ready. */
  flashSnapshotId: number;
  /** Offscreen canvas holding the exact captured detonation frame (384×216). */
  flashSnapshotCanvas: HTMLCanvasElement | null;
  /** 0..1 thickness of inside-smoke veil when standing inside an M18 cloud. */
  smokeVeil: number;
  /** 0..1 warm torchlight tint inside smoke. */
  smokeWarmth: number;
  /** 0..1 how badly the player is on fire. */
  burn: number;
  /** 0..1 cover of the bomb's flash. Drawn even while dead. */
  bombVeil: number;
  /** Draw that flash as a dim fade instead of white (Reduced effects). */
  bombVeilDim: boolean;
}

/** Cosmetic weapon finish. Purely visual — no gameplay path reads this. */
export type SkinId =
  | 'factory'
  | 'desert'
  | 'winter'
  | 'night'
  | 'blaze'
  | 'porcelain'
  | 'tidal';

/** Real-time engine rendering & frame-pacing telemetry for the optional Perf HUD. */
export interface PerfTelemetry {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  dpr: number;
  activeLights: number;
  visibleBraziers: number;
  graphics: GraphicsMode;
}

/** Plain axis-aligned solid used by physics + ballistics + the radar. */
export interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  kind: 'stone' | 'brick';
  /** What it is made of, for maps that draw their solids as plain blocks. */
  mat?: string;
  name?: string;
  /** Bodies slide off the top instead of standing on it. */
  noStand?: boolean;
  /** Holds bodies back but is not drawn, and bullets pass through. */
  unseen?: boolean;
}

export interface Vec3L {
  x: number;
  y: number;
  z: number;
}

export interface TorchMount {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
}

export interface WeaponPickupDef {
  x: number;
  z: number;
  /** Floor height; 0 when left out. */
  y?: number;
  weapon: WeaponId;
  label: string;
}

export interface Waypoint {
  id: number;
  x: number;
  z: number;
  /** Floor height; only maps with more than one floor set it. */
  y?: number;
  edges: number[];
  /** true when the node sits behind a 1.20 m brick wall — bots crouch here. */
  cover: boolean;
  /** sniper alcove node */
  alcove: boolean;
}

/** The mansion's own odd ways to play; picked on their own, never mixed. */
export type SillyMode = 'off' | 'stopwatch' | 'moon' | 'broken' | 'bomb-first';

export interface MatchSettings {
  map: MapId;
  nuclearEvent: boolean;
  timeMachine: boolean;
  silly: SillyMode;
  /** The mansion after dark. */
  night: boolean;
  allyBots: number;
  enemyBots: number;
  allyDifficulty: BotDifficulty;
  enemyDifficulty: BotDifficulty;
  /** Free-for-all settings. Also used when importing older saves. */
  difficulty: BotDifficulty;
  botCount: number;
  mode: MatchMode;
  scoreLimit: number;
  roundLimit: number;
  allWeapons: boolean;
  startWeapon: WeaponId;
  /** Weapon finish applied to every viewmodel. Cosmetic only. */
  skin: SkinId;
  sensitivity: number;
  zoomSensRatio: number;
  baseFov: number;
  /** The same for phones, measured side to side: their screens are far too wide for the other one. */
  touchFov: number;
  volume: number;
  /** The mansion's party song, on top of the master volume. */
  music: number;
  muted: boolean;
  graphics: GraphicsMode;
  /** Auto-adjust pixel ratio smoothly to defend 60 fps under GPU load. */
  dynamicRes: boolean;
  /** Compact corner telemetry strip (FPS, frame ms, draw calls, tris, DPR, lights). */
  showPerf: boolean;
  /** Mount optional tactical red-dot optic on M4A1. */
  m4Optic: boolean;
  /** Mount optional tactical red-dot optic on AK-47. */
  akOptic: boolean;
  /** Softer flash, no screen shake. The rules stay the same. */
  reducedFx: boolean;
  /** Hides dares and event messages. The story and danger warnings stay. */
  calmHud: boolean;
  /** Play in full screen on a computer. Only there can the game keep Ctrl+W to itself. */
  fullScreen: boolean;
  /** On-screen thumb controls — auto-enabled on coarse-pointer devices. */
  touchControls: boolean;

  /* ------------------------------------------------------------ mobile */

  /** Gyro aim. `scope` only feeds sensor rotation while zoomed. */
  gyro: GyroMode;
  /** Hip-fire gyro multiplier (0.2–3.0). */
  gyroSens: number;
  /** Scoped gyro multiplier — stacks on top of `zoomSensRatio`. */
  gyroSensScope: number;
  /** 0 = raw/responsive, 1 = heavy smoothing. */
  gyroSmooth: number;
  aimAssist: AimAssist;
  /** Phones: shoot by itself while the crosshair is on an enemy. */
  autoFire: boolean;
  /** Which set of phone defaults these settings started from. */
  phoneTune: number;
  /** Thumb-look angular rate, independent of the mouse `sensitivity`. */
  touchSens: number;
  /** 0 = linear, 1 = strong flick acceleration. */
  touchAccel: number;
  crouchMode: StanceMode;
  zoomMode: StanceMode;
  /** Joystick behaviour — `floating` re-centres under the thumb on touch. */
  stickMode: StickMode;
  /** Dragging off a held fire button aims, so 2-finger play can still track. */
  fireDragAim: boolean;
  /** Vibration on fire / hit / death (Android; no-op on iOS). */
  haptics: boolean;
  /** Opt-in 1.12× speed when the stick is pegged forward. */
  sprintAid: boolean;
  /** Persistent PUBG-style modular character loadout (syncs Lobby Wardrobe -> 1st-Person Arms). */
  playerLoadout: CharacterLoadout;
}

/** Gyro aim source. */
export type GyroMode = 'off' | 'always' | 'scope';
export type AimAssist = 'off' | 'low' | 'medium';
/** `hold` = active while the button is down, `toggle` = tap to latch. */
export type StanceMode = 'hold' | 'toggle';
/**
 * Joystick origin. `fixed` keeps the stick anchored to its layout slot;
 * `floating` spawns it under the thumb wherever you touch the left zone, which
 * is what every modern mobile shooter uses.
 */
export type StickMode = 'fixed' | 'floating';

/** Cheap per-frame readout for the touch overlay (mutated in place by the engine). */
export interface TouchState {
  weapon: WeaponId;
  scoped: 0 | 1 | 2;
  silenced: boolean;
  crouching: boolean;
  reloading: boolean;
  mag: number;
  reserve: number;
  alive: boolean;
  walking: boolean;
  activeGrenade: GrenadeKind | null;
  grenades: GrenadeInventory;
  priming: boolean;
  /** The gun a swap brings back, if there is one. */
  other: WeaponId | null;
  /** The gun you hold, or go back to from the knife. */
  gun: WeaponId;
  driving: boolean;
  /** Looking out from the driver's seat. */
  inside: boolean;
  /** What the use button does here, if anything. */
  use: MansionHudState['prompt'];
  /** A jump here climbs or vaults something. */
  ledge: boolean;
  /** Charges in the Stopwatch, while it is on your belt. */
  watch: number;
  /** Seconds this reload takes from start to end. */
  reloadTime: number;
}

export const DEFAULT_SETTINGS: MatchSettings = {
  map: 'vault',
  nuclearEvent: true,
  timeMachine: true,
  silly: 'off',
  night: false,
  difficulty: 'medium',
  botCount: 7,
  allyBots: 3,
  enemyBots: 4,
  allyDifficulty: 'medium',
  enemyDifficulty: 'medium',
  mode: 'TDM',
  scoreLimit: 50,
  roundLimit: 10,
  allWeapons: true,
  startWeapon: 1,
  skin: 'factory',
  sensitivity: 2.2,
  zoomSensRatio: 1.0,
  baseFov: 75,
  touchFov: 84,
  volume: 0.6,
  music: 0.5,
  muted: false,
  graphics: 'high',
  dynamicRes: true,
  showPerf: false,
  m4Optic: true,
  akOptic: false,
  reducedFx: false,
  calmHud: false,
  fullScreen: true,
  touchControls: false,
  gyro: 'off',
  gyroSens: 1.0,
  gyroSensScope: 0.7,
  gyroSmooth: 0.35,
  aimAssist: 'off',
  autoFire: false,
  phoneTune: 0,
  touchSens: 3.6,
  touchAccel: 0.25,
  crouchMode: 'toggle',
  zoomMode: 'toggle',
  stickMode: 'fixed',
  fireDragAim: true,
  haptics: true,
  sprintAid: false,
  playerLoadout: {
    baseId: 'operator_v9',
    slots: {
      helmet: 'ct_helmet',
      mask: 'ct_mask_goggles',
      vest: 'ct_vest',
      shirt: 'ct_shirt',
      pants: 'ct_pants_v2',
      gloves: 'ct_gloves',
      boots: 'ct_boots_v2',
    },
    subToggles: {
      Headset: true,
      Microphone: true,
      Slot_KneePads: true,
      Slot_Holster: true,
      Slot_Belt: true,
    },
  },
};

export interface KillFeedEntry {
  id: number;
  killer: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  killerTeam: Team;
  victimTeam: Team;
  born: number;
}

export interface ScoreRow {
  name: string;
  team: Team;
  kills: number;
  deaths: number;
  /** kills where the victim had been damaged by this operator inside the window */
  assists: number;
  /** total health actually removed from opponents this match */
  damage: number;
  isPlayer: boolean;
  alive: boolean;
  ping: number;
}

export interface RadarBlip {
  x: number;
  y: number;
  z: number;
  yaw: number;
  team: Team;
  isPlayer: boolean;
  /** true = fully visible (spotted / firing) */
  spotted: boolean;
  alive: boolean;
}

export interface DamageArc {
  /** radians, world-relative bearing of the damage source */
  angle: number;
  born: number;
}

/** The mansion's own HUD: marker, dares, messages, breath, the use key. */
export interface MansionHudState {
  /** One line about an event or a reward; hidden under the story. */
  line: { title: string; detail: string; reward: boolean } | null;
  dare: { title: string; detail: string; seconds: number } | null;
  daresDone: string[];
  /** 0..1 of a full breath; 1 when nothing is wrong. */
  breath: number;
  underwater: boolean;
  /** What the use key does here. */
  temporal?: import('./systems/temporal').TemporalHud | null;
  prompt: 'machine' | 'door' | 'close' | 'zip' | 'drive' | 'crate' | null;
  /** Where a supply crate is, or will come down. */
  drop: { x: number; z: number } | null;
  /** What Space would get you up or over. */
  ledge: 'up' | 'over' | null;
  /** The car the player is driving. */
  car: { name: string; kmh: number; health: number; inside: boolean; burning: boolean } | null;
  /** The player carries the Stopwatch, and has it out. */
  stopwatch: { out: boolean; bolts: number; hanging: number } | null;
  /** No radar while the power is out. */
  powerCut: boolean;
  /** Standing still too long: about to be, or being, shown to enemies. */
  camping: 'soon' | 'seen' | null;
}

/** Shown while waiting to respawn. */
export interface DeathCard {
  killer: string;
  weapon: string;
  /** Health the killer had left, or null when nobody did it. */
  health: number | null;
  /** The gun picks are live. */
  ready: boolean;
  nextWeapon: WeaponId;
}

/** Where to go, in screen space (0..1); off-screen marks sit on the edge. */
export interface MarkerState {
  x: number;
  y: number;
  metres: number;
  label: string;
  /** Pointing direction in radians when off screen, else null. */
  edge: number | null;
}

export interface HudSnapshot {
  health: number;
  armor: number;
  alive: boolean;
  weapon: WeaponId;
  weaponName: string;
  mag: number;
  reserve: number;
  silenced: boolean;
  reloading: boolean;
  reloadProgress: number;
  scoped: 0 | 1 | 2;
  spread: number;
  fps: number;
  frameMs: number;
  scoreCT: number;
  scoreT: number;
  mode: MatchMode;
  playerKills: number;
  leaderKills: number;
  leaderName: string;
  runnerUpKills: number;
  runnerUpName: string;
  round: number;
  roundLimit: number;
  scoreLimit: number;
  roundTime: number;
  roundState: string;
  /** seconds until the next round starts; 0 unless the round just ended */
  roundOverIn: number;
  /** center-screen banner shown during ROUND_OVER */
  roundBanner: string;
  /** The one line of story on screen, or null. `seconds` shows a big countdown. */
  story: { title: string; detail: string; seconds: number | null; danger: boolean } | null;
  /** The closing shot is playing: hide the rest of the HUD. */
  cinematic: boolean;
  matchOver: boolean;
  winner: string;
  killfeed: KillFeedEntry[];
  scoreboard: ScoreRow[];
  radar: RadarBlip[];
  damage: DamageArc[];
  hitmarker: number;
  headshot: number;
  killConfirm: number;
  hurtFlash: number;
  respawnIn: number;
  spawnShield: number;
  boltProgress: number;
  unlockedWeapons: number[];
  grenades: GrenadeInventory;
  activeGrenade: GrenadeKind | null;
  grenadePriming: boolean;
  grenadeFuse: number | null;
  grenadeFuseProgress: number;
  grenadeThrowing: boolean;
  grenadePrimeMode: 'over' | 'under';
  /** Recent floor pickup notification pulse (`'he' | 'flash' | 'smoke' | null`). */
  grenadePickupKind: GrenadeKind | null;
  grenadePickupT: number;
  /** Enemy bots flashed by player's latest M84 stun (tactical confirmation). */
  flashedCount: number;
  flashedConfirmT: number;
  /** true when the barrel is pressed into a wall and the weapon is lowered. */
  muzzleBlocked: boolean;
  /** Name of the part of the map you are in. */
  place: string;
  death: DeathCard | null;
  /** Teammate being watched after dying in Elimination. */
  watching: string | null;
  /** Kills in quick succession, merged into one line. */
  killCombo: number;
  mansion: MansionHudState | null;
  /** Optional live GPU/CPU performance telemetry (populated when `showPerf` is ON). */
  perf: PerfTelemetry | null;
}

export interface EngineEvent {
  type: 'pause' | 'resume' | 'matchOver';
  winner?: string;
}
