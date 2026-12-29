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
  Sword,
  VolumeX,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import type { GameEngine } from '../game/engine/game-engine';
import type { GrenadeKind, MatchSettings, TouchState, WeaponId } from '../game/types';
import { KnifeIcon } from './KnifeIcon';
import { KNIFE, WEAPON_ORDER, WEAPONS } from '../game/weapons/weapon-specs';
import { readStick } from '../game/input/touch-input';
import { gyro } from '../game/input/gyro';
import { actionMeta, type GlyphKey } from '../game/input/touch-actions';
import { FIRE_DRAG_SLOP, TOUCH_TAP_SLOP } from '../game/constants';
import {
  STICK_BASE,
  padSize,
  screenScale,
  type TouchActionId,
  type TouchButtonDef,
  type TouchLayout,
} from '../game/input/touch-layout';

const GUNS: WeaponId[] = WEAPON_ORDER.filter((id) => id !== KNIFE);
const NADE_NAMES: Record<GrenadeKind, string> = { he: 'FRAG', flash: 'STUN', smoke: 'SMOKE', fire: 'FIRE' };
const HINT_KEY = 'strike1000.hintSeen.v2';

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
  knife: Sword,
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
  scale: number;
  /** Says what the button does right now, when that is not its usual job. */
  label?: string;
  sub?: string;
  /** Asks to be pressed. */
  urgent?: boolean;
  onDown?: () => void;
  onUp?: () => void;
  onTap?: () => void;
  /** Fired once the thumb has slid past the drag slop — used for fire-drag aim. */
  onDrag?: (dx: number, dy: number) => void;
}

function Pad({ def, active = false, dim = false, scale, label, sub, urgent = false, onDown, onUp, onTap, onDrag }: PadProps) {
  const meta = actionMeta(def.id);
  const Glyph = GLYPHS[meta.glyph];
  const size = padSize(def.id, def, scale);
  const [held, setHeld] = useState(false);

  const pointer = useRef(-1);
  const last = useRef({ x: 0, y: 0 });
  const travel = useRef(0);

  return (
    <button
      type="button"
      disabled={dim}
      aria-label={label ?? meta.label}
      data-urgent={urgent}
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
        <Glyph size={Math.max(16, Math.round(size * 0.36))} />
      </span>
      <span className="touch-pad-label">{label ?? meta.label}</span>
      {sub && <span className="touch-pad-sub">{sub}</span>}
    </button>
  );
}

/* ------------------------------------------------------------ weapon card */
/** The gun in your hands with its bullets, the one you had before, and all of them on a tap. */
function WeaponCard({ def, engine, ts, scale, allWeapons, startWeapon }: {
  def: TouchButtonDef;
  engine: GameEngine;
  ts: TouchState;
  scale: number;
  allWeapons: boolean;
  startWeapon: WeaponId;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => setOpen(false), 4000);
    return () => window.clearTimeout(id);
  }, [open]);
  const press = (fn: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });
  const spec = WEAPONS[ts.weapon];
  const knife = ts.weapon === KNIFE;
  const nade = ts.activeGrenade;
  const low = !knife && !nade && ts.mag <= Math.ceil(spec.mag * 0.2);
  return (
    <div
      className="absolute flex flex-col items-center"
      style={{ ...anchorStyle(def.x, def.y), transform: `translate(-50%,-50%) scale(${def.size * scale})`, opacity: def.opacity, pointerEvents: 'auto' }}
    >
      {open && (
        <div className="absolute bottom-full mb-2 flex gap-1.5">
          {GUNS.map((id) => (
            <button
              key={id}
              type="button"
              disabled={!(allWeapons || ts.weapon === id || id === startWeapon)}
              data-active={ts.weapon === id && !nade}
              aria-label={WEAPONS[id].name}
              className="touch-slot select-none"
              {...press(() => {
                engine.touchSelectWeapon(id);
                setOpen(false);
              })}
            >
              <span className="touch-slot-name">{WEAPONS[id].short}</span>
            </button>
          ))}
        </div>
      )}
      <div className="touch-card">
        <button type="button" className="touch-card-gun" aria-label="Choose a gun" {...press(() => setOpen((v) => !v))}>
          {knife && !nade ? <KnifeIcon width={62} /> : <span className="touch-card-name">{nade ? NADE_NAMES[nade] : spec.short}</span>}
          {!knife && !nade && (
            <span className="touch-card-ammo" data-low={low}>
              {ts.mag}
              <small>/{ts.reserve}</small>
            </span>
          )}
          {nade && <span className="touch-card-ammo">{ts.grenades[nade]}</span>}
        </button>
        {ts.other !== null && (
          <button type="button" className="touch-card-swap" aria-label="Swap guns" {...press(() => engine.touchSwapGun())}>
            <Repeat size={13} />
            <span>{knife || nade ? 'GUN' : WEAPONS[ts.other].short}</span>
          </button>
        )}
        {ts.reloading && <span className="touch-card-reload" style={{ transform: `scaleX(${ts.reload})` }} />}
      </div>
    </div>
  );
}

