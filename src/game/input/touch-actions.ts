/**
 * STRIKE 1000 — touch action registry.
 *
 * One table describes every on-screen control so the overlay stays data-driven:
 * adding a button is a change here plus a handler, never a new JSX branch.
 * Framework-agnostic — `glyph` is a key the overlay maps to a picture.
 */
import type { TouchActionId } from './touch-layout';

export type GlyphKey =
  | 'bullet'
  | 'crosshair'
  | 'jump'
  | 'crouch'
  | 'reload'
  | 'volumeX'
  | 'footprints'
  | 'compass'
  | 'pause'
  | 'grid'
  | 'flame'
  | 'knife';

export interface ActionMeta {
  label: string;
  glyph: GlyphKey;
  tone: 'default' | 'fire' | 'zoom';
  hint: string;
  /** Only meaningful while this weapon is equipped (2 = M4A1). */
  weaponOnly?: number;
}

export const ACTIONS: Record<TouchActionId, ActionMeta> = {
  fire: {
    label: 'FIRE',
    glyph: 'bullet',
    tone: 'fire',
    hint: 'Hold for auto · tap for semi',
  },
  fireLeft: {
    label: 'FIRE',
    glyph: 'bullet',
    tone: 'fire',
    hint: 'Left-index fire — three-finger play',
  },
  zoom: {
    label: 'ZOOM',
    glyph: 'crosshair',
    tone: 'zoom',
    hint: 'Scope · AWP cycles 3× → 8× → off',
  },
  jump: { label: 'JUMP', glyph: 'jump', tone: 'default', hint: 'Ceiling-clamped hop' },
  crouch: {
    label: 'CROUCH',
    glyph: 'crouch',
    tone: 'default',
    hint: 'Duck below the 1.35 m brick',
  },
  reload: { label: 'RELOAD', glyph: 'reload', tone: 'default', hint: 'Magazine change' },
  lastWeapon: {
    label: 'KNIFE',
    glyph: 'knife',
    tone: 'default',
    hint: 'Knife out · again for your gun',
  },
  walk: {
    label: 'WALK',
    glyph: 'footprints',
    tone: 'default',
    hint: 'Silent movement · tighter spread',
  },
  suppressor: {
    label: 'SUPP',
    glyph: 'volumeX',
    tone: 'default',
    hint: 'M4A1 suppressor toggle',
    weaponOnly: 2,
  },
  weaponStrip: {
    label: 'GUNS',
    glyph: 'grid',
    tone: 'default',
    hint: 'Your gun and the one you had before',
  },
  gyroRecenter: {
    label: 'GYRO',
    glyph: 'compass',
    tone: 'default',
    hint: 'Re-zero the gyro to your current aim',
  },
  pause: { label: 'MENU', glyph: 'pause', tone: 'default', hint: 'Pause · settings · layout' },
  grenade: {
    label: 'NADE',
    glyph: 'flame',
    tone: 'default',
    hint: 'Cycle HE · Stun · Smoke · Fire (Fire = Throw · Zoom = Lob)',
  },
};

export function actionMeta(id: TouchActionId): ActionMeta {
  return ACTIONS[id];
}
