import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Flame,
  Footprints,
  Pause,
  Repeat,
  RotateCw,
  VolumeX,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import type { GameEngine } from '../game/engine/game-engine';
import type { MatchSettings, TouchState, WeaponId } from '../game/types';
import { KnifeIcon } from './KnifeIcon';
import { KNIFE, WEAPON_ORDER, WEAPONS } from '../game/weapons/weapon-specs';
import { readStick } from '../game/input/touch-input';
import { gyro } from '../game/input/gyro';
import { actionMeta, type GlyphKey } from '../game/input/touch-actions';
import { FIRE_DRAG_SLOP, TOUCH_TAP_SLOP } from '../game/constants';
import {
  STICK_BASE,
  padSize,
  type TouchActionId,
  type TouchButtonDef,
  type TouchLayout,
} from '../game/input/touch-layout';

const WEAPON_IDS: WeaponId[] = WEAPON_ORDER;
const HINT_KEY = 'strike1000.hintSeen.v1';

export const GLYPHS: Record<GlyphKey, LucideIcon> = {
  crosshair: Crosshair,
  zoom: ZoomIn,
  chevronUp: ChevronUp,
  chevronDown: ChevronDown,
  rotate: RotateCw,
  repeat: Repeat,
  volumeX: VolumeX,
  footprints: Footprints,
  compass: Compass,
  pause: Pause,
  grid: Crosshair,
  flame: Flame,
};

/** `left/top` percentages of the safe frame, centred on the anchor point. */
export function anchorStyle(x: number, y: number): React.CSSProperties {
  return { left: `${x * 100}%`, top: `${y * 100}%`, transform: 'translate(-50%,-50%)' };
}

/* --------------------------------------------------------------- buttons */
interface PadProps {
  def: TouchButtonDef;
  active?: boolean;
  dim?: boolean;
  onDown?: () => void;
  onUp?: () => void;
  onTap?: () => void;
  /** Fired once the thumb has slid past the drag slop — used for fire-drag aim. */
  onDrag?: (dx: number, dy: number) => void;
}

