/**
 * STRIKE 1000 — touch layout schema, presets and persistence.
 *
 * Coordinates are normalised (0..1) against the *safe frame* element, whose box
 * is already inset by `env(safe-area-inset-*)`. That means a percentage is
 * exact on notched phones and the editor only needs one getBoundingClientRect().
 *
 * Placement rule: the HUD owns the top-left radar, the score in the top middle and
 * the kill feed top right, so no default button may sit under them. Buttons lie in
 * an arc around the right thumb, the biggest where it rests, and the weapon card
 * sits in the bottom middle, over the health bar.
 *
 * No React, no three.js, no allocation in the hot path.
 */

export type TouchActionId =
  | 'fire'
  | 'fireLeft'
  | 'zoom'
  | 'jump'
  | 'crouch'
  | 'reload'
  | 'lastWeapon'
  | 'grenade'
  | 'walk'
  | 'suppressor'
  | 'weaponStrip'
  | 'gyroRecenter'
  | 'pause';

export interface TouchButtonDef {
  id: TouchActionId;
  /** 0..1 of the safe frame — button centre. */
  x: number;
  y: number;
  /** 0.7..1.6 multiplier on the registry base size. */
  size: number;
  /** 0.25..1 */
  opacity: number;
  visible: boolean;
}

export interface TouchStickDef {
  x: number;
  y: number;
  size: number;
}

export interface TouchLayout {
  version: 2;
  /** Preset id, or `custom` once the player moves anything. */
  preset: string;
  buttons: TouchButtonDef[];
  stick: TouchStickDef;
  snap: boolean;
}

/** Base px sizes at `size: 1`. `weaponStrip` is a scaled row, not a pad. */
export const BASE_SIZE: Record<TouchActionId, number> = {
  fire: 90,
  fireLeft: 68,
  zoom: 62,
  jump: 58,
  crouch: 56,
  reload: 50,
  lastWeapon: 54,
  grenade: 52,
  walk: 48,
  suppressor: 44,
  weaponStrip: 0,
  gyroRecenter: 44,
  pause: 42,
};

export const ALL_ACTIONS = Object.keys(BASE_SIZE) as TouchActionId[];

export const STICK_BASE = 124;

/** Buttons are sized for a screen 800 by 390 points, and grow and shrink with it so they never touch. */
export function screenScale(width: number, height: number): number {
  return clamp(Math.min(width / 800, height / 390), 0.78, 1.4);
}

export const LIMITS = {
  min: 0.03,
  max: 0.97,
  sizeMin: 0.7,
  sizeMax: 1.6,
  opacityMin: 0.25,
  opacityMax: 1,
  stickMin: 0.6,
  stickMax: 1.7,
  snapStep: 0.025,
} as const;

export const LAYOUT_KEY = 'strike1000.layout.v1';
export const DEFAULT_PRESET = 'three-finger';

/* ------------------------------------------------------------- helpers */
function mk(
  id: TouchActionId,
  x: number,
  y: number,
  size = 1,
  opacity = 1,
  visible = true,
): TouchButtonDef {
  return { id, x, y, size, opacity, visible };
}