/** Name and health of whoever the crosshair is on, moved without re-rendering React. */
function TargetPlate({ engine }: { engine: GameEngine }) {
  const root = useRef<HTMLDivElement | null>(null);
  const name = useRef<HTMLSpanElement | null>(null);
  const bar = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    let raf = 0;
    const tick = (): void => {
      raf = requestAnimationFrame(tick);
      const el = root.current;
      if (!el) return;
      const f = engine.getFocus();
      el.style.opacity = f ? '1' : '0';
      if (!f) return;
      el.dataset.on = String(f.on);
      if (name.current && name.current.textContent !== f.name) name.current.textContent = f.name;
      if (bar.current) bar.current.style.transform = `scaleX(${f.health / 100})`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine]);
  return (
    <div ref={root} className="touch-target" style={{ opacity: 0 }}>
      <i />
      <span ref={name} />
      <b><span ref={bar} /></b>
    </div>
  );
}

/** How big buttons should be on this screen. Follows rotation. */
export function useScreenScale(): number {
  const [k, setK] = useState(() => screenScale(window.innerWidth, window.innerHeight));
  useEffect(() => {
    const on = (): void => setK(screenScale(window.innerWidth, window.innerHeight));
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return k;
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
  const joyStart = useRef({ x: 0, y: 0 });
  /** Thumb pushed far up: let go now and you keep running. */
  const runReady = useRef(false);
  const [running, setRunning] = useState(false);
  const scale = useScreenScale();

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

  const stickPx = STICK_BASE * layout.stick.size * scale;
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
        prev.grenades.fire === s.grenades.fire &&
        prev.other === s.other &&
        prev.driving === s.driving &&
        prev.reload === s.reload
          ? prev
          : { ...s, grenades: { ...s.grenades } },
      );
    }, 90);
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

  // Dying, or getting into a car, ends a locked run and a held crouch: in a car that button is the handbrake.
  useEffect(() => {
    if (ts.alive && !ts.driving) return;
    setRunning(false);
    if (joyPointer.current === null) engine.clearTouchMove();
    setCrouchState(false);
  }, [ts.alive, ts.driving, engine, setCrouchState]);

  const moveStick = useCallback(
    (clientX: number, clientY: number) => {
      const c = joyCentre.current;
      const base = floatBaseRef.current;
      // The floating stick comes along when the thumb slides past its edge, so turning back is instant.
      if (base) {
        const ox = clientX - c.x;
        const oy = clientY - c.y;
        const far = Math.hypot(ox, oy);
        if (far > c.r * 1.15) {
          const k = 1 - (c.r * 1.15) / far;
          c.x += ox * k;
          c.y += oy * k;
          placeFloat(c.x, c.y);
        }
      }
      const up = joyStart.current.y - clientY;
      runReady.current = up > c.r * 1.9 && Math.abs(clientX - joyStart.current.x) < up * 0.6;
      if (knobRef.current) knobRef.current.dataset.run = String(runReady.current);
      const v = readStick(clientX - c.x, clientY - c.y, c.r);
      // screen-space +y points down; forward is -y
      engine.setTouchMove(v.x, -v.y);
      const knob = knobRef.current;
      if (knob) knob.style.transform = `translate(${v.x * c.r}px, ${v.y * c.r}px)`;
    },
    [engine, placeFloat],
  );

  const endStick = useCallback(() => {
    joyPointer.current = null;
    if (runReady.current && !engine.driving()) {
      engine.setTouchMove(0, 1);
      setRunning(true);
    } else engine.clearTouchMove();
    runReady.current = false;
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)';
    const base = floatBaseRef.current;
    if (base) base.style.display = 'none';
  }, [engine]);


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
      r: rect.width * 0.46,
    };
    joyStart.current = { x: e.clientX, y: e.clientY };
    setRunning(false);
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
    joyCentre.current = { x: e.clientX, y: e.clientY, r: stickPx * 0.46 };
    joyStart.current = { x: e.clientX, y: e.clientY };
    setRunning(false);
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
      case 'lastWeapon':
        return ts.weapon === KNIFE && !ts.activeGrenade;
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
        return settings.crouchMode === 'hold' || ts.driving
          ? { onDown: () => setCrouchState(true), onUp: () => setCrouchState(false) }
          : { onDown: () => setCrouchState(!crouchRef.current) };
      case 'walk':
        return {
          onDown: () => engine.setTouchWalk(true),
          onUp: () => engine.setTouchWalk(false),
        };
      case 'jump':
        return { onDown: () => engine.touchJump() };
      case 'reload':
        return { onDown: () => engine.touchReload() };
      case 'lastWeapon':
        return { onDown: () => engine.touchKnife() };
      case 'suppressor':
        return { onTap: () => engine.touchToggleSuppressor() };
      case 'grenade':
        return { onDown: () => engine.touchCycleGrenade() };
      case 'gyroRecenter':
        return { onTap: () => gyro.recenter() };
      case 'pause':
        return { onTap: onPause };
      default:
        return {};
    }
  };

  const gyroOn = settings.gyro !== 'off';
  const knife = ts.weapon === KNIFE && !ts.activeGrenade;
  const nades = ts.grenades.he + ts.grenades.flash + ts.grenades.smoke + ts.grenades.fire;

  /** Buttons that have nothing to do right now are not there. */
  const shown = (id: TouchActionId): boolean => {
    if (id === 'gyroRecenter') return gyroOn;
    if (ts.driving) return id === 'pause' || id === 'crouch';
    if (id === 'suppressor') return ts.weapon === 2 && !ts.activeGrenade;
    if (id === 'reload') return !knife && !ts.activeGrenade;
    if (id === 'grenade') return nades > 0;
    return true;
  };

  /** And the others say what they do with this in your hands. */
  const wordsFor = (id: TouchActionId): { label?: string; sub?: string; urgent?: boolean } => {
    if (id === 'crouch' && ts.driving) return { label: 'BRAKE' };
    if (id === 'fire' || id === 'fireLeft') return { label: ts.activeGrenade ? 'THROW' : knife ? 'SLASH' : 'FIRE' };
    if (id === 'zoom') return { label: ts.activeGrenade ? 'LOB' : knife ? 'STAB' : 'AIM' };
    if (id === 'grenade') return { label: ts.activeGrenade ? 'NEXT' : 'NADE', sub: String(nades) };
    if (id === 'lastWeapon') return { label: knife ? 'GUN' : 'KNIFE' };
    if (id === 'reload') return { urgent: ts.mag <= Math.ceil(WEAPONS[ts.weapon].mag * 0.2) && ts.reserve > 0 && !ts.reloading };
    return {};
  };

  /** Every button by the aiming thumb can also be dragged to look, so a press never costs you your aim. */
  const lookWhile = (def: TouchButtonDef): { onDrag?: (dx: number, dy: number) => void } =>
    def.id !== 'pause' && def.id !== 'gyroRecenter' && def.x > 0.5 !== stickOnRight ? { onDrag: (dx, dy) => engine.addTouchLook(dx, dy) } : {};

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

      <TargetPlate engine={engine} />
      {running && (
        <div className="absolute" style={{ ...anchorStyle(layout.stick.x, layout.stick.y), pointerEvents: 'none' }}>
          <span className="touch-chip" data-active="true">RUNNING</span>
        </div>
      )}

      {/* ----------------------------------------------------- action pads */}
      {layout.buttons.map((def) => {
        if (!def.visible || !shown(def.id)) return null;
        if (def.id === 'weaponStrip') {
          return (
            <WeaponCard
              key={def.id}
              def={def}
              engine={engine}
              ts={ts}
              scale={scale}
              allWeapons={settings.allWeapons}
              startWeapon={settings.startWeapon}
            />
          );
        }
        return (
          <Pad
            key={def.id}
            def={def}
            scale={scale}
            active={activeFor(def.id)}
            {...wordsFor(def.id)}
            {...lookWhile(def)}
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
            {' · PUSH FAR UP TO KEEP RUNNING'}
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