function Pad({ def, active = false, dim = false, onDown, onUp, onTap, onDrag }: PadProps) {
  const meta = actionMeta(def.id);
  const Glyph = GLYPHS[meta.glyph];
  const size = padSize(def.id, def);
  const [held, setHeld] = useState(false);

  const pointer = useRef(-1);
  const last = useRef({ x: 0, y: 0 });
  const travel = useRef(0);

  return (
    <button
      type="button"
      disabled={dim}
      aria-label={meta.label}
      data-held={held}
      data-active={active}
      data-tone={meta.tone}
      data-dim={dim}
      data-action={def.id}
      className="touch-pad absolute select-none"
      style={{
        ...anchorStyle(def.x, def.y),
        width: size,
        height: size,
        opacity: def.opacity,
        pointerEvents: dim ? 'none' : 'auto',
        touchAction: 'none',
      }}
      onPointerDown={(e) => {
        if (pointer.current !== -1) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* capture unsupported */
        }
        pointer.current = e.pointerId;
        last.current.x = e.clientX;
        last.current.y = e.clientY;
        travel.current = 0;
        setHeld(true);
        onDown?.();
      }}
      onPointerMove={(e) => {
        if (e.pointerId !== pointer.current) return;
        const dx = e.clientX - last.current.x;
        const dy = e.clientY - last.current.y;
        if (dx === 0 && dy === 0) return;
        last.current.x = e.clientX;
        last.current.y = e.clientY;
        travel.current += Math.abs(dx) + Math.abs(dy);
        if (onDrag && travel.current > FIRE_DRAG_SLOP) {
          e.preventDefault();
          onDrag(dx, dy);
        }
      }}
      onPointerUp={(e) => {
        if (e.pointerId !== pointer.current) return;
        e.stopPropagation();
        pointer.current = -1;
        setHeld(false);
        onUp?.();
        /* Only a press that stayed put counts as a tap — sliding a thumb across
           a pad on the way to another must not trigger it. */
        if (travel.current <= TOUCH_TAP_SLOP) onTap?.();
      }}
      onPointerCancel={(e) => {
        if (e.pointerId !== pointer.current) return;
        pointer.current = -1;
        setHeld(false);
        onUp?.();
      }}
      onLostPointerCapture={(e) => {
        if (e.pointerId !== pointer.current) return;
        pointer.current = -1;
        setHeld(false);
        onUp?.();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="touch-pad-glyph">
        <Glyph size={Math.max(13, Math.round(size * 0.3))} />
      </span>
      <span className="touch-pad-label">{meta.label}</span>
    </button>
  );
}

/* ----------------------------------------------------------- weapon strip */
function WeaponStrip({
  def,
  engine,
  weapon,
  activeWeapon,
  allWeapons,
  startWeapon,
}: {
  def: TouchButtonDef;
  engine: GameEngine;
  weapon: WeaponId;
  activeWeapon: WeaponId | null;
  allWeapons: boolean;
  startWeapon: WeaponId;
}) {
  const tapStart = useRef({ id: -1, x: 0, y: 0 });
  return (
    <div
      className="absolute flex items-center gap-1"
      style={{
        ...anchorStyle(def.x, def.y),
        transform: `translate(-50%,-50%) scale(${def.size})`,
        opacity: def.opacity,
        pointerEvents: 'auto',
      }}
    >
      {WEAPON_IDS.map((id) => {
        // Keep the player's equipped weapon tappable even while holding a grenade in Single-Weapon mode.
        // The knife is always there, and so is the way back from it.
        const usable = allWeapons || weapon === id || id === KNIFE || id === startWeapon;
        return (
          <button
            key={id}
            type="button"
            disabled={!usable}
            data-active={activeWeapon === id}
            aria-label={WEAPONS[id].name}
            className="touch-slot select-none"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              tapStart.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              if (tapStart.current.id !== e.pointerId) return;
              const d = Math.hypot(e.clientX - tapStart.current.x, e.clientY - tapStart.current.y);
              tapStart.current.id = -1;
              if (d <= TOUCH_TAP_SLOP) engine.touchSelectWeapon(id);
            }}
            onPointerCancel={() => {
              tapStart.current.id = -1;
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span className="touch-slot-num">{id === KNIFE ? <KnifeIcon width={22} /> : WEAPONS[id].slot}</span>
            <span className="touch-slot-name">{WEAPONS[id].short}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- overlay */
export function TouchControls({
  engine,
  onPause,
  layout,
  settings,
}: {
  engine: GameEngine;
  onPause: () => void;
  layout: TouchLayout;
  settings: MatchSettings;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef<HTMLDivElement | null>(null);
  const floatBaseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const joyPointer = useRef<number | null>(null);
  const joyCentre = useRef({ x: 0, y: 0, r: 1 });

  const lookPointer = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });

  const [crouch, setCrouch] = useState(false);
  const crouchRef = useRef(false);
  const [ts, setTs] = useState<TouchState>(() => ({ ...engine.getTouchState() }));
  const [hint, setHint] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const stickPx = STICK_BASE * layout.stick.size;
  const stickOnRight = layout.stick.x > 0.5;
  const floating = settings.stickMode === 'floating';

  const dismissHint = useCallback(() => {
    setHint(false);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      /* storage may be unavailable */
    }
  }, []);

  /* low-rate, dirty-checked readout so the overlay never re-renders per frame */
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = engine.getTouchState();
      if (crouchRef.current !== s.crouching) {
        crouchRef.current = s.crouching;
        setCrouch(s.crouching);
      }
      setTs((prev) =>
        prev.weapon === s.weapon &&
        prev.scoped === s.scoped &&
        prev.silenced === s.silenced &&
        prev.crouching === s.crouching &&
        prev.walking === s.walking &&
        prev.reloading === s.reloading &&
        prev.mag === s.mag &&
        prev.reserve === s.reserve &&
        prev.alive === s.alive &&
        prev.activeGrenade === s.activeGrenade &&
        prev.priming === s.priming &&
        prev.grenades.he === s.grenades.he &&
        prev.grenades.flash === s.grenades.flash &&
        prev.grenades.smoke === s.grenades.smoke &&
        prev.grenades.fire === s.grenades.fire
          ? prev
          : { ...s, grenades: { ...s.grenades } },
      );
    }, 140);
    return () => window.clearInterval(id);
  }, [engine]);

  useEffect(() => {
    if (!hint) return;
    const id = window.setTimeout(dismissHint, 5000);
    return () => window.clearTimeout(id);
  }, [hint, dismissHint]);

  /* never leave a stale input latched when the overlay unmounts */
  useEffect(() => {
    return () => {
      engine.clearTouchMove();
      engine.setTouchCrouch(false);
      engine.setTouchWalk(false);
      engine.touchFireUp();
      engine.touchZoomUp();
    };
  }, [engine]);

  const setCrouchState = useCallback(
    (v: boolean) => {
      crouchRef.current = v;
      setCrouch(v);
      engine.setTouchCrouch(v);
    },
    [engine],
  );

  /* ------------------------------------------------------------- joystick */
  const moveStick = useCallback(
    (clientX: number, clientY: number) => {
      const c = joyCentre.current;
      const v = readStick(clientX - c.x, clientY - c.y, c.r);
      // screen-space +y points down; forward is -y
      engine.setTouchMove(v.x, -v.y);
      const knob = knobRef.current;
      if (knob) knob.style.transform = `translate(${v.x * c.r}px, ${v.y * c.r}px)`;
    },
    [engine],
  );

  const endStick = useCallback(() => {
    joyPointer.current = null;
    engine.clearTouchMove();
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)';
    const base = floatBaseRef.current;
    if (base) base.style.display = 'none';
  }, [engine]);

  /** Position the floating base under the thumb, in safe-frame coordinates. */
  const placeFloat = useCallback((clientX: number, clientY: number) => {
    const root = rootRef.current;
    const base = floatBaseRef.current;
    if (!root || !base) return;
    const r = root.getBoundingClientRect();
    base.style.display = 'block';
    base.style.left = `${clientX - r.left}px`;
    base.style.top = `${clientY - r.top}px`;
  }, []);

  /** Anchored stick: origin is the centre of the pad itself. */
  const onStickDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (joyPointer.current !== null) return;
    e.preventDefault();
    e.stopPropagation();
    const el = stickRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    joyCentre.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      r: rect.width / 2,
    };
    joyPointer.current = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported */
    }
    moveStick(e.clientX, e.clientY);
  };

  /**
   * Floating stick: the thumb's landing point *becomes* the origin, so a press
   * that lands off-centre produces no phantom step and the stick is always
   * reachable without looking down.
   */
  const onFloatDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (joyPointer.current !== null) return;
    e.preventDefault();
    e.stopPropagation();
    const zone = e.currentTarget;
    joyPointer.current = e.pointerId;
    joyCentre.current = { x: e.clientX, y: e.clientY, r: stickPx / 2 };
    try {
      zone.setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported */
    }
    placeFloat(e.clientX, e.clientY);
    moveStick(e.clientX, e.clientY);
  };

  const onStickMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.pointerId !== joyPointer.current) return;
    e.preventDefault();
    moveStick(e.clientX, e.clientY);
  };

  const onStickUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.pointerId !== joyPointer.current) return;
    endStick();
  };

  /* ------------------------------------------------------------------ look */
  const onLookDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (lookPointer.current !== null) return;
    lookPointer.current = e.pointerId;
    lookLast.current = { x: e.clientX, y: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported */
    }
  };

  const onLookMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.pointerId !== lookPointer.current) return;
    const dx = e.clientX - lookLast.current.x;
    const dy = e.clientY - lookLast.current.y;
    lookLast.current = { x: e.clientX, y: e.clientY };
    engine.addTouchLook(dx, dy);
  };

  const onLookUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.pointerId === lookPointer.current) lookPointer.current = null;
  };

  /* --------------------------------------------------------------- actions */
  const activeFor = (id: TouchActionId): boolean => {
    switch (id) {
      case 'zoom':
        return ts.scoped > 0;
      case 'crouch':
        return crouch;
      case 'reload':
        return ts.reloading;
      case 'walk':
        return ts.walking;
      case 'suppressor':
        return ts.silenced;
      case 'grenade':
        return ts.activeGrenade !== null;
      default:
        return false;
    }
  };

  const handlersFor = (
    id: TouchActionId,
  ): { onDown?: () => void; onUp?: () => void; onTap?: () => void; onDrag?: (dx: number, dy: number) => void } => {
    switch (id) {
      case 'fire':
      case 'fireLeft':
        return {
          onDown: () => engine.touchFireDown(),
          onUp: () => engine.touchFireUp(),
          /* Sliding a held fire button aims, so a two-thumb player can track a
             target while shooting instead of choosing one or the other. */
          onDrag: settings.fireDragAim
            ? (dx, dy) => engine.addTouchLook(dx, dy)
            : undefined,
        };
      case 'zoom':
        return { onDown: () => engine.touchZoomDown(), onUp: () => engine.touchZoomUp() };
      case 'crouch':
        return settings.crouchMode === 'hold'
          ? { onDown: () => setCrouchState(true), onUp: () => setCrouchState(false) }
          : { onTap: () => setCrouchState(!crouchRef.current) };
      case 'walk':
        return {
          onDown: () => engine.setTouchWalk(true),
          onUp: () => engine.setTouchWalk(false),
        };
      case 'jump':
        return { onTap: () => engine.touchJump() };
      case 'reload':
        return { onTap: () => engine.touchReload() };
      case 'lastWeapon':
        return { onTap: () => engine.touchQuickSwitch() };
      case 'suppressor':
        return { onTap: () => engine.touchToggleSuppressor() };
      case 'grenade':
        return { onTap: () => engine.touchCycleGrenade() };
      case 'gyroRecenter':
        return { onTap: () => gyro.recenter() };
      case 'pause':
        return { onTap: onPause };
      default:
        return {};
    }
  };

  const gyroOn = settings.gyro !== 'off';

  return (
    <div
      ref={rootRef}
      data-testid="touch-controls"
      className="touch-root absolute z-[15]"
      style={{
        left: 'env(safe-area-inset-left, 0px)',
        right: 'env(safe-area-inset-right, 0px)',
        top: 'env(safe-area-inset-top, 0px)',
        bottom: 'env(safe-area-inset-bottom, 0px)',
        pointerEvents: 'none',
      }}
    >
      {/* full-frame look surface — sits under every control */}
      <div
        className="absolute inset-0"
        style={{ pointerEvents: 'auto', touchAction: 'none' }}
        onPointerDown={onLookDown}
        onPointerMove={onLookMove}
        onPointerUp={onLookUp}
        onPointerCancel={onLookUp}
        onLostPointerCapture={onLookUp}
      />

      {/* -------------------------------------------------------- joystick */}
      {floating ? (
        <>
          <div
            data-testid="stick-zone"
            className="absolute"
            style={{
              left: stickOnRight ? '54%' : 0,
              top: '34%',
              width: '46%',
              height: '66%',
              pointerEvents: 'auto',
              touchAction: 'none',
            }}
            onPointerDown={onFloatDown}
            onPointerMove={onStickMove}
            onPointerUp={onStickUp}
            onPointerCancel={onStickUp}
            onLostPointerCapture={onStickUp}
          />
          {/* home ghost — shows where the thumb zone lives without stealing it */}
          <div
            className="absolute"
            style={{
              ...anchorStyle(layout.stick.x, layout.stick.y),
              width: stickPx,
              height: stickPx,
              pointerEvents: 'none',
              opacity: 0.34,
            }}
          >
            <div className="joystick-base">
              <div className="joystick-ring" />
            </div>
          </div>
          {/* live base, positioned under the thumb on touch */}
          <div
            ref={floatBaseRef}
            data-testid="stick-float"
            className="absolute"
            style={{
              display: 'none',
              width: stickPx,
              height: stickPx,
              transform: 'translate(-50%,-50%)',
              pointerEvents: 'none',
            }}
          >
            <div className="joystick-base">
              <div className="joystick-ring" />
              <div ref={knobRef} className="joystick-knob">
                <span className="joystick-dot" />
              </div>
            </div>
          </div>
        </>
      ) : (
        <div
          ref={stickRef}
          className="absolute"
          style={{
            ...anchorStyle(layout.stick.x, layout.stick.y),
            width: stickPx,
            height: stickPx,
            pointerEvents: 'auto',
            touchAction: 'none',
          }}
          onPointerDown={onStickDown}
          onPointerMove={onStickMove}
          onPointerUp={onStickUp}
          onPointerCancel={onStickUp}
          onLostPointerCapture={onStickUp}
        >
          <div className="joystick-base">
            <div className="joystick-ring" />
            <div ref={knobRef} className="joystick-knob">
              <span className="joystick-dot" />
            </div>
          </div>
        </div>
      )}

      {/* ----------------------------------------------------- action pads */}
      {layout.buttons.map((def) => {
        if (!def.visible) return null;
        if (def.id === 'weaponStrip') {
          return (
            <WeaponStrip
              key={def.id}
              def={def}
              engine={engine}
              weapon={ts.weapon}
              activeWeapon={ts.activeGrenade ? null : ts.weapon}
              allWeapons={settings.allWeapons}
              startWeapon={settings.startWeapon}
            />
          );
        }
        const meta = actionMeta(def.id);
        /* suppressor only exists on the M4A1 — dim rather than vanish so the
           layout never shifts under the player's thumb mid-fight */
        const dim = meta.weaponOnly !== undefined && ts.weapon !== meta.weaponOnly;
        if (dim) {
          return <Pad key={def.id} def={def} dim active={false} />;
        }
        return (
          <Pad
            key={def.id}
            def={def}
            active={activeFor(def.id)}
            {...handlersFor(def.id)}
          />
        );
      })}

      {/* --------------------------------------------------------- hints */}
      {hint && (
        <div
          className="touch-hint absolute inset-x-0 flex justify-center"
          style={{ bottom: '54%', pointerEvents: 'none' }}
        >
          <span className="hud-caption">
            {floating
              ? stickOnRight
                ? 'TOUCH RIGHT SIDE TO MOVE · DRAG LEFT TO AIM'
                : 'TOUCH LEFT SIDE TO MOVE · DRAG RIGHT TO AIM'
              : 'DRAG TO AIM · STICK TO MOVE'}
            {' · FIRE BUTTONS BOTH SIDES'}
          </span>
        </div>
      )}

      {gyroOn && (
        <div className="absolute" style={{ left: 6, bottom: 3, pointerEvents: 'none' }}>
          <span className="hud-caption text-[8px] text-[var(--orunk-accent)]">
            GYRO {settings.gyro === 'scope' ? 'SCOPE-ONLY' : 'ALWAYS'}
          </span>
        </div>
      )}
    </div>
  );
}