export function padSize(id: TouchActionId, def: TouchButtonDef, scale = 1): number {
  return Math.round(BASE_SIZE[id] * def.size * scale);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Mutates in place — the editor calls this on every drag frame. */
export function clampButton(b: TouchButtonDef): TouchButtonDef {
  /* Wide elements need a wider guard or their row hangs off the frame edge. */
  b.size = clamp(b.size, LIMITS.sizeMin, LIMITS.sizeMax);
  const margin = (HALF_WIDTH[b.id] ?? 0) * b.size;
  b.x = clamp(b.x, Math.max(LIMITS.min, margin), Math.min(LIMITS.max, 1 - margin));
  b.y = clamp(b.y, LIMITS.min, LIMITS.max);
  b.opacity = clamp(b.opacity, LIMITS.opacityMin, LIMITS.opacityMax);
  return b;
}

/**
 * Half-width, as a fraction of the frame, that a button must keep clear of the
 * screen edge. Only the scaled weapon row is wide enough to matter.
 */
const HALF_WIDTH: Partial<Record<TouchActionId, number>> = {
  weaponStrip: 0.13,
};

/**
 * The pause button is the only route to the settings, the layout editor and
 * "quit match". Hiding it strands the player in a live match with no exit, so
 * it is never allowed to stay hidden.
 */
function forceCritical(l: TouchLayout): TouchLayout {
  for (const b of l.buttons) {
    if (b.id === 'pause') b.visible = true;
  }
  return l;
}

function normalizeButton(b: TouchButtonDef): TouchButtonDef {
  const out: TouchButtonDef = {
    id: b.id,
    x: Number.isFinite(b.x) ? b.x : 0.5,
    y: Number.isFinite(b.y) ? b.y : 0.5,
    size: Number.isFinite(b.size) ? b.size : 1,
    opacity: Number.isFinite(b.opacity) ? b.opacity : 1,
    visible: b.visible !== false,
  };
  return clampButton(out);
}

function layout(
  preset: string,
  buttons: TouchButtonDef[],
  stick: TouchStickDef,
): TouchLayout {
  return { version: 2, preset, buttons, stick, snap: true };
}

/* ------------------------------------------------------------- presets */

/**
 * `three-finger` — the shipped default. `fireLeft` sits on the left edge under
 * the radar, so a left finger can fire while the left thumb keeps the stick
 * and the right thumb aims + fires independently.
 */
function threeFinger(): TouchLayout {
  return layout(
    'three-finger',
    [
      mk('pause', 0.966, 0.085, 0.9),
      mk('weaponStrip', 0.5, 0.865, 1),
      mk('fireLeft', 0.085, 0.42, 1),
      mk('gyroRecenter', 0.67, 0.2, 0.9),
      mk('fire', 0.855, 0.66, 1),
      mk('zoom', 0.95, 0.42, 1),
      mk('jump', 0.957, 0.64, 1),
      mk('crouch', 0.93, 0.87, 1),
      mk('reload', 0.8, 0.89, 1),
      mk('lastWeapon', 0.745, 0.66, 1),
      mk('grenade', 0.77, 0.425, 1),
      /* Analog stick tilt already walks silently, so this starts hidden. */
      mk('walk', 0.27, 0.9, 1, 1, false),
      mk('suppressor', 0.695, 0.88, 1),
    ],
    { x: 0.155, y: 0.76, size: 1 },
  );
}

/** `two-finger` — right thumb aims and fires; no left fire, cleanest HUD. */
function twoFinger(): TouchLayout {
  return layout(
    'two-finger',
    [
      mk('pause', 0.966, 0.085, 0.9),
      mk('weaponStrip', 0.5, 0.865, 1),
      mk('fireLeft', 0.085, 0.42, 1, 1, false),
      mk('gyroRecenter', 0.67, 0.2, 0.9),
      mk('fire', 0.85, 0.65, 1.12),
      mk('zoom', 0.95, 0.4, 1),
      mk('jump', 0.96, 0.63, 0.95),
      mk('crouch', 0.935, 0.87, 1),
      mk('reload', 0.795, 0.9, 1),
      mk('lastWeapon', 0.735, 0.66, 1),
      mk('grenade', 0.765, 0.41, 1),
      mk('walk', 0.27, 0.9, 1, 1, false),
      mk('suppressor', 0.69, 0.89, 1),
    ],
    { x: 0.155, y: 0.76, size: 1.05 },
  );
}

/** `four-claw` — both index fingers on shoulder buttons, jump on the left thumb. */
function fourClaw(): TouchLayout {
  return layout(
    'four-claw',
    [
      mk('pause', 0.966, 0.085, 0.85),
      mk('weaponStrip', 0.5, 0.865, 1),
      mk('fireLeft', 0.085, 0.42, 1.15),
      mk('gyroRecenter', 0.67, 0.2, 0.9),
      mk('fire', 0.865, 0.7, 1.05),
      mk('zoom', 0.94, 0.4, 1.15),
      mk('crouch', 0.96, 0.87, 1),
      mk('jump', 0.29, 0.9, 1),
      mk('reload', 0.77, 0.89, 1),
      mk('lastWeapon', 0.75, 0.66, 1),
      mk('grenade', 0.79, 0.43, 1),
      mk('walk', 0.235, 0.5, 1, 1, false),
      mk('suppressor', 0.69, 0.88, 1),
    ],
    { x: 0.155, y: 0.75, size: 1.05 },
  );
}

/** `sniper` — big zoom target adjacent to crouch, oversized left fire. */
function sniper(): TouchLayout {
  return layout(
    'sniper',
    [
      mk('pause', 0.966, 0.085, 0.85),
      mk('weaponStrip', 0.5, 0.865, 1),
      mk('fireLeft', 0.085, 0.42, 1.15),
      mk('gyroRecenter', 0.67, 0.2, 0.9),
      mk('fire', 0.855, 0.7, 1),
      mk('zoom', 0.9, 0.38, 1.45),
      mk('crouch', 0.93, 0.89, 0.95),
      mk('jump', 0.957, 0.66, 0.95),
      mk('reload', 0.8, 0.91, 0.95),
      mk('lastWeapon', 0.745, 0.7, 1),
      mk('grenade', 0.765, 0.45, 1),
      mk('walk', 0.27, 0.9, 1, 1, false),
      mk('suppressor', 0.695, 0.9, 0.95),
    ],
    { x: 0.155, y: 0.76, size: 1 },
  );
}

/** `left-handed` — mirror of the default; stick lives on the right. */
function leftHanded(): TouchLayout {
  const src = threeFinger();
  const buttons = src.buttons.map((b) =>
    b.id === 'pause' ? clampButton({ ...b }) : clampButton({ ...b, x: 1 - b.x }),
  );
  return layout('left-handed', buttons, { x: 1 - src.stick.x, y: src.stick.y, size: 1 });
}

export interface PresetEntry {
  label: string;
  note: string;
  build: () => TouchLayout;
}

export const PRESETS: Record<string, PresetEntry> = {
  'three-finger': {
    label: '3-FINGER',
    note: 'Left index fire · left thumb stick · right thumb aim',
    build: threeFinger,
  },
  'two-finger': {
    label: '2-FINGER',
    note: 'Right thumb aims and fires together',
    build: twoFinger,
  },
  'four-claw': {
    label: '4-CLAW',
    note: 'Both index fingers · jump on the left thumb',
    build: fourClaw,
  },
  sniper: {
    label: 'SNIPER',
    note: 'Oversized zoom beside crouch · left fire',
    build: sniper,
  },
  'left-handed': {
    label: 'LEFT-HAND',
    note: 'Mirrored — stick on the right',
    build: leftHanded,
  },
};

export const PRESET_ORDER = [
  'three-finger',
  'two-finger',
  'four-claw',
  'sniper',
  'left-handed',
];

/* --------------------------------------------------------- persistence */

export function applyPreset(id: string): TouchLayout {
  const entry = PRESETS[id] ?? PRESETS[DEFAULT_PRESET];
  return entry.build();
}

export function saveLayout(l: TouchLayout): TouchLayout {
  const forced = forceCritical(cloneLayout(l));
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(forced));
  } catch {
    /* storage may be unavailable */
  }
  return forced;
}

/**
 * Merge-by-id: saved buttons win, actions added in a later build are appended
 * from the preset, unknown ids are dropped. This is what keeps adding new
 * actions non-breaking for existing players.
 */
export function loadLayout(): TouchLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return applyPreset(DEFAULT_PRESET);
    const parsed = JSON.parse(raw) as Partial<TouchLayout> | null;
    if (!parsed || typeof parsed !== 'object') return applyPreset(DEFAULT_PRESET);

    const presetId =
      typeof parsed.preset === 'string' && PRESETS[parsed.preset]
        ? parsed.preset
        : DEFAULT_PRESET;
    const base = applyPreset(presetId);
    // Presets saved before the layout was redone take the new places. A layout somebody made stays theirs.
    if ((parsed.version as number) !== 2 && parsed.preset !== 'custom') return base;

    const saved = Array.isArray(parsed.buttons) ? parsed.buttons : [];
    const byId = new Map<TouchActionId, TouchButtonDef>();
    for (const b of saved) {
      if (!b || typeof b.id !== 'string') continue;
      if (!ALL_ACTIONS.includes(b.id as TouchActionId)) continue;
      byId.set(b.id as TouchActionId, normalizeButton(b as TouchButtonDef));
    }
    const buttons = base.buttons.map((d) => byId.get(d.id) ?? d);
    /* A saved layout from an older build may have hidden the pause button. */
    for (const b of buttons) if (b.id === 'pause') b.visible = true;

    const rawStick = parsed.stick && typeof parsed.stick === 'object' ? parsed.stick : null;
    const stick: TouchStickDef = rawStick
      ? {
          x: clamp(Number.isFinite(rawStick.x) ? rawStick.x : base.stick.x, LIMITS.min, LIMITS.max),
          y: clamp(Number.isFinite(rawStick.y) ? rawStick.y : base.stick.y, LIMITS.min, LIMITS.max),
          size: clamp(
            Number.isFinite(rawStick.size) ? rawStick.size : base.stick.size,
            LIMITS.stickMin,
            LIMITS.stickMax,
          ),
        }
      : base.stick;

    return {
      version: 2,
      preset: typeof parsed.preset === 'string' ? parsed.preset : DEFAULT_PRESET,
      buttons,
      stick,
      snap: parsed.snap !== false,
    };
  } catch {
    return applyPreset(DEFAULT_PRESET);
  }
}

/** Deep-ish clone with a fresh button array, for editor drafts. */
export function cloneLayout(l: TouchLayout): TouchLayout {
  return {
    version: 2,
    preset: l.preset,
    buttons: l.buttons.map((b) => ({ ...b })),
    stick: { ...l.stick },
    snap: l.snap,
  };
}

/** Snap a normalised coordinate to the editor grid. */
export function snapValue(v: number, snap: boolean): number {
  if (!snap) return v;
  const step = LIMITS.snapStep;
  return Math.round(v / step) * step;
}
